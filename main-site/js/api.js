// Talks to this site's server functions.

import { readText, saveText } from "./storage.js";

const CLIENT_KEY = "uwuqueens.clientKey";
const TIMEOUT_MILLISECONDS = 12000;
// A level should start at once. Without an answer by now it starts offline.
const START_TIMEOUT_MILLISECONDS = 3500;

// A refused or failed request. `code` is a short name for the reason and the
// message can be shown to the player.
export class ApiError extends Error {
  // Keeps the reason and the HTTP status next to the message.
  constructor(code, message, status) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }

  // Whether the same request could work later: no connection, a busy server or
  // a server that is not set up yet.
  get canRetry() {
    return this.code === "offline" || this.status === 429 || this.status >= 500;
  }
}

// Used for the whole visit when storage is blocked.
let clientKey = null;

// A random name for this browser, so the server knows whose level is whose. It
// says nothing about the person.
function getClientKey() {
  if (clientKey === null) {
    clientKey = readText(CLIENT_KEY);
  }
  if (clientKey === null) {
    clientKey = crypto.randomUUID();
    saveText(CLIENT_KEY, clientKey);
  }
  return clientKey;
}

// Sends one request and returns the answer, or throws an ApiError.
async function callApi(path, body, timeoutMilliseconds = TIMEOUT_MILLISECONDS) {
  const options = { signal: AbortSignal.timeout(timeoutMilliseconds) };
  if (body !== undefined) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }
  let response;
  let answer;
  try {
    response = await fetch(path, options);
    answer = await response.json();
  } catch {
    throw new ApiError("offline", "That needs a connection. Try again in a moment.", 0);
  }
  if (!response.ok) {
    throw new ApiError(answer.error, answer.message, response.status);
  }
  return answer;
}

// Starts a timed level. The server picks the seed: { gameId, seed }.
export function startLevel(difficulty, level) {
  const body = { clientKey: getClientKey(), difficulty, level };
  return callApi("/api/level/start", body, START_TIMEOUT_MILLISECONDS);
}

// Sends a solved level to be checked and scored.
export function finishLevel(play) {
  return callApi("/api/level/finish", { clientKey: getClientKey(), ...play });
}

// Puts a level that is already recorded on the leaderboard under a name.
export function submitName(playId, name) {
  return callApi("/api/leaderboard/submit", { clientKey: getClientKey(), playId, name });
}

// Checks that a name may be used. Returns the tidied name.
export async function checkName(name) {
  const answer = await callApi("/api/leaderboard/name", { name });
  return answer.name;
}

// The top of one leaderboard: "best", "total" or "level".
export async function getLeaderboard(board, difficulty) {
  const query = new URLSearchParams({ board });
  if (board === "level") {
    query.set("difficulty", difficulty);
  }
  const answer = await callApi(`/api/leaderboard?${query}`);
  return answer.entries;
}

// Saves a replay and returns the id for its short link.
export async function saveReplay(replay) {
  const answer = await callApi("/api/replay/create", { replay });
  return answer.id;
}

// Fetches a shared replay.
export async function loadReplay(replayId) {
  const answer = await callApi(`/api/replay?id=${encodeURIComponent(replayId)}`);
  return answer.replay;
}
