// The player's choices, kept in this browser, and the settings and theme
// dialogs that change them.

import { ApiError, checkName } from "./api.js";
import { getDifficulty } from "./levels.js";
import { tidyName } from "./replay-format.js";
import { readObject, readText, saveObject, saveText } from "./storage.js";
import { COLOUR_THEMES, applyColourTheme, applyMode, getColourTheme, getMode, getModePreference } from "./theme.js";
import { setIcon } from "./icons.js";
import { getElement, markChosen, showMessage } from "./ui.js";

const SETTINGS_KEY = "uwuqueens.settings";
// Kept apart from the rest, because index.html reads it before anything is drawn.
const BOARD_STYLE_KEY = "uwuqueens.boardStyle";

const settings = {
  name: "",
  addsScoresAutomatically: false,
  confirmsHints: false,
  difficulty: "easy",
};

// Takes over the saved settings, leaving out any that are damaged.
function readSavedSettings() {
  const savedSettings = readObject(SETTINGS_KEY, {});
  for (const settingName of Object.keys(settings)) {
    if (typeof savedSettings[settingName] === typeof settings[settingName]) {
      settings[settingName] = savedSettings[settingName];
    }
  }
  if (getDifficulty(settings.difficulty) === undefined) {
    settings.difficulty = "easy";
  }
}

readSavedSettings();

// A copy of the settings as they are now.
export function getSettings() {
  return { ...settings };
}

// Changes some settings and saves them.
export function changeSettings(changes) {
  Object.assign(settings, changes);
  saveObject(SETTINGS_KEY, settings);
  if (changes.name !== undefined) {
    getElement("settingsName").value = changes.name;
  }
  showSettings();
}

// Checks a name with the server and saves it. Without a connection it is saved
// as typed, and checked when it is used. Throws an ApiError if it is refused.
export async function saveName(typedName) {
  let name = tidyName(typedName);
  if (name === "") {
    throw new ApiError("empty_name", "Type a name first.", 400);
  }
  try {
    name = await checkName(name);
  } catch (error) {
    if (!error.canRetry) {
      throw error;
    }
  }
  changeSettings({ name });
  return name;
}

// Makes the settings dialog match the settings.
function showSettings() {
  const savedName = getElement("savedName");
  const hasName = settings.name !== "";
  if (hasName) {
    savedName.textContent = `Saved as ${settings.name}`;
  } else {
    savedName.textContent = "No name saved";
  }
  getElement("clearNameButton").hidden = !hasName;
  for (const row of document.querySelectorAll("[data-setting]")) {
    let isOn = settings[row.dataset.setting];
    // There is nothing to add a score under without a name.
    if (row.dataset.setting === "addsScoresAutomatically") {
      row.disabled = !hasName;
      isOn = isOn && hasName;
    }
    row.setAttribute("aria-checked", String(isOn));
  }
  let boardStyle = readText(BOARD_STYLE_KEY);
  if (boardStyle !== "contrast") {
    boardStyle = "colour";
  }
  markChosen(getElement("boardStylePicker"), "boardStyleChoice", boardStyle);
}

// Wires up the settings dialog.
export function startSettings() {
  getElement("settingsName").value = settings.name;
  getElement("nameForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = getElement("saveNameButton");
    saveButton.disabled = true;
    try {
      await saveName(getElement("settingsName").value);
      showMessage("nameMessage", "Name saved.");
    } catch (error) {
      showMessage("nameMessage", error.message, "error");
    }
    saveButton.disabled = false;
  });
  getElement("clearNameButton").addEventListener("click", () => {
    changeSettings({ name: "", addsScoresAutomatically: false });
    showMessage("nameMessage", "Name cleared.");
  });
  for (const row of document.querySelectorAll("[data-setting]")) {
    row.addEventListener("click", () => {
      const settingName = row.dataset.setting;
      changeSettings({ [settingName]: !settings[settingName] });
    });
  }
  getElement("boardStylePicker").addEventListener("click", (event) => {
    const button = event.target.closest("[data-board-style-choice]");
    if (button !== null) {
      saveText(BOARD_STYLE_KEY, button.dataset.boardStyleChoice);
      document.documentElement.setAttribute("data-board-style", button.dataset.boardStyleChoice);
      showSettings();
    }
  });
  showSettings();
}

// Makes the theme dialog and its button match the theme.
function showTheme() {
  const preference = getModePreference();
  const mode = getMode();
  markChosen(getElement("modeToggle"), "mode", preference);
  const note = getElement("modeNote");
  note.hidden = preference !== "time";
  note.textContent = `Light from 09:00 to 18:00, dark the rest of the time. It is ${mode} now.`;
  let iconName = "sun";
  if (preference === "time") {
    iconName = "clock";
  } else if (mode === "dark") {
    iconName = "moon";
  }
  setIcon(getElement("themeButton").querySelector("[data-icon]"), iconName);
  const currentTheme = getColourTheme();
  for (const swatch of document.querySelectorAll(".swatch")) {
    const isChosen = swatch.dataset.themeId === currentTheme.id;
    swatch.classList.toggle("active", isChosen);
    swatch.setAttribute("aria-pressed", String(isChosen));
  }
}

// Fills in and wires up the theme dialog.
export function startThemeDialog() {
  for (const theme of COLOUR_THEMES) {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "swatch";
    swatch.dataset.themeId = theme.id;
    swatch.style.setProperty("--swatch-color", theme.hex);
    const dot = document.createElement("span");
    dot.className = "swatch-dot";
    swatch.append(dot, theme.label);
    swatch.addEventListener("click", () => {
      applyColourTheme(theme.id);
      showTheme();
    });
    getElement("swatchGrid").append(swatch);
  }
  getElement("modeToggle").addEventListener("click", (event) => {
    const button = event.target.closest("[data-mode]");
    if (button !== null) {
      applyMode(button.dataset.mode);
      showTheme();
    }
  });
  document.addEventListener("uwu:modechange", showTheme);
  showTheme();
}
