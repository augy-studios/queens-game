// The game screen: the board with its clock, score, note and buttons. Solo
// games, party games and replays all show themselves through this one.

import { BoardView } from "./board-view.js";
import { getSettings } from "./settings.js";
import { askToConfirm, formatNumber, formatTime, getElement, getVisitNumber, showView } from "./ui.js";

// Shown as the picture in tapGuide, and read out by a screen reader.
export const RULES_NOTE = "Keep tapping a square for an X, then a crown, then empty again. Drag to draw X's.";

const CLOCK_UPDATE_MILLISECONDS = 250;
// Long enough to see the last crown drawn and its X's run out from it.
const FINISHED_BOARD_MILLISECONDS = 900;

let boardView = null;
// What the current game does when the player acts: { onAction, onLeave }.
let gameHandlers = null;
let clockTimer = null;

// Prepares the board and buttons. Runs once.
export function startGameScreen() {
  // Sends an action to whichever game is being played.
  function sendAction(action) {
    if (gameHandlers !== null) {
      gameHandlers.onAction(action);
    }
  }
  boardView = new BoardView(getElement("boardHolder"), sendAction);
  getElement("undoButton").addEventListener("click", () => {
    sendAction({ kind: "undo" });
  });
  getElement("hintButton").addEventListener("click", () => {
    sendAction({ kind: "hint" });
  });
  getElement("leaveGameButton").addEventListener("click", () => {
    if (gameHandlers !== null) {
      gameHandlers.onLeave();
    }
  });
  document.addEventListener("uwuqueens:view", (event) => {
    if (event.detail.viewId !== "gameView") {
      closeGame();
    }
  });
}

// Lets go of the game when another screen opens, so that its clock stops and
// the keyboard no longer plays it.
function closeGame() {
  stopClock();
  setCanPlay(false);
  gameHandlers = null;
}

// Opens the screen for a new game, with the kind text shown at the top, the
// puzzle, the label of the leave button and what to do with each action.
export function openGame({ kindText, puzzle, leaveLabel, onAction, onLeave }) {
  stopClock();
  gameHandlers = { onAction, onLeave };
  getElement("gameKind").textContent = kindText;
  getElement("leaveGameLabel").textContent = leaveLabel;
  for (const elementId of ["replayPlayers", "replayPanel", "resultPanel", "liveStandings", "resultStandings"]) {
    getElement(elementId).hidden = true;
  }
  getElement("playActions").hidden = false;
  getElement("leaveGameButton").disabled = false;
  showView("gameView");
  boardView.setScrolledTo(false);
  boardView.setPuzzle(puzzle);
  showClock(0);
}

// Opens the screen to watch a replay, where the board cannot be played.
export function openReplayBoard({ kindText, puzzle }) {
  stopClock();
  gameHandlers = null;
  getElement("gameKind").textContent = kindText;
  getElement("playActions").hidden = true;
  getElement("replayPanel").hidden = false;
  if (getElement("gameView").hidden) {
    getElement("resultPanel").hidden = true;
    getElement("liveStandings").hidden = true;
  }
  showView("gameView");
  boardView.setCanPlay(false);
  boardView.setScrolledTo(true);
  boardView.setPuzzle(puzzle);
}

// Draws the board, its score and what there is to say about it.
export function showBoard(state, score, { mistakeSquares = [], note = null, canUndo = state.canUndo() } = {}) {
  boardView.show(state, mistakeSquares);
  getElement("gameScore").textContent = formatNumber(score);
  getElement("undoButton").disabled = !canUndo;
  if (note === null) {
    showNote(describeBoard(state));
  } else {
    showNote(note);
  }
}

// Writes the line above the board. The rules are shown as a picture instead.
export function showNote(text) {
  const note = getElement("gameNote");
  const isRules = text === RULES_NOTE;
  getElement("tapGuide").hidden = !isRules;
  note.classList.toggle("visually-hidden", isRules);
  // Writing the same words again would make a screen reader repeat them.
  if (note.textContent !== text) {
    note.textContent = text;
  }
}

// What the player most needs to know about the board.
function describeBoard(state) {
  if (state.isSolved) {
    return "Solved!";
  }
  if (state.getClashingSquares().length > 0) {
    return "The red crowns clash: they touch, or share a row, column or colour.";
  }
  if (state.hintRemovedMarks) {
    return "What couldn't be right has been taken off.";
  }
  if (state.hintedSquare !== null) {
    return "A crown goes in the ringed square.";
  }
  return RULES_NOTE;
}

// Turns playing on or off, such as during a countdown.
export function setCanPlay(canPlay) {
  boardView.setCanPlay(canPlay);
  getElement("hintButton").disabled = !canPlay;
  if (!canPlay) {
    getElement("undoButton").disabled = true;
  }
}

// Asks before a hint, if the player chose to be asked. Returns whether to go on.
export async function confirmHint() {
  if (!getSettings().confirmsHints) {
    return true;
  }
  return askToConfirm({
    title: "Use a hint?",
    text: "A hint takes a quarter off the score.",
    yesLabel: "Use hint",
  });
}

// Leaves a solved board up for a moment before the replay takes its place.
// Returns false if the player opened another screen in the meantime.
export async function holdFinishedBoard() {
  const visitNumber = getVisitNumber();
  getElement("leaveGameButton").disabled = true;
  await new Promise((resolve) => {
    setTimeout(resolve, FINISHED_BOARD_MILLISECONDS);
  });
  return getVisitNumber() === visitNumber;
}

// Writes the time on the clock.
export function showClock(milliseconds) {
  getElement("gameClock").textContent = formatTime(milliseconds);
}

// Keeps the clock going. `getMilliseconds` says how long the game has lasted.
export function startClock(getMilliseconds) {
  stopClock();
  showClock(getMilliseconds());
  clockTimer = setInterval(() => {
    showClock(getMilliseconds());
  }, CLOCK_UPDATE_MILLISECONDS);
}

// Stops the clock where it is.
export function stopClock() {
  clearInterval(clockTimer);
}
