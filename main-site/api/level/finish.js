// POST /api/level/finish { playId, gameId, seed, clientKey, duration, actions, name }
//   -> { score, duration, isTimed, standing, rankingError }
// Checks a solved level, records it once and, when a name is given, ranks it.
// gameId is null for a level dealt offline. `actions` is what packActions makes.
// rankingError is only there when the level was recorded but not ranked.

import { LONGEST_GAME_MILLISECONDS } from "../../js/replay-format.js";
import { parseSeed } from "../../js/seed.js";
import { endpoint, HttpError, limitRequests, readClientKey, readGameId, readPlayId } from "../_lib/http.js";
import { cleanName } from "../_lib/names.js";
import { rankPlay } from "../_lib/standing.js";
import { callDatabaseFunction, databaseRequest } from "../_lib/supabase.js";
import { verifyGame } from "../_lib/verify.js";

const REFUSALS = {
  not_yours: [403, "That level was played in another browser."],
  level_done: [409, "This browser has already recorded that level."],
};

// Turns a refusal into an error.
function refusal(status) {
  const [httpStatus, message] = REFUSALS[status];
  return new HttpError(httpStatus, status, message);
}

// The already recorded result for this play id, or null.
async function findPlay(playId, clientKey) {
  const query = `uwuqueens_plays?id=eq.${playId}&select=client_key,score,duration_milliseconds,is_timed`;
  const [play] = await databaseRequest(query);
  if (play === undefined) {
    return null;
  }
  if (play.client_key !== clientKey) {
    throw refusal("not_yours");
  }
  return play;
}

// Finds the started level, if the server still has it. Returns its id and the
// time since it started, each null when it cannot be used.
async function findStartedGame(gameId, clientKey, seed) {
  const nothing = { gameId: null, elapsedMilliseconds: null };
  if (gameId === null) {
    return nothing;
  }
  const [game] = await databaseRequest(`uwuqueens_games?id=eq.${gameId}&select=client_key,seed,created_at`);
  // Tidied away: record it untimed, so the player's run of levels is not broken.
  if (game === undefined) {
    return nothing;
  }
  if (game.client_key !== clientKey) {
    throw refusal("not_yours");
  }
  if (game.seed !== seed.text) {
    throw new HttpError(409, "wrong_seed", "That is not the board this level was started with.");
  }
  const elapsedMilliseconds = Date.now() - Date.parse(game.created_at);
  if (elapsedMilliseconds > LONGEST_GAME_MILLISECONDS) {
    return { gameId, elapsedMilliseconds: null };
  }
  return { gameId, elapsedMilliseconds };
}

// Checks a level that has not been recorded yet, then records it.
async function recordPlay(playId, clientKey, body) {
  let sentGameId = null;
  if (body.gameId !== undefined && body.gameId !== null) {
    sentGameId = readGameId(body.gameId);
  }
  const seed = parseSeed(body.seed);
  if (seed === null) {
    throw new HttpError(400, "bad_seed", "That seed could not be read.");
  }
  const started = await findStartedGame(sentGameId, clientKey, seed);
  const result = verifyGame({
    seed,
    packedActions: body.actions,
    claimedDuration: body.duration,
    elapsedMilliseconds: started.elapsedMilliseconds,
  });
  const [saved] = await callDatabaseFunction("uwuqueens_record_play", {
    given_play_id: playId,
    given_client_key: clientKey,
    given_difficulty: seed.difficulty,
    given_level: seed.level,
    given_seed: seed.text,
    given_game_id: started.gameId,
    given_is_timed: result.isTimed,
    given_score: result.score,
    given_hints_used: result.hintsUsed,
    given_duration_milliseconds: result.duration,
    given_actions: result.packedActions,
  });
  if (saved.status !== "ok") {
    throw refusal(saved.status);
  }
  return saved;
}

export default endpoint("POST", async ({ request, body }) => {
  const playId = readPlayId(body.playId);
  const clientKey = readClientKey(body.clientKey);
  // Checked before anything is recorded, so a bad name records nothing.
  let name = null;
  if (body.name !== undefined && body.name !== null) {
    name = cleanName(body.name);
  }
  await limitRequests(request, "finish", 200, 600);

  let play = await findPlay(playId, clientKey);
  if (play === null) {
    // Levels dealt offline are the easiest to fake, so they are taken more
    // slowly. A browser with more of them waiting sends the rest later.
    if (body.gameId === undefined || body.gameId === null) {
      await limitRequests(request, "finish-offline", 60, 600);
    }
    play = await recordPlay(playId, clientKey, body);
  }
  const reply = {
    score: play.score,
    duration: play.duration_milliseconds,
    isTimed: play.is_timed,
    standing: null,
  };
  if (name === null) {
    return reply;
  }
  try {
    reply.standing = await rankPlay(playId, clientKey, name);
  } catch (error) {
    // A refused ranking is reported; anything else fails the request.
    if (!(error instanceof HttpError)) {
      throw error;
    }
    reply.rankingError = { error: error.code, message: error.message };
  }
  return reply;
});
