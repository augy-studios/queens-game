// Talks to the Supabase REST interface from the server.
// The service key skips row level security, so it must never reach a browser.

const TIMEOUT_MILLISECONDS = 8000;

// A failed or refused database request. `status` is the HTTP status, if any.
export class UpstreamError extends Error {
  // Keeps the HTTP status next to the message.
  constructor(message, status) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
  }
}

// Whether both Supabase variables are set.
export function isConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);
}

// Sends one request to the database and returns the parsed answer, or null
// when the answer is empty. `path` is what follows /rest/v1/.
export async function databaseRequest(path, options = {}) {
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
  if (options.prefer) {
    headers.Prefer = options.prefer;
  }
  const request = { method: "GET", headers, signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS) };
  if (options.method) {
    request.method = options.method;
  }
  if (options.body !== undefined) {
    request.body = JSON.stringify(options.body);
  }

  let response;
  let text;
  try {
    response = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, request);
    text = await response.text();
  } catch (error) {
    throw new UpstreamError(`Could not reach the database: ${error.message}`);
  }
  if (!response.ok) {
    throw new UpstreamError(`Database answered ${response.status}: ${text.slice(0, 200)}`, response.status);
  }
  if (text === "") {
    return null;
  }
  return JSON.parse(text);
}

// Runs a database function with named parameters.
export function callDatabaseFunction(functionName, parameters) {
  return databaseRequest(`rpc/${functionName}`, { method: "POST", body: parameters });
}
