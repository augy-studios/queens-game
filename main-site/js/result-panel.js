// The panel above the board when a game is over: the score, what to do next and
// the seed to copy.

import { copyText, getElement } from "./ui.js";
import { setReplayToShare } from "./share-replay.js";

const COPIED_MILLISECONDS = 1800;

let seedText = "";
let copiedTimer = null;
// What the play again button does for this result.
let onPlayAgain = null;

// Fills in a finished game's result, which revealResult then shows, so that the
// replay can open at the same moment. `playAgainLabel` is empty when there is
// nothing to play next, as for a guest in a party. A replay from a link comes
// before its result, because the replay is what the link was opened for.
export function fillResult({
  title,
  scoreText,
  detailText,
  replay,
  playAgainLabel,
  whenPlayingAgain,
  isSharedReplay = false,
}) {
  getElement("gameView").classList.toggle("shows-replay-first", isSharedReplay);
  // The play button of a shared replay already goes to the start screen.
  getElement("resultHomeButton").hidden = isSharedReplay;
  getElement("resultTitle").textContent = title;
  getElement("resultScore").textContent = scoreText;
  getElement("resultDetails").textContent = detailText;
  getElement("playAgainLabel").textContent = playAgainLabel;
  getElement("playAgainButton").hidden = playAgainLabel === "";
  onPlayAgain = whenPlayingAgain;
  seedText = replay.seed;
  clearTimeout(copiedTimer);
  getElement("resultSeed").textContent = seedText;
  setReplayToShare(replay);
  getElement("submitForm").hidden = true;
  getElement("submitMessage").textContent = "";
  // A party fills this in again after the result is shown.
  getElement("resultStandings").hidden = true;
}

// Shows the result that was filled in.
export function revealResult() {
  getElement("resultPanel").hidden = false;
  window.scrollTo(0, 0);
  // Moving the focus here makes a screen reader read the result out.
  getElement("resultTitle").focus({ preventScroll: true });
}

// Wires up the buttons that every result has.
export function startResultPanel() {
  getElement("playAgainButton").addEventListener("click", () => {
    onPlayAgain();
  });
  getElement("copySeedButton").addEventListener("click", async () => {
    let message = "could not be copied";
    if (await copyText(seedText)) {
      message = "copied";
    }
    const resultSeed = getElement("resultSeed");
    resultSeed.textContent = `${seedText} ${message}`;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      resultSeed.textContent = seedText;
    }, COPIED_MILLISECONDS);
  });
}
