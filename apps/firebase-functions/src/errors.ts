export class BackendError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}
export function forbidden(): BackendError {
  return new BackendError(
    403,
    'FORBIDDEN',
    'You do not have access to this resource.',
  );
}
