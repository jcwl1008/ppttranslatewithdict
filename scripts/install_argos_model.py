#!/usr/bin/env python3
from pathlib import Path
from urllib.request import urlretrieve

from argostranslate import package, translate


ROOT = Path(__file__).resolve().parents[1]
MODEL_PATH = ROOT / "models" / "translate-en_zt-1_9.argosmodel"
MODEL_URL = "https://argos-net.com/v1/translate-en_zt-1_9.argosmodel"


def model_ready():
    languages = translate.get_installed_languages()
    from_lang = next((lang for lang in languages if lang.code == "en"), None)
    to_lang = next((lang for lang in languages if lang.code == "zt"), None)
    if not from_lang or not to_lang:
        return False
    try:
        return from_lang.get_translation(to_lang) is not None
    except Exception:
        return False


if not MODEL_PATH.exists():
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading Argos model from {MODEL_URL}")
    urlretrieve(MODEL_URL, MODEL_PATH)

if model_ready():
    print("Argos en->zt model already installed")
else:
    package.install_from_path(str(MODEL_PATH))
    print(f"Installed Argos model from {MODEL_PATH}")
