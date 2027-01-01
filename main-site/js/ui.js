// Page helpers that every screen shares: screens, dialogs, messages, copying,
// sharing, and writing times and numbers.

const VIEW_IDS = ["homeView", "gameView", "partyView"];
const VIBRATION_MILLISECONDS = 10;

// Goes up each time a screen is opened.
let visitNumber = 0;

// The element with this id.
export function getElement(elementId) {
  return document.getElementById(elementId);
}

// Shows one screen and hides the others.
export function showView(viewId) {
  visitNumber += 1;
  for (const otherViewId of VIEW_IDS) {
    getElement(otherViewId).hidden = otherViewId !== viewId;
  }
  window.scrollTo(0, 0);
  document.dispatchEvent(new CustomEvent("uwuqueens:view", { detail: { viewId } }));
}

// A number for the visit to the screen on show. Something slow can compare it
// before and after, to see whether the player has moved on meanwhile.
export function getVisitNumber() {
  return visitNumber;
}

// Gives a short buzz on devices that can. Safari has no vibration for websites.
export function vibrateBriefly() {
  if (navigator.vibrate !== undefined) {
    navigator.vibrate(VIBRATION_MILLISECONDS);
  }
}

// The id of the screen on show.
export function getCurrentView() {
  return VIEW_IDS.find((viewId) => {
    return !getElement(viewId).hidden;
  });
}

// Dialogs

let openModalId = null;
let focusBeforeModal = null;
// Runs when a question is closed without a yes.
let whenDismissed = null;

// Opens a dialog and keeps the keyboard inside it.
export function openModal(modalId) {
  if (openModalId !== null) {
    closeModal();
  }
  focusBeforeModal = document.activeElement;
  openModalId = modalId;
  const backdrop = getElement(modalId);
  backdrop.classList.remove("hidden");
  document.body.classList.add("modal-open");
  document.querySelector(".page").inert = true;
  // The dialog itself takes the focus, so a phone does not open its keyboard.
  const dialog = backdrop.querySelector(".modal");
  dialog.tabIndex = -1;
  dialog.focus({ preventScroll: true });
}

// Closes the open dialog and puts the focus back where it was.
function closeModal() {
  if (openModalId === null) {
    return;
  }
  getElement(openModalId).classList.add("hidden");
  openModalId = null;
  document.body.classList.remove("modal-open");
  document.querySelector(".page").inert = false;
  if (focusBeforeModal !== null && focusBeforeModal.isConnected) {
    focusBeforeModal.focus({ preventScroll: true });
  }
  if (whenDismissed !== null) {
    const dismiss = whenDismissed;
    whenDismissed = null;
    dismiss();
  }
}

// Whether a dialog is open.
export function isModalOpen() {
  return openModalId !== null;
}

// Asks a yes or no question. Resolves to true for yes, and to false for no or
// for closing the question.
export function askToConfirm({ title, text, yesLabel }) {
  getElement("confirmTitle").textContent = title;
  getElement("confirmText").textContent = text;
  getElement("confirmYesButton").textContent = yesLabel;
  return new Promise((resolve) => {
    openModal("confirmModal");
    whenDismissed = () => {
      resolve(false);
    };
    getElement("confirmYesButton").onclick = () => {
      whenDismissed = null;
      closeModal();
      resolve(true);
    };
  });
}

// Wires up every way to close a dialog: its close button, the space around it
// and the Escape key.
export function startModals() {
  document.addEventListener("click", (event) => {
    const wasOutside = event.target.classList.contains("modal-backdrop");
    if (wasOutside || event.target.closest("[data-close-modal]") !== null) {
      closeModal();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (openModalId === null) {
      return;
    }
    if (event.key === "Escape") {
      closeModal();
    } else if (event.key === "Tab") {
      keepFocusInside(event, getElement(openModalId));
    }
  });
}

// Sends the Tab key round the dialog instead of out of it.
function keepFocusInside(event, backdrop) {
  const controls = Array.from(backdrop.querySelectorAll("button, input, a")).filter((control) => {
    return !control.disabled && control.offsetParent !== null;
  });
  const firstControl = controls[0];
  const lastControl = controls[controls.length - 1];
  const isAtStart = document.activeElement === firstControl || !controls.includes(document.activeElement);
  if (event.shiftKey && isAtStart) {
    event.preventDefault();
    lastControl.focus();
  } else if (!event.shiftKey && document.activeElement === lastControl) {
    event.preventDefault();
    firstControl.focus();
  }
}

// Messages

// Writes a message under a form. `tone` is "good", "error" or "plain".
export function showMessage(elementId, text, tone = "good") {
  const element = getElement(elementId);
  element.textContent = text;
  element.classList.toggle("error", tone === "error");
  element.classList.toggle("plain", tone === "plain");
}

// Marks one button of a group as chosen. `attribute` is a data attribute's
// name as dataset writes it, such as "boardStyleChoice".
export function markChosen(container, attribute, value) {
  for (const button of container.querySelectorAll("button")) {
    const isChosen = button.dataset[attribute] === String(value);
    button.classList.toggle("active", isChosen);
    button.setAttribute("aria-pressed", String(isChosen));
  }
}

// Fills a group with one button for each choice, { value, label }.
export function fillChoices(container, attribute, choices, whenChosen) {
  container.replaceChildren();
  for (const choice of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mode-btn";
    button.dataset[attribute] = choice.value;
    button.textContent = choice.label;
    button.addEventListener("click", () => {
      whenChosen(choice.value);
    });
    container.append(button);
  }
}

// Copying and sharing

// Copies text. Returns whether it worked.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyTheOldWay(text);
  }
}

// For browsers that do not allow the clipboard: selects the text in a hidden
// field and asks the browser to copy the selection.
function copyTheOldWay(text) {
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  let wasCopied = false;
  try {
    wasCopied = document.execCommand("copy");
  } catch {
    wasCopied = false;
  }
  field.remove();
  return wasCopied;
}

// Offers a link through the device's own share sheet, or copies it where there
// is none. Returns a sentence to show, which is empty if the player cancelled.
export async function shareLink(title, url) {
  const isTouchDevice = window.matchMedia("(pointer: coarse)").matches;
  if (isTouchDevice && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "";
    } catch (error) {
      if (error.name === "AbortError") {
        return "";
      }
      // Anything else falls through to copying.
    }
  }
  if (await copyText(url)) {
    return "Link copied.";
  }
  return `Copy this link: ${url}`;
}

// Writing things out

// Writes milliseconds as minutes and seconds, such as "1:05" or "1:02:05".
export function formatTime(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`;
  }
  return `${minutes}:${seconds}`;
}

// Writes a number with commas, such as "12,345".
export function formatNumber(number) {
  return number.toLocaleString("en-GB");
}
