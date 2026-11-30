"""Run with:  python3 -m unittest test_rating  (from inside smash-server/)"""
import unittest

import rating


def game(i, p1, p2, winner, stocks=1):
    return {"id": i, "at": f"2026-11-{i:02d}T00:00:00Z", "p1": p1, "p2": p2, "winner": winner, "stocks": stocks}


class RatingTest(unittest.TestCase):
    def test_equal_players_move_half_of_k(self):
        self.assertEqual(rating.points(1000, 1000, 1), 16)

    def test_points_are_zero_sum(self):
        ratings, _, _ = rating.replay([game(1, "a", "b", "a", 3), game(2, "b", "c", "c", 2),
                                       game(3, "a", "c", "c", 1)])
        self.assertEqual(sum(ratings.values()), 3 * rating.START)

    def test_close_win_over_first_beats_three_stock_on_last(self):
        # The rule the whole design rests on: who you beat outweighs how you beat them.
        upset = rating.points(950, 1150, 1)       # 5th place scrapes past 1st
        stomp = rating.points(1100, 850, 3)       # 2nd place three-stocks last place
        self.assertGreater(upset, stomp)

    def test_stock_bonus_is_capped_at_twenty_percent(self):
        base, best = rating.points(1000, 1000, 1), rating.points(1000, 1000, 3)
        self.assertLessEqual(best, round(base * 1.2))
        self.assertGreater(best, base)

    def test_farming_a_weak_player_pays_less_each_time(self):
        games = [game(i, "strong", "weak", "strong") for i in range(1, 11)]
        _, _, notes = rating.replay(games)
        deltas = [notes[i]["delta"] for i in range(1, 11)]
        self.assertEqual(deltas, sorted(deltas, reverse=True))
        self.assertLess(deltas[-1], deltas[0])

    def test_board_respects_minimum_games(self):
        ratings, stats, _ = rating.replay([game(1, "a", "b", "a"), game(2, "a", "b", "a"),
                                           game(3, "a", "c", "c")])
        ranked, short = rating.board(ratings, stats, 2)
        self.assertEqual([r["key"] for r in ranked], ["a", "b"])
        self.assertEqual([(r["key"], r["needs"]) for r in short], [("c", 1)])

    def test_reason_names_an_upset(self):
        text = rating.reason("Low", "High", 0.24, 3, 5, 1)
        self.assertIn("Upset", text)
        self.assertIn("#5", text)
        self.assertIn("3-stock", text)


if __name__ == "__main__":
    unittest.main()
