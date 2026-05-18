import { z } from 'zod';

export const NotificationChannelSchema = z.enum(['push', 'sms', 'email', 'in_app']);

export const SendNotificationSchema = z.object({
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
  // The recipient's contact info for the given channel
  recipient: z.string().min(1), // device token, phone, or email
  channel: NotificationChannelSchema,
  eventType: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  data: z.record(z.string()).optional(),
  // Optional context for linking deliveries to higher-level entities (e.g. announcements)
  contextType: z.string().optional(),
  contextId: z.string().uuid().optional(),
});

export const FanoutSchema = z.object({
  organizationId: z.string().uuid(),
  // All user IDs to notify
  userIds: z.array(z.string().uuid()).min(1),
  eventType: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  data: z.record(z.string()).optional(),
  propertyId: z.string().uuid().optional(),
  contextType: z.string().optional(),
  contextId: z.string().uuid().optional(),
});

export type SendNotificationDto = z.infer<typeof SendNotificationSchema>;
export type FanoutDto = z.infer<typeof FanoutSchema>;
