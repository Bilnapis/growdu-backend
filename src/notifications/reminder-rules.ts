import { createHash } from 'node:crypto';
import type { ClassSessionEntity } from '../class-sessions/entities/class-session.entity.js';

export function sessionStart(
  session: Pick<ClassSessionEntity, 'sessionDate' | 'startTime'>,
): number {
  return Date.parse(
    `${session.sessionDate}T${session.startTime.length === 5 ? session.startTime + ':00' : session.startTime}+07:00`,
  );
}

export function reminderDue(start: number, now: number): boolean {
  return now < start && start <= now + 60 * 60_000;
}

export function sessionWindow(now: number) {
  const local = (value: number) =>
    new Date(value + 7 * 3_600_000).toISOString();
  const from = local(now);
  const to = local(now + 3_600_000);
  return {
    fromDate: from.slice(0, 10),
    toDate: to.slice(0, 10),
    fromTime: from.slice(11, 19),
    toTime: to.slice(11, 19),
  };
}

export function notificationEventKey(parts: (string | number)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function reminderKey(
  session: Pick<
    ClassSessionEntity,
    | 'tenantId'
    | 'seriesId'
    | 'occurrenceDate'
    | 'tutorId'
    | 'sessionDate'
    | 'startTime'
  >,
  userId: string,
): string {
  return notificationEventKey([
    session.tenantId,
    'session_reminder',
    session.seriesId,
    session.occurrenceDate,
    session.tutorId,
    userId,
    sessionStart(session),
  ]);
}

export function retryAt(
  attempt: number,
  now: number,
  startsAt: number,
  code: number,
): number | null {
  if (attempt >= 3 || (code !== 0 && code !== 429 && code < 500)) return null;
  const next = now + (attempt === 1 ? 1 : 5) * 60_000;
  return next < startsAt ? next : null;
}
