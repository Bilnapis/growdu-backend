import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from './../src/app.module.js';
import { configureApplication } from './../src/app.setup.js';
import { AuthSessionEntity } from './../src/auth/entities/auth-session.entity.js';
import { StudyGroupConfigurationEntity } from '../src/class-sessions/entities/study-group-configuration.entity.js';
import { EntityStatus } from './../src/common/enums/entity-status.enum.js';
import { OperatorEntity } from './../src/operators/entities/operator.entity.js';
import { OperatorMenu } from './../src/operators/menu-permissions.js';
import { OwnerEntity } from './../src/owners/entities/owner.entity.js';
import { PasswordHashService } from './../src/common/security/password-hash.service.js';
import { ParentEntity } from './../src/parents/entities/parent.entity.js';
import { createParentImportTemplate } from '../src/parents/parent-import-workbook.js';
import { PlatformAdminEntity } from './../src/platform-admin/entities/platform-admin.entity.js';
import {
  ParentRelationship,
  StudentParentEntity,
} from './../src/students/entities/student-parent.entity.js';
import {
  StudentEntity,
  StudentGender,
} from './../src/students/entities/student.entity.js';
import { createStudentImportTemplate } from './../src/students/student-import-workbook.js';
import { StudyGroupScheduleEntity } from '../src/study-groups/entities/study-group-schedule.entity.js';
import { StudyGroupEntity } from '../src/study-groups/entities/study-group.entity.js';
import { TenantEntity } from './../src/tenants/entities/tenant.entity.js';
import { TutorEntity } from './../src/tutors/entities/tutor.entity.js';
import { UserEntity, UserRole } from './../src/users/entities/user.entity.js';

interface LoginResult {
  accessToken: string;
  cookie: string;
  role: UserRole;
}

interface SeedIds {
  tenantId: string;
  otherTenantId: string;
  tutorId: string;
  parentId: string;
  studentId: string;
  otherTenantStudentId: string;
  secondaryParentId: string;
}

const password = 'StrongPassword!123';
const changedPassword = 'abc12';
const adminRootPath = process.env.ADMIN_ROOT_PATH ?? '/backend-admin';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let ids: SeedIds;
  const sessions = new Map<UserRole, LoginResult>();

  function cookieFrom(headers: Record<string, unknown>): string {
    const value = headers['set-cookie'];
    if (!Array.isArray(value) || typeof value[0] !== 'string') {
      throw new Error('Expected a refresh cookie');
    }
    return value[0].split(';')[0];
  }

  async function login(email: string, loginPassword = password) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: loginPassword });
    return {
      response,
      cookie:
        response.status === 200 ? cookieFrom(response.headers) : undefined,
    };
  }

  beforeAll(async () => {
    app = await NestFactory.create<INestApplication<App>>(AppModule, {
      logger: false,
    });
    configureApplication(app);
    await app.listen(0, '127.0.0.1');

    dataSource = app.get(DataSource);
    const passwordHashService = app.get(PasswordHashService);
    const passwordHash = await passwordHashService.hash(password);

    ids = await dataSource.transaction(async (manager) => {
      const ownerUser = await manager.save(
        manager.create(UserEntity, {
          tenantId: null,
          email: 'owner@example.com',
          passwordHash,
          role: UserRole.Owner,
          status: EntityStatus.Active,
          lastLoginAt: null,
        }),
      );
      const owner = await manager.save(
        manager.create(OwnerEntity, {
          userId: ownerUser.id,
          name: 'Owner E2E',
          phoneNumber: '081200000000',
          status: EntityStatus.Active,
        }),
      );
      const tenant = await manager.save(
        manager.create(TenantEntity, {
          ownerId: owner.id,
          name: 'GrowDu E2E',
          address: null,
          whatsappNumber: null,
          email: null,
          logoUrl: null,
          status: EntityStatus.Active,
        }),
      );
      const otherTenant = await manager.save(
        manager.create(TenantEntity, {
          ownerId: owner.id,
          name: 'Other Tenant',
          address: null,
          whatsappNumber: null,
          email: null,
          logoUrl: null,
          status: EntityStatus.Active,
        }),
      );

      const createUser = (email: string, role: UserRole) =>
        manager.create(UserEntity, {
          tenantId: tenant.id,
          email,
          passwordHash,
          role,
          status: EntityStatus.Active,
          lastLoginAt: null,
        });
      const operatorUser = await manager.save(
        createUser('admin@example.com', UserRole.Operator),
      );
      const passwordOperatorUser = await manager.save(
        createUser('password-admin@example.com', UserRole.Operator),
      );
      await manager.save([
        manager.create(OperatorEntity, {
          tenantId: tenant.id,
          userId: operatorUser.id,
          name: 'Operator E2E',
          phoneNumber: '081200000004',
          address: null,
          status: EntityStatus.Active,
        }),
        manager.create(OperatorEntity, {
          tenantId: tenant.id,
          userId: passwordOperatorUser.id,
          name: 'Password Operator E2E',
          phoneNumber: '081200000005',
          address: null,
          status: EntityStatus.Active,
        }),
      ]);
      const tutorUser = await manager.save(
        createUser('tutor@example.com', UserRole.Tutor),
      );
      const parentUser = await manager.save(
        createUser('parent@example.com', UserRole.Parent),
      );

      const tutor = await manager.save(
        manager.create(TutorEntity, {
          tenantId: tenant.id,
          userId: tutorUser.id,
          name: 'Tutor E2E',
          phoneNumber: '081200000001',
          sessionRate: '150000.00',
          status: EntityStatus.Active,
        }),
      );
      const parent = await manager.save(
        manager.create(ParentEntity, {
          tenantId: tenant.id,
          userId: parentUser.id,
          name: 'Parent E2E',
          phoneNumber: '081200000002',
          contactEmail: 'parent-contact@example.com',
          status: EntityStatus.Active,
        }),
      );
      const secondaryParent = await manager.save(
        manager.create(ParentEntity, {
          tenantId: tenant.id,
          userId: null,
          name: 'Secondary Parent',
          phoneNumber: '081200000003',
          contactEmail: 'secondary-parent@example.com',
          status: EntityStatus.Active,
        }),
      );
      const student = await manager.save(
        manager.create(StudentEntity, {
          tenantId: tenant.id,
          studentCode: 'STUD-001',
          name: 'Student E2E',
          gender: StudentGender.Female,
          educationLevel: 'SMP',
          school: 'SMP GrowDu',
          phoneNumber: null,
          address: 'Jakarta',
          status: EntityStatus.Active,
        }),
      );
      const inactiveStudent = await manager.save(
        manager.create(StudentEntity, {
          tenantId: tenant.id,
          studentCode: 'STUD-002',
          name: 'Inactive Student',
          gender: StudentGender.Male,
          educationLevel: 'SMA',
          school: 'SMA GrowDu',
          phoneNumber: null,
          address: 'Jakarta',
          status: EntityStatus.Inactive,
        }),
      );
      const otherTenantStudent = await manager.save(
        manager.create(StudentEntity, {
          tenantId: otherTenant.id,
          studentCode: 'STUD-001',
          name: 'Other Tenant Student',
          gender: StudentGender.Male,
          educationLevel: 'SD',
          school: 'Other School',
          phoneNumber: null,
          address: 'Bandung',
          status: EntityStatus.Active,
        }),
      );

      await manager.save(
        manager.create(StudentParentEntity, {
          tenantId: tenant.id,
          studentId: student.id,
          parentId: parent.id,
          relationship: ParentRelationship.Mother,
          isPrimary: true,
          accessStatus: EntityStatus.Active,
        }),
      );
      await manager.save(
        manager.create(StudentParentEntity, {
          tenantId: tenant.id,
          studentId: inactiveStudent.id,
          parentId: parent.id,
          relationship: ParentRelationship.Mother,
          isPrimary: false,
          accessStatus: EntityStatus.Active,
        }),
      );

      return {
        tenantId: tenant.id,
        otherTenantId: otherTenant.id,
        ownerId: ownerUser.id,
        tutorId: tutor.id,
        parentId: parent.id,
        studentId: student.id,
        otherTenantStudentId: otherTenantStudent.id,
        secondaryParentId: secondaryParent.id,
      };
    });

    const accounts: Array<[UserRole, string]> = [
      [UserRole.Owner, 'owner@example.com'],
      [UserRole.Operator, 'admin@example.com'],
      [UserRole.Tutor, 'tutor@example.com'],
      [UserRole.Parent, 'parent@example.com'],
    ];
    for (const [role, email] of accounts) {
      const result = await login(email);
      if (result.response.status !== 200 || !result.cookie) {
        throw new Error(`Could not log in seeded ${role}`);
      }
      sessions.set(role, {
        accessToken: result.response.body.accessToken as string,
        cookie: result.cookie,
        role: result.response.body.user.role as UserRole,
      });
    }
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/v1')
      .expect(200)
      .expect({ service: 'growdu-backend', status: 'ok' });
  });

  it('redirects the AdminJS root to its login page', () => {
    return request(app.getHttpServer())
      .get(adminRootPath)
      .expect(302)
      .expect('Location', `${adminRootPath}/login`);
  });

  it('serves the AdminJS login page', () => {
    return request(app.getHttpServer())
      .get(`${adminRootPath}/login`)
      .expect(200)
      .expect(/Growdu Admin/);
  });

  it('/docs (GET)', () => {
    return request(app.getHttpServer())
      .get('/docs')
      .expect(200)
      .expect(/Growdu Backend Admin/);
  });

  it('protects domain routes with bearer authentication', () => {
    return request(app.getHttpServer()).get('/api/v1/tenants/me').expect(401);
  });

  it('authorizes student workbook import for owners and operators with menu access', async () => {
    const path = '/api/v1/students/import';
    const server = request(app.getHttpServer());
    const owner = sessions.get(UserRole.Owner)!;
    const operator = sessions.get(UserRole.Operator)!;
    const profile = await dataSource
      .getRepository(OperatorEntity)
      .findOneByOrFail({
        tenantId: ids.tenantId,
        name: 'Operator E2E',
      });
    const ownerToken = `Bearer ${owner.accessToken}`;
    const operatorToken = `Bearer ${operator.accessToken}`;
    const operatorRepository = dataSource.getRepository(OperatorEntity);
    await server
      .get(`${path}/template`)
      .set('Authorization', ownerToken)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(
        'Content-Disposition',
        'attachment; filename="template-siswa.xlsx"',
      )
      .expect(200);
    await server
      .get(`${path}/template`)
      .set('Authorization', operatorToken)
      .expect(200);
    await server
      .get(`${path}/template`)
      .set('Authorization', operatorToken)
      .set('X-Tenant-Id', ids.otherTenantId)
      .expect(403);

    try {
      await operatorRepository.update(profile.id, {
        menuPermissions: [OperatorMenu.Dashboard],
      });
      for (const token of [
        operatorToken,
        ...[UserRole.Tutor, UserRole.Parent].map(
          (role) => `Bearer ${sessions.get(role)!.accessToken}`,
        ),
      ]) {
        await server
          .get(`${path}/template`)
          .set('Authorization', token)
          .expect(403);
        await server
          .post(`${path}/preview`)
          .set('Authorization', token)
          .expect(403);
        await server.post(path).set('Authorization', token).expect(403);
      }
    } finally {
      await operatorRepository.update(profile.id, {
        menuPermissions: profile.menuPermissions,
      });
    }

    const admins = dataSource.getRepository(PlatformAdminEntity);
    const admin = await admins.save({
      email: 'student-import-platform@example.com',
      passwordHash: await app.get(PasswordHashService).hash(password),
      status: EntityStatus.Active,
    });
    try {
      const { body } = await server
        .post('/api/v1/platform-admin/auth/login')
        .send({ email: admin.email, password })
        .expect(200);
      const platformToken = `Bearer ${body.accessToken}`;
      await server
        .get(`${path}/template`)
        .set('Authorization', platformToken)
        .expect(401);
      await server
        .post(`${path}/preview`)
        .set('Authorization', platformToken)
        .expect(401);
      await server.post(path).set('Authorization', platformToken).expect(401);
    } finally {
      await admins.delete(admin.id);
    }
  });

  it('previews without saving and imports student profiles atomically in the selected tenant', async () => {
    const path = '/api/v1/students/import';
    const server = request(app.getHttpServer());
    const ownerToken = `Bearer ${sessions.get(UserRole.Owner)!.accessToken}`;
    const operatorToken = `Bearer ${sessions.get(UserRole.Operator)!.accessToken}`;
    const students = dataSource.getRepository(StudentEntity);
    const name = `Siswa Impor ${randomUUID()}`;
    const address = 'Jalan Melati 8';
    const phone = '081234567890';
    const profile = [
      name,
      'Perempuan',
      'SMP Merdeka',
      'SMP Kelas 8',
      address,
      phone,
      'Nonaktif',
    ];
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      Uint8Array.from(await createStudentImportTemplate()).buffer,
    );
    const sheet = workbook.getWorksheet('Data Siswa')!;
    const upload = async () => Buffer.from(await workbook.xlsx.writeBuffer());
    sheet.getRow(3).values = profile;
    try {
      await server
        .post(`${path}/preview`)
        .set('Authorization', operatorToken)
        .attach('file', await upload(), 'siswa.xlsx')
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            totalCount: 1,
            validCount: 1,
            invalidCount: 0,
            issues: [],
            sample: [{ row: 3, name }],
          });
          expect(body.sample[0]).not.toHaveProperty('studentCode');
        });
      expect(await students.countBy({ name })).toBe(0);

      for (let row = 4; row <= 13; row++) {
        sheet.getRow(row).values = [`${name} ${row}`, ...profile.slice(1)];
      }
      sheet.getCell('F13').value = null;
      await server
        .post(`${path}/preview`)
        .set('Authorization', operatorToken)
        .attach('file', await upload(), 'siswa.xlsx')
        .expect(200)
        .expect(({ body }) => {
          expect(body.validCount).toBe(11);
          expect(body.sample).toHaveLength(10);
          expect(body.rows).toHaveLength(11);
          expect(body.rows[0]).toMatchObject({ row: 3, address, phoneNumber: phone });
          expect(body.rows[10]).toMatchObject({
            row: 13,
            name: `${name} 13`,
            address,
            phoneNumber: null,
          });
          expect(body.rows[10]).not.toHaveProperty('studentCode');
        });
      for (let row = 4; row <= 13; row++) sheet.getRow(row).values = [];

      sheet.getRow(4).values = [name, 'Perempuan'];
      await server
        .post(path)
        .set('Authorization', ownerToken)
        .set('X-Tenant-Id', ids.tenantId)
        .attach('file', await upload(), 'siswa.xlsx')
        .expect(422)
        .expect(({ body }) =>
          expect(body.details.issues).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ row: 4, column: 'Sekolah' }),
            ]),
          ),
        );
      expect(await students.countBy({ name })).toBe(0);

      sheet.getRow(4).values = [
        ` ${name.toUpperCase()} `,
        ...profile.slice(1, 6),
        'Aktif',
      ];
      await server
        .post(`${path}/preview`)
        .set('Authorization', operatorToken)
        .attach('file', await upload(), 'siswa.xlsx')
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            validCount: 0,
            invalidCount: 2,
            issues: [{ row: 3 }, { row: 4 }],
          }),
        );
      sheet.getRow(4).values = [];

      const file = await upload();
      const outcomes = await Promise.all(
        [ownerToken, operatorToken].map((token) =>
          server
            .post(path)
            .set('Authorization', token)
            .set('X-Tenant-Id', ids.tenantId)
            .attach('file', file, 'siswa.xlsx'),
        ),
      );
      expect(outcomes.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(outcomes.find(({ status }) => status === 409)?.body).toMatchObject(
        { details: { issues: [{ row: 3 }] } },
      );
      expect(outcomes.find(({ status }) => status === 201)?.body).toEqual({
        importedCount: 1,
      });
      const student = await students.findOneByOrFail({
        name,
        tenantId: ids.tenantId,
      });
      expect(student).toMatchObject({
        phoneNumber: phone,
        status: EntityStatus.Inactive,
        administrativeStatus: EntityStatus.Inactive,
      });
      expect(student.studentCode).toMatch(/^STD-[A-F0-9]{24}$/);
      expect(await students.countBy({ name, tenantId: ids.tenantId })).toBe(1);

      sheet.getCell('E3').value = `${address} B`;
      await server
        .post(path)
        .set('Authorization', operatorToken)
        .attach('file', await upload(), 'siswa.xlsx')
        .expect(201);
      expect(await students.countBy({ name, tenantId: ids.tenantId })).toBe(2);
      await server
        .post(path)
        .set('Authorization', ownerToken)
        .set('X-Tenant-Id', ids.otherTenantId)
        .attach('file', file, 'siswa.xlsx')
        .expect(201);
      expect(
        await students.countBy({ name, tenantId: ids.otherTenantId }),
      ).toBe(1);
    } finally {
      await students.delete({ name });
    }
  });

  it('authorizes parent workbook endpoints with Siswa menu access and tenant scope', async () => {
    const server = request(app.getHttpServer());
    const path = '/api/v1/parents/import';
    const owner = `Bearer ${sessions.get(UserRole.Owner)!.accessToken}`;
    const operator = `Bearer ${sessions.get(UserRole.Operator)!.accessToken}`;
    const operators = dataSource.getRepository(OperatorEntity);
    const profile = await operators.findOneByOrFail({
      tenantId: ids.tenantId,
      name: 'Operator E2E',
    });

    await server.get(`${path}/template`).expect(401);
    await server
      .get(`${path}/template`)
      .set('Authorization', owner)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(
        'Content-Disposition',
        'attachment; filename="template-orang-tua.xlsx"',
      )
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    await server
      .get(`${path}/template`)
      .set('Authorization', operator)
      .expect(200);
    await server
      .post(path)
      .set('Authorization', operator)
      .set('X-Tenant-Id', ids.otherTenantId)
      .expect(403);

    try {
      await operators.update(profile.id, {
        menuPermissions: [OperatorMenu.Dashboard],
      });
      for (const token of [
        operator,
        ...[UserRole.Tutor, UserRole.Parent].map(
          (role) => `Bearer ${sessions.get(role)!.accessToken}`,
        ),
      ]) {
        await server
          .get(`${path}/template`)
          .set('Authorization', token)
          .expect(403);
        await server
          .post(`${path}/preview`)
          .set('Authorization', token)
          .expect(403);
        await server.post(path).set('Authorization', token).expect(403);
      }
    } finally {
      await operators.update(profile.id, {
        menuPermissions: profile.menuPermissions,
      });
    }
  });

  it('previews and imports only new parent profiles atomically in the selected tenant', async () => {
    const server = request(app.getHttpServer());
    const path = '/api/v1/parents/import';
    const owner = `Bearer ${sessions.get(UserRole.Owner)!.accessToken}`;
    const operator = `Bearer ${sessions.get(UserRole.Operator)!.accessToken}`;
    const parents = dataSource.getRepository(ParentEntity);
    const studentParents = dataSource.getRepository(StudentParentEntity);
    const suffix = randomUUID();
    const name = `Rina Impor ${suffix}`;
    const email = `rina-${suffix}@example.com`;
    const phone = '081234567890';
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      Uint8Array.from(await createParentImportTemplate()).buffer,
    );
    const sheet = workbook.getWorksheet('Data Orang Tua')!;
    const encode = async () => Buffer.from(await workbook.xlsx.writeBuffer());
    sheet.getRow(3).values = [name, phone, email];

    try {
      await server
        .post(`${path}/preview`)
        .set('Authorization', operator)
        .attach('file', await encode(), 'orang-tua.xlsx')
        .expect(200)
        .expect(({ body }) => {
          const row = {
            row: 3,
            name,
            contactEmail: email,
            phoneNumber: phone,
            status: EntityStatus.Active,
          };
          expect(body).toEqual({
            totalCount: 1,
            validCount: 1,
            invalidCount: 0,
            rows: [row],
            sample: [row],
            issues: [],
          });
        });
      expect(await parents.countBy({ contactEmail: email })).toBe(0);

      sheet.getRow(5).values = [
        ` ${name.toUpperCase()} `,
        phone,
        email.toUpperCase(),
        'Nonaktif',
      ];
      sheet.getRow(7).values = ['Profil belum lengkap', phone];
      await server
        .post(path)
        .set('Authorization', operator)
        .attach('file', await encode(), 'orang-tua.xlsx')
        .expect(422)
        .expect(({ body }) => {
          expect(body.details).toMatchObject({
            validCount: 0,
            invalidCount: 3,
          });
          expect(body.details.issues).toMatchObject([
            { row: 3, column: null },
            { row: 5, column: null },
            { row: 7, column: 'Email Kontak' },
          ]);
        });
      expect(await parents.countBy({ contactEmail: email })).toBe(0);

      sheet.getRow(5).values = [`${name} Kedua`, phone, email, 'Nonaktif'];
      sheet.getRow(7).values = [];
      const file = await encode();
      const outcomes = await Promise.all(
        [owner, operator].map((token) =>
          server
            .post(path)
            .set('Authorization', token)
            .set('X-Tenant-Id', ids.tenantId)
            .attach('file', file, 'orang-tua.xlsx'),
        ),
      );
      expect(outcomes.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(outcomes.find(({ status }) => status === 201)?.body).toEqual({
        importedCount: 2,
      });
      expect(outcomes.find(({ status }) => status === 409)?.body).toMatchObject(
        {
          details: { invalidCount: 2, issues: [{ row: 3 }, { row: 5 }] },
        },
      );

      const imported = await parents.findBy({
        contactEmail: email,
        tenantId: ids.tenantId,
      });
      expect(imported).toHaveLength(2);
      expect(imported).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name,
            phoneNumber: phone,
            status: EntityStatus.Active,
            userId: null,
          }),
          expect.objectContaining({
            name: `${name} Kedua`,
            status: EntityStatus.Inactive,
            userId: null,
          }),
        ]),
      );
      expect(
        await studentParents.countBy(
          imported.map(({ id }) => ({ parentId: id })),
        ),
      ).toBe(0);

      await server
        .post(path)
        .set('Authorization', owner)
        .set('X-Tenant-Id', ids.otherTenantId)
        .attach('file', file, 'orang-tua.xlsx')
        .expect(201);
      expect(
        await parents.countBy({
          contactEmail: email,
          tenantId: ids.otherTenantId,
        }),
      ).toBe(2);

      sheet.getRow(5).values = [`${name} Ketiga`, phone, email];
      await server
        .post(path)
        .set('Authorization', operator)
        .attach('file', await encode(), 'orang-tua.xlsx')
        .expect(409);
      expect(
        await parents.countBy({ contactEmail: email, tenantId: ids.tenantId }),
      ).toBe(2);
    } finally {
      await parents.delete({ contactEmail: email });
    }
  });

  it('rejects non-whitelisted request properties', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: 'owner@example.com',
        password: 'a-valid-password',
        tenantId: 'must-not-be-accepted',
      })
      .expect(400);
  });

  it('requires a refresh cookie', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .expect(401);
  });

  it('rejects refresh requests from an origin outside the allowlist', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://malicious.example')
      .expect(403);
  });

  it('logs in owner, operator, tutor, and parent accounts', () => {
    expect([...sessions.values()].map((session) => session.role)).toEqual([
      UserRole.Owner,
      UserRole.Operator,
      UserRole.Tutor,
      UserRole.Parent,
    ]);
    for (const session of sessions.values()) {
      expect(session.accessToken).toEqual(expect.any(String));
      expect(session.cookie).toContain('growdu_refresh_token=');
    }
  });

  it('rotates refresh tokens and revokes a session when an old token is reused', async () => {
    const loginResult = await login('owner@example.com');
    expect(loginResult.response.status).toBe(200);
    expect(loginResult.cookie).toBeDefined();

    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', loginResult.cookie ?? '')
      .expect(200);
    const rotatedCookie = cookieFrom(refreshed.headers);
    expect(rotatedCookie).not.toBe(loginResult.cookie);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', loginResult.cookie ?? '')
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', rotatedCookie)
      .expect(401);
  });

  it('logs out and revokes the cookie-backed session', async () => {
    const loginResult = await login('owner@example.com');
    expect(loginResult.cookie).toBeDefined();

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', loginResult.cookie ?? '')
      .expect(204);
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', loginResult.cookie ?? '')
      .expect(401);
  });

  it('rejects an expired session even when the JWT itself is valid', async () => {
    const loginResult = await login('owner@example.com');
    const accessToken = loginResult.response.body.accessToken as string;
    const payload = app.get(JwtService).decode<{ sid: string }>(accessToken);
    await dataSource.getRepository(AuthSessionEntity).update(payload.sid, {
      expiresAt: new Date(Date.now() - 1_000),
    });

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
  });

  it('enforces the owner/operator/tutor/parent access matrix', async () => {
    const owner = sessions.get(UserRole.Owner);
    const operator = sessions.get(UserRole.Operator);
    const tutor = sessions.get(UserRole.Tutor);
    const parent = sessions.get(UserRole.Parent);
    if (!owner || !operator || !tutor || !parent)
      throw new Error('Missing session');

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${operator.accessToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/tutors')
      .set('Authorization', `Bearer ${operator.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/tutors/me')
      .set('Authorization', `Bearer ${tutor.accessToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.id).toBe(ids.tutorId));
    await request(app.getHttpServer())
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${tutor.accessToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/parents/me/students')
      .set('Authorization', `Bearer ${parent.accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(1);
        expect(body[0].student.id).toBe(ids.studentId);
      });
  });

  it('allows tutors to update only their own personal fields and synchronizes login email atomically', async () => {
    const tutor = sessions.get(UserRole.Tutor);
    const parent = sessions.get(UserRole.Parent);
    const operator = sessions.get(UserRole.Operator);
    if (!tutor || !parent || !operator) throw new Error('Missing session');
    const original = await dataSource.manager.findOneByOrFail(TutorEntity, {
      id: ids.tutorId,
    });
    const input = {
      name: 'Updated Tutor',
      phoneNumber: '',
      email: 'updated-tutor@example.com',
      address: 'Jl. Melati No. 12',
      expertise: 'Matematika, Fisika',
      education: 'Pendidikan Matematika',
    };
    const patchProfile = (token: string) =>
      request(app.getHttpServer())
        .patch('/api/v1/tutors/me')
        .set('Authorization', `Bearer ${token}`);

    await request(app.getHttpServer())
      .patch('/api/v1/tutors/me')
      .send(input)
      .expect(401);
    for (const session of [parent, operator]) {
      await patchProfile(session.accessToken).send(input).expect(403);
    }
    for (const forbidden of [
      { sessionRate: '999999.00' },
      { status: 'inactive' },
      { bankName: 'BCA' },
      { password: 'NewPassword123' },
      { id: ids.parentId },
      { userId: ids.parentId },
      { tenantId: ids.tenantId },
    ]) {
      await patchProfile(tutor.accessToken)
        .send({ ...input, ...forbidden })
        .expect(400);
    }
    await patchProfile(tutor.accessToken)
      .send({ ...input, email: 'invalid' })
      .expect(400);
    await patchProfile(tutor.accessToken)
      .send({ ...input, name: ' ' })
      .expect(400);
    await patchProfile(tutor.accessToken)
      .send({ ...input, phoneNumber: null })
      .expect(400);
    await patchProfile(tutor.accessToken)
      .send({ ...input, email: 'owner@example.com' })
      .expect(409);
    const unchanged = await dataSource.manager.findOneByOrFail(TutorEntity, {
      id: ids.tutorId,
    });
    expect(unchanged.name).toBe(original.name);
    expect(unchanged.email).toBe(original.email);

    try {
      await patchProfile(tutor.accessToken)
        .send(input)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            ...input,
            id: ids.tutorId,
            sessionRate: original.sessionRate,
            status: original.status,
          });
          expect(body).not.toHaveProperty('passwordHash');
        });
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tutor.accessToken}`)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            email: input.email,
            profileName: input.name,
          }),
        );
    } finally {
      await dataSource.manager.update(TutorEntity, original.id, {
        name: original.name,
        phoneNumber: original.phoneNumber,
        email: original.email,
        address: original.address,
        expertise: original.expertise,
        education: original.education,
      });
      if (original.userId) {
        await dataSource.manager.update(UserEntity, original.userId, {
          email: 'tutor@example.com',
        });
      }
    }
  });

  it('returns 404 for a record owned by another tenant', async () => {
    const owner = sessions.get(UserRole.Owner);
    if (!owner) throw new Error('Missing owner session');

    await request(app.getHttpServer())
      .get(`/api/v1/students/${ids.otherTenantStudentId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(404);
  });

  it('enforces unique student codes within a tenant', async () => {
    const owner = sessions.get(UserRole.Owner);
    if (!owner) throw new Error('Missing owner session');

    await request(app.getHttpServer())
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .send({
        studentCode: 'STUD-001',
        name: 'Duplicate Student',
        gender: StudentGender.Male,
        educationLevel: 'SD',
        school: 'Duplicate School',
        address: 'Jakarta',
      })
      .expect(409);
  });

  it('moves and removes the primary parent relation transactionally', async () => {
    const owner = sessions.get(UserRole.Owner);
    if (!owner) throw new Error('Missing owner session');

    await request(app.getHttpServer())
      .post(`/api/v1/students/${ids.studentId}/parents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .send({
        parentId: ids.secondaryParentId,
        relationship: ParentRelationship.Father,
        isPrimary: true,
      })
      .expect(201)
      .expect(({ body }) => expect(body.isPrimary).toBe(true));

    await request(app.getHttpServer())
      .get(`/api/v1/students/${ids.studentId}/parents`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(2);
        expect(
          body.filter((relation: { isPrimary: boolean }) => relation.isPrimary),
        ).toHaveLength(1);
      });

    await request(app.getHttpServer())
      .delete(
        `/api/v1/students/${ids.studentId}/parents/${ids.secondaryParentId}`,
      )
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Tenant-Id', ids.tenantId)
      .expect(204);
  });

  it('replaces a primary parent without duplicating an existing link and revokes only the old access', async () => {
    const owner = sessions.get(UserRole.Owner)!;
    const operator = sessions.get(UserRole.Operator)!;
    const previousParent = sessions.get(UserRole.Parent)!;
    const api = request(app.getHttpServer());
    const ownerHeaders = {
      Authorization: `Bearer ${owner.accessToken}`,
      'X-Tenant-Id': ids.tenantId,
    };
    const replacement = await api
      .post('/api/v1/parents')
      .set('Authorization', `Bearer ${operator.accessToken}`)
      .send({
        name: 'Replacement Parent',
        phoneNumber: '081200000010',
        contactEmail: 'replacement-parent@example.com',
      })
      .expect(201);
    const replacementId = replacement.body.id as string;
    const findReplacement = () =>
      api
        .get('/api/v1/parents')
        .set('Authorization', `Bearer ${operator.accessToken}`)
        .query({ search: 'replacement-parent@example.com', limit: 1 });
    await findReplacement()
      .expect(200)
      .expect(({ body }) =>
        expect(body.data).toMatchObject([{ id: replacementId, students: [] }]),
      );
    const registration = await api
      .post('/api/v1/students/registrations')
      .set(ownerHeaders)
      .send({
        name: 'Student With Replacement Parent',
        gender: StudentGender.Female,
        educationLevel: 'SMP',
        school: 'SMP GrowDu',
        address: 'Jakarta',
        parentSource: 'existing',
        parentId: ids.parentId,
      })
      .expect(201);
    const studentId = registration.body.student.id as string;
    await api
      .get(`/api/v1/parents/me/students/${studentId}`)
      .set('Authorization', `Bearer ${previousParent.accessToken}`)
      .expect(200);
    await api
      .post(`/api/v1/students/${studentId}/parents`)
      .set(ownerHeaders)
      .send({
        parentId: replacementId,
        relationship: ParentRelationship.Mother,
        accessStatus: EntityStatus.Inactive,
      })
      .expect(201);

    await api
      .patch(`/api/v1/students/${studentId}/registration`)
      .set(ownerHeaders)
      .send({ name: 'Updated Student', parentId: replacementId })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          parentId: replacementId,
          student: { name: 'Updated Student' },
        }),
      );

    await api
      .get(`/api/v1/students/${studentId}/parents`)
      .set(ownerHeaders)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(2);
        expect(body).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              parentId: ids.parentId,
              isPrimary: false,
              accessStatus: EntityStatus.Inactive,
            }),
            expect.objectContaining({
              parentId: replacementId,
              relationship: ParentRelationship.Mother,
              isPrimary: true,
              accessStatus: EntityStatus.Active,
            }),
          ]),
        );
      });
    await api
      .get(`/api/v1/parents/me/students/${studentId}`)
      .set('Authorization', `Bearer ${previousParent.accessToken}`)
      .expect(404);
    await api
      .get(`/api/v1/parents/${replacementId}/students?limit=1`)
      .set('Authorization', `Bearer ${operator.accessToken}`)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          data: [
            {
              id: studentId,
              name: 'Updated Student',
              isPrimary: true,
              accessStatus: EntityStatus.Active,
            },
          ],
          meta: { page: 1, limit: 1, total: 1, totalPages: 1 },
        }),
      );
    await api
      .get(`/api/v1/parents/${replacementId}/students`)
      .set('Authorization', `Bearer ${previousParent.accessToken}`)
      .expect(403);

    const secondStudent = await api
      .post('/api/v1/students/registrations')
      .set(ownerHeaders)
      .send({
        name: 'Another Linked Student',
        gender: StudentGender.Female,
        educationLevel: 'SMP',
        school: 'SMP GrowDu',
        address: 'Jakarta',
        parentSource: 'existing',
        parentId: replacementId,
      })
      .expect(201);
    await findReplacement()
      .expect(200)
      .expect(({ body }) => {
        expect(body.meta.total).toBe(1);
        expect(body.data).toMatchObject([
          {
            id: replacementId,
            students: [
              {
                id: secondStudent.body.student.id,
                name: 'Another Linked Student',
              },
              { id: studentId, name: 'Updated Student' },
            ],
          },
        ]);
      });
  });

  it('creates and resets parent portal credentials while saving the parent profile', async () => {
    const owner = sessions.get(UserRole.Owner)!;
    const operator = sessions.get(UserRole.Operator)!;
    const api = request(app.getHttpServer());
    const ownerHeaders = {
      Authorization: `Bearer ${owner.accessToken}`,
      'X-Tenant-Id': ids.tenantId,
    };
    const operatorHeader = { Authorization: `Bearer ${operator.accessToken}` };
    const profile = {
      name: 'Integrated Portal Parent',
      phoneNumber: '+6281200000013',
      contactEmail: 'integrated-parent@example.com',
    };
    const portalPassword = 'init5';
    const resetPassword = 'next5';

    await api
      .post('/api/v1/parents')
      .set(operatorHeader)
      .send({ ...profile, portalPassword })
      .expect(403);
    await api
      .post('/api/v1/parents')
      .set(ownerHeaders)
      .send({ ...profile, portalPassword: 'bad4' })
      .expect(400);
    await api
      .post('/api/v1/parents')
      .set(ownerHeaders)
      .send({ ...profile, status: EntityStatus.Inactive, portalPassword })
      .expect(409);
    await api
      .post('/api/v1/parents')
      .set(ownerHeaders)
      .send({ ...profile, contactEmail: 'owner@example.com', portalPassword })
      .expect(409);
    await api
      .get('/api/v1/parents')
      .set(ownerHeaders)
      .query({ search: profile.name })
      .expect(200)
      .expect(({ body }) => expect(body.data).toEqual([]));

    const created = await api
      .post('/api/v1/parents')
      .set(ownerHeaders)
      .send({ ...profile, portalPassword })
      .expect(201);
    expect(created.body.userId).toEqual(expect.any(String));
    expect(created.body).not.toHaveProperty('portalPassword');
    expect(created.body).not.toHaveProperty('passwordHash');
    const path = `/api/v1/parents/${created.body.id as string}`;
    await api
      .patch(path)
      .set(operatorHeader)
      .send({ portalPassword: resetPassword })
      .expect(403);
    await api
      .patch(path)
      .set(ownerHeaders)
      .send({ contactEmail: 'new-contact@example.com' })
      .expect(200);
    const signedIn = await login(profile.contactEmail, portalPassword);
    expect(signedIn.response.status).toBe(200);
    const token = signedIn.response.body.accessToken as string;
    await api
      .patch(path)
      .set(ownerHeaders)
      .send({ portalPassword: 'bad4' })
      .expect(400);
    await api
      .patch(path)
      .set(ownerHeaders)
      .send({ portalPassword: resetPassword })
      .expect(200);
    await api
      .get('/api/v1/parents/me')
      .auth(token, { type: 'bearer' })
      .expect(401);
    expect(
      (await login(profile.contactEmail, portalPassword)).response.status,
    ).toBe(401);
    const updatedLogin = await login(profile.contactEmail, resetPassword);
    expect(updatedLogin.response.status).toBe(200);
    expect(updatedLogin.response.body.user.id).toBe(created.body.userId);

    const existingEmail = 'profile-before-account@example.com';
    const existing = await api
      .post('/api/v1/parents')
      .set(operatorHeader)
      .send({ ...profile, contactEmail: existingEmail })
      .expect(201);
    expect(existing.body.userId).toBeNull();
    await api
      .patch(`/api/v1/parents/${existing.body.id as string}`)
      .set(ownerHeaders)
      .send({ portalPassword })
      .expect(200)
      .expect(({ body }) => expect(body.userId).toEqual(expect.any(String)));
    expect((await login(existingEmail, portalPassword)).response.status).toBe(
      200,
    );

    const explicitAccountEmail = 'parent-explicit-account@example.com';
    const explicitProfile = await api
      .post('/api/v1/parents')
      .set(operatorHeader)
      .send({ ...profile, contactEmail: explicitAccountEmail })
      .expect(201);
    const accountPath = `/api/v1/parents/${explicitProfile.body.id as string}/account`;
    await api
      .post(accountPath)
      .set(ownerHeaders)
      .send({ email: explicitAccountEmail, password: 'bad4' })
      .expect(400);
    await api
      .post(accountPath)
      .set(ownerHeaders)
      .send({ email: explicitAccountEmail, password: portalPassword })
      .expect(201);
    expect(
      (await login(explicitAccountEmail, portalPassword)).response.status,
    ).toBe(200);
  });

  it('saves multiple parent-student links atomically and preserves an existing primary parent', async () => {
    const operator = sessions.get(UserRole.Operator)!;
    const api = request(app.getHttpServer());
    const headers = { Authorization: `Bearer ${operator.accessToken}` };
    const createStudent = async (label: string) => {
      const response = await api
        .post('/api/v1/students')
        .set(headers)
        .send({
          studentCode: `PARENT-MULTI-${label}`,
          name: `Parent Multi ${label}`,
          gender: StudentGender.Female,
          educationLevel: 'SMP',
          school: 'SMP GrowDu',
          address: 'Jakarta',
        })
        .expect(201);
      return response.body.id as string;
    };
    const [first, second, third] = await Promise.all(
      ['A', 'B', 'C'].map(createStudent),
    );
    await api
      .post(`/api/v1/students/${second}/parents`)
      .set(headers)
      .send({
        parentId: ids.parentId,
        relationship: ParentRelationship.Mother,
        isPrimary: true,
      })
      .expect(201);

    const profile = {
      name: 'Multi Children Parent',
      phoneNumber: '081200000013',
      contactEmail: 'multi-children-parent@example.com',
    };
    await api
      .post('/api/v1/parents')
      .set(headers)
      .send({ ...profile, studentIds: [third, ids.otherTenantStudentId] })
      .expect(404);
    const { body: parent } = await api
      .post('/api/v1/parents')
      .set(headers)
      .send({ ...profile, studentIds: [second, first] })
      .expect(201);
    const path = `/api/v1/parents/${parent.id as string}`;

    await api
      .get('/api/v1/parents')
      .set(headers)
      .query({ search: profile.contactEmail })
      .expect(200)
      .expect(({ body }) => expect(body.meta.total).toBe(1));
    const assertSelection = (expected: string[]) =>
      api
        .get(path)
        .set(headers)
        .expect(200)
        .expect(({ body }) =>
          expect(
            body.students.map((student: { id: string }) => student.id),
          ).toEqual(expected),
        );
    await assertSelection([first, second]);
    await api
      .get(path + '/students')
      .set(headers)
      .expect(200)
      .expect(({ body }) =>
        expect(body.data).toMatchObject([
          { id: first, isPrimary: true, accessStatus: EntityStatus.Active },
          { id: second, isPrimary: false, accessStatus: EntityStatus.Active },
        ]),
      );
    await api
      .patch(path)
      .set(headers)
      .send({ name: 'Invalid update', studentIds: [ids.otherTenantStudentId] })
      .expect(404);
    await assertSelection([first, second]);
    await api
      .get(path)
      .set(headers)
      .expect(200)
      .expect(({ body }) => expect(body.name).toBe(profile.name));
    await api
      .patch(path)
      .set(headers)
      .send({ name: 'Updated Multi Children Parent' })
      .expect(200);
    await assertSelection([first, second]);
    await api
      .patch(path)
      .set(headers)
      .send({ studentIds: [second, third] })
      .expect(200);
    await assertSelection([second, third]);
    await api
      .patch(path)
      .set(headers)
      .send({ studentIds: [second, third] })
      .expect(200);
    await api.patch(path).set(headers).send({ studentIds: [] }).expect(200);
    await assertSelection([]);
    await api
      .get(`/api/v1/students/${second}/parents`)
      .set(headers)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject([
          { parentId: ids.parentId, isPrimary: true },
        ]),
      );
  });

  it('can edit an unlinked student and rejects inactive or cross-tenant parents without applying the edit', async () => {
    const owner = sessions.get(UserRole.Owner)!;
    const api = request(app.getHttpServer());
    const headers = {
      Authorization: `Bearer ${owner.accessToken}`,
      'X-Tenant-Id': ids.tenantId,
    };
    const otherStudent = await dataSource.manager.findOneByOrFail(
      StudentEntity,
      { id: ids.otherTenantStudentId },
    );
    const parentRepository = dataSource.getRepository(ParentEntity);
    const foreignParent = await parentRepository.save(
      parentRepository.create({
        tenantId: otherStudent.tenantId,
        name: 'Other Bimbel Parent',
        phoneNumber: '081200000011',
        contactEmail: 'foreign-management-parent@example.com',
        status: EntityStatus.Active,
      }),
    );
    const inactiveParent = await parentRepository.save(
      parentRepository.create({
        tenantId: ids.tenantId,
        name: 'Inactive Management Parent',
        phoneNumber: '081200000012',
        contactEmail: 'inactive-management-parent@example.com',
        status: EntityStatus.Inactive,
      }),
    );
    const { body: student } = await api
      .post('/api/v1/students')
      .set(headers)
      .send({
        studentCode: 'STUD-SUBMENU',
        name: 'Unlinked Student',
        gender: StudentGender.Female,
        educationLevel: 'SMP',
        school: 'SMP GrowDu',
        address: 'Jakarta',
      })
      .expect(201);
    const studentId = student.id as string;
    const registrationPath = `/api/v1/students/${studentId}/registration`;

    await api
      .patch(registrationPath)
      .set(headers)
      .send({ name: 'Edited Without Parent' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          parentId: null,
          student: { name: 'Edited Without Parent' },
        }),
      );
    for (const parentId of [foreignParent.id, inactiveParent.id]) {
      await api
        .patch(registrationPath)
        .set(headers)
        .send({ name: 'Invalid Change', parentId })
        .expect(404);
    }
    await api
      .get(`/api/v1/parents/${foreignParent.id}/students`)
      .set(headers)
      .expect(404);
    await api
      .get(`/api/v1/students/${studentId}`)
      .set(headers)
      .expect(200)
      .expect(({ body }) => expect(body.name).toBe('Edited Without Parent'));
    await api
      .patch(registrationPath)
      .set(headers)
      .send({ parentId: ids.parentId })
      .expect(200)
      .expect(({ body }) => expect(body.parentId).toBe(ids.parentId));
  });

  it('changes a password, revokes all sessions, and supports logout-all', async () => {
    const first = await login('password-admin@example.com');
    expect(first.response.status).toBe(200);
    const firstToken = first.response.body.accessToken as string;

    await request(app.getHttpServer())
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${firstToken}`)
      .send({ currentPassword: password, newPassword: changedPassword })
      .expect(204);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${firstToken}`)
      .expect(401);
    expect((await login('password-admin@example.com')).response.status).toBe(
      401,
    );

    const second = await login('password-admin@example.com', changedPassword);
    const third = await login('password-admin@example.com', changedPassword);
    expect(second.response.status).toBe(200);
    expect(third.response.status).toBe(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set(
        'Authorization',
        `Bearer ${second.response.body.accessToken as string}`,
      )
      .expect(204);
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', third.cookie ?? '')
      .expect(401);
  });

  it('lists each tutor group once using the latest schedule configuration', async () => {
    const manager = dataSource.manager;
    const [assigned, previous] = await manager.save(
      TutorEntity,
      ['Assigned', 'Previous'].map((name) =>
        manager.create(TutorEntity, {
          tenantId: ids.tenantId,
          name: `Tutor group fixture ${name}`,
          phoneNumber: '081234567890',
          sessionRate: '100000.00',
        }),
      ),
    );
    const [firstGroup, secondGroup] = await manager.save(
      StudyGroupEntity,
      ['Kelompok A', 'Kelompok B'].map((name) => ({
        tenantId: ids.tenantId,
        name,
      })),
    );

    async function saveSchedule(
      studyGroupId: string,
      tutorId: string,
      effectiveFrom: string,
      days: number[],
    ) {
      const configuration = await manager.save(StudyGroupConfigurationEntity, {
        tenantId: ids.tenantId,
        studyGroupId,
        effectiveFrom,
        effectiveUntil: `${effectiveFrom.slice(0, 7)}-28`,
      });
      await manager.save(
        StudyGroupScheduleEntity,
        days.map((dayOfWeek, sortOrder) => ({
          tenantId: ids.tenantId,
          studyGroupId,
          configurationId: configuration.id,
          tutorId,
          dayOfWeek,
          startTime: '10:00',
          endTime: '11:00',
          sortOrder,
          seriesId: randomUUID(),
        })),
      );
    }

    await saveSchedule(firstGroup.id, previous.id, '2026-01-01', [1]);
    await saveSchedule(firstGroup.id, assigned.id, '2026-02-01', [1, 2]);
    await saveSchedule(secondGroup.id, assigned.id, '2026-02-01', [3]);

    const operator = sessions.get(UserRole.Operator)!;
    await request(app.getHttpServer())
      .get('/api/v1/tutors')
      .auth(operator.accessToken, { type: 'bearer' })
      .query({ search: 'Tutor group fixture' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.meta.total).toBe(2);
        expect(body.data).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: assigned.id,
              studyGroups: [
                { id: firstGroup.id, name: firstGroup.name },
                { id: secondGroup.id, name: secondGroup.name },
              ],
            }),
            expect.objectContaining({ id: previous.id, studyGroups: [] }),
          ]),
        );
      });

    await request(app.getHttpServer())
      .get('/api/v1/study-groups')
      .auth(operator.accessToken, { type: 'bearer' })
      .query({ tutorId: assigned.id })
      .expect(200)
      .expect(({ body }) => expect(body.meta.total).toBe(2));
  });

  it("lists only a tutor's students with safe fields, search, pagination and current memberships", async () => {
    const tutor = sessions.get(UserRole.Tutor)!;
    const operator = sessions.get(UserRole.Operator)!;
    const parent = sessions.get(UserRole.Parent)!;
    const api = request(app.getHttpServer());
    const mine = (query: Record<string, string | number> = {}) =>
      api
        .get('/api/v1/students/mine')
        .auth(tutor.accessToken, { type: 'bearer' })
        .query(query);

    await mine()
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([]);
        expect(body.meta.total).toBe(0);
      });
    await api.get('/api/v1/students/mine').expect(401);
    for (const session of [operator, parent]) {
      await api
        .get('/api/v1/students/mine')
        .auth(session.accessToken, { type: 'bearer' })
        .expect(403);
    }
    await mine({ limit: 101 }).expect(400);
    await mine({ search: 'a'.repeat(101) }).expect(400);
    const detail = (id = ids.studentId) =>
      api
        .get(`/api/v1/students/mine/${id}`)
        .auth(tutor.accessToken, { type: 'bearer' });
    const activeGroups = (id = ids.studentId) =>
      api
        .get(`/api/v1/students/${id}/study-groups`)
        .auth(operator.accessToken, { type: 'bearer' });
    await activeGroups().expect(200, []);
    await activeGroups(ids.otherTenantStudentId).expect(404);
    await api
      .get(`/api/v1/students/${ids.studentId}/study-groups`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .expect(403);
    await detail().expect(404);
    await detail(ids.otherTenantStudentId).expect(404);
    await detail('invalid-id').expect(400);
    await api.get(`/api/v1/students/mine/${ids.studentId}`).expect(401);
    for (const session of [operator, parent]) {
      await api
        .get(`/api/v1/students/mine/${ids.studentId}`)
        .auth(session.accessToken, { type: 'bearer' })
        .expect(403);
    }

    const groupIds: string[] = [];
    for (const [index, name] of [
      'Tutor students A',
      'Tutor students B',
    ].entries()) {
      const group = await api
        .post('/api/v1/study-groups')
        .auth(operator.accessToken, { type: 'bearer' })
        .send({
          name,
          effectiveFrom: '2027-01-01',
          effectiveUntil: '2027-01-31',
          schedules: [
            {
              tutorId: ids.tutorId,
              dayOfWeek: index + 1,
              startTime: '15:00',
              endTime: '16:00',
            },
          ],
          studentIds: [ids.studentId],
        })
        .expect(201);
      groupIds.push(group.body.id as string);
    }

    const owner = sessions.get(UserRole.Owner)!;
    await api
      .get(`/api/v1/students/${ids.studentId}/study-groups`)
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .expect(200, [
        { id: groupIds[0], name: 'Tutor students A' },
        { id: groupIds[1], name: 'Tutor students B' },
      ]);

    await mine({ limit: 1, search: 'Student E2E' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.meta).toEqual({
          page: 1,
          limit: 1,
          total: 1,
          totalPages: 1,
        });
        expect(body.data).toHaveLength(1);
        expect(body.data[0]).toEqual({
          id: ids.studentId,
          name: 'Student E2E',
          school: 'SMP GrowDu',
          educationLevel: 'SMP',
          studyGroups: [
            { id: groupIds[0], name: 'Tutor students A' },
            { id: groupIds[1], name: 'Tutor students B' },
          ],
        });
      });
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          id: ids.studentId,
          name: 'Student E2E',
          school: 'SMP GrowDu',
          educationLevel: 'SMP',
          gender: 'female',
          studyGroups: [
            { id: groupIds[0], name: 'Tutor students A' },
            { id: groupIds[1], name: 'Tutor students B' },
          ],
        });
      });
    await detail(ids.otherTenantStudentId).expect(404);

    const tutorProfile = await dataSource.manager.findOneByOrFail(TutorEntity, {
      id: ids.tutorId,
    });
    await dataSource.manager.update(TutorEntity, ids.tutorId, { userId: null });
    try {
      await mine().expect(401);
    } finally {
      await dataSource.manager.update(TutorEntity, ids.tutorId, {
        userId: tutorProfile.userId,
      });
    }

    await mine({ page: 2, limit: 1 })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([]);
        expect(body.meta.total).toBe(1);
      });
    await mine({ search: 'Other Tenant Student' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([]);
      });

    await api
      .post(`/api/v1/study-groups/${groupIds[0]}/configurations`)
      .auth(operator.accessToken, { type: 'bearer' })
      .send({
        effectiveFrom: '2027-01-01',
        effectiveUntil: '2027-01-31',
        schedules: [
          {
            tutorId: ids.tutorId,
            dayOfWeek: 1,
            startTime: '15:00',
            endTime: '16:00',
          },
        ],
        studentIds: [],
      })
      .expect(201);
    await mine()
      .expect(200)
      .expect(({ body }) => {
        expect(body.data[0].studyGroups).toEqual([
          { id: groupIds[1], name: 'Tutor students B' },
        ]);
      });
    await detail()
      .expect(200)
      .expect(({ body }) => {
        expect(body.studyGroups).toEqual([
          { id: groupIds[1], name: 'Tutor students B' },
        ]);
      });
    await dataSource.manager.update('study_groups', groupIds[1], {
      status: EntityStatus.Inactive,
    });
    await activeGroups().expect(200, []);
    await mine()
      .expect(200)
      .expect(({ body }) => expect(body.data).toEqual([]));
    await detail().expect(404);
  });

  it('generates snapshots, finalizes atomically, protects history and audits dated overrides', async () => {
    const owner = sessions.get(UserRole.Owner)!;
    const tutor = sessions.get(UserRole.Tutor)!;
    const operator = sessions.get(UserRole.Operator)!;
    const api = request(app.getHttpServer());
    const schedule = {
      tutorId: ids.tutorId,
      dayOfWeek: 2,
      startTime: '09:00',
      endTime: '10:00',
    };
    const group = await api
      .post('/api/v1/study-groups')
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .send({
        name: 'Dated E2E',
        effectiveFrom: '2026-09-01',
        effectiveUntil: '2026-09-22',
        schedules: [schedule],
        studentIds: [ids.studentId],
      })
      .expect(201);
    const groupId = group.body.id as string;
    const list = await api
      .get('/api/v1/class-sessions')
      .auth(tutor.accessToken, { type: 'bearer' })
      .query({ from: '2026-09-01', to: '2026-09-22', studyGroupId: groupId })
      .expect(200);
    expect(list.body.data).toHaveLength(4);
    const [first, second, third] = list.body.data as Array<{
      id: string;
      version: number;
    }>;
    const detail = await api
      .get(`/api/v1/class-sessions/${first.id}`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .expect(200);
    expect(detail.body.students).toHaveLength(1);
    expect(detail.body.tutorPhoneNumber).toBeTruthy();
    expect(detail.body.roomCapacity).toBeNull();
    const snapshotName = detail.body.students[0].name as string;
    await dataSource.manager.update(StudentEntity, ids.studentId, {
      name: 'Master renamed after snapshot',
    });
    await api
      .put(`/api/v1/class-sessions/${first.id}/record`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send({ version: 1, topic: 'Fractions', attendance: [] })
      .expect(400);
    await api
      .get(`/api/v1/class-sessions/${first.id}`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.topic).toBeNull();
        expect(body.students[0].status).toBeNull();
        expect(body.students[0].name).toBe(snapshotName);
      });
    const record = {
      version: 1,
      topic: 'Fractions',
      tutorNote: 'Practice',
      attendance: [{ studentId: ids.studentId, status: 'present' }],
    };
    await api
      .put(`/api/v1/class-sessions/${first.id}/record`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send(record)
      .expect(200);
    await api
      .put(`/api/v1/class-sessions/${first.id}/record`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send(record)
      .expect(409);
    await api
      .put(`/api/v1/class-sessions/${first.id}/record`)
      .auth(operator.accessToken, { type: 'bearer' })
      .send({ ...record, version: 2, topic: 'Corrected fractions' })
      .expect(200);
    await api
      .patch(`/api/v1/class-sessions/${second.id}`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send({ version: 1, reason: 'Moved', sessionDate: '2026-09-09' })
      .expect(403);
    await api
      .patch(`/api/v1/class-sessions/${second.id}`)
      .auth(operator.accessToken, { type: 'bearer' })
      .send({ version: 1, reason: 'Moved', sessionDate: '2026-09-09' })
      .expect(200);
    await api
      .patch(`/api/v1/class-sessions/${third.id}`)
      .auth(operator.accessToken, { type: 'bearer' })
      .send({ version: 1, reason: 'Holiday', status: 'cancelled' })
      .expect(200);
    await api
      .post('/api/v1/study-groups')
      .auth(operator.accessToken, { type: 'bearer' })
      .send({
        name: 'Conflicting session',
        effectiveFrom: '2026-09-01',
        effectiveUntil: '2026-09-01',
        schedules: [schedule],
        studentIds: [],
      })
      .expect(409);
    const revision = await api
      .post(`/api/v1/study-groups/${groupId}/configurations`)
      .auth(operator.accessToken, { type: 'bearer' })
      .send({
        effectiveFrom: '2026-09-01',
        effectiveUntil: '2026-09-29',
        schedules: [{ ...schedule, id: group.body.schedules[0].id }],
        studentIds: [ids.studentId],
      })
      .expect(201);
    expect(revision.body.skipped).toBe(3);
    const after = await api
      .get('/api/v1/class-sessions')
      .auth(operator.accessToken, { type: 'bearer' })
      .query({ from: '2026-09-01', to: '2026-09-30', studyGroupId: groupId })
      .expect(200);
    expect(after.body.data).toHaveLength(5);
    expect(
      after.body.data.filter(
        (s: { sessionDate: string }) => s.sessionDate === '2026-09-08',
      ),
    ).toHaveLength(0);
    await api
      .get(`/api/v1/class-sessions/${first.id}`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.topic).toBe('Corrected fractions');
        expect(body.students[0].name).toBe(snapshotName);
      });
    await dataSource.query(
      'UPDATE class_sessions SET locked_at=NOW(),lock_reason=? WHERE id=?',
      ['Payroll test', first.id],
    );
    await api
      .put(`/api/v1/class-sessions/${first.id}/record`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send({ ...record, version: 3 })
      .expect(409);
    const audits = (await dataSource.query(
      'SELECT action,before_data,after_data FROM class_session_audits WHERE session_id IN (?,?,?)',
      [first.id, second.id, third.id],
    )) as Array<{ action: string; before_data: unknown; after_data: unknown }>;
    expect(audits).toHaveLength(4);
    expect(audits.every((a) => a.before_data && a.after_data)).toBe(true);
    const foreign = await dataSource.manager.findOneByOrFail(StudentEntity, {
      id: ids.otherTenantStudentId,
    });
    await api
      .get(`/api/v1/class-sessions/${first.id}`)
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', foreign.tenantId)
      .expect(404);
    const unassigned = await dataSource.manager.save(
      dataSource.manager.create(TutorEntity, {
        tenantId: ids.tenantId,
        name: 'Unassigned tutor',
        phoneNumber: '081234567899',
        sessionRate: '0.00',
        status: EntityStatus.Active,
      }),
    );
    await dataSource.query('UPDATE class_sessions SET tutor_id=? WHERE id=?', [
      unassigned.id,
      second.id,
    ]);
    await api
      .get(`/api/v1/class-sessions/${second.id}`)
      .auth(tutor.accessToken, { type: 'bearer' })
      .expect(403);
  });

  it('lets tutors update only their own bank account and rejects unrelated fields', async () => {
    const tutor = sessions.get(UserRole.Tutor)!;
    const operator = sessions.get(UserRole.Operator)!;
    const api = request(app.getHttpServer());
    const path = '/api/v1/tutors/me/bank-account';
    const input = {
      bankName: ' Bank BCA ',
      accountNumber: ' 001234567890 ',
      accountName: ' Tutor E2E ',
    };
    const before = await dataSource.manager.findOneByOrFail(TutorEntity, {
      id: ids.tutorId,
    });

    await api.patch(path).send(input).expect(401);
    await api
      .patch(path)
      .auth(operator.accessToken, { type: 'bearer' })
      .send(input)
      .expect(403);
    await api
      .patch(path)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send({ ...input, sessionRate: '999999.00' })
      .expect(400);
    await api
      .patch(path)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send({ ...input, bankName: ' ' })
      .expect(400);
    await api
      .patch(path)
      .auth(tutor.accessToken, { type: 'bearer' })
      .send(input)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          id: ids.tutorId,
          bankName: 'Bank BCA',
          accountNumber: '001234567890',
          accountName: 'Tutor E2E',
          name: before.name,
          sessionRate: before.sessionRate,
        });
      });
    const after = await dataSource.manager.findOneByOrFail(TutorEntity, {
      id: ids.tutorId,
    });
    expect(after.accountNumber).toBe('001234567890');
    expect(after.email).toBe(before.email);
    expect(after.status).toBe(before.status);
  });

  it('rate-limits repeated login failures per IP and email', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'rate-limit@example.com', password });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('registers initial group membership and rolls back registration for an unavailable group', async () => {
    const owner = sessions.get(UserRole.Owner)!;
    const api = request(app.getHttpServer());
    const group = await api
      .post('/api/v1/study-groups')
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .send({
        name: 'Initial enrollment',
        effectiveFrom: '2028-02-01',
        effectiveUntil: '2028-02-28',
        schedules: [
          {
            tutorId: ids.tutorId,
            dayOfWeek: 6,
            startTime: '18:00',
            endTime: '19:00',
          },
        ],
        studentIds: [],
      })
      .expect(201);
    const registration = {
      name: 'Initial Group Student',
      gender: 'female',
      educationLevel: 'SMP Kelas 8',
      school: 'SMP GrowDu',
      address: 'Bandung',
      status: 'active',
      parentSource: 'existing',
      parentId: ids.parentId,
      studyGroupId: group.body.id,
    };
    const created = await api
      .post('/api/v1/students/registrations')
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .send(registration)
      .expect(201);
    await api
      .get(`/api/v1/study-groups/${group.body.id}`)
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .expect(200)
      .expect(({ body }) =>
        expect(body.studentIds).toContain(created.body.student.id),
      );
    const snapshots = await dataSource.manager.query(
      'SELECT student_id FROM class_session_students WHERE student_id = ?',
      [created.body.student.id],
    );
    expect(snapshots.length).toBeGreaterThan(0);

    await dataSource.manager.update('study_groups', group.body.id, {
      status: EntityStatus.Inactive,
    });
    await api
      .post('/api/v1/students/registrations')
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .send({ ...registration, name: 'Rolled Back Student' })
      .expect(404);
    expect(
      await dataSource.manager.countBy(StudentEntity, {
        name: 'Rolled Back Student',
        tenantId: ids.tenantId,
      }),
    ).toBe(0);
    await api
      .post('/api/v1/students/registrations')
      .auth(owner.accessToken, { type: 'bearer' })
      .set('X-Tenant-Id', ids.tenantId)
      .send({ ...registration, studyGroupId: 'invalid' })
      .expect(400);
  });

  afterAll(async () => {
    await app.close();
  });
});
