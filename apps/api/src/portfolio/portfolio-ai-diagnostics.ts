import { Logger } from '@nestjs/common';

const logger = new Logger('PortfolioAiDiagnostics');
const safeFields = new Set([
  'factIds',
  'reply',
  'complete',
  'missingTopics',
  'matchedIntentIds',
  'ownerFollowUpRequired',
  'customerFactQuotes',
  'requestCoverage',
  'excerpt',
  'disposition',
  'supported',
]);

/** Log validation structure only. Never include prompts, replies or credentials. */
export function reportAiRejection(
  stage:
    | 'generation'
    | 'verification'
    | 'lead_extraction'
    | 'lead_verification'
    | 'intent_compilation',
  reason: string,
  issues: readonly { code: string; path: readonly PropertyKey[] }[] = [],
): void {
  logger.warn({
    event: 'BUSINESS_AI_VALIDATION_REJECTED',
    stage,
    reason,
    ...(issues.length
      ? {
          issues: issues.slice(0, 6).map(({ code, path }) => ({
            code,
            path: path
              .slice(0, 6)
              .map((part) =>
                typeof part === 'number'
                  ? part
                  : typeof part === 'string' && safeFields.has(part)
                    ? part
                    : '<field>',
              ),
          })),
        }
      : {}),
  });
}
