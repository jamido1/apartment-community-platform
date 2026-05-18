import {
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { randomBytes } from 'crypto';
import type { Env } from '@/config/env';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import { ResidentInvitationsRepository } from './resident-invitations.repository';
import { ResidentsRepository } from './residents.repository';

@Injectable()
export class ResidentInvitationsService {
  private readonly logger = new Logger(ResidentInvitationsService.name);
  private readonly resend: Resend | null;
  private readonly fromAddress: string;
  private readonly appUrl: string;
  private readonly twilioAccountSid: string | undefined;
  private readonly twilioAuthToken: string | undefined;
  private readonly twilioPhone: string | undefined;

  constructor(
    private readonly invRepo: ResidentInvitationsRepository,
    private readonly residentRepo: ResidentsRepository,
    private readonly propertiesRepo: PropertiesRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
    config: ConfigService<Env>,
  ) {
    const resendKey = config.get('RESEND_API_KEY', { infer: true });
    this.resend = resendKey ? new Resend(resendKey) : null;
    this.fromAddress =
      config.get('RESEND_FROM_ADDRESS', { infer: true }) ?? 'noreply@example.com';
    this.appUrl = config.get('APP_URL', { infer: true })!;
    this.twilioAccountSid = config.get('TWILIO_ACCOUNT_SID', { infer: true });
    this.twilioAuthToken = config.get('TWILIO_AUTH_TOKEN', { infer: true });
    this.twilioPhone = config.get('TWILIO_PHONE_NUMBER', { infer: true });
  }

  /** Convenience wrapper used by the controller — resolves property name from propertyId. */
  async sendInvitationForProperty(membershipId: string, propertyId: string): Promise<void> {
    const property = await this.propertiesRepo.findById(propertyId);
    return this.sendInvitation(membershipId, property.name);
  }

  /**
   * Sends (or resends) a resident invitation.
   * Contact info is carried on the resident_memberships row from the add-resident step.
   * Each call creates a fresh token; the previous pending invitation is revoked.
   */
  async sendInvitation(membershipId: string, propertyName: string): Promise<void> {
    const ctx = this.requestContext.get();

    const membership = await this.residentRepo.getMembershipById(membershipId);
    if (!membership) throw new NotFoundException('Resident not found');
    if (membership.status !== 'invited') {
      throw new ConflictException('Can only send invitations to residents with invited status');
    }

    // Revoke the previous pending invitation if any (resend flow)
    const existing = await this.residentRepo.findActiveInvitationForMembership(membershipId);
    if (existing) {
      await this.invRepo.updateStatus(existing.id, 'revoked');
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 14);

    const inv = await this.invRepo.create({
      organizationId: ctx.organizationId,
      propertyId: membership.propertyId,
      unitId: membership.unitId ?? undefined,
      inviteeEmail: membership.inviteeEmail ?? undefined,
      inviteePhone: membership.inviteePhone ?? undefined,
      inviteeName: membership.inviteeName,
      inviterUserId: ctx.userId,
      token,
      expiresAt,
      status: 'pending',
    });

    await this.residentRepo.linkInvitationToMembership(membershipId, inv.id);

    const acceptUrl = `${this.appUrl}/resident-invitations/${token}/accept`;
    const sentVia: string[] = [];

    if (inv.inviteeEmail) {
      await this.sendEmail(inv.inviteeEmail, inv.inviteeName, propertyName, acceptUrl).catch(
        (err: unknown) => {
          this.logger.error({ err, invitationId: inv.id }, 'Failed to send resident invitation email');
        },
      );
      sentVia.push('email');
    }

    if (inv.inviteePhone) {
      await this.sendSms(inv.inviteePhone, inv.inviteeName, propertyName, acceptUrl).catch(
        (err: unknown) => {
          this.logger.error({ err, invitationId: inv.id }, 'Failed to send resident invitation SMS');
        },
      );
      sentVia.push('sms');
    }

    if (sentVia.length > 0) {
      await this.invRepo.markSent(inv.id, sentVia);
    }

    await this.audit.log('resident.invitation_sent', 'resident_invitation', inv.id, {
      membershipId,
      sentVia,
    });
  }

  async revoke(invitationId: string): Promise<void> {
    const invitation = await this.invRepo.findById(invitationId);
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== 'pending') {
      throw new ConflictException('Only pending invitations can be revoked');
    }

    await this.invRepo.updateStatus(invitationId, 'revoked');
    await this.audit.log('resident.invitation_revoked', 'resident_invitation', invitationId);
  }

  /**
   * Three-case accept logic:
   * 1. No clerkUserId → { status: 'signup_required' } — frontend sends user through Clerk signup
   * 2. Existing user, email matches (or invitation has no email) → activate membership → { status: 'accepted' }
   * 3. Existing user, email mismatch → 422 INVITATION_EMAIL_MISMATCH
   */
  async accept(
    token: string,
    clerkUserId: string | null,
  ): Promise<{ status: 'signup_required' } | { status: 'accepted'; membershipId: string }> {
    const invitation = await this.invRepo.findByToken(token);
    if (!invitation) throw new NotFoundException('Invitation not found');

    if (invitation.status === 'accepted') throw new ConflictException('Invitation already accepted');
    if (invitation.status === 'revoked') throw new GoneException('Invitation has been revoked');
    if (invitation.status === 'expired' || invitation.expiresAt < new Date()) {
      throw new GoneException('Invitation has expired');
    }

    // Case 1 — no auth; frontend must send user through Clerk signup first
    if (!clerkUserId) {
      return { status: 'signup_required' };
    }

    const user = await this.invRepo.findUserByClerkId(clerkUserId);
    if (!user) throw new NotFoundException('User record not found — complete Clerk signup first');

    // Case 3 — email mismatch
    if (
      invitation.inviteeEmail &&
      user.email.toLowerCase() !== invitation.inviteeEmail.toLowerCase()
    ) {
      throw new UnprocessableEntityException({
        error: {
          code: 'INVITATION_EMAIL_MISMATCH',
          message: 'This invitation was sent to a different email address',
        },
      });
    }

    // Case 2 — attach account
    const membership = await this.invRepo.findMembershipByInvitationId(invitation.id, invitation.organizationId);
    if (!membership) throw new NotFoundException('Resident membership not found');

    await this.invRepo.acceptTransaction(invitation, membership.id, user.id);

    await this.audit.logDirect(
      invitation.organizationId,
      user.id,
      'resident.invitation_accepted',
      'resident_membership',
      membership.id,
    );

    return { status: 'accepted', membershipId: membership.id };
  }

  private async sendEmail(
    to: string,
    name: string,
    propertyName: string,
    acceptUrl: string,
  ): Promise<void> {
    if (!this.resend) {
      this.logger.warn('RESEND_API_KEY not configured — resident invitation email not sent');
      return;
    }
    await this.resend.emails.send({
      from: this.fromAddress,
      to,
      subject: `You're invited to join ${propertyName} on Apartment Community`,
      text: [
        `Hi ${name},`,
        ``,
        `Your community "${propertyName}" uses Apartment Community for announcements and resident services.`,
        ``,
        `Set up your account here: ${acceptUrl}`,
        ``,
        `This link expires in 14 days.`,
      ].join('\n'),
      html: `<p>Hi ${name},</p><p>Your community <strong>${propertyName}</strong> uses Apartment Community for announcements and resident services.</p><p><a href="${acceptUrl}">Set up your account</a></p><p>This link expires in 14 days.</p>`,
    });
  }

  private async sendSms(
    to: string,
    name: string,
    propertyName: string,
    acceptUrl: string,
  ): Promise<void> {
    if (!this.twilioAccountSid || !this.twilioAuthToken || !this.twilioPhone) {
      this.logger.warn('Twilio not configured — resident invitation SMS not sent');
      return;
    }
    // TCPA-compliant: property name + STOP keyword required
    const body =
      `Hi ${name}, your community ${propertyName} uses Apartment Community for announcements. ` +
      `Set up: ${acceptUrl} . Reply STOP to opt out.`;

    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.twilioAccountSid}/Messages.json`;
    const params = new URLSearchParams({ To: to, From: this.twilioPhone, Body: body });
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization:
          'Basic ' +
          Buffer.from(`${this.twilioAccountSid}:${this.twilioAuthToken}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Twilio SMS failed: ${resp.status} ${text}`);
    }
  }
}
