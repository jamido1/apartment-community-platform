import { z } from 'zod';

// Twilio POSTs application/x-www-form-urlencoded — all values are strings
export const TwilioStatusPayloadSchema = z.record(z.string());
export const TwilioInboundPayloadSchema = z.record(z.string());

// Resend POSTs JSON — validate the fields we read, pass through the rest
export const ResendEventPayloadSchema = z
  .object({
    type: z.string().optional(),
    data: z.record(z.unknown()).optional(),
  })
  .passthrough();

export type TwilioStatusPayload = z.infer<typeof TwilioStatusPayloadSchema>;
export type TwilioInboundPayload = z.infer<typeof TwilioInboundPayloadSchema>;
export type ResendEventPayload = z.infer<typeof ResendEventPayloadSchema>;
