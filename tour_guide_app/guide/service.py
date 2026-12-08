"""Chat orchestration: visitor message -> brain decision -> robot action -> reply."""

from __future__ import annotations

import logging
from typing import Any

from .controller import Gesture, RobotBusyError, RobotController, RobotRolledOverError
from .knowledge import KnowledgeBase, Language, Profile
from .llm import DecisionContext, ResilientBrain, RobotAction, sanitize_decision
from .messages import msg
from .sessions import SessionStore

log = logging.getLogger(__name__)


class TourGuideService:
    def __init__(self, kb: KnowledgeBase, controller: RobotController, brain: ResilientBrain,
                 sessions: SessionStore) -> None:
        self.kb = kb
        self.controller = controller
        self.brain = brain
        self.sessions = sessions

    async def chat(self, session_id: str | None, message: str, profile: Profile, language: Language) -> dict[str, Any]:
        session = self.sessions.get_or_create(session_id)
        async with session.lock:
            ctx = DecisionContext(
                message=message,
                profile=profile,
                language=language,
                robot_state=self.controller.snapshot(),
                history=list(session.history),
            )
            raw, source = await self.brain.decide_with_source(ctx)
            decision = sanitize_decision(raw, self.kb, language)
            reply = decision.reply_text
            action_status, plan = await self._execute(decision, language)

            if action_status == "rejected_busy":
                # Spec: reject with a "robot is busy" reply (the LLM text may promise a move).
                reply = msg("busy", language.value)
            elif action_status == "rejected_rollover":
                reply = msg("rollover", language.value)
            elif action_status == "already_there":
                reply = f"{msg('already_there', language.value)} {reply}"

            session.add_exchange(message, reply)

        exhibit = self.kb.get(decision.target_exhibit_id)
        return {
            "session_id": session.id,
            "reply_text": reply,
            "target_exhibit_id": decision.target_exhibit_id,
            "robot_action": decision.robot_action.value,
            "gesture": decision.gesture.value,
            "manual_action": decision.manual_action.value if decision.manual_action else None,
            "manual_amount": decision.manual_amount,
            "action_status": action_status,
            "plan": plan,
            "exhibit": exhibit.summary() if exhibit else None,
            "source": source,
            "robot_state": self.controller.snapshot(),
        }

    async def _execute(self, decision, language: Language) -> tuple[str, dict[str, Any] | None]:
        """Returns (action_status, plan). action_status is one of:
        none | accepted | already_there | rejected_busy | stopped | gesture | invalid
        """
        action = decision.robot_action
        try:
            if action is RobotAction.STOP:
                await self.controller.stop()
                return "stopped", None

            if action is RobotAction.NAVIGATE:
                exhibit = self.kb.get(decision.target_exhibit_id)
                if exhibit is None:
                    return "invalid", None
                info = self.controller.start_navigation(exhibit)
                return ("accepted", info.as_dict()) if info else ("already_there", None)

            if action is RobotAction.MOVE_MANUAL:
                info = self.controller.start_manual(decision.manual_action, amount=decision.manual_amount)
                return ("accepted", info.as_dict()) if info else ("none", None)

            if decision.gesture is not Gesture.NONE and not self.controller.is_moving:
                info = self.controller.start_gesture(decision.gesture)
                return ("gesture", info.as_dict()) if info else ("none", None)

        except RobotBusyError as exc:
            if action in (RobotAction.NAVIGATE, RobotAction.MOVE_MANUAL):
                return ("rejected_rollover" if isinstance(exc, RobotRolledOverError) else "rejected_busy"), None
            return "none", None  # a gesture losing the race is not worth mentioning
        except ValueError as exc:
            log.warning("Invalid robot command from decision %s: %s", decision, exc)
            return "invalid", None
        return "none", None
