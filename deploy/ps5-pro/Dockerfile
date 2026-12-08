# syntax=docker/dockerfile:1
#
# streetmerchant (unmodified upstream at a pinned commit) + the local PS5 Pro
# patch in patches/. The source is fetched from upstream at build time and
# patched in the image only; a fork, if one is used for CI, only hosts this bundle.
#
# Base image default is upstream's own pin (node 16.18.0 / alpine 3.16), both
# end-of-life. The supported candidate is node:22-alpine3.23 (Node 22 LTS,
# Alpine 3.23; verified to exist on Docker Hub, checked 2026-12-08). Whether the
# candidate builds AND launches upstream's puppeteer 9 / Alpine's current
# chromium is NOT yet verified: ci/ps5-pro-image.yml builds and smoke-tests both
# images. Only change this default after that workflow passes for the candidate.
ARG NODE_IMAGE=node:16.18.0-alpine3.16

FROM ${NODE_IMAGE} AS source

ARG UPSTREAM_URL=https://github.com/jef/streetmerchant.git
ARG UPSTREAM_COMMIT=2d592371d971271e37f6ac0df76f5f8ad3b72d1f

RUN apk add --no-cache git

WORKDIR /src
RUN git init -q . \
  && git remote add origin "${UPSTREAM_URL}" \
  && git fetch -q --depth 1 origin "${UPSTREAM_COMMIT}" \
  && git checkout -q FETCH_HEAD \
  && test "$(git rev-parse HEAD)" = "${UPSTREAM_COMMIT}"

COPY patches/ /patches/
RUN git apply --check /patches/*.patch && git apply /patches/*.patch

FROM ${NODE_IMAGE} AS builder

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

WORKDIR /build

COPY --from=source /src/package.json package.json
COPY --from=source /src/package-lock.json package-lock.json
COPY --from=source /src/tsconfig.json tsconfig.json
RUN npm ci

COPY --from=source /src/src/ src/
COPY --from=source /src/test/ test/
RUN npm run compile
# Unit tests only (functional tests need a browser/network); fails the build.
RUN npx mocha 'build/test/**/test-*.js' --exclude 'build/test/functional/**/test-*.js'
RUN npm prune --production

FROM ${NODE_IMAGE}

ARG UPSTREAM_COMMIT=2d592371d971271e37f6ac0df76f5f8ad3b72d1f
LABEL org.opencontainers.image.source="https://github.com/jef/streetmerchant" \
  org.opencontainers.image.revision="${UPSTREAM_COMMIT}" \
  org.opencontainers.image.description="streetmerchant upstream ${UPSTREAM_COMMIT} + local strict PS5 Pro patch" \
  org.opencontainers.image.licenses="MIT"

RUN apk add --no-cache chromium

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser \
  DOCKER=true

RUN addgroup -S appuser && adduser -S -g appuser appuser \
  && mkdir -p /home/appuser/Downloads /app \
  && chown -R appuser:appuser /home/appuser \
  && chown -R appuser:appuser /app

USER appuser

WORKDIR /app

COPY --from=builder /build/node_modules/ node_modules/
COPY --from=builder /build/build/ build/
COPY --from=source /src/web/ web/
COPY --from=source /src/package.json package.json

ENTRYPOINT ["npm", "run"]
CMD ["start:production"]
