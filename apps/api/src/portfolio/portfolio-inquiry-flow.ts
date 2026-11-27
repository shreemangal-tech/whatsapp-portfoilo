import type {
  BusinessAssistantIntent,
  BusinessInquiryPreviewStage,
} from '@clinic/contracts';
import { ownerReplyExpectation } from './portfolio-whatsapp-menu.js';

const inquiryStages = {
  INQUIRY_NAME: {
    reminder: 'Please reply with your name, or reply MENU.',
    invalid: 'Please enter your name (up to 120 characters), or reply MENU.',
    maxLength: 120,
  },
  INQUIRY_TOPIC: {
    reminder: 'Please reply with an inquiry topic, or reply MENU.',
    invalid: 'Please enter a topic in 200 characters or fewer, or reply MENU.',
    maxLength: 200,
  },
  INQUIRY_DETAILS: {
    reminder: 'Please send your inquiry details, or reply MENU.',
    invalid: 'Please send your inquiry in up to 500 characters, or reply MENU.',
    maxLength: 500,
  },
} satisfies Record<BusinessInquiryPreviewStage, object>;

/** Canonical operational prompt; AI may rewrite it but cannot invent slots. */
export const meetingRequestCompanyPrompt =
  'What is your business or company name? If it is personal, reply Individual. Reply MENU to go back.';
export const meetingRequestDatePrompt =
  'What date and time work best for you? Try "tomorrow 3 PM" or "Dec 5 afternoon". Availability is not confirmed until the owner reviews it. Reply MENU to go back.';
export const meetingRequestDetailsPrompt =
  'What would you like to discuss? Please give a short reason for the meeting. The owner will review your preferred time, which is not confirmed yet. Reply MENU to exit.';

export const closedPortfolioFormReply =
  'The current form has been closed. Reply MENU to start again.';

export function isPortfolioInquiryStage(
  stage: string,
): stage is BusinessInquiryPreviewStage {
  return Object.hasOwn(inquiryStages, stage);
}

/** A question about how to continue an existing form, not the form value. */
export function isWorkflowHelpQuestion(input: string): boolean {
  return /^(?:how (?:can|do|should) i (?:request|book|proceed|continue|send|apply)|what (?:should|do) i (?:send|write|do)|kaise (?:request|book|bheju|karu)|request kaise)/iu.test(
    input.trim(),
  );
}

export function portfolioInquiryTurn(
  stage: BusinessInquiryPreviewStage,
  incoming: string,
  isText: boolean,
  route: { intent: BusinessAssistantIntent; text: string },
  meetingRequest = false,
  businessName?: string,
): { stage: BusinessInquiryPreviewStage | 'MENU'; reply: string } {
  const { invalid, maxLength } = inquiryStages[stage];
  const reminder =
    meetingRequest && stage === 'INQUIRY_DETAILS'
      ? meetingRequestDetailsPrompt
      : inquiryStages[stage].reminder;
  if (['SERVICES', 'BUSINESS_INFO', 'CUSTOM'].includes(route.intent)) {
    return { stage, reply: route.text + '\n\n' + reminder };
  }
  const question = looksLikeQuestion(incoming);
  // A question about *how to complete this form* is never the inquiry's
  // name or details; keep the current stage instead of submitting garbage.
  if (isWorkflowHelpQuestion(incoming)) return { stage, reply: reminder };
  if (
    (stage !== 'INQUIRY_DETAILS' && question) ||
    [
      'help',
      'skip',
      'back',
      'yes',
      'no',
      'inquiry',
      'book',
      'change',
      'my bookings',
    ].includes(incoming.toLowerCase()) ||
    route.intent !== 'UNKNOWN' ||
    /^portfolio:/i.test(incoming)
  ) {
    return {
      stage,
      reply: question
        ? "I don't have a published answer to that question. Reply OWNER to ask the business.\n\n" +
          reminder
        : reminder,
    };
  }
  if (
    !isText ||
    !incoming ||
    incoming.length > maxLength ||
    (stage === 'INQUIRY_NAME' && !/\p{L}/u.test(incoming))
  ) {
    return { stage, reply: invalid };
  }
  if (stage === 'INQUIRY_NAME') {
    return {
      stage: 'INQUIRY_TOPIC',
      reply: 'What is your inquiry about? Include your company if it helps.',
    };
  }
  if (stage === 'INQUIRY_TOPIC') {
    return {
      stage: 'INQUIRY_DETAILS',
      reply:
        'Send the details in up to 500 characters. The owner can reply here. If you prefer another contact method, include it only if you want to share it.',
    };
  }
  return {
    stage: 'MENU',
    reply: meetingRequest
      ? `Your meeting request has been saved for the owner. ${businessName?.trim() ? `${businessName.trim()} will connect with you shortly.` : 'They can contact you in this chat when available.'} The requested time is not confirmed yet.`
      : 'Your inquiry has been saved in the business inbox. ' +
        ownerReplyExpectation,
  };
}

export function looksLikeQuestion(input: string): boolean {
  return (
    /[?？]/u.test(input) ||
    /^(?:what|where|when|why|how|who|which|can (?:i|we|you)|could (?:i|we|you)|do you|is (?:it|there)|kya|kaise|kab|kahan|kitn[aei])\s/iu.test(
      input,
    ) ||
    /(?:^|\s)(?:क्या|कब|कहाँ|कहां|कैसे|कितना|कितने|कितनी)(?=\s|$)/u.test(
      input,
    ) ||
    /\b(?:kya|kitna|kitne|kitni|kahan|kaise|kab)\b/iu.test(input)
  );
}
