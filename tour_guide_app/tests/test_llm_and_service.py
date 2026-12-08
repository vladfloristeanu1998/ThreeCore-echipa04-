import asyncio
import json

import httpx
import pytest

from guide.config import LlmConfig, SimulationConfig
from guide.controller import RobotController
from guide.events import EventBus
from guide.knowledge import Language, Profile
from guide.llm import (
    DecisionContext,
    GeminiBrain,
    GuideBrain,
    GuideDecision,
    LlmError,
    OfflineBrain,
    ResilientBrain,
    RobotAction,
    build_system_prompt,
    parse_decision_text,
    sanitize_decision,
)
from guide.navigation import Action, Pose
from guide.robot_client import SimulatedRobotClient
from guide.service import TourGuideService
from guide.sessions import SessionStore

IDLE = {"pose": {"x_cm": 0, "y_cm": 0, "heading_deg": 0}, "is_moving": False}


def ctx(message, lang=Language.RO, profile=Profile.STANDARD, state=IDLE):
    return DecisionContext(message, profile, lang, state)


# ------------------------------------------------------------------ parsing
def test_parse_decision_handles_fences_and_none_strings():
    d = parse_decision_text('```json\n{"reply_text":"Hi","target_exhibit_id":"NONE","robot_action":"none",'
                            '"gesture":"NOD","manual_action":"NONE","manual_amount":0}\n```')
    assert d.target_exhibit_id is None and d.robot_action is RobotAction.NONE and d.manual_action is None


def test_parse_decision_rejects_garbage():
    with pytest.raises(LlmError):
        parse_decision_text("I am not JSON")


def test_sanitize_unknown_exhibit_cancels_navigation(kb):
    d = sanitize_decision(GuideDecision(reply_text="Go!", target_exhibit_id="voronet",
                                        robot_action=RobotAction.NAVIGATE), kb, Language.EN)
    assert d.robot_action is RobotAction.NONE and d.target_exhibit_id is None


def test_sanitize_clamps_manual_amount(kb):
    d = sanitize_decision(GuideDecision(reply_text="ok", robot_action=RobotAction.MOVE_MANUAL,
                                        manual_action=Action.FWD, manual_amount=900), kb, Language.EN)
    assert d.manual_amount == 100
    d = sanitize_decision(GuideDecision(reply_text="ok", robot_action=RobotAction.MOVE_MANUAL,
                                        manual_action=Action.ROT_L), kb, Language.EN)
    assert d.manual_amount == 90


def test_prompt_contains_grounding_and_state(kb):
    p = build_system_prompt(kb, ctx("x", Language.EN, Profile.VISUALLY_IMPAIRED), 120)
    assert "VERIFIED DATA" in p and "chișiță" in p and "Reply in English" in p
    assert "VISUALLY IMPAIRED" in p and "idle" in p


# ------------------------------------------------------------------ offline
@pytest.mark.parametrize(
    "text,action,target",
    [
        ("Du-mă la ceramica de Marginea", RobotAction.NAVIGATE, "ceramica_marginea"),
        ("Take me to the sword", RobotAction.NAVIGATE, "spada_stefan"),
        ("Ce sunt ouăle încondeiate?", RobotAction.NONE, "oua_incondeiate"),
        ("Oprește-te!", RobotAction.STOP, None),
        ("rotate left 45", RobotAction.MOVE_MANUAL, None),
        ("Bună ziua", RobotAction.NONE, None),
        ("Care este prețul unei cafele noua?", RobotAction.NONE, None),  # "noua" must not match "oua"
    ],
)
def test_offline_brain(kb, text, action, target):
    d = asyncio.run(OfflineBrain(kb).decide(ctx(text)))
    assert d.robot_action is action
    assert d.target_exhibit_id == target


# ------------------------------------------------------------------ gemini
def gemini_reply(obj):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj)}]}, "finishReason": "STOP"}]}


def test_gemini_falls_back_to_older_request_format(kb):
    modes = []

    def handler(request):
        body = json.loads(request.content)
        gen = body["generationConfig"]
        assert request.headers["x-goog-api-key"] == "k"
        assert body["contents"][-1]["parts"][0]["text"] == "salut"
        if "responseFormat" in gen:
            modes.append("response_format")
            return httpx.Response(400, json={"error": {"message": "Unknown name \"responseFormat\""}})
        modes.append("json_schema")
        assert gen["responseJsonSchema"]["properties"]["target_exhibit_id"]["enum"][-1] == "NONE"
        return httpx.Response(200, json=gemini_reply({
            "reply_text": "Salut!", "target_exhibit_id": "NONE", "robot_action": "NONE",
            "gesture": "NOD", "manual_action": "NONE", "manual_amount": 0}))

    async def run():
        brain = GeminiBrain(LlmConfig(api_key="k"), kb, transport=httpx.MockTransport(handler))
        first = await brain.decide(ctx("salut"))
        second = await brain.decide(ctx("salut"))
        return first, second

    first, second = asyncio.run(run())
    assert first.reply_text == "Salut!" and second.reply_text == "Salut!"
    assert modes == ["response_format", "json_schema", "json_schema"]  # remembered


def test_gemini_quota_error_uses_offline(kb):
    def handler(request):
        return httpx.Response(429, json={"error": {"message": "quota"}})

    async def run():
        brain = ResilientBrain(GeminiBrain(LlmConfig(api_key="k"), kb, transport=httpx.MockTransport(handler)),
                               OfflineBrain(kb))
        return await brain.decide_with_source(ctx("Du-mă la spadă"))

    decision, source = asyncio.run(run())
    assert source == "offline" and decision.robot_action is RobotAction.NAVIGATE


# ------------------------------------------------------------------ service
class ScriptedBrain(GuideBrain):
    name = "scripted"

    def __init__(self, decision):
        self.decision = decision

    async def decide(self, c):
        return self.decision


def make_service(kb, cal, map_cfg, decision, time_scale=0.0):
    ctrl = RobotController(SimulatedRobotClient(SimulationConfig(time_scale=time_scale)), cal, map_cfg,
                           EventBus(), Pose(), progress_interval_s=0)
    brain = ResilientBrain(ScriptedBrain(decision), OfflineBrain(kb))
    return TourGuideService(kb, ctrl, brain, SessionStore()), ctrl


def test_service_navigate_then_busy(kb, cal, map_cfg):
    nav = GuideDecision(reply_text="Mergem!", target_exhibit_id="spada_stefan", robot_action=RobotAction.NAVIGATE)

    async def run():
        svc, ctrl = make_service(kb, cal, map_cfg, nav, time_scale=0.01)
        a = await svc.chat(None, "du-mă la spadă", Profile.STANDARD, Language.RO)
        b = await svc.chat(None, "du-mă la spadă", Profile.STANDARD, Language.EN)
        await ctrl.wait_idle()
        c = await svc.chat(a["session_id"], "again", Profile.STANDARD, Language.RO)
        return a, b, c, svc

    a, b, c, svc = asyncio.run(run())
    assert a["action_status"] == "accepted" and a["plan"]["segments"][0]["action"] == "FWD"
    assert b["action_status"] == "rejected_busy" and "busy" in b["reply_text"]
    assert c["action_status"] == "already_there"
    assert len(svc.sessions.get_or_create(a["session_id"]).history) == 4


def test_service_stop(kb, cal, map_cfg):
    stop = GuideDecision(reply_text="Stop.", robot_action=RobotAction.STOP)

    async def run():
        svc, _ = make_service(kb, cal, map_cfg, stop)
        return await svc.chat("abcdefgh123", "stop", Profile.KIDS, Language.RO)

    res = asyncio.run(run())
    assert res["action_status"] == "stopped" and res["session_id"] == "abcdefgh123"


def test_service_rejects_moves_while_rolled_over(kb, cal, map_cfg):
    nav = GuideDecision(reply_text="Mergem!", target_exhibit_id="spada_stefan", robot_action=RobotAction.NAVIGATE)

    async def run():
        svc, ctrl = make_service(kb, cal, map_cfg, nav)
        ctrl.set_rolled_over(True)
        return await svc.chat(None, "du-mă la spadă", Profile.STANDARD, Language.EN)

    res = asyncio.run(run())
    assert res["action_status"] == "rejected_rollover" and "tipped over" in res["reply_text"]
    assert res["robot_state"]["rolled_over"] is True


def test_prompt_mentions_rollover(kb):
    p = build_system_prompt(kb, ctx("x", state={**IDLE, "rolled_over": True}), 120)
    assert "TIPPED OVER" in p
