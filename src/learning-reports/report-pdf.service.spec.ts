import { inflateSync } from 'node:zlib';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import appConfig from '../config/app.config.js';
import { ReportPdfService } from './report-pdf.service.js';
import { ReportsService } from './reports.service.js';

function pageText(buffer: Buffer): string[] {
  // PDFKit writes each page's text in its own compressed content stream.
  return [
    ...buffer
      .toString('latin1')
      .matchAll(/\/Length (\d+)\s*\/Filter \/FlateDecode\s*>>\s*stream\r?\n/g),
  ]
    .map((match) => {
      const start = match.index + match[0].length;
      const content = inflateSync(
        buffer.subarray(start, start + Number(match[1])),
      ).toString('latin1');
      return [...content.matchAll(/\[(.*?)\]\s*TJ/g)]
        .map((line) =>
          [...line[1].matchAll(/<([0-9a-f]+)>/gi)]
            .map((part) => Buffer.from(part[1], 'hex').toString('latin1'))
            .join(''),
        )
        .join('\n');
    })
    .filter(Boolean);
}

describe('ReportPdfService', () => {
  it('keeps long student reports paginated and excludes other students’ notes', async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportPdfService,
        { provide: ReportsService, useValue: {} },
        {
          provide: appConfig.KEY,
          useValue: { publicBaseUrl: 'https://api.growdu.test' },
        },
        {
          provide: DataSource,
          useValue: {
            manager: {
              findOne: async () => ({ primaryColor: '#1F8FE5', logoUrl: null }),
            },
          },
        },
      ],
    }).compile();
    try {
      const service = module.get(ReportPdfService);
      const student = {
        id: 'student-id',
        name: 'Nadia Putri',
        school: 'SMP Nusantara',
        educationLevel: 'Kelas 8',
        status: 'present' as const,
      };
      const result = await service.render(
        'tenant-id',
        {
          contributions: [
            {
              published: {
                snapshot: {
                  tenantName: 'Bimbel GrowDu',
                  groupName: 'Kelompok A',
                  tutorName: 'Rizka Putri',
                  subject: 'Matematika',
                  sessions: [
                    {
                      id: 'session-id',
                      version: 1,
                      date: '2026-12-01',
                      status: 'completed',
                      students: [
                        student,
                        { ...student, id: 'other-student', name: 'Siswa Lain' },
                      ],
                    },
                  ],
                },
                content: {
                  material: 'Persamaan linear.',
                  progress:
                    'Latihan persamaan linear. '.repeat(350) +
                    '\nKalimat akhir.',
                  followUp: 'Lanjutkan latihan mandiri.',
                  parentNote: '',
                },
                notes: [
                  { studentId: student.id, note: 'Aktif berdiskusi.' },
                  { studentId: 'other-student', note: 'Catatan siswa lain.' },
                ],
              },
            },
          ],
        },
        'group-id',
        '2026-12',
        student.id,
      );

      const pages = pageText(result.buffer);
      const reportText = pages.join(' ').replace(/\s+/g, ' ');
      expect(pages.length).toBeGreaterThan(1);
      expect(result.filename).toBe('laporan-2026-12-student-id.pdf');
      expect(pages[0]).toContain('Desember 2026');
      expect(reportText).not.toMatch(/Terbit lengkap|Terbit sebagian/);
      expect(pages[0]).toContain('Nadia Putri');
      expect(pages[0]).toContain('Nama Siswa');
      expect(pages[0]).toContain('Laporan Tentor 1: Rizka Putri');
      expect(pages[0]).toContain('Mata Pelajaran');
      expect(pages[0].replace(/\s+/g, ' ')).toContain(
        'Perkembangan & penguasaan konsep',
      );
      expect(reportText).toContain('tindak lanjut');
      expect(reportText).toContain('Catatan Orang Tua');
      expect(reportText).toContain('Catatan Khusus');
      expect(pages.at(-1)).toContain('Hadir: 1, Izin: 0, Sakit: 0, Alpha: 0');
      for (const [index, page] of pages.entries()) {
        expect(page).toContain(`${index + 1} / ${pages.length}`);
        expect(page).not.toMatch(/Siswa Lain|Catatan siswa lain/);
      }
      expect(reportText).toContain('Kalimat akhir.');
      expect(reportText).toContain('Aktif berdiskusi.');
    } finally {
      await module.close();
    }
  });
});
