import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { whatsappConnectionSchema } from '@clinic/contracts';
import { MessagingProviderError } from '@clinic/whatsapp';
import { AuthSessionService } from '../src/identity/auth-session.service.js';
import { AuthRateLimiter } from '../src/identity/auth-rate-limiter.js';
import { createFirebaseApplication } from '../src/app.js';
import { FirebaseWhatsAppConnectionService } from '../src/whatsapp/connection.service.js';
import { WhatsAppCredentialVault } from '../src/whatsapp/credential-vault.js';
import { whatsAppLookupKey } from '../src/whatsapp/connection-records.js';
import {
  db,
  secondDb,
  access,
  secondAccess,
  authProvider,
  vault,
  fixture,
  input,
  service,
  ref,
  stored,
  edit,
  audits,
  at,
} from './helpers/whatsapp-fixture.js';

describe('native encrypted WhatsApp connections', () => {
  it('returns a real unconfigured state and fails storage closed without a key', async () => {
    const c = await fixture(),
      svc = service(null, null);
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      configured: false,
      ready: false,
      id: null,
      templateCount: 0,
      readinessReasons: ['CREDENTIALS_NOT_STORED'],
    });
    await expect(svc.save(c.actor, c.clinicId, input())).rejects.toMatchObject({
      status: 503,
      code: 'WHATSAPP_ENCRYPTION_NOT_CONFIGURED',
    });
    expect((await ref(c).get()).exists).toBe(false);
    expect((await audits(c)).size).toBe(0);
  });
  it('atomically stores encrypted credentials, scoped claims and redacted audit/DTO', async () => {
    const c = await fixture(),
      data = input(),
      svc = service();
    const result = whatsappConnectionSchema.parse(
        await svc.save(c.actor, c.clinicId, data),
      ),
      row = await stored(c);
    expect(result).toMatchObject({
      configured: true,
      ready: false,
      connectionStatus: 'PENDING',
      phoneRegistrationStatus: 'NOT_REGISTERED',
    });
    expect(vault.open(c.clinicId, row.id, row)).toEqual({
      accessToken: data.accessToken,
      verifyToken: data.verifyToken,
      registrationPin: null,
    });
    for (const kind of ['Phone', 'Verify']) {
      const digest = whatsAppLookupKey(
        kind === 'Phone' ? data.phoneNumberId : data.verifyToken,
      );
      expect(
        (await db.doc(`whatsapp${kind}Claims/${digest}`).get()).data(),
      ).toMatchObject({ clinicId: c.clinicId, connectionId: row.id });
    }
    const audit = await audits(c),
      output = JSON.stringify([result, audit.docs.map((doc) => doc.data())]);
    expect(audit.size).toBe(1);
    for (const hidden of [
      data.accessToken,
      data.verifyToken,
      row.accessTokenCiphertext,
      row.verifyTokenCiphertext,
      row.verifyTokenHash,
    ])
      expect(output).not.toContain(hidden);
  });
  it('competing clinics across independent clients retain one phone owner without orphan claims', async () => {
    const a = await fixture(),
      b = await fixture(),
      phoneNumberId = input().phoneNumberId;
    const first = service(),
      second = new FirebaseWhatsAppConnectionService(
        secondDb,
        secondAccess,
        vault,
        null,
      );
    const attempts = Array.from({ length: 12 }, (_, i) => {
      const c = i % 2 ? a : b,
        data = input({ phoneNumberId });
      return {
        c,
        data,
        promise: (i % 2 ? first : second).save(c.actor, c.clinicId, data),
      };
    });
    const results = await Promise.allSettled(
      attempts.map((attempt) => attempt.promise),
    );
    const successes = attempts.filter(
      (_, i) => results[i]?.status === 'fulfilled',
    );
    expect(successes.length).toBe(6);
    expect(new Set(successes.map((attempt) => attempt.c.clinicId)).size).toBe(
      1,
    );
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject({
          code: 'WHATSAPP_CONNECTION_CONFLICT',
        });
    const loser = successes[0]?.c.clinicId === a.clinicId ? b : a;
    expect((await ref(loser).get()).exists).toBe(false);
    expect((await audits(loser)).size).toBe(0);
    const owned = await db
      .collection('whatsappVerifyClaims')
      .where('clinicId', 'in', [a.clinicId, b.clinicId])
      .get();
    expect(owned.size).toBe(1);
  });
  it('verify-token collision leaves an existing connection and both old claims unchanged', async () => {
    const a = await fixture(),
      b = await fixture(),
      dataA = input(),
      dataB = input(),
      svc = service();
    await svc.save(a.actor, a.clinicId, dataA);
    await svc.save(b.actor, b.clinicId, dataB);
    const before = await stored(b);
    await expect(
      svc.save(b.actor, b.clinicId, input({ verifyToken: dataA.verifyToken })),
    ).rejects.toMatchObject({ code: 'WHATSAPP_CONNECTION_CONFLICT' });
    expect(await stored(b)).toEqual(before);
    expect((await audits(b)).size).toBe(1);
    expect(
      (
        await db
          .doc('whatsappPhoneClaims/' + whatsAppLookupKey(dataB.phoneNumberId))
          .get()
      ).data()?.clinicId,
    ).toBe(b.clinicId);
  });
  it('replacement preserves ID, atomically releases old claims and resets provider assertions', async () => {
    const a = await fixture(),
      b = await fixture(),
      one = input(),
      two = input(),
      svc = service();
    const initial = await svc.save(a.actor, a.clinicId, one);
    await edit(a, {
      callbackVerifiedAt: at(),
      subscriptionStatus: 'SUBSCRIBED',
      phoneRegistrationStatus: 'REGISTERED',
      connectionStatus: 'CONNECTED',
    });
    const updated = await svc.save(a.actor, a.clinicId, two);
    expect(updated.id).toBe(initial.id);
    expect(updated).toMatchObject({
      ready: false,
      connectionStatus: 'PENDING',
      callbackVerifiedAt: null,
      subscriptionStatus: 'NOT_CONFIGURED',
      phoneRegistrationStatus: 'NOT_REGISTERED',
    });
    await expect(svc.save(b.actor, b.clinicId, one)).resolves.toMatchObject({
      phoneNumberId: one.phoneNumberId,
    });
    expect((await audits(a)).size).toBe(2);
  });
  it('missing owned claims fail closed before any mutation or provider call', async () => {
    const c = await fixture(),
      data = input(),
      validateConnection = vi.fn(),
      svc = service({ validateConnection });
    await svc.save(c.actor, c.clinicId, data);
    await db
      .doc('whatsappPhoneClaims/' + whatsAppLookupKey(data.phoneNumberId))
      .delete();
    const before = await stored(c);
    for (const run of [
      () => svc.get(c.actor, c.clinicId),
      () => svc.save(c.actor, c.clinicId, input()),
      () => svc.validate(c.actor, c.clinicId),
      () => svc.rotate(c.actor, c.clinicId),
    ])
      await expect(run()).rejects.toMatchObject({
        code: 'WHATSAPP_CONNECTION_INCONSISTENT',
      });
    expect(validateConnection).not.toHaveBeenCalled();
    expect(await stored(c)).toEqual(before);
  });
  it('tenant, role, clinic state and current plan are enforced for reads and writes', async () => {
    const owner = await fixture(),
      reception = await fixture('RECEPTIONIST'),
      doctor = await fixture('DOCTOR'),
      svc = service();
    for (const c of [reception, doctor])
      await expect(
        svc.save(c.actor, c.clinicId, input()),
      ).rejects.toMatchObject({ status: 403 });
    await expect(
      svc.get(owner.actor, reception.clinicId),
    ).rejects.toMatchObject({ status: 403 });
    await db.doc(`clinics/${owner.clinicId}`).update({ status: 'SUSPENDED' });
    await expect(
      svc.save(owner.actor, owner.clinicId, input()),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .doc(`clinics/${owner.clinicId}`)
      .update({ status: 'ACTIVE', entitlementMode: 'RESTRICTED' });
    await expect(svc.get(owner.actor, owner.clinicId)).rejects.toMatchObject({
      status: 403,
    });
  });
  it('strict input rejects caller identity, registration, readiness and clinical fields', async () => {
    const c = await fixture(),
      svc = service();
    for (const field of [
      'clinicId',
      'id',
      'ready',
      'connectionStatus',
      'phoneRegistrationStatus',
      'diagnosis',
      'tokenKeyVersion',
    ])
      await expect(
        svc.save(c.actor, c.clinicId, input({ [field]: 'injected' })),
      ).rejects.toMatchObject({ status: 400 });
    await expect(
      svc.validate(c.actor, c.clinicId, { clinicId: randomUUID() }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await ref(c).get()).exists).toBe(false);
  });
  it('revocation between authorization and save commit rolls back connection, claims and audit', async () => {
    const c = await fixture(),
      data = input(),
      original = access.clinic.bind(access);
    const spy = vi
      .spyOn(access, 'clinic')
      .mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        await db
          .doc(`clinics/${c.clinicId}/members/${c.uid}`)
          .update({ status: 'DISABLED' });
        return result;
      });
    try {
      await expect(
        service().save(c.actor, c.clinicId, data),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      spy.mockRestore();
    }
    expect((await ref(c).get()).exists).toBe(false);
    expect((await audits(c)).size).toBe(0);
    expect(
      (
        await db
          .doc('whatsappPhoneClaims/' + whatsAppLookupKey(data.phoneNumberId))
          .get()
      ).exists,
    ).toBe(false);
  });
  it('validates exact stored assets once outside commits and keeps manual setup pending', async () => {
    const c = await fixture(),
      data = input(),
      validateConnection = vi.fn().mockResolvedValue({
        businessAccountName: 'Provider verified name',
        displayPhoneNumber: '+14155550101',
      });
    const svc = service({ validateConnection });
    await svc.save(c.actor, c.clinicId, data);
    const result = await svc.validate(c.actor, c.clinicId);
    expect(validateConnection).toHaveBeenCalledTimes(1);
    expect(validateConnection).toHaveBeenCalledWith({
      accessToken: data.accessToken,
      businessAccountId: data.wabaId,
      phoneNumberId: data.phoneNumberId,
    });
    expect(result).toMatchObject({
      ready: false,
      connectionStatus: 'PENDING',
      credentialsStatus: 'VALIDATED',
      assetsStatus: 'VALIDATED',
      businessAccountName: 'Provider verified name',
    });
    expect(result.readinessReasons).not.toContain('CREDENTIALS_NOT_VALIDATED');
  });
  it('stale successful validation cannot overwrite a concurrent replacement', async () => {
    const c = await fixture(),
      next = input();
    const validateConnection = vi.fn().mockImplementation(async () => {
      await svc.save(c.actor, c.clinicId, next);
      return {};
    });
    const svc = service({ validateConnection });
    await svc.save(c.actor, c.clinicId, input());
    await expect(svc.validate(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_CONNECTION_CHANGED',
    });
    expect(validateConnection).toHaveBeenCalledTimes(1);
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      phoneNumberId: next.phoneNumberId,
      credentialsStatus: 'STORED',
    });
    expect((await audits(c)).size).toBe(2);
  });
  it('stale failed validation cannot mark replacement credentials invalid', async () => {
    const c = await fixture(),
      next = input();
    const svc: FirebaseWhatsAppConnectionService = service({
      validateConnection: async () => {
        await svc.save(c.actor, c.clinicId, next);
        throw new Error('private-provider-error');
      },
    });
    await svc.save(c.actor, c.clinicId, input());
    await expect(svc.validate(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_CONNECTION_CHANGED',
    });
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      connectionStatus: 'PENDING',
      credentialsStatus: 'STORED',
      lastErrorCode: null,
    });
  });
  it('revocation during provider validation prevents credential and audit writes', async () => {
    const c = await fixture();
    const svc = service({
      validateConnection: async () => {
        await db
          .doc(`clinics/${c.clinicId}/members/${c.uid}`)
          .update({ status: 'DISABLED' });
        return {};
      },
    });
    await svc.save(c.actor, c.clinicId, input());
    const before = await stored(c);
    await expect(svc.validate(c.actor, c.clinicId)).rejects.toMatchObject({
      status: 403,
    });
    expect(await stored(c)).toEqual(before);
    expect((await audits(c)).size).toBe(1);
  });
  it('provider failure persists sanitized failure state and never exposes private details', async () => {
    const c = await fixture();
    const svc = service({
      validateConnection: () =>
        Promise.reject(
          new MessagingProviderError(
            'PROVIDER_AUTHENTICATION_FAILED',
            'private-secret-provider-message',
            false,
            { providerMessage: 'private-token' },
          ),
        ),
    });
    await svc.save(c.actor, c.clinicId, input());
    await expect(svc.validate(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
    });
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      ready: false,
      credentialsStatus: 'INVALID',
      assetsStatus: 'INVALID',
      connectionStatus: 'ERROR',
      lastErrorCode: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    expect(
      JSON.stringify((await audits(c)).docs.map((d) => d.data())),
    ).not.toContain('private-');
  });
  it('rejected replacement token preserves the previous encrypted state and audit count', async () => {
    const c = await fixture(),
      svc = service({
        validateConnection: () =>
          Promise.reject(new Error('rejected-private-token')),
      });
    await svc.save(c.actor, c.clinicId, input());
    const before = await stored(c);
    await expect(
      svc.updateAccessToken(c.actor, c.clinicId, {
        accessToken: 'new-synthetic-rejected-token',
      }),
    ).rejects.toMatchObject({ code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED' });
    expect(await stored(c)).toEqual(before);
    expect((await audits(c)).size).toBe(1);
  });
  it('successful token replacement preserves webhook and PIN secrets while resealing with the current key', async () => {
    const c = await fixture(),
      data = input();
    await service().save(c.actor, c.clinicId, data);
    const before = await stored(c),
      credentials = {
        ...vault.open(c.clinicId, before.id, before),
        registrationPin: '123456',
      };
    await edit(c, {
      ...vault.seal(c.clinicId, before.id, credentials),
      callbackVerifiedAt: at(),
      phoneRegistrationStatus: 'REGISTERED',
      subscriptionStatus: 'SUBSCRIBED',
    });
    const nextVault = new WhatsAppCredentialVault(2, 'b'.repeat(64), {
      '1': 'a'.repeat(64),
    });
    const validateConnection = vi.fn().mockResolvedValue({}),
      svc = service({ validateConnection }, nextVault);
    const token = 'replacement-synthetic-access-token';
    expect(
      await svc.updateAccessToken(c.actor, c.clinicId, { accessToken: token }),
    ).toMatchObject({ ready: true, connectionStatus: 'CONNECTED' });
    const row = await stored(c);
    expect(row.tokenKeyVersion).toBe(2);
    expect(nextVault.open(c.clinicId, row.id, row)).toEqual({
      ...credentials,
      accessToken: token,
    });
    expect(row.verifyTokenHash).toBe(before.verifyTokenHash);
  });
  it('rotates all credentials atomically, is idempotent and fails safely when an old key is missing', async () => {
    const c = await fixture();
    await service().save(c.actor, c.clinicId, input());
    const before = await stored(c);
    await expect(
      service(null, new WhatsAppCredentialVault(2, 'b'.repeat(64))).rotate(
        c.actor,
        c.clinicId,
      ),
    ).rejects.toMatchObject({ code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED' });
    expect(await stored(c)).toEqual(before);
    const next = new WhatsAppCredentialVault(2, 'b'.repeat(64), {
        '1': 'a'.repeat(64),
      }),
      svc = service(null, next);
    await svc.rotate(c.actor, c.clinicId);
    const after = await stored(c);
    expect(next.open(c.clinicId, after.id, after)).toEqual(
      vault.open(c.clinicId, before.id, before),
    );
    await svc.rotate(c.actor, c.clinicId);
    expect(await stored(c)).toEqual(after);
    expect((await audits(c)).size).toBe(2);
  });
  it('template statistics require a published catalogue for the current provider account', async () => {
    const c = await fixture(),
      other = await fixture(),
      svc = new FirebaseWhatsAppConnectionService(
        db,
        access,
        vault,
        null,
        undefined,
        '123456789',
      );
    await svc.save(c.actor, c.clinicId, input());
    for (const [clinicId, approvalStatus, updatedAt] of [
      [c.clinicId, 'APPROVED', '2026-10-18T10:00:00.000Z'],
      [c.clinicId, 'PENDING', '2026-10-18T11:00:00.000Z'],
      [other.clinicId, 'APPROVED', '2026-10-18T12:00:00.000Z'],
    ] as const) {
      const template = db
        .collection(`clinics/${clinicId}/messageTemplates`)
        .doc();
      await template.create({
        id: template.id,
        clinicId,
        approvalStatus,
        updatedAt,
      });
    }
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      templateCount: 0,
      approvedTemplateCount: 0,
      lastTemplateSyncAt: null,
    });
    const row = await stored(c),
      catalogue = db.doc(`clinics/${c.clinicId}/templateCatalogue/main`);
    await catalogue.create({
      clinicId: c.clinicId,
      providerAppId: '123456789',
      wabaId: row.wabaId,
      activeSnapshot: randomUUID(),
      refreshJobId: null,
      trusted: true,
      count: 2,
      approvedCount: 1,
      synchronizedAt: '2026-10-18T11:00:00.000Z',
    });
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      templateCount: 2,
      approvedTemplateCount: 1,
      lastTemplateSyncAt: '2026-10-18T11:00:00.000Z',
    });
    await catalogue.update({ trusted: false, refreshJobId: randomUUID() });
    expect(await svc.get(c.actor, c.clinicId)).toMatchObject({
      templateCount: 2,
      approvedTemplateCount: 0,
    });
    expect(await svc.save(c.actor, c.clinicId, input())).toMatchObject({
      templateCount: 0,
      approvedTemplateCount: 0,
      lastTemplateSyncAt: null,
    });
  });
  it('corrupt tenant records and authenticated ciphertext fail closed without leaking secrets', async () => {
    const c = await fixture(),
      svc = service({ validateConnection: () => Promise.resolve({}) });
    await svc.save(c.actor, c.clinicId, input());
    const before = await stored(c);
    await edit(c, { accessTokenCiphertext: before.verifyTokenCiphertext });
    await expect(svc.validate(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_CREDENTIAL_VALIDATION_FAILED',
    });
    expect((await stored(c)).lastErrorCode).toBe(
      'CREDENTIAL_DECRYPTION_FAILED',
    );
    await edit(c, { clinicId: randomUUID() });
    await expect(svc.get(c.actor, c.clinicId)).rejects.toMatchObject({
      code: 'WHATSAPP_CONNECTION_INCONSISTENT',
    });
  });
  it('HTTP contracts enforce authentication and strict data without fabricating provider validation', async () => {
    const c = await fixture(),
      svc = service(),
      app = createFirebaseApplication({
        access,
        whatsAppConnection: svc,
        sessions: new AuthSessionService(db, authProvider),
        rateLimiter: new AuthRateLimiter(db),
        allowedOrigins: ['http://localhost:3000'],
        secureCookies: false,
        readiness: () => Promise.resolve(),
      });
    const headers = {
        authorization: `Bearer ${c.token}`,
        'x-clinic-id': c.clinicId,
      },
      base = '/api/v1/whatsapp/connection';
    expect((await request(app).get(base)).status).toBe(401);
    expect((await request(app).get(base).set(headers)).body).toMatchObject({
      configured: false,
    });
    const saved = await request(app).post(base).set(headers).send(input());
    expect(saved.status).toBe(201);
    whatsappConnectionSchema.parse(saved.body);
    const validation = await request(app)
      .post(base + '/validate')
      .set(headers)
      .send({});
    expect(validation.status).toBe(503);
    expect(validation.body).toMatchObject({
      code: 'WHATSAPP_PROVIDER_NOT_CONFIGURED',
    });
    expect(
      (
        await request(app)
          .post(base + '/rotate-credentials')
          .set(headers)
          .send({})
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(base + '/access-token')
          .set(headers)
          .send({ accessToken: 'synthetic-token-long', clinicId: randomUUID() })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(base + '/subscribe')
          .set(headers)
          .send({})
      ).status,
    ).toBe(503);
  });
});
