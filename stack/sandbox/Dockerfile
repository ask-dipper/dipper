# The image each code run starts from (concept/sandbox.md): Python with pandas, NumPy, SciPy,
# statsmodels, scikit-learn, and DuckDB, and Dipper's bridge and `dipper` module. Nothing is
# installed at run time, and uv itself is left out. Docker runs it with no network, read-only, as
# nobody (packages/core/src/sandbox/docker.ts).
# Only the compiled statistics routines go into the sandbox. They use the Rust standard library.
FROM rust:1.92.0-slim-trixie@sha256:bf3368a992915f128293ac76917ab6e561e4dda883273c8f5c9f6f8ea37a378e AS statistics
COPY packages/data-core/native/ /statistics/
RUN rustc --edition=2024 --test /statistics/lib.rs -o /test-statistics && /test-statistics && \
    rustc --edition=2024 --crate-type=cdylib -O /statistics/lib.rs -o /libdipper_statistics.so

FROM python:3.14.10-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS build
COPY --from=ghcr.io/astral-sh/uv:0.12.2@sha256:069a51314a7bb6031777a9273205fe1b0b19e914ef418207d1338b268df641dd /uv /usr/local/bin/uv
WORKDIR /dipper
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1
COPY pyproject.toml uv.lock .python-version ./
COPY packages/data-core/pyproject.toml packages/data-core/
RUN uv sync --locked --no-dev --group sandbox --no-install-workspace
COPY packages/data-core packages/data-core
RUN uv sync --locked --no-dev --group sandbox --no-editable

FROM python:3.14.10-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604
COPY --from=build /opt/venv /opt/venv
COPY --from=statistics /libdipper_statistics.so /opt/venv/lib/
ENV PATH=/opt/venv/bin:$PATH \
    OPENBLAS_NUM_THREADS=2 \
    OMP_NUM_THREADS=2 \
    MPLCONFIGDIR=/tmp \
    HOME=/tmp
USER 65534:65534
WORKDIR /tmp
CMD ["python", "-I", "-m", "dipper_data_core.sandbox.bridge"]
