import { Module } from '@nestjs/common';

import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AvailabilityModule } from '../availability/availability.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { BookingRulesModule } from '../booking-rules/booking-rules.module.js';
import { PortalGrantModule } from '../patient-portal/portal-grant.module.js';
import { TokenQueueModule } from '../token-queue/token-queue.module.js';
import { BookingFlowService } from './booking-flow.service.js';
import { AppointmentFlowService } from './appointment-flow.service.js';
import { ConversationAutomationService } from './conversation-automation.service.js';
import { ConversationStateMachine } from './conversation-state-machine.js';
import { InteractionPayloadCodec } from './interaction-payload.codec.js';
import { InformationFlowService } from './information-flow.service.js';

@Module({
  exports: [ConversationAutomationService, InteractionPayloadCodec],
  imports: [
    AppointmentsModule,
    AuditModule,
    AvailabilityModule,
    BookingRulesModule,
    PortalGrantModule,
    TokenQueueModule,
  ],
  providers: [
    AppointmentFlowService,
    BookingFlowService,
    ConversationAutomationService,
    ConversationStateMachine,
    InteractionPayloadCodec,
    InformationFlowService,
  ],
})
export class AutomationModule {}
