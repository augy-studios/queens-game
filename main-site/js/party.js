// Playing together: the setup screen, the connection to the other devices, and
// showing the game the host is running. The rules are in party-game.js and the
// pairing is in p2p.js.
//
// The host's own screen is drawn from the same snapshots that guests get, so
// both sides always look the same.

import { CROSS, CROWN, EMPTY, GameState } from "./game-state.js";
import { confirmHint, holdFinishedBoard, openGame, setCanPlay, showBoard, showClock, showNote, stopClock } from "./game-screen.js";
import { DIFFICULTIES, HIGHEST_LEVEL, getDifficulty, isLevel } from "./levels.js";
import { GuestConnector, Host, generateCode, isValidCode } from "./p2p.js";
import { PartyGame } from "./party-game.js";
import { createQrCodeSvg } from "./qr-code.js";
import { MOST_PLAYERS, readReplay } from "./replay-format.js";
import { openReplay, pauseReplay } from "./replay-player.js";
import { fillResult, revealResult } from "./result-panel.js";
import { createPuzzleFromSeed, parseSeed } from "./seed.js";
import { changeSettings, getSettings } from "./settings.js";
import { leaveSoloGame } from "./solo-game.js";
import { readText, removeSaved, saveText } from "./storage.js";
import {
  askToConfirm,
  fillChoices,
  formatNumber,
  formatTime,
  getCurrentView,
  getElement,
  markChosen,
  shareLink,
  showMessage,
  showView,
} from "./ui.js";

const HOST_CODE_KEY = "uwuqueens.hostCode";
const PLAYER_ID_KEY = "uwuqueens.playerId";
// The host sends everyone the whole picture this often, and at every change, so
// a lost message or a late arrival puts itself right.
const SNAPSHOT_MILLISECONDS = 50;
const PING_MILLISECONDS = 1000;
// Silence for this long means something is wrong with the connection.
const QUIET_HOST_MILLISECONDS = 2000;
const QUIET_GUEST_MILLISECONDS = 5000;

const WAITING_NOTE = "Waiting for the host to start.";
const MODE_NAMES = { race: "Race", coop: "Co-op" };

// The host's side. All null when this device is not hosting.
let host = null;
let partyGame = null;
let hasRetriedCode = false;
let snapshotTimer = null;
// Guest connection id to { playerId, lastHeardAt }.
const guests = new Map();

// The guest's side. One connector lasts for the whole visit.
let connector = null;
let isGuest = false;
let lastSnapshotAt = 0;

// What is on screen now, to avoid drawing the same thing twenty times a second.
let shownMatchNumber = null;
let shownPhase = null;
let shownBoardText = "";
let shownPlayersText = "";
// The guest's copy of the board being played.
let boardCopy = null;
// The replay of the last game, once the host has sent it.
let finishedReplay = null;
// What the button under the board does: "end", "give-up" or "leave".
let leaveChoice = "end";
let wakeLock = null;
let isAskingForWakeLock = false;

// This device's id in parties. It lasts as long as the tab, so a reload gets
// its seat back while two tabs still count as two players.
function getPlayerId() {
  let playerId = null;
  try {
    playerId = sessionStorage.getItem(PLAYER_ID_KEY);
    if (playerId === null) {
      playerId = crypto.randomUUID();
      sessionStorage.setItem(PLAYER_ID_KEY, playerId);
    }
  } catch {
    // Storage is blocked, so a reload will be a new player.
  }
  if (playerId === null) {
    playerId = crypto.randomUUID();
  }
  return playerId;
}

const ownPlayerId = getPlayerId();

// The setup screen

// Wires up the party screen. Runs once.
export function startParty() {
  const choices = DIFFICULTIES.map((difficulty) => {
    return { value: difficulty.id, label: difficulty.label };
  });
  fillChoices(getElement("partyDifficultyPicker"), "difficulty", choices, (difficulty) => {
    clearHostSeed();
    changeHostOptions({ difficulty });
  });
  getElement("partyModePicker").addEventListener("click", (event) => {
    const button = event.target.closest("[data-party-mode]");
    if (button !== null) {
      changeHostOptions({ mode: button.dataset.partyMode });
    }
  });
  getElement("partyLevel").addEventListener("change", (event) => {
    changeHostLevel(Number(event.target.value));
  });
  getElement("partyLevelDown").addEventListener("click", () => {
    changeHostLevel(partyGame.options.level - 1);
  });
  getElement("partyLevelUp").addEventListener("click", () => {
    changeHostLevel(partyGame.options.level + 1);
  });
  getElement("partySeed").addEventListener("input", (event) => {
    changeHostSeed(event.target.value);
  });
  getElement("hostButton").addEventListener("click", startHosting);
  getElement("joinForm").addEventListener("submit", (event) => {
    event.preventDefault();
    joinParty(getElement("joinCode").value);
  });
  getElement("shareInviteButton").addEventListener("click", async () => {
    showMessage("partyMessage", await shareLink("uwuQueens party", getInviteLink()));
  });
  getElement("newCodeButton").addEventListener("click", askForNewCode);
  getElement("startPartyButton").addEventListener("click", startMatch);
  getElement("reconnectButton").addEventListener("click", () => {
    joinParty(connector.code);
  });
  getElement("leavePartyButton").addEventListener("click", async () => {
    if (await leaveParty()) {
      showView("homeView");
    }
  });

  connector = new GuestConnector();
  connector.addEventListener("status", showGuestStatus);
  connector.addEventListener("message", receiveFromHost);
  setInterval(checkConnection, PING_MILLISECONDS);
  document.addEventListener("visibilitychange", keepScreenOn);
  // Reloading the host's page ends the game for everyone, so ask first.
  window.addEventListener("beforeunload", (event) => {
    if (host !== null && guests.size > 0) {
      event.preventDefault();
    }
  });
}

// Opens the party screen at its start.
export function openParty() {
  getElement("partyName").value = getSettings().name;
  getElement("joinCode").value = connector.rememberedCode;
  showPartyStart();
  showView("partyView");
}

// Opens the party screen from an invite link and joins straight away if the
// player already has a name.
export function joinPartyFromLink(code) {
  leaveSoloGame();
  openParty();
  let inviteCode = "";
  if (code !== null) {
    inviteCode = code;
  }
  getElement("joinCode").value = inviteCode;
  if (getSettings().name !== "" && isValidCode(inviteCode)) {
    joinParty(inviteCode);
  } else {
    showMessage("partyMessage", "Add your name, then press Join.", "plain");
    getElement("partyName").focus();
  }
}

// Shows the choice between hosting and joining.
function showPartyStart() {
  getElement("partyStart").hidden = false;
  getElement("partyLobby").hidden = true;
  getElement("reconnectButton").hidden = true;
  getElement("leavePartyButton").textContent = "Back";
  showMessage("partyMessage", "");
}

// Keeps the name from the party screen for next time.
function readPartyName() {
  const name = getElement("partyName").value.trim();
  // The saved name is left alone, because it was checked for the leaderboard.
  if (getSettings().name === "" && name !== "") {
    changeSettings({ name });
  }
  return name;
}

// Forgets what was on screen, ready for a new party.
function resetScreen() {
  shownMatchNumber = null;
  shownPhase = null;
  shownBoardText = "";
  shownPlayersText = "";
  boardCopy = null;
  finishedReplay = null;
}

// Leaves the party, after asking if others would notice. Returns false if the
// player decided to stay.
export async function leaveParty() {
  if (host === null && !isGuest) {
    return true;
  }
  if (host !== null && guests.size > 0) {
    const isSure = await askToConfirm({
      title: "End the party?",
      text: "You are the host, so it ends for everyone.",
      yesLabel: "End party",
    });
    if (!isSure) {
      return false;
    }
  }
  if (isGuest && connector.status === "connected") {
    const isSure = await askToConfirm({
      title: "Leave the party?",
      text: "The others can carry on without you.",
      yesLabel: "Leave",
    });
    if (!isSure) {
      return false;
    }
  }
  stopHosting();
  isGuest = false;
  connector.leave();
  stopClock();
  pauseReplay();
  resetScreen();
  releaseScreen();
  return true;
}

// Hosting

// Opens a party on this device.
async function startHosting() {
  const name = readPartyName();
  // A join that is still trying, or that was lost, must not come back later.
  isGuest = false;
  connector.leave();
  getElement("reconnectButton").hidden = true;
  showMessage("partyMessage", "");
  partyGame = new PartyGame(ownPlayerId, name);
  partyGame.changeOptions({ difficulty: getSettings().difficulty });
  hasRetriedCode = false;
  resetScreen();
  getElement("partyStart").hidden = true;
  getElement("partyLobby").hidden = false;
  getElement("partyInvite").hidden = true;
  getElement("partyOptions").hidden = false;
  getElement("startPartyButton").hidden = false;
  getElement("leavePartyButton").textContent = "End party";
  // The same code is used again after a reload, so guests can find their way
  // back to it.
  let code = readText(HOST_CODE_KEY);
  if (!isValidCode(code)) {
    code = generateCode();
  }
  await openHost(code);
}

// Starts taking guests under a code.
async function openHost(code) {
  saveText(HOST_CODE_KEY, code);
  host = new Host({
    maxGuests: MOST_PLAYERS - 1,
    isReturningGuest: (metadata) => {
      return partyGame.findPlayer(metadata.playerId) !== undefined;
    },
  });
  host.addEventListener("status", showHostStatus);
  host.addEventListener("join", seatGuest);
  host.addEventListener("leave", markGuestAway);
  host.addEventListener("message", receiveFromGuest);
  snapshotTimer = setInterval(sendSnapshots, SNAPSHOT_MILLISECONDS);
  sendSnapshots();
  const openedHost = host;
  try {
    await host.start(code);
  } catch {
    if (host === openedHost) {
      showMessage("partyMessage", "Could not load pairing. Check your connection.", "error");
    }
  }
}

// Closes the party. Guests are told, so they do not wait for it to come back.
function stopHosting() {
  if (host === null) {
    return;
  }
  const closingHost = host;
  host = null;
  clearInterval(snapshotTimer);
  for (const guestId of Array.from(closingHost.links.keys())) {
    closingHost.dropGuest(guestId, { finalMessage: { type: "ended" } });
  }
  closingHost.close();
  guests.clear();
  partyGame = null;
  removeSaved(HOST_CODE_KEY);
}

// The link that the QR code holds.
function getInviteLink() {
  return `${window.location.origin}/join?id=${host.code}`;
}

// Shows how the host's side is doing.
function showHostStatus(event) {
  const { status, message, taken } = event.detail;
  if (event.target !== host) {
    return;
  }
  if (status === "error") {
    // Somebody else is using the code, so try one new one before giving up.
    if (taken && !hasRetriedCode) {
      hasRetriedCode = true;
      useNewCode();
      return;
    }
    showMessage("partyMessage", message, "error");
    return;
  }
  if (status === "waiting") {
    hasRetriedCode = false;
  }
  if (status === "connecting") {
    showMessage("partyMessage", "Getting a code.", "plain");
    return;
  }
  if (getElement("partyInvite").hidden || getElement("partyCode").textContent !== host.code) {
    getElement("partyCode").textContent = host.code;
    getElement("partyQrCode").replaceChildren(createQrCodeSvg(getInviteLink()));
    getElement("partyInvite").hidden = false;
  }
  showMessage("partyMessage", "");
  keepScreenOn();
}

// Changes the code, after asking if that would send anybody away.
async function askForNewCode() {
  if (guests.size > 0) {
    const isSure = await askToConfirm({
      title: "Get a new code?",
      text: "Everyone who has joined is sent out and needs the new code.",
      yesLabel: "New code",
    });
    if (!isSure || host === null) {
      return;
    }
  }
  useNewCode();
}

// Swaps the code for a new one. Everyone connected is let go.
async function useNewCode() {
  const options = { ...partyGame.options };
  const { name } = partyGame.findPlayer(ownPlayerId);
  stopHosting();
  getElement("partyInvite").hidden = true;
  partyGame = new PartyGame(ownPlayerId, name);
  partyGame.changeOptions(options);
  resetScreen();
  await openHost(generateCode());
}

// Gives a guest who has just connected a seat.
function seatGuest(event) {
  const { id, metadata } = event.detail;
  // A party that has just closed can still have a guest on the way in.
  if (event.target !== host) {
    return;
  }
  if (typeof metadata.playerId !== "string" || metadata.playerId === ownPlayerId) {
    host.dropGuest(id);
    return;
  }
  guests.set(id, { playerId: metadata.playerId, lastHeardAt: Date.now() });
  partyGame.addPlayer(metadata.playerId, metadata.name);
  // Every seat is taken by players who are away.
  if (partyGame.findPlayer(metadata.playerId) === undefined) {
    guests.delete(id);
    host.dropGuest(id, { finalMessage: { type: "full" } });
    return;
  }
  sendSnapshots();
}

// A connection closed. The player may only be reloading, so they keep their
// seat. When they are back on a newer connection there is nothing to do.
function markGuestAway(event) {
  const { id, replaced } = event.detail;
  const guest = guests.get(id);
  if (event.target !== host || guest === undefined) {
    return;
  }
  guests.delete(id);
  if (replaced) {
    return;
  }
  partyGame.setConnected(guest.playerId, false, Date.now());
  // In the lobby there is nothing to come back to, so the seat is freed.
  if (partyGame.phase === "lobby") {
    partyGame.removePlayer(guest.playerId);
  }
  sendSnapshots();
}

// Reads a message from a guest.
function receiveFromGuest(event) {
  const { message, from } = event.detail;
  const guest = guests.get(from);
  if (event.target !== host || guest === undefined) {
    return;
  }
  guest.lastHeardAt = Date.now();
  partyGame.setConnected(guest.playerId, true, Date.now());
  if (message.type === "hello") {
    if (partyGame.phase === "over") {
      host.send({ type: "replay", replay: partyGame.getReplay() }, from);
    }
  } else if (message.type === "action") {
    partyGame.playAction(guest.playerId, message.action, Date.now());
  } else if (message.type === "give-up") {
    partyGame.giveUp(guest.playerId, Date.now());
  } else if (message.type === "bye") {
    partyGame.removePlayer(guest.playerId);
    partyGame.endIfEveryoneIsDone(Date.now());
    guests.delete(from);
    host.dropGuest(from);
  } else {
    // A ping only says that the guest is still there.
    return;
  }
  sendSnapshots();
}

// Sends everyone the whole picture, and draws it here too.
function sendSnapshots() {
  if (host === null) {
    return;
  }
  const now = Date.now();
  if (partyGame.phase === "over" && finishedReplay === null) {
    finishedReplay = partyGame.getReplay();
    host.send({ type: "replay", replay: finishedReplay });
  }
  const standings = partyGame.getStandings(now);
  for (const [guestId, guest] of guests) {
    host.send(partyGame.getSnapshot(guest.playerId, standings, now), guestId);
  }
  showSnapshot(partyGame.getSnapshot(ownPlayerId, standings, now));
}

// Changes what the next game will be.
function changeHostOptions(changes) {
  partyGame.changeOptions(changes);
  sendSnapshots();
}

// Forgets a typed seed, because a new difficulty or level takes its place.
function clearHostSeed() {
  getElement("partySeed").value = "";
  partyGame.changeOptions({ seedText: "" });
  showMessage("partyMessage", "");
}

// Changes the level, keeping it within range.
function changeHostLevel(level) {
  let newLevel = 1;
  if (isLevel(level)) {
    newLevel = level;
  } else if (level > HIGHEST_LEVEL) {
    newLevel = HIGHEST_LEVEL;
  }
  clearHostSeed();
  changeHostOptions({ level: newLevel });
  getElement("partyLevel").value = newLevel;
}

// Uses a certain seed, which also decides the difficulty and the level.
function changeHostSeed(typedSeed) {
  const seed = parseSeed(typedSeed);
  if (typedSeed.trim() === "") {
    changeHostOptions({ seedText: "" });
    showMessage("partyMessage", "");
  } else if (seed === null) {
    changeHostOptions({ seedText: "" });
    showMessage("partyMessage", "That is not a seed yet. They look like M12-BCDF-GHJK.", "plain");
  } else {
    changeHostOptions({ seedText: seed.text, difficulty: seed.difficulty, level: seed.level });
    getElement("partyLevel").value = seed.level;
    showMessage("partyMessage", "");
  }
}

// Starts the game for everyone.
function startMatch() {
  finishedReplay = null;
  partyGame.start(Date.now());
  sendSnapshots();
}

// Goes back to the lobby after a game. Players who closed the page lose their
// seats, so that there is room for others.
function returnToLobby() {
  const presentPlayerIds = Array.from(guests.values(), (guest) => {
    return guest.playerId;
  });
  partyGame.returnToLobby();
  partyGame.removeAbsentPlayers(presentPlayerIds);
  sendSnapshots();
}

// Joining

// Joins the party with this code.
function joinParty(code) {
  isGuest = true;
  lastSnapshotAt = 0;
  resetScreen();
  connector.join(code, { playerId: ownPlayerId, name: readPartyName() });
}

// Shows how the guest's side is doing.
function showGuestStatus(event) {
  const { status, message } = event.detail;
  if (!isGuest) {
    return;
  }
  let tone = "plain";
  if (status === "error" || status === "unreachable" || status === "dropped") {
    tone = "error";
  }
  const canReconnect = status === "dropped" || status === "unreachable";
  getElement("reconnectButton").hidden = !canReconnect;
  if (status === "connected") {
    showMessage("partyMessage", "Connected. Waiting for the host.", tone);
    getElement("leavePartyButton").textContent = "Leave party";
    keepScreenOn();
    return;
  }
  // Problems are dealt with on the party screen, where the buttons are.
  if (status !== "connecting" && status !== "idle") {
    stopClock();
    // Everything is drawn again once the connection is back.
    resetScreen();
    showPartyStart();
    getElement("reconnectButton").hidden = !canReconnect;
    if (getCurrentView() !== "partyView") {
      showView("partyView");
    }
  }
  showMessage("partyMessage", message, tone);
}

// Reads a message from the host.
function receiveFromHost(event) {
  const { message } = event.detail;
  if (!isGuest) {
    return;
  }
  if (message.type === "state") {
    const snapshot = readSnapshot(message);
    if (snapshot !== null) {
      lastSnapshotAt = Date.now();
      showSnapshot(snapshot);
    }
  } else if (message.type === "replay") {
    const replay = readReplay(message.replay);
    if (replay !== null) {
      finishedReplay = replay.replay;
    }
  } else if (message.type === "ended") {
    isGuest = false;
    connector.leave();
    releaseScreen();
    // Somebody watching the replay can carry on watching it.
    if (shownPhase === "over") {
      showMessage("partyConnectionNote", "The host ended the party.", "plain");
      return;
    }
    stopClock();
    resetScreen();
    showPartyStart();
    showView("partyView");
    showMessage("partyMessage", "The host ended the party.", "plain");
  }
}

// Whether a value is an object that is safe to read from.
function isObject(value) {
  return value !== null && typeof value === "object";
}

// Whether one line of the list of players has everything that is shown.
function isPlayerLine(line) {
  return isObject(line) && typeof line.name === "string"
    && [line.seat, line.crowns, line.score, line.time].every(Number.isFinite);
}

// Whether the facts about the game itself are complete.
function isMatchInfo(match) {
  return isObject(match) && Object.hasOwn(MODE_NAMES, match.mode) && parseSeed(match.seed) !== null
    && Number.isFinite(match.number) && Number.isFinite(match.time);
}

// Whether a board fits the puzzle that is being played.
function isBoardInfo(board, squareCount) {
  // The pattern matches a row of digits, each one a mark.
  if (!isObject(board) || !/^[012]+$/.test(board.marks) || board.marks.length !== squareCount) {
    return false;
  }
  const hasHint = board.hintedSquare !== null;
  if (hasHint && !(Number.isInteger(board.hintedSquare) && board.hintedSquare >= 0 && board.hintedSquare < squareCount)) {
    return false;
  }
  return Number.isFinite(board.score) && (!board.isDone || Number.isFinite(board.endedAt));
}

// Checks the shape of a snapshot, so a damaged one is skipped and does not
// break the page. Returns null if anything is wrong.
function readSnapshot(message) {
  const { phase, options, players, match, board, you } = message;
  if (!["lobby", "playing", "over"].includes(phase) || !isObject(options) || !Array.isArray(players)) {
    return null;
  }
  const hasOptions = Object.hasOwn(MODE_NAMES, options.mode) && isLevel(options.level);
  if (!hasOptions || getDifficulty(options.difficulty) === undefined) {
    return null;
  }
  const isInList = players.length <= MOST_PLAYERS && players.every(isPlayerLine) && players.some((player) => {
    return player.seat === you;
  });
  if (!isInList) {
    return null;
  }
  if (phase === "lobby") {
    return message;
  }
  if (!isMatchInfo(match)) {
    return null;
  }
  if (board !== null && !isBoardInfo(board, parseSeed(match.seed).boardSize ** 2)) {
    return null;
  }
  return message;
}

// Marks the guests who have gone quiet. In the lobby, one who stays quiet loses
// the seat, and gets a new one by coming back.
function checkGuests(now) {
  for (const [guestId, guest] of Array.from(guests)) {
    if (now - guest.lastHeardAt > QUIET_GUEST_MILLISECONDS) {
      partyGame.setConnected(guest.playerId, false, now);
    }
    if (partyGame.phase === "lobby" && partyGame.isLongGone(partyGame.findPlayer(guest.playerId), now)) {
      guests.delete(guestId);
      partyGame.removePlayer(guest.playerId);
      host.dropGuest(guestId);
    }
  }
  partyGame.endIfEveryoneIsDone(now);
}

// Once a second: says hello to the host, and notices when either side has gone
// quiet without closing, as a phone that was locked does.
function checkConnection() {
  const now = Date.now();
  if (host !== null) {
    checkGuests(now);
    return;
  }
  if (!isGuest || connector.status !== "connected") {
    return;
  }
  connector.send({ type: "ping" });
  // The lobby and the game each have their own place for messages.
  let noteId = "partyConnectionNote";
  let note = "";
  let tone = "plain";
  if (shownPhase === "lobby") {
    noteId = "partyMessage";
    note = WAITING_NOTE;
  }
  if (lastSnapshotAt > 0 && now - lastSnapshotAt > QUIET_HOST_MILLISECONDS) {
    note = "The host has gone quiet. Their screen may be locked.";
    tone = "error";
  }
  if (shownPhase !== null && getElement(noteId).textContent !== note) {
    showMessage(noteId, note, tone);
  }
}

// Showing the party

// Draws whatever has changed since the last snapshot.
function showSnapshot(snapshot) {
  const { phase, match } = snapshot;
  if (phase === "lobby") {
    if (shownPhase !== "lobby") {
      showLobby();
    }
    showLobbyDetails(snapshot);
    shownPhase = phase;
    return;
  }
  if (shownMatchNumber !== match.number) {
    openMatch(snapshot);
  }
  if (phase === "over") {
    // The result needs the replay, which arrives as its own message.
    if (shownPhase !== "over" && finishedReplay !== null) {
      shownPhase = phase;
      // The last move has not been drawn yet.
      showMatch(snapshot);
      showMatchResult(snapshot);
    }
    return;
  }
  shownPhase = phase;
  showMatch(snapshot);
}

// Opens the lobby, for the host or a guest.
function showLobby() {
  pauseReplay();
  stopClock();
  finishedReplay = null;
  shownMatchNumber = null;
  shownPlayersText = "";
  getElement("partyStart").hidden = true;
  getElement("partyLobby").hidden = false;
  const isHosting = host !== null;
  getElement("partyOptions").hidden = !isHosting;
  getElement("startPartyButton").hidden = !isHosting;
  showMessage("partyConnectionNote", "");
  if (isHosting) {
    getElement("partyLevel").value = partyGame.options.level;
    getElement("partySeed").value = partyGame.options.seedText;
  } else {
    getElement("partyInvite").hidden = true;
  }
  if (getCurrentView() !== "partyView") {
    showView("partyView");
  }
}

// Shows who is in the lobby and what they are about to play.
function showLobbyDetails(snapshot) {
  const detailsText = JSON.stringify([snapshot.players, snapshot.options]);
  if (detailsText === shownPlayersText) {
    return;
  }
  shownPlayersText = detailsText;
  const { mode, difficulty, level } = snapshot.options;
  markChosen(getElement("partyModePicker"), "partyMode", mode);
  markChosen(getElement("partyDifficultyPicker"), "difficulty", difficulty);
  let modeText = "Same board for everyone, highest score wins";
  if (mode === "coop") {
    modeText = "One board, solved together";
  }
  getElement("partySettingsText").textContent =
    `${MODE_NAMES[mode]}, ${getDifficulty(difficulty).label} ${level}. ${modeText}. Not ranked.`;
  const rows = snapshot.players.map((player) => {
    let fact = "";
    if (player.isHost) {
      fact = "Host";
    }
    return createPlayerRow(player, fact, snapshot.you);
  });
  getElement("lobbyPlayers").replaceChildren(...rows);
  if (host === null) {
    showMessage("partyMessage", WAITING_NOTE, "plain");
  }
}

// One line of a list of players.
function createPlayerRow(player, factText, ownSeat) {
  const row = document.createElement("li");
  const name = document.createElement("span");
  name.className = "player-name";
  name.textContent = player.name;
  if (player.seat === ownSeat) {
    row.classList.add("is-you");
    name.textContent = `${player.name} (you)`;
  }
  const fact = document.createElement("span");
  fact.className = "player-fact";
  fact.textContent = factText;
  if (!player.isConnected) {
    row.classList.add("is-away");
    fact.textContent = "Away";
  }
  row.append(name, fact);
  return row;
}

// Puts a new game on the board.
function openMatch(snapshot) {
  const seed = parseSeed(snapshot.match.seed);
  shownMatchNumber = snapshot.match.number;
  shownPhase = null;
  shownBoardText = "";
  shownPlayersText = "";
  if (host === null) {
    finishedReplay = null;
  }
  const puzzle = createPuzzleFromSeed(seed);
  boardCopy = new GameState(puzzle);
  leaveChoice = "end";
  let leaveLabel = "End game";
  if (host === null && (snapshot.match.mode === "coop" || snapshot.board === null)) {
    leaveChoice = "leave";
    leaveLabel = "Leave";
  } else if (host === null) {
    leaveChoice = "give-up";
    leaveLabel = "Give up";
  }
  openGame({
    kindText: describeMatch(snapshot.match.mode, seed),
    puzzle,
    leaveLabel,
    onAction: sendAction,
    onLeave: leaveMatch,
  });
  getElement("liveStandings").hidden = false;
}

// Names a game, such as "Race, Medium 12".
function describeMatch(mode, seed) {
  return `${MODE_NAMES[mode]}, ${getDifficulty(seed.difficulty).label} ${seed.level}`;
}

// Draws a game that is being played.
function showMatch(snapshot) {
  const { board, match } = snapshot;
  showStandings(snapshot);
  if (board === null) {
    setCanPlay(false);
    showClock(match.time);
    showNote("This game has already started. You are in the next one.");
    return;
  }
  if (board.isDone) {
    showClock(board.endedAt);
  } else {
    showClock(match.time);
  }

  // Drawn only when something other than the clock has changed.
  const isCountingDown = match.time < 0;
  const note = describeProgress(snapshot);
  const boardText = JSON.stringify([board, isCountingDown, note]);
  if (boardText === shownBoardText) {
    return;
  }
  shownBoardText = boardText;
  copyBoard(board);
  const canPlay = !isCountingDown && !board.isDone;
  setCanPlay(canPlay);
  showBoard(boardCopy, board.score, { note, canUndo: canPlay && board.canUndo });
  getElement("leaveGameButton").disabled = board.isDone && leaveChoice === "give-up";
}

// What to say above the board before and after playing. Null while playing,
// when the board speaks for itself.
function describeProgress({ phase, board, match }) {
  if (match.time < 0) {
    return `Starting in ${Math.ceil(-match.time / 1000)}.`;
  }
  if (phase === "over") {
    return null;
  }
  if (board.isDone && board.isSolved) {
    return "Solved! Waiting for the others.";
  }
  if (board.isDone) {
    return "You gave up. Waiting for the others.";
  }
  return null;
}

// Copies the host's board into this device's own copy, which works out the
// X's and clashes to draw.
function copyBoard(board) {
  boardCopy.marks = Array.from(board.marks, (digit) => {
    return [EMPTY, CROSS, CROWN][Number(digit)];
  });
  boardCopy.hintedSquare = board.hintedSquare;
  boardCopy.hintRemovedMarks = board.hintRemovedMarks;
  boardCopy.isSolved = board.isSolved;
}

// Shows how everyone is doing under the board.
function showStandings(snapshot) {
  const playersText = JSON.stringify(snapshot.players);
  if (playersText === shownPlayersText) {
    return;
  }
  shownPlayersText = playersText;
  const { boardSize } = parseSeed(snapshot.match.seed);
  const rows = snapshot.players.map((player) => {
    let fact = `${player.crowns} of ${boardSize} crowns`;
    if (snapshot.match.mode === "coop") {
      fact = "";
    } else if (!player.isPlaying) {
      fact = "Next game";
    } else if (player.isSolved) {
      fact = `${formatNumber(player.score)} in ${formatTime(player.time)}`;
    } else if (player.isDone) {
      fact = "Gave up";
    }
    return createPlayerRow(player, fact, snapshot.you);
  });
  getElement("liveStandingsList").replaceChildren(...rows);
}

// Shows how the game ended, with its replay.
async function showMatchResult(snapshot) {
  const { match, board, players, you } = snapshot;
  const replay = readReplay(finishedReplay);
  const hasSolved = board !== null && board.isSolved;
  setCanPlay(false);

  let title = "Not solved";
  if (match.mode === "race") {
    title = describePlace(players, you);
  } else if (hasSolved) {
    title = "Solved together";
  }
  let scoreText = "";
  const details = [];
  if (hasSolved) {
    scoreText = `${formatNumber(board.score)} points`;
    details.push(`Time ${formatTime(board.endedAt)}.`);
  }
  let playAgainLabel = "";
  if (host === null) {
    details.push("The host starts the next game.");
  } else {
    playAgainLabel = "Next game";
  }
  const detailText = details.join(" ");
  fillResult({ title, scoreText, detailText, replay: replay.replay, playAgainLabel, whenPlayingAgain: returnToLobby });
  if (hasSolved && !(await holdFinishedBoard())) {
    return;
  }
  showFinalStandings(players, you, match.mode === "race");
  openReplay(replay, describeMatch(match.mode, replay.seed), findOwnBoard(replay, board));
  revealResult();
}

// Which board of a race replay to play first: this player's own if they had one.
function findOwnBoard(replay, ownBoard) {
  if (ownBoard === null) {
    return 0;
  }
  const boardIndex = replay.boards.findIndex((board) => {
    return board.player === ownBoard.player;
  });
  return Math.max(0, boardIndex);
}

// Says where a racer came, such as "You came 2nd of 3".
function describePlace(players, ownSeat) {
  const racers = players.filter((player) => {
    return player.isPlaying;
  });
  const place = racers.findIndex((player) => {
    return player.seat === ownSeat;
  });
  if (place === -1) {
    return "Race over";
  }
  if (!racers[place].isSolved) {
    return "Not solved";
  }
  const endings = ["1st", "2nd", "3rd"];
  let placeText = `${place + 1}th`;
  if (place < endings.length) {
    placeText = endings[place];
  }
  return `You came ${placeText} of ${racers.length}`;
}

// Lists everyone's result under the board.
function showFinalStandings(players, ownSeat, isRace) {
  const list = getElement("resultStandings");
  list.hidden = !isRace;
  const rows = players.map((player) => {
    let fact = "Not solved";
    if (player.isSolved) {
      fact = `${formatNumber(player.score)} in ${formatTime(player.time)}`;
    } else if (!player.isPlaying) {
      fact = "Next game";
    }
    return createPlayerRow(player, fact, ownSeat);
  });
  list.replaceChildren(...rows);
  getElement("liveStandingsList").replaceChildren();
}

// Playing

// Sends what this player did to the host, which may be this device.
async function sendAction(action) {
  const matchNumber = shownMatchNumber;
  if (action.kind === "hint") {
    const isSure = await confirmHint();
    // The answer is no use if another game started in the meantime.
    if (!isSure || matchNumber !== shownMatchNumber) {
      return;
    }
  }
  if (host !== null) {
    partyGame.playAction(ownPlayerId, action, Date.now());
    sendSnapshots();
  } else {
    connector.send({ type: "action", action });
  }
}

// The button under the board: the host ends the game, a racer gives up, and a
// co-op player leaves.
async function leaveMatch() {
  const matchNumber = shownMatchNumber;
  if (leaveChoice === "end") {
    const isSure = await askToConfirm({
      title: "End this game?",
      text: "It ends for everyone, and the replay starts.",
      yesLabel: "End game",
    });
    if (isSure && host !== null && matchNumber === shownMatchNumber && partyGame.phase === "playing") {
      partyGame.end(Date.now());
      sendSnapshots();
    }
    return;
  }
  if (leaveChoice === "leave") {
    if (await leaveParty()) {
      showView("homeView");
    }
    return;
  }
  const isSure = await askToConfirm({
    title: "Give up this board?",
    text: "You can watch the replay once everyone is done.",
    yesLabel: "Give up",
  });
  if (isSure && matchNumber === shownMatchNumber) {
    connector.send({ type: "give-up" });
  }
}

// Keeping the screen on

// Stops the screen from locking during a party, because a locked phone drops
// its connection. Browsers let go of this whenever the page is hidden.
async function keepScreenOn() {
  if (host === null && !isGuest) {
    return;
  }
  if (document.visibilityState !== "visible" || navigator.wakeLock === undefined) {
    return;
  }
  const isHeldAlready = wakeLock !== null && !wakeLock.released;
  if (isHeldAlready || isAskingForWakeLock) {
    return;
  }
  isAskingForWakeLock = true;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    // The battery is low, or the browser said no. The party still works.
  }
  isAskingForWakeLock = false;
  // The party may have ended while the browser was being asked.
  if (host === null && !isGuest) {
    releaseScreen();
  }
}

// Lets the screen lock again.
function releaseScreen() {
  if (wakeLock !== null) {
    wakeLock.release();
    wakeLock = null;
  }
}
