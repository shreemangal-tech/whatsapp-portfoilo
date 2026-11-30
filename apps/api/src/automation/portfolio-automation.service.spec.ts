import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@clinic/database';
import type * as AiBudgetModule from '../portfolio/portfolio-ai-budget.js';
vi.mock('../portfolio/portfolio-ai-budget.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AiBudgetModule>()),
  reservePortfolioAiAttempt: vi.fn().mockResolvedValue('preview-attempt'),
  finishPortfolioAiAttempt: vi.fn().mockResolvedValue(undefined),
}));
import {
  defaultBusinessAssistantText,
  type BusinessAssistantPreviewResponse,
  type BusinessInquiryPreviewStage,
  type BookingPreview,
} from '@clinic/contracts';
import { PortfolioAssistantService } from '../portfolio/portfolio-assistant.service.js';
import { PortfolioAutomationService } from './portfolio-automation.service.js';

const clinicId = 'a66c1172-46d1-42ba-a173-10407f9c44e3';
const bookingId = '84d0150a-359f-40ac-91c4-154937e6c287';
const customerMeeting = {
  id: bookingId,
  meetingTypeId: '9c67d993-332d-465d-85ae-9494e96bc983',
  status: 'CONFIRMED',
  startsAt: new Date('2099-12-01T10:00:00.000Z'),
  endsAt: new Date('2099-12-01T10:30:00.000Z'),
};
const typeId = '9c67d993-332d-465d-85ae-9494e96bc983';
const conversation = {
  clinicId,
  id: 'b66c1172-46d1-42ba-a173-10407f9c44e4',
  patientId: 'c66c1172-46d1-42ba-a173-10407f9c44e5',
  botState: 'IDLE',
  botContextJson: {},
  mode: 'BOT' as const,
};
const now = new Date('2026-11-10T10:00:00.000Z');
const policy = {
  businessId: clinicId,
  mode: 'INSTANT',
  timezone: 'Asia/Kolkata',
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeMinutes: 60,
  maximumAdvanceDays: 60,
  meetingTypes: [
    { id: typeId, name: 'Consultation', durationMinutes: 30, active: true },
  ],
  weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    windows: [{ startMinute: 540, endMinute: 1020 }],
    breaks: [],
  })),
  closedDates: [],
  updatedAt: now.toISOString(),
};

const setup = () => {
  // Exercise the same AI-enabled workflow branch as real signed webhooks.
  // Responses below are internal grounded drafts; outbound worker rewrites
  // and verifies them before sending anything to Meta.
  vi.stubEnv('OPENROUTER_API_KEY', 'unit-test-key');
  vi.stubEnv('OPENROUTER_MODEL', 'unit-test-model');
  // The owner preview performs real workflow generation/verification, so
  // intercept OpenRouter with grounded deterministic responses in tests.
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: unknown, init: { body: string }) => {
      const payload = JSON.parse(init.body) as {
        response_format: { json_schema: { name: string } };
        messages: { content: string }[];
      };
      const verification =
        payload.response_format.json_schema.name ===
        'business_reply_verification';
      const supplied = JSON.parse(payload.messages[1]?.content ?? '{}') as {
        facts?: { answer: string }[];
      };
      const result = verification
        ? { supported: true }
        : {
            factIds: [1],
            reply: supplied.facts?.[0]?.answer ?? '',
            complete: true,
          };
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify(result) },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    }),
  );
  const tx = {
    portfolioProfile: {
      findUnique: vi.fn().mockResolvedValue({ ownerName: 'Solo Owner' }),
    },
    portfolioCalendar: {
      findUnique: vi.fn().mockResolvedValue({ policyJson: policy }),
    },
    portfolioAssistant: {
      findUnique: vi.fn().mockResolvedValue({
        aiEnabled: true,
        welcomeText: defaultBusinessAssistantText.welcomeText,
        fallbackText: defaultBusinessAssistantText.fallbackText,
        itemsJson: [],
        updatedAt: now,
      }),
    },
    clinic: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        name: 'Solo Studio',
        phone: null,
        email: null,
        portfolioActivatedAt: now,
      }),
    },
    conversation: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    patient: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue({
        name: 'Existing customer',
        whatsappE164: '+919999999999',
      }),
    },
  };
  const meetings = {
    customerBookings: vi.fn().mockResolvedValue([customerMeeting]),
    customerBooking: vi.fn().mockResolvedValue(customerMeeting),
    cancelForCustomer: vi.fn().mockResolvedValue({
      meeting: { ...customerMeeting, status: 'CANCELLED' },
      changed: true,
    }),
    rescheduleInTransaction: vi.fn(),
    slots: vi.fn().mockResolvedValue(['2026-12-01T10:00:00.000Z']),
    requestInTransaction: vi.fn().mockResolvedValue({
      status: 'CONFIRMED',
      startsAt: new Date('2026-12-01T10:00:00.000Z'),
      endsAt: new Date('2026-12-01T10:30:00.000Z'),
    }),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const inquiries = {
    completeGuidedInquiry: vi.fn().mockResolvedValue('inquiry-id'),
    recordInboundInTransaction: vi.fn().mockResolvedValue({ id: 'inquiry-id' }),
  };
  const service = new PortfolioAutomationService(
    meetings as never,
    audit,
    inquiries as never,
  );
  return { service, tx, meetings, audit, inquiries };
};

describe('Verified business WhatsApp flow (tests written only)', () => {
  it.each([
    [{ type: 'IMAGE', mediaId: 'media-image' }, 'image'],
    [{ type: 'AUDIO', mediaId: 'media-audio' }, 'audio'],
    [
      { type: 'DOCUMENT', mediaId: 'media-doc', filename: 'requirements.pdf' },
      'document',
    ],
    [{ type: 'LOCATION', latitude: 28.6, longitude: 77.2 }, 'location'],
    [{ type: 'UNSUPPORTED', providerType: 'sticker' }, 'unsupported'],
  ])(
    'hands non-text WhatsApp %s directly to owner instead of inventing facts',
    async (message, _kind) => {
      const { service, tx, inquiries } = setup();
      const result = await service.process(
        tx as never,
        conversation,
        message as never,
        now,
        'wamid.media.' + message.type,
      );
      // No unapproved shipped message is emitted. The Inbox handoff is still
      // persisted atomically with the signed inbound media event.
      expect(result?.response).toBeUndefined();
      expect(result?.portfolioOwnerHandoffSource).toBeUndefined();
      expect(inquiries.recordInboundInTransaction).toHaveBeenCalledOnce();
      expect(tx.conversation.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(['hi', 'Hello', 'Hey', 'HELLO'])(
    'greets %s in English without collecting a name',
    async (text) => {
      const { service, tx } = setup();
      tx.patient.findFirstOrThrow.mockResolvedValue({
        name: null,
        whatsappE164: '+919999999999',
      });
      const result = await service.process(
        tx as never,
        conversation,
        { type: 'TEXT', text },
        now,
        `wamid.greeting.${text}`,
      );
      expect(result?.response).toMatchObject({
        type: 'TEXT',
        text: 'Hi! I’m Mishti, the AI assistant for Solo Studio. How can I assist you?',
      });
      expect(result?.portfolioGreeting).toBe(true);
      expect(result?.portfolioAiSource).toBeUndefined();
      expect(tx.patient.updateMany).not.toHaveBeenCalled();
    },
  );

  it('respects the business owner’s custom published welcome', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome to Solo Studio! Tell us what you need.',
      fallbackText: defaultBusinessAssistantText.fallbackText,
      itemsJson: [],
      updatedAt: now,
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Hi' },
      now,
      'wamid.custom-welcome',
    );
    expect(result?.response).toMatchObject({
      type: 'TEXT',
      text: 'Welcome to Solo Studio! Tell us what you need.',
    });
    expect(result?.portfolioGreeting).toBe(true);
  });

  it('routes a new customer’s free-text FAQ to verified AI without name collection', async () => {
    const { service, tx } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: defaultBusinessAssistantText.welcomeText,
      fallbackText: defaultBusinessAssistantText.fallbackText,
      itemsJson: [
        {
          id: 'e6452c50-c0a5-4c3a-b51d-b9d813131001',
          enabled: true,
          showInMenu: false,
          question: 'Do you build business websites?',
          answer: 'Yes, we build business websites.',
          keywords: ['business websites'],
        },
      ],
      updatedAt: now,
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Do you build business websites?' },
      now,
      'wamid.faq-first-message',
    );
    expect(result?.portfolioAiSource).toBe('wamid.faq-first-message');
    // The incoming exact FAQ no longer skips the model/owner-follow-up
    // verification just because its title matched exactly.
    expect(result?.response?.type).toBe('TEXT');
    expect(tx.patient.updateMany).not.toHaveBeenCalled();
  });

  it('introduces a new contact, stores their name in this tenant and resumes the original booking request', async () => {
    const { service, tx, meetings, audit } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    const greeting = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'I need appointment' },
      now,
      'first-contact',
    );
    expect(greeting?.response).toMatchObject({
      type: 'TEXT',
      text: expect.stringContaining(
        'Mishti, the AI assistant for Solo Studio',
      ) as unknown,
    });
    expect(greeting?.portfolioGreeting).toBe(true);
    const firstState = tx.conversation.updateMany.mock.calls.at(
      -1,
    )?.[0] as unknown as { data: { botContextJson: object } };
    expect(firstState.data.botContextJson).toMatchObject({
      stage: 'CONTACT_NAME',
      pendingQuestion: 'I need appointment',
    });
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: firstState.data.botContextJson,
      },
      { type: 'TEXT', text: 'My name is Priya Sharma' },
      new Date(now.getTime() + 1000),
      'name-contact',
    );
    expect(tx.patient.updateMany).toHaveBeenCalledWith({
      where: {
        clinicId,
        id: conversation.patientId,
        deletedAt: null,
        name: null,
      },
      data: { name: 'Priya Sharma' },
    });
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'CUSTOMER_NAME_COLLECTED', clinicId }),
    );
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(result?.response).toMatchObject({
      text: expect.stringContaining('Consultation') as unknown,
    });
    expect(tx.conversation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({
            stage: 'DATE',
            meetingTypeId: typeId,
          }) as unknown,
        }) as unknown,
      }),
    );
  });

  it('accepts a name and booking request together and never saves the request as the customer name', async () => {
    const { service, tx } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({ name: null });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'CONTACT_NAME',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'My name is Rahul and I need appointment' },
      now,
      'combined-contact',
    );
    expect(tx.patient.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: 'Rahul' } }),
    );
    expect(result?.response).toMatchObject({
      text: expect.stringContaining('Consultation') as unknown,
    });
  });

  it('creates an owner case without stopping automation or requesting the name', async () => {
    const { service, tx, inquiries } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({ name: null });
    await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'owner' },
      now,
      'owner-contact',
    );
    expect(tx.patient.updateMany).not.toHaveBeenCalled();
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledTimes(1);
    expect(tx.conversation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ mode: 'HUMAN' }) as unknown,
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it.each(['Priya Sharma', 'SKIP'])(
    'continues after the introduction with %s without looping on the name question',
    async (text) => {
      const { service, tx } = setup();
      tx.patient.findFirstOrThrow.mockResolvedValue({ name: null });
      const response = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'CONTACT_NAME',
            updatedAt: now.toISOString(),
          },
        },
        { type: 'TEXT', text },
        now,
        'welcome-contact',
      );
      expect(response?.portfolioGreeting).toBe(true);
      expect(response?.response).toMatchObject({
        text: 'Hi! I’m Mishti, the AI assistant for Solo Studio. How can I assist you?',
      });
      expect(tx.patient.updateMany).toHaveBeenCalledTimes(
        text === 'SKIP' ? 0 : 1,
      );
    },
  );

  it('retains the pending booking when a customer skips name collection', async () => {
    const { service, tx } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({ name: null });
    const response = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'CONTACT_NAME',
          pendingQuestion: 'I need appointment',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'SKIP' },
      now,
      'skip-contact',
    );
    expect(response?.portfolioAiWorkflow).toBe(true);
    expect(response?.response).toMatchObject({
      text: expect.stringContaining('Consultation') as unknown,
    });
    expect(tx.patient.updateMany).not.toHaveBeenCalled();
  });

  it('answers assistant identity questions without resetting the booking stage', async () => {
    const { service, tx } = setup();
    await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Hi who are you' },
      now,
      'identity-contact',
    );
    const saved = tx.conversation.updateMany.mock.calls.at(
      -1,
    )?.[0] as unknown as { data: { botContextJson: object } };
    expect(saved.data.botContextJson).toMatchObject({
      stage: 'DATE',
      meetingTypeId: typeId,
    });
  });

  it.each([true] as const)(
    'matches internal workflow state in preview with AI set to %s',
    async (aiEnabled) => {
      vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
      vi.stubEnv('OPENROUTER_MODEL', 'test-model');
      const { service, tx, audit, meetings } = setup();
      const portfolioProfile = {
        ownerName: 'Solo Owner',
        description: 'Independent consulting',
      };
      const calendarPolicy = {
        ...policy,
        mode: 'OWNER_APPROVAL',
      };
      const client = {
        clinic: {
          findUnique: vi.fn().mockResolvedValue({
            name: 'Solo Studio',
            phone: null,
            email: null,
            timezone: 'Asia/Kolkata',
            portfolioProfile,
            portfolioCalendar: { policyJson: calendarPolicy },
          }),
        },
        $transaction: vi.fn(),
      };
      const preview = new PortfolioAssistantService(
        { client } as never,
        audit,
        meetings as never,
      );
      const draft = {
        aiEnabled,
        welcomeText: defaultBusinessAssistantText.welcomeText,
        fallbackText: defaultBusinessAssistantText.fallbackText,
        items: [
          {
            id: typeId,
            enabled: true,
            showInMenu: true,
            question: 'Is delivery free?',
            answer: 'Delivery is free.',
            keywords: ['delivery charge'],
          },
        ],
      };
      tx.portfolioAssistant.findUnique.mockResolvedValue({
        ...draft,
        itemsJson: draft.items,
        updatedAt: now,
      });
      tx.portfolioProfile.findUnique.mockResolvedValue(portfolioProfile);
      tx.portfolioCalendar.findUnique.mockResolvedValue({
        policyJson: calendarPolicy,
      });
      meetings.customerBookings.mockResolvedValue([]);
      for (const [question, intent] of [
        ['Hi', 'WELCOME'],
        ['services', 'SERVICES'],
        ['3', 'BUSINESS_INFO'],
        ['5', 'CUSTOM'],
        ['Is delivery free?', 'CUSTOM'],
        ['4', 'TALK_TO_OWNER'],
        ['book', 'BOOK'],
        ['I need a booking with shreemangal', 'BOOK'],
        ['I need a booking with another business name', 'BOOK'],
        ['my bookings', 'MY_BOOKINGS'],
        ['inquiry', 'INQUIRY'],
        ['Can you rent jets?', 'UNKNOWN'],
      ]) {
        if (!question) throw new Error('Missing parity question.');
        const live = await service.process(
          tx as never,
          conversation,
          { type: 'TEXT', text: question },
          now,
          'wamid.parity',
        );
        const result = await preview.preview(clinicId, 'OWNER', {
          question,
          draft,
        });
        expect(result.intent).toBe(intent);
        expect(live?.status).toBe('PROCESSED');
        if (intent === 'WELCOME')
          expect(result.reply).toBe(
            live?.response?.type === 'TEXT' ? live.response.text : undefined,
          );
        if (intent !== 'WELCOME') {
          // Non-greeting drafts are rewritten or suppressed by outbound AI.
          // A preview message must never be treated as a directly sent SMS.
          expect(result.reply.length).toBeGreaterThan(0);
        }
        if (intent === 'MY_BOOKINGS') {
          expect(result.scenario).toBe('CUSTOMER_WITHOUT_BOOKINGS');
        }
        if (intent === 'TALK_TO_OWNER') expect(result.handoff).toBe(true);
      }
      expect(client.$transaction).not.toHaveBeenCalled();
      expect(meetings.requestInTransaction).not.toHaveBeenCalled();
      const turnAt = new Date();
      const slot = new Date(turnAt.getTime() + 7 * 86_400_000).toISOString();
      const date = slot.slice(0, 10);
      meetings.slots.mockResolvedValue([slot]);
      meetings.requestInTransaction.mockResolvedValueOnce({
        startsAt: new Date(slot),
        endsAt: new Date(Date.parse(slot) + 30 * 60_000),
        status: 'PENDING',
      });
      const readOnly = { slots: vi.fn().mockResolvedValue([slot]) };
      const bookingPreview = new PortfolioAssistantService(
        { client } as never,
        audit,
        readOnly as never,
      );
      let booking: BookingPreview | undefined;
      let snapshot = { ...conversation };
      const questions = [
        'BOOK',
        '99',
        '1',
        date,
        '1',
        '123',
        'Sample Name',
        'What services do you offer?',
        'not-an-email',
        'sample@example.test',
        'ok',
        'Discuss a new project',
      ];
      for (const [index, question] of questions.entries()) {
        const live = await service.process(
          tx as never,
          snapshot,
          { type: 'TEXT', text: question },
          turnAt,
          `wamid.booking-preview.${String(index)}`,
        );
        const liveRequests = meetings.requestInTransaction.mock.calls.length;
        const result = await bookingPreview.preview(clinicId, 'OWNER', {
          question,
          draft,
          ...(booking ? { booking } : {}),
        });
        expect(live?.status).toBe('PROCESSED');
        expect(result.reply.length).toBeGreaterThan(0);
        expect(result.bookingCompleted).toBe(
          index === questions.length - 1 ? true : undefined,
        );
        expect(meetings.requestInTransaction).toHaveBeenCalledTimes(
          liveRequests,
        );
        booking = result.booking;
        const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
          data: { botContextJson: typeof snapshot.botContextJson };
        };
        snapshot = { ...snapshot, botContextJson: update.data.botContextJson };
      }
      expect(booking).toBeUndefined();
      expect(readOnly.slots).toHaveBeenCalledTimes(2);
      expect(readOnly.slots).toHaveBeenLastCalledWith(clinicId, {
        meetingTypeId: typeId,
        date,
      });
      expect(client.$transaction).not.toHaveBeenCalled();
      expect(meetings.requestInTransaction).toHaveBeenCalledTimes(1);
      const withDate = await bookingPreview.preview(clinicId, 'OWNER', {
        question: `Book a meeting on ${date}`,
        draft,
      });
      expect(withDate).toMatchObject({
        reply: expect.stringContaining(
          'Reply with a number to pick a time.',
        ) as unknown,
        booking: { stage: 'SLOT', meetingTypeId: typeId, slotChoices: [slot] },
      });
      expect(meetings.requestInTransaction).toHaveBeenCalledTimes(1);
      readOnly.slots.mockResolvedValueOnce([]);
      const changed = await bookingPreview.preview(clinicId, 'OWNER', {
        question: 'Discuss a new project',
        draft,
        booking: {
          stage: 'MEETING_PURPOSE',
          meetingTypeId: typeId,
          date,
          slot,
        },
      });
      expect(changed).toMatchObject({
        reply:
          'That time is no longer available. Please send another date (like "tomorrow" or "Dec 5").',
        booking: { stage: 'DATE', meetingTypeId: typeId },
      });
      expect(changed.bookingCompleted).toBeUndefined();
      expect(client.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(['CANCEL', 'CHANGE', 'OWNER_APPROVAL'] as const)(
    'previews a sample meeting %s without changing a booking',
    async (action) => {
      const { service, tx, meetings, audit } = setup();
      const managePolicy = {
        ...policy,
        mode: action === 'OWNER_APPROVAL' ? 'OWNER_APPROVAL' : 'INSTANT',
      };
      tx.portfolioCalendar.findUnique.mockResolvedValue({
        policyJson: managePolicy,
      });
      const client = {
        clinic: {
          findUnique: vi.fn().mockResolvedValue({
            name: 'Solo Studio',
            phone: null,
            email: null,
            timezone: 'Asia/Kolkata',
            portfolioProfile: null,
            portfolioCalendar: { policyJson: managePolicy },
          }),
        },
        $transaction: vi.fn(),
      };
      const nextSlot = new Date(Date.now() + 10 * 86_400_000).toISOString();
      const readOnly = { slots: vi.fn().mockResolvedValue([nextSlot]) };
      const preview = new PortfolioAssistantService(
        { client } as never,
        audit,
        readOnly as never,
      );
      const draft = {
        ...defaultBusinessAssistantText,
        items: [],
        aiEnabled: true,
      };
      const initial = await preview.preview(clinicId, 'OWNER', {
        question: 'MY BOOKINGS',
        draft,
        includeSampleMeeting: true,
      });
      expect(initial.scenario).toBe('CUSTOMER_WITH_SAMPLE_BOOKING');
      let booking: BookingPreview | undefined = initial.booking;
      if (booking?.stage !== 'BOOKINGS')
        throw new Error('Missing sample meeting');
      const sample = {
        ...booking.sampleMeeting,
        id: bookingId,
        startsAt: new Date(booking.sampleMeeting.startsAt),
        endsAt: new Date(booking.sampleMeeting.endsAt),
      };
      meetings.customerBookings.mockResolvedValue([sample]);
      meetings.customerBooking.mockResolvedValue(sample);
      meetings.cancelForCustomer.mockResolvedValue({
        changed: true,
        meeting: { ...sample, status: 'CANCELLED' },
      });
      meetings.rescheduleInTransaction.mockResolvedValue({
        changed: true,
        meeting: {
          ...sample,
          startsAt: new Date(nextSlot),
          endsAt: new Date(Date.parse(nextSlot) + 30 * 60_000),
        },
      });
      meetings.slots.mockResolvedValue([nextSlot]);
      const liveAt = new Date();
      let snapshot = { ...conversation };
      const messages =
        action === 'CANCEL'
          ? ['MY BOOKINGS', '1', 'CANCEL', 'YES']
          : [
              'MY BOOKINGS',
              '1',
              'CHANGE',
              ...(action === 'CHANGE'
                ? [nextSlot.slice(0, 10), '1', 'YES']
                : []),
            ];
      for (const [index, question] of messages.entries()) {
        const simulated: BusinessAssistantPreviewResponse =
          index === 0
            ? initial
            : await preview.preview(clinicId, 'OWNER', {
                question,
                draft,
                booking,
              });
        expect(meetings.cancelForCustomer).not.toHaveBeenCalled();
        expect(meetings.rescheduleInTransaction).not.toHaveBeenCalled();
        const live = await service.process(
          tx as never,
          snapshot,
          { type: 'TEXT', text: question },
          liveAt,
          `wamid.manage-preview.${String(index)}`,
        );
        expect(simulated.reply.length).toBeGreaterThan(0);
        expect(live?.status).toBe('PROCESSED');
        if (index === messages.length - 1) {
          expect(simulated.handoff).toBe(action === 'OWNER_APPROVAL');
          expect(simulated.bookingCompleted).toBe(
            action === 'OWNER_APPROVAL' ? undefined : true,
          );
        }
        const latest = tx.conversation.updateMany.mock.lastCall?.[0] as {
          data: { botContextJson: typeof snapshot.botContextJson };
        };
        snapshot = { ...snapshot, botContextJson: latest.data.botContextJson };
        booking = simulated.booking;
      }
      expect(booking).toBeUndefined();
      expect(meetings.cancelForCustomer).toHaveBeenCalledTimes(
        action === 'CANCEL' ? 1 : 0,
      );
      expect(meetings.rescheduleInTransaction).toHaveBeenCalledTimes(
        action === 'CHANGE' ? 1 : 0,
      );
      expect(client.$transaction).not.toHaveBeenCalled();
    },
  );

  it('keeps booking disabled when a saved calendar is invalid', async () => {
    const { service, tx, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { mode: 'INSTANT' },
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: '1' },
      now,
      'wamid.invalid-calendar',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('business or company name') as unknown,
    );
    expect(meetings.slots).not.toHaveBeenCalled();
  });

  it.each([
    ['NAME', 'What is the price?'],
    ['MEETING_EMAIL', 'आपका पता क्या है'],
    ['MEETING_PURPOSE', 'Price kya hai'],
    ['INQUIRY_NAME', 'Kitna kharcha aayega'],
  ])('keeps %s intact when the customer asks %s', async (stage, question) => {
    const { service, tx, meetings } = setup();
    const botContextJson = {
      flow: 'BUSINESS_WHATSAPP_V1',
      stage,
      meetingTypeId: typeId,
      slot: '2026-12-01T10:00:00.000Z',
      updatedAt: now.toISOString(),
    };
    const reply = await service.process(
      tx as never,
      { ...conversation, botContextJson },
      { type: 'TEXT', text: question },
      now,
      'wamid.side-question',
    );
    expect(reply?.response).toHaveProperty(
      'text',
      expect.stringContaining('Please reply') as unknown,
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith({
      where: { clinicId, id: conversation.id },
      data: { botState: 'PORTFOLIO_MENU', botContextJson },
    });
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('selects slot four without interpreting it as a request for the owner', async () => {
    const { service, tx } = setup();
    const slotChoices = [
      '2026-12-01T10:00:00.000Z',
      '2026-12-01T10:30:00.000Z',
      '2026-12-01T11:00:00.000Z',
      '2026-12-01T11:30:00.000Z',
    ];
    const botContextJson = {
      flow: 'BUSINESS_WHATSAPP_V1',
      stage: 'SLOT',
      meetingTypeId: typeId,
      date: '2026-12-01',
      slotChoices,
      updatedAt: now.toISOString(),
    };
    await service.process(
      tx as never,
      { ...conversation, botContextJson },
      { type: 'TEXT', text: '4' },
      now,
      'wamid.slot-four',
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith({
      where: { clinicId, id: conversation.id },
      data: {
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          ...botContextJson,
          stage: 'MEETING_EMAIL',
          meetingCustomerName: 'Existing customer',
          slot: slotChoices[3],
        },
      },
    });
  });

  it('leaves non-portfolio clinic tenants on the existing automation path', async () => {
    const { service, tx } = setup();
    tx.clinic.findUniqueOrThrow.mockResolvedValue({
      name: 'Legacy Clinic',
      phone: null,
      email: null,
      portfolioActivatedAt: null,
    });
    tx.portfolioCalendar.findUnique.mockResolvedValue(null);
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Hi' },
      now,
    );
    expect(result).toBeNull();
    expect(tx.conversation.updateMany).not.toHaveBeenCalled();
    expect(tx.portfolioAssistant.findUnique).not.toHaveBeenCalled();
  });

  it('shows the configured business menu without AI or a meeting link', async () => {
    const { service, tx } = setup();
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Hi' },
      now,
    );
    expect(result?.response).toMatchObject({ type: 'TEXT' });
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('Solo Studio') as unknown,
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botState: 'PORTFOLIO_MENU',
        }) as unknown,
      }) as unknown,
    );
  });

  it('books via PostgreSQL and queues a single durable Meta template confirmation', async () => {
    const { service, tx, meetings } = setup();
    let snapshot = { ...conversation };
    const inputs = [
      'Can you schedule meeting today',
      '1',
      '2026-12-01',
      '1',
      'invalid-email',
      'customer@example.test',
      'Discuss the project scope',
    ];

    let last: Awaited<ReturnType<typeof service.process>> = null;
    for (const [index, value] of inputs.entries()) {
      last = await service.process(
        tx as never,
        snapshot,
        { type: 'TEXT', text: value },
        new Date(now.getTime() + index * 1000),
        `wamid.${String(index + 1)}`,
      );
      if (value === 'invalid-email') {
        expect(last?.response).toHaveProperty(
          'text',
          expect.stringContaining('valid email address') as unknown,
        );
        expect(meetings.requestInTransaction).not.toHaveBeenCalled();
      }
      const call = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: typeof conversation.botContextJson };
      };
      snapshot = { ...snapshot, botContextJson: call.data.botContextJson };
    }
    expect(meetings.slots).toHaveBeenCalled();
    expect(meetings.requestInTransaction).toHaveBeenCalledTimes(1);
    expect(meetings.requestInTransaction).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        customerName: 'Existing customer',
        customerEmail: 'customer@example.test',
        purpose: 'Discuss the project scope',
        customerPhone: '+919999999999',
        meetingTypeId: typeId,
        idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/) as unknown,
      }) as unknown,
      { customerAlreadyNotified: false },
    );
    expect(last?.response).toBeUndefined();
    expect(last?.portfolioAiSource).toBeUndefined();
  });

  it('uses the second displayed slot instead of interpreting 2 as Services or selecting a refreshed time', async () => {
    const { service, tx, meetings } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    const second = '2026-12-01T10:15:00.000Z';
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'SLOT',
          meetingTypeId: typeId,
          date: '2026-12-01',
          page: 0,
          updatedAt: now.toISOString(),
          slotChoices: ['2026-12-01T10:00:00.000Z', second],
        },
      },
      { type: 'TEXT', text: '2' },
      now,
      'wamid.second-slot',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('3:45 PM') as unknown,
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({
            stage: 'NAME',
            slot: second,
          }) as unknown,
        }) as unknown,
      }) as unknown,
    );
    expect(meetings.slots).not.toHaveBeenCalled();
  });

  it('lists the verified contact’s bookings and confirms cancellation only after YES', async () => {
    const { service, tx, meetings, audit } = setup();
    let snapshot = { ...conversation };
    let result;
    for (const [index, value] of [
      'MY BOOKINGS',
      '1',
      'CANCEL',
      'YES',
    ].entries()) {
      result = await service.process(
        tx as never,
        snapshot,
        { type: 'TEXT', text: value },
        new Date(now.getTime() + index * 1000),
        `wamid.cancel.${String(index)}`,
      );
      const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: typeof snapshot.botContextJson };
      };
      snapshot = { ...snapshot, botContextJson: update.data.botContextJson };
      if (value !== 'YES')
        expect(meetings.cancelForCustomer).not.toHaveBeenCalled();
    }
    expect(meetings.customerBookings).toHaveBeenCalledWith(
      tx,
      clinicId,
      '+919999999999',
    );
    expect(meetings.cancelForCustomer).toHaveBeenCalledTimes(1);
    expect(meetings.cancelForCustomer).toHaveBeenCalledWith(
      tx,
      clinicId,
      '+919999999999',
      bookingId,
    );
    expect(result?.response).toBeUndefined();
    expect(result?.portfolioAiSource).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'BUSINESS_MEETING_CUSTOMER_CANCELLED',
        actorType: 'PATIENT',
      }) as unknown,
    );
  });

  it('reschedules an instant booking only after confirming the displayed replacement time', async () => {
    const { service, tx, meetings } = setup();
    const slot = '2099-12-01T11:00:00.000Z';
    meetings.rescheduleInTransaction.mockResolvedValue({
      meeting: {
        ...customerMeeting,
        startsAt: new Date(slot),
        endsAt: new Date('2099-12-01T11:30:00.000Z'),
      },
      changed: true,
    });
    const snapshot = {
      ...conversation,
      botContextJson: {
        flow: 'BUSINESS_WHATSAPP_V1',
        stage: 'CHANGE_CONFIRM',
        bookingId,
        slot,
        updatedAt: now.toISOString(),
      },
    };
    await service.process(
      tx as never,
      snapshot,
      { type: 'TEXT', text: 'no' },
      now,
      'wamid.no',
    );
    expect(meetings.rescheduleInTransaction).not.toHaveBeenCalled();
    const result = await service.process(
      tx as never,
      snapshot,
      { type: 'TEXT', text: 'YES' },
      now,
      'wamid.yes',
    );
    expect(meetings.rescheduleInTransaction).toHaveBeenCalledWith(
      tx,
      clinicId,
      bookingId,
      {
        startsAt: slot,
        idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/) as unknown,
      },
      { kind: 'CUSTOMER', phone: '+919999999999' },
    );
    expect(result?.response).toBeUndefined();
    expect(result?.portfolioAiSource).toBeUndefined();
  });

  it('hands an owner-approved change to the owner without cancelling the booking', async () => {
    const { service, tx, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'OWNER_APPROVAL' },
    });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'BOOKING_ACTION',
          bookingId,
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'CHANGE' },
      now,
      'wamid.change',
    );
    expect(result?.response).toBeUndefined();
    expect(result?.portfolioOwnerHandoffSource).toBe('wamid.change');
    expect(meetings.cancelForCustomer).not.toHaveBeenCalled();
    expect(meetings.rescheduleInTransaction).not.toHaveBeenCalled();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
      }) as unknown,
    );
  });

  it('completes a guided inquiry using the persisted inbound event, without booking a meeting', async () => {
    const { service, tx, inquiries, meetings, audit } = setup();
    const client = {
      clinic: {
        findUnique: vi.fn().mockResolvedValue({
          name: 'Solo Studio',
          phone: null,
          email: null,
          timezone: 'Asia/Kolkata',
          portfolioProfile: null,
          portfolioCalendar: null,
        }),
      },
      $transaction: vi.fn(),
    };
    const preview = new PortfolioAssistantService(
      { client } as never,
      audit,
      meetings as never,
    );
    let snapshot = { ...conversation };
    let inquiryStage: BusinessInquiryPreviewStage | undefined;
    for (const [index, value] of [
      'INQUIRY',
      'CANCEL',
      'INQUIRY',
      '123',
      'How much is it?',
      'Customer Name',
      'Delivery',
      'Do you deliver on weekends?',
    ].entries()) {
      const live = await service.process(
        tx as never,
        snapshot,
        { type: 'TEXT', text: value },
        new Date(now.getTime() + index * 1000),
        `wamid.inquiry.${String(index)}`,
      );
      const simulated = await preview.preview(clinicId, 'OWNER', {
        question: value,
        draft: { ...defaultBusinessAssistantText, aiEnabled: true, items: [] },
        ...(inquiryStage ? { inquiryStage } : {}),
      });
      const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: {
          botContextJson: typeof snapshot.botContextJson & { stage: string };
        };
      };
      if (live?.response?.type === 'TEXT') {
        expect(simulated.reply).toBe(live.response.text);
      } else {
        expect(simulated.handoff).toBe(true);
        expect(simulated.source).toBe('FALLBACK');
        expect(simulated.reply).toContain(
          'No automatic customer message is sent',
        );
      }
      expect(simulated.inquiryStage ?? 'MENU').toBe(
        update.data.botContextJson.stage,
      );
      inquiryStage = simulated.inquiryStage;
      snapshot = { ...snapshot, botContextJson: update.data.botContextJson };
    }
    expect(inquiries.completeGuidedInquiry).toHaveBeenCalledTimes(1);
    expect(inquiries.completeGuidedInquiry).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        sourceMessageId: 'wamid.inquiry.7',
        customerName: 'Customer Name',
        subject: 'Delivery',
        details: 'Do you deliver on weekends?',
      }) as unknown,
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('keeps the screenshot meeting request alive through contact questions and saves the owner inquiry', async () => {
    const { service, tx, inquiries, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    let snapshot = {
      ...conversation,
      botState: 'PORTFOLIO_MENU',
      botContextJson: {
        flow: 'BUSINESS_WHATSAPP_V1',
        stage: 'MENU',
        updatedAt: now.toISOString(),
      } as {
        flow: string;
        stage: string;
        updatedAt: string;
        inquirySubject?: string;
      },
    };
    const sequence = [
      ['Meeting timings', 'INQUIRY_NAME'],
      ['How can I request?', 'INQUIRY_NAME'],
      ['Share the email id then or contact number', 'INQUIRY_NAME'],
      ['Ravi', 'INQUIRY_COMPANY'],
      ['Acme Digital', 'INQUIRY_DATE'],
      ['2026-12-01 3 PM', 'INQUIRY_DETAILS'],
      ['Discuss building a website', 'MENU'],
    ] as const;
    for (const [index, [message, stage]] of sequence.entries()) {
      const result = await service.process(
        tx as never,
        snapshot,
        { type: 'TEXT', text: message },
        new Date(now.getTime() + index * 1000),
        `wamid.screenshot.${String(index)}`,
      );
      expect(result?.response).toMatchObject({ type: 'TEXT' });
      expect(result?.portfolioAiWorkflow).toBe(true);
      expect(result?.portfolioAiSource).toBe(
        `wamid.screenshot.${String(index)}`,
      );
      const updated = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: {
          mode?: string;
          botContextJson: {
            flow: string;
            stage: string;
            inquirySubject?: string;
            updatedAt: string;
          };
        };
      };
      expect(updated.data.mode).not.toBe('HUMAN');
      expect(updated.data.botContextJson.stage).toBe(stage);
      if (index === 2) {
        expect(result?.response).toHaveProperty(
          'text',
          expect.stringContaining('not published') as unknown,
        );
      }
      snapshot = {
        ...snapshot,
        botContextJson: updated.data.botContextJson,
      };
    }
    expect(inquiries.completeGuidedInquiry).toHaveBeenCalledTimes(1);
    expect(inquiries.completeGuidedInquiry).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        subject: 'Meeting request',
        customerName: 'Ravi',
        details: expect.stringContaining(
          'Company: Acme Digital\nPreferred: 2026-12-01 15:00',
        ) as unknown,
      }) as unknown,
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('answers a published contact request without requiring customer name or AI configuration', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue(null);
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('OPENROUTER_MODEL', '');
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Share the email id then or contact number' },
      now,
      'wamid.contact-no-ai',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('not published') as unknown,
    );
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'MENU' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it.each([
    'john@example.com',
    '+919876543210',
    '2026-12-01 3 PM',
    'How can I request?',
    'I need an appointment',
    'help',
  ])('does not store %s as a company name', async (message) => {
    const { service, tx, inquiries } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'INQUIRY_COMPANY',
          inquiryPurpose: 'MEETING',
          inquiryName: 'Ravi',
          inquirySubject: 'Meeting request',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: message },
      now,
      'wamid.invalid-company',
    );
    expect(result?.response?.type).toBe('TEXT');
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { stage: string } };
    };
    expect(update.data.botContextJson.stage).toBe('INQUIRY_COMPANY');
    expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
  });

  it.each([
    'kal 3 baje',
    '2026-12-01',
    '2026-11-01 3 PM',
    'today 1 AM',
    'not sure',
    '2026-12-01 or 2026-12-02',
  ])(
    'does not assume a date/time from ambiguous or incomplete request %s',
    async (message) => {
      const { service, tx, inquiries } = setup();
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'INQUIRY_DATE',
            inquiryPurpose: 'MEETING',
            inquiryName: 'Ravi',
            inquiryCompany: 'Acme',
            inquirySubject: 'Meeting request',
            updatedAt: now.toISOString(),
          },
        },
        { type: 'TEXT', text: message },
        now,
        'wamid.invalid-time',
      );
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining('date and time') as unknown,
      );
      const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: { stage: string } };
      };
      expect(update.data.botContextJson.stage).toBe('INQUIRY_DATE');
      expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
    },
  );

  it('preserves the slot/date step when a customer simply says hello', async () => {
    const { service, tx } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Hello' },
      now,
      'wamid.hello-during-booking',
    );
    expect(result?.portfolioGreeting).toBe(true);
    expect(result?.portfolioAiSource).toBeUndefined();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'DATE' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('explains meeting type selection without resetting the active booking', async () => {
    const { service, tx } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'TYPE',
          typeChoices: [typeId],
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'How can I request?' },
      now,
      'wamid.booking-help',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('Consultation') as unknown,
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'TYPE' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('does not treat an active name prompt courtesy as a customer name', async () => {
    const { service, tx } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'CONTACT_NAME',
          pendingQuestion: 'book a meeting',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Ok thanks' },
      now,
      'wamid.active-thanks',
    );
    expect(tx.patient.updateMany).not.toHaveBeenCalled();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({
            stage: 'CONTACT_NAME',
          }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('does not suppress a question because of a foreign acknowledgement plan', async () => {
    const { service, tx } = setup();
    const response = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Can you help with a website?' },
      now,
      'wamid.current-question',
      {
        clinicId: 'foreign-business',
        sourceMessageId: 'wamid.current-question',
        conversationId: conversation.id,
        observedLastInboundAt: null,
        observedLastInboundSource: null,
        observedAutomationRevision: 0,
        intent: 'ACKNOWLEDGE',
        facts: {},
      },
    );
    expect(response?.response).toBeDefined();
    expect(response?.portfolioAiSource).toBe('wamid.current-question');
  });

  it('retains original company provenance when replaying a pending booking after name collection', async () => {
    const { service, tx } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'CONTACT_NAME',
          pendingQuestion: 'book a meeting, my business name is DMT',
          updatedAt: now.toISOString(),
          customerMemory: {
            businessName: { value: 'DMT', source: 'wamid.original-company' },
          },
        },
      },
      { type: 'TEXT', text: 'My name is Ravi' },
      now,
      'wamid.current-name',
    );
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          customerMemory: {
            businessName: { source: string };
            customerName: { value: string; source: string };
          };
        };
      };
    };
    expect(update.data.botContextJson.customerMemory.businessName.source).toBe(
      'wamid.original-company',
    );
    expect(update.data.botContextJson.customerMemory.customerName).toEqual({
      value: 'Ravi',
      source: 'wamid.current-name',
    });
  });

  it.each([
    'I am looking for a website',
    "I'm looking for a website",
    'We are interested in an online store',
    'Mujhe website chahiye',
  ])('continues project intake after a greeting for %s', async (text) => {
    const { service, tx, meetings } = setup();
    await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Hi' },
      now,
      'wamid.hi',
    );
    const greeting = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: Prisma.JsonValue };
    };
    const result = await service.process(
      tx as never,
      { ...conversation, botContextJson: greeting.data.botContextJson },
      { type: 'TEXT', text },
      new Date(now.getTime() + 1000),
      'wamid.website',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('What would you like the project to achieve?'),
    );
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('remembers DMT from Amazon-type website requirements and skips re-asking its company for booking', async () => {
    const { service, tx, inquiries } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: false,
      welcomeText: defaultBusinessAssistantText.welcomeText,
      fallbackText: defaultBusinessAssistantText.fallbackText,
      itemsJson: [],
      updatedAt: now,
    });
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const first = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
        },
      },
      {
        type: 'TEXT',
        text: 'I want a website like amazon type , my business name is DMT',
      },
      now,
      'wamid.dmt',
    );
    expect(first?.response).toHaveProperty(
      'text',
      expect.stringContaining('DMT') as unknown,
    );
    expect(first?.portfolioAiWorkflow).toBe(true);
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledTimes(1);
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { mode?: string; botContextJson: Prisma.JsonValue };
    };
    expect(saved.data.mode).toBeUndefined();
    expect(saved.data.botContextJson).toMatchObject({
      customerMemory: { businessName: { value: 'DMT', source: 'wamid.dmt' } },
    });
    const next = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: saved.data.botContextJson,
      },
      { type: 'TEXT', text: 'I want an appointment' },
      new Date(now.getTime() + 1000),
      'wamid.dmt-appointment',
    );
    expect(next?.response).toHaveProperty(
      'text',
      expect.stringContaining('date and time') as unknown,
    );
    const later = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: Record<string, unknown> };
    };
    expect(later.data.botContextJson).toMatchObject({
      stage: 'INQUIRY_DATE',
      inquiryCompany: 'DMT',
      customerMemory: { businessName: { value: 'DMT' } },
    });
  });

  it('asks for a precise correction to contradictory morning and PM before accepting a time', async () => {
    const { service, tx, inquiries } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'INQUIRY_DATE',
          inquiryName: 'Existing customer',
          inquiryCompany: 'DMT',
          inquiryPurpose: 'MEETING',
          inquirySubject: 'Meeting request',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Tomorrow morning 1 PM' },
      now,
      'wamid.conflicting-time',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('two different times') as unknown,
    );
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { stage: string; inquiryPreference?: unknown } };
    };
    expect(saved.data.botContextJson.stage).toBe('INQUIRY_DATE');
    expect(saved.data.botContextJson.inquiryPreference).toBeUndefined();
    expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
  });

  it('does not reopen an already saved meeting when customer says Ok thanks', async () => {
    const { service, tx, inquiries } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Ok thanks' },
      now,
      'wamid.thanks',
    );
    expect(result?.status).toBe('PROCESSED');
    expect(result?.response).toBeUndefined();
    expect(inquiries.recordInboundInTransaction).not.toHaveBeenCalled();
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { mode?: string };
    };
    expect(saved.data.mode).toBeUndefined();
  });

  it('answers a published office location while continuing a booking request', async () => {
    const { service, tx } = setup();
    tx.portfolioProfile.findUnique.mockResolvedValue({
      ownerName: 'Solo Owner',
      address: '123 Connaught Place, Delhi, India',
    });
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'I need appointment , where you are today' },
      now,
      'wamid.location',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('123 Connaught Place') as unknown,
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('business or company name') as unknown,
    );
  });

  it('uses the contextual planner to save an owner request without disabling the bot', async () => {
    const { service, tx, inquiries } = setup();
    const source = 'wamid.natural-owner';
    const result = await service.process(
      tx as never,
      conversation,
      {
        type: 'TEXT',
        text: 'No I don’t have any examples I just want talk to your owner',
      },
      now,
      source,
      {
        clinicId,
        sourceMessageId: source,
        conversationId: conversation.id,
        observedLastInboundAt: null,
        observedLastInboundSource: null,
        observedAutomationRevision: 0,
        intent: 'OWNER',
        facts: {},
      },
    );
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        sourceMessageId: source,
        subject: 'Customer requested contact with the owner',
      }) as unknown,
      'No I don’t have any examples I just want talk to your owner',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('passed your request to the owner') as unknown,
    );
    expect(result?.portfolioAiWorkflow).toBe(true);
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { mode?: string };
    };
    expect(update.data.mode).toBeUndefined();
  });

  it.each([
    [
      'Ok i want website of ecommerce',
      'PROVIDE_DETAILS',
      'website of ecommerce',
    ],
    [
      'Do you know which type of site i want ?',
      'RECALL_REQUIREMENT',
      'website of ecommerce',
    ],
  ] as const)(
    'uses the planned customer requirement for %s',
    async (message, intent, value) => {
      const { service, tx, inquiries } = setup();
      const source = 'wamid.customer-project';
      const previouslySaved = { value, source: 'wamid.earlier-project' };
      const recalls = intent === 'RECALL_REQUIREMENT';
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            updatedAt: now.toISOString(),
            ...(recalls
              ? { customerMemory: { requirement: previouslySaved } }
              : {}),
          },
        },
        { type: 'TEXT', text: message },
        now,
        source,
        {
          clinicId,
          sourceMessageId: source,
          conversationId: conversation.id,
          observedLastInboundAt: null,
          observedLastInboundSource: null,
          observedAutomationRevision: 0,
          intent,
          facts: recalls ? {} : { requirement: { value, source } },
        },
      );
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining(
          recalls ? value : 'What would you like the project to achieve?',
        ) as unknown,
      );
      expect(result?.portfolioAiWorkflow).toBe(true);
      expect(inquiries.recordInboundInTransaction).toHaveBeenCalledTimes(
        recalls ? 0 : 1,
      );
      const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: unknown };
      };
      expect(update.data.botContextJson).toMatchObject({
        customerMemory: {
          requirement: recalls ? previouslySaved : { value, source },
        },
      });
    },
  );

  it.each([
    'I want a website can you build ?',
    'I want a website like Amazon can you build it',
  ])(
    'routes the planned capability question to business evidence for %s',
    async (text) => {
      const { service, tx, meetings } = setup();
      const source = 'wamid.capability';
      const result = await service.process(
        tx as never,
        conversation,
        { type: 'TEXT', text },
        now,
        source,
        {
          clinicId,
          sourceMessageId: source,
          conversationId: conversation.id,
          observedLastInboundAt: null,
          observedLastInboundSource: null,
          observedAutomationRevision: 0,
          intent: 'KNOWLEDGE',
          facts: { requirement: { value: 'website', source } },
        },
      );
      expect(result?.portfolioAiSource).toBe(source);
      expect(result?.portfolioAiWorkflow).toBeFalsy();
      expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    },
  );

  it('reuses customer name, business and explicit time when starting a meeting', async () => {
    const { service, tx, meetings } = setup();
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const source = 'wamid.booking-context';
    const prior = {
      ...conversation,
      botState: 'PORTFOLIO_MENU',
      botContextJson: {
        flow: 'BUSINESS_WHATSAPP_V1',
        stage: 'MENU',
        updatedAt: now.toISOString(),
        customerMemory: {
          customerName: { value: 'Rahul', source: 'wamid.customer-name' },
          businessName: { value: 'ZBW', source: 'wamid.company' },
          serviceInterest: {
            value: 'Amazon type website',
            source: 'wamid.website',
          },
        },
      },
    };
    const result = await service.process(
      tx as never,
      prior,
      {
        type: 'TEXT',
        text: 'Yes, could you make my appointment tomorrow at 12 pm?',
      },
      now,
      source,
      {
        clinicId,
        sourceMessageId: source,
        conversationId: conversation.id,
        observedLastInboundAt: null,
        observedLastInboundSource: null,
        observedAutomationRevision: 0,
        intent: 'BOOK',
        facts: {},
      },
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('discuss') as unknown,
    );
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          stage: string;
          inquiryName: string;
          inquiryCompany: string;
          inquiryPreference: { date: string; from: number };
          customerMemory: { serviceInterest: { value: string } };
        };
      };
    };
    expect(update.data.botContextJson).toMatchObject({
      stage: 'INQUIRY_DETAILS',
      inquiryName: 'Rahul',
      inquiryCompany: 'ZBW',
      inquiryPreference: {
        date: '2026-11-11',
        from: 720,
      },
      customerMemory: {
        serviceInterest: { value: 'Amazon type website' },
      },
    });
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('rejects a plan for a different Meta source and cannot change the owner workflow', async () => {
    const { service, tx, inquiries } = setup();
    await service.process(
      tx as never,
      conversation,
      {
        type: 'TEXT',
        text: 'Could someone help me with this?',
      },
      now,
      'wamid.current',
      {
        clinicId,
        sourceMessageId: 'wamid.stale',
        conversationId: conversation.id,
        observedLastInboundAt: null,
        observedLastInboundSource: null,
        observedAutomationRevision: 0,
        intent: 'OWNER',
        facts: {
          businessName: { value: 'Invented Company', source: 'wamid.stale' },
        },
      },
    );
    expect(inquiries.recordInboundInTransaction).not.toHaveBeenCalled();
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { customerMemory?: { businessName?: unknown } } };
    };
    expect(
      update.data.botContextJson.customerMemory?.businessName,
    ).toBeUndefined();
  });

  it('remembers a preferred meeting time given before the company name', async () => {
    const { service, tx, inquiries } = setup();
    const snapshot = {
      ...conversation,
      botState: 'PORTFOLIO_MENU',
      botContextJson: {
        flow: 'BUSINESS_WHATSAPP_V1',
        stage: 'INQUIRY_COMPANY',
        inquiryPurpose: 'MEETING',
        inquirySubject: 'Meeting request',
        inquiryName: 'Rahul',
        updatedAt: now.toISOString(),
      },
    };
    await service.process(
      tx as never,
      snapshot,
      { type: 'TEXT', text: 'Tomorrow at 12 pm' },
      now,
      'wamid.time-first',
    );
    const first = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          inquiryPreference?: { date: string; from: number };
          stage: string;
        };
      };
    };
    expect(first.data.botContextJson).toMatchObject({
      stage: 'INQUIRY_COMPANY',
      inquiryPreference: { date: '2026-11-11', from: 720 },
    });
    await service.process(
      tx as never,
      {
        ...snapshot,
        botContextJson: {
          ...snapshot.botContextJson,
          inquiryPreference: first.data.botContextJson.inquiryPreference,
        },
      },
      { type: 'TEXT', text: 'ZBW' },
      new Date(now.getTime() + 1000),
      'wamid.company-second',
    );
    const second = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { stage: string; inquiryCompany: string } };
    };
    expect(second.data.botContextJson).toMatchObject({
      stage: 'INQUIRY_DETAILS',
      inquiryCompany: 'ZBW',
    });
    expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
  });

  it('uses a current company answer instead of stale customer memory', async () => {
    const { service, tx } = setup();
    await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'INQUIRY_COMPANY',
          inquiryPurpose: 'MEETING',
          inquirySubject: 'Meeting request',
          inquiryName: 'Ravi',
          updatedAt: now.toISOString(),
          customerMemory: {
            businessName: { value: 'Old Company', source: 'wamid.old-company' },
          },
        },
      },
      { type: 'TEXT', text: 'New Company' },
      now,
      'wamid.company-correction',
    );
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          inquiryCompany: string;
          customerMemory: { businessName: { value: string; source: string } };
        };
      };
    };
    expect(update.data.botContextJson.inquiryCompany).toBe('New Company');
    expect(update.data.botContextJson.customerMemory.businessName).toEqual({
      value: 'New Company',
      source: 'wamid.company-correction',
    });
  });

  it('does not submit a correction of meeting time as its purpose', async () => {
    const { service, tx, inquiries } = setup();
    const response = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'INQUIRY_DETAILS',
          inquiryPurpose: 'MEETING',
          inquiryName: 'Rahul',
          inquiryCompany: 'ZBW',
          inquirySubject: 'Meeting request',
          inquiryPreference: { date: '2026-11-11', from: 720, until: 721 },
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Actually next Friday at 4 pm' },
      now,
      'wamid.correct-time',
    );
    expect(response?.response).toHaveProperty(
      'text',
      expect.stringContaining('discuss') as unknown,
    );
    const update = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: { stage: string; inquiryPreference: { from: number } };
      };
    };
    expect(update.data.botContextJson.stage).toBe('INQUIRY_DETAILS');
    expect(update.data.botContextJson.inquiryPreference.from).toBe(960);
    expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
  });

  it.each(['Actually 2020-01-01 3 pm', 'Actually kal 3 baje'])(
    'clarifies an invalid time correction instead of submitting it as purpose: %s',
    async (text) => {
      const { service, tx, inquiries } = setup();
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'INQUIRY_DETAILS',
            inquiryPurpose: 'MEETING',
            inquiryName: 'Ravi',
            inquiryCompany: 'Acme',
            inquirySubject: 'Meeting request',
            inquiryPreference: { date: '2026-12-01', from: 900, until: 901 },
            updatedAt: now.toISOString(),
          },
        },
        { type: 'TEXT', text },
        now,
        'wamid.invalid-correction',
      );
      expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining('date and time') as unknown,
      );
      expect(tx.conversation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            botContextJson: expect.objectContaining({
              stage: 'INQUIRY_DATE',
            }) as unknown,
          }) as unknown,
        }) as unknown,
      );
    },
  );

  it('does not advertise bookable slots in inquiry-only mode', async () => {
    const { service, tx, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: '1' },
      now,
      'wamid.inquiry-only',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('business or company name') as unknown,
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it.each(['owner', 'talk to owner', '4'])(
    'persists the owner request without switching to HUMAN mode: %s',
    async (message) => {
      const { service, tx, inquiries } = setup();
      tx.portfolioAssistant.findUnique.mockResolvedValue(null);
      vi.stubEnv('OPENROUTER_API_KEY', '');
      const reply = await service.process(
        tx as never,
        conversation,
        { type: 'TEXT', text: message },
        now,
        'wamid.owner-handoff',
      );
      expect(reply?.response).toHaveProperty(
        'text',
        expect.stringContaining('passed your request to the owner') as unknown,
      );
      expect(reply?.portfolioAiSource).toBe('wamid.owner-handoff');
      expect(reply?.portfolioAiWorkflow).toBe(true);
      expect(inquiries.recordInboundInTransaction).toHaveBeenCalledTimes(1);
      expect(tx.conversation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({ mode: 'HUMAN' }) as unknown,
        }) as unknown,
      );
    },
  );

  it('requests the existing human handoff and records the audit', async () => {
    const { service, tx, audit } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      ...defaultBusinessAssistantText,
      responseTargetMinutes: 30,
      itemsJson: [],
      updatedAt: now,
    });
    await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: '4' },
      now,
    );
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mode: 'HUMAN',
          handoffReason: 'OWNER_REQUESTED',
          handoffDueAt: new Date(now.getTime() + 30 * 60_000),
        }) as unknown,
      }) as unknown,
    );
    expect(audit.record).toHaveBeenCalled();
  });
  it('answers an explicit configured menu selection through the existing outbound response', async () => {
    const { service, tx, meetings } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      welcomeText: 'Welcome!',
      fallbackText: 'We can reply in this chat.',
      updatedAt: now,
      itemsJson: [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'How much is delivery?',
          answer: 'Delivery is free over ₹500.',
          keywords: ['delivery cost'],
          enabled: true,
          showInMenu: true,
        },
      ],
    });
    const result = await service.process(
      tx as never,
      conversation,
      {
        type: 'TEXT',
        text: 'portfolio:answer:b4673da9-a756-428d-b385-5bfa36b33a90',
      },
      now,
    );
    expect(result?.response).toHaveProperty(
      'text',
      'Delivery is free over ₹500.',
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });
  it.each([
    ['30 nove 1 pm', 1],
    ['Nov 30 2026', 183],
  ] as const)(
    'checks fresh availability for %s after %i minutes',
    async (text, minutes) => {
      const { service, tx, meetings, inquiries } = setup();
      const slot = '2026-11-30T07:30:00.000Z';
      meetings.slots.mockResolvedValue([slot]);
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'DATE',
            meetingTypeId: typeId,
            updatedAt: new Date(now.getTime() - minutes * 60_000).toISOString(),
          },
        },
        { type: 'TEXT', text },
        now,
        'wamid.booking-date',
      );
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining('1:00 PM'),
      );
      expect(tx.conversation.updateMany.mock.lastCall?.[0]).toMatchObject({
        data: {
          botContextJson: {
            stage: 'SLOT',
            date: '2026-11-30',
            slotChoices: [slot],
          },
        },
      });
      expect(meetings.requestInTransaction).not.toHaveBeenCalled();
      expect(inquiries.recordInboundInTransaction).not.toHaveBeenCalled();
    },
  );

  it('looks up a saved name without changing the active booking', async () => {
    const { service, tx, meetings, inquiries } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          updatedAt: now.toISOString(),
          customerMemory: {
            customerName: { value: 'Radhika Sharma', source: 'wamid.name' },
          },
        },
      },
      { type: 'TEXT', text: 'Do you know me ?' },
      now,
      'wamid.my-name',
    );
    expect(result).toMatchObject({
      response: { type: 'TEXT', text: 'I have your name as Radhika Sharma.' },
      portfolioAiWorkflow: true,
    });
    expect(tx.conversation.updateMany.mock.lastCall?.[0]).toMatchObject({
      data: { botContextJson: { stage: 'DATE', meetingTypeId: typeId } },
    });
    expect(tx.patient.updateMany).not.toHaveBeenCalled();
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    expect(inquiries.recordInboundInTransaction).not.toHaveBeenCalled();
  });

  it('preserves the booking date step when a customer asks a saved side question', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome!',
      fallbackText: 'The owner can reply.',
      updatedAt: now,
      itemsJson: [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'How much is delivery?',
          answer: 'Delivery is free over ₹500.',
          keywords: ['delivery cost'],
          enabled: true,
          showInMenu: false,
        },
      ],
    });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Can you tell me the delivery cost?' },
      now,
      'wamid.side-question',
    );
    expect(result?.portfolioAiSource).toBe('wamid.side-question');
    expect(
      result?.response?.type === 'TEXT' ? result.response.text : '',
    ).not.toBe('Delivery is free over ₹500.');
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'DATE' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('routes a booking interruption to the existing AI worker without resetting the step', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-only-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-only-model');
    const { service, tx, meetings } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome!',
      fallbackText: 'The owner can reply.',
      updatedAt: now,
      itemsJson: [],
    });
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Do you offer weekend deliveries?' },
      now,
      'wamid.open-ended',
    );
    expect(result).toMatchObject({
      portfolioAiSource: 'wamid.open-ended',
      portfolioAiWorkflow: true,
      response: {
        type: 'TEXT',
        text: expect.stringContaining(
          'What date works best for you?',
        ) as unknown,
      },
    });
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'DATE' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('uses one AI reply path for a published FAQ rather than canned text', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-only-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-only-model');
    const { service, tx, meetings } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome!',
      fallbackText: 'The owner will help.',
      updatedAt: now,
      itemsJson: [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'How much is delivery?',
          answer: 'Delivery is free over ₹500.',
          keywords: ['delivery cost'],
          enabled: true,
          showInMenu: false,
        },
      ],
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Can you tell me the delivery cost?' },
      now,
      'wamid.ai-faq',
    );
    expect(result?.portfolioAiSource).toBe('wamid.ai-faq');
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('The owner will help.') as unknown,
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('routes known service questions and greetings deterministically with AI enabled', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-only-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-only-model');
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome!',
      fallbackText: 'The owner can reply.',
      updatedAt: now,
      itemsJson: [],
    });
    const question = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'What services do you offer?' },
      now,
      'wamid.ai-service',
    );
    expect(question?.portfolioAiSource).toBe('wamid.ai-service');
    expect(question?.portfolioAiWorkflow).toBe(true);
    expect(question?.response).toHaveProperty(
      'text',
      expect.stringContaining(
        'Available consultation or meeting options',
      ) as unknown,
    );
    const welcome = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Hi' },
      now,
      'wamid.hi',
    );
    expect(welcome?.portfolioAiSource).toBeUndefined();
  });

  it.each([
    'book a meeting',
    'I need a booking with shreemangal',
    'I need a booking with another business name',
    'Can I make a booking with the owner?',
    'Mujhe appointment chahiye',
  ])('keeps %s in the verified calendar flow', async (text) => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-only-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test-only-model');
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: true,
      welcomeText: 'Welcome!',
      fallbackText: 'The owner can reply.',
      updatedAt: now,
      itemsJson: [],
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text },
      now,
      'wamid.book',
    );
    expect(result?.portfolioAiSource).toBe('wamid.book');
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({
            stage: 'DATE',
            meetingTypeId: typeId,
          }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('shows slots immediately for a booking request with a date and never reserves one', async () => {
    const { service, tx, meetings } = setup();
    const slot = '2026-11-11T09:30:00.000Z';
    meetings.slots.mockResolvedValue([slot]);
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Mujhe appointment chahiye tomorrow at 3 pm' },
      now,
      'wamid.booking-with-date',
    );
    expect(result?.response).toMatchObject({
      text: expect.stringContaining(
        'Reply with a number to pick a time.',
      ) as unknown,
    });
    expect(meetings.slots).toHaveBeenCalledWith(
      clinicId,
      { meetingTypeId: typeId, date: '2026-11-11' },
      tx,
    );
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: object };
    };
    expect(saved.data.botContextJson).toMatchObject({
      stage: 'SLOT',
      slotChoices: [slot],
    });
  });

  it('asks the customer to choose when two meeting types can be booked', async () => {
    const { service, tx, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: {
        ...policy,
        meetingTypes: [
          ...policy.meetingTypes,
          { id: bookingId, name: 'Review', durationMinutes: 30, active: true },
        ],
      },
    });
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Mujhe appointment chahiye' },
      now,
      'wamid.two-types',
    );
    expect(result?.response).toMatchObject({
      text: expect.stringMatching(
        /Consultation[\s\S]*Review[\s\S]*Choose a meeting type/,
      ) as unknown,
    });
    expect(meetings.slots).not.toHaveBeenCalled();
  });

  it('asks for a new date after finding no slots and does not reuse the old date on yes', async () => {
    const { service, tx, meetings } = setup();
    meetings.slots.mockResolvedValue([]);
    const active = {
      ...conversation,
      botContextJson: {
        flow: 'BUSINESS_WHATSAPP_V1',
        stage: 'DATE',
        meetingTypeId: typeId,
        preference: { date: '2026-11-11' },
        updatedAt: now.toISOString(),
      },
    };
    const unavailable = await service.process(
      tx as never,
      active,
      { type: 'TEXT', text: 'yes' },
      now,
      'wamid.no-slots',
    );
    expect(unavailable?.response).toMatchObject({
      text: expect.stringContaining('No open times') as unknown,
    });
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: object };
    };
    expect(saved.data.botContextJson).not.toHaveProperty('preference');
    const availabilityLookups = meetings.slots.mock.calls.length;
    expect(availabilityLookups).toBe(8);
    await service.process(
      tx as never,
      {
        ...active,
        botContextJson: saved.data.botContextJson,
      },
      { type: 'TEXT', text: 'yes' },
      new Date(now.getTime() + 1000),
      'wamid.no-stale-date',
    );
    expect(meetings.slots).toHaveBeenCalledTimes(availabilityLookups);
  });

  it.each([
    ['Hi', false, false],
    ['Website banwani hai, price kya hai?', true, false],
    ['Website price, kitne din aur payment kaise?', true, false],
    ['Bhai website banwani h, kitna kharcha aayega?', true, false],
    ['Kya website ₹5000 mein bana doge?', true, false],
    ['Mujhe free website doge?', true, false],
    ['Book a meeting', true, false],
    ['Mujhe owner se baat karni hai', true, false],
  ])(
    'routes %s without creating a booking',
    async (incoming, usesAi, handoff) => {
      vi.stubEnv('OPENROUTER_API_KEY', 'test-only-key');
      vi.stubEnv('OPENROUTER_MODEL', 'test-only-model');
      const { service, tx, meetings } = setup();
      tx.portfolioAssistant.findUnique.mockResolvedValue({
        aiEnabled: true,
        welcomeText: 'Welcome!',
        fallbackText: 'The owner can reply.',
        updatedAt: now,
        itemsJson: [],
      });

      const result = await service.process(
        tx as never,
        conversation,
        { type: 'TEXT', text: incoming },
        now,
        'wamid.phase-two',
      );

      expect(result?.portfolioAiSource).toBe(
        usesAi ? 'wamid.phase-two' : undefined,
      );
      const humanTransition = expect.objectContaining({
        data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
      }) as unknown;
      if (handoff) {
        expect(tx.conversation.updateMany).toHaveBeenCalledWith(
          humanTransition,
        );
      } else {
        expect(tx.conversation.updateMany).not.toHaveBeenCalledWith(
          humanTransition,
        );
      }
      expect(meetings.requestInTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['book a meeting', 'DATE'],
    ['I need appointment', 'DATE'],
    ['inquiry', 'INQUIRY_NAME'],
    ['my bookings', 'BOOKINGS'],
  ] as const)(
    'keeps validated %s workflow in BOT mode without AI: %s',
    async (input, stage) => {
      const { service, tx, meetings, inquiries } = setup();
      tx.portfolioAssistant.findUnique.mockResolvedValue(null);
      vi.stubEnv('OPENROUTER_API_KEY', '');
      vi.stubEnv('OPENROUTER_MODEL', '');

      const result = await service.process(
        tx as never,
        conversation,
        { type: 'TEXT', text: input },
        now,
        'wamid.no-ai',
      );

      expect(result?.response).toMatchObject({ type: 'TEXT' });
      expect(result?.portfolioAiSource).toBe('wamid.no-ai');
      expect(result?.portfolioAiWorkflow).toBe(true);
      expect(meetings.requestInTransaction).not.toHaveBeenCalled();
      expect(meetings.cancelForCustomer).not.toHaveBeenCalled();
      expect(inquiries.completeGuidedInquiry).not.toHaveBeenCalled();
      expect(tx.conversation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            botContextJson: expect.objectContaining({ stage }) as unknown,
          }) as unknown,
        }) as unknown,
      );
      for (const [update] of tx.conversation.updateMany.mock.calls) {
        expect(update).not.toEqual(
          expect.objectContaining({
            data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
          }),
        );
      }
    },
  );

  it('keeps booking intake active when AI is enabled but credentials are absent', async () => {
    const { service, tx } = setup();
    vi.stubEnv('OPENROUTER_API_KEY', '');
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'I need appointment' },
      now,
      'wamid.booking-no-key',
    );
    expect(result?.portfolioAiSource).toBe('wamid.booking-no-key');
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(result?.response?.type).toBe('TEXT');
    for (const [update] of tx.conversation.updateMany.mock.calls) {
      expect(update).not.toEqual(
        expect.objectContaining({
          data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
        }),
      );
    }
  });

  it('preserves the booking state when selecting a meeting type without AI', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue(null);
    vi.stubEnv('OPENROUTER_API_KEY', '');
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'TYPE',
          typeChoices: [typeId],
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: '1' },
      new Date(now.getTime() + 1000),
      'wamid.select-type-offline',
    );
    expect(result?.portfolioAiSource).toBe('wamid.select-type-offline');
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(result?.response).toMatchObject({ type: 'TEXT' });
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({ stage: 'DATE' }) as unknown,
        }) as unknown,
      }) as unknown,
    );
    for (const [update] of tx.conversation.updateMany.mock.calls) {
      expect(update).not.toEqual(
        expect.objectContaining({
          data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
        }),
      );
    }
  });

  it('records an unsupported question in the owner Inbox before acknowledging it without AI', async () => {
    const { service, tx, inquiries } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue(null);
    vi.stubEnv('OPENROUTER_API_KEY', '');
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'Can you guarantee a 50 percent discount?' },
      now,
      'wamid.unknown-offline',
    );
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        sourceMessageId: 'wamid.unknown-offline',
        subject: 'Can you guarantee a 50 percent discount?',
      }) as unknown,
      'Can you guarantee a 50 percent discount?',
    );
    expect(result?.response).toMatchObject({
      type: 'TEXT',
      text: defaultBusinessAssistantText.fallbackText,
    });
    expect(result?.portfolioAiSource).toBe('wamid.unknown-offline');
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(tx.conversation.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
      }) as unknown,
    );
  });

  it('tags deterministic booking drafts for AI rewriting rather than direct send', async () => {
    const { service, tx } = setup();
    const result = await service.process(
      tx as never,
      conversation,
      { type: 'TEXT', text: 'book a meeting' },
      now,
      'wamid.dynamic-booking',
    );
    expect(result?.portfolioAiSource).toBe('wamid.dynamic-booking');
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(result?.portfolioGreeting).toBeUndefined();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          botContextJson: expect.objectContaining({
            stage: 'DATE',
            meetingTypeId: typeId,
          }) as unknown,
        }) as unknown,
      }) as unknown,
    );
  });

  it('does not invent an answer when there is no signed source and AI is unavailable', async () => {
    const { service, tx } = setup();
    tx.portfolioAssistant.findUnique.mockResolvedValue(null);
    const result = await service.process(
      tx as never,
      conversation,
      {
        type: 'TEXT',
        text: 'Can you create a custom order for me?',
      },
      now,
    );
    expect(result?.response).toBeUndefined();
    expect(result?.portfolioOwnerHandoffSource).toBeUndefined();
    expect(tx.conversation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
      }) as unknown,
    );
  });
  it('replays the fintech lead and meeting-offer acceptance without losing context', async () => {
    const { service, tx, inquiries, meetings } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: { ...policy, mode: 'REQUEST_ONLY' },
    });
    const lead = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
        },
      },
      {
        type: 'TEXT',
        text: 'I want fintech website my business is typological',
      },
      now,
      'wamid.fintech',
    );
    expect(lead?.response).toHaveProperty(
      'text',
      expect.stringContaining('You can also request a meeting.'),
    );
    const first = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          stage: string;
          pendingOffer?: { kind: string; sourceMessageId: string };
          customerMemory: {
            businessName: { value: string };
            requirement: { value: string };
          };
        };
      };
    };
    expect(first.data.botContextJson).toMatchObject({
      stage: 'MENU',
      pendingOffer: {
        kind: 'MEETING_REQUEST',
        sourceMessageId: 'wamid.fintech',
      },
      customerMemory: {
        businessName: { value: 'typological' },
        requirement: { value: 'fintech website' },
      },
    });

    const accepted = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: first.data.botContextJson,
      },
      { type: 'TEXT', text: 'Yes' },
      new Date(now.getTime() + 1000),
      'wamid.accept',
    );
    expect(accepted?.response).toHaveProperty(
      'text',
      expect.stringContaining('date'),
    );
    const second = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          stage: string;
          inquiryCompany?: string;
          pendingOffer?: unknown;
        };
      };
    };
    expect(second.data.botContextJson.stage).toBe('INQUIRY_DATE');
    expect(second.data.botContextJson.inquiryCompany).toBe('typological');
    expect(second.data.botContextJson.pendingOffer).toBeUndefined();
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledTimes(1);
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it.each([
    'Yes I want a meeting',
    'Please request a meeting',
    'Yes please request a meeting',
  ])(
    'starts an explicit meeting request %s when AI is offline',
    async (message) => {
      const { service, tx } = setup();
      vi.stubEnv('OPENROUTER_API_KEY', '');
      vi.stubEnv('OPENROUTER_MODEL', '');
      tx.portfolioAssistant.findUnique.mockResolvedValue({
        aiEnabled: false,
        welcomeText: defaultBusinessAssistantText.welcomeText,
        fallbackText: defaultBusinessAssistantText.fallbackText,
        itemsJson: [],
        updatedAt: now,
      });
      tx.portfolioCalendar.findUnique.mockResolvedValue({
        policyJson: { ...policy, mode: 'REQUEST_ONLY' },
      });
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            updatedAt: now.toISOString(),
          },
        },
        { type: 'TEXT', text: message },
        now,
        'wamid.offline-meeting',
      );
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining('business or company name'),
      );
      const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: { stage: string } };
      };
      expect(saved.data.botContextJson.stage).toBe('INQUIRY_COMPANY');
    },
  );

  it('declines a pending meeting offer without starting a booking', async () => {
    const { service, tx, meetings } = setup();
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
          pendingOffer: {
            kind: 'MEETING_REQUEST',
            sourceMessageId: 'wamid.offer',
            expiresAt: new Date(now.getTime() + 60_000).toISOString(),
          },
        },
      },
      { type: 'TEXT', text: 'No thanks' },
      now,
      'wamid.decline',
    );
    expect(result?.response).toHaveProperty(
      'text',
      expect.stringContaining('No problem'),
    );
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { stage: string; pendingOffer?: unknown } };
    };
    expect(saved.data.botContextJson.stage).toBe('MENU');
    expect(saved.data.botContextJson.pendingOffer).toBeUndefined();
    expect(meetings.requestInTransaction).not.toHaveBeenCalled();
  });

  it('clears a meeting offer when a new unrelated question supersedes it', async () => {
    const { service, tx } = setup();
    await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
          pendingOffer: {
            kind: 'MEETING_REQUEST',
            sourceMessageId: 'wamid.old-offer',
            expiresAt: new Date(now.getTime() + 60_000).toISOString(),
          },
        },
      },
      { type: 'TEXT', text: 'What is your pricing?' },
      now,
      'wamid.new-question',
    );
    const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { pendingOffer?: unknown } };
    };
    expect(saved.data.botContextJson.pendingOffer).toBeUndefined();
  });

  it.each(['MENU', 'portfolio:menu', 'start'])(
    'routes explicit %s through dynamic AI rather than the greeting exemption',
    async (command) => {
      const { service, tx } = setup();
      const source = 'wamid.menu.' + command;
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            updatedAt: now.toISOString(),
          },
        },
        { type: 'TEXT', text: command },
        now,
        source,
      );
      expect(result?.portfolioGreeting).toBeUndefined();
      expect(result?.portfolioAiSource).toBe(source);
      expect(result?.portfolioAiWorkflow).toBe(true);
    },
  );

  it('keeps the bot active for MENU during AI outage without leaking a canned menu', async () => {
    const { service, tx } = setup();
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('OPENROUTER_MODEL', '');
    tx.portfolioAssistant.findUnique.mockResolvedValue({
      aiEnabled: false,
      welcomeText: defaultBusinessAssistantText.welcomeText,
      fallbackText: defaultBusinessAssistantText.fallbackText,
      itemsJson: [],
      updatedAt: now,
    });
    const source = 'wamid.menu.offline';
    const result = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'MENU' },
      now,
      source,
    );
    expect(result?.portfolioGreeting).toBeUndefined();
    expect(result?.portfolioAiSource).toBe(source);
    expect(result?.portfolioAiWorkflow).toBe(true);
    expect(tx.conversation.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mode: 'HUMAN' }) as unknown,
      }),
    );
  });

  it.each([
    { firstContact: false, extraAction: 'OWNER' as const },
    { firstContact: true, extraAction: 'OWNER' as const },
    { firstContact: false, extraAction: 'INQUIRY' as const },
    { firstContact: true, extraAction: 'INQUIRY' as const },
  ])(
    'preserves meeting plus $extraAction with first-contact=$firstContact',
    async ({ firstContact, extraAction }) => {
      const { service, tx, inquiries } = setup();
      if (firstContact)
        tx.patient.findFirstOrThrow.mockResolvedValue({ name: null });
      tx.portfolioCalendar.findUnique.mockResolvedValue({
        policyJson: { ...policy, mode: 'REQUEST_ONLY' },
      });
      const source = 'wamid.two-actions';
      const result = await service.process(
        tx as never,
        {
          ...conversation,
          botState: firstContact ? 'IDLE' : 'PORTFOLIO_MENU',
          botContextJson: {
            flow: 'BUSINESS_WHATSAPP_V1',
            stage: 'MENU',
            updatedAt: now.toISOString(),
          },
        },
        {
          type: 'TEXT',
          text: 'Please set up a meeting and ask the owner to contact me',
        },
        now,
        source,
        {
          clinicId,
          sourceMessageId: source,
          conversationId: conversation.id,
          observedLastInboundAt: null,
          observedLastInboundSource: null,
          observedAutomationRevision: 0,
          intent: 'BOOK',
          actions: ['BOOK', extraAction],
          facts: {},
        },
      );
      expect(result?.response).toHaveProperty(
        'text',
        expect.stringContaining('also saved your request for the owner'),
      );
      expect(result).toMatchObject({
        portfolioAiSource: source,
        portfolioAiWorkflow: true,
      });
      expect(result).not.toHaveProperty('portfolioGreeting');
      expect(inquiries.recordInboundInTransaction).toHaveBeenCalledWith(
        tx,
        clinicId,
        expect.objectContaining({
          sourceMessageId: source,
          subject:
            'Customer requested a meeting and additional business action',
        }) as unknown,
        'Please set up a meeting and ask the owner to contact me',
      );
      const saved = tx.conversation.updateMany.mock.lastCall?.[0] as {
        data: { botContextJson: { stage: string } };
      };
      expect(saved.data.botContextJson.stage).toBe(
        firstContact ? 'CONTACT_NAME' : 'INQUIRY_COMPANY',
      );
    },
  );

  it('answers owner name and guides configured bookings by type name, haan date confirmation, conflicting dates, meridiem check, and closest slot fallback', async () => {
    const { service, tx, meetings } = setup();
    meetings.slots.mockResolvedValue([
      '2026-11-11T04:30:00.000Z',
      '2026-11-11T09:30:00.000Z',
    ]);

    const first = await service.process(
      tx as never,
      conversation,
      {
        type: 'TEXT',
        text: 'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      },
      now,
      'wamid.hinglish.book.1',
    );
    expect(first?.response).toHaveProperty(
      'text',
      expect.stringContaining('Which day would you like to meet?'),
    );
    expect(first?.response).toHaveProperty(
      'text',
      expect.stringContaining('Published business owner: Solo Owner.'),
    );

    const byName = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'TYPE',
          meetingTypeId: typeId,
          typeChoices: [typeId],
          preference: { date: '2026-11-11' },
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'Consultation' },
      now,
      'wamid.type.name',
    );
    expect(byName?.response).toHaveProperty(
      'text',
      expect.stringContaining('Consultation'),
    );

    const confirmDate = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'DATE',
          meetingTypeId: typeId,
          preference: { date: '2026-11-11' },
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'haan' },
      now,
      'wamid.date.haan',
    );
    expect(confirmDate?.response).toHaveProperty(
      'text',
      expect.stringContaining('Reply with a number to pick a time.'),
    );

    const ambig = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'SLOT',
          meetingTypeId: typeId,
          date: '2026-11-11',
          slotChoices: ['2026-11-11T09:30:00.000Z'],
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: '2026-12-01 or 2026-12-02' },
      now,
      'wamid.slot.conflicting-dates',
    );
    expect(ambig?.response).toHaveProperty(
      'text',
      expect.stringContaining('Please send one clear day'),
    );

    const ambigMeridiem = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'SLOT',
          meetingTypeId: typeId,
          date: '2026-11-11',
          slotChoices: ['2026-11-11T09:30:00.000Z'],
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: '3 baje' },
      now,
      'wamid.slot.3baje',
    );
    expect(ambigMeridiem?.response).toHaveProperty(
      'text',
      expect.stringContaining('Please add AM or PM'),
    );

    const closest = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'SLOT',
          meetingTypeId: typeId,
          date: '2026-11-11',
          slotChoices: ['2026-11-11T09:30:00.000Z'],
          updatedAt: now.toISOString(),
        },
      },
      { type: 'TEXT', text: 'tomorrow 4 pm' },
      now,
      'wamid.slot.closest',
    );
    expect(closest?.response).toHaveProperty(
      'text',
      expect.stringContaining('Closest open times:'),
    );
  });

  it('persists an owner-review request when timings are unconfigured, while scrubbing poisoned provider businessName', async () => {
    const { service, tx, inquiries } = setup();
    tx.portfolioCalendar.findUnique.mockResolvedValue({
      policyJson: {
        ...policy,
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [],
          breaks: [],
        })),
      },
    });
    tx.patient.findFirstOrThrow.mockResolvedValue({
      name: null,
      whatsappE164: '+919999999999',
    });

    const firstTurn = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'IDLE',
        botContextJson: {
          customerMemory: {
            businessName: { value: 'Solo Studio', source: 'wamid.poison' },
          },
        },
      },
      {
        type: 'TEXT',
        text: 'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
      },
      now,
      'wamid.unconf.1',
    );
    expect(firstTurn?.response).toHaveProperty(
      'text',
      expect.stringContaining('Published business owner: Solo Owner.'),
    );
    const savedFirst = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: {
        botContextJson: {
          stage: string;
          pendingQuestion?: string;
          customerMemory?: { businessName?: unknown };
        };
      };
    };
    expect(savedFirst.data.botContextJson.stage).toBe('CONTACT_NAME');
    expect(savedFirst.data.botContextJson.pendingQuestion).toBe(
      'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
    );
    expect(
      savedFirst.data.botContextJson.customerMemory?.businessName,
    ).toBeUndefined();

    const secondTurn = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: savedFirst.data.botContextJson as Prisma.JsonValue,
      },
      { type: 'TEXT', text: 'Ankur' },
      now,
      'wamid.unconf.2',
    );
    expect(inquiries.recordInboundInTransaction).toHaveBeenCalledWith(
      tx,
      clinicId,
      expect.objectContaining({
        sourceMessageId: 'wamid.unconf.2',
        customerName: 'Ankur',
        subject: 'Meeting request (booking timings not configured)',
      }) as unknown,
      'Apke owner ka name kya hai mujhe appointment milne ka book kar do',
    );
    expect(secondTurn?.response).toHaveProperty(
      'text',
      expect.stringContaining(
        'Online booking timings are not configured yet, so you can leave a meeting request for the owner to review.',
      ),
    );
    expect(secondTurn?.response).toHaveProperty(
      'text',
      expect.stringContaining('Published business owner: Solo Owner.'),
    );

    const poisonedTurn = await service.process(
      tx as never,
      {
        ...conversation,
        botState: 'PORTFOLIO_MENU',
        botContextJson: {
          flow: 'BUSINESS_WHATSAPP_V1',
          stage: 'MENU',
          customerMemory: {
            businessName: { value: 'Solo Studio', source: 'wamid.poison2' },
          },
          updatedAt: now.toISOString(),
        },
      },
      {
        type: 'TEXT',
        text: 'To mere business ka name Solo Studio kaise hai ?',
      },
      now,
      'wamid.unconf.3',
    );
    const savedPoisoned = tx.conversation.updateMany.mock.lastCall?.[0] as {
      data: { botContextJson: { customerMemory?: { businessName?: unknown } } };
    };
    expect(
      savedPoisoned.data.botContextJson.customerMemory?.businessName,
    ).toBeUndefined();
    expect(poisonedTurn?.portfolioAiSource).toBe('wamid.unconf.3');
  });
});
