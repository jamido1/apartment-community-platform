import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { AuditService } from '@/audit/audit.service';
import type { Env } from '@/config/env';
import { DeviceTokensRepository } from './device-tokens.repository';
import type { DeleteDeviceTokenDto, RegisterDeviceTokenDto } from './dto/device-token.dto';

@Injectable()
export class DeviceTokensService {
  private readonly logger = new Logger(DeviceTokensService.name);
  private readonly ratelimit: Ratelimit | null;

  constructor(
    private readonly repo: DeviceTokensRepository,
    private readonly audit: AuditService,
    config: ConfigService<Env>,
  ) {
    const redisUrl = config.get('UPSTASH_REDIS_REST_URL', { infer: true });
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN', { infer: true });
    this.ratelimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(20, '1 m'),
          })
        : null;
  }

  async register(userId: string, dto: RegisterDeviceTokenDto): Promise<void> {
    await this.checkRateLimit(`device_register:${userId}`);
    await this.repo.upsert({
      userId,
      organizationId: dto.organizationId,
      token: dto.token,
      platform: dto.platform,
    });
    await this.audit.logDirect(
      dto.organizationId,
      userId,
      'device_token.registered',
      'device_token',
      dto.token,
      { platform: dto.platform },
    );
  }

  async deregister(userId: string, dto: DeleteDeviceTokenDto): Promise<void> {
    await this.checkRateLimit(`device_deregister:${userId}`);
    await this.repo.delete(userId, dto.token);
    await this.audit.logDirect(
      dto.organizationId,
      userId,
      'device_token.deregistered',
      'device_token',
      dto.token,
    );
  }

  private async checkRateLimit(identifier: string): Promise<void> {
    if (!this.ratelimit) return;
    let success: boolean;
    try {
      ({ success } = await this.ratelimit.limit(identifier));
    } catch (err) {
      this.logger.warn({ err }, 'Rate limit check failed — proceeding without limit');
      return;
    }
    if (!success) {
      throw new BadRequestException({
        error: { code: 'RATE_LIMITED', message: 'Too many requests — please slow down' },
      });
    }
  }
}
