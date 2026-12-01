import { Injectable } from '@nestjs/common';

import {
  clinicMembershipSchema,
  type ClinicMembership,
} from '@clinic/contracts';
import { ClinicStatus, MembershipStatus } from '@clinic/database';

import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class TenancyService {
  constructor(private readonly database: DatabaseService) {}

  async listActiveMemberships(userId: string): Promise<ClinicMembership[]> {
    const user = await this.database.client.user.findUniqueOrThrow({
      select: { platformRole: true },
      where: { id: userId },
    });
    if (user.platformRole === 'PLATFORM_OWNER') {
      const clinics = await this.database.client.clinic.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        where: { status: ClinicStatus.ACTIVE, deletedAt: null },
      });
      return clinics.map((clinic) =>
        clinicMembershipSchema.parse({
          clinic: {
            id: clinic.id,
            name: clinic.name,
            slug: clinic.slug,
            timezone: clinic.timezone,
            currency: clinic.currency,
          },
          id: clinic.id,
          role: 'OWNER',
        }),
      );
    }
    const memberships = await this.database.client.clinicUser.findMany({
      orderBy: [{ clinic: { name: 'asc' } }, { id: 'asc' }],
      select: {
        clinic: {
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
            currency: true,
          },
        },
        id: true,
        role: true,
      },
      where: {
        clinic: { status: ClinicStatus.ACTIVE, deletedAt: null },
        status: MembershipStatus.ACTIVE,
        userId,
      },
    });
    return memberships.map((membership) =>
      clinicMembershipSchema.parse(membership),
    );
  }
}
