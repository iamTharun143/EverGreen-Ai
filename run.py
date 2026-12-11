"""Start the packaged FreshFlow model using a Render runtime secret."""
import base64
from io import BytesIO
import os
from pathlib import Path
from tempfile import mkdtemp
from zipfile import ZipFile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


key = base64.b64decode(os.environ.pop("FRESHFLOW_ARTIFACT_KEY"), validate=True)
encrypted = Path("/app/model-package.enc").read_bytes()
release = Path(mkdtemp(prefix="freshflow-model-"))
members = ("ai/model.py", "ai/service.py", "models/model-lock.json", "models/winner.pt")
with ZipFile(BytesIO(AESGCM(key).decrypt(encrypted[:12], encrypted[12:], None))) as archive:
    archive_members = {name.replace("\\", "/"): name for name in archive.namelist()}
    for member in members:
        target = release / member
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(archive.read(archive_members[f"fastapi-mobilenet-v3/{member}"]))

os.environ["FRESHFLOW_MODEL_LOCK"] = str(release / "models/model-lock.json")
port = os.environ.get("PORT", "10000")
os.execvp("python", ["python", "-m", "uvicorn", "service:app", "--app-dir",
                     str(release / "ai"), "--host", "0.0.0.0", "--port", port])
