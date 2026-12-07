# Smash house leaderboard server

The server behind [abdoulndiongue.com/smash](https://abdoulndiongue.com/smash/). It stores every game, works out ratings, leagues and boards, and reads results screens. It uses only the Python standard library (Python 3.9 or newer).

The page is part of the Eleventy site: `src/smash.njk`, `assets/css/smash.css`, `assets/js/smash.js`.

## Shape: a small public tool

The server is built to the "public tools" rule for the Mac mini.

- **Reading is static.** After every change the server writes the boards to `data/export/public/<EXPORT_KEY>/state.json`. The page reads that file from a static host. Phones never ask the mini for a board.
- **Reads are public but unguessable.** There is no passcode on reading. The address contains `EXPORT_KEY`, a long random value that is never committed. Players get it inside their invite link, `https://abdoulndiongue.com/smash/#k=<key>`, and their phone remembers it. Anyone who is given the link can read the boards; changing the key cuts everyone off until they get the new link.
- **Three narrow endpoints**, each rate limited and each checking the house passcode:

| Endpoint | In | Out |
| --- | --- | --- |
| `POST /read` | one camera frame | the fields read from it; nothing is stored |
| `POST /games` | one game record | an acknowledgement with that game's result |
| `POST /resolve` | one game id and an action | an acknowledgement |

- **One folder, no credentials.** Everything lives under `smash-server/`. The passcode is kept only as a SHA-256 hash. Nothing is pushed anywhere by this process.
- **No image is ever written to disk.**
- **It binds to one address** (`127.0.0.1` by default) and refuses to bind to all interfaces.

Publishing `data/export/public/` to the static host is a separate job in a different account. It is **not written yet**: `publish_export.sh` is a marked placeholder. Until it exists, the boards on the site do not update.

## Scoring

- Everyone starts at 1500. A game moves points from the loser to the winner: more for beating someone rated above you, less for beating someone below (Elo, K = 32).
- The winner's stocks left add 10% for two and 20% for three.
- Ratings are never stored. They are replayed from the game log.

## Leagues

On the ongoing rating, worst to best, 100 points each:

| League | Rating |
| --- | --- |
| Butt | under 1400 |
| Gangstahhhhhh | 1400 to 1499 |
| Monstahhhhhh | 1500 to 1599 |
| Moissanite Dahmins | 1600 to 1699 |
| GOAT | 1700 and up |

- Each league has three ranks of about 33 points; 3 is best. GOAT has no ranks. Butt's ranks cover 1300 to 1399.
- You promote on crossing a line and drop a league only 25 points below it. Ranks have no buffer.

## Placement

Nobody has a visible rating or league until placed.

- **Launch:** set `LAUNCH_ROSTER` to the starting tags. Everyone on it plays everyone else twice. No points move during that phase. When the last pair finishes, ratings are fitted from all of those games at once (order does not matter, and only who won counts) and everyone is revealed together.
- **Otherwise, and for anyone who joins later:** 10 games against at least 5 opponents. Points move normally but stay hidden until then.
- If the launch round is not finished within two weeks, clear `LAUNCH_ROSTER` and everyone falls back to the 10-game rule. That deadline is not enforced by the code; clearing the setting is a manual step.

## Boards

| Board | What it counts |
| --- | --- |
| Now | Ongoing rating, placed players with a game in the last 14 days |
| Week | Only that week's games, everyone starting level, 3 games to appear |
| Month | Only that month's games, everyone starting level, 5 games to appear |
| All time | Ongoing rating, every placed player |

Week and Month count only games played after the launch placement.

## Logging, disputes and duplicates

- A game counts as soon as it is submitted.
- The player who lost has 24 hours to dispute it. A disputed game is frozen and off the boards until both players agree to keep it, correct it or remove it.
- At any time, either player can propose a correction or removal; it applies when the other agrees.
- Same tags, same "Out at" time and same stats within 10 minutes is the same game, and the second copy is dropped.
- A different "Out at" time or different stats is a new game, with no question asked.
- The page asks only when it cannot tell: an entry with no stats, between the same two players with the same winner, within 3 minutes of another.

## Reading the results screen

`reader.py` is the one interface: image in, fields out. `READER` picks what sits behind it: `none`, or `command` (any program that takes image bytes on stdin and prints JSON). The reader in use is a macOS text-recognition program, `smash_reader`, which lives outside this repo. Local vision models were tried on 54 real photos and failed, so there is no model reader.

A single frame is not trusted. The page sends frames one after another (1920 pixels on the long side) and accepts a result only when three complete reads in a row agree on winner, loser, stocks and "Out at" time. The server passes the tags it knows to the reader as `SMASH_TAGS`.

Rules built in from real screens:

- Stocks left = 3 minus the winner's falls minus the winner's self-destructs, never from KOs.
- Match length is the loser's "Out at" time.
- The victory screen is refused with a message telling the player what to do.
- The reader never guesses: anything it did not see comes back empty for the person to fill in.

## Settings

Copy `.env.example` to `.env`. Each setting is explained there.

## Data

Everything is under `DATA_DIR` (default `smash-server/data/`, ignored by git):

| Path | What it is |
| --- | --- |
| `smash.db` | The database: players, games, proposals. |
| `export/public/<EXPORT_KEY>/` | `state.json` and the weekly and monthly recap text. Publish `export/public/` as it is. |
| `export/private/log.json` | The whole log as plain JSON. For backup only; never publish it. |
| `backups/` | One database copy per day, the last 30 kept. |

## Tests

```bash
cd smash-server && python3 -m unittest
```
