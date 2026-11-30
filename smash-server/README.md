# Smash house leaderboard server

The server behind [abdoulndiongue.com/smash](https://abdoulndiongue.com/smash/). It runs on the Mac mini, stores every game, works out the ratings and boards, reads results-screen photos, and keeps backups. It uses only the Python standard library (Python 3.9 or newer), so there is nothing to install.

The page itself is part of the Eleventy site: `src/smash.njk`, `assets/css/smash.css`, `assets/js/smash.js`.

## How scoring works

- Everyone starts at 1000. A game moves points from the loser to the winner.
- The amount depends on how surprising the result was: beating someone rated above you pays more, beating someone rated below you pays less.
- The winner's stocks left add a little: 10% for two, 20% for three. That is the cap.
- Every board is a slice of the same game log:

| Board | What it counts | Games needed to appear |
| --- | --- | --- |
| Now | Ongoing rating, players with a game in the last 14 days | 3 |
| Week | Only that week's games, everyone starting level | 3 |
| Month | Only that month's games, everyone starting level | 5 |
| All time | Ongoing rating from every game | 5 |

The numbers live at the top of `rating.py` and `server.py`. Ratings are never stored; they are recomputed from the log, so changing a number re-scores history.

## Set up on the Mac mini

1. Clone this repo and create `smash-server/.env` from `.env.example`. Pick the house code there.
2. Start it once by hand to check it runs:

```bash
python3 smash-server/server.py
```

3. Make it start at login and restart if it stops. Edit the two paths in `com.smash.board.plist`, then:

```bash
cp smash-server/com.smash.board.plist ~/Library/LaunchAgents/ && launchctl load ~/Library/LaunchAgents/com.smash.board.plist
```

4. Give it a public HTTPS address. The server only listens on the mini itself (127.0.0.1), so something has to forward to it. Tailscale Funnel needs no DNS changes (`tailscale funnel 8642`; check Tailscale's docs for the current syntax). Cloudflare Tunnel also works if the domain's DNS is on Cloudflare.
5. Put that address in `src/_data/smash.js` as `apiBase` and push. The page at `/smash/` then talks to the mini.
6. In System Settings, stop the mini from sleeping, or the board goes down with it.

## Photo scanning

Scanning is off until `SCAN_MODEL` is set. With it off, the page asks people to type the result and still attaches the photo.

The server sends the photo to an Ollama-style chat endpoint (`SCAN_URL`, default `http://127.0.0.1:11434/api/chat`) and asks for the two tags, the winner, stocks left and match length. The prompt is `SCAN_PROMPT` in `server.py`. It has not been tested against real photos yet; expect to adjust it once you see what the results screen shows.

## Where the data is, and the backups

Everything is in `DATA_DIR` (default `~/smash-data`), outside the repo:

| File | What it is |
| --- | --- |
| `smash.db` | The database. Every game, player, change request and duck. |
| `photos/` | The results-screen photo for each game. |
| `export.json` | The whole log as plain JSON, rewritten after every change. |
| `backups/` | One database copy per day, the last 30 kept. |

For a copy that survives the mini dying, create a private GitHub repo, clone it on the mini, and set `BACKUP_GIT_DIR` to that folder. The server commits and pushes `export.json` there after every change. Photos are not included in that push.

## When the mini is down

- Phones that have opened the board before show the last board they saw, with a notice saying how old it is.
- Games logged meanwhile are saved on the phone and sent the next time the page opens with the server back. Scanning needs the server, so those are typed in.
- A phone that has never loaded the board has nothing to show until the server returns.

## Weekly recap

This prints last week's board as plain text, ready to send:

```bash
curl -s -H "X-House-Code: YOUR_CODE" "http://127.0.0.1:8642/api/recap?period=week&offset=-1"
```

Use `period=month` for the month and `offset=0` for the current period.

## Tests

```bash
cd smash-server && python3 -m unittest test_rating
```
