// Solved levels on their way to the server. A level solved without a connection
// waits here, in this browser, and is sent once there is one.
//
// The Top level board only counts a level when the level before it is recorded
// too, so levels are sent in the order they were solved, one at a time.
//
// Events on document:
//   uwuqueens:recorded  { playId, result }         the server has saved it
//   uwuqueens:refused   { play, code, message }    the server will never take it
//   uwuqueens:waiting                              one could not be sent for now
//   uwuqueens:queue                                the number waiting changed

import { ApiError, finishLevel } from "./api.js";
import { readObject, saveObject } from "./storage.js";

const QUEUE_KEY = "uwuqueens.queue";
const RETRY_MILLISECONDS = 60000;
const NAME_PROBLEMS = ["empty_name", "bad_name", "rude_name"];

// Used instead of storage when storage is blocked or full.
let waitingLevels = [];
let canSave = true;
let isSending = false;

// The levels waiting, oldest first. Read again each time, because another tab
// may have sent some.
function getWaitingLevels() {
  const savedLevels = readObject(QUEUE_KEY, null);
  if (canSave && Array.isArray(savedLevels)) {
    waitingLevels = savedLevels.filter((play) => {
      return play !== null && typeof play === "object";
    });
  }
  return waitingLevels;
}

// Saves the list and tells the page.
function setWaitingLevels(levels) {
  waitingLevels = levels;
  canSave = saveObject(QUEUE_KEY, levels);
  document.dispatchEvent(new CustomEvent("uwuqueens:queue"));
}

// Takes one level off the list.
function removeLevel(playId) {
  const remainingLevels = getWaitingLevels().filter((play) => {
    return play.playId !== playId;
  });
  setWaitingLevels(remainingLevels);
}

// Changes the name on one level. Returns false if it is not waiting any more.
function changeName(playId, name) {
  const levels = getWaitingLevels();
  const play = levels.find((waitingPlay) => {
    return waitingPlay.playId === playId;
  });
  if (play === undefined) {
    return false;
  }
  play.name = name;
  setWaitingLevels(levels);
  return true;
}

// How many solved levels are waiting.
export function countWaitingLevels() {
  return getWaitingLevels().length;
}

// Adds a solved level, in the shape /api/level/finish takes, and sends it.
export function queueLevel(play) {
  setWaitingLevels([...getWaitingLevels(), play]);
  sendWaitingLevels();
}

// Puts a name on a level that is still waiting. Returns false if it has gone.
export function nameWaitingLevel(playId, name) {
  const wasWaiting = changeName(playId, name);
  sendWaitingLevels();
  return wasWaiting;
}

// Sends everything that is waiting. Stops at the first level that cannot get
// through now, and leaves it for later.
async function sendWaitingLevels() {
  if (isSending) {
    return;
  }
  isSending = true;
  try {
    let canGoOn = true;
    while (canGoOn && getWaitingLevels().length > 0) {
      canGoOn = await sendLevel(getWaitingLevels()[0]);
    }
  } finally {
    isSending = false;
  }
}

// Whether a level was given another name after it was sent off.
function hasNewName(playId, sentName) {
  return getWaitingLevels().some((play) => {
    return play.playId === playId && play.name !== sentName;
  });
}

// Sends one level. Returns false if it should be tried again later.
async function sendLevel(play) {
  const sentName = play.name;
  try {
    const result = await finishLevel(play);
    // A name added in the meantime is sent too. The server keeps the level once.
    if (hasNewName(play.playId, sentName)) {
      return true;
    }
    removeLevel(play.playId);
    document.dispatchEvent(new CustomEvent("uwuqueens:recorded", { detail: { playId: play.playId, result } }));
    return true;
  } catch (error) {
    if (!(error instanceof ApiError) || error.canRetry) {
      document.dispatchEvent(new CustomEvent("uwuqueens:waiting"));
      return false;
    }
    // A refused name is no reason to lose the level, so it goes without one.
    if (NAME_PROBLEMS.includes(error.code) && sentName !== null) {
      changeName(play.playId, null);
      return true;
    }
    removeLevel(play.playId);
    const detail = { play, code: error.code, message: error.message };
    document.dispatchEvent(new CustomEvent("uwuqueens:refused", { detail }));
    return true;
  }
}

// Tries again when the connection comes back, when the page is looked at again
// and every minute while something is waiting.
export function startQueue() {
  window.addEventListener("online", sendWaitingLevels);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      sendWaitingLevels();
    }
  });
  setInterval(sendWaitingLevels, RETRY_MILLISECONDS);
  sendWaitingLevels();
}
