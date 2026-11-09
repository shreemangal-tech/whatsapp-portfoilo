export const handoffAcknowledgement =
  'Thanks — a receptionist has been requested. The automated assistant is now paused, and clinic staff can reply here.';

export const businessHandoffAcknowledgement =
  'Please send your inquiry here. The business owner can review it and reply directly on WhatsApp. Automated replies are now paused.';

export const isHandoffAcknowledgement = (text: string) =>
  text === handoffAcknowledgement || text === businessHandoffAcknowledgement;

export const receptionIntents = new Set([
  'reception',
  'human',
  'agent',
  'talk to reception',
]);
