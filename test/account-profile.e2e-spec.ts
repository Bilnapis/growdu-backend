import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { EntityStatus } from '../src/common/enums/entity-status.enum.js';
import { PasswordHashService } from '../src/common/security/password-hash.service.js';
import { OwnerEntity } from '../src/owners/entities/owner.entity.js';
import { OperatorEntity } from '../src/operators/entities/operator.entity.js';
import { TenantEntity } from '../src/tenants/entities/tenant.entity.js';
import { UserEntity, UserRole } from '../src/users/entities/user.entity.js';

describe('Account profile API (e2e)', () => {
  let app: NestExpressApplication;
  let dataSource: DataSource;
  let ownerToken: string;
  let operatorToken: string;
  let operatorUserId: string;
  let ownerUserId: string;
  const password = 'profile-password';

  async function login(email: string): Promise<string> {
    const result = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const body: unknown = result.body;
    if (
      typeof body !== 'object' ||
      body === null ||
      !('accessToken' in body) ||
      typeof body.accessToken !== 'string'
    ) {
      throw new Error('Expected an access token');
    }
    return body.accessToken;
  }

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: false,
    });
    configureApplication(app);
    await app.listen(0, '127.0.0.1');
    dataSource = app.get(DataSource);
    const manager = dataSource.manager;
    const passwordHash = await app.get(PasswordHashService).hash(password);
    const ownerUser = await manager.save(
      manager.create(UserEntity, {
        email: 'profile-owner@example.com',
        passwordHash,
        tenantId: null,
        role: UserRole.Owner,
        status: EntityStatus.Active,
      }),
    );
    ownerUserId = ownerUser.id;
    const owner = await manager.save(
      manager.create(OwnerEntity, {
        userId: ownerUser.id,
        name: 'Profile Owner',
        phoneNumber: '081234567890',
        status: EntityStatus.Active,
      }),
    );
    const tenant = await manager.save(
      manager.create(TenantEntity, {
        ownerId: owner.id,
        name: 'Account Profile Test',
        status: EntityStatus.Active,
      }),
    );
    const operatorUser = await manager.save(
      manager.create(UserEntity, {
        email: 'profile-operator@example.com',
        passwordHash,
        tenantId: tenant.id,
        role: UserRole.Operator,
        status: EntityStatus.Active,
      }),
    );
    operatorUserId = operatorUser.id;
    await manager.save(
      manager.create(OperatorEntity, {
        userId: operatorUser.id,
        tenantId: tenant.id,
        name: 'Profile Operator',
        phoneNumber: '081234567891',
        menuPermissions: [],
        status: EntityStatus.Active,
      }),
    );
    ownerToken = await login(ownerUser.email);
    operatorToken = await login(operatorUser.email);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requires authentication and the matching profile role', async () => {
    for (const path of ['/owners/me', '/operators/me']) {
      await request(app.getHttpServer()).get(`/api/v1${path}`).expect(401);
    }
    await request(app.getHttpServer())
      .patch('/api/v1/owners/me')
      .auth(operatorToken, { type: 'bearer' })
      .send({ name: 'Other owner' })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/v1/operators/me')
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Other operator' })
      .expect(403);
  });

  it('returns owner contact data and saves the normalized login email', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/owners/me')
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    expect(result.body).toMatchObject({
      name: 'Profile Owner',
      email: 'profile-owner@example.com',
      phoneNumber: '081234567890',
    });
    expect(result.body).not.toHaveProperty('user');
    await request(app.getHttpServer())
      .patch('/api/v1/owners/me')
      .auth(ownerToken, { type: 'bearer' })
      .send({
        name: 'Updated Owner',
        phoneNumber: '081234567899',
        email: ' Updated-Owner@Example.com ',
      })
      .expect(200);
    await login('updated-owner@example.com');
    const current = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    expect(current.body).toMatchObject({
      profileName: 'Updated Owner',
      email: 'updated-owner@example.com',
    });
  });

  it('rolls back owner contact changes when the email is already taken', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/owners/me')
      .auth(ownerToken, { type: 'bearer' })
      .send({
        name: 'Must Roll Back',
        phoneNumber: '081200000000',
        email: 'profile-operator@example.com',
      })
      .expect(409);
    const owner = await dataSource
      .getRepository(OwnerEntity)
      .findOneByOrFail({ userId: ownerUserId });
    expect(owner).toMatchObject({
      name: 'Updated Owner',
      phoneNumber: '081234567899',
    });
    const user = await dataSource
      .getRepository(UserEntity)
      .findOneByOrFail({ id: ownerUserId });
    expect(user.email).toBe('updated-owner@example.com');
  });

  it('lets an operator with no menu permissions edit only their own contact data', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/operators/me')
      .auth(operatorToken, { type: 'bearer' })
      .expect(200);
    expect(result.body).toMatchObject({
      userId: operatorUserId,
      menuPermissions: [],
    });
    const updated = await request(app.getHttpServer())
      .patch('/api/v1/operators/me')
      .auth(operatorToken, { type: 'bearer' })
      .send({
        name: 'Updated Operator',
        phoneNumber: '081234567888',
        email: ' Updated-Operator@Example.com ',
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      name: 'Updated Operator',
      email: 'updated-operator@example.com',
      menuPermissions: [],
    });
    await login('updated-operator@example.com');
    const owner = await dataSource
      .getRepository(OwnerEntity)
      .findOneByOrFail({ userId: ownerUserId });
    expect(owner.name).toBe('Updated Owner');
  });

  it('rejects invalid contacts and privileged or foreign-account fields', async () => {
    for (const [path, token] of [
      ['owners/me', ownerToken],
      ['operators/me', operatorToken],
    ]) {
      for (const input of [
        { email: 'invalid' },
        { name: 'A' },
        { phoneNumber: '123' },
        { userId: ownerUserId },
        { status: 'inactive' },
        { menuPermissions: ['dashboard'] },
        { password: 'replacement-password' },
      ]) {
        await request(app.getHttpServer())
          .patch(`/api/v1/${path}`)
          .auth(token, { type: 'bearer' })
          .send(input)
          .expect(400);
      }
    }
    const operator = await dataSource
      .getRepository(OperatorEntity)
      .findOneByOrFail({ userId: operatorUserId });
    expect(operator).toMatchObject({
      name: 'Updated Operator',
      menuPermissions: [],
      status: EntityStatus.Active,
    });
  });

  it('rolls back operator contact changes when the login email conflicts', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/operators/me')
      .auth(operatorToken, { type: 'bearer' })
      .send({ name: 'Must Roll Back', email: 'updated-owner@example.com' })
      .expect(409);
    const operator = await dataSource
      .getRepository(OperatorEntity)
      .findOneByOrFail({ userId: operatorUserId });
    expect(operator.name).toBe('Updated Operator');
  });
});
