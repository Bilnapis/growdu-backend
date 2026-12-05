import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, In } from 'typeorm';
import { ClassSessionEntity } from '../class-sessions/entities/class-session.entity.js';
import { NotificationEntity } from './entities/notification.entity.js';
import {
  NotificationDeliveryEntity,
  type DeliveryStatus,
} from './entities/notification-delivery.entity.js';
import { PushSubscriptionEntity } from './entities/push-subscription.entity.js';
import { reminderDue, reminderKey, sessionStart } from './reminder-rules.js';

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
  constructor(private readonly db: DataSource) {}

  async generate(now: number, pushEnabled: boolean) {
    const local = (value: number) =>
      new Date(value + 7 * 3_600_000).toISOString();
    const from = local(now),
      to = local(now + 3_600_000);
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
          { fromDate: from.slice(0, 10), toDate: to.slice(0, 10) },
        )
        .andWhere('(s.session_date>:fromDate OR s.start_time>:fromTime)', {
          fromDate: from.slice(0, 10),
          fromTime: from.slice(11, 19),
        })
        .andWhere('(s.session_date<:toDate OR s.start_time<=:toTime)', {
          toDate: to.slice(0, 10),
          toTime: to.slice(11, 19),
        })
        .andWhere('s.id>:cursor', { cursor })
        .orderBy('s.id', 'ASC')
        .limit(100)
        .getRawMany<ReminderCandidate>();
      if (!sessions.length) break;
      cursor = sessions[sessions.length - 1].id;
      const reminders = sessions
        .filter((s) => reminderDue(sessionStart(s), now))
        .map((s) => ({
          id: randomUUID(),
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
          createdAt: new Date(now),
          readAt: null,
        }));
      if (!reminders.length) continue;
      await this.db.transaction(async (m) => {
        await m
          .createQueryBuilder()
          .insert()
          .into(NotificationEntity)
          .values(reminders)
          .orIgnore()
          .execute();
        if (!pushEnabled) return;
        const notifications = await m.findBy(NotificationEntity, {
          eventKey: In(reminders.map((n) => n.eventKey)),
        });
        const subscriptions = await m
          .getRepository(PushSubscriptionEntity)
          .createQueryBuilder('p')
          .innerJoin(
            'auth_sessions',
            'a',
            'a.id=p.auth_session_id AND a.user_id=p.user_id AND a.revoked_at IS NULL AND a.expires_at>:now',
            { now: new Date(now) },
          )
          .where('p.active=1 AND p.user_id IN (:...users)', {
            users: reminders.map((n) => n.userId),
          })
          .andWhere('(p.expiration_time IS NULL OR p.expiration_time>:now)', {
            now: new Date(now),
          })
          .getMany();
        const deliveries = notifications.flatMap((n) =>
          subscriptions
            .filter((s) => s.userId === n.userId && s.tenantId === n.tenantId)
            .map((s) => ({
              id: randomUUID(),
              notificationId: n.id,
              subscriptionId: s.id,
              status: 'pending' as const,
              attempts: 0,
              availableAt: now,
              leaseUntil: 0,
              claimToken: null,
              lastStatusCode: null,
            })),
        );
        if (deliveries.length)
          await m
            .createQueryBuilder()
            .insert()
            .into(NotificationDeliveryEntity)
            .values(deliveries)
            .orIgnore()
            .execute();
      });
      if (sessions.length < 100) break;
    }
  }

  async claim(now: number) {
    // A single UPDATE acquires row locks and rechecks the predicate after waiting.
    // This also works on XAMPP/MariaDB versions without SKIP LOCKED support.
    const claimToken = randomUUID();
    return this.db.transaction(async (m) => {
      await m.query(
        `UPDATE notification_deliveries
        SET status='processing', attempts=attempts+1, lease_until=?, claim_token=?
        WHERE (status='pending' AND available_at<=?) OR (status='processing' AND lease_until<=?)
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
    if (
      !notification ||
      !reminderDue(notification.scheduledStart, now) ||
      delivery.attempts > 3
    )
      return null;
    const subscription = await this.db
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
        "u.id=p.user_id AND u.tenant_id=p.tenant_id AND u.status='active' AND u.role='tutor'",
      )
      .innerJoin(
        'tenants',
        'tenant',
        "tenant.id=p.tenant_id AND tenant.status='active'",
      )
      .innerJoin(
        'tutors',
        't',
        "t.user_id=p.user_id AND t.tenant_id=p.tenant_id AND t.id=:tutorId AND t.status='active'",
        { tutorId: notification.tutorId },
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
      })
      .getOne();
    if (!subscription) return null;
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
    await this.db.manager.update(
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
    if (code === 404 || code === 410)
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
      .where('n.created_at<:cutoff AND n.scheduled_start<:now', {
        cutoff: new Date(now - 90 * 86_400_000),
        now,
      })
      .orderBy('n.created_at', 'ASC')
      .take(500)
      .getMany();
    if (expired.length)
      await this.db.manager.delete(NotificationEntity, {
        id: In(expired.map((n) => n.id)),
      });
  }
}
