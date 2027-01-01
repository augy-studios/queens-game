// POST /api/replay/create { replay } -> { id }
// Stores a shared replay for a short link. The same replay gets the same id.
// A stored replay is only for watching; it never affects the leaderboard.

import { createHash, randomInt } from "node:crypto";
import { readReplay } from "../../js/replay-format.js";
import { endpoint, HttpError, limitRequests } from "../_lib/http.js";
import { cleanName } from "../_lib/names.js";
import { databaseRequest, UpstreamError } from "../_lib/supabase.js";

// No 0, O, 1, l or I, which look alike.
const ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const ID_LENGTH = 8;

// A new random link id.
function createReplayId() {
  let replayId = "";
  while (replayId.length < ID_LENGTH) {
    replayId += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  }
  return replayId;
}

// Replaces a rude or unusable player name with "Player N".
function safeName(name, playerIndex) {
  try {
    return cleanName(name);
  } catch {
    return `Player ${playerIndex + 1}`;
  }
}

// The id of an already stored replay with this hash, or null.
async function findReplayId(contentHash) {
  const [row] = await databaseRequest(`uwuqueens_replays?content_hash=eq.${contentHash}&select=id`);
  if (row === undefined) {
    return null;
  }
  return row.id;
}

// Stores the replay once and returns its id.
async function storeReplay(replay) {
  const contentHash = createHash("sha256").update(JSON.stringify(replay)).digest("hex");
  // A few tries, in case a new id is taken or the same replay arrives twice at once.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existingId = await findReplayId(contentHash);
    if (existingId !== null) {
      return existingId;
    }
    const replayId = createReplayId();
    try {
      await databaseRequest("uwuqueens_replays", {
        method: "POST",
        body: { id: replayId, content_hash: contentHash, replay },
      });
      return replayId;
    } catch (error) {
      // 409 means the id or the hash is already there.
      if (!(error instanceof UpstreamError) || error.status !== 409) {
        throw error;
      }
    }
  }
  throw new HttpError(503, "busy", "Could not store the replay. Try again.");
}

export default endpoint("POST", async ({ request, body }) => {
  await limitRequests(request, "replay-create", 30, 600);
  const checked = readReplay(body.replay);
  if (checked === null) {
    throw new HttpError(400, "bad_replay", "That is not a replay.");
  }
  const { replay } = checked;
  replay.players = replay.players.map(safeName);
  return { id: await storeReplay(replay) };
});
