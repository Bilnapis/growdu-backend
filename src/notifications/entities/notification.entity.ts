import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// MySQL BIGINT values arrive as strings; millisecond instants fit safely in Number.
export const milliseconds = {
  to: (value: number) => value,
  from: (value: string | number) => Number(value),
};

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
  @Column({ name: 'series_id', type: 'char', length: 36 }) seriesId: string;
  @Column({ name: 'occurrence_date', type: 'date' }) occurrenceDate: string;
  @Column({ name: 'tutor_id', type: 'char', length: 36 }) tutorId: string;
  @Column({
    name: 'scheduled_start',
    type: 'bigint',
    transformer: milliseconds,
  })
  scheduledStart: number;
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;
  @Column({ name: 'read_at', type: 'datetime', precision: 6, nullable: true })
  readAt: Date | null;
}
