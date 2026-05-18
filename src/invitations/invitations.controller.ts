import { Body, Controller, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { parseBody } from '@/common/parse-body';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import { CreateInvitationSchema } from './dto/invitation.dto';
import { InvitationsService } from './invitations.service';

@ApiTags('Invitations')
@ApiBearerAuth('clerk-jwt')
@Controller()
export class InvitationsController {
  constructor(private readonly service: InvitationsService) {}

  @Post('organizations/current/invitations')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Send an invitation to join the organization (owner / admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['inviteeEmail', 'orgRole'],
      properties: {
        inviteeEmail: { type: 'string', format: 'email', example: 'newstaff@example.com' },
        inviteeName: { type: 'string', example: 'Jane Smith' },
        orgRole: { type: 'string', enum: ['admin', 'regional', 'staff'] },
        propertyAssignments: {
          type: 'array',
          items: {
            type: 'object',
            required: ['propertyId', 'propertyRole'],
            properties: {
              propertyId: { type: 'string', format: 'uuid' },
              propertyRole: { type: 'string', enum: ['manager', 'agent', 'viewer'] },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Invitation created and email sent' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Insufficient role' })
  create(@Body() body: unknown) {
    return this.service.create(parseBody(CreateInvitationSchema, body));
  }

  @Post('invitations/:token/accept')
  @UseGuards(BearerAuthGuard)
  @ApiOperation({ summary: 'Accept an invitation by token (no organization context required)' })
  @ApiParam({ name: 'token', type: 'string', description: '64-character hex token from the invitation email' })
  @ApiResponse({ status: 201, description: 'Invitation accepted, membership created' })
  @ApiResponse({ status: 401, description: 'Missing or invalid Bearer token' })
  @ApiResponse({ status: 403, description: "Authenticated user's email does not match the invitation" })
  @ApiResponse({ status: 404, description: 'Token not found or user not provisioned' })
  @ApiResponse({ status: 409, description: 'Invitation already accepted' })
  @ApiResponse({ status: 410, description: 'Invitation revoked or expired' })
  accept(
    @Param('token') token: string,
    @Req() req: Request & { bearerUser?: { clerkId: string } },
  ) {
    return this.service.accept(token, req.bearerUser!.clerkId);
  }

  @Post('invitations/:id/revoke')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Revoke a pending invitation (owner / admin)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 201, description: 'Invitation revoked' })
  @ApiResponse({ status: 403, description: 'Insufficient role' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 409, description: 'Invitation is not in pending status' })
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.revoke(id);
  }
}
