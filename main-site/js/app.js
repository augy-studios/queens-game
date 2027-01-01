// Starts the page: wires up every part, then opens whatever the address asks
// for. That is a party invite, a shared replay or the start screen.

import { loadReplay } from "./api.js";
import { startGameScreen } from "./game-screen.js";
import { startHomeDemo } from "./home-demo.js";
import { drawIcons } from "./icons.js";
import { openLeaderboard, startLeaderboard } from "./leaderboard.js";
import { joinPartyFromLink, leaveParty, openParty, startParty } from "./party.js";
import { startQueue } from "./queue.js";
import { linkTextToReplay, readReplay } from "./replay-format.js";
import { openReplay, startReplayPlayer } from "./replay-player.js";
import { fillResult, revealResult, startResultPanel } from "./result-panel.js";
import { calculateScore } from "./score.js";
import { playActions } from "./game-state.js";
import { startSettings, startThemeDialog } from "./settings.js";
import { startReplaySharing } from "./share-replay.js";
import { describeLevel, goHome, leaveSoloGame, startSoloGame } from "./solo-game.js";
import { readText, saveText } from "./storage.js";
import { startTheme } from "./theme.js";
import {
  formatNumber,
  formatTime,
  getCurrentView,
  getElement,
  getVisitNumber,
  openModal,
  showMessage,
  startModals,
} from "./ui.js";

const HELP_SEEN_KEY = "uwuqueens.helpSeen";
const KIND_NAMES = { solo: "Solo", race: "Race", coop: "Co-op" };

// Goes to the start screen, leaving whatever was open.
async function openHome() {
  if (await leaveParty()) {
    goHome();
  }
}

// Forgets the part of the address that has been dealt with, so a reload does
// not open it again.
function clearAddress() {
  window.history.replaceState(null, "", "/");
}

// Opens a replay somebody shared, or says why it cannot be opened.
async function openSharedReplay(getReplay) {
  const visitNumber = getVisitNumber();
  let sharedReplay = null;
  let problem = "That replay link is damaged or incomplete.";
  try {
    sharedReplay = await getReplay();
  } catch (error) {
    problem = error.message;
  }
  clearAddress();
  // The player started something else while it was loading.
  if (getVisitNumber() !== visitNumber) {
    return;
  }
  if (!(await leaveParty())) {
    return;
  }
  if (sharedReplay === null) {
    goHome();
    showMessage("seedMessage", problem, "error");
    return;
  }
  leaveSoloGame();
  const { replay, seed, puzzle, boards } = sharedReplay;
  openReplay(sharedReplay, describeLevel(seed));
  const firstBoard = boards[0];
  const state = playActions(puzzle, firstBoard.actions);
  const score = calculateScore(state, firstBoard.duration, seed.level, replay.isTimed);
  let scoreText = "Not solved";
  if (state.isSolved) {
    scoreText = `${formatNumber(score.total)} points in ${formatTime(firstBoard.duration)}`;
  }
  // A race has a score for each board, shown as each one plays.
  if (boards.length > 1) {
    scoreText = "";
  }
  fillResult({
    title: `${KIND_NAMES[replay.kind]} replay, ${describeLevel(seed)}`,
    scoreText,
    detailText: replay.players.join(", "),
    replay,
    playAgainLabel: "Play",
    whenPlayingAgain: openHome,
    isSharedReplay: true,
  });
  revealResult();
}

// Opens whatever the address asks for.
function openAddress() {
  const { pathname, search, hash } = window.location;
  // The pattern matches /r/ followed by the replay's id.
  const shortLink = /^\/r\/([A-Za-z0-9]{8})$/.exec(pathname);
  if (shortLink !== null) {
    openSharedReplay(async () => {
      return readReplay(await loadReplay(shortLink[1]));
    });
  } else if (hash.startsWith("#replay=")) {
    openSharedReplay(() => {
      return linkTextToReplay(hash.slice("#replay=".length));
    });
  } else if (pathname === "/join") {
    const code = new URLSearchParams(search).get("id");
    clearAddress();
    joinPartyFromLink(code);
  } else if (readText(HELP_SEEN_KEY) === null && getCurrentView() === "homeView") {
    openHelp();
  }
}

// Shows how to play. It opens by itself on the first visit, but not over
// something that a link opened.
function openHelp() {
  saveText(HELP_SEEN_KEY, "yes");
  openModal("helpModal");
}

// Wires up the top bar and the other ways to get about.
function startTopBar() {
  getElement("homeButton").addEventListener("click", openHome);
  getElement("resultHomeButton").addEventListener("click", openHome);
  getElement("helpButton").addEventListener("click", openHelp);
  getElement("leaderboardButton").addEventListener("click", openLeaderboard);
  getElement("settingsButton").addEventListener("click", () => {
    openModal("settingsModal");
  });
  getElement("themeButton").addEventListener("click", () => {
    openModal("themeModal");
  });
  getElement("partyButton").addEventListener("click", openParty);
}

startTheme();
drawIcons();
startModals();
startGameScreen();
startReplayPlayer();
startReplaySharing();
startResultPanel();
startSettings();
startThemeDialog();
startLeaderboard();
startTopBar();
startSoloGame();
startHomeDemo();
startParty();
startQueue();
openAddress();
window.addEventListener("hashchange", openAddress);
