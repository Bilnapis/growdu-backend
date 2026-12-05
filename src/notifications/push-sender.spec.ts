import { Test } from '@nestjs/testing';
import { createECDH, randomBytes } from 'node:crypto';
import { request } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import notificationsConfig from '../config/notifications.config.js';
import { publicLookup } from '../common/security/public-network.js';
import { PushSender } from './push-sender.service.js';

vi.mock('node:https', () => ({ request: vi.fn() }));

describe('encrypted web push transport', () => {
  it('encrypts payloads and sends with VAPID, bounded TTL and checked DNS', async () => {
    const server = createECDH('prime256v1');
    server.generateKeys();
    const client = createECDH('prime256v1');
    client.generateKeys();
    const end = vi.fn();
    const response = { statusCode: 201, destroy: vi.fn() };
    vi.mocked(request).mockImplementation((_url, _options, callback) => {
      callback?.(response as IncomingMessage);
      return { on: vi.fn(), end } as unknown as ClientRequest;
    });
    const module = await Test.createTestingModule({
      providers: [
        PushSender,
        {
          provide: notificationsConfig.KEY,
          useValue: {
            subject: 'mailto:admin@example.com',
            publicKey: server.getPublicKey().toString('base64url'),
            privateKey: server.getPrivateKey().toString('base64url'),
          },
        },
      ],
    }).compile();
    const status = await module.get(PushSender).send(
      {
        endpoint: 'https://push.example.com/device',
        p256dh: client.getPublicKey().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
      {
        title: 'Reminder',
        body: 'Private class title',
        tag: 'test',
        url: '/tutor/notifications',
      },
      600,
    );
    expect(status).toBe(201);
    expect(request).toHaveBeenCalledWith(
      new URL('https://push.example.com/device'),
      expect.objectContaining({
        method: 'POST',
        lookup: publicLookup,
        agent: false,
        headers: expect.objectContaining({
          TTL: 600,
          'Content-Encoding': 'aes128gcm',
          Authorization: expect.stringContaining('vapid '),
        }),
      }),
      expect.any(Function),
    );
    const encrypted: unknown = end.mock.calls[0][0];
    expect(Buffer.isBuffer(encrypted)).toBe(true);
    if (Buffer.isBuffer(encrypted))
      expect(encrypted.toString()).not.toContain('Private class title');
  });
});
