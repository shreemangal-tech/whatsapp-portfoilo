/** Owner-facing diagnostics only; these are never customer business replies. */
const explanations: Readonly<Record<string, string>> = {
  deadline:
    'AI reply verification or generation timed out. The reply was not sent. Automatic mode remains available; the owner can reply from Inbox.',
  provider_error:
    'The AI provider was temporarily unavailable. The reply was not sent. Automatic mode remains available; the owner can reply from Inbox.',
  configuration_unavailable:
    'AI replies are unavailable. Check that AI replies are enabled and the server has a configured AI provider and model.',
  budget_unavailable:
    'The AI reply allowance or concurrency limit was reached. Check business AI usage and limits, or reply from Inbox.',
  no_eligible_facts:
    'No eligible published business information was available for this reply. Publish the business information or reply from Inbox.',
  insufficient_evidence:
    'AI could not answer from the published business information. The owner needs to review the question and reply from Inbox.',
  verification_rejected:
    'AI reply verification rejected the proposed answer. It was not sent. The owner needs to review the question and reply from Inbox.',
  generation_unusable:
    'The AI provider returned an unusable answer. Check the configured model and reply from Inbox.',
  verification_unusable:
    'The AI provider returned an unusable verification result. Check the configured model and reply from Inbox.',
  invalid_evidence:
    'The proposed AI reply contained unsupported information. It was not sent. Review the published answers or reply from Inbox.',
};

export function portfolioAiFailure(reason: string) {
  const known = Object.hasOwn(explanations, reason)
    ? reason
    : 'configuration_unavailable';
  return {
    code: `BUSINESS_AI_${known.toUpperCase()}`,
    message:
      explanations[known] ??
      explanations.configuration_unavailable ??
      'AI reply unavailable.',
  };
}

export function portfolioAiFailureMessage(code: string): string | undefined {
  return code.startsWith('BUSINESS_AI_')
    ? explanations[code.slice('BUSINESS_AI_'.length).toLowerCase()]
    : undefined;
}
