// Anti-cheat: plays a finished level again on the server and works out its score.
// Nothing the browser says about the board or the score is trusted.

import { playActions } from "../../js/game-state.js";
import { packActions, unpackActions } from "../../js/replay-format.js";
import { calculateScore } from "../../js/score.js";
import { createPuzzleFromSeed } from "../../js/seed.js";
import { HttpError } from "./http.js";

// The browser's clock may run this far ahead of the server's.
const CLOCK_SLACK_MILLISECONDS = 2000;
// Time allowed for the start and finish requests to travel.
const TRAVEL_MILLISECONDS = 3000;
// Nobody solves a board faster than this for each of its rows.
const FASTEST_MILLISECONDS_PER_ROW = 700;
// Moves closer together than this are faster than a person's finger.
const QUICK_MOVE_MILLISECONDS = 50;

// Refuses a game, with a message the player can read.
function refuse(code, message) {
  throw new HttpError(422, code, message);
}

// Whether more than a quarter of the moves came almost at once.
function hasTooManyQuickMoves(actions) {
  let quickMoves = 0;
  for (let actionIndex = 1; actionIndex < actions.length; actionIndex += 1) {
    if (actions[actionIndex].time - actions[actionIndex - 1].time < QUICK_MOVE_MILLISECONDS) {
      quickMoves += 1;
    }
  }
  return quickMoves * 4 > actions.length;
}

// Checks a finished level. `seed` is what parseSeed returned.
// `elapsedMilliseconds` is the time since the server started the level, or null
// when the server's clock cannot be used, which makes the level untimed.
// Returns { score, duration, isTimed, hintsUsed, packedActions } or throws.
export function verifyGame({ seed, packedActions, claimedDuration, elapsedMilliseconds }) {
  if (!Number.isInteger(claimedDuration) || claimedDuration < 0) {
    refuse("bad_duration", "The game's time could not be read.");
  }
  const puzzle = createPuzzleFromSeed(seed);
  const actions = unpackActions(packedActions, puzzle.colours.length);
  if (actions === null || actions.length === 0) {
    refuse("bad_actions", "The game's moves could not be read.");
  }

  // Every move must be allowed, and the last one must finish the board.
  const state = playActions(puzzle, actions);
  if (state.actions.length !== actions.length) {
    refuse("illegal_move", "One of the moves is not possible on this board.");
  }
  if (!state.isSolved) {
    refuse("not_solved", "The board is not solved yet.");
  }

  // The times must make sense, and be slow enough for a person.
  if (claimedDuration !== actions[actions.length - 1].time) {
    refuse("bad_duration", "The game's time does not match its moves.");
  }
  if (claimedDuration < puzzle.boardSize * FASTEST_MILLISECONDS_PER_ROW) {
    refuse("too_fast", "That was solved too quickly to be ranked.");
  }
  if (hasTooManyQuickMoves(actions)) {
    refuse("moves_too_quick", "Those moves came too quickly to be ranked.");
  }

  const isTimed = elapsedMilliseconds !== null;
  let duration = claimedDuration;
  if (isTimed) {
    if (claimedDuration > elapsedMilliseconds + CLOCK_SLACK_MILLISECONDS) {
      refuse("clock_mismatch", "The game's time is longer than the time since it started.");
    }
    // Waiting on the server's clock counts, even if the browser's timer says less.
    duration = Math.max(claimedDuration, Math.floor(elapsedMilliseconds) - TRAVEL_MILLISECONDS);
  }
  return {
    score: calculateScore(state, duration, seed.level, isTimed).total,
    duration,
    isTimed,
    hintsUsed: state.hintsUsed,
    // Written again from what was read, so nothing extra is stored.
    packedActions: packActions(state.actions),
  };
}
