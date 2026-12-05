import {
  reminderDue,
  reminderKey,
  retryAt,
  sessionStart,
} from './reminder-rules.js';

describe('reminder timing and identity', () => {
  const session = {
    tenantId: 'tenant',
    seriesId: 'series',
    occurrenceDate: '2026-12-06',
    tutorId: 'tutor',
    sessionDate: '2026-12-06',
    startTime: '00:30:00',
  };
  const startsAt = Date.parse('2026-12-05T17:30:00Z');
  it('uses WIB across midnight regardless of the host timezone', () => {
    expect(sessionStart(session)).toBe(startsAt);
    expect(sessionStart({ ...session, startTime: '00:30' })).toBe(startsAt);
  });
  it('includes H-1 and catches up until the instant the class starts', () => {
    expect(reminderDue(startsAt, startsAt - 3_600_001)).toBe(false);
    expect(reminderDue(startsAt, startsAt - 3_600_000)).toBe(true);
    expect(reminderDue(startsAt, startsAt - 1)).toBe(true);
    expect(reminderDue(startsAt, startsAt)).toBe(false);
    expect(reminderDue(startsAt, startsAt + 1)).toBe(false);
  });
  it('keeps identity across regeneration but changes for new times and recipients', () => {
    const regenerated = { ...session, id: 'new-id', version: 100 };
    expect(reminderKey(session, 'user')).toBe(reminderKey(regenerated, 'user'));
    expect(reminderKey(session, 'user')).not.toBe(
      reminderKey({ ...session, startTime: '00:45:00' }, 'user'),
    );
    expect(reminderKey(session, 'user')).not.toBe(
      reminderKey(session, 'other-user'),
    );
    expect(reminderKey(session, 'user')).not.toBe(
      reminderKey({ ...session, tenantId: 'other-tenant' }, 'user'),
    );
  });
  it('bounds retry attempts and never retries permanent errors or after start', () => {
    expect(retryAt(1, 0, 600_000, 503)).toBe(60_000);
    expect(retryAt(2, 0, 600_000, 429)).toBe(300_000);
    expect(retryAt(3, 0, 600_000, 0)).toBeNull();
    expect(retryAt(1, 0, 60_000, 503)).toBeNull();
    for (const code of [201, 400, 401, 403, 404, 410, 413])
      expect(retryAt(1, 0, 600_000, code)).toBeNull();
  });
});
