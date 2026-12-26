import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { fromBufferPromise } from 'yauzl';

export const xlsxMimeType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const xlsxMaxFileSize = 1024 * 1024;
const maxExpandedSize = 20 * 1024 * 1024;
const worksheetRelationships = /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/;
const commentRelationshipType =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments';

export type WorkbookUpload = { originalname: string; buffer: Buffer };

export async function loadWorkbook(file: WorkbookUpload | undefined) {
  if (!file?.buffer.length || !/\.xlsx$/i.test(file.originalname)) {
    throw new BadRequestException('Pilih file Excel dengan format .xlsx.');
  }
  if (file.buffer.length > xlsxMaxFileSize) {
    throw new PayloadTooLargeException('Ukuran file maksimal 1 MB.');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    const buffer = await prepareArchive(file.buffer);
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer, {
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

  return workbook;
}

async function prepareArchive(buffer: Buffer): Promise<Buffer> {
  const zip = await fromBufferPromise(buffer, { strictFileNames: true });
  const names = new Set<string>();
  const updatedRelationships = new Map<string, string>();
  let expandedSize = 0;
  let manifest = '';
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
      const isManifest = name === '[content_types].xml';
      const isWorksheetRelationship = worksheetRelationships.test(name);
      const chunks: Buffer[] = [];
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        if ((isManifest || isWorksheetRelationship) && Buffer.isBuffer(chunk))
          chunks.push(chunk);
      }
      if (isManifest) {
        manifest = Buffer.concat(chunks).toString('utf8');
      } else if (isWorksheetRelationship) {
        const original = Buffer.concat(chunks).toString('utf8');
        const updated = omitCommentRelationships(original);
        if (updated !== original) {
          updatedRelationships.set(entry.fileName, updated);
        }
      }
    }
  } finally {
    zip.close();
  }
  if (
    !names.has('xl/workbook.xml') ||
    !names.has('_rels/.rels') ||
    !manifest.includes(`${xlsxMimeType}.main+xml`)
  ) {
    throw new Error('Missing XLSX workbook metadata');
  }
  if (!updatedRelationships.size) return buffer;

  const workbookZip = await JSZip.loadAsync(buffer);
  for (const [name, relationships] of updatedRelationships) {
    workbookZip.file(name, relationships);
  }
  return workbookZip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  });
}

function omitCommentRelationships(xml: string): string {
  // ExcelJS resolves legacy notes only in the layout it writes. Import reads cell values.
  if (!xml.includes(commentRelationshipType)) return xml;

  const parser = new SaxesParser();
  const openElements: number[] = [];
  const retained: string[] = [];
  let copyFrom = 0;
  parser.on('opentagstart', () => {
    openElements.push(xml.lastIndexOf('<', parser.position - 1));
  });
  parser.on('closetag', ({ name, attributes }) => {
    const start = openElements.pop();
    if (
      start !== undefined &&
      name === 'Relationship' &&
      attributes.Type === commentRelationshipType
    ) {
      retained.push(xml.slice(copyFrom, start));
      copyFrom = parser.position;
    }
  });
  parser.write(xml).close();
  retained.push(xml.slice(copyFrom));
  return retained.join('');
}

export const maxWorkbookDataRows = 500;

export function readDataRows(
  workbook: ExcelJS.Workbook,
  dataSheetName: string,
  headers: readonly string[],
  profileLabel: string,
): ExcelJS.Row[] {
  const sheet = workbook.getWorksheet(dataSheetName);
  if (!sheet)
    throw new BadRequestException(`Sheet ${dataSheetName} tidak ditemukan.`);
  const header = sheet.getRow(1);
  if (
    headers.some((label, index) => header.getCell(index + 1).value !== label) ||
    hasExtraColumns(header, headers.length)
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
    if (dataRows.length > maxWorkbookDataRows) {
      throw new BadRequestException(
        `File hanya boleh berisi maksimal ${maxWorkbookDataRows} ${profileLabel}.`,
      );
    }
  });
  if (!dataRows.length)
    throw new BadRequestException(`Isi minimal satu baris ${profileLabel}.`);

  return dataRows;
}

export function hasExtraColumns(
  row: ExcelJS.Row,
  columnCount: number,
): boolean {
  let extra = false;
  row.eachCell((cell, column) => {
    if (column > columnCount && !isBlank(cell.value)) extra = true;
  });
  return extra;
}

export function isBlank(value: ExcelJS.CellValue): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}
