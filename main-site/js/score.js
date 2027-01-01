// What a game is worth. The page shows it and the server works it out again
// from the moves, so a browser can never simply claim a score.
//
// The score grows with:
//   progress      each crown is worth more than the one before it
//   each turn     a crown placed soon after the last one earns up to half again
//   difficulty    bigger boards multiply every point
//   the level     1% more for each level climbed, up to double
//   the game      finishing adds a bonus, and finishing fast up to triples it
// Hints take a quarter off each, down to a quarter of the score.
// A level dealt without a connection earns no turn or speed bonus, because
// nobody else saw its clock.
// Only whole numbers are used, so every device gets the same answer.

// Points multiplier, in percent, and the time in seconds within which a board
// earns its whole speed bonus.
const BOARD_RULES = {
  5: { sizePercent: 100, fullSpeedSeconds: 8 },
  6: { sizePercent: 130, fullSpeedSeconds: 12 },
  7: { sizePercent: 170, fullSpeedSeconds: 20 },
  8: { sizePercent: 220, fullSpeedSeconds: 32 },
  9: { sizePercent: 280, fullSpeedSeconds: 50 },
  10: { sizePercent: 350, fullSpeedSeconds: 75 },
};

// The first crown earns this, the second twice this, and so on.
const POINTS_PER_CROWN_STEP = 10;
const FINISH_POINTS = 200;

// A turn is the time from one crown to the next.
const MOST_TURN_BONUS_PERCENT = 50;
const FAST_TURN_MILLISECONDS = 3000;
const SLOW_TURN_MILLISECONDS = 30000;

const MOST_SPEED_BONUS_PERCENT = 200;
const MOST_LEVEL_BONUS_PERCENT = 100;
const HINT_COST_PERCENT = 25;
const LEAST_HINT_PERCENT = 25;

// The extra percentage for how far the player has climbed.
function getLevelPercent(level) {
  return 100 + Math.min(MOST_LEVEL_BONUS_PERCENT, level - 1);
}

// The extra percentage for one turn: all of it when fast, none when slow, and
// evenly in between.
function getTurnBonusPercent(turnMilliseconds) {
  if (turnMilliseconds <= FAST_TURN_MILLISECONDS) {
    return MOST_TURN_BONUS_PERCENT;
  }
  if (turnMilliseconds >= SLOW_TURN_MILLISECONDS) {
    return 0;
  }
  const timeLeft = SLOW_TURN_MILLISECONDS - turnMilliseconds;
  return Math.floor((MOST_TURN_BONUS_PERCENT * timeLeft) / (SLOW_TURN_MILLISECONDS - FAST_TURN_MILLISECONDS));
}

// The extra percentage for the whole game's time.
function getSpeedBonusPercent(boardSize, gameMilliseconds) {
  const fullSpeedMilliseconds = BOARD_RULES[boardSize].fullSpeedSeconds * 1000;
  if (gameMilliseconds <= fullSpeedMilliseconds) {
    return MOST_SPEED_BONUS_PERCENT;
  }
  return Math.floor((MOST_SPEED_BONUS_PERCENT * fullSpeedMilliseconds) / gameMilliseconds);
}

// Works out the score of a board. `gameMilliseconds` is how long the game took
// and only matters once the board is solved. `isTimed` is false for a level
// dealt without a connection.
// The live score counts every crown that does not clash, right or wrong, so
// watching it never gives the answer away.
export function calculateScore(state, gameMilliseconds, level, isTimed) {
  const { boardSize } = state.puzzle;
  const clashingSquares = new Set(state.getClashingSquares());
  const crownTimes = [];
  for (const [square, time] of state.crownTimes) {
    if (!clashingSquares.has(square)) {
      crownTimes.push(time);
    }
  }
  crownTimes.sort((first, second) => {
    return first - second;
  });

  let crownPoints = 0;
  let turnPoints = 0;
  let previousTime = 0;
  crownTimes.forEach((time, crownIndex) => {
    const points = POINTS_PER_CROWN_STEP * (crownIndex + 1);
    crownPoints += points;
    if (isTimed) {
      turnPoints += Math.floor((points * getTurnBonusPercent(time - previousTime)) / 100);
    }
    previousTime = time;
  });
  // Trying crowns everywhere spreads the turn bonus thin, so guessing fast
  // does not pay.
  if (state.crownsTried > boardSize) {
    turnPoints = Math.floor((turnPoints * boardSize) / state.crownsTried);
  }

  let finishPoints = 0;
  let speedBonusPercent = 0;
  if (state.isSolved) {
    finishPoints = FINISH_POINTS;
    if (isTimed) {
      speedBonusPercent = getSpeedBonusPercent(boardSize, gameMilliseconds);
    }
  }
  const { sizePercent } = BOARD_RULES[boardSize];
  const levelPercent = getLevelPercent(level);
  const hintPercent = Math.max(LEAST_HINT_PERCENT, 100 - HINT_COST_PERCENT * state.hintsUsed);

  const sizedPoints = Math.floor(((crownPoints + turnPoints + finishPoints) * sizePercent) / 100);
  const levelPoints = Math.floor((sizedPoints * levelPercent) / 100);
  const speedPoints = Math.floor((levelPoints * speedBonusPercent) / 100);
  const total = Math.floor(((levelPoints + speedPoints) * hintPercent) / 100);
  return { total, levelPercent, speedBonusPercent, hintPercent };
}
