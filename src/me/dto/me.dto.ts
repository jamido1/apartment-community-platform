import { z } from 'zod';

export const UpdateProfileSchema = z.object({
  displayName: z.string().min(1).max(200).optional(),
  profilePhotoUrl: z.string().url().optional().nullable(),
  bio: z.string().max(500).optional().nullable(),
});
export type UpdateProfileDto = z.infer<typeof UpdateProfileSchema>;

export const UpdateNotificationPreferencesSchema = z.object({
  channelAnnouncementsPush: z.boolean().optional(),
  channelAnnouncementsSms: z.boolean().optional(),
  channelAnnouncementsEmail: z.boolean().optional(),
  channelMessagesPush: z.boolean().optional(),
  channelMessagesSms: z.boolean().optional(),
  channelMarketplacePush: z.boolean().optional(),
});
export type UpdateNotificationPreferencesDto = z.infer<typeof UpdateNotificationPreferencesSchema>;

export const SwitchPropertySchema = z.object({
  membershipId: z.string().uuid(),
});
export type SwitchPropertyDto = z.infer<typeof SwitchPropertySchema>;
