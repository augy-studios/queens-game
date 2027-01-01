// Turns a finished game into a link. With a connection the replay is saved on
// the server and the link is short. Without one the whole game is packed into
// the link itself, which is longer but needs no server.

import { saveReplay } from "./api.js";
import { replayToLinkText } from "./replay-format.js";
import { getElement, shareLink, showMessage } from "./ui.js";

const SITE_ADDRESS = window.location.origin;

// The replay that the share button shares, and its link once it has one.
let replayToShare = null;
let savedLink = null;

// Chooses what the share button shares.
export function setReplayToShare(replay) {
  replayToShare = replay;
  savedLink = null;
  showMessage("shareMessage", "");
}

// Makes the shortest link to a replay that works right now.
async function createLink(replay) {
  try {
    const replayId = await saveReplay(replay);
    return `${SITE_ADDRESS}/r/${replayId}`;
  } catch {
    const linkText = await replayToLinkText(replay);
    return `${SITE_ADDRESS}/#replay=${linkText}`;
  }
}

// Shares the replay of the result on show. Stops quietly if another result has
// taken its place while the link was being made.
async function shareReplay() {
  const replay = replayToShare;
  let link = savedLink;
  if (link === null) {
    showMessage("shareMessage", "Making the link.", "plain");
    link = await createLink(replay);
    if (replay !== replayToShare) {
      return;
    }
    // A long link is tried again next time, in case the connection is back.
    if (link.includes("/r/")) {
      savedLink = link;
    }
  }
  const message = await shareLink("uwuQueens replay", link);
  if (replay === replayToShare) {
    showMessage("shareMessage", message);
  }
}

// Wires up the share button.
export function startReplaySharing() {
  const shareButton = getElement("shareReplayButton");
  shareButton.addEventListener("click", async () => {
    shareButton.disabled = true;
    await shareReplay();
    shareButton.disabled = false;
  });
}
