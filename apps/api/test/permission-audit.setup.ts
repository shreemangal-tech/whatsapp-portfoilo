import { vi } from 'vitest';
import type * as LiveEventsModule from '../src/live-events/conversation-live-events.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
  throw new Error(
    'Permission audit requires a disposable database ending in _test.',
  );
}

// Only the dedicated permission-audit config uses this adapter. Production and
// the regular integration suite continue to require real Redis pub/sub.
vi.mock(
  '../src/live-events/conversation-live-events.service.js',
  async (importOriginal) => {
    const actual = await importOriginal<typeof LiveEventsModule>();
    return {
      ...actual,
      ConversationLiveEvents: class extends actual.ConversationLiveEvents {
        // Deliberately discard Nest's inherited ConfigService injection in this test adapter.
        // eslint-disable-next-line @typescript-eslint/no-useless-constructor
        constructor() {
          super();
        }
      },
    };
  },
);
