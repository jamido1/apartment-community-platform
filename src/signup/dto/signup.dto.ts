import { z } from 'zod';

export const CreateOrgSignupSchema = z.object({
  name: z.string().min(1).max(200),
  slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/, 'slug must be lowercase alphanumeric with hyphens'),
  billingEmail: z.string().email(),
});

export type CreateOrgSignupDto = z.infer<typeof CreateOrgSignupSchema>;
