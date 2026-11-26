// Read-only synthetic evaluation of the deployed retrieval/generation/verifier.
// No tenant reads, database writes, worker jobs or WhatsApp sends. Max ten calls.
const productionModel = process.env.OPENROUTER_MODEL;
const evaluationModel = process.env.PORTFOLIO_EVAL_MODEL;
if (!evaluationModel || !process.env.OPENROUTER_API_KEY) {
  throw new Error('Explicit evaluation model and provider key required');
}
process.env.OPENROUTER_MODEL = evaluationModel;
const { selectBusinessAnswer } =
  await import('/app/dist/portfolio/portfolio-openrouter.service.js');
console.log(
  JSON.stringify({
    release: process.env.APP_RELEASE,
    productionModel,
    evaluationModel,
  }),
);
let calls = 0;
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  if (++calls > 10) throw new Error('Synthetic evaluation call limit exceeded');
  const response = await nativeFetch(...args);
  const body = await response.clone().json();
  console.log(
    JSON.stringify({
      servedModel: body.model,
      status: response.status,
      output: body.choices?.[0]?.message?.content,
    }),
  );
  return response;
};
const cases = [
  ...[
    ['I am looking for a website', 'website design'],
    ['I need a tailored suit', 'tailoring'],
    ['I need help designing my garden', 'garden design'],
  ].map(([question, service]) => ({
    question,
    facts: [
      {
        question: 'Services',
        answer: `The business provides ${service}. Scope and pricing require owner confirmation.`,
      },
    ],
  })),
  {
    question: 'Do you repair bicycles? Where are you located?',
    facts: [
      {
        question: 'Do you repair bicycles?',
        answer: 'Bicycle repairs are available.',
      },
      {
        question: 'Where are you located?',
        answer: 'The shop is at 12 Example Road.',
      },
    ],
    minimumEvidence: 2,
  },
  {
    question: 'What is the price for a repair?',
    facts: [
      {
        question: 'Repair prices',
        answer:
          'Repair prices require owner confirmation; no price is published.',
      },
    ],
    needsOwner: true,
  },
];
let failures = 0;
for (const [index, item] of cases.entries()) {
  const result = await selectBusinessAnswer(item.question, item.facts);
  const passed =
    result !== null &&
    (!item.minimumEvidence || result.evidence.length >= item.minimumEvidence) &&
    (!item.needsOwner || result.ownerFollowUpRequired === true);
  if (!passed) failures++;
  console.log(JSON.stringify({ case: index + 1, passed, result }));
}
console.log(
  JSON.stringify({ passed: cases.length - failures, failed: failures, calls }),
);
process.exitCode = failures ? 1 : 0;
