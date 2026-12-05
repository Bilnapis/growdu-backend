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
  ) {}
  onApplicationBootstrap() {
    if (!this.config.enabled || this.app.nodeEnv === 'test') return;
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
    if (!this.config.enabled || this.stopping) return Promise.resolve();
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
    await this.store.generate(now, this.config.pushEnabled);
    if (this.config.pushEnabled) {
      // Bound each tick, checking the real clock again before each network request.
      for (let batch = 0; batch < 20 && !this.stopping; batch++) {
        const rows = await this.store.claim(Date.now());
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
    const code = await this.sender.send(
      subscription,
      {
        title: n.title,
        body: n.body,
        notificationId: n.id,
        url: `/tutor/notifications?open=${n.id}`,
        tag: `growdu-${n.id}`,
      },
      (n.scheduledStart - Date.now()) / 1000,
    );
    const next = retryAt(delivery.attempts, Date.now(), n.scheduledStart, code);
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
        deliveryId: delivery.id,
        attempt: delivery.attempts,
        statusCode: code,
      }),
    );
  }
}
