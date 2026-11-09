import { Injectable } from '@nestjs/common';

import { specializationsSchema, type Specialization } from '@clinic/contracts';

import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class SpecializationsService {
  constructor(private readonly database: DatabaseService) {}

  async list(): Promise<Specialization[]> {
    const rows = await this.database.client.specialization.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      where: { isActive: true },
    });
    return specializationsSchema.parse(rows);
  }
}
