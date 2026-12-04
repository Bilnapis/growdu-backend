import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource, type EntityManager } from 'typeorm';
import { ClassSessionsService } from './class-sessions.service.js';
import { ClassSessionEntity } from './entities/class-session.entity.js';
import { ClassSessionStudentEntity } from './entities/class-session-student.entity.js';
import { TutorEntity } from '../tutors/entities/tutor.entity.js';
import { UserRole } from '../users/entities/user.entity.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';

describe('session notes and attendance', () => {
  const user: AuthenticatedUser = {
    id: 'user',
    sessionId: 'login-session',
    tenantId: 'tenant',
    email: 'tutor@example.com',
    role: UserRole.Tutor,
  };
  const input = {
    version: 1,
    topic: 'Aljabar',
    tutorNote: '  Latihan persamaan  ',
  };

  async function setup(
    overrides: Partial<ClassSessionEntity> = {},
    assigned = true,
  ) {
    const session = Object.assign(new ClassSessionEntity(), {
      id: 'session',
      tenantId: 'tenant',
      tutorId: 'tutor',
      version: 1,
      topic: null,
      tutorNote: null,
      status: 'scheduled',
      lockedAt: null,
      completedAt: null,
      completedBy: null,
      startTime: '10:00:00',
      endTime: '11:00:00',
      roomId: null,
      ...overrides,
    });
    const roster = [
      Object.assign(new ClassSessionStudentEntity(), {
        sessionId: session.id,
        studentId: 'student',
        status: null,
        note: null,
      }),
    ];
    const manager = {
      findOne: vi.fn().mockResolvedValue({ id: 'tenant' }),
      findOneBy: vi
        .fn()
        .mockImplementation((entity: unknown, where: { tenantId: string }) => {
          if (entity === ClassSessionEntity)
            return Promise.resolve(
              where.tenantId === session.tenantId ? session : null,
            );
          if (entity === TutorEntity)
            return Promise.resolve(assigned ? { id: 'tutor' } : null);
          return Promise.resolve(null);
        }),
      find: vi.fn().mockResolvedValue(roster),
      findBy: vi.fn().mockResolvedValue(roster),
      save: vi.fn().mockResolvedValue(undefined),
      query: vi.fn().mockResolvedValue(undefined),
    };
    const transaction = vi.fn((run: (m: EntityManager) => Promise<void>) =>
      run(manager as unknown as EntityManager),
    );
    const module = await Test.createTestingModule({
      providers: [
        ClassSessionsService,
        { provide: DataSource, useValue: { manager, transaction } },
      ],
    }).compile();
    return {
      service: module.get(ClassSessionsService),
      session,
      manager,
      roster,
      transaction,
    };
  }

  it.each(['scheduled', 'completed'] as const)(
    'saves notes without changing %s status or attendance',
    async (status) => {
      const { service, manager, session } = await setup({ status });
      const result = await service.saveNotes(user, session.id, input);
      expect(result).toMatchObject({
        topic: 'Aljabar',
        tutorNote: 'Latihan persamaan',
        version: 2,
        status,
        completedAt: null,
        completedBy: null,
      });
      expect(manager.save).toHaveBeenCalledExactlyOnceWith(session);
      expect(manager.findOneBy).toHaveBeenCalledWith(TutorEntity, {
        id: 'tutor',
        tenantId: 'tenant',
        userId: 'user',
      });
      const audit = manager.query.mock.calls[0]?.[1];
      expect(audit).toEqual(
        expect.arrayContaining(['session', 'user', 'notes']),
      );
    },
  );

  it('clears an empty tutor note', async () => {
    const { service, session } = await setup({ tutorNote: 'Lama' });
    expect(
      await service.saveNotes(user, session.id, { ...input, tutorNote: ' ' }),
    ).toMatchObject({ tutorNote: null });
  });

  it.each([
    { version: 2 },
    { lockedAt: new Date('2026-12-04T00:00:00Z') },
    { status: 'cancelled' as const },
  ])(
    'rejects stale, locked or cancelled sessions before writing: %j',
    async (overrides) => {
      const { service, manager, session } = await setup(overrides);
      await expect(
        service.saveNotes(user, session.id, input),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalled();
    },
  );

  it('rejects an unassigned tutor', async () => {
    const { service, manager, session } = await setup({}, false);
    await expect(
      service.saveNotes(user, session.id, input),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rejects sessions from another tenant', async () => {
    const { service, manager, session } = await setup({
      tenantId: 'other-tenant',
    });
    await expect(
      service.saveNotes(user, session.id, input),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(manager.save).not.toHaveBeenCalled();
  });

  const attendance = {
    version: 1,
    attendance: [
      {
        studentId: 'student',
        status: 'present' as const,
        note: '  Hadir tepat waktu  ',
      },
    ],
  };

  it.each([UserRole.Owner, UserRole.Operator])(
    'allows %s to save attendance with empty session notes',
    async (role) => {
      const { service, session, roster } = await setup();
      const result = await service.saveAttendance(
        { ...user, role },
        session.id,
        attendance,
      );
      expect(result).toMatchObject({
        topic: null,
        tutorNote: null,
        status: 'completed',
        version: 2,
        completedBy: user.id,
      });
      expect(result.completedAt).toBeInstanceOf(Date);
      expect(roster[0]).toMatchObject({
        status: 'present',
        note: 'Hadir tepat waktu',
      });
    },
  );

  it('preserves existing topic, tutor notes and completion metadata', async () => {
    const completedAt = new Date('2026-12-01T10:00:00Z');
    const { service, session } = await setup({
      topic: 'Aljabar',
      tutorNote: 'Catatan lama',
      status: 'completed',
      completedAt,
      completedBy: 'original-user',
    });
    expect(
      await service.saveAttendance(
        { ...user, role: UserRole.Operator },
        session.id,
        attendance,
      ),
    ).toMatchObject({
      topic: 'Aljabar',
      tutorNote: 'Catatan lama',
      completedAt,
      completedBy: 'original-user',
    });
  });

  it.each([UserRole.Tutor, UserRole.Parent])(
    'denies %s attendance-only writes before opening a transaction',
    async (role) => {
      const { service, manager, transaction } = await setup();
      await expect(
        service.saveAttendance({ ...user, role }, 'session', attendance),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(transaction).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    { version: 2 },
    { lockedAt: new Date('2026-12-04T00:00:00Z') },
    { status: 'cancelled' as const },
  ])(
    'rejects stale, locked or cancelled attendance updates: %j',
    async (overrides) => {
      const { service, manager } = await setup(overrides);
      await expect(
        service.saveAttendance(
          { ...user, role: UserRole.Operator },
          'session',
          attendance,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalled();
    },
  );

  it.each([
    { records: [] },
    { records: [{ studentId: 'other-student', status: 'present' as const }] },
    {
      records: [
        { studentId: 'student', status: 'present' as const },
        { studentId: 'student', status: 'present' as const },
      ],
    },
  ])(
    'rejects incomplete, unexpected or duplicate attendance before writing',
    async ({ records }) => {
      const { service, manager } = await setup();
      await expect(
        service.saveAttendance({ ...user, role: UserRole.Owner }, 'session', {
          version: 1,
          attendance: records,
        }),
      ).rejects.toThrow('Presensi harus memuat seluruh siswa');
      expect(manager.save).not.toHaveBeenCalled();
    },
  );

  it('rejects attendance writes across tenants', async () => {
    const { service, manager } = await setup({ tenantId: 'other-tenant' });
    await expect(
      service.saveAttendance(
        { ...user, role: UserRole.Owner },
        'session',
        attendance,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('keeps the existing tutor record flow saving both attendance and notes', async () => {
    const { service } = await setup();
    expect(
      await service.record(user, 'session', { ...attendance, ...input }),
    ).toMatchObject({
      topic: 'Aljabar',
      tutorNote: 'Latihan persamaan',
      status: 'completed',
    });
  });
});
