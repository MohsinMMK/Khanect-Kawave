# Build only in a coordinator-granted resource slot. BASE_IMAGE must be a
# reviewed Debian digest; record the final image digest and dpkg manifest.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG DEBIAN_SUITE
ARG SNAPSHOT_TIMESTAMP
ARG CHROMIUM_VERSION
ARG NOTO_CORE_VERSION
ARG NOTO_EMOJI_VERSION
RUN test -s /etc/ssl/certs/ca-certificates.crt && test -n "$DEBIAN_SUITE" && test -n "$SNAPSHOT_TIMESTAMP" \
    && test -n "$CHROMIUM_VERSION" && test -n "$NOTO_CORE_VERSION" && test -n "$NOTO_EMOJI_VERSION" \
    && rm -f /etc/apt/sources.list.d/debian.sources \
    && printf 'deb [check-valid-until=no] https://snapshot.debian.org/archive/debian/%s/ %s main\n' "$SNAPSHOT_TIMESTAMP" "$DEBIAN_SUITE" > /etc/apt/sources.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
       "chromium=$CHROMIUM_VERSION" "fonts-noto-core=$NOTO_CORE_VERSION" \
       "fonts-noto-color-emoji=$NOTO_EMOJI_VERSION" coreutils fontconfig \
    && dpkg-query -W > /renderer-packages.txt \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /work /output
RUN groupadd --gid 10001 renderer && useradd --uid 10001 --gid renderer --home-dir /work --no-create-home renderer
USER 10001:10001
ENV HOME=/tmp TMPDIR=/tmp LANG=C.UTF-8
WORKDIR /work
# ContainerRenderer overrides this with timeout and all trusted browser flags.
ENTRYPOINT ["/usr/bin/timeout", "--signal=TERM", "--kill-after=2s", "30s", "/usr/bin/chromium"]
