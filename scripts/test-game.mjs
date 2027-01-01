// Checks the rules: levels, seeds, moves, scores and replays.
// Run with: node scripts/test-game.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { CROSS, CROWN, EMPTY, GameState } from "../main-site/js/game-state.js";
import { DIFFICULTIES, getLevelBoardSize } from "../main-site/js/levels.js";
import { findAnswers, isSolvableByLogic } from "../main-site/js/puzzle.js";
import { createReplay, linkTextToReplay, readReplay, replayToLinkText } from "../main-site/js/replay-format.js";
import { calculateScore } from "../main-site/js/score.js";
import { createPuzzleFromSeed, createSeed, parseSeed } from "../main-site/js/seed.js";

// Plays a board to the end, one crown every `turnMilliseconds`.
function solveBoard(puzzle, turnMilliseconds, hintCount = 0) {
  const state = new GameState(puzzle);
  let time = 0;
  for (let hintIndex = 0; hintIndex < hintCount; hintIndex += 1) {
    time += 10;
    state.applyAction({ time, kind: "hint" });
  }
  puzzle.crownColumns.forEach((columnIndex, rowIndex) => {
    const square = rowIndex * puzzle.boardSize + columnIndex;
    time += turnMilliseconds;
    while (state.marks[square] !== CROWN) {
      state.applyAction({ time, kind: "tap", square });
    }
  });
  return { state, time };
}

test("boards grow with the level and stop at the largest", () => {
  const sizes = [1, 5, 6, 10, 11, 99999].map((level) => {
    return getLevelBoardSize("medium", level);
  });
  assert.deepEqual(sizes, [7, 7, 8, 8, 8, 8]);
  assert.equal(getLevelBoardSize("easy", 1), 5);
  assert.equal(getLevelBoardSize("hard", 6), 10);
});

test("seeds are read however they are typed, and bad ones are refused", () => {
  const seed = parseSeed(" m12 bcdf 2345 ");
  assert.deepEqual(seed, { text: "M12-BCDF-2345", difficulty: "medium", level: 12, boardSize: 8 });
  for (const badSeed of ["", "BCDFGHJK", "M-BCDF-GHJK", "M0-BCDF-GHJK", "M07-BCDF-GHJK", "X1-BCDF-GHJK", "M1-ABCD-GHJK", "M100000-BCDF-GHJK", null]) {
    assert.equal(parseSeed(badSeed), null, String(badSeed));
  }
});

test("a seed always makes the same board, with one answer that logic can find", () => {
  for (const difficulty of DIFFICULTIES) {
    for (const level of [1, 6]) {
      const seed = parseSeed(createSeed(difficulty.id, level));
      const puzzle = createPuzzleFromSeed(seed);
      assert.equal(puzzle.boardSize, seed.boardSize);
      assert.deepEqual(puzzle, createPuzzleFromSeed(seed));
      assert.equal(findAnswers(puzzle, 2).length, 1);
      assert.equal(isSolvableByLogic(puzzle), true);
    }
  }
});

// Written down once. If this fails, every seed already shared is broken.
test("old seeds still make the board they used to", () => {
  const puzzle = createPuzzleFromSeed(parseSeed("E1-BCDF-GHJK"));
  assert.equal(puzzle.crownColumns.join(""), "24130");
  assert.equal(puzzle.colours.join(""), "4444034400333203222212222");
});

test("a tap goes from empty to X to crown to empty", () => {
  const state = new GameState(createPuzzleFromSeed(parseSeed("E1-BCDF-GHJK")));
  const seen = [1, 2, 3].map((time) => {
    state.applyAction({ time: time * 2000, kind: "tap", square: 0 });
    return state.marks[0];
  });
  assert.deepEqual(seen, [CROSS, CROWN, EMPTY]);
});

test("undo goes all the way back to the empty board", () => {
  const state = new GameState(createPuzzleFromSeed(parseSeed("M6-BCDF-GHJK")));
  let time = 0;
  for (let tapIndex = 0; tapIndex < 500; tapIndex += 1) {
    time += 300;
    state.applyAction({ time, kind: "tap", square: (tapIndex * 7) % 64 });
  }
  while (state.canUndo()) {
    state.applyAction({ time, kind: "undo" });
  }
  assert.ok(state.marks.every((mark) => {
    return mark === EMPTY;
  }));
});

test("scores grow with size, pace and level, and shrink with hints", () => {
  const easyPuzzle = createPuzzleFromSeed(parseSeed("E1-BCDF-GHJK"));
  const hardPuzzle = createPuzzleFromSeed(parseSeed("H1-BCDF-GHJK"));
  const score = (puzzle, turnMilliseconds, level, isTimed, hintCount) => {
    const { state, time } = solveBoard(puzzle, turnMilliseconds, hintCount);
    return calculateScore(state, time, level, isTimed).total;
  };
  const plain = score(easyPuzzle, 8000, 1, true, 0);
  assert.ok(score(hardPuzzle, 8000, 1, true, 0) > plain);
  assert.ok(score(easyPuzzle, 2000, 1, true, 0) > plain);
  assert.ok(score(easyPuzzle, 8000, 40, true, 0) > plain);
  assert.ok(score(easyPuzzle, 8000, 1, true, 1) < plain);
  assert.ok(score(easyPuzzle, 8000, 1, false, 0) < plain);
  // Without a clock, the pace makes no difference.
  assert.equal(score(easyPuzzle, 2000, 1, false, 0), score(easyPuzzle, 60000, 1, false, 0));
});

test("a replay survives the trip through a link, and a damaged one is refused", async () => {
  const seed = parseSeed("M6-BCDF-GHJK");
  const { state, time } = solveBoard(createPuzzleFromSeed(seed), 4000);
  const replay = createReplay("solo", seed.text, true, ["Ada"], [{ player: 0, duration: time, actions: state.actions }]);
  const linkText = await replayToLinkText(replay);
  const opened = await linkTextToReplay(linkText);
  assert.deepEqual(opened.replay, replay);
  assert.deepEqual(opened.boards[0].actions, state.actions);
  assert.equal(await linkTextToReplay(linkText.slice(0, -5)), null);
  assert.equal(readReplay({ ...replay, kind: "race", players: ["Ada", "Ben"], boards: [replay.boards[0], replay.boards[0]] }), null);
});
