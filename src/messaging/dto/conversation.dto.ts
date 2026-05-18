import { z } from 'zod';

export const CreateConversationSchema = z.object({
  type: z.enum(['pm_resident', 'resident_resident']),
  propertyId: z.string().uuid(),
  recipientUserId: z.string().uuid(),
  subject: z.string().max(200).optional(),
  // Initial message sent along with the conversation creation
  body: z.string().min(1).max(4000),
  attachmentUrl: z.string().url().optional(),
});

export const ListConversationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  type: z.enum(['pm_resident', 'resident_resident']).optional(),
});

export type CreateConversationDto = z.infer<typeof CreateConversationSchema>;
export type ListConversationsQueryDto = z.infer<typeof ListConversationsQuerySchema>;
