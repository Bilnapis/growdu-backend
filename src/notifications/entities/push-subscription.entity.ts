import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('push_subscriptions')
@Index('UQ_push_endpoint', ['endpointHash'], { unique: true })
@Index('IDX_push_owner', ['tenantId', 'userId', 'active'])
export class PushSubscriptionEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'tenant_id', type: 'char', length: 36 }) tenantId: string;
  @Column({ name: 'user_id', type: 'char', length: 36 }) userId: string;
  @Column({ name: 'auth_session_id', type: 'char', length: 36 })
  authSessionId: string;
  @Column({ name: 'endpoint_hash', type: 'char', length: 64 })
  endpointHash: string;
  @Column({ type: 'text', select: false }) endpoint: string;
  @Column({ length: 100, select: false }) p256dh: string;
  @Column({ length: 30, select: false }) auth: string;
  @Column({ default: true }) active: boolean;
  @Column({
    name: 'expiration_time',
    type: 'datetime',
    precision: 6,
    nullable: true,
  })
  expirationTime: Date | null;
  @Column({
    name: 'last_test_at',
    type: 'datetime',
    precision: 6,
    nullable: true,
  })
  lastTestAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;
}
