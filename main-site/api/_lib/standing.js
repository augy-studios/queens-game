// Puts a recorded level on the leaderboard and reports the name's places.

import { HttpError } from "./http.js";
import { callDatabaseFunction } from "./supabase.js";

const REFUSALS = {
  not_found: [404, "That level has not been recorded."],
  not_yours: [403, "That level was played in another browser."],
  already_submitted: [409, "That level is already on the leaderboard."],
  expired: [410, "That level was finished more than a day ago."],
  overlap: [409, "That level was played at the same time as another one already ranked under this name."],
};

// A place number from the database, keeping "no place" as null.
function readNumber(value) {
  if (value === null) {
    return null;
  }
  return Number(value);
}

// Ranks a play under a checked name. Returns the standing or throws.
export async function rankPlay(playId, clientKey, name) {
  const [row] = await callDatabaseFunction("uwuqueens_name_play", {
    given_play_id: playId,
    given_client_key: clientKey,
    player_name: name,
  });
  if (row.status !== "ok") {
    const [httpStatus, message] = REFUSALS[row.status];
    throw new HttpError(httpStatus, row.status, message);
  }
  return {
    name,
    bestScore: row.best_score,
    bestRank: Number(row.best_rank),
    total: Number(row.total),
    levels: row.levels,
    totalRank: Number(row.total_rank),
    topLevel: row.top_level,
    topLevelRank: readNumber(row.top_level_rank),
  };
}
