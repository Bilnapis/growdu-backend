import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotifications20261205000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE notifications (
      id char(36) PRIMARY KEY, tenant_id char(36) NOT NULL, user_id char(36) NOT NULL,
      event_key char(64) NOT NULL, type varchar(40) NOT NULL DEFAULT 'session_reminder',
      title varchar(150) NOT NULL, body text NOT NULL, series_id char(36) NOT NULL,
      occurrence_date date NOT NULL, tutor_id char(36) NOT NULL, scheduled_start bigint NOT NULL,
      created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), read_at datetime(6) NULL,
      UNIQUE KEY UQ_notification_event (event_key),
      KEY IDX_notification_inbox (tenant_id,user_id,created_at),
      KEY IDX_notification_unread (tenant_id,user_id,read_at),
      KEY IDX_notification_retention (created_at),
      FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
    )`);
    await q.query(`CREATE TABLE push_subscriptions (
      id char(36) PRIMARY KEY, tenant_id char(36) NOT NULL, user_id char(36) NOT NULL,
      auth_session_id char(36) NOT NULL, endpoint_hash char(64) NOT NULL, endpoint text NOT NULL,
      p256dh varchar(100) NOT NULL, auth varchar(30) NOT NULL, active tinyint NOT NULL DEFAULT 1,
      expiration_time datetime(6) NULL, last_test_at datetime(6) NULL,
      created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE KEY UQ_push_endpoint (endpoint_hash), KEY IDX_push_owner (tenant_id,user_id,active),
      FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE,
      FOREIGN KEY (auth_session_id) REFERENCES auth_sessions(id) ON DELETE CASCADE
    )`);
    await q.query(`CREATE TABLE notification_deliveries (
      id char(36) PRIMARY KEY, notification_id char(36) NOT NULL, subscription_id char(36) NOT NULL,
      status varchar(20) NOT NULL DEFAULT 'pending', attempts int NOT NULL DEFAULT 0,
      available_at bigint NOT NULL, lease_until bigint NOT NULL DEFAULT 0,
      claim_token char(36) NULL, last_status_code int NULL,
      UNIQUE KEY UQ_notification_device (notification_id,subscription_id),
      KEY IDX_notification_delivery_due (status,available_at),
      FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
      FOREIGN KEY (subscription_id) REFERENCES push_subscriptions(id) ON DELETE CASCADE
    )`);
    await q.query(
      'CREATE INDEX IDX_session_reminder_window ON class_sessions(status,session_date,start_time,id)',
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX IDX_session_reminder_window ON class_sessions');
    await q.query('DROP TABLE notification_deliveries');
    await q.query('DROP TABLE push_subscriptions');
    await q.query('DROP TABLE notifications');
  }
}
