"""Rating maths for the Smash house leaderboard. No I/O here, so it can be tested alone.

The model: every player has a rating (everyone starts at START). A game moves points
from the loser to the winner. How many depends on how surprising the result was
(the Elo expectation) and, a little, on how many stocks the winner had left.

A game is a dict with: id, at (ISO string, sortable), p1, p2, winner, stocks (1-3).
p1 / p2 / winner are player keys (any hashable).
"""

START = 1000
K = 32
# The margin is deliberately small: who you beat has to matter more than how.
STOCK_BONUS = {1: 1.0, 2: 1.1, 3: 1.2}


def expected(r_a, r_b):
    """Chance that a player rated r_a beats one rated r_b."""
    return 1.0 / (1.0 + 10 ** ((r_b - r_a) / 400.0))


def points(r_winner, r_loser, stocks):
    """Points the winner takes from the loser. Always at least 1."""
    raw = K * (1.0 - expected(r_winner, r_loser)) * STOCK_BONUS.get(stocks, 1.0)
    return max(1, round(raw))


def _rank_of(ratings, played, key):
    """1-based rank of `key` among players who have played; None if they have not."""
    if key not in played:
        return None
    order = sorted(played, key=lambda k: (-ratings[k], str(k)))
    return order.index(key) + 1


def reason(winner_name, loser_name, exp, stocks, rank_w, rank_l):
    """One line a person can say out loud about why the points moved."""
    w = winner_name + (f" (#{rank_w})" if rank_w else " (new)")
    l = loser_name + (f" (#{rank_l})" if rank_l else " (new)")
    if exp < 0.4:
        text = f"Upset: {w} beat {l}, so the win pays more."
    elif exp > 0.6:
        text = f"{w} was the favourite against {l}, so the win pays less."
    else:
        text = f"Even matchup: {w} beat {l}."
    if stocks == 3:
        text += " 3-stock adds 20%."
    elif stocks == 2:
        text += " Two stocks left adds 10%."
    return text


def replay(games):
    """Play the log forward from a clean slate.

    Returns (ratings, stats, notes):
      ratings[key]  -> current rating
      stats[key]    -> {games, wins, losses, stocks_kept, last}
      notes[game_id]-> {delta, w_before, l_before, exp, rank_w, rank_l}
    """
    ratings, stats, notes = {}, {}, {}
    played = set()
    for g in sorted(games, key=lambda g: (g["at"], g["id"])):
        w = g["winner"]
        l = g["p2"] if w == g["p1"] else g["p1"]
        for k in (w, l):
            ratings.setdefault(k, START)
            stats.setdefault(k, {"games": 0, "wins": 0, "losses": 0, "stocks_kept": 0, "last": None})
        rw, rl = ratings[w], ratings[l]
        d = points(rw, rl, g["stocks"])
        notes[g["id"]] = {
            "delta": d,
            "w_before": rw,
            "l_before": rl,
            "exp": expected(rw, rl),
            "rank_w": _rank_of(ratings, played, w),
            "rank_l": _rank_of(ratings, played, l),
        }
        ratings[w] = rw + d
        ratings[l] = rl - d
        played.update((w, l))
        for k in (w, l):
            stats[k]["games"] += 1
            stats[k]["last"] = g["at"]
        stats[w]["wins"] += 1
        stats[w]["stocks_kept"] += g["stocks"]
        stats[l]["losses"] += 1
    return ratings, stats, notes


def board(ratings, stats, min_games, include=None):
    """Ranked rows for players with enough games, plus the ones still short."""
    ranked, short = [], []
    for k, s in stats.items():
        if include is not None and k not in include:
            continue
        row = {"key": k, "rating": ratings[k], "games": s["games"], "wins": s["wins"],
               "losses": s["losses"], "stocks_kept": s["stocks_kept"]}
        if s["games"] >= min_games:
            ranked.append(row)
        else:
            row["needs"] = min_games - s["games"]
            short.append(row)
    ranked.sort(key=lambda r: (-r["rating"], -r["wins"], str(r["key"])))
    short.sort(key=lambda r: (r["needs"], -r["rating"], str(r["key"])))
    for i, r in enumerate(ranked):
        r["rank"] = i + 1
    return ranked, short
