// Draws the board and turns taps, drags and keys into actions. It knows nothing
// about the rules: it shows what it is given and says what the player did.

import { CROSS, CROWN, EMPTY } from "./game-state.js";
import { isModalOpen, vibrateBriefly } from "./ui.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
// A second tap this soon is a double tap.
const DOUBLE_TAP_MILLISECONDS = 320;
// A finger has to leave its square by this much before a tap becomes a drag,
// so that a tap that wobbles over a line is still a tap.
const DRAG_STARTS_AFTER_SQUARES = 0.7;
const SMALLEST_SQUARE_PIXELS = 26;
const LARGEST_SQUARE_PIXELS = 76;
// Room kept under the board for the buttons.
const SPACE_UNDER_BOARD_PIXELS = 76;
const BOARD_BORDER_PIXELS = 6;
// The top bar, and the replay controls under a board that is scrolled to.
const SPACE_AROUND_SCROLLED_BOARD_PIXELS = 240;
// How much of the window's height a board that only shows something may take.
const DEMO_SHARE_OF_HEIGHT = 0.26;
// A new crown draws itself first. Then its X's spread out from it, each waiting
// this much longer for every square further away.
const CROWN_DRAWING_MILLISECONDS = 300;
const WAVE_MILLISECONDS_PER_SQUARE = 50;

// The two strokes of an X, in the order they are drawn.
const CROSS_STROKES = ["M32 32 68 68", "M68 32 32 68"];
// The crown's corners, drawn in a square 100 units wide.
const CROWN_PATH = "M29 70 23 39 37.5 51 50 28 62.5 51 77 39 71 70Z";

const MARK_NAMES = { [EMPTY]: "empty", [CROSS]: "X", [CROWN]: "crown" };

// Makes one SVG element with the given attributes.
function createSvgElement(name, attributes) {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [attributeName, value] of Object.entries(attributes)) {
    element.setAttribute(attributeName, value);
  }
  return element;
}

// Whether a square already shows an X, of either kind.
function isCrossDrawn(square) {
  return square.dataset.mark === "cross" || square.dataset.mark === "ruled-out";
}

// The board on the page: draws the squares and turns taps, drags and keys into
// actions. It knows nothing about scores or who is playing.
export class BoardView {
  // `onAction` is called with { kind, square } for a tap, { kind, squares, mark }
  // for a drag, and { kind } for the undo and hint keys. It is null for a board
  // that can only be looked at, such as the one on the start screen.
  constructor(holder, onAction) {
    this.holder = holder;
    this.onAction = onAction;
    this.puzzle = null;
    this.state = null;
    this.canPlay = false;
    // Whether the page scrolls to the board, as it does below a result.
    this.isScrolledTo = false;
    this.squares = [];
    this.squarePixels = 0;
    this.drag = null;
    this.lastTap = null;
    this.keyboardSquare = 0;
    this.board = document.createElement("div");
    this.board.className = "board";
    holder.append(this.board);
    if (onAction === null) {
      this.board.setAttribute("aria-hidden", "true");
    } else {
      this.board.tabIndex = 0;
      this.board.setAttribute("role", "grid");
      this.listen();
    }
    this.watchSize();
  }

  // Puts a new empty board on the page.
  setPuzzle(puzzle) {
    this.puzzle = puzzle;
    this.drag = null;
    this.lastTap = null;
    this.keyboardSquare = 0;
    this.squares = [];
    this.board.classList.remove("shows-keyboard");
    this.board.replaceChildren();
    this.board.style.setProperty("--board-size", puzzle.boardSize);
    this.board.setAttribute("aria-label", `Board, ${puzzle.boardSize} by ${puzzle.boardSize}`);
    for (let rowIndex = 0; rowIndex < puzzle.boardSize; rowIndex += 1) {
      const row = document.createElement("div");
      row.className = "board-row";
      row.setAttribute("role", "row");
      for (let columnIndex = 0; columnIndex < puzzle.boardSize; columnIndex += 1) {
        const square = this.createSquare(rowIndex * puzzle.boardSize + columnIndex);
        this.squares.push(square);
        row.append(square);
      }
      this.board.append(row);
    }
    this.board.append(this.createLines());
    this.fitToScreen();
  }

  // One square, with its X and its crown in place but hidden. Every line counts
  // as 1 unit long, so that the styles can draw any of them in the same way.
  createSquare(squareIndex) {
    const square = document.createElement("div");
    square.className = "square";
    if (this.onAction !== null) {
      square.id = `square${squareIndex}`;
    }
    square.setAttribute("role", "gridcell");
    square.style.setProperty("--square-colour", `var(--board-colour-${this.puzzle.colours[squareIndex]})`);
    const drawing = createSvgElement("svg", { viewBox: "0 0 100 100", "aria-hidden": "true" });
    const cross = createSvgElement("g", { class: "cross" });
    for (const stroke of CROSS_STROKES) {
      cross.append(createSvgElement("path", { d: stroke, pathLength: 1 }));
    }
    drawing.append(cross);
    drawing.append(createSvgElement("path", { class: "crown", d: CROWN_PATH, pathLength: 1 }));
    square.append(drawing);
    return square;
  }

  // The lines between squares: thick where the colour changes, thin elsewhere.
  createLines() {
    const { boardSize, colours } = this.puzzle;
    let thinPath = "";
    let thickPath = "";
    colours.forEach((colour, squareIndex) => {
      const rowIndex = Math.floor(squareIndex / boardSize);
      const columnIndex = squareIndex % boardSize;
      if (columnIndex < boardSize - 1) {
        const line = `M${columnIndex + 1} ${rowIndex}v1`;
        if (colours[squareIndex + 1] === colour) {
          thinPath += line;
        } else {
          thickPath += line;
        }
      }
      if (rowIndex < boardSize - 1) {
        const line = `M${columnIndex} ${rowIndex + 1}h1`;
        if (colours[squareIndex + boardSize] === colour) {
          thinPath += line;
        } else {
          thickPath += line;
        }
      }
    });
    const lines = createSvgElement("svg", {
      class: "board-lines",
      viewBox: `0 0 ${boardSize} ${boardSize}`,
      "aria-hidden": "true",
    });
    lines.append(createSvgElement("path", { class: "thin-lines", d: thinPath }));
    lines.append(createSvgElement("path", { class: "thick-lines", d: thickPath }));
    return lines;
  }

  // Makes the squares as large as the width and height allow, in whole pixels
  // so that every line is sharp.
  fitToScreen() {
    if (this.puzzle === null || this.holder.clientWidth === 0) {
      return;
    }
    const topOfBoard = this.holder.getBoundingClientRect().top + window.scrollY;
    const width = this.holder.clientWidth - BOARD_BORDER_PIXELS;
    let height = window.innerHeight - topOfBoard - SPACE_UNDER_BOARD_PIXELS;
    if (this.onAction === null) {
      height = window.innerHeight * DEMO_SHARE_OF_HEIGHT;
    } else if (this.isScrolledTo) {
      height = window.innerHeight - SPACE_AROUND_SCROLLED_BOARD_PIXELS;
    }
    const largestThatFits = Math.floor(Math.min(width, height) / this.puzzle.boardSize);
    const widestThatFits = Math.floor(width / this.puzzle.boardSize);
    // On a very short screen the page scrolls rather than the board shrinking
    // until it cannot be tapped.
    const comfortable = Math.max(largestThatFits, Math.min(SMALLEST_SQUARE_PIXELS + 8, widestThatFits));
    this.squarePixels = Math.min(LARGEST_SQUARE_PIXELS, comfortable);
    this.board.style.setProperty("--square-size", `${this.squarePixels}px`);
  }

  // Says whether the page scrolls to the board, which then has more room.
  setScrolledTo(isScrolledTo) {
    this.isScrolledTo = isScrolledTo;
    this.fitToScreen();
  }

  // How long a new X waits before it is drawn, so that the X's of a new crown
  // run outwards from it like a wave. An X of the player's own does not wait.
  getDrawingDelay(squareIndex, newCrowns) {
    const { boardSize } = this.puzzle;
    let shortestDistance = null;
    for (const crownSquare of newCrowns) {
      if (this.state.ruledOutSquares[crownSquare].includes(squareIndex)) {
        const rowDistance = Math.floor(squareIndex / boardSize) - Math.floor(crownSquare / boardSize);
        const columnDistance = (squareIndex % boardSize) - (crownSquare % boardSize);
        const distance = Math.hypot(rowDistance, columnDistance);
        if (shortestDistance === null || distance < shortestDistance) {
          shortestDistance = distance;
        }
      }
    }
    if (shortestDistance === null) {
      return 0;
    }
    return CROWN_DRAWING_MILLISECONDS + Math.round((shortestDistance - 1) * WAVE_MILLISECONDS_PER_SQUARE);
  }

  // Shows a GameState. `mistakeSquares` are crowns to point out as wrong.
  show(state, mistakeSquares = []) {
    this.state = state;
    const clashingSquares = state.getClashingSquares();
    const newCrowns = state.getCrownedSquares().filter((squareIndex) => {
      return this.squares[squareIndex].dataset.mark !== "crown";
    });
    this.squares.forEach((square, squareIndex) => {
      const mark = state.getShownMark(squareIndex);
      let drawnMark = MARK_NAMES[mark].toLowerCase();
      if (mark === CROSS) {
        drawnMark = "cross";
        if (state.marks[squareIndex] === EMPTY) {
          drawnMark = "ruled-out";
        }
      }
      const isClashing = clashingSquares.includes(squareIndex);
      const isHinted = state.hintedSquare === squareIndex;
      const isMistake = mistakeSquares.includes(squareIndex);
      // Set only as an X appears, because changing it later would restart it.
      if (mark === CROSS && !isCrossDrawn(square)) {
        square.style.setProperty("--drawing-delay", `${this.getDrawingDelay(squareIndex, newCrowns)}ms`);
      }
      square.dataset.mark = drawnMark;
      square.classList.toggle("is-clashing", isClashing);
      square.classList.toggle("is-hinted", isHinted);
      square.classList.toggle("is-mistake", isMistake);
      square.setAttribute("aria-label", this.describeSquare(squareIndex, mark, isClashing, isHinted));
    });
    // In a party the board can change under a drag, which has to stay visible.
    if (this.drag !== null) {
      for (const squareIndex of this.drag.squares) {
        this.previewSquare(squareIndex);
      }
    }
  }

  // What a screen reader says for a square.
  describeSquare(squareIndex, mark, isClashing, isHinted) {
    const { boardSize, colours } = this.puzzle;
    const rowNumber = Math.floor(squareIndex / boardSize) + 1;
    const columnNumber = (squareIndex % boardSize) + 1;
    let description = `Row ${rowNumber}, column ${columnNumber}, colour ${colours[squareIndex] + 1}, ${MARK_NAMES[mark]}`;
    if (isClashing) {
      description += ", clashes";
    }
    if (isHinted) {
      description += ", a crown goes here";
    }
    return description;
  }

  // Whether taps, drags and keys do anything.
  setCanPlay(canPlay) {
    this.canPlay = canPlay;
    this.board.classList.toggle("can-play", canPlay);
    if (!canPlay) {
      this.cancelDrag();
    }
  }

  // Listens for everything a player can do to the board.
  listen() {
    this.board.addEventListener("pointerdown", (event) => {
      // Every touch is felt, even while the board cannot be played.
      if (event.pointerType !== "mouse") {
        vibrateBriefly();
      }
      this.startPress(event);
    });
    this.board.addEventListener("pointermove", (event) => {
      this.movePress(event);
    });
    this.board.addEventListener("pointerup", (event) => {
      this.endPress(event);
    });
    this.board.addEventListener("pointercancel", (event) => {
      this.endPress(event);
    });
    // A screen reader presses a square without a pointer.
    this.board.addEventListener("click", (event) => {
      const square = event.target.closest(".square");
      if (event.detail === 0 && square !== null && this.canPlay) {
        this.onAction({ kind: "tap", square: this.squares.indexOf(square) });
      }
    });
    document.addEventListener("keydown", (event) => {
      this.pressKey(event);
    });
  }

  // Keeps the board fitting when the page changes size.
  watchSize() {
    new ResizeObserver(() => {
      this.fitToScreen();
    }).observe(this.holder);
    window.addEventListener("resize", () => {
      this.fitToScreen();
    });
  }

  // Where the pointer is, counted in squares from the top left corner.
  getPointerPosition(event) {
    const bounds = this.board.getBoundingClientRect();
    const border = BOARD_BORDER_PIXELS / 2;
    return {
      x: (event.clientX - bounds.left - border) / this.squarePixels,
      y: (event.clientY - bounds.top - border) / this.squarePixels,
    };
  }

  // The square at a position, or null outside the board.
  getSquareAt(position) {
    const { boardSize } = this.puzzle;
    const columnIndex = Math.floor(position.x);
    const rowIndex = Math.floor(position.y);
    if (columnIndex < 0 || rowIndex < 0 || columnIndex >= boardSize || rowIndex >= boardSize) {
      return null;
    }
    return rowIndex * boardSize + columnIndex;
  }

  // A finger or mouse button goes down. It is not yet known whether this is a
  // tap or the start of a drag.
  startPress(event) {
    if (!this.canPlay || this.drag !== null || event.button > 0) {
      return;
    }
    this.board.classList.remove("shows-keyboard");
    const position = this.getPointerPosition(event);
    const startSquare = this.getSquareAt(position);
    if (startSquare === null) {
      return;
    }
    this.board.setPointerCapture(event.pointerId);
    this.drag = {
      pointerId: event.pointerId,
      startSquare,
      position,
      // What the drag puts down. Null while it is still a tap.
      mark: null,
      squares: [],
    };
  }

  // The pointer moves. Every square between here and the last position is
  // visited, so a quick drag leaves no gaps.
  movePress(event) {
    const { drag } = this;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    const position = this.getPointerPosition(event);
    const squareCountBefore = drag.squares.length;
    if (drag.mark === null) {
      const { boardSize } = this.puzzle;
      const middleX = (drag.startSquare % boardSize) + 0.5;
      const middleY = Math.floor(drag.startSquare / boardSize) + 0.5;
      const distance = Math.max(Math.abs(position.x - middleX), Math.abs(position.y - middleY));
      if (distance < DRAG_STARTS_AFTER_SQUARES) {
        return;
      }
      // Starting on one of the player's own X's rubs out, anything else draws.
      drag.mark = CROSS;
      if (this.state.marks[drag.startSquare] === CROSS) {
        drag.mark = EMPTY;
      }
      this.paintDuringDrag(drag.startSquare);
    }
    const distanceX = position.x - drag.position.x;
    const distanceY = position.y - drag.position.y;
    const stepCount = Math.ceil(Math.max(Math.abs(distanceX), Math.abs(distanceY)) * 4);
    for (let stepIndex = 1; stepIndex <= stepCount; stepIndex += 1) {
      const passedSquare = this.getSquareAt({
        x: drag.position.x + (distanceX * stepIndex) / stepCount,
        y: drag.position.y + (distanceY * stepIndex) / stepCount,
      });
      if (passedSquare !== null) {
        this.paintDuringDrag(passedSquare);
      }
    }
    drag.position = position;
    if (drag.squares.length > squareCountBefore && event.pointerType !== "mouse") {
      vibrateBriefly();
    }
  }

  // Shows one square of a drag straight away. The whole drag is sent as one
  // action when the finger lifts, so one undo takes it back.
  paintDuringDrag(squareIndex) {
    const { drag } = this;
    if (drag.squares.includes(squareIndex) || !this.state.canPaint(squareIndex, drag.mark)) {
      return;
    }
    drag.squares.push(squareIndex);
    this.previewSquare(squareIndex);
  }

  // Draws a square as it will be once the drag is finished.
  previewSquare(squareIndex) {
    const square = this.squares[squareIndex];
    if (!isCrossDrawn(square)) {
      square.style.setProperty("--drawing-delay", "0ms");
    }
    square.dataset.mark = "empty";
    if (this.drag.mark === CROSS) {
      square.dataset.mark = "cross";
    } else if (this.state.isRuledOut(squareIndex)) {
      square.dataset.mark = "ruled-out";
    }
  }

  // The pointer lifts, which finishes the tap or the drag.
  endPress(event) {
    const { drag } = this;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    this.drag = null;
    if (drag.mark !== null) {
      this.lastTap = null;
      if (drag.squares.length > 0) {
        this.onAction({ kind: "paint", squares: drag.squares, mark: drag.mark });
      }
    } else if (event.type === "pointerup") {
      this.tapSquare(drag.startSquare);
    }
  }

  // One tap. A double tap on a square that had an X leaves the crown that its
  // first tap made, as a double tap always does.
  tapSquare(squareIndex) {
    const now = performance.now();
    const { lastTap } = this;
    const isDoubleTap =
      lastTap !== null && lastTap.square === squareIndex && now - lastTap.time < DOUBLE_TAP_MILLISECONDS;
    if (isDoubleTap) {
      this.lastTap = null;
      if (lastTap.shownMark === CROSS) {
        return;
      }
    } else {
      this.lastTap = { square: squareIndex, time: now, shownMark: this.state.getShownMark(squareIndex) };
    }
    this.onAction({ kind: "tap", square: squareIndex });
  }

  // Forgets a drag that was cut short, and shows the board without it.
  cancelDrag() {
    if (this.drag === null) {
      return;
    }
    this.drag = null;
    this.show(this.state);
  }

  // Arrow keys move a ring, Space taps, Backspace undoes and H asks for a hint.
  pressKey(event) {
    if (!this.canPlay || this.drag !== null || isModalOpen()) {
      return;
    }
    // Shortcuts such as Ctrl and H belong to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    // Keys meant for a field, or for pressing a button, are left alone.
    if (event.target.closest("input, textarea") !== null) {
      return;
    }
    const isPressKey = event.key === " " || event.key === "Enter";
    if (isPressKey && event.target.closest("button, a") !== null) {
      return;
    }
    const isArrowKey = event.key.startsWith("Arrow");
    if (isArrowKey || isPressKey) {
      event.preventDefault();
      // The first press only shows where the ring is.
      const wasShown = this.board.classList.contains("shows-keyboard");
      if (wasShown && isArrowKey) {
        this.moveKeyboardSquare(event.key);
      }
      this.showKeyboardSquare();
      if (wasShown && isPressKey) {
        this.onAction({ kind: "tap", square: this.keyboardSquare });
      }
    } else if (event.key === "Backspace") {
      event.preventDefault();
      this.onAction({ kind: "undo" });
    } else if (event.key.toLowerCase() === "h" && !event.repeat) {
      this.onAction({ kind: "hint" });
    }
  }

  // Moves the ring one square, stopping at the edge of the board.
  moveKeyboardSquare(key) {
    const { boardSize } = this.puzzle;
    const columnIndex = this.keyboardSquare % boardSize;
    const rowIndex = Math.floor(this.keyboardSquare / boardSize);
    if (key === "ArrowLeft" && columnIndex > 0) {
      this.keyboardSquare -= 1;
    } else if (key === "ArrowRight" && columnIndex < boardSize - 1) {
      this.keyboardSquare += 1;
    } else if (key === "ArrowUp" && rowIndex > 0) {
      this.keyboardSquare -= boardSize;
    } else if (key === "ArrowDown" && rowIndex < boardSize - 1) {
      this.keyboardSquare += boardSize;
    }
  }

  // Draws the ring, and tells a screen reader which square it is on.
  showKeyboardSquare() {
    this.board.classList.add("shows-keyboard");
    this.squares.forEach((square, squareIndex) => {
      square.classList.toggle("has-keyboard", squareIndex === this.keyboardSquare);
    });
    this.board.setAttribute("aria-activedescendant", `square${this.keyboardSquare}`);
    this.board.focus({ preventScroll: true });
  }
}
