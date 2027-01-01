// GET /api/replay?id=<id> -> { replay }
// A stored replay. It never changes once written, so it is cached for long.

import { endpoint, HttpError, limitRequests } from "../_lib/http.js";
import { databaseRequest } from "../_lib/supabase.js";

export default endpoint("GET", async ({ request, response }) => {
  const replayId = request.query.id;
  // Exactly 8 letters or digits.
  if (typeof replayId !== "string" || !/^[A-Za-z0-9]{8}$/.test(replayId)) {
    throw new HttpError(400, "bad_id", "That replay link is not right.");
  }
  await limitRequests(request, "replay-read", 240, 60);

  const [row] = await databaseRequest(`uwuqueens_replays?id=eq.${replayId}&select=replay`);
  if (row === undefined) {
    throw new HttpError(404, "replay_not_found", "There is no replay at that link.");
  }
  response.setHeader("Cache-Control", "public, max-age=86400, s-maxage=31536000, immutable");
  return { replay: row.replay };
});
