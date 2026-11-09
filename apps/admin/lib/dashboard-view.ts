export function patientMessageFailureText(failureCode: string | null): string {
  if (failureCode === 'PROVIDER_AUTHENTICATION_FAILED') {
    return 'WhatsApp needs to be reconnected by your setup provider.';
  }
  if (
    failureCode === 'PROVIDER_RATE_LIMITED' ||
    failureCode === 'OUTBOUND_RETRY_EXHAUSTED'
  ) {
    return 'WhatsApp is temporarily busy. Your setup provider may need to retry this message.';
  }
  if (
    failureCode === 'OUTBOUND_QUEUE_UNAVAILABLE' ||
    failureCode === 'OUTBOUND_REPLAY_QUEUE_UNAVAILABLE'
  ) {
    return 'This message is waiting for the messaging service to recover.';
  }
  return 'WhatsApp could not deliver this message. Ask your setup provider to check it.';
}
