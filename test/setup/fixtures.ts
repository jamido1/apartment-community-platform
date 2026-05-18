export const TEST_ORG_ID   = '00000000-0000-0000-0000-000000000001';
export const TEST_USER_ID  = '00000000-0000-0000-0000-000000000002';
export const TEST_PROP_ID  = '00000000-0000-0000-0000-000000000003';
export const TEST_INV_ID   = '00000000-0000-0000-0000-000000000004';
export const TEST_USER2_ID = '00000000-0000-0000-0000-000000000005';

// Tokens used in Authorization: Bearer <token> headers in e2e tests.
// MockAuthMiddleware maps these to pre-configured RequestContext values.
export const TOKENS = {
  owner:    'test-owner-token',
  admin:    'test-admin-token',
  staff:    'test-staff-token',
  bearer:   'test-bearer-token',    // signup + invitation accept (BearerAuthGuard)
  sysOwner: 'test-sysowner-token',  // admin/organizations (SystemOwnerGuard)
};

export const testOrg = {
  id: TEST_ORG_ID,
  name: 'Test Org',
  slug: 'test-org',
  billingEmail: 'billing@test.com',
  createdAt: new Date('2026-01-01'),
};

export const testUser = {
  id: TEST_USER_ID,
  clerkId: 'clerk-test',
  email: 'owner@test.com',
  name: 'Test Owner',
  phone: null,
  isSystemOwner: false,
  createdAt: new Date('2026-01-01'),
};

export const testMembership = {
  id: '00000000-0000-0000-0000-000000000010',
  userId: TEST_USER_ID,
  organizationId: TEST_ORG_ID,
  orgRole: 'owner',
  status: 'active',
  joinedAt: new Date('2026-01-01'),
};

export const testProperty = {
  id: TEST_PROP_ID,
  organizationId: TEST_ORG_ID,
  name: 'Maple Court',
  address: '123 Main St',
  city: 'Boston',
  state: 'MA',
  postalCode: '02101',
  country: 'US',
  timezone: 'America/New_York',
  status: 'active',
  unitCount: 0,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};

export const TEST_RES_MBR_ID  = '00000000-0000-0000-0000-000000000020';
export const TEST_RES_INV_ID  = '00000000-0000-0000-0000-000000000021';
export const TEST_RESIDENT_ID = '00000000-0000-0000-0000-000000000022';

export const testResidentUser = {
  id: TEST_RESIDENT_ID,
  clerkId: 'clerk-resident',
  email: 'resident@test.com',
  name: 'Alice Resident',
  phone: '+15551234567',
  isSystemOwner: false,
  createdAt: new Date('2026-01-01'),
};

export const testResidentMembership = {
  id: TEST_RES_MBR_ID,
  organizationId: TEST_ORG_ID,
  userId: TEST_RESIDENT_ID,
  propertyId: TEST_PROP_ID,
  unitId: null,
  inviteeEmail: 'resident@test.com',
  inviteePhone: '+15551234567',
  inviteeName: 'Alice Resident',
  status: 'invited',
  invitationId: null,
  invitedAt: new Date('2026-01-01'),
  activatedAt: null,
  deactivatedAt: null,
  moveOutGraceUntil: null,
};

export const testResidentInvitation = {
  id: TEST_RES_INV_ID,
  organizationId: TEST_ORG_ID,
  propertyId: TEST_PROP_ID,
  unitId: null,
  inviteeEmail: 'resident@test.com',
  inviteePhone: '+15551234567',
  inviteeName: 'Alice Resident',
  inviterUserId: TEST_USER_ID,
  token: 'resident-invite-token-64charsxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  expiresAt: new Date(Date.now() + 86_400_000 * 14),
  status: 'pending',
  sentVia: [],
  acceptedAt: null,
  acceptedByUserId: null,
  createdAt: new Date('2026-01-01'),
};

export const testInvitation = {
  id: TEST_INV_ID,
  organizationId: TEST_ORG_ID,
  inviteeEmail: 'new@test.com',
  inviteeName: 'New User',
  orgRole: 'staff',
  propertyAssignmentsJson: null,
  inviterUserId: TEST_USER_ID,
  token: 'abc123token',
  expiresAt: new Date(Date.now() + 86_400_000 * 14),
  status: 'pending',
  createdAt: new Date('2026-01-01'),
  acceptedAt: null,
  acceptedByUserId: null,
};
