import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Twilio from 'twilio';
import type { Request } from 'express';
import type { Env } from '@/config/env';

/**
 * Validates Twilio webhook signatures using HMAC-SHA1 of URL + sorted params.
 * Requires rawBody: true in NestFactory.create so req.rawBody is populated.
 */
@Injectable()
export class TwilioSignatureGuard implements CanActivate {
  private readonly logger = new Logger(TwilioSignatureGuard.name);
  private readonly authToken: string | undefined;

  constructor(config: ConfigService<Env>) {
    this.authToken = config.get('TWILIO_AUTH_TOKEN', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.authToken) {
      this.logger.warn('TWILIO_AUTH_TOKEN not set — skipping signature validation');
      return true;
    }

    const req = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    const signature = req.headers['x-twilio-signature'];
    const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;

    if (!signature || typeof signature !== 'string') {
      throw new UnauthorizedException('Missing X-Twilio-Signature header');
    }

    const valid = Twilio.validateRequest(
      this.authToken,
      signature,
      url,
      (req.body as Record<string, string>) ?? {},
    );

    if (!valid) {
      this.logger.warn({ url }, 'Twilio signature validation failed');
      throw new UnauthorizedException('Invalid Twilio signature');
    }

    return true;
  }
}
