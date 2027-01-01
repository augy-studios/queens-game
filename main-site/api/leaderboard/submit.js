// POST /api/leaderboard/submit { playId, clientKey, name } -> { standing }
// Ranks a level that was recorded earlier. standing is
//   { name, bestScore, bestRank, total, levels, totalRank, topLevel, topLevelRank }
// where the last two are for that level's difficulty, and null when the name
// has no level played in order there.

import { endpoint, limitRequests, readClientKey, readPlayId } from "../_lib/http.js";
import { cleanName } from "../_lib/names.js";
import { rankPlay } from "../_lib/standing.js";

export default endpoint("POST", async ({ request, body }) => {
  const playId = readPlayId(body.playId);
  const clientKey = readClientKey(body.clientKey);
  const name = cleanName(body.name);
  await limitRequests(request, "submit", 60, 600);

  return { standing: await rankPlay(playId, clientKey, name) };
});
