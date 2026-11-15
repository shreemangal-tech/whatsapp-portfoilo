import { describe, expect, it } from 'vitest';

import {
  clinicMessageCapabilitiesSchema,
  createMessageTemplateSchema,
  providerMessageOptionSchema,
  providerTemplateEvidenceSchema,
  templatePurposeSchema,
  businessInquiryFollowUpPreview,
  businessMeetingTemplateMappings,
  updateMessageTemplateSchema,
} from './whatsapp-template.js';

describe('WhatsApp template contracts', () => {
  it('parses a clinic-facing message choice without exposing provider internals', () => {
    const option = providerMessageOptionSchema.parse({
      configuredTemplateId: null,
      description: 'Patient name, doctor, and appointment time.',
      id: '10000000-0000-4000-8000-000000000001',
      languageCode: 'en_US',
      languageLabel: 'English',
      preview: 'Hello [Patient name], your appointment is on [Date and time].',
      purpose: 'APPOINTMENT_REMINDER',
      status: 'NOT_SETUP',
      title: 'Simple appointment reminder',
    });

    expect(option).not.toHaveProperty('providerTemplateName');
    expect(option).not.toHaveProperty('provider');
    expect(option).not.toHaveProperty('approvalStatus');
    expect(option).not.toHaveProperty('parameterMappings');
  });

  it('parses safe provider-only verification evidence without components or credentials', () => {
    expect(
      providerTemplateEvidenceSchema.parse({
        approvalStatus: 'APPROVED',
        category: 'UTILITY',
        id: '10000000-0000-4000-8000-000000000002',
        isActive: true,
        languageCode: 'en_US',
        provider: 'META',
        providerTemplateName: 'patient_contact',
        purpose: 'PATIENT_CONTACT',
        updatedAt: '2026-08-12T06:00:00.000Z',
      }),
    ).toEqual({
      approvalStatus: 'APPROVED',
      category: 'UTILITY',
      id: '10000000-0000-4000-8000-000000000002',
      isActive: true,
      languageCode: 'en_US',
      provider: 'META',
      providerTemplateName: 'patient_contact',
      purpose: 'PATIENT_CONTACT',
      updatedAt: '2026-08-12T06:00:00.000Z',
    });
  });

  it('parses the clinic-safe message capability summary', () => {
    expect(
      clinicMessageCapabilitiesSchema.parse({
        appointmentConfirmationReady: false,
        reminderReady: true,
        staffFollowUpReady: false,
      }),
    ).toEqual({
      appointmentConfirmationReady: false,
      reminderReady: true,
      staffFollowUpReady: false,
    });
  });

  it('accepts safe utility templates with matching placeholder examples', () => {
    expect(
      createMessageTemplateSchema.parse({
        bodyText: 'Hello {{1}}, your appointment is on {{2}}.',
        category: 'UTILITY',
        exampleValues: ['Asha', '12 August at 10:00 AM'],
        footerText: 'Reply to change your appointment.',
        languageCode: 'en_US',
        name: 'appointment_reminder',
        parameterMappings: ['PATIENT_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
        purpose: 'APPOINTMENT_REMINDER',
      }),
    ).toMatchObject({
      name: 'appointment_reminder',
      parameterMappings: ['PATIENT_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
      purpose: 'APPOINTMENT_REMINDER',
    });
  });

  it('rejects unsafe names and missing or non-consecutive examples', () => {
    expect(
      createMessageTemplateSchema.safeParse({
        bodyText: 'Hello {{2}}.',
        exampleValues: [],
        languageCode: 'en_US',
        name: 'Appointment Reminder',
      }).success,
    ).toBe(false);
  });

  it('limits purpose assignments to deterministic V1 workflows', () => {
    expect(templatePurposeSchema.parse('APPOINTMENT_REMINDER')).toBe(
      'APPOINTMENT_REMINDER',
    );
    expect(templatePurposeSchema.parse('PATIENT_CONTACT')).toBe(
      'PATIENT_CONTACT',
    );
    expect(templatePurposeSchema.safeParse('DIAGNOSIS_FOLLOWUP').success).toBe(
      false,
    );
  });

  it('accepts only fixed messages for staff contact after 24 hours', () => {
    expect(
      createMessageTemplateSchema.parse({
        bodyText: 'Hello, you have a message from the clinic. Please reply.',
        exampleValues: [],
        languageCode: 'en_US',
        name: 'patient_contact',
        purpose: 'PATIENT_CONTACT',
      }).purpose,
    ).toBe('PATIENT_CONTACT');
    expect(
      createMessageTemplateSchema.safeParse({
        bodyText: 'Hello {{1}}, please reply.',
        exampleValues: ['Sample Patient'],
        languageCode: 'en_US',
        name: 'invalid_patient_contact',
        purpose: 'PATIENT_CONTACT',
      }).success,
    ).toBe(false);
  });

  it('rejects reminder mappings that do not match the placeholders', () => {
    expect(
      createMessageTemplateSchema.safeParse({
        bodyText: 'Hello {{1}}, your appointment is on {{2}}.',
        exampleValues: ['Asha', '12 August at 10:00 AM'],
        languageCode: 'en_US',
        name: 'appointment_reminder',
        parameterMappings: ['PATIENT_NAME'],
        purpose: 'APPOINTMENT_REMINDER',
      }).success,
    ).toBe(false);
  });

  it('requires at least one mutable setting', () => {
    expect(updateMessageTemplateSchema.safeParse({}).success).toBe(false);
    expect(
      updateMessageTemplateSchema.parse({
        isActive: true,
        parameterMappings: ['PATIENT_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
        purpose: 'APPOINTMENT_REMINDER',
      }),
    ).toEqual({
      isActive: true,
      parameterMappings: ['PATIENT_NAME', 'APPOINTMENT_LOCAL_DATETIME'],
      purpose: 'APPOINTMENT_REMINDER',
    });
  });
});

describe('business utility template mapping', () => {
  it('accepts an explicit status and date/time order', () => {
    const body = [{ type: 'BODY', text: 'Meeting {{1}} for {{2}}.' }];
    const mappings = ['MEETING_STATUS', 'MEETING_DATETIME'];
    expect(
      businessMeetingTemplateMappings(
        body,
        mappings,
        'BUSINESS_MEETING_STATUS',
      ),
    ).toEqual(mappings);
  });

  it('rejects links, non-positional parameters, and body text without a date/time placeholder', () => {
    for (const text of [
      'Join at https://example.test {{1}}',
      'Meeting {{when}}',
      'Meeting {{2}}',
      'Meeting time',
    ]) {
      expect(
        businessMeetingTemplateMappings(
          [{ type: 'BODY', text }],
          ['MEETING_DATETIME'],
          'BUSINESS_MEETING_REMINDER',
        ),
      ).toBeNull();
    }
    expect(
      businessMeetingTemplateMappings(
        [{ type: 'BODY', text: 'Meeting {{1}}' }, { type: 'BUTTONS' }],
        ['MEETING_DATETIME'],
        'BUSINESS_MEETING_REMINDER',
      ),
    ).toBeNull();
  });
});

describe('business inquiry follow-up templates', () => {
  it('uses the approved static body verbatim', () => {
    const body = 'Following up on the inquiry you sent.';
    expect(
      businessInquiryFollowUpPreview([{ type: 'BODY', text: body }], []),
    ).toBe(body);
  });

  it('rejects placeholders, links, and extra components', () => {
    expect(
      businessInquiryFollowUpPreview([{ type: 'BODY', text: 'Hi {{1}}' }], []),
    ).toBeNull();
    expect(
      businessInquiryFollowUpPreview(
        [{ type: 'BODY', text: 'https://example.test' }],
        [],
      ),
    ).toBeNull();
    expect(
      businessInquiryFollowUpPreview(
        [{ type: 'BODY', text: 'Follow-up' }, { type: 'BUTTONS' }],
        [],
      ),
    ).toBeNull();
  });
});
