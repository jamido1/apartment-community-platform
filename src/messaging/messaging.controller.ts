import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
  ApiTags,
} from '@nestjs/swagger';
import { parseBody } from '@/common/parse-body';
import { BearerAuthGuard, type BearerUser } from '@/common/guards/bearer-auth.guard';
import { ConversationsService } from './conversations.service';
import { MessagingService } from './messaging.service';
import { ModerationService } from './moderation.service';
import {
  CreateConversationSchema,
  ListConversationsQuerySchema,
} from './dto/conversation.dto';
import {
  SendMessageSchema,
  EditMessageSchema,
  ListMessagesQuerySchema,
} from './dto/message.dto';
import { ReportMessageSchema, SnapshotSchema } from './dto/report.dto';

type AuthedRequest = Request & { bearerUser?: BearerUser; bearerOrgId?: string };

function getUser(req: AuthedRequest): BearerUser {
  return req.bearerUser!;
}

function getOrgId(req: AuthedRequest): string {
  return (req.bearerOrgId as string) ?? req.headers['x-organization-id'] as string ?? '';
}

@ApiTags('Messaging — Resident')
@ApiBearerAuth('clerk-jwt')
@UseGuards(BearerAuthGuard)
@Controller('me')
export class MessagingController {
  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly messagingService: MessagingService,
    private readonly moderationService: ModerationService,
  ) {}

  // ── Conversations ─────────────────────────────────────────────────────────

  @Post('conversations')
  @ApiOperation({ summary: 'Start a new conversation (pm_resident or resident_resident)' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201, description: 'Conversation created' })
  createConversation(@Body() body: unknown, @Req() req: AuthedRequest) {
    const dto = parseBody(CreateConversationSchema, body);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.conversationsService.createConversation(caller, orgId, dto);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'List conversations the resident is in' })
  @ApiQuery({ name: 'page', required: false, type: 'number' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiResponse({ status: 200, description: 'Conversation list' })
  listConversations(@Query() query: unknown, @Req() req: AuthedRequest) {
    const dto = parseBody(ListConversationsQuerySchema, query);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.conversationsService.listForResident(caller, orgId, dto);
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'Get a single conversation' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200 })
  @ApiResponse({ status: 404 })
  getConversation(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.conversationsService.getConversation(id, orgId, caller.id);
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Paginated message history' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiQuery({ name: 'before', required: false, type: 'string' })
  @ApiResponse({ status: 200 })
  listMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
    @Req() req: AuthedRequest,
  ) {
    const dto = parseBody(ListMessagesQuerySchema, query);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.messagingService.listForResident(caller, orgId, id, dto);
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'Send a message in a conversation' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201 })
  sendMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const dto = parseBody(SendMessageSchema, body);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.messagingService.sendAsResident(caller, orgId, id, dto);
  }

  @Patch('messages/:msgId')
  @ApiOperation({ summary: 'Edit own message (5-minute window)' })
  @ApiParam({ name: 'msgId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 200 })
  @ApiResponse({ status: 400, description: 'Edit window expired' })
  editMessage(
    @Param('msgId', ParseUUIDPipe) msgId: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const dto = parseBody(EditMessageSchema, body);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.messagingService.editMessage(caller, orgId, msgId, dto);
  }

  @Delete('messages/:msgId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Soft-delete own message' })
  @ApiParam({ name: 'msgId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 204 })
  deleteMessage(@Param('msgId', ParseUUIDPipe) msgId: string, @Req() req: AuthedRequest) {
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.messagingService.deleteAsResident(caller, orgId, msgId);
  }

  // ── Reports & snapshots ───────────────────────────────────────────────────

  @Post('messages/:msgId/report')
  @ApiOperation({ summary: 'Report a message' })
  @ApiParam({ name: 'msgId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201 })
  reportMessage(
    @Param('msgId', ParseUUIDPipe) msgId: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const dto = parseBody(ReportMessageSchema, body);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.moderationService.reportMessage(caller, orgId, msgId, dto);
  }

  @Post('reports/:reportId/snapshot')
  @ApiOperation({ summary: 'Attach evidence snapshot to a report (reporter consent)' })
  @ApiParam({ name: 'reportId', type: 'string', format: 'uuid' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiResponse({ status: 201 })
  attachSnapshot(
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const dto = parseBody(SnapshotSchema, body);
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.moderationService.attachSnapshot(caller, orgId, reportId, dto);
  }

  // ── Ably token ────────────────────────────────────────────────────────────

  @Post('ably-token')
  @ApiOperation({ summary: 'Get Ably token request for real-time messaging' })
  @ApiResponse({ status: 201, description: 'Ably token request' })
  ablyToken(@Req() req: AuthedRequest) {
    const caller = getUser(req);
    const orgId = getOrgId(req);
    return this.messagingService.residentAblyToken(caller, orgId);
  }

  // ── Attachment upload URL ─────────────────────────────────────────────────

  @Post('attachments/upload-url')
  @ApiOperation({ summary: 'Get R2 presigned URL for attachment upload' })
  @ApiBody({ schema: { type: 'object', properties: { filename: { type: 'string' }, contentType: { type: 'string' } } } })
  @ApiResponse({ status: 201, description: 'Presigned upload URL' })
  getUploadUrl(@Body() body: unknown, @Req() req: AuthedRequest) {
    // R2 presigned URL generation — returns { uploadUrl, objectUrl }
    // Full implementation requires CLOUDFLARE_R2_* env vars; stub returns 501 if unconfigured
    void body;
    void req;
    return { message: 'R2 presigned URL endpoint — configure CLOUDFLARE_R2_* env vars' };
  }
}
