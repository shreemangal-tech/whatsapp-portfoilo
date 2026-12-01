import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { authResponseSchema } from '@clinic/contracts';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { PortfolioLeadIntelligenceService } from '../src/portfolio/portfolio-lead-intelligence.service.js';

if (
  !process.env.DATABASE_URL ||
  !new URL(process.env.DATABASE_URL).pathname.endsWith('_test')
)
  throw new Error('Leads tests require an isolated _test database.');
process.env.AUTH_SECRET = 'test-only-auth-secret-at-least-32-characters';

describe('PostgreSQL leads and background analysis', () => {
  let app: INestApplication;
  let db: DatabaseService;
  const clinicIds: string[] = [];
  const userIds: string[] = [];
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
    db = app.get(DatabaseService);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.client.auditLog.deleteMany({
      where: {
        OR: [{ clinicId: { in: clinicIds } }, { actorUserId: { in: userIds } }],
      },
    });
    await db.client.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    await db.client.user.deleteMany({ where: { id: { in: userIds } } });
    clinicIds.length = 0;
    userIds.length = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  async function fixture(enabled = true) {
    const now = new Date();
    const published = new Date(now.getTime() - 30 * 60_000);
    const received = new Date(now.getTime() - 2 * 60_000);
    const business = await db.client.clinic.create({
      data: {
        name: 'Leads integration fixture',
        slug: `lead-${randomUUID()}`,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        businessWorkspace: true,
        portfolioActivatedAt: published,
        entitlementMode: 'LEGACY_FULL_ACCESS',
      },
    });
    clinicIds.push(business.id);
    await db.client.portfolioAssistant.create({
      data: {
        clinicId: business.id,
        welcomeText: 'Fixture greeting',
        fallbackText: '',
        aiEnabled: true,
        leadAnalysisEnabled: enabled,
        updatedAt: published,
      },
    });
    const patient = await db.client.patient.create({
      data: { clinicId: business.id, whatsappE164: '+919000001234' },
    });
    const conversation = await db.client.conversation.create({
      data: {
        clinicId: business.id,
        patientId: patient.id,
        whatsappPhoneNumberId: '123456789',
        lastInboundAt: received,
      },
    });
    const messages = Array.from({ length: 50 }, (_, index) => ({
      id: randomUUID(),
      clinicId: business.id,
      conversationId: conversation.id,
      providerMessageId: `wamid.${randomUUID()}`,
      createdAt: new Date(received.getTime() - 49 + index),
      direction: 'INBOUND' as const,
      senderType: 'PATIENT' as const,
      messageType: 'TEXT' as const,
      status: 'RECEIVED' as const,
      textBody:
        'Please discuss my project requirements. Contact +919000001234.',
    }));
    await db.client.message.createMany({ data: messages });
    const service = () =>
      new PortfolioLeadIntelligenceService(
        db,
        new ConfigService({
          OPENROUTER_API_KEY: 'fixture-key',
          OPENROUTER_MODEL: 'fixture-model',
        }),
      );
    return {
      business,
      patient,
      conversation,
      messages,
      now,
      published,
      received,
      service,
    };
  }
  function model(
    beforeVerification?: () => Promise<void>,
    invalidEvidence = false,
    verdict: unknown = { supported: true },
  ) {
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (typeof init?.body !== 'string')
        throw new Error('Expected model JSON');
      const body = JSON.parse(init.body) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      const verification =
        body.response_format.json_schema.name === 'portfolio_lead_verification';
      const data = JSON.parse(body.messages[1]?.content ?? '{}') as {
        customerMessages: { id: string; text: string }[];
      };
      expect(data.customerMessages.length).toBeLessThanOrEqual(12);
      expect(JSON.stringify(data.customerMessages)).not.toContain(
        '919000001234',
      );
      if (verification) await beforeVerification?.();
      const answer = verification
        ? verdict
        : {
            isLead: true,
            purpose: 'Discuss project',
            summary: 'Customer asked to discuss project requirements.',
            nextAction: 'Ask the customer for project details.',
            urgency: 'UNKNOWN',
            confidence: 0.8,
            evidenceMessageIds: [
              invalidEvidence ? randomUUID() : data.customerMessages.at(-1)?.id,
            ],
          };
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify(answer) },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 10, cost: 0.0001 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  it.each(['unsupported', 'malformed'] as const)(
    'records %s lead verification without mislabeling generation or sending messages',
    async (scenario) => {
      const f = await fixture();
      const fetch = model(
        undefined,
        false,
        scenario === 'unsupported'
          ? { supported: false }
          : { supported: 'invalid' },
      );
      await f.service().reconcile(f.now);
      expect(fetch).toHaveBeenCalledTimes(2);
      await expect(
        db.client.portfolioAiReplyAttempt.findFirstOrThrow({
          where: { clinicId: f.business.id },
        }),
      ).resolves.toMatchObject({
        generationOutcome: 'response_received',
        verificationOutcome: 'response_received',
        replyOutcome:
          scenario === 'unsupported'
            ? 'verification_rejected'
            : 'verification_unusable',
      });
      expect(
        await db.client.portfolioInquiry.count({
          where: { clinicId: f.business.id },
        }),
      ).toBe(0);
      expect(
        await db.client.message.count({
          where: { clinicId: f.business.id, direction: 'OUTBOUND' },
        }),
      ).toBe(0);
    },
  );

  it('coalesces 50 messages, leases concurrent workers and preserves owner edits with an audit', async () => {
    const f = await fixture();
    const existing = await db.client.portfolioInquiry.create({
      data: {
        clinicId: f.business.id,
        customerPhone: f.patient.whatsappE164,
        subject: 'Owner subject',
        status: 'FOLLOW_UP',
        notes: 'Private owner note',
        followUpAt: new Date(f.now.getTime() + 60_000),
      },
    });
    const fetch = model();
    await Promise.all([
      f.service().reconcile(f.now),
      f.service().reconcile(f.now),
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    await f.service().reconcile(f.now);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      await db.client.portfolioInquiry.count({
        where: { clinicId: f.business.id },
      }),
    ).toBe(1);
    expect(
      await db.client.portfolioInquiry.findUniqueOrThrow({
        where: { id: existing.id },
      }),
    ).toMatchObject({
      status: 'FOLLOW_UP',
      notes: 'Private owner note',
      subject: 'Owner subject',
      aiSummary: 'Customer asked to discuss project requirements.',
      conversationId: f.conversation.id,
    });
    expect(
      await db.client.auditLog.count({
        where: { clinicId: f.business.id, action: 'BUSINESS_LEAD_ANALYZED' },
      }),
    ).toBe(1);
    expect(
      await db.client.portfolioAiReplyAttempt.findFirstOrThrow({
        where: { clinicId: f.business.id },
      }),
    ).toMatchObject({
      providerCalls: 2,
      meteredCalls: 2,
      completionTokens: 20,
    });
    expect(
      await db.client.message.count({
        where: { clinicId: f.business.id, direction: 'OUTBOUND' },
      }),
    ).toBe(0);
  });
  it('requires explicit opt-in and never extracts pre-opt-in messages or suspended businesses', async () => {
    const f = await fixture(false);
    const fetch = model();
    await f.service().reconcile(f.now);
    expect(fetch).not.toHaveBeenCalled();
    await db.client.portfolioAssistant.update({
      where: { clinicId: f.business.id },
      data: { leadAnalysisEnabled: true, updatedAt: f.now },
    });
    await f.service().reconcile(f.now);
    expect(fetch).not.toHaveBeenCalled();
    await db.client.portfolioAssistant.update({
      where: { clinicId: f.business.id },
      data: { updatedAt: f.published },
    });
    await db.client.clinic.update({
      where: { id: f.business.id },
      data: { status: 'SUSPENDED' },
    });
    await f.service().reconcile(f.now);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('retains opt-in and active lead after assistant edits during inference', async () => {
    const f = await fixture();
    const before = await db.client.portfolioAssistant.findUniqueOrThrow({
      where: { clinicId: f.business.id },
    });
    const fetch = model(async () => {
      await db.client.portfolioAssistant.update({
        where: { clinicId: f.business.id },
        data: { welcomeText: 'Edited greeting', updatedAt: f.now },
      });
    });
    await f.service().reconcile(f.now);
    expect(fetch).toHaveBeenCalledTimes(2);
    const after = await db.client.portfolioAssistant.findUniqueOrThrow({
      where: { clinicId: f.business.id },
    });
    expect(after.leadAnalysisEnabledAt).toEqual(before.leadAnalysisEnabledAt);
    expect(
      await db.client.portfolioInquiry.count({
        where: {
          clinicId: f.business.id,
          status: { in: ['NEW', 'FOLLOW_UP'] },
        },
      }),
    ).toBe(1);
  });
  it.each([
    'consent',
    'deleted customer',
    'expired lease',
    'closed lead',
  ] as const)(
    'rejects a stale result after %s changes during generation',
    async (change) => {
      const f = await fixture();
      const fetch = model(async () => {
        if (change === 'consent')
          await db.client.portfolioAssistant.update({
            where: { clinicId: f.business.id },
            data: { leadAnalysisEnabled: false },
          });
        if (change === 'deleted customer')
          await db.client.patient.update({
            where: { id: f.patient.id },
            data: { deletedAt: f.now },
          });
        if (change === 'expired lease')
          await db.client.portfolioLeadAnalysisCursor.update({
            where: {
              clinicId_conversationId: {
                clinicId: f.business.id,
                conversationId: f.conversation.id,
              },
            },
            data: { claimedAt: new Date(f.now.getTime() + 1) },
          });
        if (change === 'closed lead')
          await db.client.portfolioInquiry.create({
            data: {
              clinicId: f.business.id,
              customerPhone: f.patient.whatsappE164,
              subject: 'Owner closed case',
              status: 'WON',
              updatedAt: f.now,
            },
          });
      });
      await f.service().reconcile(f.now);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(
        await db.client.portfolioInquiry.count({
          where: {
            clinicId: f.business.id,
            status: { in: ['NEW', 'FOLLOW_UP'] },
          },
        }),
      ).toBe(0);
    },
  );
  it('rejects invented evidence and accounts for a provider error without outbound messages', async () => {
    const f = await fixture();
    const fetch = model(undefined, true);
    await f.service().reconcile(f.now);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      await db.client.portfolioInquiry.count({
        where: { clinicId: f.business.id },
      }),
    ).toBe(0);
    await db.client.portfolioLeadAnalysisCursor.update({
      where: {
        clinicId_conversationId: {
          clinicId: f.business.id,
          conversationId: f.conversation.id,
        },
      },
      data: { claimedAt: null },
    });
    fetch.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    await f.service().reconcile(new Date(f.now.getTime() + 10));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      await db.client.portfolioAiReplyAttempt.count({
        where: { clinicId: f.business.id, finishedAt: { not: null } },
      }),
    ).toBe(2);
    const recovered = model();
    // A restarted worker can reclaim a failed lease after its timeout.
    await f.service().reconcile(new Date(f.now.getTime() + 11 * 60_000));
    expect(recovered).toHaveBeenCalledTimes(2);
    expect(
      await db.client.portfolioInquiry.count({
        where: { clinicId: f.business.id },
      }),
    ).toBe(1);
    expect(
      await db.client.portfolioAiReplyAttempt.count({
        where: { clinicId: f.business.id, finishedAt: { not: null } },
      }),
    ).toBe(3);
  });
  it('caps failed extraction at three durable claims and resets only for newer inbound', async () => {
    const f = await fixture();
    const provider = vi.fn(() =>
      Promise.resolve(new Response('{}', { status: 500 })),
    );
    vi.stubGlobal('fetch', provider);
    for (const minutes of [0, 6, 17, 30, 45])
      await f.service().reconcile(new Date(f.now.getTime() + minutes * 60_000));
    expect(provider).toHaveBeenCalledTimes(3);
    const where = {
      clinicId_conversationId: {
        clinicId: f.business.id,
        conversationId: f.conversation.id,
      },
    };
    expect(
      await db.client.portfolioLeadAnalysisCursor.findUniqueOrThrow({ where }),
    ).toMatchObject({ retryCount: 3, retryWatermark: f.received });
    const newer = new Date(f.now.getTime() + 46 * 60_000);
    await db.client.conversation.update({
      where: { id: f.conversation.id },
      data: { lastInboundAt: newer },
    });
    const previous = f.messages.at(-1);
    if (!previous) throw new Error('Expected source message');
    await db.client.message.create({
      data: {
        ...previous,
        id: randomUUID(),
        providerMessageId: `wamid.${randomUUID()}`,
        createdAt: newer,
        textBody: 'New request for a website.',
      },
    });
    await f.service().reconcile(new Date(newer.getTime() + 60_000));
    expect(provider).toHaveBeenCalledTimes(4);
    expect(
      await db.client.portfolioLeadAnalysisCursor.findUniqueOrThrow({ where }),
    ).toMatchObject({ retryCount: 1, retryWatermark: newer });
  });

  it('pauses background lead calls across restarted workers for fifteen minutes on 402', async () => {
    const f = await fixture();
    const provider = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { message: 'Insufficient credits' } }),
          { status: 402 },
        ),
      ),
    );
    vi.stubGlobal('fetch', provider);
    await f.service().reconcile(f.now);
    expect(provider).toHaveBeenCalledTimes(1);
    const cursor =
      await db.client.portfolioLeadAnalysisCursor.findUniqueOrThrow({
        where: {
          clinicId_conversationId: {
            clinicId: f.business.id,
            conversationId: f.conversation.id,
          },
        },
      });
    expect(cursor.providerBlockedUntil?.getTime()).toBeGreaterThanOrEqual(
      f.now.getTime() + 15 * 60_000,
    );
    await f.service().reconcile(new Date(f.now.getTime() + 10 * 60_000));
    expect(provider).toHaveBeenCalledTimes(1);
    await f.service().reconcile(new Date(f.now.getTime() + 16 * 60_000));
    expect(provider).toHaveBeenCalledTimes(2);
  });

  async function login(
    clinicId: string,
    role: 'OWNER' | 'RECEPTIONIST' | 'PLATFORM_OWNER',
  ) {
    const email = `lead-${randomUUID()}@example.test`;
    const password = 'Fixture-leads-password';
    const user = await db.client.user.create({
      data: {
        name: 'Leads fixture user',
        email,
        emailVerifiedAt: new Date(),
        passwordHash: await new PasswordHasher().hash(password),
        ...(role === 'PLATFORM_OWNER'
          ? { platformRole: 'PLATFORM_OWNER' as const }
          : { memberships: { create: { clinicId, role } } }),
      },
    });
    userIds.push(user.id);
    const result = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return {
      Authorization: `Bearer ${authResponseSchema.parse(result.body).accessToken}`,
      'X-Clinic-Id': clinicId,
    };
  }
  it('enforces HTTP tenant ownership, read-only support and private follow-up persistence', async () => {
    const a = await fixture();
    const b = await fixture();
    const lead = await db.client.portfolioInquiry.create({
      data: {
        clinicId: a.business.id,
        customerPhone: a.patient.whatsappE164,
        subject: 'Tenant A evidence',
        notes: 'private',
      },
    });
    const owner = await login(a.business.id, 'OWNER');
    const other = await login(b.business.id, 'OWNER');
    const staff = await login(a.business.id, 'RECEPTIONIST');
    const support = await login(a.business.id, 'PLATFORM_OWNER');
    const path = `/api/v1/business/current/inquiries/${lead.id}`;
    await request(app.getHttpServer()).get(path).set(other).expect(404);
    await request(app.getHttpServer())
      .get(path)
      .set({ ...owner, 'X-Clinic-Id': b.business.id })
      .expect(403);
    await request(app.getHttpServer())
      .patch(path)
      .set(staff)
      .send({ notes: 'blocked' })
      .expect(403);
    await request(app.getHttpServer()).get(path).set(support).expect(200);
    await request(app.getHttpServer())
      .patch(path)
      .set(support)
      .send({ notes: 'blocked' })
      .expect(403);
    const followUpAt = new Date(Date.now() + 600_000).toISOString();
    await request(app.getHttpServer())
      .patch(path)
      .set(owner)
      .send({ notes: 'Owner follow-up', status: 'FOLLOW_UP', followUpAt })
      .expect(200);
    expect(
      (await request(app.getHttpServer()).get(path).set(owner).expect(200))
        .body,
    ).toMatchObject({
      notes: 'Owner follow-up',
      status: 'FOLLOW_UP',
      followUpAt,
    });
    expect(
      (
        await request(app.getHttpServer())
          .get('/api/v1/business/current/inquiries/stats')
          .set(other)
          .expect(200)
      ).body,
    ).toMatchObject({ active: 0 });
  });
});
