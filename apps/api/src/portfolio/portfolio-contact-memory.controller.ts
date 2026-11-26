import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@clinic/contracts';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentClinic } from '../tenancy/clinic-context.decorator.js';
import type { ClinicContext } from '../tenancy/clinic-context.types.js';
import { RequireClinicPermissions } from '../tenancy/required-permissions.decorator.js';
import { PortfolioContactMemoryService } from './portfolio-contact-memory.service.js';

@ApiBearerAuth()
@ApiTags('portfolio-contact-memory')
@Controller({ path: 'business/current/contacts', version: '1' })
export class PortfolioContactMemoryController {
  constructor(private readonly memory: PortfolioContactMemoryService) {}

  @Get(':contactId/memory')
  @RequireClinicPermissions('CLINIC_READ')
  @ApiOperation({
    summary: 'List active memory and erasure tombstones for a contact',
  })
  getMemory(
    @CurrentClinic() clinic: ClinicContext,
    @Param('contactId', new ParseUUIDPipe()) contactId: string,
  ) {
    return this.memory.getContactMemory(clinic.clinicId, contactId, {
      role: clinic.role,
      readOnlySupport: clinic.readOnlySupport,
    });
  }

  @Patch(':contactId/memory/:factId')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Owner-correct a remembered customer fact' })
  correctFact(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('contactId', new ParseUUIDPipe()) contactId: string,
    @Param('factId', new ParseUUIDPipe()) factId: string,
    @Body() body: unknown,
  ) {
    return this.memory.correctFact(
      clinic.clinicId,
      contactId,
      factId,
      body,
      user.id,
      { role: clinic.role, readOnlySupport: clinic.readOnlySupport },
    );
  }

  @Delete(':contactId/memory/:factId')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({ summary: 'Owner-erase one remembered customer fact' })
  eraseFact(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('contactId', new ParseUUIDPipe()) contactId: string,
    @Param('factId', new ParseUUIDPipe()) factId: string,
    @Query('expectedEpoch') expectedEpoch?: string,
  ) {
    const parsedEpoch =
      expectedEpoch !== undefined ? Number(expectedEpoch) : undefined;
    return this.memory.eraseMemory(
      clinic.clinicId,
      contactId,
      {
        factId,
        ...(parsedEpoch !== undefined && Number.isFinite(parsedEpoch)
          ? { expectedEpoch: parsedEpoch }
          : {}),
      },
      user.id,
      { role: clinic.role, readOnlySupport: clinic.readOnlySupport },
    );
  }

  @Delete(':contactId/memory')
  @RequireClinicPermissions('CLINIC_UPDATE')
  @ApiOperation({
    summary: 'Erase all or field-scoped memory for a customer contact',
  })
  eraseContactMemory(
    @CurrentClinic() clinic: ClinicContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('contactId', new ParseUUIDPipe()) contactId: string,
    @Query('field') field?: string,
    @Query('factId') factId?: string,
    @Query('inquiryId') inquiryId?: string,
    @Query('expectedEpoch') expectedEpoch?: string,
    @Body() body?: unknown,
  ) {
    const bodyObj =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const parsedEpoch =
      expectedEpoch !== undefined ? Number(expectedEpoch) : undefined;
    return this.memory.eraseMemory(
      clinic.clinicId,
      contactId,
      {
        ...(field ? { field } : {}),
        ...(factId ? { factId } : {}),
        ...(inquiryId ? { inquiryId } : {}),
        ...(parsedEpoch !== undefined && Number.isFinite(parsedEpoch)
          ? { expectedEpoch: parsedEpoch }
          : {}),
        ...bodyObj,
      },
      user.id,
      { role: clinic.role, readOnlySupport: clinic.readOnlySupport },
    );
  }
}
