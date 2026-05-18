import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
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
import { SystemOwnerGuard, type SystemUser } from '@/common/guards/system-owner.guard';
import {
  CreateOrganizationSchema,
  TransferOwnershipSchema,
  UpdateOrganizationSchema,
  UpdateTeamMemberSchema,
} from './dto/organization.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('Organizations')
@ApiBearerAuth('clerk-jwt')
@Controller()
export class OrganizationsController {
  constructor(private readonly service: OrganizationsService) {}

  // ── System-owner-only ──────────────────────────────────────────────────────

  @Post('admin/organizations')
  @UseGuards(SystemOwnerGuard)
  @ApiOperation({ summary: 'Create an organization (system-owner only)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'slug', 'billingEmail'],
      properties: {
        name: { type: 'string', example: 'Acme Property Management' },
        slug: { type: 'string', pattern: '^[a-z0-9-]+$', example: 'acme-pm' },
        billingEmail: { type: 'string', format: 'email', example: 'billing@acme.com' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Organization created' })
  @ApiResponse({ status: 401, description: 'Missing or invalid Bearer token' })
  @ApiResponse({ status: 403, description: 'Caller is not a system owner' })
  @ApiResponse({ status: 409, description: 'Email domain or slug already registered' })
  createForAdmin(@Body() body: unknown, @Req() req: Request & { systemUser?: SystemUser }) {
    const dto = parseBody(CreateOrganizationSchema, body);
    return this.service.createForAdmin(dto, req.systemUser!.id);
  }

  // ── Org-scoped ─────────────────────────────────────────────────────────────

  @Get('organizations/current')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Get the current organization' })
  @ApiResponse({ status: 200, description: 'Current organization record' })
  @ApiResponse({ status: 401, description: 'Missing or invalid Bearer token' })
  @ApiResponse({ status: 403, description: 'User is not a member of this organization' })
  getCurrent() {
    return this.service.getCurrent();
  }

  @Patch('organizations/current')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Update organization settings (owner / admin)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200 },
        billingEmail: { type: 'string', format: 'email' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Organization updated' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Insufficient role' })
  update(@Body() body: unknown) {
    return this.service.update(parseBody(UpdateOrganizationSchema, body));
  }

  @Post('organizations/transfer-ownership')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Transfer ownership to another member (owner only)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['newOwnerUserId'],
      properties: {
        newOwnerUserId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Ownership transferred' })
  @ApiResponse({ status: 403, description: 'Caller is not the owner' })
  @ApiResponse({ status: 404, description: 'Target user is not a member' })
  transferOwnership(@Body() body: unknown) {
    return this.service.transferOwnership(parseBody(TransferOwnershipSchema, body));
  }

  @Get('organizations/current/team')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'List team members with property assignments (owner / admin)' })
  @ApiResponse({ status: 200, description: 'Array of team members' })
  @ApiResponse({ status: 403, description: 'Insufficient role' })
  listTeam() {
    return this.service.listTeam();
  }

  @Patch('organizations/current/team/:userId')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: "Update a team member's role or property assignments (owner / admin)" })
  @ApiParam({ name: 'userId', type: 'string', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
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
  @ApiResponse({ status: 200, description: 'Member updated' })
  @ApiResponse({ status: 403, description: 'Insufficient role or attempting to modify own membership' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  updateTeamMember(@Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) {
    return this.service.updateTeamMember(userId, parseBody(UpdateTeamMemberSchema, body));
  }

  @Delete('organizations/current/team/:userId')
  @UseGuards(OrgRoleGuard)
  @RequireOrgRole('owner', 'admin')
  @ApiSecurity('x-org-id')
  @ApiOperation({ summary: 'Remove a team member (owner / admin)' })
  @ApiParam({ name: 'userId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Member removed' })
  @ApiResponse({ status: 403, description: 'Cannot remove yourself or the owner' })
  @ApiResponse({ status: 404, description: 'Member not found' })
  removeTeamMember(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.removeTeamMember(userId);
  }
}
