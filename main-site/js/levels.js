// Difficulties and levels. Each difficulty has its own endless run of levels,
// and its board grows by a row every few levels until it reaches its largest.
// Changing these sizes changes the board of every seed already shared.

export const HIGHEST_LEVEL = 99999;

const LEVELS_PER_SIZE = 5;

export const DIFFICULTIES = [
  { id: "easy", letter: "E", label: "Easy", firstSize: 5, largestSize: 6 },
  { id: "medium", letter: "M", label: "Medium", firstSize: 7, largestSize: 8 },
  { id: "hard", letter: "H", label: "Hard", firstSize: 9, largestSize: 10 },
];

// The difficulty with this id, or undefined.
export function getDifficulty(difficultyId) {
  return DIFFICULTIES.find((difficulty) => {
    return difficulty.id === difficultyId;
  });
}

// Whether a value is a level number the game has.
export function isLevel(value) {
  return Number.isInteger(value) && value >= 1 && value <= HIGHEST_LEVEL;
}

// How many rows a level's board has.
export function getLevelBoardSize(difficultyId, level) {
  const difficulty = getDifficulty(difficultyId);
  const extraRows = Math.floor((level - 1) / LEVELS_PER_SIZE);
  return Math.min(difficulty.largestSize, difficulty.firstSize + extraRows);
}
