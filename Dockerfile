FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv curl zip unzip \
  && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
ENV PYTHON_BIN="/opt/venv/bin/python3"
ENV NODE_ENV="production"

COPY package.json ./
RUN npm install --omit=dev

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN mkdir -p models \
  && curl -fL -A "Mozilla/5.0 pptx-translator-render-build/1.0" \
    https://argos-net.com/v1/translate-en_zt-1_9.argosmodel \
    -o models/translate-en_zt-1_9.argosmodel
RUN python scripts/install_argos_model.py

EXPOSE 10000

CMD ["npm", "start"]
