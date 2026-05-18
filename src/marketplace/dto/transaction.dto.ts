import { z } from 'zod';

export const CreateTransactionSchema = z.object({
  buyerUserId: z.string().uuid(),
});

export type CreateTransactionDto = z.infer<typeof CreateTransactionSchema>;

export const UpdateTransactionSchema = z.object({
  status: z.enum(['completed', 'canceled']),
});

export type UpdateTransactionDto = z.infer<typeof UpdateTransactionSchema>;

export const TransactionQuerySchema = z.object({
  role:  z.enum(['buyer', 'seller', 'all']).default('all'),
  page:  z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type TransactionQueryDto = z.infer<typeof TransactionQuerySchema>;
