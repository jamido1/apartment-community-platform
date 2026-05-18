import { z } from 'zod';

export const CreateListingReportSchema = z.object({
  reason: z.string().min(5).max(500),
  notes:  z.string().max(1000).optional(),
});

export type CreateListingReportDto = z.infer<typeof CreateListingReportSchema>;

export const ReviewListingReportSchema = z.object({
  status: z.enum(['reviewed', 'dismissed']),
  action: z.enum(['remove_listing', 'warn_user', 'ban_user', 'none']).default('none'),
  notes:  z.string().max(1000).optional(),
});

export type ReviewListingReportDto = z.infer<typeof ReviewListingReportSchema>;

export const ListingReportQuerySchema = z.object({
  propertyId: z.string().uuid().optional(),
  status:     z.enum(['pending', 'reviewed', 'dismissed']).optional(),
  page:       z.coerce.number().int().min(1).default(1),
  limit:      z.coerce.number().int().min(1).max(50).default(20),
});

export type ListingReportQueryDto = z.infer<typeof ListingReportQuerySchema>;
