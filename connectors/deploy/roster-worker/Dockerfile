# Build context contains the release's kit files and the extra, pinned wheels.
ARG BASE
FROM ${BASE}
COPY extra/ /opt/venv/lib/python3.12/site-packages/
COPY packages/ingestion/src/analytics_ingestion/kit/*.py /opt/venv/lib/python3.12/site-packages/analytics_ingestion/kit/
COPY deploy/roster-worker/*.py /worker/
WORKDIR /tmp
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 \
    DLT_USE_JSON=simplejson RUNTIME__DLTHUB_TELEMETRY=false
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=10s --retries=3 CMD ["python","/worker/health.py"]
ENTRYPOINT ["python","/worker/service.py"]
