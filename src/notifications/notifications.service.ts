import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { createHash, ECDH } from 'node:crypto';
import { DataSource, IsNull, Not } from 'typeorm';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type.js';
import { ClassSessionEntity } from '../class-sessions/entities/class-session.entity.js';
import { TutorEntity } from '../tutors/entities/tutor.entity.js';
import { createPaginationMeta } from '../common/dto/pagination-query.dto.js';
import notificationsConfig from '../config/notifications.config.js';
import type {
  NotificationQueryDto,
  PushSubscriptionDto,
} from './dto/notification-input.dto.js';
import type { NotificationResponseDto } from './dto/notification-response.dto.js';
import { NotificationEntity } from './entities/notification.entity.js';
import { PushSubscriptionEntity } from './entities/push-subscription.entity.js';
import { PushSender } from './push-sender.service.js';
import { UserRole } from '../users/entities/user.entity.js';
import { ParentNotificationsService } from './parent-notifications.service.js';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DataSource,
    @Inject(notificationsConfig.KEY)
    private readonly config: ConfigType<typeof notificationsConfig>,
    private readonly sender: PushSender,
    private readonly parents: ParentNotificationsService,
  ) {}

  configuration(user: AuthenticatedUser) {
    const parent = user.role === UserRole.Parent;
    const enabled = parent ? this.config.parentEnabled : this.config.enabled;
    const pushEnabled =
      enabled &&
      (parent ? this.config.parentPushEnabled : this.config.pushEnabled);
    return {
      enabled,
      pushEnabled,
      publicKey: pushEnabled ? this.config.publicKey : null,
    };
  }

  async list(user: AuthenticatedUser, query: NotificationQueryDto) {
    const qb = this.db
      .getRepository(NotificationEntity)
      .createQueryBuilder('n')
      .where('n.tenant_id=:tenantId AND n.user_id=:userId', {
        tenantId: user.tenantId,
        userId: user.id,
      })
      .andWhere(
        `n.parent_target IS ${user.role === UserRole.Parent ? 'NOT ' : ''}NULL`,
      );
    if (query.unreadOnly === 'true') qb.andWhere('n.read_at IS NULL');
    const [rows, total] = await qb
      .orderBy('n.created_at', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();
    return {
      data: rows.map(notificationResponse),
      meta: createPaginationMeta(query.page, query.limit, total),
    };
  }

  async unreadCount(user: AuthenticatedUser) {
    return {
      count: await this.db.manager.countBy(NotificationEntity, {
        tenantId: user.tenantId,
        userId: user.id,
        parentTarget: this.targetScope(user),
        readAt: IsNull(),
      }),
    };
  }

  async detail(user: AuthenticatedUser, id: string) {
    const n = await this.requireNotification(user, id);
    if (n.parentTarget)
      return {
        ...notificationResponse(n),
        targetUrl: await this.parents.targetUrl(n),
      };
    if (!n.tutorId || !n.seriesId || !n.occurrenceDate)
      return { ...notificationResponse(n), targetUrl: null };
    const tutor = await this.db.manager.findOneBy(TutorEntity, {
      id: n.tutorId,
      tenantId: user.tenantId,
      userId: user.id,
    });
    const session = tutor
      ? await this.db.manager.findOneBy(ClassSessionEntity, {
          tenantId: user.tenantId,
          tutorId: tutor.id,
          seriesId: n.seriesId,
          occurrenceDate: n.occurrenceDate,
        })
      : null;
    const targetUrl = session
      ? `/tutor/sessions?date=${session.sessionDate}&sessionId=${session.id}`
      : null;
    return { ...notificationResponse(n), targetUrl };
  }

  async markRead(user: AuthenticatedUser, id: string) {
    await this.requireNotification(user, id);
    await this.db.manager.update(
      NotificationEntity,
      { id, tenantId: user.tenantId, userId: user.id, readAt: IsNull() },
      { readAt: new Date() },
    );
  }

  async markAllRead(user: AuthenticatedUser) {
    await this.db
      .getRepository(NotificationEntity)
      .createQueryBuilder()
      .update()
      .set({ readAt: new Date() })
      .where(
        'tenant_id=:tenantId AND user_id=:userId AND read_at IS NULL AND created_at<=:now',
        { tenantId: user.tenantId, userId: user.id, now: new Date() },
      )
      .andWhere(
        `parent_target IS ${user.role === UserRole.Parent ? 'NOT ' : ''}NULL`,
      )
      .execute();
  }

  async subscribe(user: AuthenticatedUser, dto: PushSubscriptionDto) {
    this.requirePush(user);
    this.sender.validateEndpoint(dto.endpoint);
    try {
      const key = ECDH.convertKey(
        Buffer.from(dto.keys.p256dh, 'base64url'),
        'prime256v1',
        undefined,
        undefined,
        'uncompressed',
      );
      if (
        key.length !== 65 ||
        Buffer.from(dto.keys.auth, 'base64url').length !== 16
      )
        throw new Error('Invalid keys');
    } catch {
      throw new BadRequestException(
        'Pengaturan notifikasi tidak valid. Aktifkan ulang notifikasi.',
      );
    }
    if (dto.expirationTime && dto.expirationTime <= Date.now())
      throw new BadRequestException('Pengaturan notifikasi telah kedaluwarsa.');
    const endpointHash = createHash('sha256')
      .update(dto.endpoint)
      .digest('hex');
    return this.db.transaction(async (m) => {
      // Lock the current auth session to serialize concurrent registrations by this device.
      await m.query(
        'SELECT id FROM auth_sessions WHERE id=? AND user_id=? FOR UPDATE',
        [user.sessionId, user.id],
      );
      const previous = await m.findOneBy(PushSubscriptionEntity, {
        endpointHash,
      });
      if (
        previous &&
        (previous.userId !== user.id || previous.tenantId !== user.tenantId)
      )
        throw new ConflictException(
          'Perangkat masih terhubung ke akun lain. Aktifkan ulang notifikasi.',
        );
      const subscription = m.create(PushSubscriptionEntity, {
        ...previous,
        tenantId: user.tenantId,
        userId: user.id,
        authSessionId: user.sessionId,
        endpointHash,
        endpoint: dto.endpoint,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        expirationTime: dto.expirationTime
          ? new Date(dto.expirationTime)
          : null,
        active: true,
      });
      return { id: (await m.save(subscription)).id };
    });
  }

  async unsubscribe(user: AuthenticatedUser, id: string) {
    await this.requireSubscription(user, id);
    await this.db.manager.update(
      PushSubscriptionEntity,
      { id, tenantId: user.tenantId, userId: user.id },
      { active: false },
    );
  }

  async testPush(user: AuthenticatedUser, id: string) {
    this.requirePush(user);
    const sub = await this.requireSubscription(user, id);
    if (
      !sub.active ||
      sub.authSessionId !== user.sessionId ||
      (sub.expirationTime && sub.expirationTime.getTime() <= Date.now())
    )
      throw new BadRequestException(
        'Aktifkan ulang notifikasi di perangkat ini.',
      );
    const claim = await this.db
      .getRepository(PushSubscriptionEntity)
      .createQueryBuilder()
      .update()
      .set({ lastTestAt: new Date() })
      .where('id=:id AND (last_test_at IS NULL OR last_test_at<:before)', {
        id,
        before: new Date(Date.now() - 60_000),
      })
      .execute();
    if (!claim.affected)
      throw new BadRequestException(
        'Tunggu satu menit sebelum mengirim percobaan lagi.',
      );
    const code = await this.sender.send(
      sub,
      {
        title: 'Notifikasi GrowDu aktif',
        body:
          user.role === UserRole.Parent
            ? 'Notifikasi orang tua akan muncul di perangkat ini.'
            : 'Pengingat jadwal mengajar akan muncul di perangkat ini.',
        url: `/${user.role}/notifications`,
        tag: 'growdu-test',
      },
      60,
    );
    if (code === 404 || code === 410)
      await this.db.manager.update(
        PushSubscriptionEntity,
        { id },
        { active: false },
      );
    if (code < 200 || code >= 300)
      throw new ServiceUnavailableException(
        'Notifikasi percobaan belum terkirim. Coba lagi nanti.',
      );
  }

  private requirePush(user: AuthenticatedUser) {
    if (!this.configuration(user).pushEnabled)
      throw new ServiceUnavailableException(
        'Push notification belum diaktifkan.',
      );
  }
  private async requireNotification(user: AuthenticatedUser, id: string) {
    const row = await this.db.manager.findOneBy(NotificationEntity, {
      id,
      tenantId: user.tenantId,
      userId: user.id,
      parentTarget: this.targetScope(user),
    });
    if (!row) throw new NotFoundException('Notifikasi tidak ditemukan.');
    return row;
  }

  private targetScope(user: AuthenticatedUser) {
    return user.role === UserRole.Parent ? Not(IsNull()) : IsNull();
  }
  private async requireSubscription(user: AuthenticatedUser, id: string) {
    const row = await this.db
      .getRepository(PushSubscriptionEntity)
      .createQueryBuilder('p')
      .addSelect(['p.endpoint', 'p.p256dh', 'p.auth'])
      .where('p.id=:id AND p.tenant_id=:tenantId AND p.user_id=:userId', {
        id,
        tenantId: user.tenantId,
        userId: user.id,
      })
      .getOne();
    if (!row)
      throw new NotFoundException('Pengaturan notifikasi tidak ditemukan.');
    return row;
  }
}

function notificationResponse(n: NotificationEntity): NotificationResponseDto {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt?.toISOString() ?? null,
  };
}
