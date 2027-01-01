// The puzzle itself: how a board is made, solved and checked.
// No page code here, so the browser and the server run exactly the same file.
//
// A puzzle is { boardSize, colours, crownColumns }:
//   boardSize     squares along one side
//   colours       one colour number per square, row by row
//   crownColumns  the answer: for each row, the column its crown goes in
//
// Every seed is turned into a board by this file. Changing how a board is made
// would change what old seeds and old replays show, so leave that order alone.

// How many squares may change colour before a board is given up as hopeless.
const MOST_COLOUR_CHANGES = 60;
// More one-square colours than this would give too much away.
const MOST_SINGLE_SQUARE_COLOURS = 2;

// Lists the answers to a board, stopping once `limit` have been found.
export function findAnswers(puzzle, limit) {
  const { boardSize, colours } = puzzle;
  const answers = [];
  const chosenColumns = [];
  // True for each column and colour that already has its crown.
  const usedColumns = new Array(boardSize).fill(false);
  const usedColours = new Array(boardSize).fill(false);

  // Tries every column in this row, then moves on to the next row.
  function fillRow(row) {
    if (row === boardSize) {
      answers.push(chosenColumns.slice());
      return;
    }
    for (let column = 0; column < boardSize; column += 1) {
      if (answers.length >= limit) {
        break;
      }
      const colour = colours[row * boardSize + column];
      const touchesCrownAbove = row > 0 && Math.abs(chosenColumns[row - 1] - column) < 2;
      if (usedColumns[column] || usedColours[colour] || touchesCrownAbove) {
        continue;
      }
      usedColumns[column] = true;
      usedColours[colour] = true;
      chosenColumns[row] = column;
      fillRow(row + 1);
      usedColumns[column] = false;
      usedColours[colour] = false;
    }
    chosenColumns.length = row;
  }

  fillRow(0);
  return answers;
}

// For every square, the list of squares a crown there rules out:
// its row, its column, its colour and the squares around it.
export function findRuledOutSquares(puzzle) {
  const { boardSize, colours } = puzzle;
  return colours.map((crownColour, crownSquare) => {
    const crownRow = Math.floor(crownSquare / boardSize);
    const crownColumn = crownSquare % boardSize;
    const ruledOut = [];
    colours.forEach((otherColour, otherSquare) => {
      if (otherSquare === crownSquare) {
        return;
      }
      const rowDistance = Math.abs(Math.floor(otherSquare / boardSize) - crownRow);
      const columnDistance = Math.abs((otherSquare % boardSize) - crownColumn);
      const sharesLine = rowDistance === 0 || columnDistance === 0;
      const sharesColour = otherColour === crownColour;
      const touchesCorner = rowDistance === 1 && columnDistance === 1;
      if (sharesLine || sharesColour || touchesCorner) {
        ruledOut.push(otherSquare);
      }
    });
    return ruledOut;
  });
}

// Counts the true values in a list of true and false.
function countTrue(flags) {
  return flags.filter((flag) => {
    return flag;
  }).length;
}

// Every way to choose two or three numbers from 0 up to `total`, in the order
// the solver tries them.
function listSmallGroups(total) {
  const groups = [];
  for (let first = 0; first < total; first += 1) {
    for (let second = first + 1; second < total; second += 1) {
      groups.push([first, second]);
      for (let third = second + 1; third < total; third += 1) {
        groups.push([first, second, third]);
      }
    }
  }
  return groups;
}

// Solves a board the way a careful player would, by reasoning alone. Two kinds
// of reasoning are used, over and over, until neither helps:
//   1. A square is closed when a crown there would leave some row, column or
//      colour with nowhere to put its own crown.
//   2. When two or three colours fit only in as many rows or columns (or the
//      other way round), nothing else may use those rows or columns.
class LogicSolver {
  // Starts with every square open.
  constructor(puzzle) {
    const { boardSize, colours } = puzzle;
    this.boardSize = boardSize;
    this.squareCount = boardSize * boardSize;
    this.isOpen = new Array(this.squareCount).fill(true);
    this.ruledOutSets = findRuledOutSquares(puzzle).map((squares) => {
      return new Set(squares);
    });
    this.smallGroups = listSmallGroups(boardSize);

    // Which row, column and colour each square belongs to.
    this.groupNumbers = { row: [], column: [], colour: colours };
    for (let square = 0; square < this.squareCount; square += 1) {
      this.groupNumbers.row.push(Math.floor(square / boardSize));
      this.groupNumbers.column.push(square % boardSize);
    }
    // The squares of every row, every column and every colour.
    this.squaresOf = {
      row: this.listGroups("row"),
      column: this.listGroups("column"),
      colour: this.listGroups("colour"),
    };
    this.everyGroup = [...this.squaresOf.row, ...this.squaresOf.column, ...this.squaresOf.colour];
  }

  // The squares of each group of one kind, such as each row.
  listGroups(kind) {
    const groups = [];
    for (let groupNumber = 0; groupNumber < this.boardSize; groupNumber += 1) {
      groups.push([]);
    }
    this.groupNumbers[kind].forEach((groupNumber, square) => {
      groups[groupNumber].push(square);
    });
    return groups;
  }

  // Whether a crown here would leave some other group without an open square.
  blocksAGroup(square) {
    return this.everyGroup.some((group) => {
      if (group.includes(square)) {
        return false;
      }
      return group.every((member) => {
        return !this.isOpen[member] || this.ruledOutSets[square].has(member);
      });
    });
  }

  // Reasoning 1. Returns true when at least one square was closed.
  closeImpossibleSquares() {
    let closedAny = false;
    for (let square = 0; square < this.squareCount; square += 1) {
      if (this.isOpen[square] && this.blocksAGroup(square)) {
        this.isOpen[square] = false;
        closedAny = true;
      }
    }
    return closedAny;
  }

  // For each group of one kind, such as each colour, the lines of the crossing
  // kind, such as rows, in which it still has an open square.
  findCrossingLines(kind, crossingKind) {
    return this.squaresOf[kind].map((group) => {
      const lines = new Set();
      for (const square of group) {
        if (this.isOpen[square]) {
          lines.add(this.groupNumbers[crossingKind][square]);
        }
      }
      return lines;
    });
  }

  // Reasoning 2, for one pair of kinds such as colours that fill rows. Returns
  // true when at least one square was closed.
  closeCrowdedLines(kind, crossingKind) {
    let closedAny = false;
    const crossingLines = this.findCrossingLines(kind, crossingKind);
    for (const members of this.smallGroups) {
      const sharedLines = new Set();
      for (const member of members) {
        for (const line of crossingLines[member]) {
          sharedLines.add(line);
        }
      }
      if (sharedLines.size === members.length && this.closeOtherSquares(kind, members, crossingKind, sharedLines)) {
        closedAny = true;
      }
    }
    return closedAny;
  }

  // Closes the squares on these lines that belong to none of the members.
  // Returns true when at least one square was closed.
  closeOtherSquares(kind, members, crossingKind, lines) {
    let closedAny = false;
    for (let square = 0; square < this.squareCount; square += 1) {
      const isOnLine = lines.has(this.groupNumbers[crossingKind][square]);
      const belongsToMembers = members.includes(this.groupNumbers[kind][square]);
      if (this.isOpen[square] && isOnLine && !belongsToMembers) {
        this.isOpen[square] = false;
        closedAny = true;
      }
    }
    return closedAny;
  }

  // Reasons until nothing more can be closed. The harder reasoning is only
  // used when the easier one is stuck.
  closeEverythingPossible() {
    const pairsOfKinds = [
      ["colour", "row"],
      ["colour", "column"],
      ["row", "colour"],
      ["column", "colour"],
    ];
    let madeProgress = true;
    while (madeProgress) {
      madeProgress = this.closeImpossibleSquares();
      if (!madeProgress) {
        for (const [kind, crossingKind] of pairsOfKinds) {
          if (this.closeCrowdedLines(kind, crossingKind)) {
            madeProgress = true;
          }
        }
      }
    }
  }

  // Whether exactly one open square is left for every crown.
  isSolved() {
    const everyGroupHasACrown = this.everyGroup.every((group) => {
      return group.some((square) => {
        return this.isOpen[square];
      });
    });
    return countTrue(this.isOpen) === this.boardSize && everyGroupHasACrown;
  }
}

// Whether a player can solve the board by reasoning alone, with no guessing.
export function isSolvableByLogic(puzzle) {
  const solver = new LogicSolver(puzzle);
  solver.closeEverythingPossible();
  return solver.isSolved();
}

// The squares directly above, right, below and left of a square.
function findNeighbours(boardSize, square) {
  const neighbours = [];
  const column = square % boardSize;
  if (square >= boardSize) {
    neighbours.push(square - boardSize);
  }
  if (column < boardSize - 1) {
    neighbours.push(square + 1);
  }
  if (square + boardSize < boardSize * boardSize) {
    neighbours.push(square + boardSize);
  }
  if (column > 0) {
    neighbours.push(square - 1);
  }
  return neighbours;
}

// Whether a colour stays in one piece when this square leaves it.
function staysConnectedWithout(boardSize, colours, leavingSquare) {
  const colour = colours[leavingSquare];
  const remaining = [];
  colours.forEach((otherColour, square) => {
    if (square !== leavingSquare && otherColour === colour) {
      remaining.push(square);
    }
  });
  if (remaining.length === 0) {
    return false;
  }
  const reached = new Set([remaining[0]]);
  const toVisit = [remaining[0]];
  while (toVisit.length > 0) {
    const square = toVisit.pop();
    for (const neighbour of findNeighbours(boardSize, square)) {
      const isSameColour = neighbour !== leavingSquare && colours[neighbour] === colour;
      if (isSameColour && !reached.has(neighbour)) {
        reached.add(neighbour);
        toVisit.push(neighbour);
      }
    }
  }
  return reached.size === remaining.length;
}

// How many colours cover only one square.
function countSingleSquareColours(colours) {
  const squaresPerColour = new Map();
  for (const colour of colours) {
    let count = 0;
    if (squaresPerColour.has(colour)) {
      count = squaresPerColour.get(colour);
    }
    squaresPerColour.set(colour, count + 1);
  }
  let singles = 0;
  for (const count of squaresPerColour.values()) {
    if (count === 1) {
      singles += 1;
    }
  }
  return singles;
}

// Makes one puzzle. Crowns go down first, a colour grows from each crown until
// the board is full, and squares change colour until only one answer is left.
// `random` returns a number from 0 up to 1, like Math.random.
export class PuzzleMaker {
  // Nothing is made until make() is called.
  constructor(boardSize, random) {
    this.boardSize = boardSize;
    this.random = random;
    this.puzzle = null;
  }

  // Picks one item of a list at random.
  pickOne(list) {
    return list[Math.floor(this.random() * list.length)];
  }

  // Puts one crown in each row, with no two sharing a column or touching.
  placeCrowns() {
    for (;;) {
      const freeColumns = [];
      for (let column = 0; column < this.boardSize; column += 1) {
        freeColumns.push(column);
      }
      const crownColumns = [];
      while (freeColumns.length > 0) {
        const fittingColumns = freeColumns.filter((column) => {
          if (crownColumns.length === 0) {
            return true;
          }
          return Math.abs(crownColumns[crownColumns.length - 1] - column) > 1;
        });
        if (fittingColumns.length === 0) {
          break;
        }
        const column = this.pickOne(fittingColumns);
        crownColumns.push(column);
        freeColumns.splice(freeColumns.indexOf(column), 1);
      }
      if (freeColumns.length === 0) {
        return crownColumns;
      }
    }
  }

  // Grows a colour from each crown until no square is empty. Some colours are
  // keener to grow than others, so they end up in all sizes.
  growColours(crownColumns) {
    const { boardSize } = this;
    const colours = new Array(boardSize * boardSize).fill(-1);
    const keenness = crownColumns.map(() => {
      return 0.1 + this.random() ** 2;
    });
    crownColumns.forEach((column, row) => {
      colours[row * boardSize + column] = row;
    });

    for (let squaresLeft = boardSize * boardSize - boardSize; squaresLeft > 0; squaresLeft -= 1) {
      // The empty squares next to each colour.
      const edgeSquares = crownColumns.map(() => {
        return [];
      });
      colours.forEach((colour, square) => {
        if (colour >= 0) {
          return;
        }
        for (const neighbour of findNeighbours(boardSize, square)) {
          if (colours[neighbour] >= 0) {
            edgeSquares[colours[neighbour]].push(square);
          }
        }
      });

      // Choose which colour grows, the keener ones more often.
      let totalKeenness = 0;
      keenness.forEach((amount, colour) => {
        if (edgeSquares[colour].length > 0) {
          totalKeenness += amount;
        }
      });
      let remainingKeenness = this.random() * totalKeenness;
      let growingColour = -1;
      edgeSquares.forEach((squares, colour) => {
        if (squares.length > 0 && remainingKeenness >= 0) {
          growingColour = colour;
          remainingKeenness -= keenness[colour];
        }
      });
      colours[this.pickOne(edgeSquares[growingColour])] = growingColour;
    }
    return colours;
  }

  // Changes colours until the crowns are the only answer. Returns false when
  // the board cannot be saved.
  removeOtherAnswers(puzzle) {
    const { boardSize, colours, crownColumns } = puzzle;
    for (let changeCount = 0; ; changeCount += 1) {
      const otherAnswer = findAnswers(puzzle, 2).find((answer) => {
        return answer.some((column, row) => {
          return column !== crownColumns[row];
        });
      });
      if (otherAnswer === undefined) {
        return true;
      }
      // A square of the other answer joins a neighbouring colour. That colour
      // would then need two crowns in the other answer, which rules it out.
      const possibleChanges = [];
      otherAnswer.forEach((column, row) => {
        const square = row * boardSize + column;
        if (column === crownColumns[row] || !staysConnectedWithout(boardSize, colours, square)) {
          return;
        }
        for (const neighbour of findNeighbours(boardSize, square)) {
          if (colours[neighbour] !== colours[square]) {
            possibleChanges.push({ square, colour: colours[neighbour] });
          }
        }
      });
      if (possibleChanges.length === 0 || changeCount >= MOST_COLOUR_CHANGES) {
        return false;
      }
      const change = this.pickOne(possibleChanges);
      colours[change.square] = change.colour;
    }
  }

  // Shuffles which number each colour has, since the numbers would otherwise
  // say which row each crown is in.
  shuffleColourNumbers(colours) {
    const shuffledNumbers = [];
    for (let colour = 0; colour < this.boardSize; colour += 1) {
      shuffledNumbers.push(colour);
    }
    for (let last = this.boardSize - 1; last > 0; last -= 1) {
      const chosen = Math.floor(this.random() * (last + 1));
      const swapped = shuffledNumbers[last];
      shuffledNumbers[last] = shuffledNumbers[chosen];
      shuffledNumbers[chosen] = swapped;
    }
    return colours.map((colour) => {
      return shuffledNumbers[colour];
    });
  }

  // One attempt at a puzzle. Returns true once there is one to play.
  tryOnce() {
    const crownColumns = this.placeCrowns();
    const puzzle = { boardSize: this.boardSize, colours: this.growColours(crownColumns), crownColumns };
    if (!this.removeOtherAnswers(puzzle)) {
      return false;
    }
    if (countSingleSquareColours(puzzle.colours) > MOST_SINGLE_SQUARE_COLOURS || !isSolvableByLogic(puzzle)) {
      return false;
    }
    puzzle.colours = this.shuffleColourNumbers(puzzle.colours);
    this.puzzle = puzzle;
    return true;
  }

  // Keeps trying until there is a puzzle, then returns it.
  make() {
    while (this.puzzle === null) {
      this.tryOnce();
    }
    return this.puzzle;
  }
}
