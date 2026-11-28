import { BadRequestException } from '@nestjs/common';
import { jakartaDate } from './jakarta-date.js';

export function monthRange(month: string, now = new Date()) {
  if (
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
    month > jakartaDate(now).slice(0, 7)
  ) {
    throw new BadRequestException(
      'Month must be a valid current or past month',
    );
  }
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const nextMonth = next.toISOString().slice(0, 7);
  return {
    start: new Date(`${month}-01T00:00:00+07:00`),
    end: new Date(`${nextMonth}-01T00:00:00+07:00`),
  };
}
