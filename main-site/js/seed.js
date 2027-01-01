// Seeds: short codes such as "M12-BCDF-GHJK" that always make the same board.
// The front says the difficulty (E, M or H) and the level, which decide how big
// the board is. The eight characters after it choose the puzzle.

import { DIFFICULTIES, getDifficulty, getLevelBoardSize, isLevel } from "./levels.js";
import { PuzzleMaker } from "./puzzle.js";

// No vowels, so a seed cannot spell a word, and no 0, O, 1 or I to mix up.
const SEED_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
const SEED_LENGTH = 8;

// A new random seed, as text, for a level of this difficulty.
export function createSeed(difficultyId, level) {
  // Random bytes at or above this limit are skipped, or some letters would
  // come up more often than others.
  const fairLimit = 256 - (256 % SEED_ALPHABET.length);
  let letters = "";
  while (letters.length < SEED_LENGTH) {
    const [randomByte] = crypto.getRandomValues(new Uint8Array(1));
    if (randomByte < fairLimit) {
      letters += SEED_ALPHABET[randomByte % SEED_ALPHABET.length];
    }
  }
  return formatSeed(getDifficulty(difficultyId), level, letters);
}

// Writes a seed the way it is shown: "M12-BCDF-GHJK".
function formatSeed(difficulty, level, letters) {
  return `${difficulty.letter}${level}-${letters.slice(0, 4)}-${letters.slice(4)}`;
}

// Reads a seed somebody typed or pasted. Spaces, dashes and small letters are
// all fine. Returns { text, difficulty, level, boardSize }, where difficulty is
// an id such as "medium", or null when it is not a seed.
export function parseSeed(input) {
  if (typeof input !== "string" || input.length > 40) {
    return null;
  }
  // Keep only letters and digits. The last eight are always the puzzle, so the
  // level's digits never run into them.
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const letters = cleaned.slice(-SEED_LENGTH);
  const levelText = cleaned.slice(1, -SEED_LENGTH);
  const level = Number(levelText);
  const difficulty = DIFFICULTIES.find((choice) => {
    return choice.letter === cleaned[0];
  });
  // Written back and compared, so "007" and "1E3" are not levels.
  if (letters.length !== SEED_LENGTH || difficulty === undefined || !isLevel(level) || String(level) !== levelText) {
    return null;
  }
  for (const letter of letters) {
    if (!SEED_ALPHABET.includes(letter)) {
      return null;
    }
  }
  return {
    text: formatSeed(difficulty, level, letters),
    difficulty: difficulty.id,
    level,
    boardSize: getLevelBoardSize(difficulty.id, level),
  };
}

// Turns text into a repeatable random number source. The same text always
// gives the same numbers, in every browser and on the server.
// The text becomes one 32-bit number (the FNV-1a hash), which then drives the
// well-known "mulberry32" generator. Both need bit operations to stay exact.
function createSeededRandom(text) {
  let state = 2166136261;
  for (const character of text) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// The puzzle a seed stands for. `seed` is what parseSeed returned.
export function createPuzzleFromSeed(seed) {
  return new PuzzleMaker(seed.boardSize, createSeededRandom(seed.text)).make();
}
