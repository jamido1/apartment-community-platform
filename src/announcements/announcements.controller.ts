import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { parseBody } from '@/common/parse-body';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import {
  AnnouncementListQuerySchema,
  CreateMultiPropertyAnnouncementSchema,
  SendAnnouncementSchema,
} from './dto/announcement.dto';
import { AnnouncementsService } from './announcements.service';

@ApiTags('Announcements')
@Controller()
export class AnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  // ── PM org-level routes ───────────────────────────────────────────────────────

  @Post('organizations/announcements')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @ApiOperation({ summary: 'Create a multi-property or org-wide announcement draft' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201, description: 'Draft created — returns broadcastId' })
  createMultiProperty(@Body() body: unknown) {
    const dto = parseBody(CreateMultiPropertyAnnouncementSchema, body);
    return this.service.createMultiPropertyDraft(dto);
  }

  @Get('organizations/announcements')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'List all announcement broadcasts for the org' })
  @ApiQuery({ name: 'status', required: false, enum: ['draft', 'scheduled', 'sending', 'sent', 'canceled'] })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200, description: 'Broadcast list' })
  list(@Query() query: unknown) {
    const dto = parseBody(AnnouncementListQuerySchema, query);
    return this.service.listByOrg(dto);
  }

  @Get('organizations/announcements/:broadcastId')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Get announcement broadcast details' })
  @ApiParam({ name: 'broadcastId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Broadcast details' })
  @ApiResponse({ status: 404, description: 'Not found' })
  getById(@Param('broadcastId', ParseUUIDPipe) broadcastId: string) {
    return this.service.getById(broadcastId);
  }

  @Post('organizations/announcements/:broadcastId/send')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send or schedule an announcement broadcast' })
  @ApiParam({ name: 'broadcastId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', properties: { scheduledFor: { type: 'string', format: 'date-time' } } } })
  @ApiResponse({ status: 200, description: 'Send queued or broadcast scheduled' })
  @ApiResponse({ status: 400, description: 'Already sent or invalid state' })
  send(
    @Param('broadcastId', ParseUUIDPipe) broadcastId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(SendAnnouncementSchema, body);
    return this.service.send(broadcastId, dto);
  }

  @Delete('organizations/announcements/:broadcastId')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a draft or scheduled announcement' })
  @ApiParam({ name: 'broadcastId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Canceled' })
  @ApiResponse({ status: 400, description: 'Cannot cancel in current state' })
  cancel(@Param('broadcastId', ParseUUIDPipe) broadcastId: string) {
    return this.service.cancel(broadcastId);
  }

  @Get('organizations/announcements/:broadcastId/stats')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Get delivery analytics for an announcement broadcast' })
  @ApiParam({ name: 'broadcastId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Delivery stats: sent, failed, skipped, pending, read counts' })
  getStats(@Param('broadcastId', ParseUUIDPipe) broadcastId: string) {
    return this.service.getStats(broadcastId);
  }

  // ── Resident route — mark read ────────────────────────────────────────────────

  @Post('me/announcements/:broadcastId/read')
  @ApiBearerAuth('clerk-jwt')
  @UseGuards(BearerAuthGuard)
  @HttpCode(200)
  @ApiOperation({ summary: 'Resident marks an announcement as read' })
  @ApiParam({ name: 'broadcastId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Marked as read (idempotent)' })
  markRead(
    @Param('broadcastId', ParseUUIDPipe) broadcastId: string,
    @Req() req: Request & { bearerUser?: BearerUser },
  ) {
    return this.service.markRead(broadcastId, req.bearerUser!.id);
  }
}
