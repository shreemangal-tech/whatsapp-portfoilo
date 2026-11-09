import { BackendError } from '../errors.js';

export const outboundError = (code: string, status = 409) =>
  new BackendError(
    status,
    code,
    'The WhatsApp message cannot be sent in the current state.',
  );
