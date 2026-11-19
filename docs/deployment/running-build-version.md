# Showing the running Admin build

The staff application displays **Running build** with the Admin Docker image's
build-time release identifier. It is not a live GitHub "latest commit" lookup.
A newly pushed commit does not appear until that specific Admin image is built
and deployed. This avoids showing a version that is not actually running.

## Source and security

- The existing `APP_RELEASE` Compose variable is the single release identifier
  used by the API and worker at run time.
- Production Compose passes it to the Admin image as the non-secret
  `NEXT_PUBLIC_APP_RELEASE` Docker build argument. Next.js inlines this public
  value during `next build`, so the browser shows the Admin image's exact build.
- Only a short commit SHA or a sanitized, printable release name appears in the
  UI. No application secrets, GitHub credentials, deployment endpoints, patient
  details, or environment files are exposed.
- If the build revision is missing or invalid, the UI says
  **Running build · Unavailable** instead of guessing an outdated version.
- The indicator is visible in the desktop sidebar, mobile **More** menu, sign-in
  page, and required password-change screen. Platform owners with only three
  mobile destinations can still open **More** to inspect it.

## Portfolio MilesWeb deployment

Before any production update, require a successful GitHub Actions run for the
exact commit, a verified PostgreSQL backup, compatible migrations, and a saved
previous application image. Never recreate or remove the running database or
Redis containers just to display this indicator.

On the portfolio MilesWeb VPS checkout, after a successful pull of the approved `main`
commit, use the actual checked-out SHA rather than a manually copied or stale
`APP_RELEASE` value in an environment file:

```bash
cd /opt/whatsapp-portfolio
ENV_FILE="$(docker inspect whatsapp-portfolio-api-1 --format '{{index .Config.Labels "com.docker.compose.project.environment_file"}}')"
test -f "$ENV_FILE"
export APP_RELEASE="$(git rev-parse --short HEAD)"

dc() {
  docker compose -p whatsapp-portfolio \
    --env-file "$ENV_FILE" \
    -f infra/deployment/compose.production.yaml \
    -f /etc/whatsapp-portfolio/compose.milesweb.yaml \
    "$@"
}

dc config --quiet
# Follow the full approved release runbook for builds, migrations and rollout.
dc build migrate api worker admin
```

After safely deploying the verified build, the sidebar/mobile **Running build**
value must match `git rev-parse --short HEAD` for the source used in the Admin
image. This checks the deployed Admin artifact, not whether the live API or
worker has independently passed operational smoke tests. Verify those
separately under [release runbook](../runbooks/release.md).

**Do not merely restart an old Admin container after pulling Git changes.**
The public revision is frozen into the image at build time and requires building
and deploying a new Admin image to change.
