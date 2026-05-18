import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  PayloadTooLargeException,
} from '@nestjs/common';

const { mockParse } = vi.hoisted(() => ({
  mockParse: vi.fn(),
}));

vi.mock('csv-parse/sync', () => ({ parse: mockParse }));

import { PropertiesService } from './properties.service';
import type { PropertiesRepository } from './properties.repository';
import type { AuditService } from '@/audit/audit.service';
import type { RequestContextService } from '@/context/request-context.service';
import type { OrgRole } from '@/context/request-context';

function makeCtx(role: OrgRole = 'owner', userId = 'user-1') {
  return { userId, clerkUserId: 'clerk-1', organizationId: 'org-1', role, isSystemOwner: false };
}

const fakeProperty = { id: 'prop-1', organizationId: 'org-1', name: 'Sunset Apts', archivedAt: null };
const fakeUnit = { id: 'unit-1', organizationId: 'org-1', propertyId: 'prop-1', unitNumber: '101' };

function makeService(
  repoOverrides: Partial<PropertiesRepository> = {},
  ctxOverride = makeCtx(),
) {
  const repo: PropertiesRepository = {
    findAll: vi.fn().mockResolvedValue([fakeProperty]),
    findById: vi.fn().mockResolvedValue(fakeProperty),
    hasAccess: vi.fn().mockResolvedValue(true),
    create: vi.fn().mockResolvedValue(fakeProperty),
    update: vi.fn().mockResolvedValue(fakeProperty),
    archive: vi.fn().mockResolvedValue(undefined),
    createUnit: vi.fn().mockResolvedValue(fakeUnit),
    bulkCreateUnits: vi.fn().mockResolvedValue(2),
    incrementUnitCount: vi.fn().mockResolvedValue(undefined),
    ...repoOverrides,
  } as unknown as PropertiesRepository;

  const audit: AuditService = {
    log: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;

  const requestContext = {
    get: vi.fn().mockReturnValue(ctxOverride),
  } as unknown as RequestContextService;

  return { service: new PropertiesService(repo, audit, requestContext), repo, audit };
}

describe('PropertiesService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('list()', () => {
    it('calls findAll with org_id, userId, and role from context', async () => {
      const { service, repo } = makeService();
      await service.list();
      expect(repo.findAll).toHaveBeenCalledWith('org-1', 'user-1', 'owner');
    });
  });

  describe('getById()', () => {
    it('returns the property when access is granted', async () => {
      const { service } = makeService();
      await expect(service.getById('prop-1')).resolves.toEqual(fakeProperty);
    });

    it('throws ForbiddenException when the user does not have access', async () => {
      const { service } = makeService({ hasAccess: vi.fn().mockResolvedValue(false) });
      await expect(service.getById('prop-1')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('create()', () => {
    it('injects org_id from context and logs audit', async () => {
      const { service, repo, audit } = makeService();
      await service.create({ name: 'New Apts', address: '1 Main St', city: 'Boston', state: 'MA', postalCode: '02101', country: 'US', timezone: 'America/New_York' });
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1' }));
      expect(audit.log).toHaveBeenCalledWith('property_created', 'property', 'prop-1');
    });
  });

  describe('update()', () => {
    it('allows owner to update without access check', async () => {
      const { service, repo } = makeService({}, makeCtx('owner'));
      await service.update('prop-1', { name: 'Updated' });
      expect(repo.update).toHaveBeenCalledWith('prop-1', { name: 'Updated' });
    });

    it('allows staff assigned to the property to update', async () => {
      const { service, repo } = makeService(
        { hasAccess: vi.fn().mockResolvedValue(true) },
        makeCtx('staff'),
      );
      await service.update('prop-1', { name: 'Updated' });
      expect(repo.update).toHaveBeenCalled();
    });

    it('throws ForbiddenException for staff without property access', async () => {
      const { service } = makeService(
        { hasAccess: vi.fn().mockResolvedValue(false) },
        makeCtx('staff'),
      );
      await expect(service.update('prop-1', { name: 'x' })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('archive()', () => {
    it('allows owner to archive', async () => {
      const { service, repo } = makeService({}, makeCtx('owner'));
      await service.archive('prop-1');
      expect(repo.archive).toHaveBeenCalledWith('prop-1');
    });

    it('throws ForbiddenException for non-owners', async () => {
      const { service } = makeService({}, makeCtx('admin'));
      await expect(service.archive('prop-1')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('createUnit()', () => {
    it('creates unit and increments count when owner has access', async () => {
      const { service, repo } = makeService();
      await service.createUnit('prop-1', { unitNumber: '101', beds: 2, baths: 1 });
      expect(repo.createUnit).toHaveBeenCalled();
      expect(repo.incrementUnitCount).toHaveBeenCalledWith('prop-1', 1);
    });

    it('throws ForbiddenException for unassigned staff', async () => {
      const { service } = makeService(
        { hasAccess: vi.fn().mockResolvedValue(false) },
        makeCtx('staff'),
      );
      await expect(service.createUnit('prop-1', { unitNumber: '101', beds: 2, baths: 1 })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('bulkImportUnits()', () => {
    it('throws BadRequestException when CSV cannot be parsed', async () => {
      mockParse.mockImplementation(() => { throw new Error('invalid csv'); });
      const { service } = makeService();
      await expect(service.bulkImportUnits('prop-1', Buffer.from('bad'))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws PayloadTooLargeException when CSV exceeds 5000 rows', async () => {
      mockParse.mockReturnValue(Array.from({ length: 5001 }, (_, i) => ({
        unit_number: String(i),
        beds: '1',
        baths: '1',
      })));
      const { service } = makeService();
      await expect(service.bulkImportUnits('prop-1', Buffer.from(''))).rejects.toThrow(
        PayloadTooLargeException,
      );
    });

    it('imports valid rows and skips invalid rows, returning counts', async () => {
      mockParse.mockReturnValue([
        { unit_number: '101', beds: '2', baths: '1.0' },
        { unit_number: '', beds: 'bad', baths: 'x' }, // invalid
      ]);
      const { service, repo } = makeService();
      const result = await service.bulkImportUnits('prop-1', Buffer.from(''));
      expect(result.imported).toBe(2); // bulkCreateUnits mock returns 2
      expect(result.errors).toHaveLength(1);
      expect(repo.bulkCreateUnits).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ unitNumber: '101', organizationId: 'org-1' })]),
      );
    });

    it('does not call incrementUnitCount when no valid rows are imported', async () => {
      mockParse.mockReturnValue([{ unit_number: '', beds: 'x', baths: 'y' }]);
      const { service, repo } = makeService({ bulkCreateUnits: vi.fn().mockResolvedValue(0) });
      await service.bulkImportUnits('prop-1', Buffer.from(''));
      expect(repo.incrementUnitCount).not.toHaveBeenCalled();
    });
  });
});
