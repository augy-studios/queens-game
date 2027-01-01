// GET /api/leaderboard?board=best|total|level&difficulty=easy|medium|hard
//   best (the default) -> { entries: [{ rank, name, score, difficulty, level }] }
//   total              -> { entries: [{ rank, name, total, levels }] }
//   level              -> { entries: [{ rank, name, level }] }
// difficulty is only for the level board (easy if left out).
// Top 50, one row per name, cached for a short while.

import { getDifficulty } from "../../js/levels.js";
import { endpoint, HttpError, limitRequests } from "../_lib/http.js";
import { databaseRequest } from "../_lib/supabase.js";

const MOST_ENTRIES = 50;

// For each board: what to ask the database and how to write one entry.
const BOARDS = {
  best: {
    query: "uwuqueens_leaderboard_best?select=name,score,difficulty,level&order=score.desc,reached_at.asc,name_key.asc",
    makeEntry: (row, rank) => {
      return { rank, name: row.name, score: row.score, difficulty: row.difficulty, level: row.level };
    },
  },
  total: {
    query: "uwuqueens_leaderboard_total?select=name,total,levels&order=total.desc,levels.asc,reached_at.asc,name_key.asc",
    makeEntry: (row, rank) => {
      return { rank, name: row.name, total: Number(row.total), levels: row.levels };
    },
  },
  level: {
    query: "uwuqueens_leaderboard_level?select=name,level&order=level.desc,reached_at.asc,name_key.asc",
    makeEntry: (row, rank) => {
      return { rank, name: row.name, level: row.level };
    },
  },
};

// The database request for a board, limited to the top entries.
function buildQuery(boardName, difficultyId) {
  let query = `${BOARDS[boardName].query}&limit=${MOST_ENTRIES}`;
  if (boardName !== "level") {
    return query;
  }
  let chosenDifficulty = difficultyId;
  if (chosenDifficulty === undefined) {
    chosenDifficulty = "easy";
  }
  if (getDifficulty(chosenDifficulty) === undefined) {
    throw new HttpError(400, "bad_difficulty", "That difficulty does not exist.");
  }
  query += `&difficulty=eq.${chosenDifficulty}`;
  return query;
}

export default endpoint("GET", async ({ request, response }) => {
  let boardName = request.query.board;
  if (boardName === undefined) {
    boardName = "best";
  }
  if (boardName !== "best" && boardName !== "total" && boardName !== "level") {
    throw new HttpError(400, "bad_board", "The board is best, total or level.");
  }
  const query = buildQuery(boardName, request.query.difficulty);
  await limitRequests(request, "leaderboard", 120, 60);

  const rows = await databaseRequest(query);
  response.setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
  const entries = rows.map((row, rowIndex) => {
    return BOARDS[boardName].makeEntry(row, rowIndex + 1);
  });
  return { entries };
});
