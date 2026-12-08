"""Fixed user-facing messages in both UI languages (spoken by the phones' TTS)."""

from __future__ import annotations

from typing import Any

MESSAGES: dict[str, dict[str, str]] = {
    "busy": {
        "ro": "Robotul este ocupat acum cu o altă deplasare. Te rog să aștepți câteva secunde și să încerci din nou.",
        "en": "The robot is busy with another movement right now. Please wait a few seconds and try again.",
    },
    "arrived": {
        "ro": "Am ajuns la exponatul: {name}.",
        "en": "We have arrived at the exhibit: {name}.",
    },
    "already_there": {
        "ro": "Suntem deja lângă acest exponat.",
        "en": "We are already next to this exhibit.",
    },
    "obstacle": {
        "ro": "M-am oprit: am detectat un obstacol în fața mea. Te rog să eliberezi drumul.",
        "en": "I stopped: there is an obstacle in front of me. Please clear the way.",
    },
    "stopped": {
        "ro": "Robotul s-a oprit.",
        "en": "The robot has stopped.",
    },
    "error": {
        "ro": "Am pierdut legătura cu robotul. Poziția de pe hartă poate fi inexactă.",
        "en": "I lost the connection to the robot. The position on the map may be inaccurate.",
    },
    "rollover": {
        "ro": "Atenție: robotul s-a răsturnat! Motoarele sunt oprite. Te rog să-l pui înapoi pe roți.",
        "en": "Warning: the robot has tipped over! The motors are off. Please put it back on its wheels.",
    },
    "upright": {
        "ro": "Robotul este din nou pe roți și poate continua turul.",
        "en": "The robot is back on its wheels and can continue the tour.",
    },
    "unknown_exhibit": {
        "ro": "Nu am informații verificate despre acest exponat.",
        "en": "I have no verified information about this exhibit.",
    },
}


def msg(key: str, language: str, **fmt: Any) -> str:
    table = MESSAGES[key]
    text = table.get(language) or table["ro"]
    return text.format(**fmt) if fmt else text


def both(key: str, **fmt: Any) -> dict[str, str]:
    """Message in every language — used in broadcast events (each phone picks its own)."""
    return {lang: (text.format(**fmt) if fmt else text) for lang, text in MESSAGES[key].items()}
