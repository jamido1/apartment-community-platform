import { z } from 'zod';

export const ReportMessageSchema = z.object({
  reason: z.string().min(1).max(1000),
});

export const SnapshotSchema = z.object({
  messageIds: z.array(z.string().uuid()).min(1).max(50),
});

export const ReviewReportSchema = z.object({
  status: z.enum(['reviewed', 'dismissed']),
});

export type ReportMessageDto = z.infer<typeof ReportMessageSchema>;
export type SnapshotDto = z.infer<typeof SnapshotSchema>;
export type ReviewReportDto = z.infer<typeof ReviewReportSchema>;
