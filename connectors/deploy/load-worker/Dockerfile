# The build context is connectors/. BASE is the release's own ingestion image.
ARG BASE
FROM node:24.12.0-bookworm-slim AS host
WORKDIR /worker
COPY deploy/load-worker/package.json deploy/load-worker/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM ${BASE}
COPY --from=host /usr/local/bin/node /usr/local/bin/node
COPY --from=host /worker/node_modules /worker/node_modules
COPY packages/ingestion/src/analytics_ingestion/kit/*.py /opt/venv/lib/python3.12/site-packages/analytics_ingestion/kit/
COPY packages/ingestion/src/analytics_ingestion/defs/sources.py /opt/venv/lib/python3.12/site-packages/analytics_ingestion/defs/
COPY deploy/load-worker/package.json /worker/
COPY deploy/load-worker/src /worker/src
COPY deploy/load-worker/worker/*.py /worker/
WORKDIR /tmp
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 \
    NODE_OPTIONS=--max-old-space-size=256 DLT_USE_JSON=simplejson \
    RUNTIME__DLTHUB_TELEMETRY=false
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=10s --retries=3 CMD ["node","/worker/src/health.ts"]
ENTRYPOINT ["node","/worker/src/main.ts"]
