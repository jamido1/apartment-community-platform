import { z } from 'zod';

export const SendMessageSchema = z.object({
  body: z.string().min(1).max(4000),
  attachmentUrl: z.string().url().optional(),
});

export const EditMessageSchema = z.object({
  body: z.string().min(1).max(4000),
});

export const ListMessagesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().datetime().optional(),
});

export type SendMessageDto = z.infer<typeof SendMessageSchema>;
export type EditMessageDto = z.infer<typeof EditMessageSchema>;
export type ListMessagesQueryDto = z.infer<typeof ListMessagesQuerySchema>;
