import os
import tempfile

os.environ.setdefault("WAVEFORGE_DATA", tempfile.mkdtemp()); os.environ.setdefault("WAVEFORGE_IMPORT_DIR", tempfile.mkdtemp()); os.environ["WAVEFORGE_API_TOKEN"] = "test-token"
import io  # noqa: E402

import numpy as np  # noqa: E402
import pytest  # noqa: E402
import soundfile as sf  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app, base_url="http://localhost") as c: c.headers["Authorization"] = "Bearer test-token"; yield c


def tone(f, sec, amp=.5, sr=48000): return (amp * np.sin(2 * np.pi * f * np.arange(round(sec * sr)) / sr)).astype(np.float32)
def wav(x, sr=48000, subtype="FLOAT"): b = io.BytesIO(); sf.write(b, x, sr, format="WAV", subtype=subtype); return b.getvalue()


@pytest.fixture(scope="session")
def upload(client):
    def go(x, name="t.wav", sr=48000): r = client.post("/api/v1/media/import", files={"file": (name, wav(x, sr))}); assert r.status_code == 201, r.text; return r.json()
    return go
