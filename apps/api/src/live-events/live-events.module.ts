import { Module } from '@nestjs/common';

import {
  CONVERSATION_LIVE_EVENT_BUS,
  ConversationLiveEvents,
} from './conversation-live-events.service.js';

@Module({
  exports: [CONVERSATION_LIVE_EVENT_BUS, ConversationLiveEvents],
  providers: [
    ConversationLiveEvents,
    {
      provide: CONVERSATION_LIVE_EVENT_BUS,
      useExisting: ConversationLiveEvents,
    },
  ],
})
export class LiveEventsModule {}
