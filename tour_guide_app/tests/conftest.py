import sys
from pathlib import Path

import pytest

APP_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP_DIR))

try:  # `httpx` is the real dependency; `httpx2` is an API-compatible fork (used in some sandboxes)
    import httpx  # noqa: F401
except ImportError:  # pragma: no cover
    import httpx2

    sys.modules["httpx"] = httpx2

from guide.config import Calibration, MapConfig, SimulationConfig  # noqa: E402
from guide.knowledge import load_knowledge_base  # noqa: E402

DATA = APP_DIR / "data" / "patrimoniu.json"


@pytest.fixture
def cal() -> Calibration:
    return Calibration(ms_per_cm_linear=25.0, ms_per_cm_strafe=30.0, ms_per_degree_rot=6.0, speed_pwm=160)


@pytest.fixture
def map_cfg() -> MapConfig:
    return MapConfig(100, 150)


@pytest.fixture
def kb(map_cfg):
    return load_knowledge_base(DATA, map_cfg)


@pytest.fixture
def instant_sim() -> SimulationConfig:
    return SimulationConfig(time_scale=0.0)
