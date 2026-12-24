import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import appConfig from '../config/app.config.js';
import notificationsConfig from '../config/notifications.config.js';
import type { NotificationDeliveryEntity } from './entities/notification-delivery.entity.js';
import { PushSender } from './push-sender.service.js';
import { ReminderStore } from './reminder-store.service.js';
import { retryAt } from './reminder-rules.js';
import { ParentNotificationsService } from './parent-notifications.service.js';

@Injectable()
export class NotificationAutomationService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationAutomationService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;
  private stopping = false;
  constructor(
    @Inject(notificationsConfig.KEY)
    private readonly config: ConfigType<typeof notificationsConfig>,
    @Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>,
    private readonly store: ReminderStore,
    private readonly sender: PushSender,
    private readonly parents: ParentNotificationsService,
  ) {}
  onApplicationBootstrap() {
    if (
      this.app.nodeEnv === 'test' ||
      (!this.config.enabled && !this.config.parentEnabled)
    )
      return;
    void this.run();
    this.timer = setInterval(() => void this.run(), 60_000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
  run(now = Date.now()): Promise<void> {
    if (this.running) return this.running;
    if (this.stopping || (!this.config.enabled && !this.config.parentEnabled))
      return Promise.resolve();
    this.running = this.execute(now)
      .catch(() =>
        this.logger.error(
          JSON.stringify({ event: 'notification_automation_failed' }),
        ),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }
  private async execute(now: number) {
    const jobs = [];
    if (this.config.enabled)
      jobs.push(this.store.generate(now, this.config.pushEnabled));
    if (this.config.parentEnabled)
      jobs.push(
        this.parents.generateClasses(now),
        this.parents.generateInvoices(now),
      );
    const generated = await Promise.allSettled(jobs);
    if (generated.some((result) => result.status === 'rejected'))
      this.logger.error(
        JSON.stringify({ event: 'notification_generation_failed' }),
      );
    const tutorPush = this.config.enabled && this.config.pushEnabled;
    const parentPush =
      this.config.parentEnabled && this.config.parentPushEnabled;
    if (tutorPush || parentPush) {
      // Bound each tick, checking the real clock again before each network request.
      for (let batch = 0; batch < 20 && !this.stopping; batch++) {
        const rows = await this.store.claim(
          Date.now(),
          tutorPush && parentPush ? undefined : parentPush,
        );
        if (!rows.length) break;
        const results = await Promise.allSettled(
          rows.map((row) => this.deliver(row)),
        );
        if (results.some((result) => result.status === 'rejected'))
          this.logger.error(
            JSON.stringify({ event: 'notification_delivery_failed' }),
          );
      }
    }
    await this.store.cleanup(now);
  }
  private async deliver(delivery: NotificationDeliveryEntity) {
    const context = await this.store.context(delivery, Date.now());
    if (!context) {
      await this.store.finish(delivery, 'skipped');
      return;
    }
    const { notification: n, subscription } = context;
    const parent = Boolean(n.parentTarget);
    const enabled = parent
      ? this.config.parentEnabled && this.config.parentPushEnabled
      : this.config.enabled && this.config.pushEnabled;
    const expiresAt = n.pushExpiresAt ?? n.scheduledStart;
    if (!enabled || expiresAt === null || expiresAt <= Date.now()) {
      await this.store.finish(delivery, 'skipped');
      return;
    }
    const code = await this.sender.send(
      subscription,
      {
        title: n.title,
        body: n.body,
        notificationId: n.id,
        url: `/${parent ? 'parent' : 'tutor'}/notifications?open=${n.id}`,
        tag: `growdu-${n.id}`,
      },
      (expiresAt - Date.now()) / 1000,
    );
    const next = retryAt(delivery.attempts, Date.now(), expiresAt, code);
    await this.store.finish(
      delivery,
      code >= 200 && code < 300 ? 'sent' : next ? 'pending' : 'failed',
      code,
      next ?? undefined,
    );
    this.logger.log(
      JSON.stringify({
        event: 'notification_delivery',
        notificationId: n.id,
        type: n.type,
        deliveryId: delivery.id,
        attempt: delivery.attempts,
        statusCode: code,
      }),
    );
  }
}
