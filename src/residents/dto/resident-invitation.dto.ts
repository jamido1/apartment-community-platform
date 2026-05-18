import { z } from 'zod';

export const SendInvitationSchema = z.object({
  // no body required — uses resident_membership + resident_invitation already on record
});
export type SendInvitationDto = z.infer<typeof SendInvitationSchema>;

export const AcceptResidentInvitationSchema = z.object({
  // token comes from URL param; body is empty for now (clerk user resolved via Bearer guard)
});
export type AcceptResidentInvitationDto = z.infer<typeof AcceptResidentInvitationSchema>;
