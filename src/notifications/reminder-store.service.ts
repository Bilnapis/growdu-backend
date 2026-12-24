import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, In } from 'typeorm';
import { TutorEntity } from '../tutors/entities/tutor.entity.js';
import { ClassSessionEntity } from '../class-sessions/entities/class-session.entity.js';
import { NotificationEntity } from './entities/notification.entity.js';
import {
  NotificationDeliveryEntity,
  type DeliveryStatus,
} from './entities/notification-delivery.entity.js';
import { PushSubscriptionEntity } from './entities/push-subscription.entity.js';
import {
  queueNotifications,
  retryNotificationDeadlock,
} from './notification-queue.js';
import { ParentNotificationsService } from './parent-notifications.service.js';
import {
  reminderDue,
  reminderKey,
  sessionStart,
  sessionWindow,
} from './reminder-rules.js';

interface ReminderCandidate {
  id: string;
  tenantId: string;
  userId: string;
  seriesId: string;
  occurrenceDate: string;
  tutorId: string;
  sessionDate: string;
  startTime: string;
  studyGroupName: string;
  roomName: string | null;
}

@Injectable()
export class ReminderStore {
  constructor(
    private readonly db: DataSource,
    private readonly parents: ParentNotificationsService,
  ) {}

  async generate(now: number, pushEnabled: boolean) {
    let cursor = '';
    for (;;) {
      const sessions = await this.db
        .getRepository(ClassSessionEntity)
        .createQueryBuilder('s')
        .innerJoin(
          'tutors',
          't',
          't.id=s.tutor_id AND t.tenant_id=s.tenant_id AND t.status=:active',
          { active: 'active' },
        )
        .innerJoin(
          'users',
          'u',
          'u.id=t.user_id AND u.tenant_id=s.tenant_id AND u.status=:active AND u.role=:role',
          { active: 'active', role: 'tutor' },
        )
        .innerJoin(
          'tenants',
          'tenant',
          'tenant.id=s.tenant_id AND tenant.status=:active',
          { active: 'active' },
        )
        .leftJoin('rooms', 'r', 'r.id=s.room_id AND r.tenant_id=s.tenant_id')
        .select([
          's.id AS id',
          's.tenant_id AS tenantId',
          'u.id AS userId',
          's.series_id AS seriesId',
          "DATE_FORMAT(s.occurrence_date,'%Y-%m-%d') AS occurrenceDate",
          's.tutor_id AS tutorId',
          "DATE_FORMAT(s.session_date,'%Y-%m-%d') AS sessionDate",
          's.start_time AS startTime',
          's.study_group_name AS studyGroupName',
          'r.name AS roomName',
        ])
        .where(
          "s.status='scheduled' AND s.session_date BETWEEN :fromDate AND :toDate",
          sessionWindow(now),
        )
        .andWhere('(s.session_date>:fromDate OR s.start_time>:fromTime)')
        .andWhere('(s.session_date<:toDate OR s.start_time<=:toTime)')
        .andWhere('s.id>:cursor', { cursor })
        .orderBy('s.id', 'ASC')
        .limit(100)
        .getRawMany<ReminderCandidate>();
      if (!sessions.length) break;
      cursor = sessions[sessions.length - 1].id;
      const reminders = sessions
        .filter((s) => reminderDue(sessionStart(s), now))
        .map((s) => ({
          tenantId: s.tenantId,
          userId: s.userId,
          eventKey: reminderKey(s, s.userId),
          type: 'session_reminder',
          title: 'Pengingat jadwal mengajar',
          body: `Kelas ${s.studyGroupName} dimulai pukul ${s.startTime.slice(0, 5)} WIB.${s.roomName ? ' Ruang: ' + s.roomName + '.' : ''}`,
          seriesId: s.seriesId,
          occurrenceDate: s.occurrenceDate,
          tutorId: s.tutorId,
          scheduledStart: sessionStart(s),
        }));
      if (!reminders.length) continue;
      await retryNotificationDeadlock(() =>
        this.db.transaction((m) =>
          queueNotifications(m, reminders, now, pushEnabled),
        ),
      );
      if (sessions.length < 100) break;
    }
  }

  async claim(now: number, parentOnly?: boolean) {
    // A single UPDATE acquires row locks and rechecks the predicate after waiting.
    // This also works on XAMPP/MariaDB versions without SKIP LOCKED support.
    const claimToken = randomUUID();
    const scope =
      parentOnly === undefined
        ? ''
        : `AND EXISTS (
      SELECT 1 FROM notifications n WHERE n.id=notification_deliveries.notification_id
      AND n.parent_target IS ${parentOnly ? 'NOT ' : ''}NULL
    )`;
    return this.db.transaction(async (m) => {
      await m.query(
        `UPDATE notification_deliveries
        SET status='processing', attempts=attempts+1, lease_until=?, claim_token=?
        WHERE ((status='pending' AND available_at<=?) OR (status='processing' AND lease_until<=?))
        ${scope}
        ORDER BY available_at ASC, id ASC LIMIT 5`,
        [now + 120_000, claimToken, now, now],
      );
      return m.findBy(NotificationDeliveryEntity, { claimToken });
    });
  }

  async context(delivery: NotificationDeliveryEntity, now: number) {
    const notification = await this.db.manager.findOneBy(NotificationEntity, {
      id: delivery.notificationId,
    });
    const expiresAt =
      notification?.pushExpiresAt ?? notification?.scheduledStart;
    if (
      !notification ||
      expiresAt == null ||
      expiresAt <= now ||
      delivery.attempts > 3
    )
      return null;
    const parent = notification.parentTarget !== null;
    if (!parent && !reminderDue(expiresAt, now)) return null;
    const query = this.db
      .getRepository(PushSubscriptionEntity)
      .createQueryBuilder('p')
      .addSelect(['p.endpoint', 'p.p256dh', 'p.auth'])
      .innerJoin(
        'auth_sessions',
        'a',
        'a.id=p.auth_session_id AND a.user_id=p.user_id AND a.revoked_at IS NULL AND a.expires_at>:now',
        { now: new Date(now) },
      )
      .innerJoin(
        'users',
        'u',
        "u.id=p.user_id AND u.tenant_id=p.tenant_id AND u.status='active' AND u.role=:role",
        { role: parent ? 'parent' : 'tutor' },
      )
      .innerJoin(
        'tenants',
        'tenant',
        "tenant.id=p.tenant_id AND tenant.status='active'",
      )
      .where(
        'p.id=:id AND p.user_id=:userId AND p.tenant_id=:tenantId AND p.active=1',
        {
          id: delivery.subscriptionId,
          userId: notification.userId,
          tenantId: notification.tenantId,
        },
      )
      .andWhere('(p.expiration_time IS NULL OR p.expiration_time>:now)', {
        now: new Date(now),
      });
    if (!parent)
      query.innerJoin(
        TutorEntity,
        't',
        "t.id=:tutorId AND t.tenant_id=p.tenant_id AND t.user_id=p.user_id AND t.status='active'",
        { tutorId: notification.tutorId },
      );
    const subscription = await query.getOne();
    if (!subscription) return null;
    if (parent)
      return (await this.parents.targetUrl(notification, true))
        ? { notification, subscription }
        : null;
    if (
      !notification.seriesId ||
      !notification.occurrenceDate ||
      !notification.tutorId
    )
      return null;
    const session = await this.db.manager.findOneBy(ClassSessionEntity, {
      tenantId: notification.tenantId,
      seriesId: notification.seriesId,
      occurrenceDate: notification.occurrenceDate,
      tutorId: notification.tutorId,
      status: 'scheduled',
    });
    if (!session || sessionStart(session) !== notification.scheduledStart)
      return null;
    return { notification, subscription };
  }

  async finish(
    delivery: NotificationDeliveryEntity,
    status: DeliveryStatus,
    code: number | null = null,
    next?: number,
  ) {
    const result = await this.db.manager.update(
      NotificationDeliveryEntity,
      { id: delivery.id, claimToken: delivery.claimToken ?? '' },
      {
        status,
        lastStatusCode: code,
        availableAt: next ?? delivery.availableAt,
        leaseUntil: 0,
        claimToken: null,
      },
    );
    if (result.affected && (code === 404 || code === 410))
      await this.db.manager.update(
        PushSubscriptionEntity,
        { id: delivery.subscriptionId },
        { active: false },
      );
  }

  async cleanup(now: number) {
    // Bound retention work; a cascade also removes the associated deliveries.
    const expired = await this.db
      .getRepository(NotificationEntity)
      .createQueryBuilder('n')
      .select(['n.id'])
      .where(
        'n.created_at<:cutoff AND COALESCE(n.push_expires_at,n.scheduled_start)<:now',
        {
          cutoff: new Date(now - 90 * 86_400_000),
          now,
        },
      )
      .orderBy('n.created_at', 'ASC')
      .take(500)
      .getMany();
    if (expired.length)
      await this.db.manager.delete(NotificationEntity, {
        id: In(expired.map((n) => n.id)),
      });
  }
}
