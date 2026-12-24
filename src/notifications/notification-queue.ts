import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { type EntityManager, In, QueryFailedError } from 'typeorm';
import { NotificationDeliveryEntity } from './entities/notification-delivery.entity.js';
import { NotificationEntity } from './entities/notification.entity.js';
import { PushSubscriptionEntity } from './entities/push-subscription.entity.js';

export type NewNotification = Pick<
  NotificationEntity,
  'eventKey' | 'tenantId' | 'userId' | 'type' | 'title' | 'body'
> &
  Partial<
    Pick<
      NotificationEntity,
      | 'seriesId'
      | 'occurrenceDate'
      | 'tutorId'
      | 'scheduledStart'
      | 'parentTarget'
      | 'pushExpiresAt'
    >
  >;

export async function retryNotificationDeadlock<T>(
  transaction: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      const cause: unknown =
        error instanceof QueryFailedError ? error.driverError : null;
      if (
        attempt >= 2 ||
        !cause ||
        typeof cause !== 'object' ||
        !('code' in cause) ||
        cause.code !== 'ER_LOCK_DEADLOCK'
      )
        throw error;
      await setTimeout((attempt + 1) * 25);
    }
  }
}

export async function queueNotifications(
  manager: EntityManager,
  reminders: NewNotification[],
  now: number,
  pushEnabled: boolean,
): Promise<void> {
  if (!reminders.length) return;
  await manager
    .createQueryBuilder()
    .insert()
    .into(NotificationEntity)
    .values(
      [...reminders]
        .sort((a, b) => a.eventKey.localeCompare(b.eventKey))
        .map((n) => ({
          ...n,
          id: randomUUID(),
          createdAt: new Date(now),
        })),
    )
    .orIgnore()
    .execute();
  if (!pushEnabled) return;
  const notifications = await manager.findBy(NotificationEntity, {
    eventKey: In(reminders.map((n) => n.eventKey)),
  });
  const subscriptions = await manager
    .getRepository(PushSubscriptionEntity)
    .createQueryBuilder('p')
    .innerJoin(
      'auth_sessions',
      'a',
      'a.id=p.auth_session_id AND a.user_id=p.user_id AND a.revoked_at IS NULL AND a.expires_at>:now',
      { now: new Date(now) },
    )
    .where('p.active=1 AND p.user_id IN (:...users)', {
      users: [...new Set(reminders.map((n) => n.userId))],
    })
    .andWhere('(p.expiration_time IS NULL OR p.expiration_time>:now)')
    .getMany();
  const byUser = new Map<string, PushSubscriptionEntity[]>();
  for (const subscription of subscriptions) {
    const list = byUser.get(subscription.userId);
    if (list) list.push(subscription);
    else byUser.set(subscription.userId, [subscription]);
  }
  const deliveries = notifications.flatMap((n) =>
    (byUser.get(n.userId) ?? [])
      .filter((s) => s.tenantId === n.tenantId)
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
    await manager
      .createQueryBuilder()
      .insert()
      .into(NotificationDeliveryEntity)
      .values(deliveries)
      .orIgnore()
      .execute();
}
