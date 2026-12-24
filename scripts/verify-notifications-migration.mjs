import 'dotenv/config';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';

const name = `growdu_notifications_verify_${process.pid}_${Date.now()}`;
const safe = /^growdu_notifications_verify_\d+_\d+$/;
assert(safe.test(name) && name !== process.env.DB_NAME);
const connection = await mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD ?? '',
});
let source;
let created = false;
try {
  await connection.query(
    `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  created = true;
  process.env.DB_NAME = name;
  ({ default: source } = await import('../src/database/data-source.ts'));
  await source.initialize();
  const migrations = await source.runMigrations();
  assert.equal(migrations.at(-1)?.name, 'AddParentNotifications20261223000000');
  for (const table of [
    'notifications',
    'push_subscriptions',
    'notification_deliveries',
  ])
    assert.equal((await source.query('SHOW TABLES LIKE ?', [table])).length, 1);
  assert.equal(
    (
      await source.query(
        "SHOW INDEX FROM class_sessions WHERE Key_name='IDX_session_reminder_window'",
      )
    ).length,
    4,
  );
  assert.equal(
    (await source.query("SHOW COLUMNS FROM notifications LIKE 'parent_target'"))
      .length,
    1,
  );
  assert.equal(
    (
      await source.query(
        "SHOW INDEX FROM invoices WHERE Key_name='IDX_invoice_notification_due'",
      )
    ).length,
    3,
  );
  assert.equal(await source.showMigrations(), false);
  await source.undoLastMigration();
  assert.equal(
    (await source.query("SHOW COLUMNS FROM notifications LIKE 'parent_target'"))
      .length,
    0,
  );
  assert.equal(
    (await source.query("SHOW TABLES LIKE 'notification_deliveries'")).length,
    1,
  );
  assert.equal(
    (
      await source.query(
        "SHOW INDEX FROM invoices WHERE Key_name='IDX_invoice_notification_due'",
      )
    ).length,
    0,
  );
  assert.equal((await source.runMigrations()).length, 1);
  assert.equal(await source.showMigrations(), false);
  console.log(
    'Parent notification migration up -> down -> up verified in an isolated database.',
  );
} finally {
  if (source?.isInitialized) await source.destroy();
  if (created && safe.test(name))
    await connection.query(`DROP DATABASE \`${name}\``);
  await connection.end();
}
