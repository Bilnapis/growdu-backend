import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { ClassSessionEntity } from '../class-sessions/entities/class-session.entity.js';
import { jakartaDate, shiftCalendarDate } from '../common/jakarta-date.js';
import notificationsConfig from '../config/notifications.config.js';
import { InvoiceEntity } from '../invoices/entities/invoice.entity.js';
import { selectInvoicePaymentStatus } from '../invoices/invoice-payment-status.js';
import {
  LearningReportEntity,
  LearningReportRevisionEntity,
} from '../learning-reports/entities/learning-report.entity.js';
import { StudentParentEntity } from '../students/entities/student-parent.entity.js';
import type {
  NotificationEntity,
  ParentNotificationTarget,
} from './entities/notification.entity.js';
import {
  type NewNotification,
  queueNotifications,
  retryNotificationDeadlock,
} from './notification-queue.js';
import {
  notificationEventKey,
  sessionStart,
  sessionWindow,
} from './reminder-rules.js';

type Recipient = { tenantId: string; userId: string };
type ResourceRecipient = Recipient & { resourceId: string };

const invoiceStages = [
  {
    offset: 3,
    type: 'parent_invoice_upcoming',
    title: 'Invoice SPP segera jatuh tempo',
  },
  {
    offset: 0,
    type: 'parent_invoice_due',
    title: 'Invoice SPP jatuh tempo hari ini',
  },
  {
    offset: -1,
    type: 'parent_invoice_overdue',
    title: 'Invoice SPP melewati jatuh tempo',
  },
] as const;

@Injectable()
export class ParentNotificationsService {
  constructor(
    private readonly db: DataSource,
    @Inject(notificationsConfig.KEY)
    private readonly config: ConfigType<typeof notificationsConfig>,
  ) {}

  async generateClasses(now: number) {
    let cursor = '';
    for (;;) {
      const sessions = await this.db
        .getRepository(ClassSessionEntity)
        .createQueryBuilder('s')
        .select([
          's.id',
          's.seriesId',
          's.occurrenceDate',
          's.sessionDate',
          's.startTime',
        ])
        .where(
          "s.status='scheduled' AND s.session_date BETWEEN :fromDate AND :toDate",
          sessionWindow(now),
        )
        .andWhere('(s.session_date>:fromDate OR s.start_time>:fromTime)')
        .andWhere('(s.session_date<:toDate OR s.start_time<=:toTime)')
        .andWhere('s.id>:cursor', { cursor })
        .orderBy('s.id')
        .take(100)
        .getMany();
      if (!sessions.length) return;
      cursor = sessions[sessions.length - 1].id;
      const parents = await this.recipients(this.db.manager)
        .innerJoin('class_session_students', 'r', 'r.student_id=sp.student_id')
        .innerJoin(
          ClassSessionEntity,
          's',
          's.id=r.session_id AND s.tenant_id=sp.tenant_id',
        )
        .andWhere('s.id IN (:...ids)', { ids: sessions.map((s) => s.id) })
        .addSelect('s.id', 'resourceId')
        .distinct()
        .getRawMany<ResourceRecipient>();
      const byId = new Map(sessions.map((s) => [s.id, s]));
      const items = parents.flatMap((parent) => {
        const session = byId.get(parent.resourceId);
        if (!session) return [];
        const expiresAt = sessionStart(session);
        return [
          this.notification(
            parent,
            'parent_session_reminder',
            'Kelas akan dimulai',
            'Buka GrowDu untuk melihat jadwal kelas.',
            {
              kind: 'session',
              seriesId: session.seriesId,
              occurrenceDate: session.occurrenceDate,
            },
            expiresAt,
            [session.seriesId, session.occurrenceDate, expiresAt],
          ),
        ];
      });
      await retryNotificationDeadlock(() =>
        this.db.transaction((m) =>
          queueNotifications(m, items, now, this.config.parentPushEnabled),
        ),
      );
      if (sessions.length < 100) return;
    }
  }

  async generateInvoices(now: number) {
    const today = jakartaDate(new Date(now));
    if (now < Date.parse(`${today}T09:00:00+07:00`)) return;
    const expiresAt = Date.parse(
      `${shiftCalendarDate(today, 1)}T00:00:00+07:00`,
    );
    const stages = new Map(
      invoiceStages.map((stage) => [
        shiftCalendarDate(today, stage.offset),
        stage,
      ]),
    );
    let cursor = '';
    for (;;) {
      const invoices = await this.payableInvoices()
        .select(['i.id', 'i.dueDate'])
        .andWhere('i.due_date IN (:...dates)', { dates: [...stages.keys()] })
        .andWhere('i.id>:cursor', { cursor })
        .orderBy('i.id')
        .limit(100)
        .getMany();
      if (!invoices.length) return;
      cursor = invoices[invoices.length - 1].id;
      const parents = await this.recipients(this.db.manager)
        .innerJoin(
          InvoiceEntity,
          'i',
          'i.student_id=sp.student_id AND i.tenant_id=sp.tenant_id',
        )
        .andWhere('i.id IN (:...ids)', { ids: invoices.map((i) => i.id) })
        .addSelect('i.id', 'resourceId')
        .getRawMany<ResourceRecipient>();
      const byId = new Map(invoices.map((i) => [i.id, i]));
      const items = parents.flatMap((parent) => {
        const invoice = byId.get(parent.resourceId);
        const stage = invoice && stages.get(invoice.dueDate);
        if (!invoice || !stage) return [];
        return [
          this.notification(
            parent,
            stage.type,
            stage.title,
            'Buka GrowDu untuk melihat tagihan SPP.',
            {
              kind: 'invoice',
              invoiceId: invoice.id,
              dueDate: invoice.dueDate,
            },
            expiresAt,
            [invoice.id],
          ),
        ];
      });
      await retryNotificationDeadlock(() =>
        this.db.transaction((m) =>
          queueNotifications(m, items, now, this.config.parentPushEnabled),
        ),
      );
      if (invoices.length < 100) return;
    }
  }

  async reportPublished(
    manager: EntityManager,
    report: LearningReportEntity,
    revision: LearningReportRevisionEntity,
  ) {
    if (
      !this.config.parentEnabled ||
      !revision.snapshot ||
      !revision.publishedAt
    )
      return;
    const studentIds = new Set(
      revision.snapshot.sessions.flatMap((session) =>
        session.students.map((student) => student.id),
      ),
    );
    if (!studentIds.size) return;
    const earlier = manager
      .getRepository(LearningReportRevisionEntity)
      .createQueryBuilder('rev')
      .innerJoin(LearningReportEntity, 'r', 'r.id=rev.report_id')
      .select('1')
      .where(
        'r.tenant_id=sp.tenant_id AND r.study_group_id=:groupId AND r.period=:period',
        {
          groupId: report.studyGroupId,
          period: report.period,
        },
      )
      .andWhere('rev.published_at IS NOT NULL AND rev.id<>:revisionId', {
        revisionId: revision.id,
      })
      .andWhere(
        "JSON_CONTAINS(JSON_EXTRACT(rev.snapshot,'$.sessions[*].students[*].id'),JSON_QUOTE(sp.student_id))",
      );
    const parents = await this.recipients(manager)
      .andWhere('sp.tenant_id=:tenantId AND sp.student_id IN (:...ids)', {
        tenantId: report.tenantId,
        ids: [...studentIds],
      })
      .andWhere(`NOT EXISTS (${earlier.getQuery()})`, earlier.getParameters())
      .addSelect('sp.student_id', 'resourceId')
      .getRawMany<ResourceRecipient>();
    const now = revision.publishedAt.getTime();
    const items = parents.map((parent) =>
      this.notification(
        parent,
        'parent_report_published',
        'Laporan perkembangan tersedia',
        'Buka GrowDu untuk melihat laporan belajar.',
        {
          kind: 'report',
          studentId: parent.resourceId,
          groupId: report.studyGroupId,
          period: report.period,
        },
        now + 86_400_000,
        [parent.resourceId, report.studyGroupId, report.period],
      ),
    );
    await queueNotifications(
      manager,
      items,
      now,
      this.config.parentPushEnabled,
    );
  }

  async targetUrl(
    notification: NotificationEntity,
    forDelivery = false,
  ): Promise<string | null> {
    const target = notification.parentTarget;
    if (!target) return null;
    const access = this.recipients(this.db.manager).andWhere(
      'sp.tenant_id=:tenantId AND u.id=:userId',
      {
        tenantId: notification.tenantId,
        userId: notification.userId,
      },
    );
    if (target.kind === 'session') {
      const session = await this.db
        .getRepository(ClassSessionEntity)
        .createQueryBuilder('s')
        .where(
          's.tenant_id=:tenantId AND s.series_id=:seriesId AND s.occurrence_date=:occurrenceDate',
          {
            tenantId: notification.tenantId,
            seriesId: target.seriesId,
            occurrenceDate: target.occurrenceDate,
          },
        )
        .andWhere(
          forDelivery ? "s.status='scheduled'" : "s.status<>'cancelled'",
        )
        .andWhere(
          `EXISTS (${access
            .innerJoin(
              'class_session_students',
              'r',
              'r.student_id=sp.student_id AND r.session_id=s.id',
            )
            .getQuery()})`,
        )
        .setParameters(access.getParameters())
        .getOne();
      if (
        !session ||
        (forDelivery && sessionStart(session) !== notification.pushExpiresAt)
      )
        return null;
      return `/parent/sessions/${session.id}`;
    }
    if (target.kind === 'invoice') {
      const invoices = forDelivery
        ? this.payableInvoices()
        : this.db.getRepository(InvoiceEntity).createQueryBuilder('i');
      if (forDelivery)
        invoices.andWhere('i.due_date=:dueDate', { dueDate: target.dueDate });
      const allowed = await invoices
        .andWhere('i.id=:invoiceId AND i.tenant_id=:tenantId', {
          invoiceId: target.invoiceId,
          tenantId: notification.tenantId,
        })
        .andWhere(
          `EXISTS (${access.andWhere('sp.student_id=i.student_id').getQuery()})`,
        )
        .setParameters(access.getParameters())
        .getExists();
      return allowed ? `/parent/invoices/${target.invoiceId}` : null;
    }
    const allowed = await access
      .innerJoin(
        LearningReportEntity,
        'r',
        'r.tenant_id=sp.tenant_id AND r.study_group_id=:groupId AND r.period=:period',
        {
          groupId: target.groupId,
          period: target.period,
        },
      )
      .innerJoin(
        LearningReportRevisionEntity,
        'rev',
        'rev.id=r.published_revision_id AND rev.published_at IS NOT NULL',
      )
      .andWhere('sp.student_id=:studentId', { studentId: target.studentId })
      .andWhere(
        "JSON_CONTAINS(JSON_EXTRACT(rev.snapshot,'$.sessions[*].students[*].id'),JSON_QUOTE(:studentId))",
      )
      .getExists();
    return allowed
      ? `/parent/reports/${target.studentId}/${target.groupId}?period=${target.period}`
      : null;
  }

  private payableInvoices() {
    const query = this.db.getRepository(InvoiceEntity).createQueryBuilder('i');
    return query
      .where('i.paid_at IS NULL')
      .andWhere(
        `(${selectInvoicePaymentStatus(query, 'i')}) IN ('unpaid','overdue','rejected')`,
      );
  }

  private recipients(manager: EntityManager) {
    return manager
      .getRepository(StudentParentEntity)
      .createQueryBuilder('sp')
      .select('sp.tenant_id', 'tenantId')
      .addSelect('u.id', 'userId')
      .innerJoin(
        'students',
        'student',
        'student.id=sp.student_id AND student.tenant_id=sp.tenant_id',
      )
      .innerJoin(
        'parents',
        'p',
        "p.id=sp.parent_id AND p.tenant_id=sp.tenant_id AND p.status='active'",
      )
      .innerJoin(
        'users',
        'u',
        "u.id=p.user_id AND u.tenant_id=sp.tenant_id AND u.status='active' AND u.role='parent'",
      )
      .innerJoin(
        'tenants',
        'tenant',
        "tenant.id=sp.tenant_id AND tenant.status='active'",
      )
      .where("sp.access_status='active'");
  }

  private notification(
    parent: Recipient,
    type: string,
    title: string,
    body: string,
    target: ParentNotificationTarget,
    expiresAt: number,
    identity: (string | number)[],
  ): NewNotification {
    const { tenantId, userId } = parent;
    return {
      tenantId,
      userId,
      type,
      title,
      body,
      parentTarget: target,
      pushExpiresAt: expiresAt,
      eventKey: notificationEventKey([tenantId, type, userId, ...identity]),
    };
  }
}
