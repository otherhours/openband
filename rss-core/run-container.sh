#!/usr/bin/env sh
# Build and run Openband RSS inside a hardened rootless Podman container (loopback-only).
set -eu

IMAGE="${OPENBAND_RSS_IMAGE:-localhost/openband-rss:latest}"
NAME="${OPENBAND_RSS_NAME:-openband-rss-app}"
PORT="${OPENBAND_RSS_PORT:-8788}"
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"

echo "Building ${IMAGE} (isolated container build, zero host npm/node)..."
podman build -t "${IMAGE}" -f "${DIR}/Containerfile" "${DIR}"

podman rm -f "${NAME}" >/dev/null 2>&1 || true

echo "Starting ${NAME} on http://127.0.0.1:${PORT} ..."
podman run -d \
  --name "${NAME}" \
  --cap-drop=ALL \
  --security-opt=no-new-privileges \
  --pids-limit=256 \
  --memory=256m \
  --cpus=1 \
  --read-only \
  --tmpfs /tmp:size=16m,noexec,nosuid \
  -p "127.0.0.1:${PORT}:8788" \
  "${IMAGE}" >/dev/null

echo "Ready: http://127.0.0.1:${PORT}"
echo "Logs:  podman logs -f ${NAME}"
echo "Stop:  podman rm -f ${NAME}"
