import { z } from 'zod';

export const CreateListingSchema = z.object({
  propertyId:  z.string().uuid(),
  categoryId:  z.string().uuid().optional(),
  type:        z.enum(['for_sale', 'free', 'service']).default('for_sale'),
  title:       z.string().min(3).max(120),
  description: z.string().min(10).max(2000),
  priceCents:  z.number().int().min(0).optional(),
  condition:   z.enum(['new', 'like_new', 'good', 'fair', 'poor']).optional(),
  expiresAt:   z.string().datetime().optional(),
});

export type CreateListingDto = z.infer<typeof CreateListingSchema>;

export const UpdateListingSchema = z.object({
  categoryId:  z.string().uuid().optional(),
  title:       z.string().min(3).max(120).optional(),
  description: z.string().min(10).max(2000).optional(),
  priceCents:  z.number().int().min(0).optional().nullable(),
  condition:   z.enum(['new', 'like_new', 'good', 'fair', 'poor']).optional().nullable(),
  // 'reserved' and 'sold' are set by the system (via transaction flow); residents can only remove or reactivate
  status:      z.enum(['active', 'removed']).optional(),
  expiresAt:   z.string().datetime().optional().nullable(),
}).refine((d) => Object.keys(d).length > 0, { message: 'At least one field is required' });

export type UpdateListingDto = z.infer<typeof UpdateListingSchema>;

export const CreateSponsoredListingSchema = z.object({
  propertyId:  z.string().uuid(),
  categoryId:  z.string().uuid().optional(),
  title:       z.string().min(3).max(120),
  description: z.string().min(10).max(2000),
  priceCents:  z.number().int().min(0).optional(),
  condition:   z.enum(['new', 'like_new', 'good', 'fair', 'poor']).optional(),
  expiresAt:   z.string().datetime().optional(),
});

export type CreateSponsoredListingDto = z.infer<typeof CreateSponsoredListingSchema>;

export const ListingQuerySchema = z.object({
  propertyId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  type:       z.enum(['for_sale', 'free', 'service', 'sponsored']).optional(),
  status:     z.enum(['active', 'reserved', 'sold', 'expired', 'removed']).optional(),
  page:       z.coerce.number().int().min(1).default(1),
  limit:      z.coerce.number().int().min(1).max(50).default(20),
});

export type ListingQueryDto = z.infer<typeof ListingQuerySchema>;

export const AddListingImagesSchema = z.object({
  imageKeys: z.array(z.string().min(1)).min(1).max(10),
});

export type AddListingImagesDto = z.infer<typeof AddListingImagesSchema>;

export const AcknowledgeProhibitedItemsSchema = z.object({
  propertyId: z.string().uuid(),
  version:    z.number().int().min(1).default(1),
});

export type AcknowledgeProhibitedItemsDto = z.infer<typeof AcknowledgeProhibitedItemsSchema>;
