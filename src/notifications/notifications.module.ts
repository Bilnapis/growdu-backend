import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationEntity } from './entities/notification.entity.js';
import { NotificationDeliveryEntity } from './entities/notification-delivery.entity.js';
import { PushSubscriptionEntity } from './entities/push-subscription.entity.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationAutomationService } from './notification-automation.service.js';
import { ReminderStore } from './reminder-store.service.js';
import { PushSender } from './push-sender.service.js';
import { ParentNotificationsService } from './parent-notifications.service.js';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      NotificationEntity,
      NotificationDeliveryEntity,
      PushSubscriptionEntity,
    ]),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    ReminderStore,
    PushSender,
    NotificationAutomationService,
    ParentNotificationsService,
  ],
  exports: [ParentNotificationsService],
})
export class NotificationsModule {}
