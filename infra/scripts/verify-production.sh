#!/usr/bin/env sh
set -eu

COMPOSE_FILE=${COMPOSE_FILE:-infra/deployment/compose.production.yaml}
ENV_FILE=${ENV_FILE:-infra/deployment/.env.production}
READY_URL=${READY_URL:-http://127.0.0.1:3001/health/ready}
PUBLIC_READY_URL=${PUBLIC_READY_URL:-}
MAX_ATTEMPTS=${MAX_ATTEMPTS:-30}

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config --quiet

attempt=1
while [ "$attempt" -le "$MAX_ATTEMPTS" ]; do
  if curl --fail --silent --show-error -H 'X-Forwarded-Proto: https' "$READY_URL" >/dev/null; then
    break
  fi
  if [ "$attempt" -eq "$MAX_ATTEMPTS" ]; then
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" logs --tail=150 api worker
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep 2
done

if [ -n "$PUBLIC_READY_URL" ]; then
  curl --fail --silent --show-error "$PUBLIC_READY_URL" >/dev/null
fi

for service in api worker admin edge; do
  container=$(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" ps -q "$service")
  if [ -z "$container" ] || [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]; then
    printf 'Service is not running: %s\n' "$service" >&2
    exit 1
  fi
done

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" ps
