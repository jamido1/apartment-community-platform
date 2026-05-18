import { z } from 'zod';

export const AddResidentSchema = z.object({
  inviteeName: z.string().min(1).max(200),
  inviteeEmail: z.string().email().toLowerCase().optional(),
  inviteePhone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, 'Phone must be E.164 format, e.g. +15551234567')
    .optional(),
  unitId: z.string().uuid().optional(),
}).refine((d) => d.inviteeEmail || d.inviteePhone, {
  message: 'At least one of inviteeEmail or inviteePhone is required',
});
export type AddResidentDto = z.infer<typeof AddResidentSchema>;

export const MoveOutSchema = z.object({
  note: z.string().max(500).optional(),
});
export type MoveOutDto = z.infer<typeof MoveOutSchema>;

export const ResidentListQuerySchema = z.object({
  status: z.enum(['invited', 'active', 'moved_out', 'revoked']).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ResidentListQueryDto = z.infer<typeof ResidentListQuerySchema>;

// CSV row shape — columns residents export expects
export const CsvResidentRowSchema = z.object({
  name: z.string().min(1, 'name is required'),
  email: z.string().email('invalid email format').optional().or(z.literal('')),
  phone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, 'phone must be E.164 format')
    .optional()
    .or(z.literal('')),
  unit_id: z.string().uuid('unit_id must be a UUID').optional().or(z.literal('')),
}).superRefine((d, ctx) => {
  if (!d.email && !d.phone) {
    ctx.addIssue({ code: 'custom', message: 'email or phone is required', path: ['email'] });
  }
});
export type CsvResidentRow = z.infer<typeof CsvResidentRowSchema>;
