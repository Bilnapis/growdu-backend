import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { UserRole } from '../users/entities/user.entity.js';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import { ParentAccessService } from './parent-access.service.js';

describe('ParentAccessService', () => {
  const user: AuthenticatedUser = {
    id: 'parent-user',
    tenantId: 'tenant',
    sessionId: 'session',
    role: UserRole.Parent,
    email: 'parent@example.com',
  };
  const child = {
    id: 'own-child',
    tenantId: 'tenant',
    status: EntityStatus.Inactive,
  };
  async function fixture() {
    const manager = {
      findOneBy: vi.fn().mockResolvedValue({ id: 'parent' }),
      find: vi
        .fn()
        .mockResolvedValue([
          { student: child },
          { student: { id: 'foreign-child', tenantId: 'another-tenant' } },
        ]),
    };
    const module = await Test.createTestingModule({
      providers: [
        ParentAccessService,
        { provide: DataSource, useValue: { manager } },
      ],
    }).compile();
    return { module, service: module.get(ParentAccessService), manager };
  }
  it('includes linked inactive children and excludes children belonging to another tenant', async () => {
    const f = await fixture();
    try {
      expect(await f.service.studentIds(user)).toEqual(['own-child']);
      expect(
        (await f.service.requireStudent(user, 'own-child')).student,
      ).toEqual(child);
    } finally {
      await f.module.close();
    }
  });
  it('returns not found for an unrelated child or filter', async () => {
    const f = await fixture();
    try {
      await expect(
        f.service.requireStudent(user, 'unrelated'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        f.service.studentIds(user, 'foreign-child'),
      ).rejects.toBeInstanceOf(NotFoundException);
    } finally {
      await f.module.close();
    }
  });
  it('rejects a missing or inactive parent profile before exposing children', async () => {
    const f = await fixture();
    f.manager.findOneBy.mockResolvedValue(null);
    try {
      await expect(f.service.studentIds(user)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    } finally {
      await f.module.close();
    }
  });
});
