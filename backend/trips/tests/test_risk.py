from django.test import SimpleTestCase

from trips.risk import (
    RAIN_IN_PER_HOUR,
    SNOW_IN_PER_HOUR,
    Conditions,
    RiskLevel,
    assess,
    heat_values,
    wind_level,
)

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


def conditions(wind=0.0, rain=0.0, snow=0.0):
    return Conditions(wind_mph=wind, gust_mph=wind, rain_in=rain, snow_in=snow)


class ThresholdTests(SimpleTestCase):
    def check(self, classify, cases):
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(classify(value), expected)

    def test_wind(self):
        self.check(
            lambda mph: wind_level(mph, load_lb=10_000),
            [
                (0, LOW), (24.9, LOW),
                (25, MODERATE), (34.9, MODERATE),
                (35, HIGH), (44.9, HIGH),
                (45, SEVERE), (54.9, SEVERE),
                (55, NO_TRAVEL), (80, NO_TRAVEL),
            ],
        )

    def test_rain(self):
        self.check(
            RAIN_IN_PER_HOUR.level,
            [
                (0, LOW), (0.099, LOW),
                (0.10, MODERATE), (0.249, MODERATE),
                (0.25, HIGH), (0.499, HIGH),
                (0.50, SEVERE), (1.00, SEVERE),
                (1.001, NO_TRAVEL),
            ],
        )

    def test_snow(self):
        self.check(
            SNOW_IN_PER_HOUR.level,
            [
                (0, LOW), (0.49, LOW),
                (0.5, MODERATE), (0.99, MODERATE),
                (1.0, HIGH), (1.99, HIGH),
                (2.0, SEVERE), (3.0, SEVERE),
                (3.01, NO_TRAVEL),
            ],
        )


class LoadRuleTests(SimpleTestCase):
    def test_load_rules(self):
        cases = [
            # wind, load, expected
            (34.9, 80_000, MODERATE),
            (35, 40_000, HIGH),
            (35, 40_001, SEVERE),
            (44.9, 40_001, SEVERE),
            (45, 30_000, SEVERE),
            (45, 30_001, NO_TRAVEL),
            (54.9, 30_001, NO_TRAVEL),
            (55, 1, NO_TRAVEL),
        ]
        for wind, load, expected in cases:
            with self.subTest(wind=wind, load=load):
                self.assertEqual(wind_level(wind, load), expected)

    def test_load_does_not_change_rain_or_snow(self):
        result = assess(conditions(rain=0.3, snow=1.2), load_lb=79_000)
        self.assertEqual((result.rain, result.snow), (HIGH, HIGH))
        self.assertFalse(result.raised_by_load)


class AssessTests(SimpleTestCase):
    def test_worst_condition_wins(self):
        result = assess(conditions(wind=26, rain=0.6, snow=0.1), load_lb=20_000)
        self.assertEqual(result.level, SEVERE)
        self.assertEqual((result.wind, result.rain, result.snow), (MODERATE, SEVERE, LOW))

    def test_reports_when_load_raised_the_level(self):
        self.assertTrue(assess(conditions(wind=38), load_lb=42_000).raised_by_load)
        self.assertFalse(assess(conditions(wind=38), load_lb=20_000).raised_by_load)
        self.assertFalse(assess(conditions(wind=60), load_lb=42_000).raised_by_load)

    def test_heat_values_agree_with_levels(self):
        for wind in (0, 24, 25, 36, 47, 55, 70):
            for load in (10_000, 35_000, 45_000):
                with self.subTest(wind=wind, load=load):
                    heat, _, _ = heat_values(conditions(wind=wind), load)
                    self.assertEqual(min(int(heat), 4), wind_level(wind, load))
