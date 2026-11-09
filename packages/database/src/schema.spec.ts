import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const schemaPath = fileURLToPath(
  new URL('../prisma/schema.prisma', import.meta.url),
);
const schema = readFileSync(schemaPath, 'utf8');
const outboundMigration = readFileSync(
  fileURLToPath(
    new URL(
      '../prisma/migrations/20260822120000_outbound_send_reconciliation/migration.sql',
      import.meta.url,
    ),
  ),
  'utf8',
);
const phoneRegistrationMigration = readFileSync(
  fileURLToPath(
    new URL(
      '../prisma/migrations/20260904120000_whatsapp_phone_registration/migration.sql',
      import.meta.url,
    ),
  ),
  'utf8',
);
const saasFoundationMigration = readFileSync(
  fileURLToPath(
    new URL(
      '../prisma/migrations/20260913120000_saas_roles_billing_foundation/migration.sql',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('database schema invariants', () => {
  it.each([
    'Doctor',
    'DoctorWeeklySchedule',
    'DoctorScheduleBreak',
    'DoctorScheduleException',
    'ClinicOpeningHour',
    'Service',
    'Patient',
    'Appointment',
    'Conversation',
    'Message',
    'ReminderRecord',
    'WebhookEvent',
    'AuditLog',
    'StaffPermission',
    'ClinicSubscription',
    'Payment',
  ])('keeps clinic ownership on %s', (model) => {
    const modelBody = new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`).exec(
      schema,
    )?.[1];
    expect(modelBody, `${model} must exist`).toBeDefined();
    expect(modelBody).toMatch(/clinicId\s+String/);
  });

  it('does not introduce clinical-record fields', () => {
    expect(schema).not.toMatch(
      /\b(diagnosis|symptoms|prescription|clinicalNotes|medicalHistory)\b/i,
    );
  });

  it('does not overwrite acknowledged historical failures as rejected', () => {
    expect(outboundMigration).toMatch(
      /SET "outbound_send_state" = 'REJECTED'[\s\S]*?"status" = 'FAILED'[\s\S]*?"provider_message_id" IS NULL/,
    );
  });

  it('makes legacy connected phones recoverable through Embedded Signup', () => {
    expect(phoneRegistrationMigration).toMatch(
      /SET "connection_status" = 'ERROR',[\s\S]*?"last_error_code" = 'PHONE_REGISTRATION_REQUIRED'[\s\S]*?WHERE "connection_status" = 'CONNECTED'/,
    );
  });

  it('adds the SaaS foundation without prematurely removing legacy ADMIN access', () => {
    expect(schema).toMatch(
      /enum ClinicRole \{[\s\S]*?ADMIN[\s\S]*?RECEPTIONIST[\s\S]*?DOCTOR[\s\S]*?\}/,
    );
    expect(saasFoundationMigration).toMatch(
      /ALTER TYPE "ClinicRole" ADD VALUE IF NOT EXISTS 'DOCTOR'/,
    );
    expect(saasFoundationMigration).not.toMatch(
      /UPDATE\s+"clinic_users"[\s\S]*?SET\s+"role"/i,
    );
  });

  it('enforces tenant-bound staff, doctor, and payment relationships', () => {
    expect(saasFoundationMigration).toMatch(
      /staff_permissions_membership_tenant_fkey[\s\S]*?FOREIGN KEY \("clinic_id", "clinic_user_id"\)/,
    );
    expect(saasFoundationMigration).toMatch(
      /doctors_user_membership_tenant_fkey[\s\S]*?FOREIGN KEY \("clinic_id", "user_id"\)/,
    );
    expect(saasFoundationMigration).toMatch(
      /payments_subscription_tenant_fkey[\s\S]*?FOREIGN KEY \("clinic_id", "subscription_id"\)/,
    );
  });

  it('keeps identity tokens hash-only and offline payments append-only', () => {
    expect(saasFoundationMigration).toMatch(
      /"email_verification_tokens"[\s\S]*?"token_hash" CHAR\(64\) NOT NULL/,
    );
    expect(saasFoundationMigration).not.toMatch(
      /"email_verification_tokens"[\s\S]*?"token"\s+TEXT/,
    );

    const paymentBody = /CREATE TABLE "payments" \(([\s\S]*?)\n\);/.exec(
      saasFoundationMigration,
    )?.[1];
    expect(paymentBody).toBeDefined();
    expect(paymentBody).not.toMatch(/"updated_at"|"deleted_at"/);
  });
});
