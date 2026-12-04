# Smokescreen, Stripe's outbound proxy (concept/agent-runtime.md#untrusted-content). web.read sends
# every request through it, and it refuses private and internal addresses after the DNS lookup.
# Stripe publishes no image, so this builds release v0.1.0 from its commit, and both base images
# are pinned by digest.
FROM golang:1.26-trixie@sha256:19ce7a1fdc59527aa568805ea100c380900d059d251e914fb86e11fd0ce68952 AS build
ADD https://github.com/stripe/smokescreen.git#609eb8931420453daf5893509be0b25b21bd9edb /src
WORKDIR /src
RUN CGO_ENABLED=0 go build -trimpath -o /smokescreen .

FROM gcr.io/distroless/static-debian13:nonroot@sha256:aafe993665bf6200db38a02c11a9351e782a84b6a45e7f33b6695638c88e3931
COPY --from=build /smokescreen /smokescreen
EXPOSE 4750
ENTRYPOINT ["/smokescreen", "--listen-ip", "0.0.0.0", "--listen-port", "4750"]
