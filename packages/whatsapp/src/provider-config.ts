export interface WhatsAppProviderConfig {
  appSecret?: string;
  previousAppSecret?: string;
  graphApiBaseUrl: string;
  graphApiVersion: string;
  requestTimeoutMs: number;
  onboardingRetryAttempts?: 1 | 3;
}
