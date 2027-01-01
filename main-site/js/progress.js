// The next level for each difficulty, kept in this browser.

import { DIFFICULTIES, HIGHEST_LEVEL, isLevel } from "./levels.js";
import { readObject, saveObject } from "./storage.js";

const PROGRESS_KEY = "uwuqueens.progress";

// Kept in memory too, for when storage is blocked or full.
const nextLevels = {};
let canSave = true;

// Reads what was saved, ignoring anything that is not a level.
function readProgress() {
  if (!canSave) {
    return;
  }
  const saved = readObject(PROGRESS_KEY, {});
  for (const difficulty of DIFFICULTIES) {
    if (isLevel(saved[difficulty.id])) {
      nextLevels[difficulty.id] = saved[difficulty.id];
    }
  }
}

// The level the player is on.
export function getNextLevel(difficultyId) {
  readProgress();
  if (nextLevels[difficultyId] === undefined) {
    return 1;
  }
  return nextLevels[difficultyId];
}

// Moves on after a level is solved. Playing an old level again changes nothing.
export function completeLevel(difficultyId, level) {
  const followingLevel = Math.min(HIGHEST_LEVEL, level + 1);
  nextLevels[difficultyId] = Math.max(getNextLevel(difficultyId), followingLevel);
  canSave = saveObject(PROGRESS_KEY, nextLevels);
}

// Goes back to a level that the server would not take, so that it can be
// played again and no level is missing below the next one.
export function returnToLevel(difficultyId, level) {
  nextLevels[difficultyId] = Math.min(getNextLevel(difficultyId), level);
  canSave = saveObject(PROGRESS_KEY, nextLevels);
}
