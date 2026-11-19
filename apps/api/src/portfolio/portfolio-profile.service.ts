import { whatsappConnectionReadiness } from '@clinic/whatsapp';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  businessBookingPolicySchema,
  businessProfileSchema,
  updateBusinessProfileSchema,
  type BusinessProfile,
} from '@clinic/contracts';
import { z } from 'zod';
import type { ClinicModel, PortfolioProfileModel } from '@clinic/database';

import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { rebuildPublishedIntentCatalog } from './portfolio-intent-catalog.js';

type ClinicWithProfile = ClinicModel & {
  portfolioProfile: PortfolioProfileModel | null;
};

function serializeProfile(clinic: ClinicWithProfile): BusinessProfile {
  const profile = clinic.portfolioProfile;
  const phone = clinic.phone?.trim();
  const legacyEmail = businessProfileSchema.shape.email.safeParse(
    clinic.email?.trim() ?? null,
  );
  return businessProfileSchema.parse({
    id: clinic.id,
    name: clinic.name,
    ownerName: profile?.ownerName ?? clinic.name.trim().slice(0, 120),
    category: profile?.category ?? 'OTHER',
    description: profile?.description ?? '',
    website: profile?.website ?? null,
    phone: phone === '' ? null : (phone ?? null),
    email: legacyEmail.success ? legacyEmail.data : null,
    address: profile?.address ?? null,
    timezone: clinic.timezone,
    assistantActive: clinic.portfolioActivatedAt != null,
    updatedAt: (profile && profile.updatedAt > clinic.updatedAt
      ? profile.updatedAt
      : clinic.updatedAt
    ).toISOString(),
  });
}

function requireOwner(role: string): void {
  if (role !== 'OWNER')
    throw new ForbiddenException(
      'Only the business owner can access the profile.',
    );
}

@Injectable()
export class PortfolioProfileService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /** Explicit, idempotent owner opt-in to business routing. */
  async activate(
    clinicId: string,
    role: string,
    actorUserId: string,
  ): Promise<BusinessProfile> {
    requireOwner(role);
    return this.database.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const clinic = await tx.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        include: { portfolioProfile: true },
      });
      if (clinic.portfolioActivatedAt) return serializeProfile(clinic);
      const legacyBooking = await tx.appointment.findFirst({
        where: {
          clinicId,
          status: { in: ['HELD', 'CONFIRMED'] },
          endAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (legacyBooking) {
        throw new BadRequestException(
          'Finish or migrate existing scheduled work before activating business replies.',
        );
      }
      const connection = await tx.whatsAppConnection.findUnique({
        where: { clinicId },
      });
      if (
        connection?.connectionStatus !== 'CONNECTED' ||
        whatsappConnectionReadiness(connection).length > 0
      ) {
        throw new BadRequestException(
          'Finish WhatsApp connection and verification before activating business replies.',
        );
      }
      const activated = await tx.clinic.update({
        where: { id: clinicId },
        data: { portfolioActivatedAt: new Date(), businessWorkspace: true },
      });
      const after = serializeProfile({
        ...activated,
        portfolioProfile: clinic.portfolioProfile,
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_WORKSPACE_ACTIVATED',
        actorUserId,
        before: {},
        after,
        clinicId,
        entityId: clinicId,
        entityType: 'BusinessProfile',
        requestId: currentRequestId(),
      });
      return after;
    });
  }

  async get(clinicId: string, role: string): Promise<BusinessProfile> {
    requireOwner(role);
    const clinic = await this.database.client.clinic.findUniqueOrThrow({
      where: { id: clinicId },
      include: { portfolioProfile: true },
    });
    return serializeProfile(clinic);
  }

  async patch(
    clinicId: string,
    role: string,
    rawInput: unknown,
    actorUserId: string,
  ): Promise<BusinessProfile> {
    requireOwner(role);
    const parsed = updateBusinessProfileSchema.safeParse(rawInput);
    if (!parsed.success)
      throw new BadRequestException(z.treeifyError(parsed.error));
    const {
      name,
      phone,
      email,
      ownerName,
      category,
      description,
      website,
      address,
      timezone,
    } = parsed.data;
    const details = {
      ...(ownerName !== undefined ? { ownerName } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(website !== undefined ? { website } : {}),
      ...(address !== undefined ? { address } : {}),
      ...(timezone !== undefined ? { timezone } : {}),
    };
    const saved = await this.database.client.$transaction(async (tx) => {
      // Serialize first-time setup and concurrent partial edits for this tenant.
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const clinic = await tx.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        include: { portfolioProfile: true },
      });
      if (timezone !== undefined && timezone !== clinic.timezone) {
        const futureMeeting = await tx.portfolioMeeting.findFirst({
          where: {
            clinicId,
            status: 'CONFIRMED',
            startsAt: { gt: new Date() },
          },
          select: { id: true },
        });
        if (futureMeeting) {
          throw new BadRequestException(
            'Cancel future confirmed meetings before changing the business timezone.',
          );
        }
        const calendar = await tx.portfolioCalendar.findUnique({
          where: { clinicId },
        });
        if (calendar) {
          const policy = businessBookingPolicySchema.parse(calendar.policyJson);
          const updatedPolicy = businessBookingPolicySchema.parse({
            ...policy,
            timezone,
            updatedAt: new Date().toISOString(),
          });
          await tx.portfolioCalendar.update({
            where: { clinicId },
            data: {
              timezone,
              policyJson: updatedPolicy,
            },
          });
        }
      }
      const clinicChanges = {
        ...(name !== undefined ? { name } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(timezone !== undefined ? { timezone } : {}),
      };
      const updatedClinic = Object.keys(clinicChanges).length
        ? await tx.clinic.update({
            where: { id: clinicId },
            data: clinicChanges,
          })
        : clinic;
      const profile = await tx.portfolioProfile.upsert({
        where: { clinicId },
        create: {
          clinicId,
          ownerName: (name ?? clinic.name).trim().slice(0, 120),
          category: 'OTHER',
          ...details,
        },
        update: details,
      });
      const after = serializeProfile({
        ...updatedClinic,
        portfolioProfile: profile,
      });
      await this.audit.record(tx, {
        action: 'BUSINESS_PROFILE_UPDATED',
        actorUserId,
        before: serializeProfile(clinic),
        after,
        clinicId,
        entityId: clinicId,
        entityType: 'BusinessProfile',
        requestId: currentRequestId(),
      });
      return after;
    });
    // Compile outside the transaction: no model/network call may hold DB locks.
    // If the provider is unavailable, the approved owner data remains saved;
    // live grounded FAQ answering and safe owner handoff still work.
    await rebuildPublishedIntentCatalog(this.database.client, clinicId);
    return saved;
  }
}
