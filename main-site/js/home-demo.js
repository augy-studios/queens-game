// The board on the start screen, which shows how to play by solving itself: a
// fingertip taps one square again and again, then places the other crowns.

import { BoardView } from "./board-view.js";
import { GameState } from "./game-state.js";
import { createPuzzleFromSeed, createSeed, parseSeed } from "./seed.js";
import { getCurrentView, getElement, isModalOpen } from "./ui.js";

const FINGER_MOVING_MILLISECONDS = 550;
const PRESS_MILLISECONDS = 140;
const SOLVED_MILLISECONDS = 3000;
// How often to look whether the demo is on screen again.
const CHECKING_MILLISECONDS = 400;

const RULES_CAPTION = "One crown per row, column and colour.";

let boardView = null;
let finger = null;
let state = null;
// The taps still to come, as { square, caption, wait }. `wait` is how long the
// board then stays as it is.
let steps = [];

// Every tap of one demo, in order.
function listSteps(puzzle) {
  const answerSquares = puzzle.crownColumns.map((column, row) => {
    return row * puzzle.boardSize + column;
  });
  // The middle row, so that the X's have room to run out on every side.
  const firstSquare = answerSquares[Math.floor(puzzle.boardSize / 2)];
  const nextSteps = [
    { square: firstSquare, caption: "Tap a square for an X.", wait: 1300 },
    { square: firstSquare, caption: "Tap it again for a crown.", wait: 2200 },
    { square: firstSquare, caption: "Tap it once more to clear it.", wait: 1600 },
    { square: firstSquare, caption: RULES_CAPTION, wait: 300 },
    { square: firstSquare, caption: RULES_CAPTION, wait: 1100 },
  ];
  for (const square of answerSquares) {
    if (square !== firstSquare) {
      nextSteps.push({ square, caption: RULES_CAPTION, wait: 300 });
      nextSteps.push({ square, caption: RULES_CAPTION, wait: 1000 });
    }
  }
  return nextSteps;
}

// Puts a new puzzle on the board.
function showNewPuzzle() {
  const puzzle = createPuzzleFromSeed(parseSeed(createSeed("easy", 1)));
  state = new GameState(puzzle);
  steps = listSteps(puzzle);
  boardView.setPuzzle(puzzle);
  boardView.show(state);
  boardView.board.append(finger);
}

// Moves the fingertip over a square.
function pointAt(square) {
  const { boardSize } = state.puzzle;
  finger.style.setProperty("--finger-left", square % boardSize);
  finger.style.setProperty("--finger-top", Math.floor(square / boardSize));
}

// Waits for a number of milliseconds.
function pause(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

// Waits for as long as nobody can see the demo.
async function waitUntilSeen() {
  while (getCurrentView() !== "homeView" || document.hidden || isModalOpen()) {
    await pause(CHECKING_MILLISECONDS);
  }
}

// Makes one tap: the fingertip moves, presses and lets go.
async function playStep(step) {
  getElement("demoCaption").textContent = step.caption;
  pointAt(step.square);
  await pause(FINGER_MOVING_MILLISECONDS);
  finger.classList.add("is-pressing");
  await pause(PRESS_MILLISECONDS);
  state.applyAction({ kind: "tap", square: step.square, time: 0 });
  boardView.show(state);
  finger.classList.remove("is-pressing");
  await pause(step.wait);
}

// Plays one demo after another for as long as the page is open.
async function playDemos() {
  for (;;) {
    await waitUntilSeen();
    showNewPuzzle();
    pointAt(steps[0].square);
    for (const step of steps) {
      await waitUntilSeen();
      await playStep(step);
    }
    getElement("demoCaption").textContent = "Solved!";
    await pause(SOLVED_MILLISECONDS);
  }
}

// Shows the demo. Players who ask for less motion get one finished board.
export function startHomeDemo() {
  boardView = new BoardView(getElement("demoBoard"), null);
  finger = document.createElement("div");
  finger.className = "demo-finger";
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    playDemos();
    return;
  }
  showNewPuzzle();
  for (const step of steps) {
    state.applyAction({ kind: "tap", square: step.square, time: 0 });
  }
  boardView.show(state);
  finger.remove();
  getElement("demoCaption").textContent = "Tap: X. Again: crown. Again: clear.";
}
