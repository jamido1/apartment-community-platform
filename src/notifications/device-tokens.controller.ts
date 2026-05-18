import { Body, Controller, Delete, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import { ResidentGuard } from '@/me/guards/resident.guard';
import { parseBody } from '@/common/parse-body';
import { DeviceTokensService } from './device-tokens.service';
import { DeleteDeviceTokenSchema, RegisterDeviceTokenSchema } from './dto/device-token.dto';

@ApiTags('Device Tokens')
@ApiBearerAuth('clerk-jwt')
@UseGuards(BearerAuthGuard, ResidentGuard)
@Controller('me/device-tokens')
export class DeviceTokensController {
  constructor(private readonly service: DeviceTokensService) {}

  @Post()
  @ApiOperation({ summary: 'Register or refresh a push notification device token' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['token', 'platform', 'organizationId'],
      properties: {
        token: { type: 'string' },
        platform: { type: 'string', enum: ['ios', 'android', 'web'] },
        organizationId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Token registered' })
  async register(
    @Req() req: Request & { bearerUser?: BearerUser },
    @Body() body: unknown,
  ) {
    const dto = parseBody(RegisterDeviceTokenSchema, body);
    await this.service.register(req.bearerUser!.id, dto);
    return { registered: true };
  }

  @Delete()
  @HttpCode(200)
  @ApiOperation({ summary: 'Deregister a push notification device token (on logout)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['token', 'organizationId'],
      properties: {
        token: { type: 'string' },
        organizationId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Token removed' })
  async deregister(
    @Req() req: Request & { bearerUser?: BearerUser },
    @Body() body: unknown,
  ) {
    const dto = parseBody(DeleteDeviceTokenSchema, body);
    await this.service.deregister(req.bearerUser!.id, dto);
    return { deleted: true };
  }
}
