// One board being played: what is on each square, and what each move does.
// No page code here. The game, the replay, the party host and the server all
// play moves through this file, so they always agree on what happened.
//
// A move is called an action:
//   { time, kind: "tap", square }            empty, then X, then crown, then empty
//   { time, kind: "paint", squares, mark }   a drag that draws or rubs out X's
//   { time, kind: "undo" }                   takes back the last change
//   { time, kind: "hint" }                   fixes mistakes, or points at a square
// `time` is milliseconds since the game started. In a co-op game an action also
// has `player`, the number of the player who made it.

import { findRuledOutSquares } from "./puzzle.js";

export const EMPTY = 0;
export const CROSS = 1;
export const CROWN = 2;

// The most actions one board may have. Far more than any real game needs.
export const MOST_ACTIONS = 3000;

// A crown taken off again this quickly was only passing through, on the way
// from an X to an empty square, so it does not count as a try.
const PASSING_CROWN_MILLISECONDS = 1500;

export class GameState {
  // Starts with an empty board.
  constructor(puzzle) {
    this.puzzle = puzzle;
    this.ruledOutSquares = findRuledOutSquares(puzzle);
    this.marks = new Array(puzzle.colours.length).fill(EMPTY);
    // When the crown on each square was placed. Only crowns have an entry.
    this.crownTimes = new Map();
    // One earlier board for every change, so undo has no limit.
    this.earlierBoards = [];
    this.actions = [];
    this.hintsUsed = 0;
    this.crownsTried = 0;
    // The square the last hint points at, or null.
    this.hintedSquare = null;
    // Whether the last hint took something off the board.
    this.hintRemovedMarks = false;
    this.isSolved = false;
  }

  // Whether a crown somewhere else rules this square out.
  isRuledOut(square) {
    return this.ruledOutSquares[square].some((otherSquare) => {
      return this.marks[otherSquare] === CROWN;
    });
  }

  // What the player sees on a square. Crowns draw their own X's, so an empty
  // square that a crown rules out shows an X too.
  getShownMark(square) {
    if (this.marks[square] === EMPTY && this.isRuledOut(square)) {
      return CROSS;
    }
    return this.marks[square];
  }

  // Every square with a crown on it.
  getCrownedSquares() {
    const squares = [];
    this.marks.forEach((mark, square) => {
      if (mark === CROWN) {
        squares.push(square);
      }
    });
    return squares;
  }

  // Crowns that touch, or share a row, column or colour.
  getClashingSquares() {
    return this.getCrownedSquares().filter((square) => {
      return this.isRuledOut(square);
    });
  }

  // Whether there is anything to take back.
  canUndo() {
    return this.earlierBoards.length > 0 && !this.isSolved;
  }

  // Plays one action. Returns false, changing nothing, if it is not allowed.
  applyAction(action) {
    if (this.isSolved || this.actions.length >= MOST_ACTIONS) {
      return false;
    }
    let wasPlayed = false;
    if (action.kind === "tap") {
      wasPlayed = this.tapSquare(action.square, action.time);
    } else if (action.kind === "paint") {
      wasPlayed = this.paintSquares(action.squares, action.mark);
    } else if (action.kind === "undo") {
      wasPlayed = this.undoLastChange(action.time);
    } else if (action.kind === "hint") {
      wasPlayed = this.giveHint();
    }
    if (!wasPlayed) {
      return false;
    }
    if (action.kind !== "hint") {
      this.hintedSquare = null;
      this.hintRemovedMarks = false;
    }
    this.actions.push(action);
    this.isSolved = this.checkSolved();
    return true;
  }

  // Keeps a copy of the board for undo, taken before a change.
  rememberBoard() {
    this.earlierBoards.push({ marks: this.marks.slice(), crownTimes: new Map(this.crownTimes) });
  }

  // Empty becomes X, X becomes a crown, and a crown is cleared.
  tapSquare(square, time) {
    if (this.marks[square] === undefined) {
      return false;
    }
    const shownMark = this.getShownMark(square);
    this.rememberBoard();
    if (shownMark === EMPTY) {
      this.marks[square] = CROSS;
    } else if (shownMark === CROSS) {
      this.marks[square] = CROWN;
      this.crownTimes.set(square, time);
      this.crownsTried += 1;
    } else {
      this.forgetPassingCrown(square, time);
      this.marks[square] = EMPTY;
      this.crownTimes.delete(square);
    }
    return true;
  }

  // Draws X's on empty squares, or rubs the player's own X's out.
  paintSquares(squares, mark) {
    if (mark !== CROSS && mark !== EMPTY) {
      return false;
    }
    const changingSquares = squares.filter((square) => {
      return this.canPaint(square, mark);
    });
    if (changingSquares.length === 0) {
      return false;
    }
    this.rememberBoard();
    for (const square of changingSquares) {
      this.marks[square] = mark;
    }
    return true;
  }

  // Whether a drag would change this square.
  canPaint(square, mark) {
    if (mark === CROSS) {
      return this.getShownMark(square) === EMPTY;
    }
    return this.marks[square] === CROSS;
  }

  // Goes back to how the board was before the last change.
  undoLastChange(time) {
    const earlierBoard = this.earlierBoards.pop();
    if (earlierBoard === undefined) {
      return false;
    }
    for (const square of this.getCrownedSquares()) {
      if (earlierBoard.marks[square] !== CROWN) {
        this.forgetPassingCrown(square, time);
      }
    }
    this.marks = earlierBoard.marks;
    this.crownTimes = earlierBoard.crownTimes;
    return true;
  }

  // A crown that was only there for a moment does not count as a try.
  forgetPassingCrown(square, time) {
    if (time - this.crownTimes.get(square) < PASSING_CROWN_MILLISECONDS) {
      this.crownsTried -= 1;
    }
  }

  // Whether the answer has a crown on this square.
  isAnswerSquare(square) {
    const { boardSize, crownColumns } = this.puzzle;
    return crownColumns[Math.floor(square / boardSize)] === square % boardSize;
  }

  // Takes off whatever cannot be right. If nothing is wrong, points at a
  // square where a crown goes.
  giveHint() {
    this.hintsUsed += 1;
    const wrongSquares = [];
    this.marks.forEach((mark, square) => {
      const wrongCrown = mark === CROWN && !this.isAnswerSquare(square);
      const wrongCross = mark === CROSS && this.isAnswerSquare(square);
      if (wrongCrown || wrongCross) {
        wrongSquares.push(square);
      }
    });
    this.hintRemovedMarks = wrongSquares.length > 0;
    if (this.hintRemovedMarks) {
      this.rememberBoard();
      for (const square of wrongSquares) {
        this.marks[square] = EMPTY;
        this.crownTimes.delete(square);
      }
      this.hintedSquare = null;
    } else {
      this.hintedSquare = this.findEasiestCrown();
    }
    return true;
  }

  // The missing crown with the fewest free squares in its row, column or
  // colour, which is the easiest one to see the reason for.
  findEasiestCrown() {
    const { boardSize, colours } = this.puzzle;
    const freeSquares = [];
    this.marks.forEach((mark, square) => {
      if (this.getShownMark(square) === EMPTY) {
        freeSquares.push(square);
      }
    });

    // How many free squares are left in the tightest group this square is in.
    function countRoom(square) {
      const sameRow = freeSquares.filter((freeSquare) => {
        return Math.floor(freeSquare / boardSize) === Math.floor(square / boardSize);
      });
      const sameColumn = freeSquares.filter((freeSquare) => {
        return freeSquare % boardSize === square % boardSize;
      });
      const sameColour = freeSquares.filter((freeSquare) => {
        return colours[freeSquare] === colours[square];
      });
      return Math.min(sameRow.length, sameColumn.length, sameColour.length);
    }

    let easiestSquare = null;
    let leastRoom = Infinity;
    this.marks.forEach((mark, square) => {
      if (mark === CROWN || !this.isAnswerSquare(square)) {
        return;
      }
      const room = countRoom(square);
      if (room < leastRoom) {
        leastRoom = room;
        easiestSquare = square;
      }
    });
    return easiestSquare;
  }

  // Solved means every crown is down and none of them clash.
  checkSolved() {
    return this.getCrownedSquares().length === this.puzzle.boardSize && this.getClashingSquares().length === 0;
  }
}

// Plays a list of actions on a new board. With `actionCount`, stops after that
// many, which is how a replay shows one moment of a game.
export function playActions(puzzle, actions, actionCount = actions.length) {
  const state = new GameState(puzzle);
  for (const action of actions.slice(0, actionCount)) {
    if (!state.applyAction(action)) {
      break;
    }
  }
  return state;
}
