import { z } from 'zod';
import { STATUSES } from './status.js';

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // rejects 2026-02-30
  }, 'Not a real calendar date');

export const createOrderBody = z
  .object({
    productName: z.string().trim().min(1).max(200),
    quantity: z.number().int().positive().max(1_000_000),
    dueDate: calendarDate,
  })
  .strict();

export const updateStatusBody = z
  .object({
    status: z.enum(STATUSES),
    version: z.number().int().positive(),
  })
  .strict();

export const orderIdParams = z.object({ id: z.coerce.number().int().positive() });

export const MAX_PAGE = 10_000;

export const listOrdersQuery = z
  .object({
    status: z.enum(STATUSES).optional(),
    // Offset pagination: page 10,000 at the maximum limit is already a 1,000,000-row OFFSET.
    // Beyond that, keyset pagination is the answer, not a bigger number.
    page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
