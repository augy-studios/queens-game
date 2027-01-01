# The uwuQueens site

Plain HTML, CSS and JavaScript modules. Vercel serves this folder as it is and
runs the files in `api/` as server functions.

## How to play

- Tap a square for an X, tap it again for a crown, and once more to clear it.
- A crown marks the squares it rules out by itself.
- The board on the start screen shows this by solving itself, and How to play
  opens on the first visit.
- Drag to draw X's, or drag from an X to rub them out.
- Crowns that clash turn red.
- Undo has no limit. A hint takes off what is wrong, or points at a square.
- On a keyboard: arrow keys, Space, Backspace to undo and H for a hint.

## Levels

Each difficulty has its own run of levels, kept in the browser. The board grows
after every five levels.

| Difficulty | First board | Largest board |
| --- | --- | --- |
| Easy | 5 by 5 | 6 by 6 |
| Medium | 7 by 7 | 8 by 8 |
| Hard | 9 by 9 | 10 by 10 |

A seed such as `M12-BCDF-GHJK` holds the difficulty, the level and the puzzle,
so it always makes the same board. A pasted seed is unranked and does not move
the player on, because its answer could be known already.

## Scores

`js/score.js` is the only place scores are worked out.

| Part | Worth |
| --- | --- |
| Crowns | 10 for the first, 20 for the second, and so on |
| A quick turn | Up to 50% more for that crown: all of it within 3 seconds, none after 30 |
| Solving the board | 200 |
| Board size | 100% for 5 by 5, up to 350% for 10 by 10 |
| Level | 1% more for each level, up to double |
| Finishing quickly | Up to 200% more |
| Each hint | A quarter off, down to a quarter of the score |

A level dealt offline has no bonuses for quick turns or finishing quickly,
because the server did not see it start.

## Leaderboards

Best score is each name's best single level. Total points adds up every level
under a name. Top level is the highest level reached in a difficulty with none
skipped.

## Checking scores

The server deals each online level and notes the time. When a level is solved
the browser sends its moves, never a score. The server plays the moves again
with the same code and works the score out itself. It refuses moves that are not
allowed, boards that are not solved, times longer than the server saw pass, and
play too fast for a hand. Each browser can record a level once.

This stops simple cheating. It cannot stop a program that solves the board and
taps at a human pace, which no game in a browser can rule out. Levels solved
offline are the easiest to fake, which is why they earn less.

## The files

| File | What it does |
| --- | --- |
| `index.html` | Every screen and dialog. |
| `sw.js` | Saves the site for offline play. |
| `css/theme.css` | Colours, light and dark mode, and shared building blocks. |
| `css/liquid-glass.css` | The liquid glass on the top bar and dialogs. |
| `css/style.css` | Everything else, the board included. |
| `js/app.js` | Starts the page and opens links. Start reading here. |
| `js/puzzle.js`, `seed.js`, `levels.js` | Making puzzles. |
| `js/game-state.js` | One board and what each move does to it. |
| `js/score.js` | Scores. |
| `js/home-demo.js` | The board on the start screen that solves itself. |
| `js/solo-game.js`, `progress.js` | Solo levels from start to result. |
| `js/game-screen.js`, `board-view.js`, `result-panel.js` | The game screen. |
| `js/replay-format.js`, `replay-player.js`, `share-replay.js` | Replays. |
| `js/queue.js`, `api.js` | Sending solved levels to the server. |
| `js/party-game.js`, `party.js`, `p2p.js`, `qr-code.js` | Parties. |
| `js/leaderboard.js`, `settings.js`, `theme.js` | The dialogs. |
| `js/glass.js`, `glass-page.js`, `glass-blobs.js` | The liquid glass. |
| `js/ui.js`, `storage.js`, `icons.js` | Small helpers. |
| `api/level/` | Starts a level and checks a solved one. |
| `api/leaderboard/` | Reads the leaderboards, and adds or checks a name. |
| `api/replay/` | Saves and reads shared replays. |
| `api/turn.js` | Short-lived passwords for the relay. |

The server uses `puzzle.js`, `seed.js`, `levels.js`, `game-state.js`, `score.js`
and `replay-format.js` too, so they must not touch the page.

## Parties

The host's device runs the game in `party-game.js`. Guests send what they did
and get back the whole picture twenty times a second, so a lost message or a
reload puts itself right. In a race everyone has the same board, and a solved
board beats an unsolved one before scores are compared. In co-op everyone shares
one board. Parties are not ranked. A player who drops out keeps their seat, and a
race waits 30 seconds for them.

## Replays

A replay is the list of moves with their times. When one is shared online it is
saved on the server and the link is short, such as `/r/abcd2345`. Without a
connection the whole game goes into the link itself.
