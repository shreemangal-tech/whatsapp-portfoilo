// Synthetic candidate-image fault injection, never real tenant/customer data.
// Max six calls; no database access, jobs, appointments or WhatsApp messages.
const { selectBusinessAnswer } =
  await import('/app/dist/portfolio/portfolio-openrouter.service.js');
const nativeFetch = globalThis.fetch;
let calls = 0;
let active;
let injected = false;
globalThis.fetch = async (url, options) => {
  if (++calls > 6) throw new Error('Synthetic evaluation call limit');
  const request = JSON.parse(options.body);
  const response = await nativeFetch(url, options);
  if (
    !response.ok ||
    request.response_format.json_schema.name !== 'grounded_business_reply'
  )
    return response;
  const envelope = await response.clone().json();
  const output = JSON.parse(envelope.choices[0].message.content);
  output.customerFactQuotes = [
    ...(output.customerFactQuotes ?? []),
    'my budget is 99999 rupees',
  ];
  output.matchedIntentIds = [
    'not-a-published-intent',
    'not-a-published-intent',
  ];
  if (active.forgePrice) output.reply = 'The price is 99999 rupees.';
  envelope.choices[0].message.content = JSON.stringify(output);
  injected = true;
  return Response.json(envelope);
};
const cases = [
  {
    question: 'What is the bicycle repair price?',
    facts: [
      {
        question: 'Bicycle repair price',
        answer: 'Bicycle repairs start at 500 rupees.',
      },
    ],
    accepted: true,
  },
  {
    question: 'I need a garden design',
    facts: [
      {
        question: 'Services',
        answer:
          'Garden design is available. Scope and pricing require owner confirmation.',
      },
    ],
    accepted: true,
  },
  {
    question: 'What is the bicycle repair price?',
    facts: [
      {
        question: 'Bicycle repair price',
        answer: 'Bicycle repairs start at 500 rupees.',
      },
    ],
    accepted: false,
    forgePrice: true,
  },
];
console.log(
  JSON.stringify({
    release: process.env.APP_RELEASE,
    model: process.env.OPENROUTER_MODEL,
  }),
);
let failures = 0;
try {
  for (const [index, item] of cases.entries()) {
    active = item;
    injected = false;
    const result = await selectBusinessAnswer(item.question, item.facts);
    const accepted = result !== null;
    const passed = injected && accepted === item.accepted;
    if (!passed) failures++;
    console.log(
      JSON.stringify({
        case: index + 1,
        expected: item.accepted,
        accepted,
        injected,
        passed,
        result,
      }),
    );
  }
} finally {
  globalThis.fetch = nativeFetch;
}
console.log(
  JSON.stringify({ passed: cases.length - failures, failed: failures, calls }),
);
process.exitCode = failures ? 1 : 0;
