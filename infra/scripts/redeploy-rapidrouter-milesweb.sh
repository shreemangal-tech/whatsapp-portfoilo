#!/usr/bin/env sh
# Run manually on the existing MilesWeb VPS, after fetching the desired branch.
set -eu
cd /opt/whatsapp-portfolio
ENV_FILE=$(docker inspect whatsapp-portfolio-api-1 --format '{{index .Config.Labels "com.docker.compose.project.environment_file"}}' | cut -d ',' -f1)
RAPID_ENV_FILE=/etc/whatsapp-portfolio/.env.rapidrouter.local
OVERRIDE=/etc/whatsapp-portfolio/compose.milesweb.yaml
test -f "$ENV_FILE"
test -f "$RAPID_ENV_FILE"
test -f "$OVERRIDE"
git diff --quiet
git diff --cached --quiet
export APP_RELEASE=$(git rev-parse --short HEAD)
# Avoid stale interactive-shell values overriding the uploaded settings file.
unset AI_PROVIDER RAPIDROUTER_API_KEY RAPIDROUTER_BASE_URL RAPIDROUTER_MODEL
unset RAPIDROUTER_ZDR_CONFIRMED RAPIDROUTER_TRAINING_DISABLED_CONFIRMED RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED
dc() {
  docker compose -p whatsapp-portfolio --env-file "$ENV_FILE" --env-file "$RAPID_ENV_FILE" \
    -f infra/deployment/compose.production.yaml -f "$OVERRIDE" "$@"
}
dc config --quiet
# Validate effective API AND worker settings without printing credentials.
dc config --format json | python3 -c '
import json,sys
c=json.load(sys.stdin)
for service in ("api","worker"):
 e=c["services"][service]["environment"]
 assert e.get("AI_PROVIDER")=="rapidrouter", service+": provider override mismatch"
 assert e.get("RAPIDROUTER_MODEL")=="openai/gpt-oss-120b", service+": model override mismatch"
 assert e.get("RAPIDROUTER_API_KEY"), service+": missing RapidRouter credential"
 assert all(e.get(k)=="true" for k in ("RAPIDROUTER_ZDR_CONFIRMED","RAPIDROUTER_TRAINING_DISABLED_CONFIRMED","RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED")), service+": privacy attestation mismatch"
 print(service+": RapidRouter runtime configuration verified")
'
stamp=$(date +%Y%m%d%H%M%S)
rollback=/etc/whatsapp-portfolio/rollback-rapidrouter-$stamp
umask 077
mkdir "$rollback"
old_release=$(docker exec whatsapp-portfolio-api-1 printenv APP_RELEASE)
old_sha=$(git rev-parse "${old_release}^{commit}")
old_provider=$(docker inspect whatsapp-portfolio-api-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^AI_PROVIDER=//p')
test -n "$old_provider" || old_provider=openrouter
printf 'services:\n' > "$rollback/images.yaml"
for service in api worker admin; do
  image=$(docker inspect "whatsapp-portfolio-$service-1" --format '{{.Image}}')
  tag="whatsapp-portfolio-rollback-$service:$stamp"
  docker image tag "$image" "$tag"
  printf '  %s:\n    image: %s\n' "$service" "$tag" >> "$rollback/images.yaml"
done
# Keep the exact provider overlays and settings used for this release private.
cp "$ENV_FILE" "$rollback/environment.env"
cp "$RAPID_ENV_FILE" "$rollback/rapidrouter.env"
cp "$OVERRIDE" "$rollback/compose.milesweb.yaml"
# Immutable images and the previous source/configuration retain provider settings.
cat > "$rollback/rollback.sh" <<EOF
#!/usr/bin/env sh
set -eu
cd /opt/whatsapp-portfolio
git diff --quiet
git diff --cached --quiet
git switch --detach '$old_sha'
export APP_RELEASE='$old_release'
export AI_PROVIDER='$old_provider'
unset RAPIDROUTER_API_KEY RAPIDROUTER_BASE_URL RAPIDROUTER_MODEL
unset RAPIDROUTER_ZDR_CONFIRMED RAPIDROUTER_TRAINING_DISABLED_CONFIRMED RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED
dc() {
  docker compose -p whatsapp-portfolio --env-file '$rollback/environment.env' --env-file '$rollback/rapidrouter.env' -f infra/deployment/compose.production.yaml -f '$rollback/compose.milesweb.yaml' -f '$rollback/images.yaml' "\$@"
}
dc config --quiet
dc up -d --no-build --no-deps --force-recreate --wait api worker admin
dc run --rm --no-deps edge nginx -t
dc up -d --no-build --no-deps --force-recreate --wait edge
dc exec -T edge nginx -t
dc exec -T edge nginx -s reload
EOF
chmod 700 "$rollback/rollback.sh"
printf 'Rollback retained: sh %s/rollback.sh\n' "$rollback"
dc --profile migration build migrate api worker admin
# Validate rendered edge configuration before changing the running application.
dc run --rm --no-deps edge nginx -t
# Only deploy existing forward migrations. Never reset or remove DB volumes.
dc --profile migration run --rm migrate
dc up -d --no-build --no-deps --force-recreate --wait api worker admin
# Recreate edge to regenerate templates/environment and reload changed routes.
dc up -d --no-build --no-deps --force-recreate --wait edge
dc exec -T edge nginx -t
dc exec -T edge nginx -s reload
for service in api worker; do
  dc exec -T "$service" node -e 'if(process.env.AI_PROVIDER!=="rapidrouter" || !process.env.RAPIDROUTER_API_KEY)process.exit(1); console.log("provider=rapidrouter; credential present; release="+process.env.APP_RELEASE)'
done
dc exec -T api wget -qO- --header='X-Forwarded-Proto: https' http://127.0.0.1:3001/health/ready
dc ps api worker admin edge
printf 'Deployed source: %s\n' "$(git rev-parse HEAD)"
