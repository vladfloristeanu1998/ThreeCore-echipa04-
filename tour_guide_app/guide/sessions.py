"""Per-visitor conversation memory (one session per phone/browser tab)."""

from __future__ import annotations

import asyncio
import re
import time
import uuid
from collections import deque
from dataclasses import dataclass, field

from .llm import ChatTurn

_VALID_ID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


@dataclass
class Session:
    id: str
    history: deque[ChatTurn]
    created: float = field(default_factory=time.time)
    last_seen: float = field(default_factory=time.time)
    # Serialises messages from the same phone (double-taps) without blocking others.
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def add_exchange(self, user_text: str, reply_text: str) -> None:
        self.history.append(ChatTurn("user", user_text))
        self.history.append(ChatTurn("model", reply_text))
        self.last_seen = time.time()


class SessionStore:
    def __init__(self, max_turns: int = 6, ttl_s: float = 7200, max_sessions: int = 500) -> None:
        self._max_messages = max(2, 2 * max_turns)
        self._ttl_s = ttl_s
        self._max_sessions = max_sessions
        self._sessions: dict[str, Session] = {}

    def get_or_create(self, session_id: str | None) -> Session:
        if session_id and _VALID_ID.match(session_id) and session_id in self._sessions:
            session = self._sessions[session_id]
            session.last_seen = time.time()
            return session
        sid = session_id if session_id and _VALID_ID.match(session_id) else uuid.uuid4().hex
        if len(self._sessions) >= self._max_sessions:
            self.prune(force_oldest=True)
        session = Session(sid, deque(maxlen=self._max_messages))
        self._sessions[sid] = session
        return session

    def reset(self, session_id: str) -> bool:
        return self._sessions.pop(session_id, None) is not None

    def prune(self, force_oldest: bool = False) -> int:
        now = time.time()
        expired = [sid for sid, s in self._sessions.items() if now - s.last_seen > self._ttl_s]
        if force_oldest and not expired and self._sessions:
            expired = [min(self._sessions.values(), key=lambda s: s.last_seen).id]
        for sid in expired:
            self._sessions.pop(sid, None)
        return len(expired)

    def __len__(self) -> int:
        return len(self._sessions)
