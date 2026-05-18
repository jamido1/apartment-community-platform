import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { parseBody } from '@/common/parse-body';
import { TwilioSignatureGuard } from './guards/twilio-signature.guard';
import { ResendSignatureGuard } from './guards/resend-signature.guard';
import { WebhooksService } from './webhooks.service';
import {
  ResendEventPayloadSchema,
  TwilioInboundPayloadSchema,
  TwilioStatusPayloadSchema,
} from './dto/webhook.dto';

@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly service: WebhooksService) {}

  @Post('twilio/status')
  @HttpCode(200)
  @UseGuards(TwilioSignatureGuard)
  @ApiOperation({ summary: 'Twilio delivery status callback' })
  @ApiResponse({ status: 200 })
  twilioStatus(@Body() body: unknown) {
    return this.service.handleTwilioStatus(parseBody(TwilioStatusPayloadSchema, body));
  }

  @Post('twilio/inbound')
  @HttpCode(200)
  @UseGuards(TwilioSignatureGuard)
  @ApiOperation({ summary: 'Twilio inbound SMS (STOP/START handling)' })
  @ApiResponse({ status: 200 })
  twilioInbound(@Body() body: unknown) {
    return this.service.handleTwilioInbound(parseBody(TwilioInboundPayloadSchema, body));
  }

  @Post('resend')
  @HttpCode(200)
  @UseGuards(ResendSignatureGuard)
  @ApiOperation({ summary: 'Resend email event webhook' })
  @ApiResponse({ status: 200 })
  resendEvent(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const svixId = String(req.headers['svix-id'] ?? '');
    return this.service.handleResendEvent(svixId, parseBody(ResendEventPayloadSchema, body));
  }
}
