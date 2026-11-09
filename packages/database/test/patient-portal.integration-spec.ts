import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error(
    'Portal integration tests require a DATABASE_URL ending in _test.',
  );
}
const client = new Client({ connectionString });
const schema = `pt_${randomUUID().replaceAll('-', '')}`;
const migrations = fileURLToPath(
  new URL('../prisma/migrations/', import.meta.url),
);
const foundation = '20260906120000_patient_portal_token_queue_foundation';
const hash = () => randomBytes(32).toString('hex');
const expiry = new Date(Date.now() + 86_400_000);
const clinicA = randomUUID();
const clinicB = randomUUID();
const doctorA = randomUUID();
const doctorB = randomUUID();
const patientA = randomUUID();
const patientB = randomUUID();
const appointmentA = randomUUID();
const appointmentB = randomUUID();
const queueA = randomUUID();
const queueB = randomUUID();
const grantA = randomUUID();
const sessionA = randomUUID();
const intentA = randomUUID();

// Only test-owned identifiers are interpolated; all row values are parameterized.
async function insert(table: string, values: Record<string, unknown>) {
  if (
    ![table, ...Object.keys(values)].every((name) =>
      /^[a-z_][a-z_0-9]*$/.test(name),
    )
  )
    throw new Error('Invalid test identifier');
  const fields = Object.keys(values)
    .map((name) => `"${name}"`)
    .join(', ');
  const parameters = Object.keys(values)
    .map((_, index) => `$${String(index + 1)}`)
    .join(', ');
  return client.query<Record<string, unknown>>(
    `INSERT INTO "${table}" (${fields}) VALUES (${parameters}) RETURNING *`,
    Object.values(values),
  );
}
const timestamps = () => ({ created_at: new Date(), updated_at: new Date() });
const appointment = (
  id = randomUUID(),
  clinic = clinicA,
  doctor = doctorA,
  patient = patientA,
) => ({
  id,
  clinic_id: clinic,
  doctor_id: doctor,
  patient_id: patient,
  start_at: new Date('2026-11-01T09:00:00Z'),
  end_at: new Date('2026-11-01T09:30:00Z'),
  timezone: 'America/Los_Angeles',
  fee_minor: 5000,
  currency: 'USD',
  source: 'ADMIN',
  booking_reference: randomUUID(),
  ...timestamps(),
});
const queue = (id = randomUUID(), clinic = clinicA, doctor = doctorA) => ({
  id,
  clinic_id: clinic,
  doctor_id: doctor,
  local_date: '2026-11-01',
  timezone: 'America/Los_Angeles',
  starts_at: new Date('2026-11-01T09:00:00Z'),
  ends_at: new Date('2026-11-01T13:00:00Z'),
  ...timestamps(),
});
const grant = (id = randomUUID()) => ({
  id,
  clinic_id: clinicA,
  appointment_id: appointmentA,
  token_hash: hash(),
  expires_at: expiry,
  ...timestamps(),
});
const session = (id = randomUUID()) => ({
  id,
  clinic_id: clinicA,
  appointment_id: appointmentA,
  grant_id: grantA,
  session_token_hash: hash(),
  absolute_expires_at: expiry,
  ...timestamps(),
});
const intent = (id = randomUUID()) => ({
  id,
  clinic_id: clinicA,
  appointment_id: appointmentA,
  portal_session_id: sessionA,
  action: 'CANCEL',
  expires_at: expiry,
});

describe('WP-PT-001 migration and persistence invariants', () => {
  beforeAll(async () => {
    await client.connect();
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    for (const migration of readdirSync(migrations)
      .filter((name) => name < foundation && /^\d/.test(name))
      .sort()) {
      await client.query(
        readFileSync(`${migrations}/${migration}/migration.sql`, 'utf8'),
      );
    }
    for (const [clinic, doctor, patient] of [
      [clinicA, doctorA, patientA],
      [clinicB, doctorB, patientB],
    ]) {
      await insert('clinics', {
        id: clinic,
        name: 'Migration fixture',
        slug: randomUUID(),
        timezone: 'America/Los_Angeles',
        currency: 'USD',
        ...timestamps(),
      });
      await insert('doctors', {
        id: doctor,
        clinic_id: clinic,
        name: 'Migration doctor',
        consultation_fee_minor: 5000,
        currency: 'USD',
        default_slot_duration_minutes: 30,
        ...timestamps(),
      });
      await insert('patients', {
        id: patient,
        clinic_id: clinic,
        whatsapp_e164: '+15555550101',
        ...timestamps(),
      });
    }
    await insert('appointments', appointment(appointmentA));
    await insert(
      'appointments',
      appointment(appointmentB, clinicB, doctorB, patientB),
    );
    await client.query(
      readFileSync(`${migrations}/${foundation}/migration.sql`, 'utf8'),
    );
  }, 30_000);

  afterAll(async () => {
    // Exact random schema created by this suite; never touches public tables.
    await client.query('ROLLBACK');
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });

  it('upgrades legacy doctors and appointments without changing lifecycle, instants, fees or issuing access', async () => {
    const doctors = await client.query('SELECT booking_mode FROM doctors');
    expect(
      doctors.rows.map((row: { booking_mode: string }) => row.booking_mode),
    ).toEqual(['TIME_SLOT', 'TIME_SLOT']);
    const appointments = await client.query(
      'SELECT booking_mode, status, start_at, fee_minor FROM appointments',
    );
    for (const row of appointments.rows) {
      expect(row).toMatchObject({
        booking_mode: 'TIME_SLOT',
        status: 'CONFIRMED',
        fee_minor: 5000,
        start_at: new Date('2026-11-01T09:00:00Z'),
      });
    }
    for (const table of [
      'token_queue_sessions',
      'token_queue_entries',
      'appointment_portal_grants',
    ]) {
      expect(
        (
          await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM ${table}`,
          )
        ).rows[0]?.count,
      ).toBe(0);
    }
    const created = await insert('appointments', appointment());
    expect(created.rows[0]?.booking_mode).toBe('TIME_SLOT');
  });

  it('stores queue boundaries and rejects cross-tenant doctors, duplicate ranges and invalid counters', async () => {
    await insert('token_queue_sessions', queue(queueA));
    await insert('token_queue_sessions', queue(queueB, clinicB, doctorB));
    await expect(
      insert('token_queue_sessions', queue(randomUUID(), clinicA, doctorB)),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(insert('token_queue_sessions', queue())).rejects.toMatchObject(
      { code: '23505' },
    );
    await expect(
      insert('token_queue_sessions', { ...queue(), next_token_number: 0 }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      insert('token_queue_sessions', {
        ...queue(),
        ends_at: new Date('2026-11-01T08:00:00Z'),
      }),
    ).rejects.toMatchObject({ code: '23514' });
    const stored = (
      await client.query<Record<string, unknown>>(
        'SELECT * FROM token_queue_sessions WHERE id = $1',
        [queueA],
      )
    ).rows[0];
    expect(stored).toMatchObject({
      next_token_number: 1,
      status: 'OPEN',
      starts_at: new Date('2026-11-01T09:00:00Z'),
    });
  });

  it('enforces one entry per appointment, unique token numbers, one CURRENT and tenant ownership', async () => {
    const second = randomUUID();
    await insert('appointments', appointment(second));
    const entry = {
      id: randomUUID(),
      clinic_id: clinicA,
      appointment_id: appointmentA,
      queue_session_id: queueA,
      token_number: 1,
      status: 'CURRENT',
      ...timestamps(),
    };
    await insert('token_queue_entries', entry);
    for (const data of [
      { ...entry, id: randomUUID(), token_number: 2 },
      { ...entry, id: randomUUID(), appointment_id: second, status: 'WAITING' },
      { ...entry, id: randomUUID(), appointment_id: second, token_number: 2 },
    ]) {
      await expect(insert('token_queue_entries', data)).rejects.toMatchObject({
        code: '23505',
      });
    }
    for (const data of [
      {
        ...entry,
        id: randomUUID(),
        appointment_id: second,
        queue_session_id: queueB,
        status: 'WAITING',
      },
      {
        ...entry,
        id: randomUUID(),
        appointment_id: appointmentB,
        token_number: 3,
        status: 'WAITING',
      },
    ]) {
      await expect(insert('token_queue_entries', data)).rejects.toMatchObject({
        code: '23503',
      });
    }
    await expect(
      insert('token_queue_entries', {
        ...entry,
        id: randomUUID(),
        appointment_id: second,
        token_number: 0,
      }),
    ).rejects.toMatchObject({ code: '23514' });
    await insert('token_queue_entries', {
      ...entry,
      id: randomUUID(),
      appointment_id: second,
      token_number: 2,
      status: 'CANCELLED',
    });
    await client.query(
      "UPDATE token_queue_entries SET status = 'COMPLETED' WHERE appointment_id = $1",
      [appointmentA],
    );
    await client.query(
      "UPDATE token_queue_entries SET status = 'CURRENT' WHERE appointment_id = $1",
      [second],
    );
  });

  it('enforces hashed unique grants, historical rotation and appointment tenancy', async () => {
    const original = grant(grantA);
    await insert('appointment_portal_grants', original);
    await expect(
      insert('appointment_portal_grants', grant()),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      insert('appointment_portal_grants', {
        ...grant(),
        token_hash: 'raw-token',
      }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      insert('appointment_portal_grants', {
        ...grant(),
        appointment_id: appointmentB,
      }),
    ).rejects.toMatchObject({ code: '23503' });
    await client.query(
      "UPDATE appointment_portal_grants SET status = 'REVOKED', revoked_at = now() WHERE id = $1",
      [grantA],
    );
    await expect(
      insert('appointment_portal_grants', {
        ...grant(),
        token_hash: original.token_hash,
      }),
    ).rejects.toMatchObject({ code: '23505' });
    await insert('appointment_portal_grants', grant());
  });

  it('binds session to the grant clinic and exact appointment and stores only unique hashes', async () => {
    const original = session(sessionA);
    await insert('appointment_portal_sessions', original);
    await expect(
      insert('appointment_portal_sessions', {
        ...session(),
        session_token_hash: original.session_token_hash,
      }),
    ).rejects.toMatchObject({ code: '23505' });
    const sameClinicOtherAppointment = randomUUID();
    await insert('appointments', appointment(sameClinicOtherAppointment));
    for (const data of [
      { ...session(), clinic_id: clinicB },
      { ...session(), appointment_id: sameClinicOtherAppointment },
    ]) {
      await expect(
        insert('appointment_portal_sessions', data),
      ).rejects.toMatchObject({ code: '23503' });
    }
    await expect(
      insert('appointment_portal_sessions', {
        ...session(),
        csrf_token_hash: hash(),
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('enforces challenge session/message tenancy, digest and attempt bounds', async () => {
    const challenge = {
      id: randomUUID(),
      clinic_id: clinicA,
      portal_session_id: sessionA,
      code_digest: hash(),
      expires_at: expiry,
    };
    expect(
      (await insert('appointment_portal_verification_challenges', challenge))
        .rows[0],
    ).toMatchObject({ attempts: 0, status: 'PENDING' });
    await expect(
      insert('appointment_portal_verification_challenges', {
        ...challenge,
        id: randomUUID(),
        clinic_id: clinicB,
      }),
    ).rejects.toMatchObject({ code: '23503' });
    const conversation = randomUUID();
    const message = randomUUID();
    await insert('conversations', {
      id: conversation,
      clinic_id: clinicB,
      patient_id: patientB,
      whatsapp_phone_number_id: 'test',
      ...timestamps(),
    });
    await insert('messages', {
      id: message,
      clinic_id: clinicB,
      conversation_id: conversation,
      direction: 'OUTBOUND',
      sender_type: 'SYSTEM',
      message_type: 'TEMPLATE',
      status: 'QUEUED',
      ...timestamps(),
    });
    await expect(
      insert('appointment_portal_verification_challenges', {
        ...challenge,
        id: randomUUID(),
        message_id: message,
      }),
    ).rejects.toMatchObject({ code: '23503' });
    for (const extra of [
      { attempts: -1 },
      { attempts: 6 },
      { code_digest: '123456' },
      { expires_at: new Date(0) },
    ]) {
      await expect(
        insert('appointment_portal_verification_challenges', {
          ...challenge,
          id: randomUUID(),
          ...extra,
        }),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('binds intents to their exact session appointment and normalized target', async () => {
    await insert('appointment_portal_action_intents', intent(intentA));
    for (const extra of [
      { clinic_id: clinicB },
      { appointment_id: appointmentB },
    ]) {
      await expect(
        insert('appointment_portal_action_intents', { ...intent(), ...extra }),
      ).rejects.toMatchObject({ code: '23503' });
    }
    for (const extra of [
      { action: 'RESCHEDULE' },
      { target_start_at: new Date() },
      { action: 'RESCHEDULE', target_booking_mode: 'TOKEN_QUEUE' },
    ]) {
      await expect(
        insert('appointment_portal_action_intents', { ...intent(), ...extra }),
      ).rejects.toMatchObject({ code: '23514' });
    }
    await expect(
      insert('appointment_portal_action_intents', {
        ...intent(),
        action: 'RESCHEDULE',
        target_booking_mode: 'TOKEN_QUEUE',
        target_queue_session_id: queueB,
      }),
    ).rejects.toMatchObject({ code: '23503' });
    await insert('appointment_portal_action_intents', {
      ...intent(),
      action: 'RESCHEDULE',
      target_booking_mode: 'TIME_SLOT',
      target_start_at: new Date(),
    });
    await insert('appointment_portal_action_intents', {
      ...intent(),
      action: 'RESCHEDULE',
      target_booking_mode: 'TOKEN_QUEUE',
      target_queue_session_id: queueA,
    });
  });

  it('scopes idempotency keys and outcomes to the session and intent', async () => {
    const result = {
      id: randomUUID(),
      clinic_id: clinicA,
      portal_session_id: sessionA,
      intent_id: intentA,
      idempotency_key: randomUUID(),
      request_digest: hash(),
      result_json: { action: 'CANCEL', status: 'CANCELLED' },
      expires_at: expiry,
    };
    await insert('appointment_portal_idempotency_results', result);
    await expect(
      insert('appointment_portal_idempotency_results', {
        ...result,
        id: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      insert('appointment_portal_idempotency_results', {
        ...result,
        id: randomUUID(),
        clinic_id: clinicB,
        idempotency_key: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: '23503' });
    const otherSession = randomUUID();
    const otherIntent = randomUUID();
    await insert('appointment_portal_sessions', session(otherSession));
    await insert('appointment_portal_action_intents', {
      ...intent(otherIntent),
      portal_session_id: otherSession,
    });
    await expect(
      insert('appointment_portal_idempotency_results', {
        ...result,
        id: randomUUID(),
        portal_session_id: otherSession,
      }),
    ).rejects.toMatchObject({ code: '23503' });
    await insert('appointment_portal_idempotency_results', {
      ...result,
      id: randomUUID(),
      portal_session_id: otherSession,
      intent_id: otherIntent,
    });
  });
});
