# Backup and restore

## Policy

Use managed PostgreSQL with encrypted automated backups and point-in-time recovery. A pilot target is a 24-hour maximum RPO from full backups, a shorter provider-supported PITR window, and a 4-hour restore RTO. Restrict backup access to named operators and audit every restore. Test a restore before onboarding a real clinic and quarterly afterward.

Redis is durable queue infrastructure, not the source of truth. Enable provider-appropriate persistence and high availability, but recover missing work from failed/pending PostgreSQL records rather than restoring Redis over a live deployment.

## Backup verification

Confirm automated backups and PITR are enabled, record the latest successful recovery point, and alert on missed backups. For an operator-controlled logical backup, use credentials supplied through the platform secret store:

```text
pg_dump --format=custom --no-owner --no-acl --file=clinic.dump "$DATABASE_URL"
```

Encrypt the resulting artifact using the approved key-management service and store it outside the application host. Never commit dumps or connection strings.

## Restore drill

1. Provision an isolated PostgreSQL database at the supported major version; never restore over production.
2. Restore the managed snapshot/PITR point, or run `pg_restore --no-owner --no-acl --clean --if-exists --dbname "$RESTORE_DATABASE_URL" clinic.dump`.
3. Point a quarantined application deployment at the restored database with outbound workers disabled.
4. Run `pnpm db:deploy`, readiness checks, migration-status checks, and read-only tenant/count validations.
5. Verify encrypted WhatsApp credentials can be decrypted using the matching retained key versions without sending provider messages.
6. Record duration, recovery point, validation evidence, and delete the isolated data through the provider's controlled process after approval.

For a real disaster recovery cutover, freeze writes, select the approved recovery point, restore and validate in isolation, rotate exposed credentials if compromise is suspected, update application secrets/endpoints, then re-enable workers only after database and Redis readiness pass. Reconcile pending/failed database work through the operations API.
