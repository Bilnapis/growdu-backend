import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import ExcelJS from 'exceljs';
import { EntityStatus } from '../common/enums/entity-status.enum.js';
import {
  hasExtraColumns,
  isBlank,
  loadWorkbook,
  maxWorkbookDataRows,
  readDataRows,
  type WorkbookUpload,
} from '../common/xlsx/workbook-upload.js';
import {
  ParentImportProfileDto,
  type ParentImportIssueDto,
} from './dto/parent-import.dto.js';

const dataSheetName = 'Data Orang Tua';
const columns = [
  { field: 'name', label: 'Nama Lengkap', width: 30, example: 'Rina Putri' },
  {
    field: 'phoneNumber',
    label: 'Nomor HP',
    width: 22,
    example: '081234567890',
  },
  {
    field: 'contactEmail',
    label: 'Email Kontak',
    width: 36,
    example: 'rina@example.com',
  },
  { field: 'status', label: 'Status', width: 16, example: 'Aktif' },
] as const;
const statusOptions = [
  { label: 'Aktif', value: EntityStatus.Active },
  { label: 'Nonaktif', value: EntityStatus.Inactive },
];

export async function createParentImportTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet(dataSheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  data.columns = columns.map(({ label, width }) => ({ header: label, width }));
  data.getColumn('B').numFmt = '@';
  data.getColumn('C').numFmt = '@';

  const header = data.getRow(1);
  header.height = 24;
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF245048' },
  };
  header.alignment = { vertical: 'middle' };

  const statusValidation: ExcelJS.DataValidation = {
    type: 'list',
    allowBlank: true,
    formulae: [`"${statusOptions.map(({ label }) => label).join(',')}"`],
    showErrorMessage: true,
    errorStyle: 'stop',
    error: 'Pilih Aktif atau Nonaktif.',
  };
  for (let row = 2; row <= maxWorkbookDataRows + 1; row++) {
    data.getCell(`D${row}`).dataValidation = statusValidation;
  }

  const guide = workbook.addWorksheet('Panduan');
  guide.columns = [{ width: 24 }, { width: 85 }];
  guide.getColumn(2).alignment = { vertical: 'middle', wrapText: true };
  guide.addRows([
    [
      'Cara mengisi',
      'Isi satu profil per baris di sheet Data Orang Tua, mulai dari baris 2.',
    ],
    ['Kolom wajib', 'Nama Lengkap, Nomor HP, dan Email Kontak.'],
    ['Kolom opsional', 'Status. Kosongkan untuk menggunakan status Aktif.'],
    ['Nomor HP', 'Isi sebagai teks agar nol di depan tetap tersimpan.'],
    [
      'Batas file',
      `Isi 1–${maxWorkbookDataRows} profil. Simpan sebagai .xlsx dengan ukuran maksimal 1 MB.`,
    ],
    [],
    ['Contoh kolom', 'Contoh isian'],
    ...columns.map(({ label, example }) => [label, example]),
  ]);
  guide.getRow(1).font = { bold: true };
  guide.getRow(7).font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readParentImportWorkbook(
  file: WorkbookUpload | undefined,
) {
  const workbook = await loadWorkbook(file);
  const dataRows = readDataRows(
    workbook,
    dataSheetName,
    columns.map(({ label }) => label),
    'orang tua',
  );
  const parsed = await Promise.all(dataRows.map(readRow));
  return {
    totalCount: dataRows.length,
    rows: parsed.flatMap(({ row }) => (row ? [row] : [])),
    issues: parsed.flatMap(({ issues }) => issues),
  };
}

async function readRow(row: ExcelJS.Row) {
  const issues: ParentImportIssueDto[] = [];
  const values = new Map<string, string>();
  function addIssue(column: string | null, message: string) {
    issues.push({ row: row.number, column, message });
  }

  for (const [index, { field, label }] of columns.entries()) {
    const cell = row.getCell(index + 1);
    const value =
      field === 'contactEmail' && cell.type === ExcelJS.ValueType.Hyperlink
        ? cell.text
        : cell.value;
    if (cell.type === ExcelJS.ValueType.Formula) {
      addIssue(label, 'Ganti rumus dengan nilai teks.');
    } else if (isBlank(value)) {
      if (field !== 'status') addIssue(label, 'Kolom ini wajib diisi.');
    } else if (typeof value === 'string') {
      values.set(field, value.trim());
    } else {
      addIssue(
        label,
        field === 'phoneNumber'
          ? 'Masukkan nomor HP sebagai teks agar nol di depan tetap tersimpan.'
          : 'Gunakan nilai teks.',
      );
    }
  }
  if (hasExtraColumns(row, columns.length)) {
    addIssue(null, 'Hapus isian di luar kolom template.');
  }

  const statusText = values.get('status');
  const status = statusText
    ? statusOptions.find(
        ({ label }) => label.toLowerCase() === statusText.toLowerCase(),
      )?.value
    : EntityStatus.Active;
  if (statusText && !status) addIssue('Status', 'Pilih Aktif atau Nonaktif.');

  const profile = plainToInstance(ParentImportProfileDto, {
    name: values.get('name'),
    phoneNumber: values.get('phoneNumber'),
    contactEmail: values.get('contactEmail'),
    status,
  });
  for (const { property, constraints } of await validate(profile)) {
    const column =
      columns.find(({ field }) => field === property)?.label ?? null;
    if (issues.some((issue) => issue.column === column)) continue;

    const lengthMessage = constraints?.maxLength ?? constraints?.minLength;
    const count = lengthMessage?.match(/\b\d+\b/)?.[0];
    if (count) {
      addIssue(
        column,
        `Isi ${constraints?.maxLength ? 'maksimal' : 'minimal'} ${count} karakter.`,
      );
    } else {
      addIssue(
        column,
        constraints?.isEmail
          ? 'Periksa format email kontak.'
          : 'Periksa nilai kolom ini.',
      );
    }
  }

  return {
    row: issues.length ? undefined : { row: row.number, profile },
    issues,
  };
}
