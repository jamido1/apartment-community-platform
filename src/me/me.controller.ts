import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import { parseBody } from '@/common/parse-body';
import { ResidentGuard } from './guards/resident.guard';
import { UpdateNotificationPreferencesSchema, UpdateProfileSchema, SwitchPropertySchema } from './dto/me.dto';
import { MeService } from './me.service';

@ApiTags('Me (Resident self-service)')
@ApiBearerAuth('clerk-jwt')
@UseGuards(BearerAuthGuard, ResidentGuard)
@Controller('me')
export class MeController {
  constructor(private readonly service: MeService) {}

  @Get()
  @ApiOperation({ summary: "Get current resident's profile and active memberships" })
  @ApiResponse({ status: 200, description: '{ profile, memberships }' })
  getMe(@Req() req: Request & { bearerUser?: BearerUser }) {
    return this.service.getMe(req.bearerUser!.id);
  }

  @Patch('profile')
  @ApiOperation({ summary: "Update resident's display name, photo URL, or bio" })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        displayName: { type: 'string' },
        profilePhotoUrl: { type: 'string', format: 'uri', nullable: true },
        bio: { type: 'string', maxLength: 500, nullable: true },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated profile' })
  updateProfile(
    @Req() req: Request & { bearerUser?: BearerUser },
    @Body() body: unknown,
  ) {
    const dto = parseBody(UpdateProfileSchema, body);
    return this.service.updateProfile(req.bearerUser!.id, dto);
  }

  @Get('notification-preferences')
  @ApiOperation({ summary: "Get notification preferences for the active property" })
  @ApiResponse({ status: 200, description: 'Notification preferences record(s)' })
  getNotificationPreferences(@Req() req: Request & { bearerUser?: BearerUser }) {
    // Active membership ID comes from the user's profile (set via switch-property)
    // We look it up inside the service via the DB.
    return this.service.getNotificationPreferences(req.bearerUser!.id, null);
  }

  @Patch('notification-preferences/:propertyId')
  @ApiOperation({ summary: 'Update notification preferences for a specific property' })
  @ApiParam({ name: 'propertyId', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        channelAnnouncementsPush: { type: 'boolean' },
        channelAnnouncementsSms: { type: 'boolean' },
        channelAnnouncementsEmail: { type: 'boolean' },
        channelMessagesPush: { type: 'boolean' },
        channelMessagesSms: { type: 'boolean' },
        channelMarketplacePush: { type: 'boolean' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Updated preferences' })
  @ApiResponse({ status: 404, description: 'No preferences record for this property' })
  updateNotificationPreferences(
    @Req() req: Request & { bearerUser?: BearerUser },
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(UpdateNotificationPreferencesSchema, body);
    return this.service.updateNotificationPreferences(req.bearerUser!.id, propertyId, dto);
  }

  @Post('switch-property')
  @ApiOperation({ summary: 'Switch active property context (for residents with multiple memberships)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['membershipId'],
      properties: { membershipId: { type: 'string', format: 'uuid' } },
    },
  })
  @ApiResponse({ status: 201, description: '{ activeResidentMembershipId, property }' })
  @ApiResponse({ status: 403, description: 'Membership not found or not active' })
  switchProperty(
    @Req() req: Request & { bearerUser?: BearerUser },
    @Body() body: unknown,
  ) {
    const dto = parseBody(SwitchPropertySchema, body);
    return this.service.switchProperty(req.bearerUser!.id, dto);
  }
}
