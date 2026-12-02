#!/usr/bin/env sh
set -eu

COMPOSE_FILE=${COMPOSE_FILE:-infra/deployment/compose.production.yaml}
ENV_FILE=${ENV_FILE:-infra/deployment/.env.production}
TARGET_REF=${TARGET_REF:-origin/main}

git rev-parse --is-inside-work-tree >/dev/null
old_sha=$(git rev-parse HEAD)
git fetch --prune origin
target_sha=$(git rev-parse "$TARGET_REF")
printf 'Current SHA: %s\nTarget SHA: %s\n' "$old_sha" "$target_sha"
git merge-base --is-ancestor HEAD "$TARGET_REF"
git merge --ff-only "$TARGET_REF"
export APP_RELEASE="$target_sha"

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" build api worker admin migrate
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile migration run --rm migrate
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d --wait --wait-timeout 180 api worker admin edge
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T edge nginx -t
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T edge nginx -s reload

COMPOSE_FILE="$COMPOSE_FILE" ENV_FILE="$ENV_FILE" infra/scripts/verify-production.sh
printf 'Deployed SHA: %s\n' "$(git rev-parse HEAD)"
