import type { ProviderInboundContent } from './messaging-provider.js';

export type DeliveryStatus =
  'DELIVERED' | 'FAILED' | 'QUEUED' | 'READ' | 'RECEIVED' | 'SENT';
export function nextDeliveryStatus(
  current: DeliveryStatus,
  incoming: 'DELIVERED' | 'FAILED' | 'READ' | 'SENT',
): DeliveryStatus {
  if (current === 'READ' || incoming === 'READ') return 'READ';
  if (current === 'DELIVERED' || incoming === 'DELIVERED') return 'DELIVERED';
  if (current === 'FAILED' || incoming === 'FAILED') return 'FAILED';
  return 'SENT';
}
export function inboundMessageType(
  content: ProviderInboundContent,
):
  | 'AUDIO'
  | 'DOCUMENT'
  | 'IMAGE'
  | 'INTERACTIVE'
  | 'LOCATION'
  | 'TEXT'
  | 'UNSUPPORTED' {
  if (content.type === 'BUTTON_REPLY' || content.type === 'LIST_REPLY')
    return 'INTERACTIVE';
  return content.type;
}
export function inboundInboxText(
  content: ProviderInboundContent,
): string | null {
  if (content.type === 'TEXT') return content.text;
  if (content.type === 'BUTTON_REPLY' || content.type === 'LIST_REPLY')
    return `Selected: ${content.title}`;
  if (content.type === 'DOCUMENT')
    return content.caption ?? content.filename ?? null;
  if (content.type === 'IMAGE' || content.type === 'AUDIO')
    return content.caption ?? null;
  if (content.type === 'LOCATION')
    return content.name ?? content.address ?? 'Shared a location';
  return null;
}
