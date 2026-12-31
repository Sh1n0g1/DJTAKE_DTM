FROM node:22-bookworm-slim AS engine
WORKDIR /w/engine
COPY engine/package.json engine/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY shared /w/shared
COPY engine/ ./
RUN npm run build

FROM python:3.12-slim-bookworm AS base
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg rubberband-cli libstdc++6 libarchive-tools && rm -rf /var/lib/apt/lists/*
COPY --from=engine /usr/local/bin/node /usr/local/bin/node
WORKDIR /srv
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=engine /w/engine/dist/render.cjs /srv/render.cjs
COPY shared/spec.json shared/instruments.json shared/course.json shared/compose.json /srv/
COPY backend/fonts /srv/fonts
COPY backend/app /srv/app
# pYINのJIT結果をイメージに含め、初回解析の待ち時間を無くす
ENV NUMBA_CACHE_DIR=/srv/numba
RUN python -c "import numpy as np; from app.dsp.pitch import analyze; from app.dsp.analysis import onsets, bpm, metrics; x=np.sin(np.arange(240000)*.0576).astype('f4')[:,None]; analyze(x); onsets(x); bpm(x); metrics(x)" && chmod -R a+rwX /srv/numba
# チュートリアルの練習素材(独自合成)を同梱する
RUN python -m app.practice_assets /srv/practice && chmod -R a+rX /srv/practice
RUN useradd -u 10001 -m wf && mkdir -p /data /import && chown wf:wf /data /import
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/home/wf
USER wf
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--ws-max-size", "65536"]

FROM base AS test
USER root
COPY backend/requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY backend/tests /srv/tests
USER wf
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"]

FROM base AS runtime
