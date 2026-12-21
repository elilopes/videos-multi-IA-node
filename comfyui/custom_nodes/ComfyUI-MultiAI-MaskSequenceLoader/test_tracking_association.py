import unittest

from tracking_association import (
    appearance_similarity,
    candidate_pairs,
    predict_box,
    update_track_state,
)


class TrackingAssociationTests(unittest.TestCase):
    def test_motion_prediction_recovers_track_after_short_miss(self):
        tracks = {
            7: {
                "box": [0, 0, 10, 10],
                "velocity": [10, 0],
                "appearance": [1.0, 0.0],
                "last_seen": 0,
            }
        }
        detections = [{"box": [20, 0, 30, 10], "appearance": [1.0, 0.0]}]
        pairs = candidate_pairs(detections, tracks, frame_index=2, iou_threshold=0.3)
        self.assertEqual(pairs[0][1:], (0, 7))
        self.assertEqual(predict_box([0, 0, 10, 10], [10, 0], 2), [20.0, 0.0, 30.0, 10.0])

    def test_appearance_similarity_prefers_matching_histogram(self):
        self.assertAlmostEqual(appearance_similarity([0.8, 0.2], [0.8, 0.2]), 1.0)
        self.assertLess(appearance_similarity([1.0, 0.0], [0.0, 1.0]), 0.01)

    def test_candidate_pairs_are_deterministic_and_appearance_aware(self):
        tracks = {
            1: {"box": [0, 0, 10, 10], "velocity": [0, 0], "appearance": [1.0, 0.0], "last_seen": 0},
            2: {"box": [0, 0, 10, 10], "velocity": [0, 0], "appearance": [0.0, 1.0], "last_seen": 0},
        }
        detections = [{"box": [0, 0, 10, 10], "appearance": [0.0, 1.0]}]
        pairs = candidate_pairs(detections, tracks, frame_index=1, iou_threshold=0.2)
        self.assertEqual(pairs[0][2], 2)

    def test_tracks_expire_after_max_gap(self):
        tracks = {3: {"box": [0, 0, 10, 10], "velocity": [0, 0], "appearance": [1.0], "last_seen": 0}}
        detections = [{"box": [0, 0, 10, 10], "appearance": [1.0]}]
        self.assertEqual(candidate_pairs(detections, tracks, frame_index=5, max_gap=2), [])

    def test_track_state_smooths_velocity_and_updates_timestamp(self):
        previous = {"box": [0, 0, 10, 10], "velocity": [0, 0], "appearance": [1.0, 0.0], "last_seen": 0}
        updated = update_track_state(previous, [10, 0, 20, 10], [0.0, 1.0], 2)
        self.assertEqual(updated["last_seen"], 2)
        self.assertAlmostEqual(updated["velocity"][0], 1.75)
        self.assertAlmostEqual(sum(updated["appearance"]), 1.0)


if __name__ == "__main__":
    unittest.main()
