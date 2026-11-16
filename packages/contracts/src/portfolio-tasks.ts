import { z } from 'zod';

const localTime = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/);
const fields = {
  title: z.string().trim().min(1).max(240),
  localTime: localTime.nullable(),
};

export const createPortfolioTaskSchema = z.strictObject({
  ...fields,
  day: z.iso.date(),
});

export const portfolioDayPlanLimit = 2000;

export const createPortfolioDayPlanSchema = z.strictObject({
  day: z.iso.date(),
  notes: z.string().trim().min(1).max(portfolioDayPlanLimit),
  organizeWithAi: z.boolean(),
});

export const updatePortfolioTaskSchema = z
  .strictObject({
    title: fields.title.optional(),
    localTime: fields.localTime.optional(),
    completed: z.boolean().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, 'Provide a task change.');

export const portfolioTaskSchema = z.strictObject({
  ...fields,
  id: z.uuid(),
  day: z.iso.date(),
  completed: z.boolean(),
});

export type PortfolioTask = z.infer<typeof portfolioTaskSchema>;

export const portfolioDayPlanResultSchema = z.strictObject({
  tasks: portfolioTaskSchema.array(),
  usedAi: z.boolean(),
});
