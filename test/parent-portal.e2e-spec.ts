import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/app.setup.js';
import { PasswordHashService } from '../src/common/security/password-hash.service.js';
import { EntityStatus } from '../src/common/enums/entity-status.enum.js';
import { UserEntity, UserRole } from '../src/users/entities/user.entity.js';
import { OwnerEntity } from '../src/owners/entities/owner.entity.js';
import { TenantEntity } from '../src/tenants/entities/tenant.entity.js';
import { ParentEntity } from '../src/parents/entities/parent.entity.js';
import { OperatorEntity } from '../src/operators/entities/operator.entity.js';
import { OperatorMenu } from '../src/operators/menu-permissions.js';
import {
  StudentEntity,
  StudentGender,
} from '../src/students/entities/student.entity.js';
import {
  StudentParentEntity,
  ParentRelationship,
} from '../src/students/entities/student-parent.entity.js';
import {
  InvoiceEntity,
  InvoiceItemEntity,
  InvoicePaymentEntity,
} from '../src/invoices/entities/invoice.entity.js';
import { InvoicePaymentsService } from '../src/invoices/invoice-payments.service.js';
import { PaymentSubmissionEntity } from '../src/invoices/entities/payment-submission.entity.js';
import { ClassSessionEntity } from '../src/class-sessions/entities/class-session.entity.js';
import { ClassSessionStudentEntity } from '../src/class-sessions/entities/class-session-student.entity.js';
import { createParentReportFixture } from './helpers/parent-report-fixture.js';
import type { PaymentSubmissionResponseDto } from '../src/invoices/dto/payment-submission.dto.js';
import notificationsConfig from '../src/config/notifications.config.js';
import { NotificationEntity } from '../src/notifications/entities/notification.entity.js';
import { NotificationDeliveryEntity } from '../src/notifications/entities/notification-delivery.entity.js';
import { ParentNotificationsService } from '../src/notifications/parent-notifications.service.js';
import { ReminderStore } from '../src/notifications/reminder-store.service.js';
import {
  LearningReportEntity,
  LearningReportRevisionEntity,
} from '../src/learning-reports/entities/learning-report.entity.js';

function pdfText(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  return [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((match) => {
      const header = raw.slice(
        Math.max(0, (match.index ?? 0) - 180),
        match.index,
      );
      const stream = Buffer.from(match[1], 'latin1');
      const text = (
        header.includes('FlateDecode') ? inflateSync(stream) : stream
      ).toString('latin1');
      return [...text.matchAll(/<([\da-f]+)>/gi)]
        .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
        .join('');
    })
    .join('');
}

describe('Parent portal (MySQL)', () => {
  let app: NestExpressApplication,
    db: DataSource,
    ownerId: string,
    ownerToken: string,
    hash: string,
    directory: string;
  const password = 'parent-e2e-password';
  const api = () => request(app.getHttpServer());
  const base = '/api/v1/parents/me';
  const inbox = '/api/v1/notifications';
  const at = (timestamp: string) => Date.parse(timestamp + '+07:00');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=',
    'base64',
  );
  const bank = {
    bankName: 'BCA',
    branch: '',
    accountNumber: '1234567890',
    accountHolder: 'Bimbel',
  };
  async function login(email: string) {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const token: unknown = res.body.accessToken;
    if (typeof token !== 'string') throw new Error('Missing token');
    return token;
  }
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'growdu-parent-e2e-'));
    process.env.INVOICE_PROOF_STORAGE_PATH = directory;
    app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: false,
      abortOnError: false,
    });
    configureApplication(app);
    await app.listen(0, '127.0.0.1');
    db = app.get(DataSource);
    hash = await app.get(PasswordHashService).hash(password);
    const user = await db.manager.save(UserEntity, {
      email: `parent-owner-${randomUUID()}@example.com`,
      passwordHash: hash,
      role: UserRole.Owner,
      tenantId: null,
      status: EntityStatus.Active,
    });
    ownerId = (
      await db.manager.save(OwnerEntity, {
        userId: user.id,
        name: 'Parent owner',
        phoneNumber: '081234567890',
        status: EntityStatus.Active,
      })
    ).id;
    ownerToken = await login(user.email);
  });
  afterAll(async () => {
    await app?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function fixture() {
    const tenant = await db.manager.save(TenantEntity, {
      ownerId,
      name: 'Parent Bimbel',
      status: EntityStatus.Active,
    });
    async function parent() {
      const user = await db.manager.save(UserEntity, {
        tenantId: tenant.id,
        email: `parent-${randomUUID()}@example.com`,
        passwordHash: hash,
        role: UserRole.Parent,
        status: EntityStatus.Active,
      });
      const profile = await db.manager.save(ParentEntity, {
        tenantId: tenant.id,
        userId: user.id,
        name: 'Parent',
        phoneNumber: '081234567890',
        contactEmail: user.email,
        status: EntityStatus.Active,
      });
      return { user, profile, token: await login(user.email) };
    }
    const mother = await parent(),
      father = await parent();
    const op = await db.manager.save(UserEntity, {
      tenantId: tenant.id,
      email: `op-${randomUUID()}@example.com`,
      passwordHash: hash,
      role: UserRole.Operator,
      status: EntityStatus.Active,
    });
    await db.manager.save(OperatorEntity, {
      tenantId: tenant.id,
      userId: op.id,
      name: 'Operator',
      phoneNumber: '081234567890',
      status: EntityStatus.Active,
      menuPermissions: [OperatorMenu.Invoices],
    });
    const operator = await login(op.email);
    const children: StudentEntity[] = [];
    for (const name of ['Own Alice', 'Own Ben', 'Other Child']) {
      const child = await db.manager.save(StudentEntity, {
        tenantId: tenant.id,
        studentCode: randomUUID().slice(0, 8),
        name,
        gender: StudentGender.Female,
        educationLevel: 'SMP',
        school: 'School',
        address: 'Bandung',
        status: EntityStatus.Active,
        administrativeStatus: EntityStatus.Active,
        billingBlocked: false,
      });
      children.push(child);
    }
    for (const child of children.slice(0, 2))
      for (const p of [mother, father])
        await db.manager.save(StudentParentEntity, {
          tenantId: tenant.id,
          studentId: child.id,
          parentId: p.profile.id,
          relationship: ParentRelationship.Guardian,
          isPrimary: p === mother,
          accessStatus: EntityStatus.Active,
        });
    async function invoice(
      child: StudentEntity = children[0],
      period = '2020-01',
    ) {
      const i = await db.manager.save(InvoiceEntity, {
        tenantId: tenant.id,
        studentId: child.id,
        number: `INV-${randomUUID().slice(0, 8)}`,
        period,
        issuedDate: period + '-01',
        dueDate: period + '-15',
        graceDays: 0,
        suspensionDate: period + '-16',
        studentName: child.name,
        total: 450000,
        paidAt: null,
        version: 1,
        snapshot: {
          tenantName: tenant.name,
          tenantAddress: null,
          studentCode: child.studentCode,
          studentName: child.name,
          educationLevel: child.educationLevel,
          school: child.school,
          address: child.address,
          parentName: 'Parent',
          parentPhone: '081234567890',
          parentEmail: mother.user.email,
          groups: [],
          bankAccount: bank,
        },
      });
      await db.manager.save(InvoiceItemEntity, {
        tenantId: tenant.id,
        invoiceId: i.id,
        kind: 'tuition',
        description: 'SPP',
        quantity: 1,
        unitAmount: i.total,
        sortOrder: 0,
      });
      return i;
    }
    const first = await invoice(),
      second = await invoice(children[1]),
      unrelated = await invoice(children[2]);
    const submit = (
      i = first,
      token = mother.token,
      requestId = randomUUID(),
    ) =>
      api()
        .post(`${base}/invoices/${i.id}/payment-submissions`)
        .auth(token, { type: 'bearer' })
        .field('requestId', requestId)
        .field('version', String(i.version))
        .attach('file', png, 'transfer.png');
    const review = (
      i: InvoiceEntity,
      submissionId: string,
      decision = 'approvals',
    ) =>
      api()
        .post(
          `/api/v1/invoices/${i.id}/payment-submissions/${submissionId}/${decision}`,
        )
        .auth(operator, { type: 'bearer' });
    return {
      tenant,
      mother,
      father,
      operator,
      operatorUser: op,
      children,
      first,
      second,
      unrelated,
      invoice,
      submit,
      review,
    };
  }

  it('deduplicates siblings per class, sends to both linked parents, and rechecks recipients and schedules', async () => {
    const f = await fixture();
    const service = app.get(ParentNotificationsService);
    const store = app.get(ReminderStore);
    const config = app.get<{ parentPushEnabled: boolean }>(
      notificationsConfig.KEY,
    );
    const previous = config.parentPushEnabled;
    config.parentPushEnabled = true;
    try {
      const key = createECDH('prime256v1');
      key.generateKeys();
      for (let index = 0; index < 2; index++) {
        await api()
          .put(inbox + '/push/subscriptions')
          .auth(f.mother.token, { type: 'bearer' })
          .send({
            endpoint: `https://push.example.com/${randomUUID()}`,
            keys: {
              p256dh: key.getPublicKey().toString('base64url'),
              auth: randomBytes(16).toString('base64url'),
            },
          })
          .expect(200);
      }
      const { sessions } = await createParentReportFixture(db, f);
      const session = sessions[0];
      await db.manager.update(
        ClassSessionEntity,
        { id: session.id },
        { status: 'scheduled' },
      );
      const now = at('2020-01-06T07:00:00');
      const rows = () =>
        db.manager.findBy(NotificationEntity, { tenantId: f.tenant.id });
      await service.generateClasses(now - 1000);
      expect(await rows()).toHaveLength(0);
      await Promise.all([
        service.generateClasses(now),
        service.generateClasses(now),
      ]);
      const notifications = await rows();
      expect(notifications.map((n) => n.userId).sort()).toEqual(
        [f.mother.user.id, f.father.user.id].sort(),
      );
      const alert = notifications.find((n) => n.userId === f.mother.user.id);
      if (!alert) throw new Error('Missing class notification');
      const deliveries = await db.manager.findBy(NotificationDeliveryEntity, {
        notificationId: alert.id,
      });
      expect(deliveries).toHaveLength(2);
      expect(await store.context(deliveries[0], now)).not.toBeNull();
      const detail = () =>
        api()
          .get(`${inbox}/${alert.id}`)
          .auth(f.mother.token, { type: 'bearer' });
      await detail()
        .expect(200)
        .expect(({ body }) =>
          expect(body.targetUrl).toBe(`/parent/sessions/${session.id}`),
        );
      await api()
        .get(`${inbox}/${alert.id}`)
        .auth(f.father.token, { type: 'bearer' })
        .expect(404);
      const outsider = await fixture();
      await api()
        .get(`${inbox}/${alert.id}`)
        .auth(outsider.mother.token, { type: 'bearer' })
        .expect(404);
      await db.manager.update(
        ClassSessionEntity,
        { id: session.id },
        { startTime: '08:30' },
      );
      expect(await store.context(deliveries[0], now)).toBeNull();
      await service.generateClasses(now + 30 * 60_000);
      expect(await rows()).toHaveLength(4);
      await db.manager.update(
        StudentParentEntity,
        { parentId: f.mother.profile.id },
        { accessStatus: EntityStatus.Inactive },
      );
      await detail()
        .expect(200)
        .expect(({ body }) => expect(body.targetUrl).toBeNull());
      await db.manager.update(
        ClassSessionEntity,
        { id: session.id },
        { status: 'cancelled' },
      );
      const newest = (await rows()).find(
        (n) =>
          n.userId === f.mother.user.id &&
          n.pushExpiresAt !== alert.pushExpiresAt,
      );
      const pending = await db.manager.findOneByOrFail(
        NotificationDeliveryEntity,
        { notificationId: newest?.id },
      );
      expect(await store.context(pending, now + 30 * 60_000)).toBeNull();
    } finally {
      config.parentPushEnabled = previous;
    }
  });

  it('notifies all linked guardians at the three invoice stages and skips proofs under review or paid invoices', async () => {
    const f = await fixture();
    const service = app.get(ParentNotificationsService);
    const rows = () =>
      db.manager.findBy(NotificationEntity, { tenantId: f.tenant.id });
    const submission = await f.submit(f.second).expect(201);
    await service.generateInvoices(at('2020-01-12T08:59:59'));
    expect(await rows()).toHaveLength(0);
    await service.generateInvoices(at('2020-01-12T09:00:00'));
    await service.generateInvoices(at('2020-01-12T09:01:00'));
    const upcoming = await rows();
    expect(upcoming).toHaveLength(2);
    expect(upcoming.map((n) => n.userId).sort()).toEqual(
      [f.mother.user.id, f.father.user.id].sort(),
    );
    expect(
      upcoming.every(
        (n) =>
          n.type === 'parent_invoice_upcoming' &&
          n.parentTarget?.kind === 'invoice' &&
          n.parentTarget.invoiceId === f.first.id,
      ),
    ).toBe(true);
    const alert = upcoming.find((n) => n.userId === f.mother.user.id);
    await api()
      .get(`${inbox}/${alert?.id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body.targetUrl).toBe(`/parent/invoices/${f.first.id}`),
      );
    await db.manager.update(
      PaymentSubmissionEntity,
      { id: String(submission.body.id) },
      { status: 'rejected' },
    );
    await service.generateInvoices(at('2020-01-15T11:00:00'));
    expect(
      (await rows()).filter((n) => n.type === 'parent_invoice_due'),
    ).toHaveLength(4);
    await db.manager.update(
      InvoiceEntity,
      { id: f.second.id },
      { paidAt: new Date() },
    );
    await service.generateInvoices(at('2020-01-16T09:00:00'));
    expect(
      (await rows()).filter((n) => n.type === 'parent_invoice_overdue'),
    ).toHaveLength(2);
  });

  it('records the first report publication per child and period through the publication API', async () => {
    const f = await fixture();
    const { sessions, groupId } = await createParentReportFixture(db, f);
    const rows = () =>
      db.manager.findBy(NotificationEntity, { tenantId: f.tenant.id });
    for (const session of sessions) {
      const report = await db.manager.save(LearningReportEntity, {
        tenantId: f.tenant.id,
        studyGroupId: groupId,
        tutorId: session.tutorId,
        period: '2020-01',
      });
      const draft = await db.manager.save(LearningReportRevisionEntity, {
        reportId: report.id,
        number: 1,
        content: {
          material: 'Fractions',
          progress: 'Good',
          followUp: 'Practice',
          parentNote: '',
        },
      });
      await db.manager.update(
        LearningReportEntity,
        { id: report.id },
        { draftRevisionId: draft.id },
      );
      await api()
        .post(`/api/v1/learning-reports/${report.id}/publications`)
        .auth(ownerToken, { type: 'bearer' })
        .set('X-Tenant-Id', f.tenant.id)
        .send({ version: 1 })
        .expect(201);
      expect(await rows()).toHaveLength(4);
    }
    const alert = (await rows()).find(
      (n) =>
        n.userId === f.father.user.id &&
        n.parentTarget?.kind === 'report' &&
        n.parentTarget.studentId === f.children[0].id,
    );
    await api()
      .get(`${inbox}/${alert?.id}`)
      .auth(f.father.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.targetUrl).toBe(
          `/parent/reports/${f.children[0].id}/${groupId}?period=2020-01`,
        );
        expect(body.body).not.toContain(f.children[0].name);
      });
    await api()
      .patch(`${inbox}/${alert?.id}/read`)
      .auth(f.father.token, { type: 'bearer' })
      .expect(204);
    await api()
      .get(inbox + '/unread-count')
      .auth(f.father.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.count).toBe(1));
  });

  it('updates the signed-in parent contact profile and preserves the login email', async () => {
    const f = await fixture();
    const changes = {
      name: 'Updated Parent',
      phoneNumber: '081298765432',
      contactEmail: 'new-contact@example.com',
    };
    const update = () =>
      api().patch(base).auth(f.mother.token, { type: 'bearer' });

    await update()
      .send({ ...changes, status: EntityStatus.Inactive })
      .expect(400);
    await update()
      .send(changes)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ id: f.mother.profile.id, ...changes });
      });
    await api()
      .get('/api/v1/auth/me')
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          profileName: changes.name,
          email: f.mother.user.email,
        });
      });
    await api()
      .get(base)
      .auth(f.father.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body.contactEmail).toBe(f.father.user.email),
      );
  });

  it('allows a parent to edit personal data only for an active linked child', async () => {
    const f = await fixture();
    const [child, otherLinkedChild, unlinkedChild] = f.children;
    const changes = {
      name: 'Updated Child',
      gender: child.gender,
      educationLevel: child.educationLevel,
      school: 'Updated School',
      phoneNumber: null,
      address: child.address,
    };
    const path = (id: string) => `${base}/students/${id}`;
    const update = (id: string) =>
      api().patch(path(id)).auth(f.mother.token, { type: 'bearer' });

    await api().patch(path(child.id)).send(changes).expect(401);
    await api()
      .patch(path(child.id))
      .auth(f.operator, { type: 'bearer' })
      .send(changes)
      .expect(403);
    await update(child.id)
      .send({ ...changes, studentCode: 'NEW-CODE' })
      .expect(400);
    await update(child.id)
      .send({ ...changes, name: ' ' })
      .expect(400);
    await update(unlinkedChild.id).send(changes).expect(404);
    await update(child.id)
      .send(changes)
      .expect(200)
      .expect(({ body }) => {
        expect(body.student).toMatchObject({
          ...changes,
          studentCode: child.studentCode,
        });
      });
    await api()
      .get(path(child.id))
      .auth(f.father.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.student).toMatchObject(changes));

    await db.manager.update(
      StudentParentEntity,
      {
        tenantId: f.tenant.id,
        studentId: child.id,
        parentId: f.mother.profile.id,
      },
      { accessStatus: EntityStatus.Inactive },
    );
    await db.manager.update(StudentEntity, otherLinkedChild.id, {
      status: EntityStatus.Inactive,
    });
    await update(child.id).send(changes).expect(404);
    await update(otherLinkedChild.id).send(changes).expect(404);
  });

  it('preserves the active-child API default and includes inactive linked children only when requested', async () => {
    const f = await fixture();
    await db.manager.update(
      StudentEntity,
      { id: f.children[1].id },
      { status: EntityStatus.Inactive, billingBlocked: true },
    );
    await api()
      .get(`${base}/students`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body).toHaveLength(1));
    await api()
      .get(`${base}/students?includeInactive=true`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body).toHaveLength(2));
    await api()
      .get(`${base}/students?includeInactive=banana`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(400);
    await api().get(`${base}/invoices`).expect(401);
    await api()
      .get(`${base}/invoices`)
      .auth(f.operator, { type: 'bearer' })
      .expect(403);
    await api()
      .get(`${base}/invoices`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.meta.total).toBe(2));
  });

  it('blocks unrelated invoice IDs, filters, PDFs, proofs, cross-tenant headers and administrative actions', async () => {
    const f = await fixture();
    for (const suffix of [
      '',
      '/pdf',
      '/payment-submissions',
      `/payment-submissions/${randomUUID()}/proof`,
    ])
      await api()
        .get(`${base}/invoices/${f.unrelated.id}${suffix}`)
        .auth(f.mother.token, { type: 'bearer' })
        .expect(404);
    await api()
      .get(`${base}/invoices?studentId=${f.children[2].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(404);
    await f.submit(f.unrelated).expect(404);
    await api()
      .get(`${base}/invoices`)
      .auth(f.mother.token, { type: 'bearer' })
      .set('X-Tenant-Id', randomUUID())
      .expect(403);
    await api()
      .get('/api/v1/invoices/payment-submissions')
      .auth(f.mother.token, { type: 'bearer' })
      .expect(403);
    await api()
      .get(`/api/v1/invoices/${f.first.id}/payment-submissions`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(403);
    await api()
      .post(`/api/v1/invoices/${f.first.id}/payments`)
      .auth(f.mother.token, { type: 'bearer' })
      .send({})
      .expect(403);
    const detail = await api()
      .get(`${base}/invoices/${f.first.id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(detail.body).not.toHaveProperty('events');
    expect(detail.body).not.toHaveProperty('snapshot');
    await api()
      .get(`${base}/invoices/${f.first.id}/pdf`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  it('keeps PDF guardian contacts private, allows tenant owners, and enforces operator invoice permissions', async () => {
    const f = await fixture();
    const parentPdf = await api()
      .get(`${base}/invoices/${f.first.id}/pdf`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(pdfText(parentPdf.body as Buffer)).not.toContain(
      f.mother.user.email,
    );
    const staffPdf = await api()
      .get(`/api/v1/invoices/${f.first.id}/pdf`)
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', f.tenant.id)
      .expect(200);
    expect(pdfText(staffPdf.body as Buffer)).toContain(f.mother.user.email);
    const submitted = await f.submit().expect(201);
    await db.manager.update(
      OperatorEntity,
      { userId: f.operatorUser.id },
      { menuPermissions: [] },
    );
    await api()
      .get('/api/v1/invoices/payment-submissions')
      .auth(f.operator, { type: 'bearer' })
      .expect(403);
    await api()
      .get(`/api/v1/invoices/${f.first.id}/payment-submissions`)
      .auth(f.operator, { type: 'bearer' })
      .expect(403);
    await f.review(f.first, submitted.body.id).expect(403);
    await api()
      .post(
        `/api/v1/invoices/${f.first.id}/payment-submissions/${submitted.body.id}/approvals`,
      )
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', f.tenant.id)
      .expect(201);
  });

  it('rolls approval back as one unit when payment finalization fails', async () => {
    const f = await fixture();
    const submitted = await f.submit().expect(201);
    const payments = app.get(InvoicePaymentsService);
    const record = payments.recordLocked.bind(payments);
    const spy = vi
      .spyOn(payments, 'recordLocked')
      .mockImplementationOnce(async (...args) => {
        await record(...args);
        throw new Error('Simulated transaction failure');
      });
    try {
      await f.review(f.first, submitted.body.id).expect(500);
    } finally {
      spy.mockRestore();
    }
    expect(
      (
        await db.manager.findOneByOrFail(PaymentSubmissionEntity, {
          id: submitted.body.id,
        })
      ).status,
    ).toBe('pending');
    expect(
      (await db.manager.findOneByOrFail(InvoiceEntity, { id: f.first.id }))
        .paidAt,
    ).toBeNull();
    expect(
      await db.manager.countBy(InvoicePaymentEntity, { invoiceId: f.first.id }),
    ).toBe(0);
    await api()
      .get(
        `${base}/invoices/${f.first.id}/payment-submissions/${submitted.body.id}/proof`,
      )
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    await f.review(f.first, submitted.body.id).expect(201);
  });

  it('deduplicates retried submissions and allows only one pending proof across guardians without paying the invoice', async () => {
    const f = await fixture();
    const id = randomUUID();
    const responses = await Promise.all([
      f.submit(f.first, f.mother.token, id).expect(201),
      f.submit(f.first, f.mother.token, id).expect(201),
    ]);
    expect(responses[0].body.id).toBe(responses[1].body.id);
    expect(responses[0].body).not.toHaveProperty('proofKey');
    expect(
      await db.manager.countBy(PaymentSubmissionEntity, {
        invoiceId: f.first.id,
      }),
    ).toBe(1);
    expect(
      await db.manager.countBy(InvoicePaymentEntity, { invoiceId: f.first.id }),
    ).toBe(0);
    expect(
      (await db.manager.findOneByOrFail(InvoiceEntity, { id: f.first.id }))
        .paidAt,
    ).toBeNull();
    await f.submit({ ...f.first, version: 2 }, f.mother.token, id).expect(409);
    await f.submit(f.first, f.father.token).expect(409);
    await api()
      .get(
        `${base}/invoices/${f.first.id}/payment-submissions/${responses[0].body.id}/proof`,
      )
      .auth(f.father.token, { type: 'bearer' })
      .expect(200)
      .expect('Content-Type', /image\/png/);
    const concurrent = await Promise.all([
      f.submit(f.second),
      f.submit(f.second, f.father.token),
    ]);
    expect(concurrent.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('validates files, invoice version, bank account and invoice state', async () => {
    const f = await fixture();
    const body = {
      requestId: randomUUID(),
      version: 1,
    };
    await api()
      .post(`${base}/invoices/${f.first.id}/payment-submissions`)
      .auth(f.mother.token, { type: 'bearer' })
      .send(body)
      .expect(400);
    const upload = (fields = body, content = png) => {
      const req = api()
        .post(`${base}/invoices/${f.first.id}/payment-submissions`)
        .auth(f.mother.token, { type: 'bearer' });
      for (const [key, value] of Object.entries(fields))
        req.field(key, String(value));
      return req.attach('file', content, 'proof.png');
    };
    await upload(body, Buffer.from('not an image')).expect(400);
    await upload(body, Buffer.alloc(6 * 1024 * 1024)).expect(413);
    await upload({ ...body, version: 2 }).expect(409);
    await db.manager.update(
      InvoiceEntity,
      { id: f.first.id },
      { snapshot: { ...f.first.snapshot, bankAccount: null } },
    );
    await upload().expect(400);
    await db.manager.update(
      InvoiceEntity,
      { id: f.first.id },
      { paidAt: new Date() },
    );
    await upload().expect(409);
  });

  it('records server time without manual fields and preserves it on retries and approval', async () => {
    const f = await fixture();
    const requestId = randomUUID();
    const before = Date.now();
    const submitted = await f
      .submit(f.first, f.mother.token, requestId)
      .expect(201);
    const s = submitted.body as PaymentSubmissionResponseDto;
    expect(new Date(s.paidAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(s.paidAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect(s.reference).toBeNull();
    expect(s.note).toBeNull();
    const retried = await f
      .submit(f.first, f.mother.token, requestId)
      .expect(201);
    expect(retried.body.paidAt).toBe(s.paidAt);
    await f.review(f.first, s.id).expect(201);
    const payment = await db.manager.findOneByOrFail(InvoicePaymentEntity, {
      invoiceId: f.first.id,
    });
    expect(payment.paidAt.toISOString()).toBe(s.paidAt);
    expect(payment.reference).toBeNull();
    expect(payment.note).toBeNull();
  });

  it('ignores optional legacy time, reference and note fields from older clients', async () => {
    const f = await fixture();
    const before = Date.now();
    const submitted = await api()
      .post(`${base}/invoices/${f.first.id}/payment-submissions`)
      .auth(f.mother.token, { type: 'bearer' })
      .field('requestId', randomUUID())
      .field('version', String(f.first.version))
      .field('paidAt', '2099-01-01T00:00:00Z')
      .field('reference', 'LEGACY-REF')
      .field('note', 'Legacy note')
      .attach('file', png, 'transfer.png')
      .expect(201);
    expect(new Date(submitted.body.paidAt).getTime()).toBeGreaterThanOrEqual(
      before - 1000,
    );
    expect(new Date(submitted.body.paidAt).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
    expect(submitted.body.reference).toBeNull();
    expect(submitted.body.note).toBeNull();
  });

  it('uses the current account for empty unpaid invoices and pins it when proof is submitted', async () => {
    const f = await fixture();
    await db.manager.update(
      InvoiceEntity,
      { id: f.first.id },
      { snapshot: { ...f.first.snapshot, bankAccount: null } },
    );
    const detail = () =>
      api()
        .get(`${base}/invoices/${f.first.id}`)
        .auth(f.mother.token, { type: 'bearer' })
        .expect(200);
    expect((await detail()).body.bankAccount).toBeNull();
    const current = { ...bank, accountNumber: '8888888888' };
    const updateBank = (bankAccount: typeof bank | null) =>
      api()
        .patch('/api/v1/tenants/me/invoice-payment-account')
        .auth(ownerToken, { type: 'bearer' })
        .set('X-Tenant-Id', f.tenant.id)
        .send({ bankAccount })
        .expect(200);
    await updateBank(current);
    expect((await detail()).body.bankAccount).toEqual(current);
    const adminDetail = await api()
      .get(`/api/v1/invoices/${f.first.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', f.tenant.id)
      .expect(200);
    expect(adminDetail.body.snapshot.bankAccount).toEqual(current);
    const pdf = await api()
      .get(`${base}/invoices/${f.first.id}/pdf`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(pdfText(pdf.body as Buffer)).toContain(current.accountNumber);
    // Reads must not rewrite invoice history.
    expect(
      (await db.manager.findOneByOrFail(InvoiceEntity, { id: f.first.id }))
        .snapshot.bankAccount,
    ).toBeNull();
    const existing = await api()
      .get(`${base}/invoices/${f.second.id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(existing.body.bankAccount).toEqual(bank);

    const requestId = randomUUID();
    const submitted = await f
      .submit(f.first, f.mother.token, requestId)
      .expect(201);
    const retried = await f
      .submit(f.first, f.mother.token, requestId)
      .expect(201);
    expect(retried.body.id).toBe(submitted.body.id);
    const pinned = await db.manager.findOneByOrFail(InvoiceEntity, {
      id: f.first.id,
    });
    expect(pinned.snapshot.bankAccount).toEqual(current);
    expect(pinned.version).toBe(f.first.version + 1);
    await updateBank(null);
    expect((await detail()).body.bankAccount).toEqual(current);
    await f.review(f.first, submitted.body.id).expect(201);
    const paid = await detail();
    expect(paid.body.status).toBe('paid');
    expect(paid.body.bankAccount).toEqual(current);
  });

  it('allows staff transfers with a fallback account while leaving settled empty invoices unchanged', async () => {
    const f = await fixture();
    for (const invoice of [f.first, f.second])
      await db.manager.update(
        InvoiceEntity,
        { id: invoice.id },
        {
          snapshot: { ...invoice.snapshot, bankAccount: null },
          ...(invoice.id === f.second.id ? { paidAt: new Date() } : {}),
        },
      );
    await api()
      .patch('/api/v1/tenants/me/invoice-payment-account')
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', f.tenant.id)
      .send({ bankAccount: bank })
      .expect(200);
    const settled = await api()
      .get(`${base}/invoices/${f.second.id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(settled.body.bankAccount).toBeNull();
    const payment = await api()
      .post(`/api/v1/invoices/${f.first.id}/payments`)
      .auth(ownerToken, { type: 'bearer' })
      .set('X-Tenant-Id', f.tenant.id)
      .send({
        requestId: randomUUID(),
        version: f.first.version,
        paidAt: '2020-02-01T00:00:00Z',
        method: 'bank_transfer',
      })
      .expect(201);
    expect(payment.body.status).toBe('paid');
    expect(payment.body.snapshot.bankAccount).toEqual(bank);
    expect(
      (await db.manager.findOneByOrFail(InvoiceEntity, { id: f.first.id }))
        .snapshot.bankAccount,
    ).toEqual(bank);
  });

  it('approves exactly one payment under concurrent review and keeps other overdue invoices blocking the child', async () => {
    const f = await fixture();
    await f.invoice(f.children[0], '2020-02');
    const submitted = await f.submit().expect(201);
    const s = submitted.body as PaymentSubmissionResponseDto;
    await Promise.all([
      f.review(f.first, s.id).expect(201),
      f.review(f.first, s.id).expect(201),
    ]);
    const payments = await db.manager.findBy(InvoicePaymentEntity, {
      invoiceId: f.first.id,
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].amount).toBe(450000);
    const child = await db.manager.findOneByOrFail(StudentEntity, {
      id: f.children[0].id,
    });
    expect(child.billingBlocked).toBe(true);
    expect(child.status).toBe(EntityStatus.Inactive);
    expect(
      (await db.manager.findOneByOrFail(PaymentSubmissionEntity, { id: s.id }))
        .status,
    ).toBe('approved');
    await f
      .review(f.first, s.id, 'rejections')
      .send({ reason: 'Changed mind' })
      .expect(409);
  });

  it('reconciles two concurrent approvals for the same child and preserves administrative inactivity', async () => {
    const f = await fixture();
    const extra = await f.invoice(f.children[0], '2020-02');
    await db.manager.update(
      StudentEntity,
      { id: f.children[0].id },
      {
        status: EntityStatus.Inactive,
        administrativeStatus: EntityStatus.Inactive,
        billingBlocked: true,
      },
    );
    const [first, second] = await Promise.all([
      f.submit().expect(201),
      f.submit(extra).expect(201),
    ]);
    await Promise.all([
      f.review(f.first, first.body.id).expect(201),
      f.review(extra, second.body.id).expect(201),
    ]);
    const child = await db.manager.findOneByOrFail(StudentEntity, {
      id: f.children[0].id,
    });
    expect(child.billingBlocked).toBe(false);
    expect(child.status).toBe(EntityStatus.Inactive);
    expect(child.administrativeStatus).toBe(EntityStatus.Inactive);
  });

  it('keeps manual stale-invoice conflicts ahead of optional proof validation and separates submission and payment request IDs', async () => {
    const f = await fixture();
    const submitted = await f.submit().expect(201);
    await api()
      .post(`/api/v1/invoices/${f.second.id}/payments`)
      .auth(f.operator, { type: 'bearer' })
      .send({
        requestId: submitted.body.id,
        version: 1,
        paidAt: '2020-02-01T00:00:00Z',
        method: 'cash',
      })
      .expect(201);
    await f.review(f.first, submitted.body.id).expect(201);
    await api()
      .post(`/api/v1/invoices/${f.first.id}/payments`)
      .auth(f.operator, { type: 'bearer' })
      .field('requestId', randomUUID())
      .field('version', '1')
      .field('paidAt', '2020-02-01T00:00:00Z')
      .field('method', 'cash')
      .attach('file', Buffer.from('invalid image'), 'proof.png')
      .expect(409);
  });

  it('exposes the same payment workflow on admin and parent details and filters before pagination', async () => {
    const f = await fixture();
    await f.invoice(f.children[0], '2020-02');
    // Keep the fixture dates deterministic while exercising the initial unpaid state.
    await db.manager.update(
      InvoiceEntity,
      { id: f.first.id },
      { dueDate: '2099-01-15' },
    );
    const adminBase = '/api/v1/invoices';
    const detail = async () => {
      const [admin, parent] = await Promise.all([
        api()
          .get(`${adminBase}/${f.first.id}`)
          .auth(f.operator, { type: 'bearer' })
          .expect(200),
        api()
          .get(`${base}/invoices/${f.first.id}`)
          .auth(f.mother.token, { type: 'bearer' })
          .expect(200),
      ]);
      expect(parent.body.paymentStatus).toBe(admin.body.paymentStatus);
      return admin.body;
    };
    const filtered = async (paymentStatus: string, expectedTotal: number) => {
      const [admin, parent] = await Promise.all([
        api()
          .get(adminBase)
          .query({ paymentStatus, studentId: f.children[0].id, limit: 1 })
          .auth(f.operator, { type: 'bearer' })
          .expect(200),
        api()
          .get(`${base}/invoices`)
          .query({ paymentStatus, studentId: f.children[0].id, limit: 1 })
          .auth(f.mother.token, { type: 'bearer' })
          .expect(200),
      ]);
      for (const response of [admin, parent]) {
        expect(response.body.meta.total).toBe(expectedTotal);
        if (expectedTotal) {
          expect(response.body.data[0]).toMatchObject({ paymentStatus });
          if (paymentStatus !== 'overdue')
            expect(response.body.data[0].id).toBe(f.first.id);
        }
      }
      const summary = await api()
        .get(`${adminBase}/summary`)
        .query({ studentId: f.children[0].id, paymentStatus })
        .auth(f.operator, { type: 'bearer' })
        .expect(200);
      expect(summary.body.paymentStatusCounts[paymentStatus]).toBe(
        expectedTotal,
      );
      expect(
        Object.values(summary.body.paymentStatusCounts).reduce(
          (total: number, value) => total + Number(value),
          0,
        ),
      ).toBe(summary.body.total);
    };
    expect(await detail()).toMatchObject({
      status: 'unpaid',
      paymentStatus: 'unpaid',
    });
    await filtered('unpaid', 1);
    const submitted = await f.submit().expect(201);
    expect(await detail()).toMatchObject({
      status: 'unpaid',
      paymentStatus: 'verifying',
    });
    await filtered('verifying', 1);
    await filtered('unpaid', 0);
    const history = await api()
      .get(`${adminBase}/${f.first.id}/payment-submissions`)
      .auth(f.operator, { type: 'bearer' })
      .expect(200);
    expect(history.body.data).toHaveLength(1);
    expect(history.body.data[0]).toMatchObject({
      id: submitted.body.id,
      invoiceId: f.first.id,
      status: 'pending',
    });
    expect(history.body.data[0]).not.toHaveProperty('proofKey');
    await api()
      .get(
        `${adminBase}/${f.first.id}/payment-submissions/${submitted.body.id}/proof`,
      )
      .auth(f.operator, { type: 'bearer' })
      .expect(200);
    await f
      .review(f.first, submitted.body.id, 'rejections')
      .send({ reason: 'Dana belum masuk' })
      .expect(201);
    expect(await detail()).toMatchObject({
      status: 'unpaid',
      paymentStatus: 'rejected',
    });
    await filtered('rejected', 1);
    await filtered('verifying', 0);
    await db.manager.update(
      InvoiceEntity,
      { id: f.first.id },
      { dueDate: '2020-01-15' },
    );
    expect(await detail()).toMatchObject({
      status: 'overdue',
      paymentStatus: 'rejected',
    });
    await filtered('rejected', 1);
    await filtered('overdue', 1);
    const resubmitted = await f.submit().expect(201);
    expect(await detail()).toMatchObject({
      status: 'overdue',
      paymentStatus: 'verifying',
    });
    await filtered('verifying', 1);
    await filtered('rejected', 0);
    await f.review(f.first, resubmitted.body.id).expect(201);
    const paid = await detail();
    expect(paid).toMatchObject({ status: 'paid', paymentStatus: 'paid' });
    expect(paid.payments).toHaveLength(1);
    await filtered('paid', 1);
    await filtered('verifying', 0);
    await api()
      .post(
        `${adminBase}/${f.first.id}/payments/${paid.payments[0].id}/reversals`,
      )
      .auth(f.operator, { type: 'bearer' })
      .send({ version: paid.version, reason: 'Koreksi pencatatan' })
      .expect(201);
    expect(await detail()).toMatchObject({
      status: 'overdue',
      paymentStatus: 'overdue',
    });
    await filtered('overdue', 2);
    await api()
      .get(`${adminBase}/${randomUUID()}/payment-submissions`)
      .auth(f.operator, { type: 'bearer' })
      .expect(404);
    await api()
      .get(adminBase)
      .query({ paymentStatus: 'approved' })
      .auth(f.operator, { type: 'bearer' })
      .expect(400);
  });

  it('isolates invoice proof history by tenant', async () => {
    const local = await fixture();
    const foreign = await fixture();
    await foreign.submit().expect(201);
    await api()
      .get(`/api/v1/invoices/${foreign.first.id}/payment-submissions`)
      .auth(local.operator, { type: 'bearer' })
      .expect(404);
    await api()
      .get('/api/v1/invoices')
      .query({ paymentStatus: 'verifying' })
      .auth(local.operator, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.meta.total).toBe(0));
  });

  it('requires a rejection reason, preserves rejected proofs and permits a new submission', async () => {
    const f = await fixture();
    const submitted = await f.submit().expect(201);
    await f
      .review(f.first, submitted.body.id, 'rejections')
      .send({})
      .expect(400);
    await f
      .review(f.first, submitted.body.id, 'rejections')
      .send({ reason: 'Transfer belum masuk' })
      .expect(201);
    await f.submit().expect(201);
    const history = await api()
      .get(`${base}/invoices/${f.first.id}/payment-submissions`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(history.body.data).toHaveLength(2);
    expect(
      history.body.data.some(
        (s: PaymentSubmissionResponseDto) =>
          s.reason === 'Transfer belum masuk',
      ),
    ).toBe(true);
  });

  it('cancels pending submissions when items change or an admin directly records payment', async () => {
    const f = await fixture();
    const first = await f.submit().expect(201);
    await api()
      .patch(`/api/v1/invoices/${f.first.id}/items`)
      .auth(f.operator, { type: 'bearer' })
      .send({
        version: 1,
        items: [
          {
            kind: 'tuition',
            description: 'New tuition',
            quantity: 1,
            unitAmount: 500000,
          },
        ],
      })
      .expect(200);
    expect(
      (
        await db.manager.findOneByOrFail(PaymentSubmissionEntity, {
          id: first.body.id,
        })
      ).status,
    ).toBe('cancelled');
    await f.review(f.first, first.body.id).expect(409);
    const second = await f.submit(f.second).expect(201);
    await api()
      .post(`/api/v1/invoices/${f.second.id}/payments`)
      .auth(f.operator, { type: 'bearer' })
      .send({
        requestId: randomUUID(),
        version: 1,
        paidAt: '2020-02-01T00:00:00Z',
        method: 'cash',
      })
      .expect(201);
    expect(
      (
        await db.manager.findOneByOrFail(PaymentSubmissionEntity, {
          id: second.body.id,
        })
      ).status,
    ).toBe('cancelled');
    await f.review(f.second, second.body.id).expect(409);
  });

  it('removes access immediately after the relation is revoked, including proof and history', async () => {
    const f = await fixture();
    const submitted = await f.submit().expect(201);
    await db.manager.update(
      StudentParentEntity,
      { parentId: f.mother.profile.id, studentId: f.children[0].id },
      { accessStatus: EntityStatus.Inactive },
    );
    for (const suffix of [
      '',
      '/pdf',
      '/payment-submissions',
      `/payment-submissions/${submitted.body.id}/proof`,
    ])
      await api()
        .get(`${base}/invoices/${f.first.id}${suffix}`)
        .auth(f.mother.token, { type: 'bearer' })
        .expect(404);
    await api()
      .get(`${base}/invoices`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.meta.total).toBe(1));
  });

  it('shows session material and notes only on authorized detail while keeping individual student notes private', async () => {
    const f = await fixture(),
      r = await createParentReportFixture(db, f);
    const list = await api()
      .get(`${base}/sessions?limit=1`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].children).toHaveLength(2);
    const detail = await api()
      .get(`${base}/sessions/${r.sessions[0].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(JSON.stringify(detail.body)).not.toContain('Other Child');
    expect(JSON.stringify(detail.body)).not.toContain('PRIVATE');
    expect(list.body.data[0]).not.toHaveProperty('topic');
    expect(list.body.data[0]).not.toHaveProperty('tutorNote');
    expect(detail.body).toMatchObject({
      topic: 'Aljabar',
      tutorNote: 'Latihan persamaan linear',
    });
    await db.manager.update(
      ClassSessionEntity,
      { id: r.sessions[0].id },
      { topic: null, tutorNote: null },
    );
    await api()
      .get(`${base}/sessions/${r.sessions[0].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ topic: null, tutorNote: null }),
      );
    await db.manager.update(
      StudentParentEntity,
      { parentId: f.mother.profile.id, studentId: f.children[0].id },
      { accessStatus: EntityStatus.Inactive },
    );
    await api()
      .get(`${base}/sessions/${r.sessions[0].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(body.children.map((c: { id: string }) => c.id)).toEqual([
          f.children[1].id,
        ]),
      );
    await api()
      .get(`${base}/sessions?studentId=${f.children[1].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.data[0].children).toHaveLength(1));
    await api()
      .get(`${base}/sessions/${randomUUID()}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(404);
    await api()
      .get(`${base}/sessions?from=2020-02-01&to=2020-01-01`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(400);
  });

  it('shows partial published reports and student-only PDFs, hides drafts, and preserves snapshot access after roster changes', async () => {
    const f = await fixture(),
      r = await createParentReportFixture(db, f);
    const path = `${base}/students/${f.children[0].id}/reports/${r.groupId}`;
    await api()
      .get(`${base}/reports?period=2020-01`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.data).toEqual([]));
    await r.publish(0);
    const list = await api()
      .get(`${base}/reports?period=2020-01&limit=1`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.data[0].status).toBe('partially_published');
    expect(list.body.data[0].required).toBe(2);
    const detail = await api()
      .get(path)
      .query({ period: '2020-01' })
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200);
    const text = JSON.stringify(detail.body);
    expect(text).not.toContain('Other Child');
    expect(text).not.toContain('Own Ben');
    expect(text).not.toContain('SECRET DRAFT');
    expect(text).toContain('NOTE FOR Own Alice');
    expect(detail.body.contributions[0].attendance.present).toBe(1);
    const pdf = await api()
      .get(path + '/pdf?period=2020-01')
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    const textInPdf = pdfText(pdf.body as Buffer);
    expect(textInPdf).toContain('Own Alice');
    expect(textInPdf).toMatch(
      /Sekolah:.*Kelompok Belajar:MathPeriode:Januari 2020Laporan Tentor 1/,
    );
    expect(textInPdf.indexOf('Januari 2020')).toBe(
      textInPdf.indexOf('Periode:Januari 2020') + 'Periode:'.length,
    );
    expect(textInPdf).not.toContain('Other Child');
    expect(textInPdf).not.toContain('Own Ben');
    expect(textInPdf).not.toContain('SECRET DRAFT');
    await api()
      .get(
        `${base}/students/${f.children[2].id}/reports/${r.groupId}?period=2020-01`,
      )
      .auth(f.mother.token, { type: 'bearer' })
      .expect(404);
    await r.publish(1);
    await db.manager.delete(ClassSessionStudentEntity, {
      studentId: f.children[0].id,
    });
    await api()
      .get(path + '?period=2020-01')
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('published'));
    await api()
      .get(`${base}/reports?period=2020-01&studentId=${f.children[0].id}`)
      .auth(f.mother.token, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) => expect(body.data).toHaveLength(1));
  });

  it('lists published reports across periods by default and supports a month filter', async () => {
    const f = await fixture();
    const reports = await createParentReportFixture(db, f);
    await reports.publish(0);
    await reports.publish(0, '2020-02');

    const studentId = f.children[0].id;
    const auth = { type: 'bearer' } as const;
    const allPeriods = await api()
      .get(`${base}/reports`)
      .query({ studentId })
      .auth(f.mother.token, auth)
      .expect(200);
    expect(allPeriods.body.meta.total).toBe(2);
    expect(allPeriods.body.data).toMatchObject([
      { studentId, period: '2020-02', status: 'published', required: 1 },
      {
        studentId,
        period: '2020-01',
        status: 'partially_published',
        required: 2,
      },
    ]);

    const filtered = await api()
      .get(`${base}/reports`)
      .query({ studentId, period: '2020-01' })
      .auth(f.mother.token, auth)
      .expect(200);
    expect(filtered.body.meta.total).toBe(1);
    expect(filtered.body.data).toMatchObject([
      { studentId, period: '2020-01' },
    ]);
  });
});
