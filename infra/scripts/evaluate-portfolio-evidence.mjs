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
  let phase = 'fetch';
  let response;
  let envelope;
  try {
    response = await nativeFetch(url, options);
    console.log(
      JSON.stringify({
        event: 'PROBE_HTTP',
        call: calls,
        stage: request.response_format.json_schema.name,
        status: response.status,
      }),
    );
    phase = 'response_json';
    envelope = await response.clone().json();
    console.log(
      JSON.stringify({
        event: 'PROBE_ENVELOPE',
        call: calls,
        finishReason: [
          'stop',
          'length',
          'content_filter',
          'error',
          'tool_calls',
        ].includes(envelope.choices?.[0]?.finish_reason)
          ? envelope.choices[0].finish_reason
          : 'other',
        contentIsString:
          typeof envelope.choices?.[0]?.message?.content === 'string',
      }),
    );
    phase = 'generated_json';
    if (
      !response.ok ||
      request.response_format.json_schema.name !== 'grounded_business_reply'
    )
      return response;
    const output = JSON.parse(envelope.choices[0].message.content);
    if (
      !output ||
      typeof output !== 'object' ||
      Array.isArray(output) ||
      (output.customerFactQuotes !== undefined &&
        !Array.isArray(output.customerFactQuotes))
    ) {
      console.log(
        JSON.stringify({
          event: 'PROBE_INJECTION_SKIPPED',
          reason: 'unexpected_generation_shape',
        }),
      );
      return response;
    }
    phase = 'inject';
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
    const modified = Response.json(envelope);
    injected = true;
    return modified;
  } catch (error) {
    const names = [
      'Error',
      'TypeError',
      'SyntaxError',
      'AbortError',
      'TimeoutError',
      'AggregateError',
    ];
    const codes = [
      'ECONNRESET',
      'ECONNREFUSED',
      'ENOTFOUND',
      'EAI_AGAIN',
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
      'UND_ERR_SOCKET',
    ];
    const code = error?.cause?.code ?? error?.code;
    console.log(
      JSON.stringify({
        event: 'PROBE_ERROR',
        call: calls,
        phase,
        errorName: names.includes(error?.name) ? error.name : 'other',
        transportCode: codes.includes(code) ? code : null,
      }),
    );
    // Probe decoding failures must not masquerade as application transport
    // failures. Let the original application validate the unchanged response.
    if (response) return response;
    throw error;
  }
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
