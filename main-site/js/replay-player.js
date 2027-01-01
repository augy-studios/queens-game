// Plays a finished game back on the board, one action at a time, with controls
// to pause, step, jump and change speed.

import { CROSS, CROWN, EMPTY, playActions } from "./game-state.js";
import { openReplayBoard, showBoard, showClock } from "./game-screen.js";
import { setIcon } from "./icons.js";
import { calculateScore } from "./score.js";
import { readText, saveText } from "./storage.js";
import { fillChoices, getElement, markChosen } from "./ui.js";

const SPEED_KEY = "uwuqueens.replaySpeed";
const SPEEDS = ["0.5", "1", "2", "4"];
// The player's own pauses are kept, but not long ones, and no two steps come so
// close together that the first cannot be seen.
const LONGEST_WAIT_MILLISECONDS = 1500;
const SHORTEST_WAIT_MILLISECONDS = 220;
const FIRST_WAIT_MILLISECONDS = 900;
// How much of the board has to be on screen before a replay starts by itself.
const SHARE_SEEN_TO_START = 0.85;

// The open replay, as readReplay returns it, and the board being watched.
let openedReplay = null;
let currentBoard = null;
// How many actions are on the board, and the board with them played.
let position = 0;
let state = null;
let isPlaying = false;
let stepTimer = null;
let speed = "1";
// Watches for the board to come into view, or null.
let viewObserver = null;

// Wires up the controls. Runs once.
export function startReplayPlayer() {
  const savedSpeed = readText(SPEED_KEY);
  if (SPEEDS.includes(savedSpeed)) {
    speed = savedSpeed;
  }
  markChosen(getElement("replaySpeed"), "speed", speed);
  getElement("replaySpeed").addEventListener("click", (event) => {
    const button = event.target.closest("[data-speed]");
    if (button !== null) {
      changeSpeed(button.dataset.speed);
    }
  });
  getElement("replayPlayButton").addEventListener("click", togglePlaying);
  getElement("replayBackButton").addEventListener("click", () => {
    pauseReplay();
    goToPosition(position - 1);
  });
  getElement("replayForwardButton").addEventListener("click", () => {
    pauseReplay();
    goToPosition(position + 1);
  });
  getElement("replayPosition").addEventListener("input", (event) => {
    pauseReplay();
    goToPosition(Number(event.target.value));
  });
  // Nothing plays on behind another screen.
  document.addEventListener("uwuqueens:view", pauseReplay);
}

// Opens a replay and starts playing it. `boardIndex` is whose board comes
// first in a race.
export function openReplay(replay, kindText, boardIndex = 0) {
  pauseReplay();
  openedReplay = replay;
  const playerPicker = getElement("replayPlayers");
  playerPicker.hidden = replay.boards.length < 2;
  const choices = replay.boards.map((board, choiceIndex) => {
    return { value: choiceIndex, label: replay.replay.players[board.player] };
  });
  // Shows one racer's board, from its start.
  function watchBoard(chosenIndex) {
    pauseReplay();
    markChosen(playerPicker, "boardIndex", chosenIndex);
    currentBoard = replay.boards[chosenIndex];
    openReplayBoard({ kindText, puzzle: replay.puzzle });
    const slider = getElement("replayPosition");
    slider.max = currentBoard.actions.length;
    state = null;
    goToPosition(0);
    playWhenSeen();
  }
  if (replay.boards.length > 1) {
    fillChoices(playerPicker, "boardIndex", choices, watchBoard);
  }
  watchBoard(boardIndex);
}

// Shows the board as it was after this many actions.
function goToPosition(newPosition) {
  const { actions } = currentBoard;
  const nextPosition = Math.min(actions.length, Math.max(0, newPosition));
  // One step forward needs one action. Anything else starts from the beginning.
  if (state !== null && nextPosition === position + 1) {
    state.applyAction(actions[position]);
  } else {
    state = playActions(openedReplay.puzzle, actions, nextPosition);
  }
  position = nextPosition;

  const mistakeSquares = state.getCrownedSquares().filter((square) => {
    return !state.isAnswerSquare(square);
  });
  const { isTimed } = openedReplay.replay;
  const { level } = openedReplay.seed;
  const score = calculateScore(state, currentBoard.duration, level, isTimed).total;
  showBoard(state, score, { mistakeSquares, note: describePosition() });
  if (position === actions.length) {
    showClock(currentBoard.duration);
  } else if (position === 0) {
    showClock(0);
  } else {
    showClock(actions[position - 1].time);
  }

  const slider = getElement("replayPosition");
  slider.value = position;
  slider.setAttribute("aria-valuetext", `Step ${position} of ${actions.length}`);
  getElement("replayBackButton").disabled = position === 0;
  getElement("replayForwardButton").disabled = position === actions.length;
}

// Says what the last action did, and who did it in a co-op game.
function describePosition() {
  const { actions } = currentBoard;
  if (position === 0) {
    return `Replay, ${actions.length} steps.`;
  }
  const action = actions[position - 1];
  let description = describeAction(action);
  if (openedReplay.replay.kind === "coop") {
    description = `${openedReplay.replay.players[action.player]}: ${description}`;
  }
  return `${position} of ${actions.length}. ${description}`;
}

// Says what one action did to the board.
function describeAction(action) {
  if (action.kind === "undo") {
    return "Undo.";
  }
  if (action.kind === "hint") {
    return "Used a hint.";
  }
  if (action.kind === "paint") {
    const count = action.squares.length;
    let things = "X's";
    if (count === 1) {
      things = "X";
    }
    if (action.mark === CROSS) {
      return `Drew ${count} ${things}.`;
    }
    return `Rubbed out ${count} ${things}.`;
  }
  const { boardSize } = openedReplay.puzzle;
  const place = `row ${Math.floor(action.square / boardSize) + 1}, column ${(action.square % boardSize) + 1}`;
  const mark = state.marks[action.square];
  if (mark === CROWN && !state.isAnswerSquare(action.square)) {
    return `Crown at ${place}, which is a mistake.`;
  }
  if (mark === CROWN) {
    return `Crown at ${place}.`;
  }
  if (mark === EMPTY) {
    return `Cleared ${place}.`;
  }
  return `X at ${place}.`;
}

// How long to wait before the next action, at the chosen speed.
function getNextWait() {
  const { actions } = currentBoard;
  let wait = FIRST_WAIT_MILLISECONDS;
  if (position > 0) {
    wait = actions[position].time - actions[position - 1].time;
  }
  wait = Math.min(LONGEST_WAIT_MILLISECONDS, Math.max(SHORTEST_WAIT_MILLISECONDS, wait));
  return wait / Number(speed);
}

// Plays the next action after its wait, then the one after that.
function scheduleNextStep() {
  clearTimeout(stepTimer);
  if (position >= currentBoard.actions.length) {
    setPlaying(false);
    return;
  }
  stepTimer = setTimeout(() => {
    goToPosition(position + 1);
    scheduleNextStep();
  }, getNextWait());
}

// Starts playing once the board is on screen, so that a player who is reading
// the result above it does not miss the beginning.
function playWhenSeen() {
  const thresholds = [];
  for (let step = 1; step <= 20; step += 1) {
    thresholds.push(step / 20);
  }
  viewObserver = new IntersectionObserver((entries) => {
    const { boundingClientRect, intersectionRect, isIntersecting } = entries[entries.length - 1];
    // On a very short screen the whole board never fits.
    const mostThatFits = Math.min(boundingClientRect.height, window.innerHeight);
    if (isIntersecting && intersectionRect.height >= mostThatFits * SHARE_SEEN_TO_START) {
      playReplay();
    }
  }, { threshold: thresholds });
  viewObserver.observe(getElement("boardHolder"));
}

// Stops waiting for the board to come into view.
function stopWaitingToBeSeen() {
  if (viewObserver !== null) {
    viewObserver.disconnect();
    viewObserver = null;
  }
}

// Starts playing, from the beginning if it had reached the end.
function playReplay() {
  stopWaitingToBeSeen();
  if (position >= currentBoard.actions.length) {
    goToPosition(0);
  }
  setPlaying(true);
  scheduleNextStep();
}

// Stops playing and stays where it is.
export function pauseReplay() {
  stopWaitingToBeSeen();
  clearTimeout(stepTimer);
  setPlaying(false);
}

// Changes between playing and paused.
function togglePlaying() {
  if (isPlaying) {
    pauseReplay();
  } else {
    playReplay();
  }
}

// Makes the button match what the replay is doing.
function setPlaying(nowPlaying) {
  isPlaying = nowPlaying;
  const button = getElement("replayPlayButton");
  const icon = button.querySelector("[data-icon]");
  if (nowPlaying) {
    setIcon(icon, "pause");
    button.setAttribute("aria-label", "Pause replay");
  } else {
    setIcon(icon, "play");
    button.setAttribute("aria-label", "Play replay");
  }
}

// Changes the speed and remembers it for next time.
function changeSpeed(newSpeed) {
  speed = newSpeed;
  saveText(SPEED_KEY, newSpeed);
  markChosen(getElement("replaySpeed"), "speed", newSpeed);
  if (isPlaying) {
    scheduleNextStep();
  }
}

