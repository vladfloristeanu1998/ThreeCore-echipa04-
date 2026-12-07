"""Verified cultural knowledge base (``data/patrimoniu.json``).

The JSON is authored by the team in Romanian. Field names are kept exactly as in
the file so the data team and the code speak the same language. Unknown extra
fields (e.g. a future ``nume_en``) are preserved and forwarded to the LLM.
"""

from __future__ import annotations

import json
import logging
import re
import unicodedata
from enum import Enum
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .config import MapConfig

log = logging.getLogger(__name__)


class Profile(str, Enum):
    STANDARD = "standard"
    VISUALLY_IMPAIRED = "visually_impaired"
    KIDS = "kids"


class Language(str, Enum):
    RO = "ro"
    EN = "en"


class Coords(BaseModel):
    x: float
    y: float


class Exhibit(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1)
    nume: str
    categorie: str = ""
    coords_cm: Coords
    sursa_oficiala: str = ""
    descriere_vizitator: str
    descriere_nevazatori: str = ""
    descriere_copii: str = ""
    fapte_verificate: list[str] = Field(default_factory=list)

    def description_for(self, profile: Profile) -> str:
        """Profile-specific verified description (falls back to the standard one)."""
        if profile is Profile.VISUALLY_IMPAIRED and self.descriere_nevazatori:
            return self.descriere_nevazatori
        if profile is Profile.KIDS and self.descriere_copii:
            return self.descriere_copii
        return self.descriere_vizitator

    def summary(self) -> dict[str, Any]:
        """Small public view used by the map / UI."""
        return {
            "id": self.id,
            "name": self.nume,
            "category": self.categorie,
            "x_cm": self.coords_cm.x,
            "y_cm": self.coords_cm.y,
            "source": self.sursa_oficiala,
        }


class StartPoint(BaseModel):
    x: float = 0.0
    y: float = 0.0
    orientare_grade: float = 0.0


class MuseumInfo(BaseModel):
    model_config = ConfigDict(extra="allow")

    nume: str = "Muzeu"
    punct_start: StartPoint = Field(default_factory=StartPoint)
    unitate_masura: str = "cm"


class KnowledgeBase(BaseModel):
    model_config = ConfigDict(extra="allow")

    muzeu: MuseumInfo = Field(default_factory=MuseumInfo)
    exponate: list[Exhibit]

    # ------------------------------------------------------------------ lookups
    def get(self, exhibit_id: str | None) -> Exhibit | None:
        if not exhibit_id:
            return None
        for exhibit in self.exponate:
            if exhibit.id == exhibit_id:
                return exhibit
        return None

    @property
    def ids(self) -> list[str]:
        return [e.id for e in self.exponate]

    def find_mentioned(self, text: str) -> Exhibit | None:
        """Keyword match used by the offline fallback brain (diacritics-insensitive)."""
        tokens = re.findall(r"[a-z0-9]+", fold(text))
        best: tuple[int, Exhibit] | None = None
        for exhibit in self.exponate:
            # Prefix match per word so Romanian inflections match ("ouale" ~ "oua")
            # without false hits inside other words ("noua" must not match "oua").
            score = sum(1 for kw in exhibit_keywords(exhibit) if any(t.startswith(kw) for t in tokens))
            if score and (best is None or score > best[0]):
                best = (score, exhibit)
        return best[1] if best else None

    def llm_context(self) -> list[dict[str, Any]]:
        """Everything the LLM may use as ground truth (all fields, incl. extras)."""
        return [e.model_dump() for e in self.exponate]


# Extra keywords per exhibit id (RO + EN) for the offline fallback matcher.
# Words from the exhibit's name/id are added automatically.
_EXTRA_KEYWORDS: dict[str, tuple[str, ...]] = {
    "spada_stefan": ("spada", "sabie", "sabia", "sword", "stefan", "voievod"),
    "ceramica_marginea": ("ceramic", "olarit", "oale", "vase", "pottery", "marginea"),
    "oua_incondeiate": ("oua", "oul", "egg", "incondeiat", "paste", "easter"),
}

# Generic words that must not select a specific exhibit on their own.
_STOPWORDS = {
    "de", "din", "a", "al", "lui", "cel", "si", "la", "the", "of", "replica",
    "mare", "bucovina", "suceava", "muzeul", "neagra",
}


def fold(text: str) -> str:
    """Lower-case and strip diacritics: 'Ouăle încondeiate' -> 'ouale incondeiate'."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def exhibit_keywords(exhibit: Exhibit) -> set[str]:
    words = set(_EXTRA_KEYWORDS.get(exhibit.id, ()))
    for chunk in (exhibit.id.replace("_", " "), exhibit.nume):
        for word in fold(chunk).replace("(", " ").replace(")", " ").split():
            if len(word) > 3 and word not in _STOPWORDS:
                words.add(word)
    return {fold(w) for w in words}


def load_knowledge_base(path: Path, map_cfg: MapConfig | None = None) -> KnowledgeBase:
    """Load and validate ``patrimoniu.json``; raises ValueError with a readable message."""
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValueError(f"Knowledge base not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"{path} is not valid JSON (line {exc.lineno}): {exc.msg}") from exc

    try:
        kb = KnowledgeBase.model_validate(raw)
    except ValidationError as exc:
        raise ValueError(f"{path} does not match the expected structure:\n{exc}") from exc

    if not kb.exponate:
        raise ValueError(f"{path} contains no exhibits ('exponate' is empty)")

    seen: set[str] = set()
    for exhibit in kb.exponate:
        if exhibit.id in seen:
            raise ValueError(f"Duplicate exhibit id in {path}: {exhibit.id!r}")
        seen.add(exhibit.id)
        if map_cfg is not None:
            x, y = exhibit.coords_cm.x, exhibit.coords_cm.y
            if not (0 <= x <= map_cfg.width_cm and 0 <= y <= map_cfg.height_cm):
                log.warning(
                    "Exhibit %s at (%.0f, %.0f) is outside the %gx%g cm map",
                    exhibit.id, x, y, map_cfg.width_cm, map_cfg.height_cm,
                )

    log.info("Loaded %d exhibits from %s", len(kb.exponate), path)
    return kb
