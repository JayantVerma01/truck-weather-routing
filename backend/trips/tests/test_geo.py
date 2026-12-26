from django.test import SimpleTestCase

from trips.geo import MeasuredLine, decode_polyline, encode_polyline, miles_between

# The worked example from Google's encoded polyline documentation.
SAMPLE = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
SAMPLE_POINTS = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]


class PolylineTests(SimpleTestCase):
    def test_decode(self):
        self.assertEqual(decode_polyline(SAMPLE, precision=5), SAMPLE_POINTS)

    def test_encode(self):
        self.assertEqual(encode_polyline(SAMPLE_POINTS), SAMPLE)


class DistanceTests(SimpleTestCase):
    def test_denver_to_chicago(self):
        miles = miles_between((39.7392, -104.9903), (41.8781, -87.6298))
        self.assertAlmostEqual(miles, 919, delta=3)


class MeasuredLineTests(SimpleTestCase):
    def setUp(self):
        # Due north, one degree of latitude per step, declared as 100 miles long.
        self.line = MeasuredLine([(40, -100), (41, -100), (42, -100)], length=100)

    def test_point_at_uses_road_miles(self):
        self.assertAlmostEqual(self.line.point_at(25)[0], 40.5, places=4)
        self.assertAlmostEqual(self.line.point_at(50)[0], 41, places=4)

    def test_point_at_stays_on_the_line(self):
        self.assertEqual(self.line.point_at(-5), (40, -100))
        self.assertEqual(self.line.point_at(500), (42, -100))

    def test_between_keeps_inner_points(self):
        cut = self.line.between(25, 75)
        self.assertEqual(len(cut), 3)
        self.assertEqual(cut[1], (41, -100))
        self.assertAlmostEqual(cut[0][0], 40.5, places=4)
        self.assertAlmostEqual(cut[2][0], 41.5, places=4)

    def test_every_includes_both_ends(self):
        points = self.line.every(10)
        self.assertEqual(len(points), 11)
        self.assertEqual((points[0], points[-1]), ((40, -100), (42, -100)))
