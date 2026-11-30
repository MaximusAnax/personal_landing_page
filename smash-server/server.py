#!/usr/bin/env python3
"""Smash house leaderboard server. Python standard library only.

Runs on the Mac mini. Stores every game in SQLite, replays the log to produce
ratings and boards, reads results-screen photos through a local vision model,
and keeps backups. See README.md for setup.

Settings come from environment variables (or a .env file next to this script):
  HOUSE_CODE        required. The shared passcode the page asks for.
  PORT              default 8642
  DATA_DIR          default ~/smash-data  (database, photos, backups; outside the repo)
  ALLOWED_ORIGINS   default https://abdoulndiongue.com,http://localhost:8080
  TZ_NAME           default America/New_York (decides where weeks and months begin)
  SITE_URL          default https://abdoulndiongue.com/smash/ (used in the weekly recap)
  SCAN_URL          default http://127.0.0.1:11434/api/chat (Ollama chat endpoint)
  SCAN_MODEL        vision model name. Unset means scanning is off and people type results.
  BACKUP_GIT_DIR    optional. A clone of a private git repo; the game log is pushed there.
"""
import base64
import hmac
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

import rating

HERE = Path(__file__).resolve().parent


def load_dotenv():
    f = HERE / ".env"
    if not f.exists():
        return
    for line in f.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_dotenv()

HOUSE_CODE = os.environ.get("HOUSE_CODE", "")
PORT = int(os.environ.get("PORT", "8642"))
DATA_DIR = Path(os.environ.get("DATA_DIR", "~/smash-data")).expanduser()
ORIGINS = [o.strip() for o in os.environ.get(
    "ALLOWED_ORIGINS", "https://abdoulndiongue.com,http://localhost:8080").split(",") if o.strip()]
TZ = ZoneInfo(os.environ.get("TZ_NAME", "America/New_York"))
SITE_URL = os.environ.get("SITE_URL", "https://abdoulndiongue.com/smash/")
SCAN_URL = os.environ.get("SCAN_URL", "http://127.0.0.1:11434/api/chat")
SCAN_MODEL = os.environ.get("SCAN_MODEL", "")
BACKUP_GIT_DIR = os.environ.get("BACKUP_GIT_DIR", "")

ACTIVE_DAYS = 14          # no game in this long and you leave the "right now" board
MIN_GAMES = {"current": 3, "week": 3, "month": 5, "alltime": 5}
MAX_BODY = 8 * 1024 * 1024
TAG_RE = re.compile(r"^[^\x00-\x1f]{1,20}$")

DB_PATH = DATA_DIR / "smash.db"
PHOTO_DIR = DATA_DIR / "photos"
BACKUP_DIR = DATA_DIR / "backups"
write_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY, tag TEXT NOT NULL UNIQUE COLLATE NOCASE, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, p1 INTEGER NOT NULL, p2 INTEGER NOT NULL,
  winner INTEGER NOT NULL, stocks INTEGER NOT NULL, duration_s INTEGER, char1 TEXT, char2 TEXT,
  photo TEXT, logged_by TEXT, client_id TEXT UNIQUE, voided INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS edits (
  id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL, requested_by TEXT NOT NULL,
  new_winner INTEGER, new_stocks INTEGER, void INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', resolved_by TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ducks (
  id INTEGER PRIMARY KEY, challenger INTEGER NOT NULL, ducker INTEGER NOT NULL, at TEXT NOT NULL);
"""


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def now_utc():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=FULL")
    return conn


def init():
    for d in (DATA_DIR, PHOTO_DIR, BACKUP_DIR):
        d.mkdir(parents=True, exist_ok=True)
    conn = db()
    conn.executescript(SCHEMA)
    conn.commit()
    conn.close()


# ---------- periods ----------

def period_bounds(kind, offset, now):
    """Start and end (local, timezone-aware) of the week or month `offset` away from now."""
    local = now.astimezone(TZ)
    midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
    if kind == "week":
        start = midnight - timedelta(days=midnight.weekday()) + timedelta(weeks=offset)
        # Re-anchor to local midnight so a daylight-saving change does not shift the boundary.
        start = datetime(start.year, start.month, start.day, tzinfo=TZ)
        e = start + timedelta(days=7)
        end = datetime(e.year, e.month, e.day, tzinfo=TZ)
    else:
        m = midnight.year * 12 + (midnight.month - 1) + offset
        start = datetime(m // 12, m % 12 + 1, 1, tzinfo=TZ)
        m += 1
        end = datetime(m // 12, m % 12 + 1, 1, tzinfo=TZ)
    return start, end


def period_label(kind, start, end):
    if kind == "month":
        return start.strftime("%B %Y")
    last = end - timedelta(days=1)
    return f"{start.strftime('%b')} {start.day} to {last.strftime('%b')} {last.day}"


# ---------- state ----------

def load(conn):
    players = {r["id"]: r["tag"] for r in conn.execute("SELECT id, tag FROM players")}
    games = [dict(r) for r in conn.execute("SELECT * FROM games WHERE voided=0 ORDER BY at, id")]
    return players, games


def rows_with_tags(rows, players, extra=None):
    out = []
    for r in rows:
        row = {k: v for k, v in r.items() if k != "key"}
        row["tag"] = players[r["key"]]
        if extra:
            row.update(extra(r["key"]))
        out.append(row)
    return out


def awards(games, notes, players, gains, min_games, stats):
    """Side awards for a slice of games. Each is {tag, value} or None."""
    def best(metric):
        cands = [(metric(k), players[k]) for k in stats]
        cands = [c for c in cands if c[0] is not None and c[0] > 0]
        if not cands:
            return None
        v, tag = max(cands, key=lambda c: (c[0], c[1]))
        return {"tag": tag, "value": v}

    upset = None
    for g in games:
        n = notes[g["id"]]
        if n["exp"] < 0.4 and (upset is None or n["exp"] < upset[0]):
            l = g["p2"] if g["winner"] == g["p1"] else g["p1"]
            upset = (n["exp"], {"tag": players[g["winner"]], "over": players[l],
                                "value": n["delta"], "game": g["id"]})
    return {
        "most_improved": best(lambda k: gains.get(k) if stats[k]["games"] >= min_games else None),
        "most_wins": best(lambda k: stats[k]["wins"]),
        "most_stocks": best(lambda k: stats[k]["stocks_kept"]),
        "biggest_upset": upset[1] if upset else None,
    }


def period_board(kind, offset, now, games, notes, players):
    start, end = period_bounds(kind, offset, now)
    s, e = iso(start), iso(end)
    slice_ = [g for g in games if s <= g["at"] < e]
    fresh_ratings, fresh_stats, _ = rating.replay(slice_)
    gains = {}
    for g in slice_:
        d = notes[g["id"]]["delta"]
        l = g["p2"] if g["winner"] == g["p1"] else g["p1"]
        gains[g["winner"]] = gains.get(g["winner"], 0) + d
        gains[l] = gains.get(l, 0) - d
    ranked, short = rating.board(fresh_ratings, fresh_stats, MIN_GAMES[kind])
    extra = lambda k: {"gain": gains.get(k, 0)}
    return {
        "label": period_label(kind, start, end), "start": s, "end": e,
        "min_games": MIN_GAMES[kind], "games": len(slice_),
        "ranked": rows_with_tags(ranked, players, extra),
        "short": rows_with_tags(short, players, extra),
        "awards": awards(slice_, notes, players, gains, MIN_GAMES[kind], fresh_stats),
    }


def current_board(games, players, now):
    ratings, stats, _ = rating.replay(games)
    cutoff = iso(now - timedelta(days=ACTIVE_DAYS))
    active = {k for k, s in stats.items() if s["last"] >= cutoff}
    ranked, short = rating.board(ratings, stats, MIN_GAMES["current"], include=active)
    return ranked, short


def build_state(conn, now=None):
    now = now or now_utc()
    players, games = load(conn)
    ratings, stats, notes = rating.replay(games)

    ranked, short = current_board(games, players, now)
    all_ranked, all_short = rating.board(ratings, stats, MIN_GAMES["alltime"])
    ducks = {}
    for r in conn.execute("SELECT ducker, COUNT(*) c FROM ducks GROUP BY ducker"):
        ducks[r["ducker"]] = r["c"]

    out_games = []
    for g in games:
        n = notes[g["id"]]
        l = g["p2"] if g["winner"] == g["p1"] else g["p1"]
        out_games.append({
            "id": g["id"], "at": g["at"], "p1": players[g["p1"]], "p2": players[g["p2"]],
            "winner": players[g["winner"]], "loser": players[l], "stocks": g["stocks"],
            "duration_s": g["duration_s"], "char1": g["char1"], "char2": g["char2"],
            "delta": n["delta"], "w_before": n["w_before"], "l_before": n["l_before"],
            "reason": rating.reason(players[g["winner"]], players[l], n["exp"], g["stocks"],
                                    n["rank_w"], n["rank_l"]),
            "photo": bool(g["photo"]), "logged_by": g["logged_by"],
        })

    pending = []
    for r in conn.execute("SELECT * FROM edits WHERE status='pending' ORDER BY id"):
        pending.append({"id": r["id"], "game_id": r["game_id"], "requested_by": r["requested_by"],
                        "new_winner": players.get(r["new_winner"]), "new_stocks": r["new_stocks"],
                        "void": bool(r["void"]), "at": r["created_at"]})

    return {
        "generated_at": iso(now),
        "config": {"start": rating.START, "k": rating.K, "stock_bonus": rating.STOCK_BONUS,
                   "active_days": ACTIVE_DAYS, "min_games": MIN_GAMES, "scan": bool(SCAN_MODEL)},
        "players": sorted(
            [{"tag": players[k], "rating": ratings.get(k, rating.START),
              "games": stats.get(k, {}).get("games", 0), "wins": stats.get(k, {}).get("wins", 0),
              "losses": stats.get(k, {}).get("losses", 0),
              "stocks_kept": stats.get(k, {}).get("stocks_kept", 0),
              "last": stats.get(k, {}).get("last"), "ducks": ducks.get(k, 0)} for k in players],
            key=lambda p: (-p["rating"], p["tag"].lower())),
        "boards": {
            "current": {"label": "Right now", "min_games": MIN_GAMES["current"],
                        "ranked": rows_with_tags(ranked, players),
                        "short": rows_with_tags(short, players)},
            "week": period_board("week", 0, now, games, notes, players),
            "last_week": period_board("week", -1, now, games, notes, players),
            "month": period_board("month", 0, now, games, notes, players),
            "last_month": period_board("month", -1, now, games, notes, players),
            "alltime": {"label": "All time", "min_games": MIN_GAMES["alltime"],
                        "ranked": rows_with_tags(all_ranked, players),
                        "short": rows_with_tags(all_short, players)},
        },
        "games": out_games,
        "pending_edits": pending,
    }


# ---------- writes ----------

def clean_tag(value):
    tag = " ".join(str(value or "").split())
    if not TAG_RE.match(tag):
        raise ApiError(400, "A player tag must be 1 to 20 characters.")
    return tag


def player_id(conn, tag, create=False):
    tag = clean_tag(tag)
    row = conn.execute("SELECT id FROM players WHERE tag=?", (tag,)).fetchone()
    if row:
        return row["id"]
    if not create:
        raise ApiError(404, f"No player with the tag {tag}.")
    cur = conn.execute("INSERT INTO players (tag, created_at) VALUES (?,?)", (tag, iso(now_utc())))
    return cur.lastrowid


def decode_image(data_url):
    """Bytes of a JPEG or PNG sent as a data URL or bare base64. None if absent."""
    if not data_url:
        return None
    b64 = data_url.split(",", 1)[1] if data_url.startswith("data:") else data_url
    try:
        raw = base64.b64decode(b64, validate=True)
    except Exception:
        raise ApiError(400, "The photo could not be read.")
    if not (raw[:3] == b"\xff\xd8\xff" or raw[:8] == b"\x89PNG\r\n\x1a\n"):
        raise ApiError(400, "The photo must be a JPEG or PNG.")
    return raw


def positions(games, players, now):
    ranked, _ = current_board(games, players, now)
    return {r["key"]: r["rank"] for r in ranked}


def add_game(conn, body):
    p1_tag, p2_tag = clean_tag(body.get("p1")), clean_tag(body.get("p2"))
    if p1_tag.lower() == p2_tag.lower():
        raise ApiError(400, "A game needs two different players.")
    winner_tag = clean_tag(body.get("winner"))
    if winner_tag.lower() not in (p1_tag.lower(), p2_tag.lower()):
        raise ApiError(400, "The winner must be one of the two players.")
    stocks = body.get("stocks")
    if stocks not in (1, 2, 3):
        raise ApiError(400, "Stocks left must be 1, 2 or 3.")
    duration = body.get("duration_s")
    if duration is not None and not (isinstance(duration, int) and 0 < duration < 3600):
        raise ApiError(400, "Game length must be a number of seconds.")
    photo = decode_image(body.get("image"))
    client_id = body.get("client_id") or None
    now = now_utc()
    at = now
    if body.get("played_at"):  # a game queued on a phone while the server was down
        try:
            at = datetime.fromisoformat(str(body["played_at"]).replace("Z", "+00:00"))
        except ValueError:
            raise ApiError(400, "played_at is not a valid time.")
        if at.tzinfo is None or at > now + timedelta(minutes=5) or at < now - timedelta(days=30):
            raise ApiError(400, "played_at must be within the last 30 days.")

    if client_id:
        dup = conn.execute("SELECT id FROM games WHERE client_id=?", (client_id,)).fetchone()
        if dup:
            return {"game_id": dup["id"], "duplicate": True, "moves": []}

    players_before, games_before = load(conn)
    before = positions(games_before, players_before, now)

    p1, p2 = player_id(conn, p1_tag, True), player_id(conn, p2_tag, True)
    winner = p1 if winner_tag.lower() == p1_tag.lower() else p2
    chars = [(str(body.get(k) or "").strip()[:30] or None) for k in ("char1", "char2")]
    cur = conn.execute(
        "INSERT INTO games (at,p1,p2,winner,stocks,duration_s,char1,char2,logged_by,client_id,created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (iso(at), p1, p2, winner, stocks, duration, chars[0], chars[1],
         (str(body.get("logged_by") or "").strip()[:20] or None), client_id, iso(now)))
    gid = cur.lastrowid
    if photo:
        name = str(gid) + (".png" if photo[:3] != b"\xff\xd8\xff" else ".jpg")
        (PHOTO_DIR / name).write_bytes(photo)
        conn.execute("UPDATE games SET photo=? WHERE id=?", (name, gid))
    conn.commit()

    players_after, games_after = load(conn)
    after = positions(games_after, players_after, now)
    moves = []
    for k in set(before) | set(after):
        a, b = before.get(k), after.get(k)
        if a != b:
            moves.append({"tag": players_after[k], "from": a, "to": b})
    moves.sort(key=lambda m: (m["to"] is None, m["to"] or 0))
    return {"game_id": gid, "duplicate": False, "moves": moves}


def request_edit(conn, game_id, body):
    game = conn.execute("SELECT * FROM games WHERE id=? AND voided=0", (game_id,)).fetchone()
    if not game:
        raise ApiError(404, "That game does not exist.")
    by = clean_tag(body.get("by"))
    void = bool(body.get("void"))
    new_winner = new_stocks = None
    if not void:
        new_winner = player_id(conn, body.get("winner"))
        if new_winner not in (game["p1"], game["p2"]):
            raise ApiError(400, "The winner must be one of the two players.")
        new_stocks = body.get("stocks")
        if new_stocks not in (1, 2, 3):
            raise ApiError(400, "Stocks left must be 1, 2 or 3.")
        if new_winner == game["winner"] and new_stocks == game["stocks"]:
            raise ApiError(400, "That is what the game already says.")
    conn.execute("UPDATE edits SET status='replaced' WHERE game_id=? AND status='pending'", (game_id,))
    conn.execute(
        "INSERT INTO edits (game_id, requested_by, new_winner, new_stocks, void, created_at)"
        " VALUES (?,?,?,?,?,?)", (game_id, by, new_winner, new_stocks, int(void), iso(now_utc())))
    conn.commit()


def resolve_edit(conn, edit_id, body, approve):
    edit = conn.execute("SELECT * FROM edits WHERE id=? AND status='pending'", (edit_id,)).fetchone()
    if not edit:
        raise ApiError(404, "That change request is no longer open.")
    game = conn.execute("SELECT * FROM games WHERE id=?", (edit["game_id"],)).fetchone()
    by = clean_tag(body.get("by"))
    by_id = conn.execute("SELECT id FROM players WHERE tag=?", (by,)).fetchone()
    in_game = by_id and by_id["id"] in (game["p1"], game["p2"])
    if approve:
        # The approval has to come from a player in the game who did not ask for the change.
        if not in_game or by.lower() == edit["requested_by"].lower():
            raise ApiError(403, "Only the other player in this game can approve the change.")
        if edit["void"]:
            conn.execute("UPDATE games SET voided=1 WHERE id=?", (game["id"],))
        else:
            conn.execute("UPDATE games SET winner=?, stocks=? WHERE id=?",
                         (edit["new_winner"], edit["new_stocks"], game["id"]))
    conn.execute("UPDATE edits SET status=?, resolved_by=? WHERE id=?",
                 ("approved" if approve else "rejected", by, edit_id))
    conn.commit()


def add_duck(conn, body):
    challenger = player_id(conn, body.get("challenger"))
    ducker = player_id(conn, body.get("ducker"))
    if challenger == ducker:
        raise ApiError(400, "You cannot duck yourself.")
    conn.execute("INSERT INTO ducks (challenger, ducker, at) VALUES (?,?,?)",
                 (challenger, ducker, iso(now_utc())))
    conn.commit()


# ---------- scan ----------

SCAN_PROMPT = """This is a photo of the results screen after a 1v1 match of Super Smash Bros. Ultimate.
Read it and answer with JSON only, in this shape:
{"players": [{"tag": "", "character": "", "place": 1, "kos": 0, "falls": 0, "sds": 0, "stocks_left": null}],
 "match_time": null}
Rules: "tag" is the player's name exactly as written on screen. "place" is 1 for the winner and 2 for
the loser. Use null for anything you cannot see. "match_time" is the match length as shown, as "m:ss".
Do not guess; null is better than a wrong value."""


def to_int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def scan(image_bytes):
    if not SCAN_MODEL:
        raise ApiError(503, "Scanning is not set up on the server. Type the result in.")
    payload = json.dumps({
        "model": SCAN_MODEL, "stream": False, "format": "json",
        "messages": [{"role": "user", "content": SCAN_PROMPT,
                      "images": [base64.b64encode(image_bytes).decode()]}],
    }).encode()
    req = urllib.request.Request(SCAN_URL, data=payload, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            content = json.loads(resp.read())["message"]["content"]
        data = json.loads(content)
    except Exception as e:
        print("scan failed:", repr(e), file=sys.stderr)
        raise ApiError(502, "The photo could not be read. Type the result in.")

    ps = [p for p in (data.get("players") or []) if isinstance(p, dict)][:2]
    out = {"p1": None, "p2": None, "char1": None, "char2": None, "winner": None,
           "stocks": None, "duration_s": None, "raw": data}
    for i, p in enumerate(ps):
        tag = " ".join(str(p.get("tag") or "").split())[:20] or None
        out[f"p{i + 1}"] = tag
        out[f"char{i + 1}"] = (str(p.get("character") or "").strip()[:30] or None)
    winners = [p for p in ps if to_int(p.get("place")) == 1]
    if len(ps) == 2 and len(winners) == 1:
        w = winners[0]
        out["winner"] = " ".join(str(w.get("tag") or "").split())[:20] or None
        left = to_int(w.get("stocks_left"))
        if left is None and to_int(w.get("falls")) is not None:
            left = 3 - to_int(w.get("falls"))  # three-stock games: stocks left = 3 minus times KO'd
        out["stocks"] = left if left in (1, 2, 3) else None
    m = re.match(r"^\s*(\d{1,2}):(\d{2})", str(data.get("match_time") or ""))
    if m:
        out["duration_s"] = int(m.group(1)) * 60 + int(m.group(2)) or None
    return out


# ---------- backups and recap ----------

def export_log(conn):
    players = {r["id"]: r["tag"] for r in conn.execute("SELECT id, tag FROM players")}
    games = []
    for g in conn.execute("SELECT * FROM games ORDER BY at, id"):
        d = dict(g)
        for k in ("p1", "p2", "winner"):
            d[k] = players[d[k]]
        games.append(d)
    ducks = [{"challenger": players[r["challenger"]], "ducker": players[r["ducker"]], "at": r["at"]}
             for r in conn.execute("SELECT * FROM ducks ORDER BY id")]
    return {"exported_at": iso(now_utc()), "players": [dict(r) for r in conn.execute(
        "SELECT tag, created_at FROM players ORDER BY id")], "games": games, "ducks": ducks}


def backup():
    """Runs after every change: a plain-JSON copy of the log, a dated database copy, an optional push."""
    try:
        conn = db()
        log = json.dumps(export_log(conn), indent=1)
        tmp = DATA_DIR / "export.json.tmp"
        tmp.write_text(log)
        tmp.replace(DATA_DIR / "export.json")
        dated = BACKUP_DIR / f"smash-{now_utc().astimezone(TZ).strftime('%Y-%m-%d')}.db"
        dest = sqlite3.connect(dated)
        conn.backup(dest)
        dest.close()
        conn.close()
        for old in sorted(BACKUP_DIR.glob("smash-*.db"))[:-30]:
            old.unlink()
        if BACKUP_GIT_DIR:
            repo = Path(BACKUP_GIT_DIR).expanduser()
            (repo / "export.json").write_text(log)
            run = lambda *a: subprocess.run(["git", "-C", str(repo), *a], capture_output=True, timeout=60)
            run("add", "export.json")
            if run("diff", "--cached", "--quiet").returncode != 0:
                run("commit", "-m", "Game log " + iso(now_utc()))
                pushed = run("push")
                if pushed.returncode != 0:
                    print("backup push failed:", pushed.stderr.decode()[:300], file=sys.stderr)
    except Exception as e:
        print("backup failed:", repr(e), file=sys.stderr)


def backup_async():
    threading.Thread(target=backup, daemon=True).start()


def recap(conn, kind, offset):
    players, games = load(conn)
    _, _, notes = rating.replay(games)
    b = period_board(kind, offset, now_utc(), games, notes, players)
    lines = [f"Smash {'week' if kind == 'week' else 'month'}: {b['label']} ({b['games']} games)"]
    if not b["ranked"]:
        lines.append(f"Nobody reached {b['min_games']} games, so there is no board.")
    for r in b["ranked"][:10]:
        lines.append(f"{r['rank']}. {r['tag']}  {r['rating']}  ({r['wins']}-{r['losses']})")
    a = b["awards"]
    if a["most_improved"]:
        lines.append(f"Most improved: {a['most_improved']['tag']} (+{a['most_improved']['value']})")
    if a["biggest_upset"]:
        u = a["biggest_upset"]
        lines.append(f"Biggest upset: {u['tag']} over {u['over']} (+{u['value']})")
    if a["most_stocks"]:
        lines.append(f"Most stocks kept: {a['most_stocks']['tag']} ({a['most_stocks']['value']})")
    lines.append(SITE_URL)
    return "\n".join(lines)


# ---------- http ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "SmashBoard/1"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def cors(self):
        origin = self.headers.get("Origin")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-House-Code")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Max-Age", "86400")

    def send(self, status, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else (
            body.encode() if isinstance(body, str) else json.dumps(body).encode())
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.cors()
        self.end_headers()
        self.wfile.write(data)

    def authed(self):
        code = self.headers.get("X-House-Code", "")
        if hmac.compare_digest(code.encode(), HOUSE_CODE.encode()):
            return True
        time.sleep(0.5)  # slow down guessing
        return False

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ApiError(413, "That is too large. Photos are shrunk by the page before sending.")
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise ApiError(400, "The request was not valid JSON.")
        if not isinstance(data, dict):
            raise ApiError(400, "The request was not valid JSON.")
        return data

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        path, _, query = self.path.partition("?")
        params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        try:
            if path == "/api/health":
                return self.send(200, {"ok": True})
            if not self.authed():
                return self.send(401, {"error": "Wrong house code."})
            conn = db()
            try:
                self.dispatch(conn, method, path, params)
            finally:
                conn.close()
        except ApiError as e:
            self.send(e.status, {"error": e.message})
        except Exception as e:
            print("error:", repr(e), file=sys.stderr)
            self.send(500, {"error": "Something went wrong on the server."})

    def dispatch(self, conn, method, path, params):
        if method == "GET":
            if path == "/api/state":
                return self.send(200, build_state(conn))
            if path == "/api/export":
                return self.send(200, export_log(conn))
            if path == "/api/recap":
                kind = "month" if params.get("period") == "month" else "week"
                offset = to_int(params.get("offset"))
                return self.send(200, recap(conn, kind, -1 if offset is None else offset),
                                 "text/plain; charset=utf-8")
            m = re.match(r"^/api/photo/(\d+)$", path)
            if m:
                row = conn.execute("SELECT photo FROM games WHERE id=?", (m.group(1),)).fetchone()
                f = PHOTO_DIR / row["photo"] if row and row["photo"] else None
                if not f or not f.exists():
                    raise ApiError(404, "No photo for that game.")
                return self.send(200, f.read_bytes(),
                                 "image/png" if f.suffix == ".png" else "image/jpeg")
            raise ApiError(404, "Not found.")

        body = self.body()
        if path == "/api/auth":
            return self.send(200, {"ok": True})
        if path == "/api/scan":
            image = decode_image(body.get("image"))
            if not image:
                raise ApiError(400, "No photo was sent.")
            return self.send(200, scan(image))

        with write_lock:
            result = {}
            if path == "/api/games":
                result = add_game(conn, body)
            elif path == "/api/ducks":
                add_duck(conn, body)
            elif (m := re.match(r"^/api/games/(\d+)/edits$", path)):
                request_edit(conn, int(m.group(1)), body)
            elif (m := re.match(r"^/api/edits/(\d+)/(approve|reject)$", path)):
                resolve_edit(conn, int(m.group(1)), body, m.group(2) == "approve")
            else:
                raise ApiError(404, "Not found.")
            result["state"] = build_state(conn)
        backup_async()
        self.send(200, result)


def main():
    if len(HOUSE_CODE) < 4:
        sys.exit("Set HOUSE_CODE (at least 4 characters) in the environment or in smash-server/.env")
    init()
    backup()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Smash board on http://127.0.0.1:{PORT}  data in {DATA_DIR}  "
          f"scan {'on (' + SCAN_MODEL + ')' if SCAN_MODEL else 'off'}", file=sys.stderr)
    server.serve_forever()


if __name__ == "__main__":
    main()
