import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { randomBytes } from 'crypto';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import type { Env } from '@/config/env';
import { OrganizationsRepository } from '@/organizations/organizations.repository';
import { UsersRepository } from '@/users/users.repository';
import { invitationEmailHtml, invitationEmailText } from '@/templates/invitation-email';
import type { CreateInvitationDto } from './dto/invitation.dto';
import { InvitationsRepository } from './invitations.repository';

const INVITATION_TTL_DAYS = 14;

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);
  private readonly resend: Resend | null;
  private readonly fromAddress: string;
  private readonly appUrl: string;

  constructor(
    private readonly repo: InvitationsRepository,
    private readonly usersRepo: UsersRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly orgRepo: OrganizationsRepository,
    config: ConfigService<Env>,
  ) {
    const apiKey = config.get('RESEND_API_KEY', { infer: true });
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.fromAddress = config.get('RESEND_FROM_ADDRESS', { infer: true }) ?? 'noreply@example.com';
    this.appUrl = config.get('APP_URL', { infer: true })!;
  }

  async create(dto: CreateInvitationDto) {
    const ctx = this.requestContext.get();

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + INVITATION_TTL_DAYS);

    const token = randomBytes(32).toString('hex');

    const invitation = await this.repo.create({
      organizationId: ctx.organizationId,
      inviteeEmail: dto.inviteeEmail.toLowerCase(),
      inviteeName: dto.inviteeName ?? null,
      orgRole: dto.orgRole,
      propertyAssignmentsJson: dto.propertyAssignments ?? null,
      inviterUserId: ctx.userId,
      token,
      expiresAt,
      status: 'pending',
    });

    await this.audit.log('invitation_sent', 'invitation', invitation.id, {
      inviteeEmail: dto.inviteeEmail,
    });

    const org = await this.orgRepo.findCurrent(ctx.organizationId);

    await this.sendEmail(invitation.id, dto, org.name, token).catch((err: unknown) => {
      this.logger.error({ err, invitationId: invitation.id }, 'Failed to send invitation email');
    });

    return invitation;
  }

  async accept(token: string, clerkUserId: string) {
    const invitation = await this.repo.findByToken(token);
    if (!invitation) throw new NotFoundException('Invitation not found');

    if (invitation.status === 'accepted') throw new ConflictException('Invitation already accepted');
    if (invitation.status === 'revoked') throw new GoneException('Invitation has been revoked');
    if (invitation.status === 'expired' || invitation.expiresAt < new Date()) {
      throw new GoneException('Invitation has expired');
    }

    const user = await this.usersRepo.findUserByClerkId(clerkUserId);
    // User authenticated via Clerk but not yet provisioned in our DB.
    // Auth middleware auto-provisions on the next regular API call; tell the
    // frontend to retry after a brief session-establishment request.
    if (!user) return { status: 'signup_required' as const };

    if (user.email.toLowerCase() !== invitation.inviteeEmail.toLowerCase()) {
      throw new ForbiddenException(
        'This invitation was sent to a different email address',
      );
    }

    await this.repo.acceptTransaction(invitation, user.id);
    await this.audit.logDirect(
      invitation.organizationId,
      user.id,
      'invitation_accepted',
      'invitation',
      invitation.id,
    );

    return { status: 'accepted' as const, message: 'Invitation accepted' };
  }

  async revoke(invitationId: string) {
    const invitation = await this.repo.findById(invitationId);
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== 'pending') {
      throw new ConflictException('Only pending invitations can be revoked');
    }

    await this.repo.updateStatus(invitationId, 'revoked');
    await this.audit.log('invitation_revoked', 'invitation', invitationId);
  }

  private async sendEmail(
    _invitationId: string,
    dto: CreateInvitationDto,
    orgName: string,
    token: string,
  ): Promise<void> {
    if (!this.resend) {
      this.logger.warn('RESEND_API_KEY not configured — invitation email not sent');
      return;
    }

    const acceptUrl = `${this.appUrl}/invitations/${token}/accept`;

    await this.resend.emails.send({
      from: this.fromAddress,
      to: dto.inviteeEmail,
      subject: `You've been invited to join ${orgName} on Apartment Community`,
      html: invitationEmailHtml({
        inviteeName: dto.inviteeName ?? null,
        orgName,
        inviterName: 'A team member',
        acceptUrl,
      }),
      text: invitationEmailText({
        inviteeName: dto.inviteeName ?? null,
        orgName,
        inviterName: 'A team member',
        acceptUrl,
      }),
    });
  }
}
