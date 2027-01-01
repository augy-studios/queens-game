// POST /api/level/start { clientKey, difficulty, level } -> { gameId, seed }
// Starts a timed level: the server picks the seed and notes the time.

import { getDifficulty, isLevel } from "../../js/levels.js";
import { createSeed } from "../../js/seed.js";
import { endpoint, HttpError, limitRequests, readClientKey } from "../_lib/http.js";
import { callDatabaseFunction, databaseRequest } from "../_lib/supabase.js";

// Old rows are tidied on about one start in fifty, so no timer is needed.
const PRUNE_CHANCE = 0.02;

// Tidies old rows. A failure here must not stop a level from starting.
async function pruneNowAndThen() {
  if (Math.random() >= PRUNE_CHANCE) {
    return;
  }
  try {
    await callDatabaseFunction("uwuqueens_prune", {});
  } catch (error) {
    console.error(error);
  }
}

export default endpoint("POST", async ({ request, body }) => {
  const clientKey = readClientKey(body.clientKey);
  const { difficulty, level } = body;
  if (getDifficulty(difficulty) === undefined) {
    throw new HttpError(400, "bad_difficulty", "That difficulty does not exist.");
  }
  if (!isLevel(level)) {
    throw new HttpError(400, "bad_level", "That level does not exist.");
  }
  await limitRequests(request, "start", 120, 600);

  const seed = createSeed(difficulty, level);
  const rows = await databaseRequest("uwuqueens_games?select=id", {
    method: "POST",
    prefer: "return=representation",
    body: { client_key: clientKey, seed, difficulty, level },
  });
  await pruneNowAndThen();
  return { gameId: rows[0].id, seed };
});
