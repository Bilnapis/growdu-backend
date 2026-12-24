import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// MySQL BIGINT values arrive as strings; millisecond instants fit safely in Number.
export const milliseconds = {
  to: (value: number | null) => value,
  from: (value: string | number | null) =>
    value === null ? null : Number(value),
};

export type ParentNotificationTarget =
  | { kind: 'session'; seriesId: string; occurrenceDate: string }
  | { kind: 'invoice'; invoiceId: string; dueDate: string }
  | { kind: 'report'; studentId: string; groupId: string; period: string };

@Entity('notifications')
@Index('UQ_notification_event', ['eventKey'], { unique: true })
@Index('IDX_notification_inbox', ['tenantId', 'userId', 'createdAt'])
@Index('IDX_notification_unread', ['tenantId', 'userId', 'readAt'])
@Index('IDX_notification_retention', ['createdAt'])
export class NotificationEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'tenant_id', type: 'char', length: 36 }) tenantId: string;
  @Column({ name: 'user_id', type: 'char', length: 36 }) userId: string;
  @Column({ name: 'event_key', type: 'char', length: 64 }) eventKey: string;
  @Column({ length: 40, default: 'session_reminder' }) type: string;
  @Column({ length: 150 }) title: string;
  @Column({ type: 'text' }) body: string;
  @Column({ name: 'series_id', type: 'char', length: 36, nullable: true })
  seriesId: string | null;
  @Column({ name: 'occurrence_date', type: 'date', nullable: true })
  occurrenceDate: string | null;
  @Column({ name: 'tutor_id', type: 'char', length: 36, nullable: true })
  tutorId: string | null;
  @Column({
    name: 'scheduled_start',
    type: 'bigint',
    transformer: milliseconds,
    nullable: true,
  })
  scheduledStart: number | null;
  @Column({ name: 'parent_target', type: 'json', nullable: true })
  parentTarget: ParentNotificationTarget | null;
  @Column({
    name: 'push_expires_at',
    type: 'bigint',
    transformer: milliseconds,
    nullable: true,
  })
  pushExpiresAt: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;
  @Column({ name: 'read_at', type: 'datetime', precision: 6, nullable: true })
  readAt: Date | null;
}
