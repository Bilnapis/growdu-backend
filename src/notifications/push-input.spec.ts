import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createECDH, randomBytes } from 'node:crypto';
import notificationsConfig from '../config/notifications.config.js';
import { environmentValidationSchema } from '../config/environment.validation.js';
import {
  NotificationQueryDto,
  PushSubscriptionDto,
} from './dto/notification-input.dto.js';
import { PushSender } from './push-sender.service.js';

describe('push input and configuration', () => {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const input = {
    endpoint: 'https://push.example.com/device',
    keys: {
      p256dh: pair.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
    expirationTime: null,
  };
  it('validates subscription keys, nested input and filters', async () => {
    expect(await validate(plainToInstance(PushSubscriptionDto, input))).toEqual(
      [],
    );
    expect(
      await validate(
        plainToInstance(PushSubscriptionDto, {
          ...input,
          keys: { p256dh: 'invalid', auth: 'short' },
        }),
      ),
    ).not.toEqual([]);
    expect(
      await validate(
        plainToInstance(NotificationQueryDto, { unreadOnly: 'false' }),
      ),
    ).toEqual([]);
    expect(
      await validate(
        plainToInstance(NotificationQueryDto, { unreadOnly: 'anything' }),
      ),
    ).not.toEqual([]);
  });
  it('rejects local IPs, credentials, alternate ports and HTTP endpoints', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PushSender,
        { provide: notificationsConfig.KEY, useValue: {} },
      ],
    }).compile();
    const sender = module.get(PushSender);
    for (const endpoint of [
      'http://push.example.com/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://localhost/x',
      'https://user:pass@push.example.com/x',
      'https://push.example.com:444/x',
    ])
      expect(() => sender.validateEndpoint(endpoint)).toThrow();
    expect(sender.validateEndpoint(input.endpoint).hostname).toBe(
      'push.example.com',
    );
  });
  it('requires enabled inbox and a matching VAPID pair when push is enabled', () => {
    const base = {
      DB_HOST: 'localhost',
      DB_USERNAME: 'test',
      DB_NAME: 'test',
      JWT_ACCESS_SECRET: 'test-secret-with-at-least-32-characters',
      ADMIN_ENABLED: false,
    };
    const keys = {
      PUSH_VAPID_PUBLIC_KEY: pair.getPublicKey().toString('base64url'),
      PUSH_VAPID_PRIVATE_KEY: pair.getPrivateKey().toString('base64url'),
      PUSH_VAPID_SUBJECT: 'mailto:admin@example.com',
    };
    expect(environmentValidationSchema.validate(base).error).toBeUndefined();
    expect(
      environmentValidationSchema.validate({
        ...base,
        PUSH_NOTIFICATIONS_ENABLED: true,
      }).error,
    ).toBeDefined();
    expect(
      environmentValidationSchema.validate({
        ...base,
        NOTIFICATIONS_ENABLED: true,
        PUSH_NOTIFICATIONS_ENABLED: true,
        ...keys,
      }).error,
    ).toBeUndefined();
    expect(
      environmentValidationSchema.validate({
        ...base,
        NOTIFICATIONS_ENABLED: true,
        PUSH_NOTIFICATIONS_ENABLED: true,
        ...keys,
        PUSH_VAPID_PRIVATE_KEY: randomBytes(32).toString('base64url'),
      }).error,
    ).toBeDefined();
  });
});
