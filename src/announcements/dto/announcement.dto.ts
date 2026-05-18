import { z } from 'zod';

const ChannelEnum = z.enum(['push', 'sms', 'email', 'in_app']);

export const CreateAnnouncementSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(2000),
  imageUrl: z.string().url().optional(),
  isSponsored: z.boolean().default(false),
  sponsorLabel: z.string().max(100).optional(),
  channels: z.array(ChannelEnum).min(1).default(['push', 'email']),
  buildingId: z.string().uuid().optional(),
  unitIds: z.array(z.string().uuid()).optional(),
});

export const CreateMultiPropertyAnnouncementSchema = CreateAnnouncementSchema.extend({
  orgWide: z.boolean().optional(),
  propertyIds: z.array(z.string().uuid()).optional(),
}).refine(
  (d) => d.orgWide === true || (d.propertyIds && d.propertyIds.length > 0),
  { message: 'Either orgWide: true or a non-empty propertyIds array is required' },
);

export const SendAnnouncementSchema = z.object({
  scheduledFor: z.string().datetime({ offset: true }).optional(),
});

export const AnnouncementListQuerySchema = z.object({
  status: z.enum(['draft', 'scheduled', 'sending', 'sent', 'canceled']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateAnnouncementDto = z.infer<typeof CreateAnnouncementSchema>;
export type CreateMultiPropertyAnnouncementDto = z.infer<typeof CreateMultiPropertyAnnouncementSchema>;
export type SendAnnouncementDto = z.infer<typeof SendAnnouncementSchema>;
export type AnnouncementListQueryDto = z.infer<typeof AnnouncementListQuerySchema>;
