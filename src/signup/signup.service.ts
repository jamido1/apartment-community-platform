import { ConflictException, Injectable } from '@nestjs/common';
import { AuditService } from '@/audit/audit.service';
import { UsersRepository } from '@/users/users.repository';
import type { CreateOrgSignupDto } from './dto/signup.dto';
import { SignupRepository } from './signup.repository';

@Injectable()
export class SignupService {
  constructor(
    private readonly repo: SignupRepository,
    private readonly usersRepo: UsersRepository,
    private readonly audit: AuditService,
  ) {}

  async createOrganization(clerkUserId: string, dto: CreateOrgSignupDto) {
    const domainHits = await this.repo.findOrgsByDomain(dto.billingEmail);
    if (domainHits.length > 0) {
      throw new ConflictException({
        error: {
          code: 'DUPLICATE_ORGANIZATION_DOMAIN',
          message:
            'An organization with this email domain already exists. Contact your admin to request access.',
        },
      });
    }

    const user = await this.usersRepo.findUserByClerkId(clerkUserId);
    if (!user) throw new ConflictException('User record not found. Complete Clerk sign-up first.');

    const existing = await this.repo.findOrgBySlug(dto.slug);
    if (existing) {
      throw new ConflictException({
        error: { code: 'SLUG_TAKEN', message: 'This organization slug is already taken' },
      });
    }

    const { org, membership } = await this.repo.createOrgWithOwner(
      { name: dto.name, slug: dto.slug, billingEmail: dto.billingEmail },
      user.id,
    );

    await this.audit.logDirect(org.id, user.id, 'org_created', 'organization', org.id, {
      source: 'self-service',
    });

    return { organization: org, membership };
  }
}
