export function whatsappConnectionReadiness(
  connection: {
    assetsStatus: string;
    callbackVerifiedAt: string | Date | null;
    connectionStatus: string;
    credentialsStatus: string;
    subscriptionStatus: string;
    phoneRegistrationStatus: string;
  } | null,
): string[] {
  if (connection === null) return ['CREDENTIALS_NOT_STORED'];
  const reasons: string[] = [];
  if (connection.connectionStatus === 'DISABLED') reasons.push('DISCONNECTED');
  if (connection.credentialsStatus === 'REVOKED')
    reasons.push('CREDENTIAL_REVOKED');
  else if (connection.credentialsStatus !== 'VALIDATED')
    reasons.push('CREDENTIALS_NOT_VALIDATED');
  if (connection.assetsStatus !== 'VALIDATED')
    reasons.push('PHONE_AND_WABA_NOT_VALIDATED');
  if (connection.callbackVerifiedAt === null)
    reasons.push('WEBHOOK_CALLBACK_NOT_VERIFIED');
  if (connection.subscriptionStatus !== 'SUBSCRIBED')
    reasons.push('WEBHOOK_NOT_SUBSCRIBED');
  if (connection.phoneRegistrationStatus !== 'REGISTERED')
    reasons.push('PHONE_NOT_REGISTERED');
  return reasons;
}
