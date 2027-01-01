// Request handling shared by every endpoint: input checks, rate limits and replies.

import { createHash } from "node:crypto";
import { callDatabaseFunction, isConfigured, UpstreamError } from "./supabase.js";

const LARGEST_BODY_BYTES = 256 * 1024;

// An error meant for the caller. `code` is for the page, `message` for people.
export class HttpError extends Error {
  // Keeps the HTTP status and the short code next to the message.
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Sends an error in the one shape every endpoint uses.
function sendError(response, status, code, message) {
  response.setHeader("Cache-Control", "no-store");
  response.status(status).json({ error: code, message });
}

// Reads the request body as an object, refusing anything over the size limit.
function readBody(request) {
  const tooLarge = new HttpError(413, "too_large", "That is too much to send.");
  if (Number(request.headers["content-length"]) > LARGEST_BODY_BYTES) {
    throw tooLarge;
  }
  const badJson = new HttpError(400, "bad_json", "The request could not be read.");
  let body;
  try {
    // Reading `body` parses it on the host, and throws when it is not JSON.
    body = request.body;
  } catch {
    throw badJson;
  }
  if (body === undefined || body === null || body === "") {
    return {};
  }
  let text;
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    text = body.toString();
  } else {
    text = JSON.stringify(body);
  }
  if (Buffer.byteLength(text) > LARGEST_BODY_BYTES) {
    throw tooLarge;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badJson;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw badJson;
  }
  return parsed;
}

// Wraps a handler with the method check, the setup check and error replies.
// The handler gets { request, response, body } and returns the reply object.
export function endpoint(method, handler) {
  return async (request, response) => {
    if (request.method !== method) {
      response.setHeader("Allow", method);
      sendError(response, 405, "method_not_allowed", "That request is not allowed here.");
      return;
    }
    if (!isConfigured()) {
      sendError(response, 503, "not_configured", "Online features are not set up yet.");
      return;
    }
    // Replies are not cached unless a handler says so.
    response.setHeader("Cache-Control", "no-store");
    try {
      let body = {};
      if (method !== "GET") {
        body = readBody(request);
      }
      const result = await handler({ request, response, body });
      response.status(200).json(result);
    } catch (error) {
      if (error instanceof HttpError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      console.error(error);
      if (error instanceof UpstreamError) {
        sendError(response, 502, "upstream", "The server could not reach its database. Try again.");
        return;
      }
      sendError(response, 500, "server", "Something went wrong. Try again.");
    }
  };
}

// The random key a browser makes once, which ties a game to that browser.
export function readClientKey(value) {
  // 16 to 64 letters, digits, underscores or hyphens.
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(value)) {
    throw new HttpError(400, "bad_client_key", "This browser's key is not right.");
  }
  return value;
}

// Reads a UUID in the form the database writes it.
function readUuid(value, code, message) {
  // Groups of 8, 4, 4, 4 and 12 hexadecimal digits, joined by hyphens.
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new HttpError(400, code, message);
  }
  return value.toLowerCase();
}

// The id the server gave a started level.
export function readGameId(value) {
  return readUuid(value, "bad_game_id", "That game id is not right.");
}

// The id the browser gave a finished level.
export function readPlayId(value) {
  return readUuid(value, "bad_play_id", "That play id is not right.");
}

// The caller's address, as the host reports it.
function readAddress(request) {
  if (request.headers["x-real-ip"]) {
    return request.headers["x-real-ip"];
  }
  if (request.headers["x-forwarded-for"]) {
    return request.headers["x-forwarded-for"].split(",")[0].trim();
  }
  return "unknown";
}

// Allows `mostRequests` per caller in each window, then answers 429. Only a
// salted hash of the address is stored, never the address itself.
export async function limitRequests(request, actionName, mostRequests, windowSeconds) {
  const addressHash = createHash("sha256")
    .update(`${process.env.SUPABASE_SERVICE_KEY}:${readAddress(request)}`)
    .digest("hex");
  const isAllowed = await callDatabaseFunction("uwuqueens_hit_rate_limit", {
    bucket_name: `${actionName}:${addressHash}`,
    window_seconds: windowSeconds,
    most_hits: mostRequests,
  });
  if (isAllowed !== true) {
    throw new HttpError(429, "too_many_requests", "That is a lot of requests. Wait a few minutes and try again.");
  }
}
