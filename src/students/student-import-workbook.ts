import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import ExcelJS from 'exceljs';
import { fromBufferPromise } from 'yauzl';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import {
  StudentImportProfileDto,
  type StudentImportIssueDto,
} from './dto/student-import.dto.js';
import { StudentGender } from './entities/student.entity.js';

export const studentImportMimeType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const studentImportMaxFileSize = 1024 * 1024;
const maxExpandedSize = 20 * 1024 * 1024;
const maxDataRows = 500;
const dataSheetName = 'Data Siswa';

const columns = [
  { field: 'name', label: 'Nama Lengkap', width: 28 },
  { field: 'gender', label: 'Jenis Kelamin', width: 20 },
  { field: 'school', label: 'Sekolah', width: 30 },
  { field: 'educationLevel', label: 'Kelas', width: 20 },
  { field: 'address', label: 'Alamat', width: 42 },
  { field: 'phoneNumber', label: 'Nomor HP', width: 20 },
  { field: 'status', label: 'Status', width: 16 },
] as const;

const genderOptions = new Map([
  ['Perempuan', StudentGender.Female],
  ['Laki-laki', StudentGender.Male],
]);
const statusOptions = new Map([
  ['Aktif', EntityStatus.Active],
  ['Nonaktif', EntityStatus.Inactive],
]);
const educationOptions = Array.from({ length: 12 }, (_, index) => {
  const grade = index + 1;
  const stage = grade <= 6 ? 'SD' : grade <= 9 ? 'SMP' : 'SMA';
  return `${stage} Kelas ${grade}`;
});

export type StudentImportUpload = { originalname: string; buffer: Buffer };
export type StudentImportRow = {
  row: number;
  profile: StudentImportProfileDto;
};

export async function createStudentImportTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet(dataSheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  data.columns = columns.map(({ label, width }) => ({ header: label, width }));
  data.getColumn('F').numFmt = '@';
  const header = data.getRow(1);
  header.height = 24;
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF245048' },
  };
  header.alignment = { vertical: 'middle' };

  const dropdowns = [
    { column: 'B', choices: [...genderOptions.keys()], optional: false },
    { column: 'D', choices: educationOptions, optional: false },
    { column: 'G', choices: [...statusOptions.keys()], optional: true },
  ];
  for (const { column, choices, optional } of dropdowns) {
    const validation: ExcelJS.DataValidation = {
      type: 'list',
      allowBlank: optional,
      formulae: [`"${choices.join(',')}"`],
      showErrorMessage: true,
      errorStyle: 'stop',
      error: 'Pilih salah satu nilai dari daftar.',
    };
    for (let row = 2; row <= maxDataRows + 1; row++) {
      data.getCell(`${column}${row}`).dataValidation = validation;
    }
  }

  const guide = workbook.addWorksheet('Panduan');
  guide.columns = [{ width: 24 }, { width: 85 }];
  guide.getColumn(2).alignment = { vertical: 'middle', wrapText: true };
  guide.addRows([
    [
      'Cara mengisi',
      'Isi satu siswa per baris di sheet Data Siswa, mulai dari baris 2.',
    ],
    ['Kolom wajib', 'Nama Lengkap, Jenis Kelamin, Sekolah, Kelas, dan Alamat.'],
    ['Kolom opsional', 'Nomor HP dan Status. Status kosong berarti Aktif.'],
    ['Nomor HP', 'Isi sebagai teks agar nol di depan tetap tersimpan.'],
    [
      'Batas file',
      'Tambahkan 1–500 siswa. Simpan sebagai .xlsx dengan ukuran maksimal 1 MB.',
    ],
    [],
    ['Contoh kolom', 'Contoh isian'],
    ...columns.map(({ label }, index) => [
      label,
      [
        'Alya Putri',
        'Perempuan',
        'SMP Nusantara',
        'SMP Kelas 8',
        'Jl. Melati No. 5',
        '081234567890',
        'Aktif',
      ][index],
    ]),
  ]);
  guide.getRow(1).font = { bold: true };
  guide.getRow(7).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readStudentImportWorkbook(
  file: StudentImportUpload | undefined,
) {
  if (!file?.buffer.length || !/\.xlsx$/i.test(file.originalname)) {
    throw new BadRequestException('Pilih file Excel dengan format .xlsx.');
  }
  if (file.buffer.length > studentImportMaxFileSize) {
    throw new PayloadTooLargeException('Ukuran file maksimal 1 MB.');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await checkArchive(file.buffer);
    await workbook.xlsx.load(Uint8Array.from(file.buffer).buffer, {
      ignoreNodes: [
        'dataValidations',
        'mergeCells',
        'drawing',
        'picture',
        'conditionalFormatting',
      ],
    });
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeException) throw error;
    throw new BadRequestException(
      'File Excel tidak dapat dibaca. Gunakan template yang tersedia.',
    );
  }

  const sheet = workbook.getWorksheet(dataSheetName);
  if (!sheet)
    throw new BadRequestException('Sheet Data Siswa tidak ditemukan.');
  const header = sheet.getRow(1);
  if (
    columns.some(
      ({ label }, index) => header.getCell(index + 1).value !== label,
    ) ||
    hasExtraColumns(header)
  ) {
    throw new BadRequestException(
      'Judul dan urutan kolom harus sesuai dengan template.',
    );
  }

  const dataRows: ExcelJS.Row[] = [];
  sheet.eachRow((row) => {
    if (row.number === 1) return;
    let hasValue = false;
    row.eachCell((cell) => {
      if (!isBlank(cell.value)) hasValue = true;
    });
    if (hasValue) dataRows.push(row);
    if (dataRows.length > maxDataRows) {
      throw new BadRequestException(
        'File hanya boleh berisi maksimal 500 siswa.',
      );
    }
  });
  if (!dataRows.length)
    throw new BadRequestException('Isi minimal satu baris siswa.');

  const parsed = await Promise.all(dataRows.map(readRow));
  return {
    totalCount: dataRows.length,
    rows: parsed.flatMap(({ row }) => (row ? [row] : [])),
    issues: parsed.flatMap(({ issues }) => issues),
  };
}

async function checkArchive(buffer: Buffer): Promise<void> {
  const zip = await fromBufferPromise(buffer, { strictFileNames: true });
  const names = new Set<string>();
  let expandedSize = 0;
  const manifest: Buffer[] = [];
  try {
    if (zip.entryCount > 128)
      throw new PayloadTooLargeException('Struktur file Excel terlalu besar.');
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName.toLowerCase();
      if (
        names.has(name) ||
        name.includes('vbaproject') ||
        name.startsWith('xl/externallinks/')
      ) {
        throw new Error('Unsupported workbook entry');
      }
      names.add(name);
      expandedSize += entry.uncompressedSize;
      if (expandedSize > maxExpandedSize) {
        throw new PayloadTooLargeException('Isi file Excel terlalu besar.');
      }
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        if (name === '[content_types].xml' && Buffer.isBuffer(chunk))
          manifest.push(chunk);
      }
    }
  } finally {
    zip.close();
  }
  if (
    !names.has('xl/workbook.xml') ||
    !names.has('_rels/.rels') ||
    !Buffer.concat(manifest)
      .toString('utf8')
      .includes(`${studentImportMimeType}.main+xml`)
  ) {
    throw new Error('Missing XLSX workbook metadata');
  }
}

function hasExtraColumns(row: ExcelJS.Row): boolean {
  let extra = false;
  row.eachCell((cell, column) => {
    if (column > columns.length && !isBlank(cell.value)) extra = true;
  });
  return extra;
}

function isBlank(value: ExcelJS.CellValue): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

function getOption<T>(options: Map<string, T>, text: string | undefined) {
  return [...options].find(
    ([label]) => label.toLowerCase() === text?.toLowerCase(),
  )?.[1];
}

async function readRow(row: ExcelJS.Row): Promise<{
  row?: StudentImportRow;
  issues: StudentImportIssueDto[];
}> {
  const issues: StudentImportIssueDto[] = [];
  const values = new Map<string, string>();
  function addIssue(column: string | null, message: string) {
    issues.push({ row: row.number, column, message });
  }

  for (const [index, { field, label }] of columns.entries()) {
    const cell = row.getCell(index + 1);
    if (cell.type === ExcelJS.ValueType.Formula) {
      addIssue(label, 'Ganti rumus dengan nilai teks.');
    } else if (typeof cell.value === 'string' && !isBlank(cell.value)) {
      values.set(field, cell.value.trim());
    } else if (!isBlank(cell.value)) {
      addIssue(
        label,
        field === 'phoneNumber'
          ? 'Masukkan nomor HP sebagai teks agar nol di depan tetap tersimpan.'
          : 'Gunakan nilai teks.',
      );
    } else if (field !== 'phoneNumber' && field !== 'status') {
      addIssue(label, 'Kolom ini wajib diisi.');
    }
  }
  if (hasExtraColumns(row))
    addIssue(null, 'Hapus isian di luar kolom template.');

  const gender = getOption(genderOptions, values.get('gender'));
  const gradeText = values.get('educationLevel');
  const grade = educationOptions.find(
    (label) => label.toLowerCase() === gradeText?.toLowerCase(),
  );
  const statusText = values.get('status');
  const status = statusText
    ? getOption(statusOptions, statusText)
    : EntityStatus.Active;
  if (values.has('gender') && !gender)
    addIssue('Jenis Kelamin', 'Pilih Perempuan atau Laki-laki.');
  if (gradeText && !grade)
    addIssue('Kelas', 'Pilih kelas dari daftar di template.');
  if (statusText && !status) addIssue('Status', 'Pilih Aktif atau Nonaktif.');

  const profile = plainToInstance(StudentImportProfileDto, {
    name: values.get('name'),
    gender,
    school: values.get('school'),
    educationLevel: grade,
    address: values.get('address'),
    phoneNumber: values.get('phoneNumber') ?? null,
    status,
  });
  for (const { property, constraints } of await validate(profile)) {
    const column =
      columns.find(({ field }) => field === property)?.label ?? null;
    if (issues.some((issue) => issue.column === column)) continue;
    const lengthMessage = constraints?.maxLength ?? constraints?.minLength;
    const count = lengthMessage?.match(/\b\d+\b/)?.[0];
    const message = count
      ? `Isi ${constraints?.maxLength ? 'maksimal' : 'minimal'} ${count} karakter.`
      : 'Periksa nilai kolom ini.';
    addIssue(column, message);
  }

  return {
    row: issues.length ? undefined : { row: row.number, profile },
    issues,
  };
}
