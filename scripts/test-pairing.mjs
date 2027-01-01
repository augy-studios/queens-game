// Tests for pairing codes, the relay endpoint, the relay fetch and the QR code.
// Run from anywhere with: node scripts/test-pairing.mjs

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import handler from "../main-site/api/turn.js";
import {
  CODE_LENGTH,
  generateCode,
  normaliseCode,
  isValidCode,
  getRelayIceServers,
} from "../main-site/js/p2p.js";
import { createQrCodeMatrix } from "../main-site/js/qr-code.js";

// A made-up relay address, built in two parts so it is clearly test data.
const FAKE_RELAY_ADDRESS = ["turn", "relay.example:3478"].join(":");
const SITE_HOST = "queens.uwuapps.org";

// Codes have the right length and alphabet, and typed input is tidied up.
function testCodes() {
  for (let count = 0; count < 500; count += 1) {
    const code = generateCode();
    assert.equal(code.length, CODE_LENGTH);
    // The pattern matches a string made only of the allowed code characters.
    assert.match(code, /^[BCDFGHJKLMNPQRSTVWXYZ23456789]+$/);
    assert.equal(isValidCode(code), true);
  }
  assert.equal(normaliseCode(" bcd-fgh "), "BCDFGH");
  assert.equal(normaliseCode("BCDFGHJKL"), "BCDFGH");
  assert.equal(normaliseCode(null), "");
  assert.equal(isValidCode("bcd fgh"), true);
  assert.equal(isValidCode("BCDFG"), false);
  assert.equal(isValidCode("ABCDEF"), false);
  assert.equal(isValidCode("BCDF01"), false);
}

// Calls the endpoint with a fake request and records what it answered.
async function callEndpoint({ method = "POST", origin = `https://${SITE_HOST}`, host = SITE_HOST } = {}) {
  const result = { statusCode: 0, body: undefined, headers: {} };
  const response = {
    setHeader(name, value) {
      result.headers[name] = value;
    },
    status(statusCode) {
      result.statusCode = statusCode;
      return response;
    },
    json(body) {
      result.body = body;
      return response;
    },
    end() {
      return response;
    },
  };
  const headers = { host: host };
  if (origin) {
    headers.origin = origin;
  }
  await handler({ method: method, headers: headers }, response);
  return result;
}

// Replaces fetch with one that gives a fixed answer and records its calls.
function mockFetch(answer) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: url, options: options });
    return answer();
  };
  return calls;
}

// Builds a pretend fetch response.
function fakeResponse(isSuccessful, body) {
  return {
    ok: isSuccessful,
    json: async () => {
      return body;
    },
  };
}

// Every status of the endpoint.
async function testEndpoint() {
  delete process.env.TURN_ALLOWED_ORIGINS;
  delete process.env.TURN_DISABLED;
  delete process.env.CF_TURN_KEY_ID;
  delete process.env.CF_TURN_API_TOKEN;
  const calls = mockFetch(() => {
    return fakeResponse(true, { iceServers: [{ urls: [FAKE_RELAY_ADDRESS] }] });
  });

  // Not configured.
  assert.equal((await callEndpoint()).statusCode, 503);
  process.env.CF_TURN_KEY_ID = "test-key";
  process.env.CF_TURN_API_TOKEN = "test-token";

  // Same site.
  const good = await callEndpoint();
  assert.equal(good.statusCode, 200);
  assert.equal(good.body.ttl, 14400);
  assert.equal(good.body.iceServers.length, 1);
  assert.equal(good.headers["Cache-Control"], "no-store");
  assert.equal(good.headers["Access-Control-Allow-Origin"], undefined);
  assert.equal(JSON.stringify(good.body).includes("test-token"), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.Authorization, "Bearer test-token");
  assert.ok(calls[0].options.signal instanceof AbortSignal);

  // Other websites, a missing origin and the wrong method.
  assert.equal((await callEndpoint({ origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await callEndpoint({ origin: "" })).statusCode, 403);
  assert.equal((await callEndpoint({ method: "GET" })).statusCode, 405);

  // A listed extra origin, including its preflight.
  process.env.TURN_ALLOWED_ORIGINS = "https://app.example, https://game.example";
  const preflight = await callEndpoint({ method: "OPTIONS", origin: "https://game.example" });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers["Access-Control-Allow-Origin"], "https://game.example");
  assert.equal(preflight.headers["Access-Control-Allow-Methods"], "POST");
  assert.equal((await callEndpoint({ origin: "https://app.example" })).statusCode, 200);
  assert.equal((await callEndpoint({ origin: "https://other.example" })).statusCode, 403);
  delete process.env.TURN_ALLOWED_ORIGINS;

  // Switched off.
  process.env.TURN_DISABLED = "1";
  assert.equal((await callEndpoint()).statusCode, 503);
  delete process.env.TURN_DISABLED;

  // Cloudflare refuses, or cannot be reached.
  mockFetch(() => {
    return fakeResponse(false, {});
  });
  assert.equal((await callEndpoint()).statusCode, 502);
  mockFetch(() => {
    throw new Error("network");
  });
  assert.equal((await callEndpoint()).statusCode, 502);
}

// The browser side of the relay fetch: null on failure, cached on success.
async function testRelayServers() {
  const failures = [
    () => {
      return fakeResponse(false, {});
    },
    () => {
      return fakeResponse(true, { iceServers: [{ urls: "stun:only.example" }], ttl: 14400 });
    },
    () => {
      return fakeResponse(true, {});
    },
    () => {
      throw new Error("offline");
    },
  ];
  for (const failure of failures) {
    mockFetch(failure);
    assert.equal(await getRelayIceServers(), null);
  }

  const calls = mockFetch(() => {
    return fakeResponse(true, { iceServers: [{ urls: [FAKE_RELAY_ADDRESS] }], ttl: 14400 });
  });
  const first = await getRelayIceServers();
  const second = await getRelayIceServers();
  assert.equal(first.length, 3);
  assert.equal(second, first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, "POST");
}

// No relay address may be written into any file that is deployed.
async function testNoRelayAddressInSite() {
  const siteFolder = fileURLToPath(new URL("../main-site", import.meta.url));
  const entries = await readdir(siteFolder, { recursive: true, withFileTypes: true });
  // Matches the relay scheme followed directly by an address. The word must
  // start there, so "return:" does not count.
  const relayAddress = /\bturns?:(?=[^\s"'`])/i;
  let checkedCount = 0;
  for (const entry of entries) {
    // The pattern matches the endings of text files.
    if (!entry.isFile() || !/\.(js|mjs|json|html|css|md|xml|txt|example)$/.test(entry.name)) {
      continue;
    }
    const filePath = path.join(entry.parentPath, entry.name);
    const content = await readFile(filePath, "utf8");
    assert.equal(relayAddress.test(content), false, `relay address found in ${filePath}`);
    checkedCount += 1;
  }
  assert.ok(checkedCount > 0);
}

// The QR grid has the right size and its three corner squares.
function testQrCode() {
  const samples = [
    { text: "a", size: 21 },
    { text: `https://${SITE_HOST}/join?id=BCDFGH`, size: 29 },
    { text: "a".repeat(213), size: 57 },
  ];
  for (const sample of samples) {
    const matrix = createQrCodeMatrix(sample.text);
    assert.equal(matrix.length, sample.size);
    const farEdge = sample.size - 7;
    const corners = [[0, 0], [0, farEdge], [farEdge, 0]];
    for (const [top, left] of corners) {
      for (let rowOffset = 0; rowOffset < 7; rowOffset += 1) {
        assert.equal(matrix[top + rowOffset].length, sample.size);
        for (let columnOffset = 0; columnOffset < 7; columnOffset += 1) {
          // A 7 by 7 square: dark edge, light ring, dark 3 by 3 middle.
          const distance = Math.max(Math.abs(rowOffset - 3), Math.abs(columnOffset - 3));
          assert.equal(matrix[top + rowOffset][left + columnOffset], distance !== 2);
        }
      }
    }
  }
  assert.throws(() => {
    createQrCodeMatrix("a".repeat(214));
  });
}

testCodes();
await testEndpoint();
await testRelayServers();
await testNoRelayAddressInSite();
testQrCode();
console.log("All pairing tests passed.");
