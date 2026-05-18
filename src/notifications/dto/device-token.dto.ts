import { z } from 'zod';

export const RegisterDeviceTokenSchema = z.object({
  token: z.string().min(1),
  platform: z.enum(['ios', 'android', 'web']),
  organizationId: z.string().uuid(),
});

export const DeleteDeviceTokenSchema = z.object({
  token: z.string().min(1),
  organizationId: z.string().uuid(),
});

export type RegisterDeviceTokenDto = z.infer<typeof RegisterDeviceTokenSchema>;
export type DeleteDeviceTokenDto = z.infer<typeof DeleteDeviceTokenSchema>;
