// POST /api/leaderboard/name { name } -> { name }
// Checks a display name without submitting anything, so the page can save one
// under the same rules that submitting uses.

import { endpoint, limitRequests } from "../_lib/http.js";
import { cleanName } from "../_lib/names.js";

export default endpoint("POST", async ({ request, body }) => {
  await limitRequests(request, "name", 60, 600);
  return { name: cleanName(body.name) };
});
