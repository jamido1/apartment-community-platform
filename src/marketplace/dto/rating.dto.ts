import { z } from 'zod';

export const CreateRatingSchema = z.object({
  stars:   z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

export type CreateRatingDto = z.infer<typeof CreateRatingSchema>;

export const BanUserSchema = z.object({
  reason:    z.string().min(5).max(500),
  expiresAt: z.string().datetime().optional(),
});

export type BanUserDto = z.infer<typeof BanUserSchema>;
