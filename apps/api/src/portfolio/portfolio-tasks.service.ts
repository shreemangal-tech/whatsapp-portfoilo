import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createPortfolioDayPlanSchema,
  createPortfolioTaskSchema,
  updatePortfolioTaskSchema,
  type PortfolioTask,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { organizePortfolioDay } from './portfolio-day-organizer.js';

interface OwnerAccess {
  clinicId: string;
  ownerId: string;
  role: string;
  readOnlySupport?: boolean | undefined;
}

function present(task: {
  id: string;
  title: string;
  localTime: string | null;
  completedAt: Date | null;
  day: Date;
}): PortfolioTask {
  return {
    id: task.id,
    title: task.title,
    localTime: task.localTime,
    day: task.day.toISOString().slice(0, 10),
    completed: task.completedAt !== null,
  };
}

@Injectable()
export class PortfolioTasksService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async list(access: OwnerAccess, day: unknown) {
    await this.requireOwner(this.database.client, access);
    const parsed = z.iso.date().safeParse(day);
    if (!parsed.success) throw new BadRequestException('Choose a valid date.');
    const tasks = await this.database.client.portfolioTask.findMany({
      where: {
        clinicId: access.clinicId,
        ownerId: access.ownerId,
        day: new Date(parsed.data),
      },
      orderBy: [{ localTime: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return tasks.map(present);
  }

  async create(access: OwnerAccess, raw: unknown) {
    const parsed = createPortfolioTaskSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException('Enter a task and a valid date and time.');
    return this.database.client.$transaction(async (tx) => {
      await this.requireOwner(tx, access);
      const { day, title, localTime } = parsed.data;
      const task = await tx.portfolioTask.create({
        data: {
          clinicId: access.clinicId,
          ownerId: access.ownerId,
          day: new Date(day),
          title,
          localTime,
        },
      });
      await this.record(tx, access, task.id, 'PORTFOLIO_TASK_CREATED');
      return present(task);
    });
  }

  async savePlan(access: OwnerAccess, raw: unknown) {
    const parsed = createPortfolioDayPlanSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException('Enter a plan and a valid date.');
    await this.requireOwner(this.database.client, access);
    const { day, notes, organizeWithAi } = parsed.data;
    const organized = await organizePortfolioDay(notes, organizeWithAi);
    return this.database.client.$transaction(async (tx) => {
      await this.requireOwner(tx, access);
      const tasks = await tx.portfolioTask.createManyAndReturn({
        data: organized.tasks.map((task) => ({
          ...task,
          clinicId: access.clinicId,
          ownerId: access.ownerId,
          day: new Date(day),
        })),
      });
      for (const task of tasks) {
        await this.record(tx, access, task.id, 'PORTFOLIO_TASK_CREATED');
      }
      return { tasks: tasks.map(present), usedAi: organized.usedAi };
    });
  }

  async update(access: OwnerAccess, id: string, raw: unknown) {
    const parsed = updatePortfolioTaskSchema.safeParse(raw);
    if (!parsed.success)
      throw new BadRequestException('Enter a valid task change.');
    return this.database.client.$transaction(async (tx) => {
      await this.requireOwner(tx, access);
      const { completed, title, localTime } = parsed.data;
      const where = { id, clinicId: access.clinicId, ownerId: access.ownerId };
      const changed = await tx.portfolioTask.updateMany({
        where,
        data: {
          ...(title === undefined ? {} : { title }),
          ...(localTime === undefined ? {} : { localTime }),
          ...(completed === undefined
            ? {}
            : { completedAt: completed ? new Date() : null }),
        },
      });
      if (changed.count !== 1) throw new NotFoundException('Task not found.');
      const task = await tx.portfolioTask.findFirstOrThrow({ where });
      await this.record(tx, access, id, 'PORTFOLIO_TASK_UPDATED');
      return present(task);
    });
  }

  async remove(access: OwnerAccess, id: string) {
    await this.database.client.$transaction(async (tx) => {
      await this.requireOwner(tx, access);
      const deleted = await tx.portfolioTask.deleteMany({
        where: { id, clinicId: access.clinicId, ownerId: access.ownerId },
      });
      if (deleted.count !== 1) throw new NotFoundException('Task not found.');
      await this.record(tx, access, id, 'PORTFOLIO_TASK_DELETED');
    });
  }

  private async requireOwner(
    tx: Prisma.TransactionClient,
    access: OwnerAccess,
  ) {
    if (access.role !== 'OWNER' || access.readOnlySupport)
      throw new ForbiddenException('Owner access required.');
    const business = await tx.clinic.findFirst({
      where: {
        id: access.clinicId,
        businessWorkspace: true,
        deletedAt: null,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    if (!business)
      throw new NotFoundException('Business workspace not available.');
  }

  private record(
    tx: Prisma.TransactionClient,
    access: OwnerAccess,
    id: string,
    action: string,
  ) {
    return this.audit.record(tx, {
      action,
      before: { exists: action !== 'PORTFOLIO_TASK_CREATED' },
      after: { exists: action !== 'PORTFOLIO_TASK_DELETED' },
      actorUserId: access.ownerId,
      clinicId: access.clinicId,
      entityId: id,
      entityType: 'PortfolioTask',
      requestId: currentRequestId(),
    });
  }
}
