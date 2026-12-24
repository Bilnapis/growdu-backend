import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createECDH, randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { AuthSessionEntity } from '../src/auth/entities/auth-session.entity.js';
import { ClassSessionEntity } from '../src/class-sessions/entities/class-session.entity.js';
import { EntityStatus } from '../src/common/enums/entity-status.enum.js';
import { jakartaDate } from '../src/common/jakarta-date.js';
import { PasswordHashService } from '../src/common/security/password-hash.service.js';
import notificationsConfig from '../src/config/notifications.config.js';
import { NotificationEntity } from '../src/notifications/entities/notification.entity.js';
import { NotificationDeliveryEntity } from '../src/notifications/entities/notification-delivery.entity.js';
import { PushSubscriptionEntity } from '../src/notifications/entities/push-subscription.entity.js';
import { ReminderStore } from '../src/notifications/reminder-store.service.js';
import { OwnerEntity } from '../src/owners/entities/owner.entity.js';
import { TenantEntity } from '../src/tenants/entities/tenant.entity.js';
import { TutorEntity } from '../src/tutors/entities/tutor.entity.js';
import { UserEntity, UserRole } from '../src/users/entities/user.entity.js';

describe('Tutor notifications (e2e)', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let store: ReminderStore;
  let tenantId: string;
  let otherTenantId: string;
  let tutor: TutorEntity;
  let otherTutor: TutorEntity;
  let ownerToken: string;
  let token: string;
  let otherToken: string;
  let crossTenantToken: string;
  let session: ClassSessionEntity;
  let now: number;
  const path = '/api/v1/notifications';
  const password = 'test-password';
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const subscription = (label: string) => ({
    endpoint: `https://push.example.com/${label}`,
    keys: {
      p256dh: pair.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
    expirationTime: null,
  });
  const login = async (email: string): Promise<string> => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const accessToken: unknown = response.body.accessToken;
    if (typeof accessToken !== 'string') throw new Error('Missing token');
    return accessToken;
  };
  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: false,
      abortOnError: false,
    });
    configureApplication(app);
    await app.listen(0, '127.0.0.1');
    db = app.get(DataSource);
    store = app.get(ReminderStore);
    // Enable API registration in this test only; no real network send is invoked.
    const config = app.get<{ enabled: boolean; pushEnabled: boolean }>(
      notificationsConfig.KEY,
    );
    config.enabled = true;
    config.pushEnabled = true;
    const passwordHash = await app.get(PasswordHashService).hash(password);
    const ownerUser = await db.manager.save(UserEntity, {
      email: 'notifications-owner@example.com',
      passwordHash,
      role: UserRole.Owner,
      status: EntityStatus.Active,
    });
    const owner = await db.manager.save(OwnerEntity, {
      userId: ownerUser.id,
      name: 'Notification Owner',
      phoneNumber: '0800000001',
      status: EntityStatus.Active,
    });
    tenantId = (
      await db.manager.save(TenantEntity, {
        ownerId: owner.id,
        name: 'Notification tenant',
        status: EntityStatus.Active,
      })
    ).id;
    otherTenantId = (
      await db.manager.save(TenantEntity, {
        ownerId: owner.id,
        name: 'Other notification tenant',
        status: EntityStatus.Active,
      })
    ).id;
    const account = async (tenant: string, name: string) => {
      const user = await db.manager.save(UserEntity, {
        tenantId: tenant,
        email: `notifications-${name}@example.com`,
        passwordHash,
        role: UserRole.Tutor,
        status: EntityStatus.Active,
      });
      const profile = await db.manager.save(TutorEntity, {
        tenantId: tenant,
        userId: user.id,
        name,
        phoneNumber: '0800000002',
        status: EntityStatus.Active,
        sessionRate: '0',
      });
      return { profile, token: await login(user.email) };
    };
    const primary = await account(tenantId, 'primary');
    tutor = primary.profile;
    token = primary.token;
    const other = await account(tenantId, 'other');
    otherTutor = other.profile;
    otherToken = other.token;
    crossTenantToken = (await account(otherTenantId, 'cross-tenant')).token;
    ownerToken = await login(ownerUser.email);
    const date = jakartaDate(new Date(Date.now() + 86_400_000));
    now = Date.parse(`${date}T08:00:00+07:00`);
    const group = await request(app.getHttpServer())
      .post('/api/v1/study-groups')
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', tenantId)
      .send({
        name: 'Notification class',
        effectiveFrom: date,
        effectiveUntil: date,
        studentIds: [],
        schedules: [
          {
            tutorId: tutor.id,
            dayOfWeek: new Date(date + 'T12:00:00Z').getUTCDay() || 7,
            startTime: '09:00',
            endTime: '10:00',
          },
        ],
      })
      .expect(201);
    session = await db.manager.findOneByOrFail(ClassSessionEntity, {
      studyGroupId: String(group.body.id),
      tenantId,
    });
  });
  beforeEach(async () => {
    await db.manager.delete(NotificationEntity, {
      tenantId: In([tenantId, otherTenantId]),
    });
    await db.manager.delete(PushSubscriptionEntity, {
      tenantId: In([tenantId, otherTenantId]),
    });
    await db.manager.update(
      ClassSessionEntity,
      { id: session.id },
      { status: 'scheduled', tutorId: tutor.id, startTime: '09:00:00' },
    );
    await db.manager.update(
      AuthSessionEntity,
      { userId: tutor.userId ?? '' },
      { revokedAt: null, expiresAt: new Date(now + 7 * 86_400_000) },
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  it('creates one inbox item without push and enforces account/tenant isolation', async () => {
    await Promise.all([store.generate(now, false), store.generate(now, false)]);
    const list = await request(app.getHttpServer())
      .get(path)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    const id: string = list.body.data[0].id;
    expect(list.body.data[0].body).toContain('09:00');
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer())
      .get(path)
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', tenantId)
      .expect(403);
    for (const other of [otherToken, crossTenantToken]) {
      const hidden = await request(app.getHttpServer())
        .get(path)
        .auth(other, { type: 'bearer' })
        .expect(200);
      expect(hidden.body.meta.total).toBe(0);
      await request(app.getHttpServer())
        .get(`${path}/${id}`)
        .auth(other, { type: 'bearer' })
        .expect(404);
      await request(app.getHttpServer())
        .patch(`${path}/${id}/read`)
        .auth(other, { type: 'bearer' })
        .expect(404);
    }
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}/${id}`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.targetUrl,
    ).toContain(session.id);
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}/unread-count`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.count,
    ).toBe(1);
    await request(app.getHttpServer())
      .patch(`${path}/${id}/read`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    const readAt = (
      await db.manager.findOneByOrFail(NotificationEntity, { id })
    ).readAt;
    await request(app.getHttpServer())
      .patch(`${path}/${id}/read`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(
      (await db.manager.findOneByOrFail(NotificationEntity, { id })).readAt,
    ).toEqual(readAt);
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}?unreadOnly=true`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.meta.total,
    ).toBe(0);
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}?unreadOnly=false`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.meta.total,
    ).toBe(1);
    await request(app.getHttpServer())
      .get(`${path}?unreadOnly=invalid`)
      .auth(token, { type: 'bearer' })
      .expect(400);
  });
  it('deduplicates device registration and dispatch, supports late opt-in and skips revoked sessions', async () => {
    await store.generate(now, true);
    const deliveriesInTenant = () =>
      db
        .getRepository(NotificationDeliveryEntity)
        .createQueryBuilder('d')
        .innerJoin(
          NotificationEntity,
          'n',
          'n.id=d.notification_id AND n.tenant_id=:tenantId',
          { tenantId },
        )
        .getMany();
    expect(await deliveriesInTenant()).toHaveLength(0);
    const input = subscription('first');
    const a = await request(app.getHttpServer())
      .put(`${path}/push/subscriptions`)
      .auth(token, { type: 'bearer' })
      .send(input)
      .expect(200);
    const again = await request(app.getHttpServer())
      .put(`${path}/push/subscriptions`)
      .auth(token, { type: 'bearer' })
      .send(input)
      .expect(200);
    expect(again.body.id).toBe(a.body.id);
    await request(app.getHttpServer())
      .put(`${path}/push/subscriptions`)
      .auth(token, { type: 'bearer' })
      .send(subscription('second'))
      .expect(200);
    await request(app.getHttpServer())
      .put(`${path}/push/subscriptions`)
      .auth(otherToken, { type: 'bearer' })
      .send(input)
      .expect(409);
    await request(app.getHttpServer())
      .delete(`${path}/push/subscriptions/${a.body.id}`)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    await Promise.all([
      store.generate(now + 60_000, true),
      store.generate(now + 60_000, true),
    ]);
    expect(
      await db.manager.countBy(NotificationEntity, {
        tenantId,
        userId: tutor.userId ?? '',
      }),
    ).toBe(1);
    const deliveries = await deliveriesInTenant();
    expect(deliveries).toHaveLength(2);
    const [firstClaims, secondClaims] = await Promise.all([
      store.claim(now + 60_000, false),
      store.claim(now + 60_000, false),
    ]);
    expect(
      new Set([...firstClaims, ...secondClaims].map((d) => d.id)).size,
    ).toBe(2);
    const row = [...firstClaims, ...secondClaims][0];
    expect(await store.context(row, now + 60_000)).not.toBeNull();
    await db.manager.update(
      AuthSessionEntity,
      { userId: tutor.userId ?? '' },
      { revokedAt: new Date() },
    );
    expect(await store.context(row, now + 60_000)).toBeNull();
  });
  it('handles reschedule, cancellation, reassignment and idempotent mark-all', async () => {
    await store.generate(now - 1, false);
    expect(await db.manager.countBy(NotificationEntity, { tenantId })).toBe(0);
    await store.generate(now + 30 * 60_000, false);
    const old = await db.manager.findOneByOrFail(NotificationEntity, {
      tenantId,
    });
    await db.manager.update(ClassSessionEntity, session.id, {
      startTime: '09:15:00',
    });
    await store.generate(now + 30 * 60_000, false);
    expect(await db.manager.countBy(NotificationEntity, { tenantId })).toBe(2);
    await db.manager.update(
      NotificationEntity,
      { tenantId },
      { createdAt: new Date(Date.now() - 1000) },
    );
    await request(app.getHttpServer())
      .patch(`${path}/read-all`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    await request(app.getHttpServer())
      .patch(`${path}/read-all`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}/unread-count`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.count,
    ).toBe(0);
    await db.manager.update(ClassSessionEntity, session.id, {
      tutorId: otherTutor.id,
    });
    expect(
      (
        await request(app.getHttpServer())
          .get(`${path}/${old.id}`)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body.targetUrl,
    ).toBeNull();
    await store.generate(now + 30 * 60_000, false);
    expect(
      await db.manager.countBy(NotificationEntity, {
        tenantId,
        userId: otherTutor.userId ?? '',
      }),
    ).toBe(1);
    await db.manager.update(ClassSessionEntity, session.id, {
      status: 'cancelled',
      startTime: '09:20:00',
    });
    await store.generate(now + 30 * 60_000, false);
    expect(await db.manager.countBy(NotificationEntity, { tenantId })).toBe(3);
  });
  it('recovers expired leases, ignores stale claims and disables expired provider endpoints', async () => {
    await request(app.getHttpServer())
      .put(`${path}/push/subscriptions`)
      .auth(token, { type: 'bearer' })
      .send(subscription('lease-recovery'))
      .expect(200);
    await store.generate(now, true);
    const [first] = await store.claim(now, false);
    expect(await store.claim(now + 119_999, false)).toHaveLength(0);
    const [recovered] = await store.claim(now + 120_000, false);
    expect(recovered.attempts).toBe(2);
    expect(recovered.claimToken).not.toBe(first.claimToken);
    await store.finish(first, 'sent', 201);
    expect(
      (
        await db.manager.findOneByOrFail(NotificationDeliveryEntity, {
          id: first.id,
        })
      ).status,
    ).toBe('processing');
    await store.finish(recovered, 'pending', 503, now + 180_000);
    const [retry] = await store.claim(now + 180_000, false);
    expect(retry.attempts).toBe(3);
    await store.finish(retry, 'failed', 410);
    expect(
      (
        await db.manager.findOneByOrFail(PushSubscriptionEntity, {
          id: retry.subscriptionId,
        })
      ).active,
    ).toBe(false);
    expect(await db.manager.countBy(NotificationEntity, { tenantId })).toBe(1);
  });

  it('rejects malformed subscriptions and expired devices without changing the inbox', async () => {
    await store.generate(now, false);
    for (const input of [
      { endpoint: 'https://push.example.com/missing-keys' },
      { ...subscription('bad'), endpoint: 'https://127.0.0.1/internal' },
      { ...subscription('expired'), expirationTime: 1 },
      { ...subscription('injected'), userId: otherTutor.userId },
    ])
      await request(app.getHttpServer())
        .put(`${path}/push/subscriptions`)
        .auth(token, { type: 'bearer' })
        .send(input)
        .expect(400);
    expect(await db.manager.countBy(NotificationEntity, { tenantId })).toBe(1);
  });
});
