# Queens Game

Place one crown in every row, column and colour, with none touching. Three
difficulties, each an endless run of levels. Every board has one answer that
can be found without guessing.

Live at <https://queens.uwuapps.org>. Once opened it plays offline, and levels
solved offline go on the leaderboard once the player is back online.

## What is where

| Folder | What it holds |
| --- | --- |
| `main-site/` | The site that Vercel deploys, with its server functions in `api/`. Its own README explains the code. |
| `migrations/` | SQL to run in the Supabase SQL editor, in number order. |
| `scripts/` | Tests and checks. They need Node.js 20 or newer and nothing else. |
| `docs/` | The design and networking specs the site follows. |

There is no build step and nothing to install.

## Setting it up

1. Run `migrations/001_uwuqueens_schema.sql` in the Supabase SQL editor. Once a
   file has been run, never edit it. A change is a new file with the next
   number.
2. In Vercel, set the project's root directory to `main-site`.
3. Add the environment variables listed in `main-site/.env.example`.
4. Limit the relay, because relayed data costs money. In the Vercel project
   open Firewall, Configure, New rule: if the request path equals `/api/turn`,
   rate limit by IP address to 30 requests in 60 seconds, then deny.
5. Add the domain `queens.uwuapps.org` and deploy.

Without the Supabase variables everything still plays. Solved levels wait in
the browser and shared replays use long links. Without the Cloudflare variables
parties still work wherever the devices can reach each other directly.

To switch the relay off in a hurry, delete its key in the Cloudflare dashboard,
or set `TURN_DISABLED` in Vercel and deploy again.

## Testing

```sh
node scripts/test-game.mjs       # levels, seeds, moves, scores and replays
node scripts/test-party.mjs      # race and co-op rules
node scripts/test-pairing.mjs    # connecting devices, with pretend ones
node scripts/test-api.mjs        # server functions, with a pretend database
node scripts/check-precache.mjs  # every file is saved for offline play
```

To try the site without its server functions, serve `main-site` with any static
file server, such as `npx serve main-site`. Use `vercel dev` for the whole site.

## Deploying a change

If any file in `main-site` changes, change `VERSION` in `main-site/sw.js` too.
Browsers keep the old files until that line changes.

Changing how puzzles are made, how moves work or how scores are counted breaks
seeds and replays that people have already shared. `scripts/test-game.mjs` has
a known board that fails if that happens.

## Privacy

Parties connect browsers to each other. The PeerJS service introduces them and
sees their IP addresses. If a direct connection is not possible, Cloudflare
passes the encrypted traffic along and sees the addresses too. Players who are
connected directly can see each other's IP address.

The database keeps the leaderboard name a player chose, their checked levels,
shared replays and a random key for each browser. IP addresses are only used
for rate limits, and only as a salted hash that is deleted after a day or so.
