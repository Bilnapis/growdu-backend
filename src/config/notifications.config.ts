import { registerAs } from '@nestjs/config';

const vapidVariables = [
  'PUSH_VAPID_PUBLIC_KEY',
  'PUSH_VAPID_PRIVATE_KEY',
  'PUSH_VAPID_SUBJECT',
] as const;

export function parentPushEnabled(env: Record<string, unknown>): boolean {
  return (
    env.PARENT_NOTIFICATIONS_ENABLED !== false &&
    env.PARENT_NOTIFICATIONS_ENABLED !== 'false' &&
    env.PARENT_PUSH_NOTIFICATIONS_ENABLED !== false &&
    env.PARENT_PUSH_NOTIFICATIONS_ENABLED !== 'false' &&
    (env.PARENT_PUSH_NOTIFICATIONS_ENABLED === true ||
      env.PARENT_PUSH_NOTIFICATIONS_ENABLED === 'true' ||
      vapidVariables.some((name) => Boolean(env[name])))
  );
}

export default registerAs('notifications', () => ({
  enabled: process.env.NOTIFICATIONS_ENABLED === 'true',
  pushEnabled: process.env.PUSH_NOTIFICATIONS_ENABLED === 'true',
  parentEnabled: process.env.PARENT_NOTIFICATIONS_ENABLED !== 'false',
  parentPushEnabled: parentPushEnabled(process.env),
  publicKey: process.env.PUSH_VAPID_PUBLIC_KEY ?? '',
  privateKey: process.env.PUSH_VAPID_PRIVATE_KEY ?? '',
  subject: process.env.PUSH_VAPID_SUBJECT ?? '',
}));
