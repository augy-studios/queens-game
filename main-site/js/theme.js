// Theme: seven brand colours, and light, dark or time-based mode.
// Follows docs/uwuapps-theme.md. Light and classic green are the defaults,
// whatever the device prefers, until the player picks something else.

import { readText, saveText } from "./storage.js";

const STORAGE_KEY_COLOUR = "uwuqueens.colorTheme";
const STORAGE_KEY_MODE = "uwuqueens.mode";

export const COLOUR_THEMES = [
  { id: "classic", label: "Classic", hex: "#ccffcc" },
  { id: "not-green-1", label: "Not green 1", hex: "#ffcccc" },
  { id: "not-green-2", label: "Not green 2", hex: "#ccccff" },
  { id: "not-green-3", label: "Not green 3", hex: "#ffffcc" },
  { id: "not-green-4", label: "Not green 4", hex: "#ffccff" },
  { id: "not-green-5", label: "Not green 5", hex: "#ccffff" },
  { id: "really-light-green", label: "Really really light green", hex: "#ffffff" },
];

const MODE_PREFERENCES = ["light", "dark", "time"];

// Time-based mode is light between these hours. index.html repeats them in its
// first script, which runs before this file. Change both together.
const LIGHT_FROM_HOUR = 9;
const LIGHT_UNTIL_HOUR = 18;

let modeTimer = null;

// Turns "#ccffcc" into "204, 255, 204" for use inside rgba().
function hexToRgbText(hex) {
  const red = parseInt(hex.slice(1, 3), 16);
  const green = parseInt(hex.slice(3, 5), 16);
  const blue = parseInt(hex.slice(5, 7), 16);
  return `${red}, ${green}, ${blue}`;
}

// The brand colour in use.
export function getColourTheme() {
  const savedId = readText(STORAGE_KEY_COLOUR);
  const savedTheme = COLOUR_THEMES.find((theme) => {
    return theme.id === savedId;
  });
  if (savedTheme === undefined) {
    return COLOUR_THEMES[0];
  }
  return savedTheme;
}

// What the player chose: light, dark or time.
export function getModePreference() {
  const saved = readText(STORAGE_KEY_MODE);
  if (MODE_PREFERENCES.includes(saved)) {
    return saved;
  }
  return "light";
}

// What the page should look like now: light or dark, never "time".
export function getMode() {
  const preference = getModePreference();
  if (preference !== "time") {
    return preference;
  }
  const hour = new Date().getHours();
  if (hour >= LIGHT_FROM_HOUR && hour < LIGHT_UNTIL_HOUR) {
    return "light";
  }
  return "dark";
}

// Colours the page and remembers the choice.
export function applyColourTheme(themeId) {
  saveText(STORAGE_KEY_COLOUR, themeId);
  const theme = getColourTheme();
  const page = document.documentElement;
  page.setAttribute("data-color-theme", theme.id);
  page.style.setProperty("--brand", theme.hex);
  page.style.setProperty("--brand-rgb", hexToRgbText(theme.hex));
  document.querySelector('meta[name="theme-color"]').setAttribute("content", theme.hex);
}

// Switches mode and remembers the choice, not what it came to, so that "time"
// is still "time" tomorrow.
export function applyMode(preference) {
  saveText(STORAGE_KEY_MODE, preference);
  document.documentElement.setAttribute("data-mode", getMode());
  document.documentElement.setAttribute("data-mode-preference", preference);
  scheduleModeCheck();
}

// Milliseconds until the clock next reaches 09:00 or 18:00.
function getMillisecondsUntilModeChange() {
  const now = new Date();
  const nextChange = new Date(now);
  nextChange.setMinutes(0, 0, 0);
  if (now.getHours() < LIGHT_FROM_HOUR) {
    nextChange.setHours(LIGHT_FROM_HOUR);
  } else if (now.getHours() < LIGHT_UNTIL_HOUR) {
    nextChange.setHours(LIGHT_UNTIL_HOUR);
  } else {
    nextChange.setDate(nextChange.getDate() + 1);
    nextChange.setHours(LIGHT_FROM_HOUR);
  }
  // A second late, so a timer that fires a little early cannot loop.
  return Math.max(1000, nextChange.getTime() - now.getTime() + 1000);
}

// Sets one timer for the next change, and only in time-based mode.
function scheduleModeCheck() {
  clearTimeout(modeTimer);
  if (getModePreference() === "time") {
    modeTimer = setTimeout(refreshTimeMode, getMillisecondsUntilModeChange());
  }
}

// Changes the page if the clock has crossed into or out of daylight hours.
function refreshTimeMode() {
  if (getModePreference() !== "time") {
    return;
  }
  const mode = getMode();
  if (mode !== document.documentElement.getAttribute("data-mode")) {
    document.documentElement.setAttribute("data-mode", mode);
    document.dispatchEvent(new CustomEvent("uwu:modechange", { detail: { mode, preference: "time" } }));
  }
  scheduleModeCheck();
}

// Applies the saved theme and keeps time-based mode right from then on.
export function startTheme() {
  applyColourTheme(getColourTheme().id);
  applyMode(getModePreference());
  // A device that slept through the change corrects itself on waking.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshTimeMode();
    }
  });
}
