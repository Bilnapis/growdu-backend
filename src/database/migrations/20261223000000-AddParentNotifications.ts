import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddParentNotifications20261223000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE notifications
      MODIFY series_id char(36) NULL,
      MODIFY occurrence_date date NULL,
      MODIFY tutor_id char(36) NULL,
      MODIFY scheduled_start bigint NULL,
      ADD parent_target json NULL,
      ADD push_expires_at bigint NULL`);
    await q.query(
      'CREATE INDEX IDX_invoice_notification_due ON invoices(due_date, paid_at, id)',
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX IDX_invoice_notification_due ON invoices');
    await q.query('DELETE FROM notifications WHERE parent_target IS NOT NULL');
    await q.query(`ALTER TABLE notifications
      DROP parent_target,
      DROP push_expires_at,
      MODIFY series_id char(36) NOT NULL,
      MODIFY occurrence_date date NOT NULL,
      MODIFY tutor_id char(36) NOT NULL,
      MODIFY scheduled_start bigint NOT NULL`);
  }
}
