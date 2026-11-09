import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@clinic/contracts';
import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { RequirePlatformOwner } from '../platform/require-platform-owner.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import { ClinicContextGuard } from '../tenancy/clinic-context.guard.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { DeletionQueryDto, PermanentDeletionDto } from './deletion.dto.js';
import { RecordDeletionService } from './record-deletion.service.js';

@ApiBearerAuth()
@ApiTags('record-deletion')
@UseGuards(AccessTokenGuard, ClinicContextGuard)
@Controller({ path: 'record-deletion', version: '1' })
export class RecordDeletionController {
  constructor(private readonly deletion: RecordDeletionService) {}

  @Get(':resource')
  @ApiOperation({
    summary: 'List removable or reversibly deleted clinic records',
  })
  list(
    @Param('resource') kind: string,
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
  ) {
    const scope = this.deletion.authorize(kind, user, clinic);
    return this.deletion.list(
      scope.resource,
      scope.clinicId,
      query.archived === 'true',
      query.after,
    );
  }
  @Get(':resource/:id/preview')
  @ApiOperation({
    summary: 'Preview removal consequences and blocking related records',
  })
  preview(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const scope = this.deletion.authorize(kind, user, clinic);
    return this.deletion.preview(scope.resource, id, scope.clinicId);
  }
  @Post(':resource/:id/archive')
  @ApiOperation({
    summary: 'Reversibly delete a clinic record without losing history',
  })
  archive(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const scope = this.deletion.authorize(kind, user, clinic);
    return this.deletion.change(
      scope.resource,
      id,
      scope.clinicId,
      user,
      false,
    );
  }
  @Post(':resource/:id/restore')
  @ApiOperation({ summary: 'Restore a reversibly deleted clinic record' })
  restore(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const scope = this.deletion.authorize(kind, user, clinic);
    return this.deletion.change(scope.resource, id, scope.clinicId, user, true);
  }
}

@ApiBearerAuth()
@ApiTags('platform-record-deletion')
@RequirePlatformOwner()
@Controller({ path: 'platform/record-deletion', version: '1' })
export class PlatformRecordDeletionController {
  constructor(private readonly deletion: RecordDeletionService) {}
  @Get(':resource')
  list(
    @Param('resource') kind: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
  ) {
    const scope = this.deletion.authorize(
      kind,
      user,
      undefined,
      query.clinicId,
    );
    return this.deletion.list(
      scope.resource,
      scope.clinicId,
      query.archived === 'true',
      query.after,
    );
  }
  @Get(':resource/:id/preview')
  preview(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
  ) {
    const scope = this.deletion.authorize(
      kind,
      user,
      undefined,
      query.clinicId,
    );
    return this.deletion.preview(scope.resource, id, scope.clinicId);
  }
  @Post(':resource/:id/archive')
  archive(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
  ) {
    const scope = this.deletion.authorize(
      kind,
      user,
      undefined,
      query.clinicId,
    );
    return this.deletion.change(
      scope.resource,
      id,
      scope.clinicId,
      user,
      false,
    );
  }
  @Post(':resource/:id/restore')
  restore(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
  ) {
    const scope = this.deletion.authorize(
      kind,
      user,
      undefined,
      query.clinicId,
    );
    return this.deletion.change(scope.resource, id, scope.clinicId, user, true);
  }
  @Post(':resource/:id/permanent')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Permanently delete an eligible archived record after current-password verification',
  })
  permanent(
    @Param('resource') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DeletionQueryDto,
    @Body() input: PermanentDeletionDto,
  ) {
    const scope = this.deletion.authorize(
      kind,
      user,
      undefined,
      query.clinicId,
    );
    return this.deletion.permanent(
      scope.resource,
      id,
      scope.clinicId,
      user,
      input,
    );
  }
}
