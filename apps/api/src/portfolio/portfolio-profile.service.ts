import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  businessProfileSchema,
  updateBusinessProfileSchema,
  type BusinessProfile,
} from '@clinic/contracts';
import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class PortfolioProfileService {
  constructor(private readonly database: DatabaseService) {}

  async get(clinicId: string): Promise<BusinessProfile> {
    const clinic = await this.database.client.clinic.findUniqueOrThrow({
      where: { id: clinicId },
      include: { portfolioProfile: true },
    });
    return businessProfileSchema.parse({
      id: clinic.id,
      name: clinic.name,
      ownerName: clinic.portfolioProfile?.ownerName ?? clinic.name,
      category: clinic.portfolioProfile?.category ?? 'OTHER',
      description: clinic.portfolioProfile?.description ?? '',
      website: clinic.portfolioProfile?.website ?? null,
      // Legacy clinic records may store blank contact values; the public contract uses null.
      phone: clinic.phone?.trim() || null,
      email: clinic.email?.trim() || null,
      updatedAt: (clinic.portfolioProfile?.updatedAt ?? clinic.updatedAt).toISOString(),
    });
  }

  async patch(clinicId: string, role: string, rawInput: unknown): Promise<BusinessProfile> {
    if (role !== 'OWNER') throw new ForbiddenException('Only the business owner can edit the profile.');
    const parsed = updateBusinessProfileSchema.safeParse(rawInput);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const input = parsed.data;
    await this.database.client.$transaction(async (tx) => {
      // Tenant-scoped row lock prevents conflicting first-time profile setup.
      await tx.$queryRaw`SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
      const clinic = await tx.clinic.findUniqueOrThrow({
        where: { id: clinicId },
        include: { portfolioProfile: true },
      });
      const clinicChanges = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
      };
      if (Object.keys(clinicChanges).length > 0) {
        await tx.clinic.update({
          where: { id: clinicId },
          data: clinicChanges,
        });
      }
      await tx.portfolioProfile.upsert({
        where: { clinicId },
        create: {
          clinicId,
          ownerName: input.ownerName ?? clinic.portfolioProfile?.ownerName ?? input.name ?? clinic.name,
          category: input.category ?? clinic.portfolioProfile?.category ?? 'OTHER',
          description: input.description ?? clinic.portfolioProfile?.description ?? '',
          website: input.website !== undefined ? input.website : (clinic.portfolioProfile?.website ?? null),
        },
        update: {
          ...(input.ownerName !== undefined ? { ownerName: input.ownerName } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.website !== undefined ? { website: input.website } : {}),
        },
      });
    });
    return this.get(clinicId);
  }
}
