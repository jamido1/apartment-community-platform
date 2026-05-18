import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import type {
  CreateOrganizationDto,
  TransferOwnershipDto,
  UpdateOrganizationDto,
  UpdateTeamMemberDto,
} from './dto/organization.dto';
import { OrganizationsRepository } from './organizations.repository';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly repo: OrganizationsRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  getCurrent() {
    const { organizationId } = this.requestContext.get();
    return this.repo.findCurrent(organizationId);
  }

  async update(dto: UpdateOrganizationDto) {
    const ctx = this.requestContext.get();
    const org = await this.repo.update(ctx.organizationId, dto);
    await this.audit.log('org_updated', 'organization', org.id, { changes: dto });
    return org;
  }

  async transferOwnership(dto: TransferOwnershipDto) {
    const ctx = this.requestContext.get();

    const newOwnerMembership = await this.repo.findMembership(
      dto.newOwnerUserId,
      ctx.organizationId,
    );
    if (!newOwnerMembership) {
      throw new NotFoundException('Target user is not an active member of this organization');
    }

    // Atomic: demote current owner to admin and promote new owner in one transaction.
    await this.repo.transferOwnership(ctx.userId, dto.newOwnerUserId, ctx.organizationId);

    await this.audit.log('ownership_transferred', 'organization', ctx.organizationId, {
      fromUserId: ctx.userId,
      toUserId: dto.newOwnerUserId,
    });
  }

  listTeam() {
    const ctx = this.requestContext.get();
    return this.repo.listTeamWithAssignments(ctx.organizationId);
  }

  async updateTeamMember(targetUserId: string, dto: UpdateTeamMemberDto) {
    const ctx = this.requestContext.get();

    if (targetUserId === ctx.userId) {
      throw new ForbiddenException('Cannot modify your own membership via this endpoint');
    }

    const membership = await this.repo.findMembership(targetUserId, ctx.organizationId);
    if (!membership) throw new NotFoundException('Team member not found');

    // Prevent demoting an owner unless caller is also owner
    if (membership.orgRole === 'owner' && ctx.role !== 'owner') {
      throw new ForbiddenException('Only the owner can modify another owner\'s role');
    }

    if (dto.orgRole) {
      await this.repo.upsertMembership(targetUserId, ctx.organizationId, dto.orgRole);
    }

    if (dto.propertyAssignments !== undefined) {
      await this.repo.replacePropertyAssignments(
        targetUserId,
        ctx.organizationId,
        dto.propertyAssignments,
        ctx.userId,
      );
    }

    await this.audit.log('team_member_updated', 'user', targetUserId, {
      changes: dto,
    });
  }

  async removeTeamMember(targetUserId: string) {
    const ctx = this.requestContext.get();

    if (targetUserId === ctx.userId) {
      throw new ForbiddenException('Cannot remove yourself');
    }

    const membership = await this.repo.findMembership(targetUserId, ctx.organizationId);
    if (!membership) throw new NotFoundException('Team member not found');

    if (membership.orgRole === 'owner') {
      throw new ForbiddenException('Cannot remove the organization owner');
    }

    await this.repo.removeMembership(targetUserId, ctx.organizationId);
    await this.audit.log('team_member_removed', 'user', targetUserId);
  }

  async createForAdmin(dto: CreateOrganizationDto, actorUserId: string) {
    await this.checkSlugUnique(dto.slug);
    await this.checkDomainUnique(dto.billingEmail);
    const org = await this.repo.create({
      name: dto.name,
      slug: dto.slug,
      billingEmail: dto.billingEmail,
    });
    await this.audit.logDirect(org.id, actorUserId, 'org_created', 'organization', org.id, {
      source: 'admin',
    });
    return org;
  }

  private async checkSlugUnique(slug: string): Promise<void> {
    const existing = await this.repo.findBySlug(slug);
    if (existing) {
      throw new ConflictException({
        error: { code: 'SLUG_TAKEN', message: 'This organization slug is already taken' },
      });
    }
  }

  async checkDomainUnique(email: string): Promise<void> {
    const domain = email.split('@')[1]?.toLowerCase() ?? '';
    if (!domain) throw new ConflictException({ error: { code: 'INVALID_EMAIL', message: 'Invalid email' } });

    // Check orgs whose billing_email ends with @domain
    const existing = await this.repo.findByDomain(`%@${domain}`);
    if (existing.length > 0) {
      throw new ConflictException({
        error: {
          code: 'DUPLICATE_ORGANIZATION_DOMAIN',
          message:
            'An organization with this email domain already exists. Contact your admin to request access.',
        },
      });
    }
  }
}
