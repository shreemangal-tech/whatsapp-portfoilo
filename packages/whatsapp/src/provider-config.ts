export interface WhatsAppProviderConfig {
  appSecret?: string;
  graphApiBaseUrl: string;
  graphApiVersion: string;
  requestTimeoutMs: number;
  onboardingRetryAttempts?: 1 | 3;
}
