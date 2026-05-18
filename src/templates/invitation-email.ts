export interface InvitationEmailParams {
  inviteeName: string | null;
  orgName: string;
  inviterName: string;
  acceptUrl: string;
}

export function invitationEmailHtml(p: InvitationEmailParams): string {
  const greeting = p.inviteeName ? `Hi ${p.inviteeName},` : 'Hello,';
  return `<!DOCTYPE html>
<html>
<body style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:32px 16px;color:#111;">
  <p>${greeting}</p>
  <p><strong>${p.inviterName}</strong> has invited you to join <strong>${p.orgName}</strong> on Apartment Community.</p>
  <p style="margin:32px 0;">
    <a href="${p.acceptUrl}"
       style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">
      Accept Invitation
    </a>
  </p>
  <p style="color:#6b7280;font-size:14px;">
    This invitation expires in 14 days. If you didn't expect it, you can safely ignore this email.
  </p>
</body>
</html>`;
}

export function invitationEmailText(p: InvitationEmailParams): string {
  const greeting = p.inviteeName ? `Hi ${p.inviteeName},` : 'Hello,';
  return `${greeting}

${p.inviterName} has invited you to join ${p.orgName} on Apartment Community.

Accept your invitation: ${p.acceptUrl}

This invitation expires in 14 days. If you didn't expect it, you can safely ignore this email.`;
}
