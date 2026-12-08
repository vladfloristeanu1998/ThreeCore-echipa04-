import asyncio
import json

import httpx
import pytest

from guide.config import Esp32Config
from guide.navigation import Action, Segment
from guide.robot_client import Esp32RobotClient, MoveStatus, RobotCommError

SEG = Segment(Action.FWD, 1500, 160)


def client_with(handler, urls=("http://threecore.local",)):
    return Esp32RobotClient(Esp32Config(base_urls=urls), transport=httpx.MockTransport(handler))


def test_move_sends_contract2_payload_and_parses_ok():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"status": "OK", "executed": "FWD", "obstacle_detected": False})

    async def run():
        c = client_with(handler)
        res = await c.move(SEG)
        await c.aclose()
        return res

    res = asyncio.run(run())
    assert seen["url"] == "http://threecore.local/move"
    assert seen["body"] == {"action": "FWD", "speed": 160, "duration_ms": 1500}
    assert res.status is MoveStatus.OK and res.elapsed_ms == 1500 and res.elapsed_source == "assumed_full"


def test_obstacle_uses_reported_elapsed():
    def handler(request):
        return httpx.Response(200, json={"status": "OBSTACLE", "executed": "FWD",
                                         "obstacle_detected": True, "elapsed_ms": 600})

    async def run():
        c = client_with(handler)
        return await c.move(SEG)

    res = asyncio.run(run())
    assert res.status is MoveStatus.OBSTACLE and res.elapsed_ms == 600 and res.elapsed_source == "device"


def test_obstacle_without_elapsed_is_estimated():
    def handler(request):
        return httpx.Response(200, json={"status": "OBSTACLE", "executed": "FWD", "obstacle_detected": True})

    res = asyncio.run(client_with(handler).move(SEG))
    assert res.status is MoveStatus.OBSTACLE and res.elapsed_source == "measured"
    assert 0 <= res.elapsed_ms <= 1500


def test_err_status_is_error_result():
    def handler(request):
        return httpx.Response(400, json={"status": "ERR", "executed": "FWD", "obstacle_detected": False})

    res = asyncio.run(client_with(handler).move(SEG))
    assert res.status is MoveStatus.ERROR


def test_falls_back_to_second_url_on_connect_error():
    def handler(request):
        if request.url.host == "threecore.local":
            raise httpx.ConnectError("mDNS failed", request=request)
        return httpx.Response(200, json={"status": "OK", "executed": "FWD", "obstacle_detected": False})

    async def run():
        c = client_with(handler, urls=("http://threecore.local", "http://192.168.43.50"))
        res = await c.move(SEG)
        return c, res

    c, res = asyncio.run(run())
    assert res.status is MoveStatus.OK
    assert c.active_url == "http://192.168.43.50"


def test_read_timeout_is_not_retried():
    calls = []

    def handler(request):
        calls.append(request.url.host)
        raise httpx.ReadTimeout("slow", request=request)

    async def run():
        c = client_with(handler, urls=("http://a.local", "http://b.local"))
        await c.move(SEG)

    with pytest.raises(RobotCommError) as exc:
        asyncio.run(run())
    assert exc.value.maybe_executed is True
    assert calls == ["a.local"]  # never sent twice


def test_stop_never_raises():
    def handler(request):
        raise httpx.ConnectError("down", request=request)

    assert asyncio.run(client_with(handler).stop()) is False


def test_rollover_reply_is_parsed():
    def handler(request):
        return httpx.Response(200, json={"status": "ROLLOVER", "executed": "FWD", "obstacle_detected": False,
                                         "elapsed_ms": 640, "detail": "rolled_over"})

    res = asyncio.run(client_with(handler).move(SEG))
    assert res.status is MoveStatus.ROLLOVER and res.elapsed_ms == 640 and res.elapsed_source == "device"
