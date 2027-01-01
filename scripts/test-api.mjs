// Tests for the server code: the anti-cheat check, names and every endpoint.
// The database is replaced by a small imitation, so nothing goes online.
// Run with: node scripts/test-api.mjs

import assert from "node:assert/strict";
import listLeaderboard from "../main-site/api/leaderboard/index.js";
import checkName from "../main-site/api/leaderboard/name.js";
import submitScore from "../main-site/api/leaderboard/submit.js";
import finishLevel from "../main-site/api/level/finish.js";
import startLevel from "../main-site/api/level/start.js";
import createReplayLink from "../main-site/api/replay/create.js";
import readReplayLink from "../main-site/api/replay/index.js";
import { cleanName, isRudeName } from "../main-site/api/_lib/names.js";
import { verifyGame } from "../main-site/api/_lib/verify.js";
import { playActions } from "../main-site/js/game-state.js";
import { createReplay, packActions } from "../main-site/js/replay-format.js";
import { calculateScore } from "../main-site/js/score.js";
import { createPuzzleFromSeed, parseSeed } from "../main-site/js/seed.js";

// An easy level 6 board, which has six rows.
const SEED_TEXT = "E6-BCDF-GHJK";
const CLIENT_KEY = "test-browser-key-0001";
const OTHER_CLIENT_KEY = "test-browser-key-0002";
const PLAY_ID = "11111111-1111-4111-8111-111111111111";

let passedCount = 0;

// Runs one named test and reports it.
async function test(testName, run) {
  try {
    await run();
    passedCount += 1;
    console.log(`ok   ${testName}`);
  } catch (error) {
    console.log(`FAIL ${testName}`);
    console.log(error);
    process.exitCode = 1;
  }
}

// An honest solution: two taps on each answer square, `gap` apart.
function solve(seedText, gap = 500) {
  const puzzle = createPuzzleFromSeed(parseSeed(seedText));
  const actions = [];
  puzzle.crownColumns.forEach((column, row) => {
    for (let tapCount = 0; tapCount < 2; tapCount += 1) {
      actions.push({ time: (actions.length + 1) * gap, kind: "tap", square: row * puzzle.boardSize + column });
    }
  });
  return { puzzle, actions, duration: actions[actions.length - 1].time };
}

// Runs the verifier on a solution, with any part of the input replaced.
function verify(solution, changes = {}) {
  return verifyGame({
    seed: parseSeed(SEED_TEXT),
    packedActions: packActions(solution.actions),
    claimedDuration: solution.duration,
    elapsedMilliseconds: solution.duration + 500,
    ...changes,
  });
}

// Expects the verifier to refuse with this error code.
function assertRefused(code, run) {
  assert.throws(run, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

// ----- A small imitation of the database -----

let database;

// Empties the imitation database.
function resetDatabase() {
  database = { games: [], plays: [], replays: [], isAllowed: true, nameStatus: "ok", rateCalls: [], queries: [], isBroken: false };
}

// A fetch-style answer.
function answer(status, data) {
  let text = "";
  if (data !== undefined) {
    text = JSON.stringify(data);
  }
  return new Response(text || null, { status });
}

// The rows whose id matches the "id=eq.x" part of an address.
function rowsWithId(rows, url) {
  return rows.filter((row) => {
    return `eq.${row.id}` === url.searchParams.get("id");
  });
}

// Imitates the database functions.
function runFunction(functionName, parameters) {
  if (functionName === "uwuqueens_hit_rate_limit") {
    database.rateCalls.push(parameters);
    return answer(200, database.isAllowed);
  }
  if (functionName === "uwuqueens_prune") {
    return answer(204);
  }
  if (functionName === "uwuqueens_record_play") {
    const levelIsDone = database.plays.some((play) => {
      const isSameLevel = play.difficulty === parameters.given_difficulty && play.level === parameters.given_level;
      return isSameLevel && play.client_key === parameters.given_client_key;
    });
    if (levelIsDone) {
      return answer(200, [{ status: "level_done" }]);
    }
    const play = {
      id: parameters.given_play_id,
      client_key: parameters.given_client_key,
      difficulty: parameters.given_difficulty,
      level: parameters.given_level,
      game_id: parameters.given_game_id,
      score: parameters.given_score,
      duration_milliseconds: parameters.given_duration_milliseconds,
      is_timed: parameters.given_is_timed,
    };
    database.plays.push(play);
    return answer(200, [{ status: "ok", ...play }]);
  }
  if (functionName === "uwuqueens_name_play") {
    if (database.nameStatus !== "ok") {
      return answer(200, [{ status: database.nameStatus }]);
    }
    const places = { best_score: 900, best_rank: 2, total: 1500, levels: 2, total_rank: 1 };
    return answer(200, [{ status: "ok", ...places, top_level: null, top_level_rank: null }]);
  }
  return answer(404, { message: "no such function" });
}

// Stands in for fetch and answers like the Supabase REST interface.
globalThis.fetch = async (address, request) => {
  if (database.isBroken) {
    return answer(500, { message: "broken" });
  }
  const url = new URL(address);
  const path = url.pathname.replace("/rest/v1/", "");
  database.queries.push(`${path}${url.search}`);
  let sent;
  if (request.body !== undefined) {
    sent = JSON.parse(request.body);
  }
  if (path.startsWith("rpc/")) {
    return runFunction(path.slice(4), sent);
  }
  if (path === "uwuqueens_games" && request.method === "POST") {
    const number = String(database.games.length + 1).padStart(12, "0");
    const game = { id: `00000000-0000-4000-8000-${number}`, created_at: new Date().toISOString(), ...sent };
    database.games.push(game);
    return answer(201, [{ id: game.id }]);
  }
  if (path === "uwuqueens_games") {
    return answer(200, rowsWithId(database.games, url));
  }
  if (path === "uwuqueens_plays") {
    return answer(200, rowsWithId(database.plays, url));
  }
  if (path === "uwuqueens_replays" && request.method === "POST") {
    database.replays.push(sent);
    return answer(201);
  }
  if (path === "uwuqueens_replays") {
    return answer(200, database.replays.filter((row) => {
      return `eq.${row.id}` === url.searchParams.get("id") || `eq.${row.content_hash}` === url.searchParams.get("content_hash");
    }));
  }
  if (path === "uwuqueens_leaderboard_best") {
    return answer(200, [{ name: "Ada", score: 900, difficulty: "hard", level: 3 }]);
  }
  if (path === "uwuqueens_leaderboard_total") {
    return answer(200, [{ name: "Ada", total: 1500, levels: 2 }]);
  }
  if (path === "uwuqueens_leaderboard_level") {
    return answer(200, [{ name: "Ada", level: 12 }, { name: "Ben", level: 4 }]);
  }
  return answer(404, { message: "no such table" });
};

// Calls an endpoint the way the host would and returns what it replied.
async function call(handler, { method = "POST", body, query = {}, headers = {} } = {}) {
  const reply = { status: null, data: null, headers: {} };
  const response = {
    setHeader(headerName, value) {
      reply.headers[headerName] = value;
    },
    status(status) {
      reply.status = status;
      return response;
    },
    json(data) {
      reply.data = data;
      return response;
    },
  };
  await handler({ method, body, query, headers: { "x-real-ip": "192.0.2.1", ...headers } }, response);
  return reply;
}

// Starts a level and returns what the page would send to finish it. The start
// is moved back in time, as if the level had been played.
async function startedLevel(secondsAgo = 8) {
  const reply = await call(startLevel, { body: { clientKey: CLIENT_KEY, difficulty: "easy", level: 6 } });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const game = database.games[database.games.length - 1];
  game.created_at = new Date(Date.now() - secondsAgo * 1000).toISOString();
  const solution = solve(reply.data.seed);
  const body = {
    playId: PLAY_ID,
    gameId: reply.data.gameId,
    seed: reply.data.seed,
    clientKey: CLIENT_KEY,
    duration: solution.duration,
    actions: packActions(solution.actions),
    name: null,
  };
  return { reply, game, solution, body };
}

// What the page sends for a level it dealt without a connection.
function offlineLevel(changes = {}) {
  const solution = solve(SEED_TEXT);
  return {
    playId: PLAY_ID,
    gameId: null,
    seed: SEED_TEXT,
    clientKey: CLIENT_KEY,
    duration: solution.duration,
    actions: packActions(solution.actions),
    name: null,
    ...changes,
  };
}

// ----- The verifier -----

const honest = solve(SEED_TEXT);
const honestState = playActions(honest.puzzle, honest.actions);

await test("an honest level passes and is scored by calculateScore", () => {
  const result = verify(honest);
  assert.equal(result.duration, honest.duration);
  assert.equal(result.isTimed, true);
  assert.equal(result.hintsUsed, 0);
  assert.equal(result.score, calculateScore(honestState, honest.duration, 6, true).total);
  assert.deepEqual(result.packedActions, packActions(honest.actions));
});

await test("an untimed level ignores the clock and earns no speed bonus", () => {
  const result = verify(honest, { elapsedMilliseconds: null });
  assert.equal(result.isTimed, false);
  assert.equal(result.duration, honest.duration);
  assert.equal(result.score, calculateScore(honestState, honest.duration, 6, false).total);
  assert.ok(result.score < verify(honest).score);
});

await test("waiting on the server's clock counts", () => {
  const result = verify(honest, { elapsedMilliseconds: 100000 });
  assert.equal(result.duration, 97000);
  assert.ok(result.score < verify(honest).score);
});

await test("a hint lowers the score", () => {
  const hinted = solve(SEED_TEXT);
  hinted.actions.unshift({ time: 100, kind: "hint" });
  const result = verify(hinted);
  assert.equal(result.hintsUsed, 1);
  assert.ok(result.score < verify(honest).score);
});

await test("a tampered log is refused", () => {
  const tampered = packActions(honest.actions);
  tampered[0][2] = (tampered[0][2] + 1) % 36;
  assert.throws(() => {
    return verify(honest, { packedActions: tampered });
  });
  assertRefused("illegal_move", () => {
    return verify(honest, { packedActions: [[100, "undo"], ...packActions(honest.actions)] });
  });
});

await test("an unsolved board is refused", () => {
  const actions = honest.actions.slice(0, -2);
  assertRefused("not_solved", () => {
    return verify({ actions, duration: actions[actions.length - 1].time });
  });
});

await test("a move after solving is refused", () => {
  const actions = [...honest.actions, { time: honest.duration + 500, kind: "tap", square: 0 }];
  assertRefused("illegal_move", () => {
    return verify({ actions, duration: honest.duration + 500 });
  });
});

await test("too fast and too quick levels are refused, timed or not", () => {
  const bursts = solve(SEED_TEXT);
  bursts.actions.forEach((action, actionIndex) => {
    action.time = 5000 + actionIndex * 10;
  });
  bursts.duration = bursts.actions[bursts.actions.length - 1].time;
  for (const elapsedMilliseconds of [null, 20000]) {
    assertRefused("too_fast", () => {
      return verify(solve(SEED_TEXT, 300), { elapsedMilliseconds });
    });
    assertRefused("moves_too_quick", () => {
      return verify(bursts, { elapsedMilliseconds });
    });
  }
});

await test("clocks that do not agree are refused", () => {
  assertRefused("clock_mismatch", () => {
    return verify(honest, { elapsedMilliseconds: honest.duration - 2001 });
  });
  verify(honest, { elapsedMilliseconds: honest.duration - 2000 });
  assertRefused("bad_duration", () => {
    return verify(honest, { claimedDuration: honest.duration + 1 });
  });
});

await test("a seed with a different board size is refused", () => {
  assert.throws(() => {
    return verify(honest, { seed: parseSeed("E1-BCDF-GHJK") });
  });
});

await test("garbage is refused", () => {
  const garbage = [undefined, null, 7, "tap", {}, [], [null], [[1, "fly"]], [[-1, "undo"]], [[1.5, "tap", 0]], [[1, "tap", 999]]];
  for (const packedActions of garbage) {
    assertRefused("bad_actions", () => {
      return verify(honest, { packedActions });
    });
  }
  for (const claimedDuration of [undefined, null, "6000", -1, 1.5, Number.NaN]) {
    assertRefused("bad_duration", () => {
      return verify(honest, { claimedDuration });
    });
  }
});

// ----- Names -----

await test("names are tidied and checked", () => {
  assert.equal(cleanName("  Ada   Lovelace "), "Ada Lovelace");
  assert.equal(Array.from(cleanName("a".repeat(30))).length, 20);
  assert.equal(cleanName("Grape therapist"), "Grape therapist");
  assert.equal(cleanName("குமார்"), "குமார்");
  assert.equal(cleanName("小明"), "小明");
  for (const badName of [undefined, 12, "", "   ", "<b>", "___", "sh1t", "big ass", "f u c k"]) {
    assert.throws(() => {
      return cleanName(badName);
    });
  }
  assert.equal(isRudeName("assist"), false);
});

// ----- Endpoints -----

resetDatabase();
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;

await test("without the Supabase variables every endpoint answers 503", async () => {
  const posts = [startLevel, finishLevel, submitScore, checkName, createReplayLink];
  for (const handler of posts) {
    const reply = await call(handler, { body: {} });
    assert.equal(reply.status, 503);
    assert.equal(reply.data.error, "not_configured");
  }
  for (const handler of [listLeaderboard, readReplayLink]) {
    assert.equal((await call(handler, { method: "GET" })).status, 503);
  }
});

process.env.SUPABASE_URL = "https://database.invalid";
process.env.SUPABASE_SERVICE_KEY = "test-service-key";

await test("wrong method, bad JSON, oversized body", async () => {
  assert.equal((await call(startLevel, { method: "GET" })).status, 405);
  assert.equal((await call(checkName, { body: "{oops" })).data.error, "bad_json");
  assert.equal((await call(checkName, { body: "[1]" })).data.error, "bad_json");
  assert.equal((await call(checkName, { body: { name: "a".repeat(300000) } })).status, 413);
  assert.equal((await call(checkName, { body: {}, headers: { "content-length": "900000" } })).status, 413);
});

await test("start checks its input and stores the level", async () => {
  resetDatabase();
  const good = { clientKey: CLIENT_KEY, difficulty: "easy", level: 6 };
  assert.equal((await call(startLevel, { body: { ...good, clientKey: "short" } })).data.error, "bad_client_key");
  assert.equal((await call(startLevel, { body: { ...good, difficulty: "huge" } })).data.error, "bad_difficulty");
  assert.equal((await call(startLevel, { body: { ...good, level: 0 } })).data.error, "bad_level");
  assert.equal((await call(startLevel, { body: { ...good, level: "6" } })).data.error, "bad_level");
  const { reply, game } = await startedLevel();
  assert.equal(parseSeed(reply.data.seed).level, 6);
  assert.equal(parseSeed(reply.data.seed).difficulty, "easy");
  assert.equal(game.seed, reply.data.seed);
});

await test("rate limit answers 429 and never stores the address", async () => {
  resetDatabase();
  database.isAllowed = false;
  const reply = await call(startLevel, { body: { clientKey: CLIENT_KEY, difficulty: "easy", level: 1 } });
  assert.equal(reply.status, 429);
  assert.match(database.rateCalls[0].bucket_name, /^start:[0-9a-f]{64}$/);
});

await test("finish records once and repeats the saved result", async () => {
  resetDatabase();
  const { solution, body } = await startedLevel();
  const wrongOwner = await call(finishLevel, { body: { ...body, clientKey: OTHER_CLIENT_KEY } });
  assert.equal(wrongOwner.status, 403);
  const wrongSeed = await call(finishLevel, { body: { ...body, seed: SEED_TEXT } });
  assert.equal(wrongSeed.data.error, "wrong_seed");
  const first = await call(finishLevel, { body });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.isTimed, true);
  assert.equal(first.data.standing, null);
  assert.ok(first.data.duration >= solution.duration);
  const repeat = await call(finishLevel, { body });
  assert.deepEqual(repeat.data, first.data);
  assert.equal(database.plays.length, 1);
  const stolen = await call(finishLevel, { body: { ...body, clientKey: OTHER_CLIENT_KEY } });
  assert.equal(stolen.data.error, "not_yours");
  const again = await call(finishLevel, { body: { ...body, playId: "22222222-2222-4222-8222-222222222222" } });
  assert.equal(again.data.error, "level_done");
});

await test("offline, forgotten and very old levels are recorded untimed", async () => {
  resetDatabase();
  const offline = await call(finishLevel, { body: offlineLevel() });
  assert.equal(offline.status, 200, JSON.stringify(offline.data));
  assert.equal(offline.data.isTimed, false);
  assert.equal(database.plays[0].game_id, null);

  resetDatabase();
  const forgotten = await call(finishLevel, { body: offlineLevel({ gameId: "00000000-0000-4000-8000-999999999999" }) });
  assert.equal(forgotten.data.isTimed, false);
  assert.equal(database.plays[0].game_id, null);

  resetDatabase();
  const { body } = await startedLevel(13 * 60 * 60);
  const old = await call(finishLevel, { body });
  assert.equal(old.data.isTimed, false);
  assert.equal(database.plays[0].game_id, body.gameId);
});

await test("finish refuses cheats and bad input", async () => {
  resetDatabase();
  const body = offlineLevel();
  const cheat = await call(finishLevel, { body: { ...body, actions: body.actions.slice(2) } });
  assert.equal(cheat.status, 422);
  assert.equal(typeof cheat.data.message, "string");
  assert.equal((await call(finishLevel, { body: { ...body, playId: "1" } })).data.error, "bad_play_id");
  assert.equal((await call(finishLevel, { body: { ...body, gameId: "1&select=*" } })).data.error, "bad_game_id");
  assert.equal((await call(finishLevel, { body: { ...body, seed: "nonsense" } })).data.error, "bad_seed");
  assert.equal(database.plays.length, 0);
});

await test("finish with a name ranks at once, and a bad name records nothing", async () => {
  resetDatabase();
  const rude = await call(finishLevel, { body: offlineLevel({ name: "sh1t" }) });
  assert.equal(rude.data.error, "rude_name");
  assert.equal((await call(finishLevel, { body: offlineLevel({ name: "" }) })).data.error, "empty_name");
  assert.equal(database.plays.length, 0);
  const ranked = await call(finishLevel, { body: offlineLevel({ name: " Ada " }) });
  assert.deepEqual(ranked.data.standing, {
    name: "Ada", bestScore: 900, bestRank: 2, total: 1500, levels: 2, totalRank: 1, topLevel: null, topLevelRank: null,
  });
  assert.equal(ranked.data.rankingError, undefined);
});

await test("a refused ranking still records the level", async () => {
  resetDatabase();
  database.nameStatus = "overlap";
  const reply = await call(finishLevel, { body: offlineLevel({ name: "Ada" }) });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.standing, null);
  assert.equal(reply.data.rankingError.error, "overlap");
  assert.equal(database.plays.length, 1);
});

await test("submit returns the standing and passes on refusals", async () => {
  resetDatabase();
  const body = { playId: PLAY_ID, clientKey: CLIENT_KEY, name: "Ada" };
  const reply = await call(submitScore, { body });
  assert.equal(reply.data.standing.bestRank, 2);
  const statuses = { not_found: 404, not_yours: 403, already_submitted: 409, expired: 410, overlap: 409 };
  for (const [status, httpStatus] of Object.entries(statuses)) {
    database.nameStatus = status;
    const refused = await call(submitScore, { body });
    assert.equal(refused.status, httpStatus);
    assert.equal(refused.data.error, status);
  }
});

await test("name check", async () => {
  assert.deepEqual((await call(checkName, { body: { name: " Ada " } })).data, { name: "Ada" });
  assert.equal((await call(checkName, { body: { name: "sh1t" } })).data.error, "rude_name");
});

await test("all three leaderboards and bad choices", async () => {
  resetDatabase();
  const best = await call(listLeaderboard, { method: "GET" });
  assert.deepEqual(best.data.entries, [{ rank: 1, name: "Ada", score: 900, difficulty: "hard", level: 3 }]);
  assert.match(best.headers["Cache-Control"], /s-maxage=30/);
  const total = await call(listLeaderboard, { method: "GET", query: { board: "total" } });
  assert.deepEqual(total.data.entries, [{ rank: 1, name: "Ada", total: 1500, levels: 2 }]);
  const level = await call(listLeaderboard, { method: "GET", query: { board: "level" } });
  assert.deepEqual(level.data.entries[1], { rank: 2, name: "Ben", level: 4 });
  assert.match(database.queries[database.queries.length - 1], /difficulty=eq.easy/);
  await call(listLeaderboard, { method: "GET", query: { board: "level", difficulty: "hard" } });
  assert.match(database.queries[database.queries.length - 1], /difficulty=eq.hard/);
  assert.equal((await call(listLeaderboard, { method: "GET", query: { board: "worst" } })).data.error, "bad_board");
  const badDifficulty = await call(listLeaderboard, { method: "GET", query: { board: "level", difficulty: "x" } });
  assert.equal(badDifficulty.data.error, "bad_difficulty");
});

await test("a replay is cleaned, stored once and read back", async () => {
  resetDatabase();
  const replay = createReplay("race", SEED_TEXT, false, ["Ada", "sh1t", "<script>"], [
    { player: 0, duration: honest.duration, actions: honest.actions },
  ]);
  const first = await call(createReplayLink, { body: { replay } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.match(first.data.id, /^[2-9a-km-zA-HJ-NP-Z]{8}$/);
  const second = await call(createReplayLink, { body: { replay } });
  assert.equal(second.data.id, first.data.id);
  assert.equal(database.replays.length, 1);
  const read = await call(readReplayLink, { method: "GET", query: { id: first.data.id } });
  assert.equal(read.data.replay.isTimed, false);
  assert.deepEqual(read.data.replay.players, ["Ada", "Player 2", "Player 3"]);
  assert.match(read.headers["Cache-Control"], /immutable/);
});

await test("bad replays and ids are refused", async () => {
  for (const replay of [undefined, null, "x", {}, { version: 1 }]) {
    assert.equal((await call(createReplayLink, { body: { replay } })).status, 400);
  }
  assert.equal((await call(readReplayLink, { method: "GET", query: { id: "../x" } })).status, 400);
  const missing = await call(readReplayLink, { method: "GET", query: { id: "abcdefgh" } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers["Cache-Control"], "no-store");
});

await test("a database failure answers 502", async () => {
  database.isBroken = true;
  const realConsoleError = console.error;
  console.error = () => {
    return undefined;
  };
  const reply = await call(listLeaderboard, { method: "GET" });
  console.error = realConsoleError;
  assert.equal(reply.status, 502);
  assert.equal(reply.data.error, "upstream");
});

console.log(`${passedCount} tests passed`);
