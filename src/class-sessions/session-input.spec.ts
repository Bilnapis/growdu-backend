import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  SessionRecordDto,
  ConfigurationInputDto,
  SessionNotesDto,
  SessionAttendanceDto,
} from './dto/session-input.dto.js';
describe('session input validation', () => {
  it('accepts attendance without session notes', async () => {
    const value = plainToInstance(SessionAttendanceDto, {
      version: 1,
      attendance: [
        {
          studentId: 'b1d2f584-849f-4a8b-a526-02f24c88da00',
          status: 'present',
        },
      ],
    });
    expect(
      await validate(value, { whitelist: true, forbidNonWhitelisted: true }),
    ).toEqual([]);
  });
  it('rejects invalid attendance and unrelated notes in attendance-only input', async () => {
    const value = plainToInstance(SessionAttendanceDto, {
      version: 0,
      topic: 'Aljabar',
      tutorNote: 'Catatan',
      attendance: [{ studentId: 'invalid', status: 'unknown' }],
    });
    expect(
      (
        await validate(value, { whitelist: true, forbidNonWhitelisted: true })
      ).map((error) => error.property),
    ).toEqual(
      expect.arrayContaining(['version', 'attendance', 'topic', 'tutorNote']),
    );
  });
  it('accepts notes without attendance and trims the topic', async () => {
    const value = plainToInstance(SessionNotesDto, {
      version: 1,
      topic: ' Aljabar ',
      tutorNote: '',
    });
    expect(
      await validate(value, { whitelist: true, forbidNonWhitelisted: true }),
    ).toEqual([]);
    expect(value.topic).toBe('Aljabar');
  });
  it.each([
    { topic: ' ' },
    { topic: 'a'.repeat(2001) },
    { tutorNote: 'a'.repeat(10001) },
    { version: 0 },
    { attendance: [] },
  ])('rejects invalid notes or unrelated attendance: %j', async (overrides) => {
    const value = plainToInstance(SessionNotesDto, {
      version: 1,
      topic: 'Aljabar',
      ...overrides,
    });
    expect(
      (await validate(value, { whitelist: true, forbidNonWhitelisted: true }))
        .length,
    ).toBeGreaterThan(0);
  });
  it('rejects blank topics, invalid attendance, and duplicate students', async () => {
    const value = plainToInstance(SessionRecordDto, {
      version: 1,
      topic: '  ',
      attendance: [
        {
          studentId: 'b1d2f584-849f-4a8b-a526-02f24c88da00',
          status: 'unknown',
        },
        {
          studentId: 'b1d2f584-849f-4a8b-a526-02f24c88da00',
          status: 'present',
        },
      ],
    });
    const errors = await validate(value);
    expect(errors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['topic', 'attendance']),
    );
  });
  it('rejects timestamps and impossible dates in configuration boundaries', async () => {
    const errors = await validate(
      plainToInstance(ConfigurationInputDto, {
        effectiveFrom: '2026-02-30',
        effectiveUntil: '2026-10-01T00:00:00Z',
        schedules: [],
        studentIds: [],
      }),
    );
    expect(errors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['effectiveFrom', 'effectiveUntil']),
    );
  });
});
