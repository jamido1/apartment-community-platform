import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Webhook } from 'svix';
import type { Request } from 'express';
import type { Env } from '@/config/env';

/**
 * Validates Resend webhook signatures using the Svix library.
 * Requires rawBody: true in NestFactory.create so req.rawBody is populated.
 */
@Injectable()
export class ResendSignatureGuard implements CanActivate {
  private readonly logger = new Logger(ResendSignatureGuard.name);
  private readonly secret: string | undefined;

  constructor(config: ConfigService<Env>) {
    this.secret = config.get('RESEND_WEBHOOK_SECRET', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.secret) {
      this.logger.warn('RESEND_WEBHOOK_SECRET not set — skipping signature validation');
      return true;
    }

    const req = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();

    const svixId = req.headers['svix-id'];
    const svixTimestamp = req.headers['svix-timestamp'];
    const svixSignature = req.headers['svix-signature'];

    if (!svixId || !svixTimestamp || !svixSignature) {
      throw new UnauthorizedException('Missing Svix webhook headers');
    }

    if (!req.rawBody) {
      throw new UnauthorizedException('rawBody not available — ensure rawBody: true in NestFactory');
    }

    try {
      const wh = new Webhook(this.secret);
      wh.verify(req.rawBody.toString(), {
        'svix-id': String(svixId),
        'svix-timestamp': String(svixTimestamp),
        'svix-signature': String(svixSignature),
      });
    } catch (err) {
      this.logger.warn({ err }, 'Resend signature validation failed');
      throw new UnauthorizedException('Invalid Resend webhook signature');
    }

    return true;
  }
}
