import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { generateRequestDetails } from 'web-push';
import notificationsConfig from '../config/notifications.config.js';
import { publicLookup } from '../common/security/public-network.js';
import type { PushSubscriptionEntity } from './entities/push-subscription.entity.js';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  notificationId?: string;
}

@Injectable()
export class PushSender {
  constructor(
    @Inject(notificationsConfig.KEY)
    private readonly config: ConfigType<typeof notificationsConfig>,
  ) {}

  validateEndpoint(endpoint: string): URL {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new BadRequestException('Endpoint push tidak valid.');
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      (url.port && url.port !== '443') ||
      isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
      !url.hostname.includes('.')
    )
      throw new BadRequestException(
        'Endpoint push harus menggunakan hostname HTTPS publik.',
      );
    return url;
  }

  async send(
    subscription: Pick<PushSubscriptionEntity, 'endpoint' | 'p256dh' | 'auth'>,
    payload: PushPayload,
    ttl: number,
  ): Promise<number> {
    try {
      const url = this.validateEndpoint(subscription.endpoint);
      const details = generateRequestDetails(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        {
          TTL: Math.max(1, Math.floor(ttl)),
          urgency: 'high',
          vapidDetails: {
            subject: this.config.subject,
            publicKey: this.config.publicKey,
            privateKey: this.config.privateKey,
          },
        },
      );
      return await new Promise<number>((resolve) => {
        // Resolve and check DNS at connection time; no redirects or pooled sockets.
        const outgoing = request(
          url,
          {
            method: details.method,
            headers: details.headers,
            lookup: publicLookup,
            agent: false,
            signal: AbortSignal.timeout(10_000),
            maxHeaderSize: 8192,
          },
          (response) => {
            const code = response.statusCode ?? 0;
            response.destroy();
            resolve(code);
          },
        );
        outgoing.on('error', () => resolve(0));
        outgoing.end(details.body);
      });
    } catch {
      return 400;
    }
  }
}
