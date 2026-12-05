import { registerAs } from '@nestjs/config';

export default registerAs('notifications', () => ({
  enabled: process.env.NOTIFICATIONS_ENABLED === 'true',
  pushEnabled: process.env.PUSH_NOTIFICATIONS_ENABLED === 'true',
  publicKey: process.env.PUSH_VAPID_PUBLIC_KEY ?? '',
  privateKey: process.env.PUSH_VAPID_PRIVATE_KEY ?? '',
  subject: process.env.PUSH_VAPID_SUBJECT ?? '',
}));
