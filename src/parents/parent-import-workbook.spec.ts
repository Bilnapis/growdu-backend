import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import {
  maxWorkbookDataRows,
  xlsxMaxFileSize,
} from '../common/xlsx/workbook-upload.js';
import {
  createParentImportTemplate,
  readParentImportWorkbook,
} from './parent-import-workbook.js';

const validProfile = ['Rina Putri', '081234567890', 'rina@example.com'];

async function openTemplate() {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    Uint8Array.from(await createParentImportTemplate()).buffer,
  );
  return { workbook, sheet: workbook.getWorksheet('Data Orang Tua')! };
}

async function read(workbook: ExcelJS.Workbook) {
  return readParentImportWorkbook({
    originalname: 'orang-tua.xlsx',
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  });
}

describe('Parent import workbook', () => {
  it('generates a blank template and reads text phone numbers, status, and email labels', async () => {
    const { workbook, sheet } = await openTemplate();
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Nama Lengkap',
      'Nomor HP',
      'Email Kontak',
      'Status',
    ]);
    expect(sheet.getCell('B2').numFmt).toBe('@');
    expect(sheet.getCell('D2').dataValidation.formulae).toEqual([
      '"Aktif,Nonaktif"',
    ]);
    expect(workbook.getWorksheet('Panduan')).toBeDefined();
    await expect(read(workbook)).rejects.toThrow(BadRequestException);

    sheet.getRow(3).values = [
      ' Rina Putri ',
      validProfile[1],
      ' RINA@EXAMPLE.COM ',
    ];
    sheet.getRow(5).values = [
      ...validProfile.slice(0, 2),
      { text: 'kontak@example.com', hyperlink: 'mailto:kontak@example.com' },
      ' nonaktif ',
    ];
    await expect(read(workbook)).resolves.toEqual({
      totalCount: 2,
      issues: [],
      rows: [
        {
          row: 3,
          profile: {
            name: 'Rina Putri',
            phoneNumber: '081234567890',
            contactEmail: 'rina@example.com',
            status: EntityStatus.Active,
          },
        },
        {
          row: 5,
          profile: {
            name: 'Rina Putri',
            phoneNumber: '081234567890',
            contactEmail: 'kontak@example.com',
            status: EntityStatus.Inactive,
          },
        },
      ],
    });
  });

  it('returns each invalid cell with its actual worksheet row and column', async () => {
    const { workbook, sheet } = await openTemplate();
    sheet.getRow(5).values = [
      'A',
      81234567890,
      'invalid email',
      'Dihapus',
      'kolom tambahan',
    ];
    sheet.getRow(9).values = [{ formula: '1+1', result: 2 }, validProfile[1]];

    const result = await read(workbook);
    expect(result.totalCount).toBe(2);
    expect(result.rows).toEqual([]);
    expect(result.issues.map(({ row, column }) => [row, column])).toEqual(
      expect.arrayContaining([
        [5, 'Nama Lengkap'],
        [5, 'Nomor HP'],
        [5, 'Email Kontak'],
        [5, 'Status'],
        [5, null],
        [9, 'Nama Lengkap'],
        [9, 'Email Kontak'],
      ]),
    );
  });

  it('reads profiles and preserves email links when the workbook contains package-relative legacy notes', async () => {
    const { workbook, sheet } = await openTemplate();
    const [name, phoneNumber, contactEmail] = validProfile;
    sheet.getRow(2).values = [
      name,
      phoneNumber,
      { text: contactEmail, hyperlink: `mailto:${contactEmail}` },
    ];
    sheet.getCell('A2').note = 'Catatan contoh';

    const archive = await JSZip.loadAsync(
      Buffer.from(await workbook.xlsx.writeBuffer()),
    );
    const worksheetRels = 'xl/worksheets/_rels/sheet1.xml.rels';
    const comments = 'xl/comments1.xml';
    const vml = 'xl/drawings/vmlDrawing1.vml';
    archive.file(
      worksheetRels,
      (await archive.file(worksheetRels)!.async('string'))
        .replace('../comments1.xml', '/xl/comments/comment1.xml')
        .replace(
          '../drawings/vmlDrawing1.vml',
          '/xl/drawings/commentsDrawing1.vml',
        ),
    );
    archive.file(
      'xl/comments/comment1.xml',
      await archive.file(comments)!.async('nodebuffer'),
    );
    archive.file(
      'xl/drawings/commentsDrawing1.vml',
      await archive.file(vml)!.async('nodebuffer'),
    );
    archive.remove(comments);
    archive.remove(vml);
    archive.file(
      '[Content_Types].xml',
      (await archive.file('[Content_Types].xml')!.async('string')).replace(
        '/xl/comments1.xml',
        '/xl/comments/comment1.xml',
      ),
    );

    await expect(
      readParentImportWorkbook({
        originalname: 'orang-tua.xlsx',
        buffer: await archive.generateAsync({ type: 'nodebuffer' }),
      }),
    ).resolves.toEqual({
      totalCount: 1,
      rows: [
        {
          row: 2,
          profile: {
            name,
            phoneNumber,
            contactEmail,
            status: EntityStatus.Active,
          },
        },
      ],
      issues: [],
    });
  });

  it('rejects corrupt workbooks, oversized files, and mismatched headers', async () => {
    await expect(
      readParentImportWorkbook({
        originalname: 'orang-tua.xlsx',
        buffer: Buffer.from('bukan excel'),
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      readParentImportWorkbook({
        originalname: 'orang-tua.xlsx',
        buffer: Buffer.alloc(xlsxMaxFileSize + 1),
      }),
    ).rejects.toThrow(PayloadTooLargeException);

    const { workbook, sheet } = await openTemplate();
    sheet.getCell('B1').value = 'Email Kontak';
    await expect(read(workbook)).rejects.toThrow(
      'Judul dan urutan kolom harus sesuai dengan template.',
    );
  });

  it('accepts 500 data rows and rejects additional data rows', async () => {
    const { workbook, sheet } = await openTemplate();
    for (let row = 2; row <= maxWorkbookDataRows + 1; row++) {
      sheet.getRow(row).values = validProfile;
    }
    await expect(read(workbook)).resolves.toMatchObject({ totalCount: 500 });
    sheet.getRow(maxWorkbookDataRows + 2).values = validProfile;
    await expect(read(workbook)).rejects.toThrow(
      'File hanya boleh berisi maksimal 500 orang tua.',
    );
  });
});
