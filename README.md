# PowerPoint Offline Translator

Local web app for translating English `.pptx` decks to Traditional Chinese while preserving the original PowerPoint file structure and visual layout.

## Run

```bash
cd "/Volumes/2TB/Codex OAI/Cert Programe/pptx-translator"
npm start
```

Open:

```text
http://localhost:8787
```

## Free Offline Translation Engine

The app uses open-source Argos Translate, plus OpenCC as a safety conversion pass:

```bash
python3 -m pip install --user argostranslate opencc
```

Locally, the server uses `python3` by default. If your packages are installed in a specific Python, set `PYTHON_BIN`:

```text
PYTHON_BIN="/Library/Frameworks/Python.framework/Versions/3.13/bin/python3" npm start
```

## Deploy To Render

This app includes a Docker-backed Render Blueprint:

- `Dockerfile`
- `render.yaml`
- `requirements.txt`
- `scripts/install_argos_model.py`

Render setup:

1. Push this `pptx-translator` folder to GitHub/GitLab/Bitbucket.
2. In Render, create a new Blueprint from that repo, or create a new Web Service and choose Docker.
3. Use the Free plan for testing.
4. Render will install Node, Python, Argos Translate, OpenCC, and the bundled English to Traditional Chinese model during build.

Confidentiality note: deployed hosting means PowerPoint files are uploaded to the hosted Render server. For confidential Samsung material, local-only usage is safer.

The English to Traditional Chinese model is stored in this app folder:

```text
pptx-translator/models/translate-en_zt-1_9.argosmodel
```

If needed, install the downloaded model manually:

```bash
python3 - <<'PY'
from argostranslate import package
package.install_from_path("/Volumes/2TB/Codex OAI/Cert Programe/pptx-translator/models/translate-en_zt-1_9.argosmodel")
PY
```

Sources:

- Argos Translate: https://github.com/argosopentech/argos-translate
- Argos package index: https://github.com/argosopentech/argospm-index
- OpenCC: https://github.com/BYVoid/OpenCC

## Preservation Approach

The app unzips the `.pptx`, translates text in PowerPoint XML files, then zips the deck back into a new `.pptx`.

Preserved:

- Slide size and order
- Images and media
- Shapes, fills, strokes, colors, and positions
- Theme files, masters, layouts, transitions, and animations
- Charts and diagram XML where text is stored as PowerPoint text nodes

Important limitation:

- Translated Chinese can be longer than the original English. The app preserves the original text boxes and geometry, so review dense slides for overflow after translation.

## Personal Dictionary

The app has a browser-side personal dictionary:

- `Galaxy AI` can be set to stay as `Galaxy AI`.
- `Circle to Search` can be forced to `一圈即搜`.
- Custom terms are stored in the browser with `localStorage`.
- On each upload, the browser sends the dictionary together with the `.pptx`.

This avoids needing a database on Render Free. If multiple trainers use the deployed app, each browser keeps its own wording list.
