import asyncio

import pytest

from guide.config import SimulationConfig
from guide.controller import Gesture, RobotBusyError, RobotController
from guide.events import EventBus
from guide.navigation import Action, Pose
from guide.robot_client import SimulatedRobotClient


def make(cal, map_cfg, sim_cfg):
    bus = EventBus()
    client = SimulatedRobotClient(sim_cfg)
    ctrl = RobotController(client, cal, map_cfg, bus, Pose(0, 0, 0), progress_interval_s=0)
    return ctrl, client, bus


def test_navigation_reaches_exhibit(cal, map_cfg, kb, instant_sim):
    async def run():
        ctrl, client, bus = make(cal, map_cfg, instant_sim)
        events = bus.subscribe()
        info = ctrl.start_navigation(kb.get("ceramica_marginea"))
        assert info and ctrl.is_moving
        await ctrl.wait_idle()
        assert not ctrl.is_moving
        assert ctrl.pose.x == pytest.approx(100) and ctrl.pose.y == pytest.approx(100)
        types = []
        while not events.empty():
            types.append(events.get_nowait()["type"])
        assert types[0] == "plan_started" and types[-1] == "arrived"
        assert [s.action for s in client.history] == [Action.FWD, Action.RIGHT]

    asyncio.run(run())


def test_second_plan_is_rejected_while_busy(cal, map_cfg, kb):
    async def run():
        ctrl, _, _ = make(cal, map_cfg, SimulationConfig(time_scale=0.01))
        ctrl.start_navigation(kb.get("spada_stefan"))
        with pytest.raises(RobotBusyError):
            ctrl.start_navigation(kb.get("oua_incondeiate"))
        with pytest.raises(RobotBusyError):
            ctrl.start_manual(Action.ROT_L, amount=90)
        with pytest.raises(RobotBusyError):
            ctrl.reset_pose()
        await ctrl.wait_idle()
        assert ctrl.start_navigation(kb.get("oua_incondeiate")) is not None
        await ctrl.wait_idle()

    asyncio.run(run())


def test_obstacle_aborts_plan_and_keeps_partial_pose(cal, map_cfg, kb, instant_sim):
    async def run():
        ctrl, client, bus = make(cal, map_cfg, instant_sim)
        client.trigger_obstacle()
        events = bus.subscribe()
        ctrl.start_navigation(kb.get("ceramica_marginea"))
        await ctrl.wait_idle()
        assert ctrl.pose.y == pytest.approx(50)  # stopped halfway along Y
        assert ctrl.pose.x == pytest.approx(0)   # strafe never ran
        assert ctrl.last_outcome == "obstacle"
        last = None
        while not events.empty():
            last = events.get_nowait()
        assert last["type"] == "obstacle" and "ro" in last["message"]

    asyncio.run(run())


def test_stop_interrupts_running_plan(cal, map_cfg, kb):
    async def run():
        ctrl, _, _ = make(cal, map_cfg, SimulationConfig(time_scale=0.1))  # 2500 ms -> 250 ms
        ctrl.start_navigation(kb.get("ceramica_marginea"))
        await asyncio.sleep(0.1)
        await ctrl.stop()
        await ctrl.wait_idle()
        assert ctrl.last_outcome == "stopped"
        assert 10 < ctrl.pose.y < 90
        assert ctrl.pose.x == pytest.approx(0)
        assert not ctrl.is_moving

    asyncio.run(run())


def test_gesture_is_net_zero(cal, map_cfg, instant_sim):
    async def run():
        ctrl, _, _ = make(cal, map_cfg, instant_sim)
        ctrl.start_gesture(Gesture.WIGGLE)
        await ctrl.wait_idle()
        assert ctrl.pose.heading_deg == pytest.approx(0)

    asyncio.run(run())


def test_navigate_after_manual_rotation_realigns(cal, map_cfg, kb, instant_sim):
    async def run():
        ctrl, client, _ = make(cal, map_cfg, instant_sim)
        ctrl.start_manual(Action.ROT_L, amount=90)
        await ctrl.wait_idle()
        assert ctrl.pose.heading_deg == pytest.approx(90)
        ctrl.start_navigation(kb.get("spada_stefan"))
        await ctrl.wait_idle()
        assert ctrl.pose.heading_deg == pytest.approx(0)
        assert ctrl.pose.y == pytest.approx(100)

    asyncio.run(run())


def test_concurrent_claims_only_one_wins(cal, map_cfg, kb):
    async def run():
        ctrl, _, _ = make(cal, map_cfg, SimulationConfig(time_scale=0.01))

        async def attempt(ex_id):
            try:
                ctrl.start_navigation(kb.get(ex_id))
                return True
            except RobotBusyError:
                return False

        results = await asyncio.gather(*(attempt(i) for i in kb.ids * 5))
        assert results.count(True) == 1
        await ctrl.wait_idle()

    asyncio.run(run())


def test_rollover_mid_navigation_stops_and_blocks_moves(cal, map_cfg, kb):
    from guide.controller import RobotRolledOverError

    async def run():
        ctrl, client, bus = make(cal, map_cfg, SimulationConfig(time_scale=0.1))
        events = bus.subscribe()
        ctrl.start_navigation(kb.get("ceramica_marginea"))    # FWD 2500 ms -> 250 ms at scale 0.1
        await asyncio.sleep(0.1)
        client.set_rolled_over(True)                           # tilt switch fires mid-move
        await ctrl.wait_idle()
        assert ctrl.rolled_over and ctrl.last_outcome == "rollover"
        assert 10 < ctrl.pose.y < 90 and ctrl.pose.x == pytest.approx(0)   # stopped part-way, no strafe
        types = []
        while not events.empty():
            types.append(events.get_nowait()["type"])
        assert "rollover" in types
        with pytest.raises(RobotRolledOverError):
            ctrl.start_navigation(kb.get("spada_stefan"))
        with pytest.raises(RobotRolledOverError):
            ctrl.start_manual(Action.FWD, amount=10)
        # put back on its wheels -> allowed again
        client.set_rolled_over(False)
        ctrl.set_rolled_over(False)
        assert events.get_nowait()["type"] == "upright"
        assert ctrl.start_manual(Action.FWD, amount=10) is not None
        await ctrl.wait_idle()

    asyncio.run(run())


def test_set_rolled_over_publishes_only_on_change(cal, map_cfg, instant_sim):
    async def run():
        ctrl, _, bus = make(cal, map_cfg, instant_sim)
        q = bus.subscribe()
        ctrl.set_rolled_over(True); ctrl.set_rolled_over(True); ctrl.set_rolled_over(False); ctrl.set_rolled_over(False)
        got = []
        while not q.empty():
            got.append(q.get_nowait())
        assert [e["type"] for e in got] == ["rollover", "upright"]
        assert "ro" in got[0]["message"] and got[0]["state"]["rolled_over"] is True

    asyncio.run(run())
