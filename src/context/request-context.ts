export type OrgRole = 'owner' | 'admin' | 'regional' | 'staff' | 'resident';

export interface RequestContext {
  userId: string;
  clerkUserId: string;
  organizationId: string;
  role: OrgRole;
  isSystemOwner: boolean;
}
