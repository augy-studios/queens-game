// Hands out short-lived Cloudflare relay (TURN) credentials to a guest whose
// direct connection failed. Only pages on this same site, or on an origin
// listed in TURN_ALLOWED_ORIGINS, are answered.
//
// The origin check stops other websites, not scripts. The rate limit rule set
// up in the Vercel Firewall for /api/turn is what limits the cost.

// Longer than the longest game session.
const TTL_SECONDS = 4 * 60 * 60;
const UPSTREAM_TIMEOUT_MILLISECONDS = 8000;

// Builds the Cloudflare address for one TURN key.
function cloudflareUrl(keyId) {
  return `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`;
}

// Reads the comma separated list of other origins that are allowed.
function extraOrigins() {
  const setting = process.env.TURN_ALLOWED_ORIGINS;
  if (!setting) {
    return [];
  }
  return setting
    .split(",")
    .map((origin) => {
      return origin.trim();
    })
    .filter((origin) => {
      return origin !== "";
    });
}

// The same site is always allowed; other origins only if they are listed.
function checkOrigin(request) {
  let origin = "";
  if (request.headers.origin) {
    origin = request.headers.origin;
  }
  let host = request.headers["x-forwarded-host"];
  if (!host) {
    host = request.headers.host;
  }
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    // A missing or broken origin is never the same site.
  }

  if (host && originHost === host) {
    return { isAllowed: true, isCrossOrigin: false, origin: origin };
  }
  if (extraOrigins().includes(origin)) {
    return { isAllowed: true, isCrossOrigin: true, origin: origin };
  }
  return { isAllowed: false, isCrossOrigin: false, origin: origin };
}

// Answers POST /api/turn with { iceServers, ttl }.
export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Vary", "Origin");

  const check = checkOrigin(request);
  if (!check.isAllowed) {
    return response.status(403).json({ error: "forbidden" });
  }

  // Cross-origin headers are only for the listed extra origins.
  if (check.isCrossOrigin) {
    response.setHeader("Access-Control-Allow-Origin", check.origin);
    if (request.method === "OPTIONS") {
      response.setHeader("Access-Control-Allow-Methods", "POST");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type");
      response.setHeader("Access-Control-Max-Age", "86400");
      return response.status(204).end();
    }
  }
  if (request.method !== "POST") {
    return response.status(405).json({ error: "method" });
  }

  const keyId = process.env.CF_TURN_KEY_ID;
  const apiToken = process.env.CF_TURN_API_TOKEN;
  // TURN_DISABLED is the off switch: any value turns the relay off.
  if (process.env.TURN_DISABLED || !keyId || !apiToken) {
    return response.status(503).json({ error: "unavailable" });
  }

  try {
    const upstream = await fetch(cloudflareUrl(keyId), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl: TTL_SECONDS }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MILLISECONDS),
    });
    if (!upstream.ok) {
      return response.status(502).json({ error: "upstream" });
    }

    // Only the server list leaves this function, never the API token.
    const data = await upstream.json();
    let iceServers = [];
    if (Array.isArray(data.iceServers)) {
      iceServers = data.iceServers;
    }
    return response.status(200).json({ iceServers: iceServers, ttl: TTL_SECONDS });
  } catch {
    return response.status(502).json({ error: "upstream" });
  }
}
