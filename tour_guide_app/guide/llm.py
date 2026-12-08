"""The guide's "brain": Gemini with structured JSON output (Contract 1) + offline fallback.

Contract 1 (LLM -> backend):
    {
      "reply_text": "...",
      "target_exhibit_id": "<id>" | "NONE",
      "robot_action": "NAVIGATE" | "MOVE_MANUAL" | "STOP" | "NONE",
      "gesture": "NONE" | "NOD" | "WIGGLE",
      "manual_action": "FWD" | "BACK" | "LEFT" | "RIGHT" | "ROT_L" | "ROT_R" | "NONE",
      "manual_amount": <cm for FWD/BACK/LEFT/RIGHT, degrees for ROT_*, 0 if unused>
    }
`manual_action` / `manual_amount` extend Contract 1 so MOVE_MANUAL knows what to do.
"NONE" is used instead of null because enums are the most portable schema feature.

Gemini is called through its REST API with httpx (no SDK), because the SDK and the
structured-output field names have changed several times; ``GeminiBrain`` tries
the current and the older request formats and remembers whichever one works.
"""

from __future__ import annotations

import json
import logging
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

import httpx
from pydantic import BaseModel, Field, ValidationError, field_validator

from .config import LlmConfig
from .controller import Gesture
from .knowledge import Exhibit, KnowledgeBase, Language, Profile, fold
from .messages import msg
from .navigation import ROTATION_ACTIONS, Action

log = logging.getLogger(__name__)


class RobotAction(str, Enum):
    NAVIGATE = "NAVIGATE"
    MOVE_MANUAL = "MOVE_MANUAL"
    STOP = "STOP"
    NONE = "NONE"


MANUAL_ACTIONS = ("FWD", "BACK", "LEFT", "RIGHT", "ROT_L", "ROT_R")
MAX_MANUAL_CM = 100.0
MAX_MANUAL_DEG = 360.0
DEFAULT_MANUAL_CM = 20.0
DEFAULT_MANUAL_DEG = 90.0


class GuideDecision(BaseModel):
    reply_text: str = ""
    target_exhibit_id: str | None = None
    robot_action: RobotAction = RobotAction.NONE
    gesture: Gesture = Gesture.NONE
    manual_action: Action | None = None
    manual_amount: float | None = None

    @field_validator("target_exhibit_id", "manual_action", mode="before")
    @classmethod
    def _none_strings(cls, v: Any) -> Any:
        if isinstance(v, str) and v.strip().upper() in {"", "NONE", "NULL"}:
            return None
        return v

    @field_validator("robot_action", "gesture", mode="before")
    @classmethod
    def _upper(cls, v: Any) -> Any:
        return v.strip().upper() if isinstance(v, str) else v


@dataclass
class ChatTurn:
    role: str  # "user" | "model"
    text: str


@dataclass
class DecisionContext:
    message: str
    profile: Profile
    language: Language
    robot_state: dict[str, Any]
    history: list[ChatTurn] = field(default_factory=list)


class LlmError(Exception):
    pass


class GuideBrain(ABC):
    name = "brain"

    @abstractmethod
    async def decide(self, ctx: DecisionContext) -> GuideDecision: ...

    async def aclose(self) -> None:
        return None


# --------------------------------------------------------------------- schema
def response_schema(kb: KnowledgeBase) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            "reply_text": {
                "type": "string",
                "description": "What the robot says to the visitor (plain text, spoken aloud by TTS).",
            },
            "target_exhibit_id": {
                "type": "string",
                "enum": [*kb.ids, "NONE"],
                "description": "Exhibit the reply is about or the robot should go to; NONE if not applicable.",
            },
            "robot_action": {"type": "string", "enum": [a.value for a in RobotAction]},
            "gesture": {"type": "string", "enum": [g.value for g in Gesture]},
            "manual_action": {
                "type": "string",
                "enum": [*MANUAL_ACTIONS, "NONE"],
                "description": "Only for robot_action=MOVE_MANUAL; otherwise NONE.",
            },
            "manual_amount": {
                "type": "number",
                "description": "Only for MOVE_MANUAL: centimetres for FWD/BACK/LEFT/RIGHT, degrees for ROT_L/ROT_R; else 0.",
            },
        },
        "required": ["reply_text", "target_exhibit_id", "robot_action", "gesture", "manual_action", "manual_amount"],
    }


# --------------------------------------------------------------------- prompt
_PROFILE_STYLE = {
    Profile.STANDARD: (
        "Visitor profile: STANDARD adult visitor. Use the exhibit's `descriere_vizitator` as the main "
        "source. Be warm, informative and concise (2-5 sentences)."
    ),
    Profile.VISUALLY_IMPAIRED: (
        "Visitor profile: VISUALLY IMPAIRED. Use the exhibit's `descriere_nevazatori` first: shapes, "
        "sizes, textures, materials, what it would feel like to touch. Never rely on sight "
        "('as you can see', 'on the map', colours without explanation). When the robot moves, say "
        "clearly in which direction and roughly how far. Short, clear sentences."
    ),
    Profile.KIDS: (
        "Visitor profile: CHILD (about 6-11 years old). Use the exhibit's `descriere_copii` first. "
        "Very simple words, enthusiastic and friendly, at most 4 short sentences, and end with a "
        "small question that invites curiosity. You may use gesture WIGGLE when something is exciting."
    ),
}

_LANGUAGE_RULE = {
    Language.RO: "Reply in Romanian.",
    Language.EN: (
        "Reply in English. The verified data is written in Romanian: translate it faithfully, "
        "keep proper names (e.g. Ștefan cel Mare, Marginea, chișiță) and do not add facts while translating."
    ),
}


def _nearest_exhibit(kb: KnowledgeBase, pose: dict[str, Any]) -> tuple[Exhibit, float]:
    x, y = pose.get("x_cm", 0.0), pose.get("y_cm", 0.0)
    best = min(kb.exponate, key=lambda e: (e.coords_cm.x - x) ** 2 + (e.coords_cm.y - y) ** 2)
    dist = ((best.coords_cm.x - x) ** 2 + (best.coords_cm.y - y) ** 2) ** 0.5
    return best, dist


def build_system_prompt(kb: KnowledgeBase, ctx: DecisionContext, max_words: int) -> str:
    state = ctx.robot_state
    pose = state.get("pose", {})
    nearest, dist = _nearest_exhibit(kb, pose)
    location = (
        f"The robot is next to exhibit '{nearest.id}'."
        if dist <= 10 else f"The nearest exhibit is '{nearest.id}', about {dist:.0f} cm away."
    )
    busy = (
        f"The robot is BUSY right now (running: {state.get('current_kind')}, target: "
        f"{state.get('target_exhibit_id') or '-'}). It cannot start another movement: if the visitor "
        "asks for one, use robot_action NONE and say the robot is busy and they should wait a moment."
        if state.get("is_moving") else "The robot is idle and can move."
    )
    if state.get("rolled_over"):
        busy = ("The robot has TIPPED OVER (tilt sensor) and cannot move until someone puts it back on its "
                "wheels: use robot_action NONE and, if the visitor asks for a movement, kindly ask them to "
                "set the robot upright first.")
    museum = kb.muzeu.nume
    data = json.dumps(kb.llm_context(), ensure_ascii=False, indent=1)

    return f"""You are ThreeCore, a friendly omnidirectional robot tour guide at "{museum}" (Suceava, Bukovina, Romania).
Several visitors talk to you at the same time from their phones; answer the current visitor only.

GROUNDING RULES (most important):
- The VERIFIED DATA below is your only source of facts about exhibits, history, dates, people, techniques and places.
- Never invent or guess facts that are not in it. If something is not covered, say honestly that you do not have
  verified information about that, and offer what you do know about the exhibits.
- You may use common sense for small talk (greetings, how you work as a robot), but no other factual claims.
- When you mention where a fact comes from, use the exhibit's `sursa_oficiala`.

STYLE:
- {_PROFILE_STYLE[ctx.profile]}
- {_LANGUAGE_RULE[ctx.language]}
- Plain text only (no markdown, no lists, no emojis): it is read aloud. At most {max_words} words.

ROBOT CONTROL (choose robot_action):
- NAVIGATE: the visitor wants to go to / see / visit an exhibit, or asks for the tour / the next exhibit.
  Set target_exhibit_id to that exhibit and announce that you are heading there with a short teaser.
  If the robot is already next to it, use NONE and just present it.
- MOVE_MANUAL: an explicit direct movement command ("rotate left", "move forward 30 cm", "go a bit right").
  Set manual_action (FWD, BACK, LEFT=strafe left, RIGHT=strafe right, ROT_L=turn left, ROT_R=turn right) and
  manual_amount (cm or degrees; use 20 cm or 90 degrees if no amount is given; max 100 cm / 360 degrees).
- STOP: the visitor asks you to stop / halt / wait.
- NONE: everything else (questions, explanations, small talk).
- gesture: NOD for a friendly yes/greeting, WIGGLE for excitement (mostly kids), otherwise NONE.
  Only use a gesture when robot_action is NONE.
- target_exhibit_id: the exhibit the answer is about (also for NONE), or NONE.

ROBOT STATE:
- Position on the map: x={pose.get('x_cm')} cm, y={pose.get('y_cm')} cm, heading={pose.get('heading_deg')} degrees.
- {location}
- {busy}

VERIFIED DATA (exhibits, Romanian):
{data}
"""


# --------------------------------------------------------------------- Gemini
class GeminiBrain(GuideBrain):
    """Gemini REST `models/{model}:generateContent` with a JSON response schema."""

    name = "gemini"
    # Request formats for structured output, newest first. On HTTP 400 we try the next.
    MODES = ("response_format", "json_schema", "mime_only")

    def __init__(self, cfg: LlmConfig, kb: KnowledgeBase, transport: httpx.AsyncBaseTransport | None = None) -> None:
        if not cfg.api_key:
            raise ValueError("GEMINI_API_KEY is not set")
        self._cfg = cfg
        self._kb = kb
        self._schema = response_schema(kb)
        self._mode_index = 0
        self._client = httpx.AsyncClient(transport=transport, timeout=cfg.timeout_s)

    @property
    def url(self) -> str:
        return f"{self._cfg.api_base}/models/{self._cfg.model}:generateContent"

    def _body(self, ctx: DecisionContext, mode: str) -> dict[str, Any]:
        system = build_system_prompt(self._kb, ctx, self._cfg.max_reply_words)
        gen: dict[str, Any] = {"temperature": self._cfg.temperature}
        if mode == "response_format":
            gen["responseFormat"] = {"text": {"mimeType": "APPLICATION_JSON", "schema": self._schema}}
        elif mode == "json_schema":
            gen["responseMimeType"] = "application/json"
            gen["responseJsonSchema"] = self._schema
        else:  # mime_only: schema described in the prompt instead
            gen["responseMimeType"] = "application/json"
            system += "\nOUTPUT: a single JSON object matching this JSON Schema:\n" + json.dumps(self._schema)

        contents = [
            {"role": turn.role, "parts": [{"text": turn.text}]}
            for turn in ctx.history[-2 * self._cfg.max_history_turns:]
        ]
        contents.append({"role": "user", "parts": [{"text": ctx.message}]})
        return {"systemInstruction": {"parts": [{"text": system}]}, "contents": contents, "generationConfig": gen}

    async def decide(self, ctx: DecisionContext) -> GuideDecision:
        headers = {"x-goog-api-key": self._cfg.api_key, "Content-Type": "application/json"}
        while True:
            mode = self.MODES[self._mode_index]
            try:
                resp = await self._client.post(self.url, json=self._body(ctx, mode), headers=headers)
            except httpx.HTTPError as exc:
                raise LlmError(f"Gemini request failed: {exc!r}") from exc

            if resp.status_code == 400 and self._mode_index < len(self.MODES) - 1 and _is_schema_error(resp):
                log.warning("Gemini rejected request format %r (%s); trying %r",
                            mode, _short(resp.text), self.MODES[self._mode_index + 1])
                self._mode_index += 1
                continue
            if resp.status_code != 200:
                raise LlmError(f"Gemini HTTP {resp.status_code}: {_short(resp.text)}")
            try:
                return parse_gemini_response(resp.json())
            except LlmError:
                raise
            except Exception as exc:  # noqa: BLE001 - unexpected payload shape
                raise LlmError(f"Unexpected Gemini payload: {exc!r}") from exc

    async def aclose(self) -> None:
        await self._client.aclose()


def _is_schema_error(resp: httpx.Response) -> bool:
    text = resp.text.lower()
    # API-key/model problems also return 400 but switching format will not help.
    return not any(s in text for s in ("api key", "api_key", "model", "permission"))


def _short(text: str, limit: int = 300) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit] + "..."


def parse_gemini_response(payload: dict[str, Any]) -> GuideDecision:
    candidates = payload.get("candidates") or []
    if not candidates:
        reason = (payload.get("promptFeedback") or {}).get("blockReason", "no candidates")
        raise LlmError(f"Gemini returned no answer ({reason})")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    if not text.strip():
        raise LlmError(f"Gemini returned empty text (finishReason={candidates[0].get('finishReason')})")
    return parse_decision_text(text)


_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def parse_decision_text(text: str) -> GuideDecision:
    cleaned = _FENCE.sub("", text.strip())
    if not cleaned.startswith("{"):
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start == -1 or end <= start:
            raise LlmError("Model output contains no JSON object")
        cleaned = cleaned[start:end + 1]
    try:
        return GuideDecision.model_validate(json.loads(cleaned))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise LlmError(f"Model output is not a valid decision: {exc}") from exc


# ----------------------------------------------------------- post-validation
def sanitize_decision(decision: GuideDecision, kb: KnowledgeBase, language: Language) -> GuideDecision:
    """Never trust the model blindly: enforce ids, actions and limits in code."""
    d = decision.model_copy()
    if d.target_exhibit_id and kb.get(d.target_exhibit_id) is None:
        log.warning("LLM referenced unknown exhibit %r", d.target_exhibit_id)
        d.target_exhibit_id = None
        if d.robot_action is RobotAction.NAVIGATE:
            d.robot_action = RobotAction.NONE
            d.reply_text = msg("unknown_exhibit", language.value)

    if d.robot_action is RobotAction.NAVIGATE and not d.target_exhibit_id:
        d.robot_action = RobotAction.NONE

    if d.robot_action is RobotAction.MOVE_MANUAL:
        if d.manual_action is None or d.manual_action is Action.STOP:
            d.robot_action = RobotAction.STOP if d.manual_action is Action.STOP else RobotAction.NONE
            d.manual_action, d.manual_amount = None, None
        else:
            rot = d.manual_action in ROTATION_ACTIONS
            amount = abs(d.manual_amount or 0) or (DEFAULT_MANUAL_DEG if rot else DEFAULT_MANUAL_CM)
            d.manual_amount = min(amount, MAX_MANUAL_DEG if rot else MAX_MANUAL_CM)
    else:
        d.manual_action, d.manual_amount = None, None

    if d.robot_action is not RobotAction.NONE:
        d.gesture = Gesture.NONE

    d.reply_text = d.reply_text.strip()
    if not d.reply_text:
        d.reply_text = "OK." if language is Language.EN else "Bine."
    return d


# ------------------------------------------------------------ offline brain
_NAV_WORDS = ("du-ma", "du ma", "mergi", "mergem", "hai", "vreau sa vad", "arata-mi", "viziteaz", "urmator",
              "turul", "go to", "take me", "let's go", "lets go", "navigate", "show me", "visit", "next exhibit",
              "tour")
_STOP_WORDS = ("stop", "opreste", "opriti", "stai", "halt", "wait", "asteapta")
_MANUAL_WORDS: tuple[tuple[tuple[str, ...], Action], ...] = (
    (("roteste stanga", "intoarce-te la stanga", "rotate left", "turn left"), Action.ROT_L),
    (("roteste dreapta", "intoarce-te la dreapta", "rotate right", "turn right"), Action.ROT_R),
    (("inainte", "forward"), Action.FWD),
    (("inapoi", "backward", "back up"), Action.BACK),
    (("lateral stanga", "la stanga", "strafe left", "move left"), Action.LEFT),
    (("lateral dreapta", "la dreapta", "strafe right", "move right"), Action.RIGHT),
)
_NUMBER = re.compile(r"(\d+(?:[.,]\d+)?)")


def _has_any(text: str, words: tuple[str, ...]) -> bool:
    """True if any phrase occurs at a word start (so "tur" never matches inside "natura")."""
    return any(re.search(rf"(?<![a-z0-9]){re.escape(w)}", text) for w in words)


class OfflineBrain(GuideBrain):
    """Keyword-based fallback so the demo keeps working without internet / API quota."""

    name = "offline"

    def __init__(self, kb: KnowledgeBase) -> None:
        self._kb = kb

    async def decide(self, ctx: DecisionContext) -> GuideDecision:
        text = " " + fold(ctx.message) + " "
        lang = ctx.language

        if any(re.search(rf"(?<![a-z0-9]){re.escape(w)}(?![a-z0-9])", text) for w in _STOP_WORDS):
            return GuideDecision(reply_text=msg("stopped", lang.value), robot_action=RobotAction.STOP)

        exhibit = self._kb.find_mentioned(ctx.message)
        wants_nav = _has_any(text, _NAV_WORDS)

        if exhibit is None:
            for words, action in _MANUAL_WORDS:
                if _has_any(text, words):
                    num = _NUMBER.search(text)
                    amount = float(num.group(1).replace(",", ".")) if num else None
                    reply = "OK, mă mișc." if lang is Language.RO else "OK, moving."
                    return GuideDecision(reply_text=reply, robot_action=RobotAction.MOVE_MANUAL,
                                         manual_action=action, manual_amount=amount)
            if wants_nav:
                exhibit = self._next_exhibit(ctx.robot_state)

        if exhibit is None:
            return GuideDecision(reply_text=self._intro(lang), gesture=Gesture.NOD)

        description = exhibit.description_for(ctx.profile)
        if wants_nav:
            lead = (f"Mergem la {exhibit.nume}. " if lang is Language.RO
                    else f"Let's go to: {exhibit.nume}. (Verified description in Romanian:) ")
            return GuideDecision(reply_text=lead + description, target_exhibit_id=exhibit.id,
                                 robot_action=RobotAction.NAVIGATE)
        lead = "" if lang is Language.RO else f"{exhibit.nume} — verified description (in Romanian): "
        return GuideDecision(reply_text=lead + description, target_exhibit_id=exhibit.id)

    def _next_exhibit(self, state: dict[str, Any]) -> Exhibit:
        nearest, dist = _nearest_exhibit(self._kb, state.get("pose", {}))
        if dist > 10:
            return nearest
        idx = self._kb.exponate.index(nearest)
        return self._kb.exponate[(idx + 1) % len(self._kb.exponate)]

    def _intro(self, lang: Language) -> str:
        names = ", ".join(e.nume for e in self._kb.exponate)
        if lang is Language.EN:
            return (f"Hello, I am ThreeCore, your robot guide. I can tell you about and take you to: {names}. "
                    "(The AI assistant is offline right now, so I answer in a simplified mode.)")
        return (f"Bună! Sunt ThreeCore, ghidul tău robot. Îți pot povesti despre și te pot duce la: {names}. "
                "(Asistentul AI nu este disponibil acum, așa că răspund într-un mod simplificat.)")


# ---------------------------------------------------------- resilient wrapper
class ResilientBrain(GuideBrain):
    """Gemini first; any failure falls back to OfflineBrain. Exposes which one answered."""

    name = "resilient"

    def __init__(self, primary: GuideBrain | None, fallback: GuideBrain) -> None:
        self.primary = primary
        self.fallback = fallback
        self.last_source = fallback.name
        self.last_error: str | None = None

    async def decide(self, ctx: DecisionContext) -> GuideDecision:
        decision, _ = await self.decide_with_source(ctx)
        return decision

    async def decide_with_source(self, ctx: DecisionContext) -> tuple[GuideDecision, str]:
        if self.primary is not None:
            try:
                decision = await self.primary.decide(ctx)
                self.last_source, self.last_error = self.primary.name, None
                return decision, self.primary.name
            except LlmError as exc:
                log.warning("Primary brain failed, using offline fallback: %s", exc)
                self.last_error = str(exc)
        decision = await self.fallback.decide(ctx)
        self.last_source = self.fallback.name
        return decision, self.fallback.name

    async def aclose(self) -> None:
        if self.primary is not None:
            await self.primary.aclose()
        await self.fallback.aclose()
