// Synthetic candidate-image probe: no database access, jobs or WhatsApp sends.
const { isNaturalBookingRequest } =
  await import('/app/dist/portfolio/portfolio-booking-preference.js');
const { meetingOfferDecision } =
  await import('/app/dist/portfolio/portfolio-turn-repair.js');
const { selectWorkflowAnswer } =
  await import('/app/dist/portfolio/portfolio-openrouter.service.js');
const message = 'Yes please request a meeting';
const routed =
  isNaturalBookingRequest(message) &&
  meetingOfferDecision(message) === 'ACCEPT';
if (!routed)
  throw new Error('Offer acceptance did not route into meeting intake');
for (const input of [
  'Yes please request a meeting cancelled',
  'Yes please request a meeting but not now',
]) {
  if (
    isNaturalBookingRequest(input) ||
    meetingOfferDecision(input) === 'ACCEPT'
  )
    throw new Error('Unsafe acceptance');
}
const nativeFetch = globalThis.fetch;
let calls = 0;
globalThis.fetch = async (...args) => {
  if (++calls > 6) throw new Error('Synthetic call limit exceeded');
  return nativeFetch(...args);
};
const cases = [
  [
    'Your project details are saved. To request a meeting, please reply with your name. This is not a confirmed appointment.',
    /\bname\b/iu,
  ],
  [
    'Your name, company and project details are already saved. To continue your meeting request, please provide your preferred date and time. This is not a confirmed appointment.',
    /\b(?:date|time)\b/iu,
  ],
  [
    'Your name, company, project and preferred time are saved. To continue your meeting request, please provide your email address. This is not a confirmed appointment.',
    /\bemail\b/iu,
  ],
];
let failures = 0;
console.log(
  JSON.stringify({
    release: process.env.APP_RELEASE,
    model: process.env.OPENROUTER_MODEL,
    routed,
  }),
);
for (const [index, [canonical, nextField]] of cases.entries()) {
  const result = await selectWorkflowAnswer(message, canonical, [
    {
      question: 'General booking policy',
      answer: 'Contact the owner directly to schedule a time.',
    },
  ]);
  const passed =
    !!result &&
    nextField.test(result.reply) &&
    !/contact the owner directly/iu.test(result.reply);
  if (!passed) failures++;
  console.log(JSON.stringify({ case: index + 1, passed, result }));
}
console.log(
  JSON.stringify({ passed: cases.length - failures, failed: failures, calls }),
);
process.exitCode = failures ? 1 : 0;
