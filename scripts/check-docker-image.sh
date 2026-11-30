#!/bin/sh
# Starts the Docker image the way compose.yaml does, without Tailscale, and checks who gets in.
#   scripts/check-docker-image.sh places-weve-been
# With "firebase", checks an image built for the Firebase backend instead, started the way Cloud Run
# does: no network, so it has to turn away anyone who isn't signed in before it asks Firebase anything.
#   scripts/check-docker-image.sh places-weve-been-firebase firebase
set -eu
image=$1
kind=${2:-self-hosted}
name="places-check-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1; docker volume rm "$name" >/dev/null 2>&1 || true' EXIT

start() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" --network none --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true --init \
    -v "$name:/data" -e EDITORS=ana@example.com "$@" "$image" >/dev/null
  for _ in $(seq 1 30); do
    [ "$(status /)" = 000 ] || return 0
    sleep 1
  done
  docker logs "$name"
  echo "The site never started." && exit 1
}
# The status for a path, signed in as someone or (without a second argument) not
status() {
  docker exec -e WHO="${2:-}" -e AT="http://127.0.0.1:4321$1" "$name" node -e '
    const headers = process.env.WHO ? { "tailscale-user-login": process.env.WHO } : {};
    // Redirects are an answer too (Firebase sends pages to /login), so we do not follow them
    fetch(process.env.AT, { headers, redirect: "manual" }).then((r) => console.log(r.status === 302 ? `302 ${r.headers.get("location")}` : r.status), () => console.log("000"))' 2>/dev/null || echo 000
}
expect() {
  got=$(status "$2" "${3:-}")
  [ "$got" = "$1" ] || { docker logs "$name"; echo "Expected $1 for $2 as ${3:-a stranger}, got $got"; exit 1; }
  echo "ok: $1 for $2 as ${3:-a stranger}"
}

if [ "$kind" = firebase ]; then
  # The editor's list comes from the environment until the Allowlist has anyone
  for host in 127.0.0.1 0.0.0.0; do
    start -e FIREBASE_FIRST_EDITOR=ana@example.com -e HOST=$host
    expect "302 /login" /
    expect "302 /login?next=%2Ftrips%2Fjeju-island-2025" /trips/jeju-island-2025
    expect 403 /photos/anything/full
    expect 403 /admin/api/trips
    expect 200 /login
    # Not even a Tailscale name gets anyone in
    expect "302 /login" / gran@example.com
  done
  # No Firebase package for the browser is left in the image, and no key or credentials file is
  docker run --rm --entrypoint sh "$image" -c 'test ! -d node_modules/firebase && test -d node_modules/firebase-admin && test -z "$(find / -xdev \( -name "*service-account*.json" -o -name ".env" -o -name "application_default_credentials.json" \) 2>/dev/null)"'
  echo "ok: firebase-admin only, no credentials in the image"
  [ "$(docker exec "$name" id -u)" != 0 ] || { echo "FAIL: the site runs as root"; exit 1; }
  echo "ok: not running as root"
  exit 0
fi

start -e AUTH=tailscale
expect 403 /
expect 200 / gran@example.com
expect 403 /admin gran@example.com
expect 404 /nowhere gran@example.com
expect 404 /trips/nowhere gran@example.com
expect 404 /refused gran@example.com
expect 403 /nowhere
expect 403 /refused
expect 200 /admin ana@example.com
expect 200 /admin/api/trips ana@example.com
docker run --rm --network none --tmpfs /backups:mode=1777 -v "$name:/data:ro" -e BACKUP_DIR=/backups "$image" node dist-node/tools/backup.mjs

start -e AUTH=
expect 503 / ana@example.com
start -e AUTH=tailscale -e HOST=0.0.0.0
expect 503 /admin ana@example.com
[ "$(docker exec "$name" id -u)" != 0 ] || { echo "FAIL: the site runs as root"; exit 1; }
echo "ok: not running as root"
