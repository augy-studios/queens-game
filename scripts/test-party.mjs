// Checks the rules of a party: seats, races, co-op and what guests are told.
// Run with: node scripts/test-party.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { PartyGame } from "../main-site/js/party-game.js";
import { MOST_PLAYERS, readReplay } from "../main-site/js/replay-format.js";

const SEED_TEXT = "E1-BCDF-GHJK";
// The time a game started at 0 begins, once the countdown is over.
const AFTER_COUNTDOWN = 3000;

// A party of three with a game ready to start.
function createParty(mode) {
  const party = new PartyGame("host-id", "Ada");
  party.addPlayer("ben-id", "Ben");
  party.addPlayer("cleo-id", "Cleo");
  party.changeOptions({ mode, seedText: SEED_TEXT });
  return party;
}

// Solves the board for one player, a tap every half second. Returns the time.
function solveFor(party, playerId, startTime) {
  const { puzzle } = party.match;
  let time = startTime;
  puzzle.crownColumns.forEach((columnIndex, rowIndex) => {
    const square = rowIndex * puzzle.boardSize + columnIndex;
    const board = party.findBoard(playerId);
    while (board.state.marks[square] !== 2) {
      time += 500;
      party.playAction(playerId, { kind: "tap", square }, time);
    }
  });
  return time;
}

test("a race ends when everyone is done, and solved boards come first", () => {
  const party = createParty("race");
  party.start(0);
  party.giveUp("host-id", AFTER_COUNTDOWN + 1000);
  solveFor(party, "ben-id", AFTER_COUNTDOWN + 9000);
  assert.equal(party.phase, "playing");
  solveFor(party, "cleo-id", AFTER_COUNTDOWN);
  assert.equal(party.phase, "over");
  const names = party.getStandings(20000).map((line) => {
    return line.name;
  });
  assert.deepEqual(names, ["Cleo", "Ben", "Ada"]);
  const opened = readReplay(JSON.parse(JSON.stringify(party.getReplay())));
  assert.equal(opened.boards.length, 3);
});

test("nothing can be played during the countdown", () => {
  const party = createParty("race");
  party.start(0);
  party.playAction("ben-id", { kind: "tap", square: 0 }, AFTER_COUNTDOWN - 1);
  assert.equal(party.findBoard("ben-id").state.actions.length, 0);
});

test("co-op shares one board and remembers who did what", () => {
  const party = createParty("coop");
  party.start(0);
  party.playAction("ben-id", { kind: "tap", square: 0 }, 4000);
  party.playAction("cleo-id", { kind: "undo" }, 5000);
  const [board] = party.match.boards;
  assert.deepEqual(board.state.actions.map((action) => {
    return action.player;
  }), [1, 2]);
  solveFor(party, "host-id", 6000);
  assert.equal(party.phase, "over");
  assert.equal(readReplay(party.getReplay()).replay.kind, "coop");
});

test("a late player joins a co-op game, but waits for the next race", () => {
  for (const mode of ["coop", "race"]) {
    const party = createParty(mode);
    party.start(0);
    party.addPlayer("dan-id", "Dan");
    assert.equal(party.findBoard("dan-id") !== undefined, mode === "coop");
  }
});

test("a player who comes back has the same seat and board", () => {
  const party = createParty("race");
  party.start(0);
  party.playAction("ben-id", { kind: "tap", square: 3 }, 4000);
  const { seat } = party.findPlayer("ben-id");
  party.setConnected("ben-id", false);
  party.addPlayer("ben-id", "Ben");
  assert.equal(party.findPlayer("ben-id").seat, seat);
  assert.equal(party.findBoard("ben-id").state.marks[3], 1);
});

test("a race waits a while for somebody who went away, then ends", () => {
  const party = createParty("race");
  party.start(0);
  solveFor(party, "host-id", AFTER_COUNTDOWN);
  solveFor(party, "ben-id", AFTER_COUNTDOWN);
  party.setConnected("cleo-id", false, 20000);
  party.endIfEveryoneIsDone(21000);
  assert.equal(party.phase, "playing");
  party.endIfEveryoneIsDone(51000);
  assert.equal(party.phase, "over");
  // Cleo's board never ended by itself, and the replay must still open.
  assert.equal(readReplay(party.getReplay()).boards.length, 3);
  party.returnToLobby();
  party.removeAbsentPlayers(["ben-id"]);
  assert.equal(party.players.length, 2);
  party.start(0);
  party.removePlayer("ben-id");
  party.endIfEveryoneIsDone(4000);
  party.end(4000);
  assert.notEqual(readReplay(party.getReplay()), null);
});

test("a quiet player who comes back joins a co-op game", () => {
  const party = createParty("coop");
  party.setConnected("ben-id", false, 0);
  party.start(0);
  assert.equal(party.findBoard("ben-id"), undefined);
  party.setConnected("ben-id", true, 5000);
  assert.notEqual(party.findBoard("ben-id"), undefined);
});

test("two players with one name can be told apart", () => {
  const party = createParty("race");
  party.addPlayer("other-ben-id", "ben");
  assert.equal(party.findPlayer("other-ben-id").name, "ben 2");
  party.addPlayer("ben-id", "Ben");
  assert.equal(party.findPlayer("ben-id").name, "Ben");
});

test("damaged actions are ignored", () => {
  const party = createParty("race");
  party.start(0);
  const badActions = [null, "tap", {}, { kind: "tap", square: 99 }, { kind: "tap", square: "0" }, { kind: "paint", mark: 2, squares: [0] }, { kind: "paint", mark: 1, squares: [] }];
  for (const action of badActions) {
    party.playAction("ben-id", action, 5000);
  }
  assert.equal(party.findBoard("ben-id").state.actions.length, 0);
});

test("seats run out, and ids stay private", () => {
  const party = new PartyGame("host-id", "Ada");
  for (let guestNumber = 1; guestNumber <= MOST_PLAYERS; guestNumber += 1) {
    party.addPlayer(`guest-${guestNumber}`, "");
  }
  assert.equal(party.players.length, MOST_PLAYERS);
  const message = JSON.stringify(party.getSnapshot("guest-1", party.getStandings(0), 0));
  assert.equal(message.includes("guest-2"), false);
  assert.equal(message.includes("host-id"), false);
});
