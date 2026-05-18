import { z } from 'zod';

export const CreateInvitationSchema = z.object({
  inviteeEmail: z.string().email(),
  inviteeName: z.string().optional(),
  orgRole: z.enum(['admin', 'regional', 'staff']),
  propertyAssignments: z
    .array(
      z.object({
        propertyId: z.string().uuid(),
        propertyRole: z.enum(['manager', 'agent', 'viewer']),
      }),
    )
    .optional(),
});

export type CreateInvitationDto = z.infer<typeof CreateInvitationSchema>;
