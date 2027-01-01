// The solo game: choosing a level, playing it, and what happens when it ends.
//
// With a connection the server picks the seed and notes the time, so the level
// is timed and earns bonuses for speed. Without one the level is made here and
// plays the same, without those bonuses. Either way a solved level goes to
// queue.js, which sends it to be checked now or later.
// A level on a pasted seed is only for fun: it is never sent and does not move
// the player on.

import { startLevel, submitName } from "./api.js";
import { GameState, playActions } from "./game-state.js";
import { RULES_NOTE, confirmHint, holdFinishedBoard, openGame, setCanPlay, showBoard, showNote, startClock, stopClock } from "./game-screen.js";
import { DIFFICULTIES, getDifficulty, getLevelBoardSize } from "./levels.js";
import { completeLevel, getNextLevel, returnToLevel } from "./progress.js";
import { countWaitingLevels, nameWaitingLevel, queueLevel } from "./queue.js";
import { LONGEST_GAME_MILLISECONDS, createReplay, packActions, readReplay, unpackActions } from "./replay-format.js";
import { openReplay } from "./replay-player.js";
import { fillResult, revealResult } from "./result-panel.js";
import { calculateScore } from "./score.js";
import { createPuzzleFromSeed, createSeed, parseSeed } from "./seed.js";
import { changeSettings, getSettings, saveName } from "./settings.js";
import { readObject, removeSaved, saveObject } from "./storage.js";
import { askToConfirm, fillChoices, formatNumber, formatTime, getElement, getVisitNumber, markChosen, showMessage, showView } from "./ui.js";

const SAVED_GAME_KEY = "uwuqueens.game";

// The level being played, or null. `details` is the part that is saved, so that
// a reload can carry on: { playId, gameId, seed, isTimed, isPasted, startedAt }.
let game = null;
// The play id of the level whose result is on show, or null.
let resultPlayId = null;
// Whether the result on show is still waiting to hear from the server.
let isWaitingForResult = false;
// Whether the next level has been asked for and is not here yet.
let isStartingLevel = false;

// The difficulty and level as the player reads them, such as "Medium 12".
export function describeLevel(seed) {
  return `${getDifficulty(seed.difficulty).label} ${seed.level}`;
}

// The start screen

// Wires up the start screen and the result. Runs once.
export function startSoloGame() {
  const choices = DIFFICULTIES.map((difficulty) => {
    return { value: difficulty.id, label: difficulty.label };
  });
  fillChoices(getElement("difficultyPicker"), "difficulty", choices, (difficultyId) => {
    changeSettings({ difficulty: difficultyId });
    showStartScreen();
  });
  getElement("playButton").addEventListener("click", playNextLevel);
  getElement("resumeButton").addEventListener("click", resumeSavedGame);
  getElement("seedForm").addEventListener("submit", (event) => {
    event.preventDefault();
    playPastedSeed();
  });
  getElement("submitForm").addEventListener("submit", (event) => {
    event.preventDefault();
    addResultToLeaderboard();
  });
  document.addEventListener("uwuqueens:view", (event) => {
    if (event.detail.viewId === "homeView") {
      showStartScreen();
    }
  });
  document.addEventListener("uwuqueens:queue", showQueueNote);
  document.addEventListener("uwuqueens:waiting", showWaitingResult);
  document.addEventListener("uwuqueens:recorded", showRecordedResult);
  document.addEventListener("uwuqueens:refused", showRefusedResult);
  showStartScreen();
}

// Makes the start screen match the difficulty and the levels reached.
function showStartScreen() {
  const { difficulty } = getSettings();
  const level = getNextLevel(difficulty);
  const boardSize = getLevelBoardSize(difficulty, level);
  markChosen(getElement("difficultyPicker"), "difficulty", difficulty);
  getElement("levelNote").textContent = `Level ${level}: ${boardSize} by ${boardSize}, ${boardSize} crowns.`;
  getElement("playLabel").textContent = `Play level ${level}`;

  const savedGame = readSavedGame();
  getElement("resumeButton").hidden = savedGame === null;
  if (savedGame !== null) {
    getElement("resumeLabel").textContent = `Carry on with ${describeLevel(savedGame.seed)}`;
  }
  showQueueNote();
}

// Says how many solved levels have still to be sent.
function showQueueNote() {
  const waitingCount = countWaitingLevels();
  let note = "";
  if (waitingCount === 1) {
    note = "1 solved level is waiting for a connection.";
  } else if (waitingCount > 1) {
    note = `${waitingCount} solved levels are waiting for a connection.`;
  }
  getElement("queueNote").textContent = note;
}

// Starting

// Starts the next level of the chosen difficulty. Does nothing if the player
// opened something else while the server was being asked.
async function playNextLevel() {
  if (isStartingLevel) {
    return;
  }
  setStartingLevel(true);
  const visitNumber = getVisitNumber();
  const { difficulty } = getSettings();
  const details = await dealLevel(difficulty, getNextLevel(difficulty));
  setStartingLevel(false);
  if (getVisitNumber() === visitNumber) {
    beginGame(details);
  }
}

// Turns both play buttons off while a level is on its way.
function setStartingLevel(isStarting) {
  isStartingLevel = isStarting;
  getElement("playButton").disabled = isStarting;
  getElement("playAgainButton").disabled = isStarting;
}

// Gets a level from the server, or makes one here if there is no answer.
async function dealLevel(difficulty, level) {
  let gameId = null;
  let seedText = null;
  if (navigator.onLine) {
    try {
      const started = await startLevel(difficulty, level);
      gameId = started.gameId;
      seedText = started.seed;
    } catch {
      // No answer, so the level is made here instead.
    }
  }
  if (seedText === null) {
    seedText = createSeed(difficulty, level);
  }
  return {
    playId: crypto.randomUUID(),
    gameId,
    seed: seedText,
    isTimed: gameId !== null,
    isPasted: false,
    startedAt: Date.now(),
  };
}

// Starts the level of a seed the player typed or pasted.
function playPastedSeed() {
  const seed = parseSeed(getElement("seedInput").value);
  if (seed === null) {
    showMessage("seedMessage", "That is not a seed. They look like M12-BCDF-GHJK.", "error");
    return;
  }
  showMessage("seedMessage", "");
  getElement("seedInput").value = "";
  beginGame({
    playId: crypto.randomUUID(),
    gameId: null,
    seed: seed.text,
    // Nobody else sees this score, so it may show the bonuses for speed.
    isTimed: true,
    isPasted: true,
    startedAt: Date.now(),
  });
}

// Reads the unfinished level, or null if there is none or it is damaged.
function readSavedGame() {
  const savedGame = readObject(SAVED_GAME_KEY, {});
  const { details } = savedGame;
  if (details === null || typeof details !== "object" || !Number.isFinite(details.startedAt)) {
    return null;
  }
  const seed = parseSeed(details.seed);
  if (seed === null) {
    return null;
  }
  return { details, packedActions: savedGame.actions, seed };
}

// Carries on with the unfinished level. Its clock has kept going.
function resumeSavedGame() {
  const savedGame = readSavedGame();
  // It may be finished by now in another tab.
  if (savedGame === null) {
    showStartScreen();
    return;
  }
  const actions = unpackActions(savedGame.packedActions, savedGame.seed.boardSize ** 2);
  if (actions === null) {
    removeSaved(SAVED_GAME_KEY);
    showStartScreen();
    return;
  }
  beginGame(savedGame.details, actions);
}

// Puts a level on the board, new or with the moves already made.
function beginGame(details, earlierActions = []) {
  const seed = parseSeed(details.seed);
  const puzzle = createPuzzleFromSeed(seed);
  let state = new GameState(puzzle);
  if (earlierActions.length > 0) {
    state = playActions(puzzle, earlierActions);
  }
  game = { details, seed, state };
  resultPlayId = null;
  isWaitingForResult = false;
  saveGame();

  let kindText = describeLevel(seed);
  if (details.isPasted) {
    kindText += ", unranked";
  } else if (!details.isTimed) {
    kindText += ", offline";
  }
  openGame({ kindText, puzzle, leaveLabel: "Give up", onAction: playAction, onLeave: giveUp });
  setCanPlay(true);
  startClock(getGameTime);
  showGame();
  if (earlierActions.length === 0) {
    showNote(RULES_NOTE);
  }
}

// Playing

// Milliseconds since the level started. It never goes backwards, even if the
// device's clock is changed.
function getGameTime() {
  const { actions } = game.state;
  let lastTime = 0;
  if (actions.length > 0) {
    lastTime = actions[actions.length - 1].time;
  }
  const timePassed = Date.now() - game.details.startedAt;
  return Math.min(LONGEST_GAME_MILLISECONDS, Math.max(lastTime, timePassed));
}

// Saves the level as it is, for carrying on later.
function saveGame() {
  saveObject(SAVED_GAME_KEY, { details: game.details, actions: packActions(game.state.actions) });
}

// Shows the board and its score so far.
function showGame() {
  const { state, seed, details } = game;
  showBoard(state, calculateScore(state, getGameTime(), seed.level, details.isTimed).total);
}

// Plays one action from the board, the buttons or the keyboard.
async function playAction(action) {
  const playedGame = game;
  if (playedGame === null) {
    return;
  }
  if (action.kind === "hint") {
    const isSure = await confirmHint();
    if (!isSure || game !== playedGame) {
      return;
    }
  }
  if (!game.state.applyAction({ time: getGameTime(), ...action })) {
    return;
  }
  saveGame();
  showGame();
  if (game.state.isSolved) {
    finishGame();
  }
}

// Ends the level early, after asking.
async function giveUp() {
  const playedGame = game;
  const isSure = await askToConfirm({
    title: "Give up this level?",
    text: "You stay on the same level and get a new board for it.",
    yesLabel: "Give up",
  });
  if (isSure && game === playedGame) {
    finishGame();
  }
}

// Leaves the level for another screen. It stays saved.
export function leaveSoloGame() {
  game = null;
  resultPlayId = null;
  isWaitingForResult = false;
}

// The end

// Ends the level: sends it off, then shows the result and plays the replay. It
// is sent first, so that leaving straight away loses nothing.
async function finishGame() {
  const { details, seed, state } = game;
  let duration = getGameTime();
  if (state.isSolved) {
    duration = state.actions[state.actions.length - 1].time;
  }
  const score = calculateScore(state, duration, seed.level, details.isTimed);
  game = null;
  stopClock();
  setCanPlay(false);
  removeSaved(SAVED_GAME_KEY);

  const board = { player: 0, duration, actions: state.actions };
  const playerName = getSettings().name;
  const replay = createReplay("solo", seed.text, details.isTimed, [playerName], [board]);
  fillLevelResult(details, seed, state, score, duration, replay);
  if (state.isSolved && !details.isPasted) {
    completeLevel(seed.difficulty, seed.level);
    sendLevel(details, state, duration);
  }
  if (state.isSolved && !(await holdFinishedBoard())) {
    return;
  }
  // A game given up before the first tap has nothing to watch.
  if (state.actions.length > 0) {
    openReplay(readReplay(replay), describeLevel(seed));
  } else {
    getElement("playActions").hidden = true;
    showNote("No moves were made.");
  }
  revealResult();
}

// Fills in the result panel for a level that has just ended.
function fillLevelResult(details, seed, state, score, duration, replay) {
  let title = `${describeLevel(seed)} solved`;
  let scoreText = `${formatNumber(score.total)} points`;
  let detailText = describeScore(score, duration, state.hintsUsed);
  let playAgainLabel = `Play level ${seed.level + 1}`;
  if (!state.isSolved) {
    title = `${describeLevel(seed)} not solved`;
    scoreText = "";
    detailText = "";
    if (state.actions.length > 0) {
      detailText = "The replay shows where it went wrong.";
    }
    playAgainLabel = "Try again";
  }
  if (details.isPasted) {
    playAgainLabel = `Play level ${getNextLevel(getSettings().difficulty)}`;
  }
  // The next level follows this one's difficulty.
  if (!details.isPasted) {
    changeSettings({ difficulty: seed.difficulty });
  }
  fillResult({ title, scoreText, detailText, replay, playAgainLabel, whenPlayingAgain: playNextLevel });
  if (details.isPasted) {
    showMessage("submitMessage", "A pasted seed is not ranked and does not move you on.", "plain");
  }
}

// Says how the score came about.
function describeScore(score, duration, hintsUsed) {
  const parts = [`Time ${formatTime(duration)}`];
  if (score.speedBonusPercent > 0) {
    parts.push(`speed +${score.speedBonusPercent}%`);
  }
  if (score.levelPercent > 100) {
    parts.push(`level +${score.levelPercent - 100}%`);
  }
  if (hintsUsed > 0) {
    parts.push(`hints -${100 - score.hintPercent}%`);
  }
  return parts.join(", ");
}

// Hands a solved level to the queue, with the name to rank it under if the
// player chose to add scores automatically.
function sendLevel(details, state, duration) {
  const settings = getSettings();
  let name = null;
  if (settings.addsScoresAutomatically && settings.name !== "") {
    name = settings.name;
  }
  resultPlayId = details.playId;
  isWaitingForResult = true;
  if (name === null) {
    getElement("submitName").value = settings.name;
    getElement("submitForm").hidden = false;
  }
  showMessage("submitMessage", "Checking the score.", "plain");
  queueLevel({
    playId: details.playId,
    gameId: details.gameId,
    seed: details.seed,
    duration,
    actions: packActions(state.actions),
    name,
  });
}

// The result on show could not be sent for now.
function showWaitingResult() {
  if (isWaitingForResult) {
    showMessage("submitMessage", "Solved offline. It will be checked when you are back online.", "plain");
  }
}

// The server has checked a level. Shows it if that result is still on screen.
function showRecordedResult(event) {
  const { playId, result } = event.detail;
  if (playId !== resultPlayId) {
    return;
  }
  isWaitingForResult = false;
  getElement("resultScore").textContent = `${formatNumber(result.score)} points`;
  if (result.standing !== null) {
    showStanding(result.standing);
  } else if (result.rankingError !== undefined) {
    showMessage("submitMessage", result.rankingError.message, "error");
  } else {
    getElement("submitForm").hidden = false;
    showMessage("submitMessage", "");
  }
}

// The server will not take a level. The player goes back to it, so that no
// level is missing below the next one.
function showRefusedResult(event) {
  const { play, code, message } = event.detail;
  const seed = parseSeed(play.seed);
  if (code !== "level_done" && seed !== null) {
    returnToLevel(seed.difficulty, seed.level);
  }
  if (play.playId !== resultPlayId) {
    return;
  }
  isWaitingForResult = false;
  getElement("submitForm").hidden = true;
  getElement("playAgainLabel").textContent = `Play level ${getNextLevel(getSettings().difficulty)}`;
  showMessage("submitMessage", message, "error");
}

// Says where the player now stands on each leaderboard.
function showStanding(standing) {
  getElement("submitForm").hidden = true;
  const parts = [
    `On the leaderboard as ${standing.name}.`,
    `Best score #${formatNumber(standing.bestRank)}, total points #${formatNumber(standing.totalRank)}`,
  ];
  let text = parts.join(" ");
  if (standing.topLevelRank !== null) {
    text += `, top level #${formatNumber(standing.topLevelRank)}`;
  }
  showMessage("submitMessage", `${text}.`);
}

// Puts the result on show on the leaderboard, under the name in the form.
async function addResultToLeaderboard() {
  const playId = resultPlayId;
  const submitButton = getElement("submitButton");
  submitButton.disabled = true;
  try {
    const name = await saveName(getElement("submitName").value);
    // A level still waiting to be sent takes the name along with it.
    if (nameWaitingLevel(playId, name)) {
      getElement("submitForm").hidden = true;
    } else {
      const answer = await submitName(playId, name);
      if (playId === resultPlayId) {
        showStanding(answer.standing);
      }
    }
  } catch (error) {
    if (playId === resultPlayId) {
      showMessage("submitMessage", error.message, "error");
    }
  }
  submitButton.disabled = false;
}

// Opens the start screen.
export function goHome() {
  leaveSoloGame();
  showView("homeView");
}
