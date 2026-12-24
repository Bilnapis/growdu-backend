import { Test } from '@nestjs/testing';
import appConfig from '../config/app.config.js';
import notificationsConfig from '../config/notifications.config.js';
import { NotificationAutomationService } from './notification-automation.service.js';
import { PushSender } from './push-sender.service.js';
import { ReminderStore } from './reminder-store.service.js';
import { ParentNotificationsService } from './parent-notifications.service.js';

describe('notification automation', () => {
  const now = Date.parse('2026-12-05T07:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());
  async function setup(code = 201, enabled = true, pushEnabled = true) {
    const delivery = { id: 'delivery', attempts: 1 };
    const store = {
      generate: vi.fn(),
      cleanup: vi.fn(),
      claim: vi.fn().mockResolvedValueOnce([delivery]).mockResolvedValue([]),
      context: vi.fn().mockResolvedValue({
        notification: {
          id: 'notification',
          title: 'Title',
          body: 'Body',
          scheduledStart: now + 600_000,
        },
        subscription: {},
      }),
      finish: vi.fn(),
    };
    const sender = { send: vi.fn().mockResolvedValue(code) };
    const module = await Test.createTestingModule({
      providers: [
        NotificationAutomationService,
        { provide: appConfig.KEY, useValue: { nodeEnv: 'test' } },
        {
          provide: notificationsConfig.KEY,
          useValue: { enabled, pushEnabled },
        },
        { provide: ReminderStore, useValue: store },
        { provide: PushSender, useValue: sender },
        { provide: ParentNotificationsService, useValue: {} },
      ],
    }).compile();
    return {
      service: module.get(NotificationAutomationService),
      store,
      sender,
      delivery,
    };
  }
  it('creates an inbox reminder even with push disabled', async () => {
    const { service, store, sender } = await setup(201, true, false);
    await service.run(now);
    expect(store.generate).toHaveBeenCalledWith(now, false);
    expect(sender.send).not.toHaveBeenCalled();
  });
  it('sends a verified delivery and marks provider acceptance separately', async () => {
    const { service, store, sender, delivery } = await setup();
    await service.run(now);
    expect(sender.send).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        notificationId: 'notification',
        url: '/tutor/notifications?open=notification',
      }),
      600,
    );
    expect(store.finish).toHaveBeenCalledWith(delivery, 'sent', 201, undefined);
  });
  it('retries temporary failures and skips changed/cancelled/inactive contexts', async () => {
    const { service, store, delivery } = await setup(503);
    await service.run(now);
    expect(store.finish).toHaveBeenCalledWith(
      delivery,
      'pending',
      503,
      now + 60_000,
    );
    const other = await setup();
    other.store.context.mockResolvedValue(null);
    await other.service.run(now);
    expect(other.sender.send).not.toHaveBeenCalled();
    expect(other.store.finish).toHaveBeenCalledWith(other.delivery, 'skipped');
  });
  it('does no work while disabled and serializes overlapping runs', async () => {
    const disabled = await setup(201, false);
    await disabled.service.run(now);
    expect(disabled.store.generate).not.toHaveBeenCalled();
    const { service, store } = await setup();
    await Promise.all([service.run(now), service.run(now)]);
    expect(store.generate).toHaveBeenCalledTimes(1);
  });
});
