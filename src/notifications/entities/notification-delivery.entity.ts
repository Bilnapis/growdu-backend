import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { milliseconds } from './notification.entity.js';

export type DeliveryStatus =
  'pending' | 'processing' | 'sent' | 'failed' | 'skipped';

@Entity('notification_deliveries')
@Index('UQ_notification_device', ['notificationId', 'subscriptionId'], {
  unique: true,
})
@Index('IDX_notification_delivery_due', ['status', 'availableAt'])
export class NotificationDeliveryEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'notification_id', type: 'char', length: 36 })
  notificationId: string;
  @Column({ name: 'subscription_id', type: 'char', length: 36 })
  subscriptionId: string;
  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: DeliveryStatus;
  @Column({ default: 0 }) attempts: number;
  @Column({ name: 'available_at', type: 'bigint', transformer: milliseconds })
  availableAt: number;
  @Column({
    name: 'lease_until',
    type: 'bigint',
    transformer: milliseconds,
    default: 0,
  })
  leaseUntil: number;
  @Column({ name: 'claim_token', type: 'char', length: 36, nullable: true })
  claimToken: string | null;
  @Column({ name: 'last_status_code', type: 'int', nullable: true })
  lastStatusCode: number | null;
}
