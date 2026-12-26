import { xlsxMaxFileSize } from '../common/xlsx/workbook-upload.js';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import {
  createStudentImportTemplate,
  readStudentImportWorkbook,
} from './student-import-workbook.js';

const profile = [
  'Nadia Putri',
  'Perempuan',
  'SMP Merdeka',
  'SMP Kelas 8',
  'Jalan Melati',
  '0812345678',
];

async function template() {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    Uint8Array.from(await createStudentImportTemplate()).buffer,
  );
  const sheet = workbook.getWorksheet('Data Siswa');
  if (!sheet) throw new Error('Missing template sheet');
  return { workbook, sheet };
}

async function upload(workbook: ExcelJS.Workbook) {
  return {
    originalname: 'siswa.xlsx',
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}

describe('student import workbook', () => {
  it('provides the seven profile columns and dropdowns in a workbook that can be imported', async () => {
    const { workbook, sheet } = await template();
    expect(workbook.getWorksheet('Panduan')).toBeDefined();
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Nama Lengkap',
      'Jenis Kelamin',
      'Sekolah',
      'Kelas',
      'Alamat',
      'Nomor HP',
      'Status',
    ]);
    expect(sheet.getColumn('F').numFmt).toBe('@');
    expect(sheet.getCell('B501').dataValidation.type).toBe('list');
    sheet.getRow(4).values = profile;
    sheet.getRow(6).values = [
      'Nadia Lestari',
      ...profile.slice(1, 5),
      null,
      'Nonaktif',
    ];
    const result = await readStudentImportWorkbook(await upload(workbook));
    expect(result.totalCount).toBe(2);
    expect(result.issues).toEqual([]);
    expect(result.rows).toMatchObject([
      {
        row: 4,
        profile: {
          name: profile[0],
          phoneNumber: '0812345678',
          status: EntityStatus.Active,
        },
      },
      {
        row: 6,
        profile: {
          name: 'Nadia Lestari',
          phoneNumber: null,
          status: EntityStatus.Inactive,
        },
      },
    ]);
  });

  it('reports original row numbers for formula, numeric phone, and invalid profile fields', async () => {
    const { workbook, sheet } = await template();
    sheet.getRow(3).values = profile;
    sheet.getCell('E3').value = { formula: '1+1', result: 2 };
    sheet.getCell('F3').value = 812345678;
    sheet.getRow(5).values = ['A', 'X', 'SMP Merdeka', '8', '', null, 'X'];
    const result = await readStudentImportWorkbook(await upload(workbook));
    expect(result.totalCount).toBe(2);
    expect(result.rows).toEqual([]);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        { row: 3, column: 'Alamat', message: 'Ganti rumus dengan nilai teks.' },
        expect.objectContaining({ row: 3, column: 'Nomor HP' }),
        expect.objectContaining({ row: 5, column: 'Nama Lengkap' }),
        expect.objectContaining({ row: 5, column: 'Jenis Kelamin' }),
        expect.objectContaining({ row: 5, column: 'Kelas' }),
        expect.objectContaining({ row: 5, column: 'Alamat' }),
        expect.objectContaining({ row: 5, column: 'Status' }),
      ]),
    );
  });

  it('rejects missing headers, malformed archives and oversized uploads', async () => {
    const { workbook, sheet } = await template();
    sheet.getCell('A1').value = 'Kode Siswa';
    await expect(
      readStudentImportWorkbook(await upload(workbook)),
    ).rejects.toThrow('Judul dan urutan');
    await expect(
      readStudentImportWorkbook({
        originalname: 'siswa.xlsx',
        buffer: Buffer.from('not an xlsx'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      readStudentImportWorkbook({
        originalname: 'siswa.xlsx',
        buffer: Buffer.alloc(xlsxMaxFileSize + 1),
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('rejects a workbook with no students or more than 500 students', async () => {
    const { workbook, sheet } = await template();
    await expect(
      readStudentImportWorkbook(await upload(workbook)),
    ).rejects.toThrow('minimal satu');
    for (let row = 2; row <= 502; row++) sheet.getRow(row).values = profile;
    await expect(
      readStudentImportWorkbook(await upload(workbook)),
    ).rejects.toThrow('maksimal 500');
  });
});
