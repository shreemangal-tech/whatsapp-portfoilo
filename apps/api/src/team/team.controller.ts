import { LegacyClinicOnly } from '../tenancy/legacy-clinic-only.decorator.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import type {
  AuthenticatedUser,
  ResetStaffPasswordResponse,
  StaffPermissionSet,
  TeamMember,
} from '@clinic/contracts';

import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import {
  CreateTeamMemberDto,
  ReplaceStaffPermissionsDto,
  ResetStaffPasswordDto,
  UpdateTeamMemberDto,
} from './dto/team.dto.js';
import { TeamService } from './team.service.js';

@ApiBearerAuth()
@ApiTags('team')
@LegacyClinicOnly()
@Controller({ path: 'team', version: '1' })
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  @RequireClinicPermissions('TEAM_MANAGE')
  list(@CurrentClinic() clinic: ClinicContext): Promise<TeamMember[]> {
    return this.team.list(clinic.clinicId);
  }

  @Post()
  @RequireClinicPermissions('TEAM_MANAGE')
  create(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateTeamMemberDto,
  ): Promise<TeamMember> {
    return this.team.create(clinic.clinicId, user.id, input);
  }

  @Get(':id/permissions')
  @RequireClinicPermissions('STAFF_PERMISSIONS_MANAGE')
  permissions(
    @CurrentClinic() clinic: ClinicContext,
    @Param('id', new ParseUUIDPipe()) membershipId: string,
  ): Promise<StaffPermissionSet> {
    return this.team.permissions(clinic.clinicId, membershipId);
  }

  @Put(':id/permissions')
  @RequireClinicPermissions('STAFF_PERMISSIONS_MANAGE')
  replacePermissions(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) membershipId: string,
    @Body() input: ReplaceStaffPermissionsDto,
  ): Promise<StaffPermissionSet> {
    return this.team.replacePermissions(
      clinic.clinicId,
      membershipId,
      user.id,
      input,
    );
  }

  @Patch(':id')
  @RequireClinicPermissions('TEAM_MANAGE')
  update(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) membershipId: string,
    @Body() input: UpdateTeamMemberDto,
  ): Promise<TeamMember> {
    return this.team.update(clinic.clinicId, membershipId, user.id, input);
  }

  @Post(':id/reset-password')
  @RequireClinicPermissions('TEAM_MANAGE')
  resetPassword(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) membershipId: string,
    @Body() input: ResetStaffPasswordDto,
  ): Promise<ResetStaffPasswordResponse> {
    return this.team.resetPassword(
      clinic.clinicId,
      membershipId,
      user.id,
      input.temporaryPassword,
    );
  }

  @Delete(':id')
  @RequireClinicPermissions('TEAM_MANAGE')
  deactivate(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) membershipId: string,
  ): Promise<TeamMember> {
    return this.team.update(clinic.clinicId, membershipId, user.id, {
      status: 'DISABLED',
    });
  }
}
