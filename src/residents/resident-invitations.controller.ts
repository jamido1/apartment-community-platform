import { Controller, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { OrgRoleGuard, RequireOrgRole } from '@/common/guards/org-role.guard';
import { OptionalBearerAuthGuard } from '@/common/guards/optional-bearer-auth.guard';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';
import { ResidentInvitationsService } from './resident-invitations.service';

@ApiTags('Resident Invitations')
@Controller()
export class ResidentInvitationsController {
  constructor(private readonly service: ResidentInvitationsService) {}

  // ── PM action ─────────────────────────────────────────────────────────────

  @Post('resident-invitations/:id/revoke')
  @ApiBearerAuth('clerk-jwt')
  @ApiSecurity('x-org-id')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiOperation({ summary: 'Revoke a pending resident invitation (owner / admin)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 201, description: 'Invitation revoked' })
  @ApiResponse({ status: 409, description: 'Invitation is not in pending state' })
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.revoke(id);
  }

  // ── Public / resident action ───────────────────────────────────────────────
  // Excluded from AuthMiddleware in app.module.ts; uses optional BearerAuthGuard.

  @Post('resident-invitations/:token/accept')
  @UseGuards(OptionalBearerAuthGuard)
  @ApiOperation({ summary: 'Accept a resident invitation via magic-link token' })
  @ApiParam({ name: 'token', type: 'string', description: '64-char hex token from invitation link' })
  @ApiResponse({ status: 201, description: '{ status: "accepted" } or { status: "signup_required" }' })
  @ApiResponse({ status: 409, description: 'Already accepted' })
  @ApiResponse({ status: 410, description: 'Revoked or expired' })
  @ApiResponse({ status: 422, description: 'INVITATION_EMAIL_MISMATCH' })
  accept(
    @Param('token') token: string,
    @Req() req: Request & { bearerUser?: BearerUser },
  ) {
    const clerkUserId = req.bearerUser?.clerkId ?? null;
    return this.service.accept(token, clerkUserId);
  }
}
