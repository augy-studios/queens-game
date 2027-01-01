// The leaderboard dialog: best score, total points, and the highest level
// reached in each difficulty.

import { getLeaderboard } from "./api.js";
import { DIFFICULTIES, getDifficulty } from "./levels.js";
import { getSettings } from "./settings.js";
import { fillChoices, formatNumber, getElement, markChosen, openModal } from "./ui.js";

// What each board says about itself, and its columns after the rank and name.
const BOARDS = {
  best: {
    note: "Each player's best single level.",
    columns: [
      {
        title: "Level",
        read: (entry) => {
          return `${getDifficulty(entry.difficulty).label} ${entry.level}`;
        },
      },
      {
        title: "Score",
        read: (entry) => {
          return formatNumber(entry.score);
        },
      },
    ],
  },
  total: {
    note: "Every level a player has added, together.",
    columns: [
      {
        title: "Levels",
        read: (entry) => {
          return formatNumber(entry.levels);
        },
      },
      {
        title: "Points",
        read: (entry) => {
          return formatNumber(entry.total);
        },
      },
    ],
  },
  level: {
    note: "The highest level reached with none skipped.",
    columns: [
      {
        title: "Level",
        read: (entry) => {
          return formatNumber(entry.level);
        },
      },
    ],
  },
};

let chosenBoard = "best";
let chosenDifficulty = "easy";
// Goes up with every request, so a slow answer cannot replace a newer one.
let requestNumber = 0;

// Wires up the tabs.
export function startLeaderboard() {
  getElement("leaderboardTabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-board]");
    if (button !== null) {
      chosenBoard = button.dataset.board;
      loadBoard();
    }
  });
  const choices = DIFFICULTIES.map((difficulty) => {
    return { value: difficulty.id, label: difficulty.label };
  });
  fillChoices(getElement("leaderboardDifficulty"), "difficulty", choices, (difficultyId) => {
    chosenDifficulty = difficultyId;
    loadBoard();
  });
}

// Opens the dialog at the difficulty the player has chosen.
export function openLeaderboard() {
  chosenDifficulty = getSettings().difficulty;
  openModal("leaderboardModal");
  loadBoard();
}

// Shows a sentence where the table would be.
function showBoardMessage(text) {
  const message = document.createElement("p");
  message.className = "leaderboard-message";
  message.textContent = text;
  getElement("leaderboardBody").replaceChildren(message);
}

// Fetches the chosen board and shows it.
async function loadBoard() {
  markChosen(getElement("leaderboardTabs"), "board", chosenBoard);
  markChosen(getElement("leaderboardDifficulty"), "difficulty", chosenDifficulty);
  getElement("leaderboardDifficulty").hidden = chosenBoard !== "level";
  getElement("leaderboardNote").textContent = BOARDS[chosenBoard].note;
  showBoardMessage("Loading.");
  requestNumber += 1;
  const thisRequest = requestNumber;
  try {
    const entries = await getLeaderboard(chosenBoard, chosenDifficulty);
    if (thisRequest !== requestNumber) {
      return;
    }
    if (entries.length === 0) {
      showBoardMessage("Nobody is here yet. Solve a level to be first.");
    } else {
      getElement("leaderboardBody").replaceChildren(createTable(entries));
    }
  } catch (error) {
    if (thisRequest !== requestNumber) {
      return;
    }
    if (error.code === "offline") {
      showBoardMessage("The leaderboard needs a connection.");
    } else {
      showBoardMessage("The leaderboard did not load. Try again in a moment.");
    }
  }
}

// Makes one table cell. Names come from other people, so they are only ever
// written as text.
function createCell(tagName, text, className) {
  const cell = document.createElement(tagName);
  cell.textContent = text;
  if (className !== "") {
    cell.className = className;
  }
  return cell;
}

// Builds the table, marking the player's own row.
function createTable(entries) {
  const { columns } = BOARDS[chosenBoard];
  const ownName = getSettings().name.toLowerCase();
  const table = document.createElement("table");
  table.className = "leaderboard-table";

  const headingRow = document.createElement("tr");
  headingRow.append(createCell("th", "#", "rank"), createCell("th", "Name", ""));
  for (const column of columns) {
    headingRow.append(createCell("th", column.title, "number"));
  }
  const tableHead = document.createElement("thead");
  tableHead.append(headingRow);

  const tableBody = document.createElement("tbody");
  for (const entry of entries) {
    const row = document.createElement("tr");
    if (entry.name.toLowerCase() === ownName) {
      row.className = "is-you";
    }
    row.append(createCell("td", entry.rank, "rank"), createCell("td", entry.name, ""));
    for (const column of columns) {
      row.append(createCell("td", column.read(entry), "number"));
    }
    tableBody.append(row);
  }
  table.append(tableHead, tableBody);
  return table;
}
