import { PortfolioObligationResolutionService } from '../portfolio/turns/portfolio-obligation-resolution.service.js';
import { PortfolioObligationQueryService } from '../portfolio/turns/portfolio-obligation-query.service.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Sse,
  type MessageEvent,
  Inject,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  ConversationActionResult,
  ConversationAssignee,
  ConversationDetail,
  ConversationMessage,
  ConversationSummary,
  ConversationTemplateOption,
  QueuedManualMessage,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import {
  CONVERSATION_LIVE_EVENT_BUS,
  type ConversationLiveEventBus,
} from '../live-events/conversation-live-events.service.js';
import { AssignConversationDto } from './dto/assign-conversation.dto.js';
import {
  ConversationListQueryDto,
  ConversationMessagesQueryDto,
} from './dto/conversation-query.dto.js';
import { ManualMessageDto } from './dto/manual-message.dto.js';
import { SendConversationTemplateDto } from './dto/send-conversation-template.dto.js';
import { ConversationsService } from './conversations.service.js';

@ApiBearerAuth()
@ApiTags('conversations')
@Controller({ path: 'conversations', version: '1' })
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly obligations: PortfolioObligationQueryService,
    private readonly obligationResolution: PortfolioObligationResolutionService,
    @Inject(CONVERSATION_LIVE_EVENT_BUS)
    private readonly liveEvents: ConversationLiveEventBus,
  ) {}

  @Get()
  @RequireClinicPermissions('CONVERSATION_READ')
  list(
    @CurrentClinic() clinic: ClinicContext,
    @Query() query: ConversationListQueryDto,
  ): Promise<ConversationSummary[]> {
    return this.conversations.list(
      clinic.clinicId,
      query,
      clinic.portfolioWorkspace,
    );
  }

  @Sse('events')
  @RequireClinicPermissions('CONVERSATION_READ')
  events(@CurrentClinic() clinic: ClinicContext): Observable<MessageEvent> {
    return this.liveEvents.forClinic(clinic.clinicId);
  }

  @Get('assignees')
  @RequireClinicPermissions('CONVERSATION_READ')
  assignees(
    @CurrentClinic() clinic: ClinicContext,
  ): Promise<ConversationAssignee[]> {
    return this.conversations.assignees(clinic.clinicId);
  }

  @Get(':id')
  @RequireClinicPermissions('CONVERSATION_READ')
  get(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
  ): Promise<ConversationDetail> {
    return this.conversations.get(
      clinic.clinicId,
      conversationId,
      clinic.portfolioWorkspace,
    );
  }

  @Post(':id/response-obligations/:obligationId/resolve')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  resolveObligation(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Param('obligationId', new ParseUUIDPipe()) obligationId: string,
    @Body() input: unknown,
  ) {
    return this.obligationResolution.resolve(
      clinic,
      user.id,
      conversationId,
      obligationId,
      input,
    );
  }

  @Get(':id/response-obligations')
  @RequireClinicPermissions('CONVERSATION_READ')
  responseObligations(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Query() query: unknown,
  ) {
    return this.obligations.list(
      clinic.clinicId,
      clinic.role,
      conversationId,
      query,
    );
  }

  @Get(':id/messages')
  @RequireClinicPermissions('CONVERSATION_READ')
  messages(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Query() query: ConversationMessagesQueryDto,
  ): Promise<ConversationMessage[]> {
    return this.conversations.messages(clinic.clinicId, conversationId, query);
  }

  @Post(':id/handoff')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  handoff(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
  ): Promise<ConversationActionResult> {
    return this.conversations.handoff(clinic.clinicId, conversationId, user.id);
  }

  @Post(':id/resume-bot')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  resumeBot(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
  ): Promise<ConversationActionResult> {
    return this.conversations.resumeBot(
      clinic.clinicId,
      conversationId,
      user.id,
    );
  }

  @Post(':id/messages')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  sendMessage(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Body() input: ManualMessageDto,
  ): Promise<QueuedManualMessage> {
    return this.conversations.sendManualMessage(
      clinic.clinicId,
      conversationId,
      user.id,
      input.text,
    );
  }

  @Get(':id/templates')
  @RequireClinicPermissions('CONVERSATION_READ')
  templates(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
  ): Promise<ConversationTemplateOption[]> {
    return this.conversations.templates(
      clinic.clinicId,
      conversationId,
      clinic.portfolioWorkspace,
    );
  }

  @Post(':id/template-messages')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  sendTemplate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Body() input: SendConversationTemplateDto,
  ): Promise<QueuedManualMessage> {
    return this.conversations.sendTemplateMessage(
      clinic.clinicId,
      conversationId,
      user.id,
      input.templateId,
      clinic.portfolioWorkspace,
      input.customerConsentConfirmed === true,
    );
  }

  @Post(':id/assign')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  assign(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
    @Body() input: AssignConversationDto,
  ): Promise<ConversationActionResult> {
    return this.conversations.assign(
      clinic.clinicId,
      conversationId,
      user.id,
      input.userId ?? null,
    );
  }

  @Post(':id/read')
  @RequireClinicPermissions('CONVERSATION_WRITE')
  markRead(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) conversationId: string,
  ): Promise<ConversationActionResult> {
    return this.conversations.markRead(
      clinic.clinicId,
      conversationId,
      user.id,
    );
  }
}
