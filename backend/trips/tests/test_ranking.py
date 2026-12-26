from django.test import SimpleTestCase

from trips.ranking import duration_text, explain, summarize
from trips.risk import RiskLevel

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel
HOUR = 3600


def best_of(*summaries):
    return min(summaries, key=lambda summary: summary.ranking_key)


class SummaryTests(SimpleTestCase):
    def test_average_risk_is_weighted_by_miles(self):
        summary = summarize([(90, LOW), (10, SEVERE)], 2 * HOUR)
        self.assertEqual(summary.miles, 100)
        self.assertAlmostEqual(summary.average_risk, 0.3)

    def test_passable(self):
        self.assertTrue(summarize([(10, SEVERE)], HOUR).passable)
        self.assertFalse(summarize([(10, SEVERE), (0.2, NO_TRAVEL)], HOUR).passable)


class PreferenceTests(SimpleTestCase):
    def test_fewest_severe_miles_beats_everything_below_it(self):
        fewer_severe = summarize([(10, SEVERE), (200, HIGH)], 9 * HOUR)
        fewer_high = summarize([(20, SEVERE), (190, LOW)], 4 * HOUR)
        self.assertIs(best_of(fewer_high, fewer_severe), fewer_severe)

    def test_then_fewest_high_miles(self):
        fewer_high = summarize([(10, HIGH), (200, MODERATE)], 9 * HOUR)
        calmer = summarize([(20, HIGH), (190, LOW)], 4 * HOUR)
        self.assertIs(best_of(calmer, fewer_high), fewer_high)

    def test_then_lowest_average_risk(self):
        calmer = summarize([(50, MODERATE), (150, LOW)], 5 * HOUR)
        faster = summarize([(150, MODERATE), (50, LOW)], 4 * HOUR)
        self.assertIs(best_of(faster, calmer), calmer)

    def test_then_shortest_time(self):
        slow = summarize([(200, LOW)], 5 * HOUR)
        fast = summarize([(230, LOW)], 4 * HOUR)
        self.assertIs(best_of(slow, fast), fast)

    def test_no_travel_is_worse_than_severe(self):
        blocked = summarize([(5, NO_TRAVEL), (200, LOW)], 4 * HOUR)
        severe = summarize([(150, SEVERE), (55, LOW)], 6 * HOUR)
        self.assertIs(best_of(blocked, severe), severe)

    def test_a_short_moderate_stretch_counts_on_a_long_trip(self):
        faster = summarize([(50, MODERATE), (2800, LOW)], 44 * HOUR)
        clear = summarize([(2850, LOW)], 45 * HOUR)
        self.assertIs(best_of(faster, clear), clear)

    def test_floating_point_noise_is_a_tie(self):
        slower = summarize([(0.1, HIGH), (0.2, HIGH), (300, LOW)], 6 * HOUR)
        faster = summarize([(0.3, HIGH), (300, LOW)], 5 * HOUR)
        self.assertIs(best_of(slower, faster), faster)


class ExplanationTests(SimpleTestCase):
    def test_slower_route_is_justified_against_the_fastest(self):
        best = summarize([(200, LOW)], 5 * HOUR)
        calm_but_slower = summarize([(210, LOW)], 6 * HOUR)
        fastest = summarize([(40, SEVERE), (160, LOW)], 4.5 * HOUR)
        self.assertEqual(
            explain(best, [calm_but_slower, fastest]),
            "It has fewer Severe miles than the fastest route (0 against 40), "
            "for 30 min more driving.",
        )

    def test_tiny_differences_are_described_without_numbers(self):
        best = summarize([(2844, LOW)], 44.8 * HOUR)
        fastest = summarize([(10, MODERATE), (2838, LOW)], 44.7 * HOUR)
        self.assertIs(best_of(best, fastest), best)
        self.assertEqual(
            explain(best, [fastest]),
            "It has a lower average risk than the fastest route, for 6 min more driving.",
        )

    def test_fastest_route_wins(self):
        best = summarize([(200, LOW)], 4 * HOUR)
        other = summarize([(210, LOW)], 5 * HOUR)
        self.assertIn("fastest option", explain(best, [other]))

    def test_duration_text(self):
        self.assertEqual(duration_text(20), "1 min")
        self.assertEqual(duration_text(7200), "2 hr")
