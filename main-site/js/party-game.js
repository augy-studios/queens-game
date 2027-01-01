// The rules of a party, kept on the host's device: who is in, which game is on,
// and every board. Guests only send what they did, and the host decides what
// happened. There is no page code or network code in here.
//
// In a race everyone has the same puzzle on a board of their own. In co-op
// everyone shares one board.

import { GameState } from "./game-state.js";
import { HIGHEST_LEVEL } from "./levels.js";
import { LONGEST_GAME_MILLISECONDS, MOST_PLAYERS, createReplay, isPaintable, tidyName } from "./replay-format.js";
import { calculateScore } from "./score.js";
import { createPuzzleFromSeed, createSeed, parseSeed } from "./seed.js";

const COUNTDOWN_MILLISECONDS = 3000;
// How long a race waits for a player who went away, as they may be reloading.
const AWAY_MILLISECONDS = 30000;
// Leaves room for a space and a number after a name that is taken.
const LONGEST_SHARED_NAME = 17;

// One party, from the first lobby until the host leaves.
export class PartyGame {
  // Opens the lobby with the host in the first seat.
  constructor(hostPlayerId, hostName) {
    // Everyone with a seat: { seat, playerId, name, isConnected, awaySince }.
    // Seat numbers are shown to everyone, but a playerId is what lets somebody come back to
    // their seat, so it is never passed on.
    this.players = [];
    this.nextSeat = 0;
    this.hostPlayerId = hostPlayerId;
    this.options = { mode: "race", difficulty: "easy", level: 1, seedText: "" };
    // "lobby", "playing" or "over". The countdown is part of playing.
    this.phase = "lobby";
    // The game being played, or the one that has just ended.
    this.match = null;
    this.matchNumber = 0;
    this.addPlayer(hostPlayerId, hostName);
  }

  // Players

  // The player with this id, or undefined.
  findPlayer(playerId) {
    return this.players.find((player) => {
      return player.playerId === playerId;
    });
  }

  // Seats a newcomer, or welcomes a player back to their old seat.
  addPlayer(playerId, name) {
    let player = this.findPlayer(playerId);
    if (player === undefined) {
      if (this.players.length >= MOST_PLAYERS) {
        return;
      }
      this.nextSeat += 1;
      player = { seat: this.nextSeat, playerId, name: "", isConnected: true, awaySince: null };
      this.players.push(player);
    }
    let wantedName = tidyName(name);
    if (wantedName === "") {
      wantedName = `Player ${player.seat}`;
    }
    player.name = this.createUniqueName(wantedName, player.seat);
    this.markPresent(player);
  }

  // Adds a number to a name that somebody else has, such as "Sam 2".
  createUniqueName(wantedName, ownSeat) {
    let others = this.players;
    if (this.match !== null) {
      others = [...this.players, ...this.match.members];
    }
    const takenNames = others.filter((other) => {
      return other.seat !== ownSeat;
    }).map((other) => {
      return other.name.toLowerCase();
    });
    let name = wantedName;
    let number = 1;
    while (takenNames.includes(name.toLowerCase())) {
      number += 1;
      name = `${Array.from(wantedName).slice(0, LONGEST_SHARED_NAME).join("").trim()} ${number}`;
    }
    return name;
  }

  // A player is here. A co-op game can be joined part way through. A race cannot.
  markPresent(player) {
    player.isConnected = true;
    player.awaySince = null;
    if (this.phase === "playing" && this.match.mode === "coop") {
      this.addToMatch(player);
    }
  }

  // Notes that a player has gone quiet or is heard from again. They keep their
  // seat either way.
  setConnected(playerId, isConnected, now) {
    const player = this.findPlayer(playerId);
    if (player === undefined || player.isConnected === isConnected) {
      return;
    }
    if (isConnected) {
      this.markPresent(player);
    } else {
      player.isConnected = false;
      player.awaySince = now;
    }
  }

  // A player left on purpose, so their seat is free.
  removePlayer(playerId) {
    this.players = this.players.filter((player) => {
      return player.playerId !== playerId;
    });
  }

  // Whether a player has been away for too long to wait for.
  isLongGone(player, now) {
    return !player.isConnected && now - player.awaySince >= AWAY_MILLISECONDS;
  }

  // Frees the seats of players who have no connection any more.
  removeAbsentPlayers(presentPlayerIds) {
    this.players = this.players.filter((player) => {
      return player.playerId === this.hostPlayerId || presentPlayerIds.includes(player.playerId);
    });
  }

  // Starting

  // Changes what the next game will be.
  changeOptions(changes) {
    Object.assign(this.options, changes);
  }

  // Starts a game for everyone who is here, after a short countdown.
  start(now) {
    const { mode, difficulty, level, seedText } = this.options;
    let seed = parseSeed(seedText);
    if (seed === null) {
      seed = parseSeed(createSeed(difficulty, level));
    }
    const puzzle = createPuzzleFromSeed(seed);
    this.matchNumber += 1;
    this.match = {
      mode,
      seed,
      puzzle,
      startsAt: now + COUNTDOWN_MILLISECONDS,
      // Everyone playing: { seat, name }. Names stay here if somebody leaves.
      members: [],
      // One board each in a race: { seat, state, endedAt }. One for all in co-op.
      boards: [],
    };
    if (mode === "coop") {
      this.match.boards.push({ seat: null, state: new GameState(puzzle), endedAt: null });
    }
    this.phase = "playing";
    for (const player of this.players) {
      if (player.isConnected) {
        this.addToMatch(player);
      }
    }
  }

  // Adds a player to the game, with a board of their own in a race.
  addToMatch(player) {
    const { match } = this;
    const isAlreadyIn = match.members.some((member) => {
      return member.seat === player.seat;
    });
    if (isAlreadyIn || match.members.length >= MOST_PLAYERS) {
      return;
    }
    match.members.push({ seat: player.seat, name: player.name });
    if (match.mode === "race") {
      match.boards.push({ seat: player.seat, state: new GameState(match.puzzle), endedAt: null });
    }
  }

  // Goes back to the lobby. After a solved board the next one is a level up.
  returnToLobby() {
    const wasSolved = this.match.boards.some((board) => {
      return board.state.isSolved;
    });
    if (wasSolved && this.options.seedText === "") {
      this.options.level = Math.min(HIGHEST_LEVEL, this.options.level + 1);
    }
    this.options.seedText = "";
    this.phase = "lobby";
    this.match = null;
  }

  // Playing

  // The board a player plays on, or undefined if they are not in this game.
  findBoard(playerId) {
    const player = this.findPlayer(playerId);
    if (player === undefined || this.match === null) {
      return undefined;
    }
    const isMember = this.match.members.some((member) => {
      return member.seat === player.seat;
    });
    if (!isMember) {
      return undefined;
    }
    return this.match.boards.find((board) => {
      return board.seat === null || board.seat === player.seat;
    });
  }

  // The place of a seat in the game's list of members, which is how a replay
  // names its players. Null for the board everyone shares.
  findMemberNumber(seat) {
    if (seat === null) {
      return null;
    }
    return this.match.members.findIndex((member) => {
      return member.seat === seat;
    });
  }

  // Milliseconds since the game began. Negative during the countdown.
  getMatchTime(now) {
    return Math.min(LONGEST_GAME_MILLISECONDS, now - this.match.startsAt);
  }

  // Plays an action a player sent. Anything wrong with it is ignored.
  playAction(playerId, sentAction, now) {
    const board = this.findBoard(playerId);
    if (this.phase !== "playing" || board === undefined || board.endedAt !== null || now < this.match.startsAt) {
      return;
    }
    const action = this.readAction(sentAction);
    if (action === null) {
      return;
    }
    const { actions } = board.state;
    action.time = Math.round(this.getMatchTime(now));
    if (actions.length > 0) {
      action.time = Math.max(action.time, actions[actions.length - 1].time);
    }
    if (this.match.mode === "coop") {
      action.player = this.findMemberNumber(this.findPlayer(playerId).seat);
    }
    board.state.applyAction(action);
    if (board.state.isSolved) {
      board.endedAt = action.time;
      this.endIfEveryoneIsDone(now);
    }
  }

  // Copies the parts of an action that are allowed, or returns null. It came
  // from another device, so nothing about it is trusted.
  readAction(sentAction) {
    if (sentAction === null || typeof sentAction !== "object") {
      return null;
    }
    const squareCount = this.match.puzzle.colours.length;
    const { kind, square, squares, mark } = sentAction;
    if (kind === "tap" && Number.isInteger(square) && square >= 0 && square < squareCount) {
      return { kind, square };
    }
    if (kind === "paint" && isPaintable(mark, squares, squareCount)) {
      return { kind, squares: squares.slice(), mark };
    }
    if (kind === "undo" || kind === "hint") {
      return { kind };
    }
    return null;
  }

  // A racer stops before solving the board.
  giveUp(playerId, now) {
    const board = this.findBoard(playerId);
    if (this.phase !== "playing" || this.match.mode !== "race" || board === undefined || board.endedAt !== null) {
      return;
    }
    board.endedAt = Math.max(0, Math.round(this.getMatchTime(now)));
    this.endIfEveryoneIsDone(now);
  }

  // Ends the game once nobody is playing. Players who have only just gone away
  // are waited for.
  endIfEveryoneIsDone(now) {
    if (this.phase !== "playing") {
      return;
    }
    const isAnyonePlaying = this.match.boards.some((board) => {
      if (board.endedAt !== null) {
        return false;
      }
      return this.players.some((player) => {
        return !this.isLongGone(player, now) && (board.seat === null || board.seat === player.seat);
      });
    });
    if (!isAnyonePlaying) {
      this.end(now);
    }
  }

  // Ends the game for everyone. Unfinished boards stop where they are.
  end(now) {
    for (const board of this.match.boards) {
      if (board.endedAt === null) {
        board.endedAt = Math.max(0, Math.round(this.getMatchTime(now)));
      }
    }
    this.phase = "over";
  }

  // Telling everyone

  // The score of one board so far.
  getBoardScore(board, now) {
    let duration = board.endedAt;
    if (duration === null) {
      duration = Math.max(0, this.getMatchTime(now));
    }
    return calculateScore(board.state, duration, this.match.seed.level, true).total;
  }

  // One line for each player, best first: solved boards above the rest, then
  // by score.
  getStandings(now) {
    const lines = this.players.map((player) => {
      const line = {
        seat: player.seat,
        name: player.name,
        isHost: player.playerId === this.hostPlayerId,
        isConnected: player.isConnected,
        isPlaying: false,
        isSolved: false,
        isDone: false,
        crowns: 0,
        score: 0,
        time: 0,
      };
      const board = this.findBoard(player.playerId);
      if (board !== undefined) {
        line.isPlaying = true;
        line.isSolved = board.state.isSolved;
        line.isDone = board.endedAt !== null;
        line.crowns = board.state.getCrownedSquares().length;
        line.score = this.getBoardScore(board, now);
        if (line.isDone) {
          line.time = board.endedAt;
        }
      }
      return line;
    });
    if (this.match === null || this.match.mode === "coop") {
      return lines;
    }
    return lines.sort((first, second) => {
      if (first.isSolved !== second.isSolved) {
        return Number(second.isSolved) - Number(first.isSolved);
      }
      return second.score - first.score;
    });
  }

  // Everything one player's device needs to draw its screen. `standings` is
  // passed in because it is the same for everybody.
  getSnapshot(playerId, standings, now) {
    const { mode, difficulty, level, seedText } = this.options;
    const snapshot = {
      type: "state",
      phase: this.phase,
      options: { mode, difficulty, level, seedText },
      players: standings,
      you: this.findPlayer(playerId).seat,
      match: null,
      board: null,
    };
    if (this.match === null) {
      return snapshot;
    }
    snapshot.match = {
      number: this.matchNumber,
      mode: this.match.mode,
      seed: this.match.seed.text,
      time: Math.round(this.getMatchTime(now)),
    };
    const board = this.findBoard(playerId);
    if (board !== undefined) {
      snapshot.board = {
        // Whose board this is in the replay. Null when everyone shares it.
        player: this.findMemberNumber(board.seat),
        // One digit for each square keeps the message small.
        marks: board.state.marks.join(""),
        hintedSquare: board.state.hintedSquare,
        hintRemovedMarks: board.state.hintRemovedMarks,
        canUndo: board.state.canUndo(),
        isSolved: board.state.isSolved,
        isDone: board.endedAt !== null,
        score: this.getBoardScore(board, now),
        endedAt: board.endedAt,
      };
    }
    return snapshot;
  }

  // The finished game as a replay.
  getReplay() {
    const { mode, seed, members, boards } = this.match;
    const names = members.map((member) => {
      return member.name;
    });
    const replayBoards = boards.map((board) => {
      return { player: this.findMemberNumber(board.seat), duration: board.endedAt, actions: board.state.actions };
    });
    return createReplay(mode, seed.text, true, names, replayBoards);
  }
}
