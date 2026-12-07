"""Reading a results screen: one image in, the read fields out. Nothing is written to disk.

Which reader does the work is a setting, because it is still being decided:
  READER=none      scanning is off; people type the result
  READER=ollama    an Ollama-style chat endpoint (SCAN_URL, SCAN_MODEL)
  READER=command   an external program (READER_CMD): image bytes on stdin, JSON on stdout

Every reader returns the same raw shape, and normalize() turns it into the fields the
page shows:
  {"screen": "stats" | "splash" | "detail" | "other",
   "players": [{"tag", "character", "place", "kos", "falls", "sds", "out_at"}, ...]}
"""
import base64
import json
import os
import re
import shlex
import subprocess
import urllib.request

PROMPT = """This is a photo of a TV showing Super Smash Bros. Ultimate after a 1v1 match.
First decide which screen it is:
  "stats"  - the results screen with a panel per player listing KOs, Falls, SDs
  "splash" - the victory screen shown before the stats (winner posing, no stat panels)
  "detail" - a stats panel switched to its detail view (no "Out at" line visible)
  "other"  - anything else
Answer with JSON only, in this shape:
{"screen": "stats",
 "players": [{"tag": "", "character": "", "place": 1, "kos": 0, "falls": 0, "sds": 0, "out_at": null}]}
"tag" is the player's name exactly as written. "place" is 1 for the winner, 2 for the loser.
"out_at" is the time on the loser's panel after "Out at", as "m:ss"; null for the winner.
Use null for anything you cannot see. Do not guess; null is better than a wrong value."""


class ReadError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def _int(v):
    try:
        return abs(int(v))  # the screen prints falls as negative numbers
    except (TypeError, ValueError):
        return None


def _text(v, limit):
    return " ".join(str(v or "").split())[:limit] or None


def _seconds(v):
    m = re.match(r"^\s*(\d{1,2}):([0-5]\d)", str(v or ""))
    return (int(m.group(1)) * 60 + int(m.group(2))) or None if m else None


def normalize(raw):
    """Raw reader output -> fields for the confirm form. Raises ReadError for unreadable screens."""
    if not isinstance(raw, dict):
        raise ReadError(502, "The screen could not be read. Type the result in.")
    screen = raw.get("screen")
    if screen == "splash":
        raise ReadError(422, "That is the victory screen. Press A to reach the stats, then scan again.")
    if screen == "detail":
        raise ReadError(422, "A panel is in detail view, which hides the time. Switch it back, then scan again.")
    players = [p for p in (raw.get("players") or []) if isinstance(p, dict)]
    if screen == "other" or len(players) != 2:
        raise ReadError(422, "That does not look like a 1v1 results screen. Scan again or type the result in.")

    out = {"p1": None, "p2": None, "char1": None, "char2": None, "winner": None, "stocks": None,
           "duration_s": None, "stats": {}}
    for i, p in enumerate(players, 1):
        out[f"p{i}"] = _text(p.get("tag"), 20)
        out[f"char{i}"] = _text(p.get("character"), 30)
        out["stats"][f"p{i}"] = {"kos": _int(p.get("kos")), "falls": _int(p.get("falls")), "sds": _int(p.get("sds"))}

    places = [_int(p.get("place")) for p in players]
    outs = [_seconds(p.get("out_at")) for p in players]
    w = None
    if set(places) == {1, 2}:
        w = places.index(1)
    elif (outs[0] is None) != (outs[1] is None):
        w = 0 if outs[0] is None else 1   # only the loser has an "Out at" time
    if w is not None:
        out["winner"] = out[f"p{w + 1}"]
        s = out["stats"][f"p{w + 1}"]
        if s["falls"] is not None and s["sds"] is not None:
            # Stocks left = 3 - falls - self-destructs. Never from KOs: a loser's
            # self-destruct can give the winner an extra KO.
            left = 3 - s["falls"] - s["sds"]
            out["stocks"] = left if left in (1, 2, 3) else None
        out["duration_s"] = outs[1 - w]
    out["missing"] = [k for k in ("p1", "p2", "winner", "stocks", "duration_s") if out[k] is None]
    return out


def _ollama(image):
    model = os.environ.get("SCAN_MODEL", "")
    if not model:
        raise ReadError(503, "Scanning is not set up on the server. Type the result in.")
    payload = json.dumps({
        "model": model, "stream": False, "format": "json",
        "messages": [{"role": "user", "content": PROMPT, "images": [base64.b64encode(image).decode()]}],
    }).encode()
    req = urllib.request.Request(os.environ.get("SCAN_URL", "http://127.0.0.1:11434/api/chat"),
                                 data=payload, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(json.loads(resp.read())["message"]["content"])


def _command(image):
    cmd = os.environ.get("READER_CMD", "")
    if not cmd:
        raise ReadError(503, "Scanning is not set up on the server. Type the result in.")
    done = subprocess.run(shlex.split(cmd), input=image, capture_output=True, timeout=60)
    return json.loads(done.stdout)


def enabled():
    return os.environ.get("READER", "none") in ("ollama", "command")


def read_frame(image):
    """Image bytes in, normalized fields out."""
    kind = os.environ.get("READER", "none")
    if kind not in ("ollama", "command"):
        raise ReadError(503, "Scanning is not set up on the server. Type the result in.")
    try:
        raw = _ollama(image) if kind == "ollama" else _command(image)
    except ReadError:
        raise
    except Exception:
        raise ReadError(502, "The screen could not be read. Type the result in.")
    return normalize(raw)
