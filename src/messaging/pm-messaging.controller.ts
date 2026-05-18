import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import { ConversationsService } from './conversations.service';
import { MessagingService } from './messaging.service';
import { ModerationService } from './moderation.service';
import { ListConversationsQuerySchema } from './dto/conversation.dto';
import { SendMessageSchema, ListMessagesQuerySchema } from './dto/message.dto';
import { ReviewReportSchema } from './dto/report.dto';

@ApiTags('Messaging — PM')
@ApiBearerAuth('clerk-jwt')
@ApiSecurity('x-org-id')
@UseGuards(OrgRoleGuard)
@Controller()
export class PmMessagingController {
  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly messagingService: MessagingService,
    private readonly moderationService: ModerationService,
  ) {}

  // ── Conversations ─────────────────────────────────────────────────────────

  @Get('organizations/conversations')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'List pm_resident conversations for the org (filtered to assigned properties by RLS)' })
  @ApiQuery({ name: 'propertyId', required: false, type: 'string' })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200 })
  listConversations(@Query() query: unknown) {
    const dto = parseBody(ListConversationsQuerySchema, query);
    return this.conversationsService.listForPm(dto);
  }

  @Get('organizations/conversations/:id')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Get conversation details' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200 })
  @ApiResponse({ status: 404 })
  getConversation(@Param('id', ParseUUIDPipe) id: string) {
    return this.conversationsService.getConversationForPm(id);
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  @Get('organizations/conversations/:id/messages')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Paginated message history for a conversation' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiQuery({ name: 'before', required: false, type: 'string' })
  @ApiResponse({ status: 200 })
  listMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const dto = parseBody(ListMessagesQuerySchema, query);
    return this.messagingService.listForPm(id, dto);
  }

  @Post('organizations/conversations/:id/messages')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'PM sends a message in a pm_resident conversation' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201 })
  sendMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(SendMessageSchema, body);
    return this.messagingService.sendAsPm(id, dto);
  }

  @Patch('organizations/conversations/:id/messages/:msgId')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @HttpCode(200)
  @ApiOperation({ summary: 'PM moderates a message (soft-delete only)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'msgId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200 })
  moderateMessage(
    @Param('msgId', ParseUUIDPipe) msgId: string,
  ) {
    return this.messagingService.deleteAsPm(msgId);
  }

  // ── Reports ───────────────────────────────────────────────────────────────

  @Get('organizations/message-reports')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'List pending message reports at the org' })
  @ApiQuery({ name: 'propertyId', required: false, type: 'string' })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'reviewed', 'dismissed'] })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200 })
  listReports(@Query() query: unknown) {
    const parsed = query as Record<string, string | undefined>;
    return this.moderationService.listReports({
      propertyId: parsed['propertyId'],
      status: parsed['status'],
      page: Number(parsed['page'] ?? 1),
      limit: Number(parsed['limit'] ?? 20),
    });
  }

  @Patch('organizations/message-reports/:reportId')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a report as reviewed or dismissed' })
  @ApiParam({ name: 'reportId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 200 })
  reviewReport(
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() body: unknown,
  ) {
    const dto = parseBody(ReviewReportSchema, body);
    return this.moderationService.reviewReport(reportId, dto);
  }

  @Get('organizations/reports/:reportId/snapshot')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Read evidence snapshot for a report (consent-based, no original messages)' })
  @ApiParam({ name: 'reportId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200 })
  @ApiResponse({ status: 404 })
  getSnapshot(@Param('reportId', ParseUUIDPipe) reportId: string) {
    return this.moderationService.getSnapshot(reportId);
  }

  // ── Ably token for PM ─────────────────────────────────────────────────────

  @Post('ably-token')
  @RequireOrgRole('owner', 'admin', 'regional', 'staff')
  @ApiOperation({ summary: 'Get Ably token request for PM real-time inbox' })
  @ApiResponse({ status: 201 })
  ablyToken() {
    return this.messagingService.pmAblyToken();
  }
}
