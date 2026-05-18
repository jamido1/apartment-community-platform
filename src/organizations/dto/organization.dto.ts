import { z } from 'zod';

export const CreateOrganizationSchema = z.object({
  name: z.string().min(1).max(200),
  slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/, 'slug must be lowercase alphanumeric with hyphens'),
  billingEmail: z.string().email(),
});

export const UpdateOrganizationSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  billingEmail: z.string().email().optional(),
});

export const TransferOwnershipSchema = z.object({
  newOwnerUserId: z.string().uuid(),
});

export const UpdateTeamMemberSchema = z.object({
  orgRole: z.enum(['admin', 'regional', 'staff']).optional(),
  propertyAssignments: z
    .array(
      z.object({
        propertyId: z.string().uuid(),
        propertyRole: z.enum(['manager', 'agent', 'viewer']),
      }),
    )
    .optional(),
});

export type CreateOrganizationDto = z.infer<typeof CreateOrganizationSchema>;
export type UpdateOrganizationDto = z.infer<typeof UpdateOrganizationSchema>;
export type TransferOwnershipDto = z.infer<typeof TransferOwnershipSchema>;
export type UpdateTeamMemberDto = z.infer<typeof UpdateTeamMemberSchema>;
