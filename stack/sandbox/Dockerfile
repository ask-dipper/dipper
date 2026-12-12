# The image each code run starts from (concept/sandbox.md): Python with pandas, NumPy, SciPy,
# statsmodels, scikit-learn, and DuckDB, and Dipper's bridge and `dipper` module. Nothing is
# installed at run time, and uv itself is left out. Docker runs it with no network, read-only, as
# nobody (packages/core/src/sandbox/docker.ts).
# Only the compiled slope routine goes into the sandbox. It uses the Rust standard library.
FROM rust:1.92.0-slim-trixie AS slope
COPY packages/data-core/native/slope.rs /slope.rs
RUN rustc --edition=2024 --test /slope.rs -o /test-slope && /test-slope && \
    rustc --edition=2024 --crate-type=cdylib -O /slope.rs -o /libdipper_slope.so

FROM python:3.14.9-slim-trixie AS build
COPY --from=ghcr.io/astral-sh/uv:0.12.2 /uv /usr/local/bin/uv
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

FROM python:3.14.9-slim-trixie
COPY --from=build /opt/venv /opt/venv
COPY --from=slope /libdipper_slope.so /opt/venv/lib/
ENV PATH=/opt/venv/bin:$PATH \
    OPENBLAS_NUM_THREADS=2 \
    OMP_NUM_THREADS=2 \
    MPLCONFIGDIR=/tmp \
    HOME=/tmp
USER 65534:65534
WORKDIR /tmp
CMD ["python", "-I", "-m", "dipper_data_core.sandbox.bridge"]
