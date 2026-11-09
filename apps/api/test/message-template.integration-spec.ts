import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  authResponseSchema,
  providerMessageOptionSchema,
  providerMessageRefreshSchema,
} from '@clinic/contracts';

import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { CredentialCipher } from '../src/whatsapp/credentials/credential-cipher.js';
import {
  META_HTTP_CLIENT,
  type MetaHttpClient,
  type MetaHttpGetRequest,
  type MetaHttpRequest,
  type MetaHttpResponse,
} from '../src/whatsapp/meta/meta-http-client.js';

if (process.env.DATABASE_URL === undefined) {
  throw new Error('DATABASE_URL is required for template integration tests.');
}
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 37).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION = '1';

class TemplateCatalogHttpClient implements MetaHttpClient {
  readonly requests: (MetaHttpGetRequest | MetaHttpRequest)[] = [];
  responses: MetaHttpResponse[] = [];

  get(input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve(
      this.responses.shift() ?? {
        body: { data: [] },
        headers: {},
        status: 200,
      },
    );
  }

  post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    this.requests.push(input);
    return Promise.resolve(
      this.responses.shift() ?? {
        body: {
          category: 'UTILITY',
          id: 'created-template',
          status: 'PENDING',
        },
        headers: {},
        status: 200,
      },
    );
  }
}

describe('WhatsApp template management', () => {
  let app: INestApplication;
  let database: DatabaseService;
  let http: TemplateCatalogHttpClient;
  let clinicId: string;
  let otherClinicId: string;
  let userId: string;
  let accessToken: string;
  const suffix = randomUUID();

  beforeAll(async () => {
    http = new TemplateCatalogHttpClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(META_HTTP_CLIENT)
      .useValue(http)
      .compile();
    app = moduleRef.createNestApplication();
    configureApplication(app);
    await app.init();
    database = app.get(DatabaseService);
    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordHasher().hash(password);
    const cipher = app.get(CredentialCipher);
    const encryptedAccess = cipher.encrypt('template-provider-access-token');
    const verifyTokenPlaintext = `template-provider-verify-token-${suffix}`;
    const encryptedVerify = cipher.encrypt(verifyTokenPlaintext);
    const created = await database.client.$transaction(async (transaction) => {
      const clinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Template Integration Clinic',
          slug: `templates-${suffix}`,
          timezone: 'UTC',
        },
      });
      const otherClinic = await transaction.clinic.create({
        data: {
          currency: 'USD',
          entitlementMode: 'LEGACY_FULL_ACCESS',
          name: 'Other Template Clinic',
          slug: `templates-other-${suffix}`,
          timezone: 'UTC',
        },
      });
      const user = await transaction.user.create({
        data: {
          email: `template-owner-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          name: 'Template Owner',
          passwordHash,
          platformRole: 'PLATFORM_OWNER',
        },
      });
      await transaction.clinicUser.createMany({
        data: [
          { clinicId: clinic.id, role: 'OWNER', userId: user.id },
          { clinicId: otherClinic.id, role: 'OWNER', userId: user.id },
        ],
      });
      await transaction.whatsAppConnection.create({
        data: {
          accessTokenCiphertext: encryptedAccess.ciphertext,
          clinicId: clinic.id,
          connectionStatus: 'CONNECTED',
          displayPhoneNumber: '+14155550888',
          phoneNumberId: '8' + String(Date.now()),
          provider: 'META',
          tokenKeyVersion: encryptedAccess.keyVersion,
          verifyTokenCiphertext: encryptedVerify.ciphertext,
          verifyTokenHash: cipher.hashLookup(verifyTokenPlaintext),
          wabaId: '7788990011',
        },
      });
      return { clinic, otherClinic, user };
    });
    clinicId = created.clinic.id;
    otherClinicId = created.otherClinic.id;
    userId = created.user.id;
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: created.user.email, password })
      .expect(200);
    accessToken = authResponseSchema.parse(login.body).accessToken;
  });

  afterAll(async () => {
    await database.client.auditLog.deleteMany({
      where: { clinicId: { in: [clinicId, otherClinicId] } },
    });
    await database.client.clinic.deleteMany({
      where: { id: { in: [clinicId, otherClinicId] } },
    });
    await database.client.user.delete({ where: { id: userId } });
    await app.close();
  });

  function api(method: 'get' | 'patch' | 'post', path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);
  }

  it('synchronizes provider status/components without exposing credentials', async () => {
    http.responses.push({
      body: {
        data: [
          {
            category: 'UTILITY',
            components: [
              {
                text: 'Hi {{1}}, your appointment is {{2}}.',
                type: 'BODY',
              },
            ],
            language: 'en_US',
            name: 'appointment_reminder',
            status: 'APPROVED',
          },
          {
            category: 'UTILITY',
            components: [],
            language: 'es',
            name: 'appointment_reminder',
            status: 'PENDING',
          },
        ],
      },
      headers: {},
      status: 200,
    });
    const response = await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
    )
      .send({})
      .expect(201);
    const refreshed = providerMessageRefreshSchema.parse(response.body);
    expect(refreshed.options.length).toBeGreaterThan(0);
    expect(refreshed.templates).toHaveLength(2);
    expect(Number.isNaN(Date.parse(refreshed.synchronizedAt))).toBe(false);
    const synced = await database.client.messageTemplate.findMany({
      orderBy: { languageCode: 'asc' },
      where: { clinicId },
    });
    expect(synced.map(({ approvalStatus }) => approvalStatus)).toEqual([
      'APPROVED',
      'PENDING',
    ]);
    expect(http.requests[0]?.accessToken).toBe(
      'template-provider-access-token',
    );
    expect(http.requests[0]?.url).toContain(
      '/v23.0/7788990011/message_templates?fields=',
    );
    expect(JSON.stringify(response.body)).not.toContain('access-token');
  });

  it('sets up and audits a predefined message option only in the selected clinic WABA', async () => {
    const options = providerMessageOptionSchema
      .array()
      .parse(
        (
          await api(
            'get',
            `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options`,
          ).expect(200)
        ).body,
      );
    const option = options.find(
      ({ languageCode, purpose }) =>
        languageCode === 'en_US' && purpose === 'APPOINTMENT_REMINDER',
    );
    if (option === undefined) throw new Error('Expected reminder option.');
    http.responses.push(
      { body: { data: [] }, headers: {}, status: 200 },
      {
        body: {
          category: 'UTILITY',
          id: 'created-template',
          status: 'PENDING',
        },
        headers: {},
        status: 200,
      },
    );
    const setup = providerMessageOptionSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/${option.id}/setup`,
        )
          .send({})
          .expect(201)
      ).body,
    );
    expect(setup).toMatchObject({
      languageCode: 'en_US',
      purpose: 'APPOINTMENT_REMINDER',
      status: 'WAITING_FOR_META',
    });
    const providerRequest = http.requests.at(-1);
    expect(providerRequest?.url).toContain('/7788990011/message_templates');
    expect(JSON.stringify(providerRequest)).not.toContain(otherClinicId);
    const created = await database.client.messageTemplate.findFirstOrThrow({
      where: { blueprintId: option.id, clinicId },
    });
    expect(
      await database.client.auditLog.findFirst({
        where: {
          action: 'WHATSAPP_TEMPLATE_CREATED',
          clinicId,
          entityId: created.id,
        },
      }),
    ).not.toBeNull();
  });

  it('keeps a pending linked option waiting when Meta still returns PENDING', async () => {
    const pending = await linkedReminder();
    http.responses.push(
      providerCatalogResponse(pending, 'PENDING', blueprintComponents(pending)),
    );

    const refreshed = providerMessageRefreshSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
        )
          .send({})
          .expect(201)
      ).body,
    );

    expect(
      refreshed.options.find(({ id }) => id === pending.blueprintId),
    ).toMatchObject({
      configuredTemplateId: pending.id,
      status: 'WAITING_FOR_META',
    });
  });

  it('promotes a pending linked option to READY from the authoritative refresh response', async () => {
    const pending = await linkedReminder();
    http.responses.push(
      providerCatalogResponse(
        pending,
        'APPROVED',
        blueprintComponents(pending),
      ),
    );

    const response = await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
    )
      .send({})
      .expect(201);
    const serialized = JSON.stringify(response.body);
    const refreshed = providerMessageRefreshSchema.parse(response.body);

    expect(
      refreshed.options.find(({ id }) => id === pending.blueprintId),
    ).toMatchObject({
      configuredTemplateId: pending.id,
      status: 'READY',
    });
    expect(
      refreshed.templates.find(({ id }) => id === pending.id),
    ).toMatchObject({ approvalStatus: 'APPROVED', isActive: true });
    expect(
      await database.client.messageTemplate.findUniqueOrThrow({
        where: { id: pending.id },
      }),
    ).toMatchObject({
      approvalStatus: 'APPROVED',
      blueprintId: pending.blueprintId,
      isActive: true,
    });
    expect(serialized).not.toContain('template-provider-access-token');
    expect(serialized).not.toContain('verify-token');
    expect(http.requests.at(-1)?.url).toContain(
      '/v23.0/7788990011/message_templates?fields=',
    );
  });

  it('retains a linked blueprint across harmless provider component metadata', async () => {
    const linked = await linkedReminder();
    const components: Record<string, unknown>[] = blueprintComponents(
      linked,
    ).map((component) => ({
      ...component,
      example: { body_text: [['Provider review example']] },
      format: 'TEXT',
    }));
    components.push({ buttons: [], type: 'BUTTONS' });
    http.responses.push(
      providerCatalogResponse(linked, 'APPROVED', components),
    );

    const refreshed = providerMessageRefreshSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
        )
          .send({})
          .expect(201)
      ).body,
    );

    expect(
      refreshed.options.find(({ id }) => id === linked.blueprintId),
    ).toMatchObject({ status: 'READY' });
    expect(
      await database.client.messageTemplate.findUniqueOrThrow({
        where: { id: linked.id },
      }),
    ).toMatchObject({
      blueprintId: linked.blueprintId,
      purpose: linked.purpose,
    });
  });

  it('keeps an unsafe linked provider edit assigned but not ready', async () => {
    const linked = await linkedReminder();
    http.responses.push(
      providerCatalogResponse(linked, 'APPROVED', [
        { text: 'Changed provider body with {{1}} only.', type: 'BODY' },
      ]),
    );

    const refreshed = providerMessageRefreshSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
        )
          .send({})
          .expect(201)
      ).body,
    );

    expect(
      refreshed.options.find(({ id }) => id === linked.blueprintId),
    ).toMatchObject({ status: 'NEEDS_ATTENTION' });
    expect(
      await database.client.messageTemplate.findUniqueOrThrow({
        where: { id: linked.id },
      }),
    ).toMatchObject({
      approvalStatus: 'APPROVED',
      blueprintId: linked.blueprintId,
    });
  });

  it('maps a rejected provider state to attention without adopting an unknown template', async () => {
    const linked = await linkedReminder();
    http.responses.push({
      body: {
        data: [
          providerCatalogTemplate(
            linked,
            'REJECTED',
            blueprintComponents(linked),
          ),
          {
            category: 'UTILITY',
            components: [{ text: 'Unrelated utility message.', type: 'BODY' }],
            language: linked.languageCode,
            name: `unknown_utility_${suffix.replaceAll('-', '')}`,
            status: 'APPROVED',
          },
        ],
      },
      headers: {},
      status: 200,
    });

    const refreshed = providerMessageRefreshSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
        )
          .send({})
          .expect(201)
      ).body,
    );

    expect(
      refreshed.options.find(({ id }) => id === linked.blueprintId),
    ).toMatchObject({ status: 'NEEDS_ATTENTION' });
    expect(
      refreshed.templates.find(({ id }) => id === linked.id),
    ).toMatchObject({ approvalStatus: 'REJECTED' });
    expect(
      await database.client.messageTemplate.findFirstOrThrow({
        where: {
          clinicId,
          providerTemplateName: `unknown_utility_${suffix.replaceAll('-', '')}`,
        },
      }),
    ).toMatchObject({ blueprintId: null, purpose: 'UNASSIGNED' });
  });

  it('refreshes only the selected clinic and leaves another tenant untouched', async () => {
    const linked = await linkedReminder();
    const other = await database.client.messageTemplate.create({
      data: {
        approvalStatus: 'PENDING',
        category: 'UTILITY',
        clinicId: otherClinicId,
        componentsJson: [{ text: 'Other tenant template.', type: 'BODY' }],
        isActive: true,
        languageCode: 'en_US',
        parameterMappingJson: [],
        provider: 'META',
        providerTemplateName: `other_tenant_${suffix.replaceAll('-', '')}`,
        purpose: 'UNASSIGNED',
      },
    });
    http.responses.push(
      providerCatalogResponse(linked, 'APPROVED', blueprintComponents(linked)),
    );

    await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
    )
      .send({})
      .expect(201);

    expect(
      await database.client.messageTemplate.findUniqueOrThrow({
        where: { id: other.id },
      }),
    ).toMatchObject({ approvalStatus: 'PENDING', clinicId: otherClinicId });
    expect(http.requests.at(-1)?.url).toContain(
      '/7788990011/message_templates',
    );
  });

  it('rejects an unknown predefined option with a stable domain error', async () => {
    const response = await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/${randomUUID()}/setup`,
    )
      .send({})
      .expect(404);
    expect(response.body).toMatchObject({
      code: 'WHATSAPP_MESSAGE_OPTION_NOT_FOUND',
    });
  });

  it('does not disable local templates when a later provider page is invalid', async () => {
    const before = await database.client.messageTemplate.findMany({
      orderBy: { id: 'asc' },
      select: { approvalStatus: true, blueprintId: true, id: true },
      where: { clinicId },
    });
    http.responses.push(
      {
        body: {
          data: [],
          paging: {
            next: 'https://graph.facebook.com/v23.0/templates-page-2',
          },
        },
        headers: {},
        status: 200,
      },
      { body: { invalid: true }, headers: {}, status: 200 },
    );

    await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
    )
      .send({})
      .expect(502);

    expect(
      await database.client.messageTemplate.findMany({
        orderBy: { id: 'asc' },
        select: { approvalStatus: true, blueprintId: true, id: true },
        where: { clinicId },
      }),
    ).toEqual(before);
  });

  it('marks the connection as needing attention when Meta rejects its credentials', async () => {
    http.responses.push({
      body: {
        error: {
          code: 190,
          message: 'The access token has expired.',
          type: 'OAuthException',
        },
      },
      headers: {},
      status: 401,
    });

    const response = await api(
      'post',
      `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
    )
      .send({})
      .expect(409);

    expect(response.body).toMatchObject({
      code: 'WHATSAPP_CREDENTIAL_UNAVAILABLE',
      message:
        'The saved Meta access token is expired or invalid. Reconnect WhatsApp, then try again.',
    });
    const failedConnection =
      await database.client.whatsAppConnection.findUnique({
        select: {
          connectionStatus: true,
          credentialsStatus: true,
          lastErrorAt: true,
          lastErrorCode: true,
        },
        where: { clinicId },
      });
    expect(failedConnection).toMatchObject({
      connectionStatus: 'ERROR',
      credentialsStatus: 'INVALID',
      lastErrorCode: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    expect(failedConnection?.lastErrorAt).toBeInstanceOf(Date);

    await database.client.whatsAppConnection.update({
      data: {
        connectionStatus: 'CONNECTED',
        credentialsStatus: 'VALIDATED',
        lastErrorAt: null,
        lastErrorCode: null,
      },
      where: { clinicId },
    });
  });

  it('marks provider-removed templates unavailable on the next sync', async () => {
    const localTemplateCount = await database.client.messageTemplate.count({
      where: { clinicId },
    });
    http.responses.push({ body: { data: [] }, headers: {}, status: 200 });
    providerMessageRefreshSchema.parse(
      (
        await api(
          'post',
          `/api/v1/platform/clinics/${clinicId}/whatsapp/message-options/refresh`,
        )
          .send({})
          .expect(201)
      ).body,
    );
    const disabled = await database.client.messageTemplate.count({
      where: { approvalStatus: 'DISABLED', clinicId },
    });
    expect(disabled).toBe(localTemplateCount);
  });

  async function linkedReminder() {
    return database.client.messageTemplate.findFirstOrThrow({
      include: { blueprint: true },
      where: {
        blueprintId: { not: null },
        clinicId,
        purpose: 'APPOINTMENT_REMINDER',
      },
    });
  }

  function blueprintComponents(
    template: Awaited<ReturnType<typeof linkedReminder>>,
  ): Record<string, unknown>[] {
    if (template.blueprint === null)
      throw new Error('Expected linked blueprint.');
    const components: Record<string, unknown>[] = [
      { text: template.blueprint.bodyText, type: 'BODY' },
    ];
    if (template.blueprint.footerText !== null) {
      components.push({ text: template.blueprint.footerText, type: 'FOOTER' });
    }
    return components;
  }

  function providerCatalogTemplate(
    template: Awaited<ReturnType<typeof linkedReminder>>,
    status: string,
    components: Record<string, unknown>[],
  ) {
    if (template.blueprint === null)
      throw new Error('Expected linked blueprint.');
    return {
      category: template.blueprint.category,
      components,
      language: template.languageCode,
      name: template.providerTemplateName,
      status,
    };
  }

  function providerCatalogResponse(
    template: Awaited<ReturnType<typeof linkedReminder>>,
    status: string,
    components: Record<string, unknown>[],
  ): MetaHttpResponse {
    return {
      body: { data: [providerCatalogTemplate(template, status, components)] },
      headers: {},
      status: 200,
    };
  }
});
