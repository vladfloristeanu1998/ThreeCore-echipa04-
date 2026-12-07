import pytest

from guide.navigation import Action, Pose, apply_motion, normalize_angle, plan_route, segments_for


def test_normalize_angle():
    assert normalize_angle(0) == 0
    assert normalize_angle(180) == 180
    assert normalize_angle(-180) == 180
    assert normalize_angle(270) == -90
    assert normalize_angle(-450) == -90


def test_route_from_start_to_corner_is_y_then_x(cal):
    segs = plan_route(Pose(0, 0, 0), 100, 100, cal)
    assert [s.action for s in segs] == [Action.FWD, Action.RIGHT]
    assert segs[0].duration_ms == 2500          # 100 cm * 25 ms
    assert segs[1].duration_ms == 3000          # 100 cm * 30 ms
    assert all(s.speed == 160 for s in segs)


def test_route_backwards_and_left(cal):
    segs = plan_route(Pose(100, 100, 0), 0, 0, cal)
    assert [s.action for s in segs] == [Action.BACK, Action.LEFT]


def test_route_realigns_heading_first(cal):
    segs = plan_route(Pose(0, 0, 90), 0, 100, cal)
    assert segs[0].action is Action.ROT_R and segs[0].duration_ms == 540
    segs = plan_route(Pose(0, 0, -45), 0, 100, cal)
    assert segs[0].action is Action.ROT_L


def test_no_route_when_already_there(cal):
    assert plan_route(Pose(99, 101, 1), 100, 100, cal) == []


def test_long_moves_are_split_evenly(cal):
    segs = segments_for(Action.FWD, 500, cal)       # 12 500 ms > 10 000
    assert len(segs) == 2
    assert sum(s.duration_ms for s in segs) == 12_500
    assert all(100 <= s.duration_ms <= 10_000 for s in segs)


def test_tiny_moves_skipped_or_rounded_up(cal):
    assert segments_for(Action.FWD, 1, cal) == []                     # 25 ms < 50
    assert segments_for(Action.FWD, 3, cal)[0].duration_ms == 100     # 75 ms -> min 100


@pytest.mark.parametrize(
    "heading,action,expected",
    [
        (0, Action.FWD, (0, 10)),
        (0, Action.RIGHT, (10, 0)),
        (90, Action.FWD, (-10, 0)),     # turned left, forward is -X
        (90, Action.RIGHT, (0, 10)),
        (-90, Action.BACK, (-10, 0)),
    ],
)
def test_apply_motion_directions(cal, heading, action, expected):
    ms = 10 * (cal.ms_per_cm_strafe if action in (Action.LEFT, Action.RIGHT) else cal.ms_per_cm_linear)
    p = apply_motion(Pose(0, 0, heading), action, ms, cal)
    assert p.x == pytest.approx(expected[0], abs=1e-6)
    assert p.y == pytest.approx(expected[1], abs=1e-6)


def test_apply_rotation(cal):
    assert apply_motion(Pose(0, 0, 0), Action.ROT_L, 90 * 6, cal).heading_deg == pytest.approx(90)
    assert apply_motion(Pose(0, 0, 0), Action.ROT_R, 90 * 6, cal).heading_deg == pytest.approx(-90)


def test_partial_motion_after_obstacle(cal):
    p = apply_motion(Pose(0, 0, 0), Action.FWD, 1250, cal)   # half of 100 cm
    assert p.y == pytest.approx(50)
