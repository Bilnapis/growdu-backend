import { describe, expect, it } from 'vitest';
import { monthRange } from './month-range.js';

describe('monthly summary range', () => {
  const now = new Date('2026-11-28T00:00:00Z');

  it.each([
    ['2024-02', '2024-01-31T17:00:00.000Z', '2024-02-29T17:00:00.000Z'],
    ['2025-02', '2025-01-31T17:00:00.000Z', '2025-02-28T17:00:00.000Z'],
    ['2025-12', '2025-11-30T17:00:00.000Z', '2025-12-31T17:00:00.000Z'],
    ['2026-01', '2025-12-31T17:00:00.000Z', '2026-01-31T17:00:00.000Z'],
  ])(
    'uses inclusive start and exclusive end in WIB for %s',
    (month, start, end) => {
      const range = monthRange(month, now);
      expect(range.start.toISOString()).toBe(start);
      expect(range.end.toISOString()).toBe(end);
    },
  );

  it.each([
    '2026-00',
    '2026-13',
    '2026-1',
    '0000-01',
    '2026-12',
    '2026-11-01',
    '',
  ])('rejects invalid or future month %s', (month) => {
    expect(() => monthRange(month, now)).toThrow(
      'Month must be a valid current or past month',
    );
  });

  it('uses the Jakarta calendar to allow the new month before UTC midnight', () => {
    expect(() =>
      monthRange('2026-12', new Date('2026-11-30T17:00:00Z')),
    ).not.toThrow();
  });
});
