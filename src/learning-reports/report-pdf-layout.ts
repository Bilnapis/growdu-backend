import { maxTenantLogoPixels } from '../common/pdf/tenant-pdf-logo-image.js';
import { tenantPdfColors } from '../common/pdf/tenant-pdf-theme.js';
import { attendance } from './report-rules.js';
import type {
  ReportContent,
  ReportNote,
  ReportSnapshot,
} from './report-types.js';

export interface ReportPdfSection {
  snapshot: ReportSnapshot;
  notes: ReportNote[];
  content: ReportContent;
}

interface ReportLayout {
  sections: ReportPdfSection[];
  snapshot: ReportSnapshot;
  period: string;
  studentId?: string;
  primaryColor: string;
  logo: Buffer | null;
}

interface TextStyle {
  bold?: boolean;
  size?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  lineGap?: number;
}

const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
const lineGap = 2.5;
const periodFormat = new Intl.DateTimeFormat('id-ID', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const numberFormat = new Intl.NumberFormat('id-ID');

export function renderLearningReport(
  doc: PDFKit.PDFDocument,
  report: ReportLayout,
) {
  const colors = tenantPdfColors(report.primaryColor);
  const { snapshot, logo, studentId } = report;
  const student = snapshot.sessions
    .flatMap((session) => session.students)
    .find((entry) => entry.id === studentId);
  const left = doc.page.margins.left;
  const top = doc.page.margins.top;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const bottom = doc.page.height - 64;
  const title = 'Laporan Perkembangan Belajar';
  const period = periodFormat.format(new Date(report.period + '-01T00:00:00Z'));
  const heading = { bold: true, color: colors.accentText };
  const labelStyle = { bold: true };
  const labelWidth = 123;
  const valueIndent = labelWidth + 10;
  const small = { size: 8.5, color: colors.muted };
  const cellPadding = 5;
  const labelColumnWidth = 170;
  const rowLabelStyle = { ...labelStyle, lineGap: 1 };
  const rowValueStyle = { lineGap: 1 };
  const labelCellWidth = labelColumnWidth - cellPadding * 2;
  const valueCellWidth = width - labelColumnWidth - cellPadding * 2;

  const style = (options: TextStyle) =>
    doc
      .font(options.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(options.size ?? 10)
      .fillColor(options.color ?? colors.text);
  const height = (value: string, textWidth = width, options: TextStyle = {}) =>
    style(options).heightOfString(value, {
      width: textWidth,
      lineGap: options.lineGap ?? lineGap,
    });
  const write = (
    value: string,
    x: number,
    y: number,
    textWidth = width,
    options: TextStyle = {},
  ) => {
    style(options).text(value, x, y, {
      width: textWidth,
      lineGap: options.lineGap ?? lineGap,
      align: options.align,
    });
    return doc.y;
  };
  const rule = (y: number, color = colors.rule, weight = 0.7) =>
    doc
      .save()
      .strokeColor(color)
      .lineWidth(weight)
      .moveTo(left, y)
      .lineTo(right, y)
      .stroke()
      .restore();

  let y = top;
  let activeTutor = '';
  const continuedHeaderEnd = () =>
    activeTutor ? top + 16 + height(activeTutor, width, small) : top + 11;
  const nextPage = () => {
    doc.addPage();
    write(title, left, top, width - 135, { ...heading, size: 9 });
    write(period, right - 125, top, 125, { ...small, align: 'right' });
    if (activeTutor) write(activeTutor, left, top + 16, width, small);
    const headerEnd = continuedHeaderEnd();
    rule(headerEnd + 8);
    y = headerEnd + 22;
  };
  const ensureSpace = (required: number) => {
    if (y + required > bottom) nextPage();
  };
  const field = (label: string, value: string) => {
    const textWidth = width - valueIndent;
    const fieldHeight = height(value, textWidth);
    ensureSpace(fieldHeight);
    write(label, left, y, labelWidth, labelStyle);
    write(':', left + labelWidth, y, 10);
    write(value, left + valueIndent, y, textWidth);
    y += fieldHeight + 7;
  };

  const valueHeight = (value: string) =>
    height(value, valueCellWidth, rowValueStyle);
  const rowHeight = (label: string, value: string) =>
    Math.max(height(label, labelCellWidth, rowLabelStyle), valueHeight(value)) +
    cellPadding * 2;
  const fitValue = (value: string, available: number) => {
    if (valueHeight(value) <= available) return value.length;
    let low = 1;
    let high = value.length;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (valueHeight(value.slice(0, middle)) <= available) low = middle + 1;
      else high = middle - 1;
    }
    if (!/\s/.test(value[high] ?? '')) {
      const lastBreak = value.slice(0, high).search(/\s\S*$/);
      if (lastBreak > 0) return lastBreak;
    }
    return high;
  };
  const row = (label: string, value: string) => {
    let remaining = value.trim() || '-';
    const fullHeight = rowHeight(label, remaining);
    const freshPageHeight = bottom - continuedHeaderEnd() - 22;
    if (fullHeight <= freshPageHeight) ensureSpace(fullHeight);

    let rowLabel = label;
    while (remaining) {
      ensureSpace(rowHeight(rowLabel, 'Ag'));
      const end = fitValue(remaining, bottom - y - cellPadding * 2);
      const text = remaining.slice(0, end).trimEnd();
      const drawnHeight = rowHeight(rowLabel, text);
      doc
        .save()
        .strokeColor('#252525')
        .lineWidth(0.65)
        .rect(left, y, width, drawnHeight)
        .moveTo(left + labelColumnWidth, y)
        .lineTo(left + labelColumnWidth, y + drawnHeight)
        .stroke()
        .restore();
      write(
        rowLabel,
        left + cellPadding,
        y + cellPadding,
        labelCellWidth,
        rowLabelStyle,
      );
      write(
        text,
        left + labelColumnWidth + cellPadding,
        y + cellPadding,
        valueCellWidth,
        rowValueStyle,
      );
      y += drawnHeight;
      remaining = remaining.slice(end).trimStart();
      if (remaining) {
        nextPage();
        rowLabel = label + ' (lanjutan)';
      }
    }
  };

  const metaWidth = 190;
  const brandWidth = width - metaWidth - 18;
  const logoSize = 44;
  let logoInset = 0;
  let logoBottom = top;
  if (logo) {
    try {
      const image = (
        doc as PDFKit.PDFDocument & {
          openImage(source: Buffer): { width: number; height: number };
        }
      ).openImage(logo);
      if (
        image.width > 0 &&
        image.height > 0 &&
        image.width * image.height <= maxTenantLogoPixels
      ) {
        doc.image(logo, left, top, {
          fit: [logoSize, logoSize],
          align: 'center',
          valign: 'center',
        });
        logoInset = logoSize + 11;
        logoBottom = top + logoSize;
      }
    } catch {
      // Laporan tetap tersedia jika logo tidak dapat dirender.
    }
  }
  const brandEnd = write(
    compact(snapshot.tenantName),
    left + logoInset,
    top,
    brandWidth - logoInset,
    { ...heading, size: 19 },
  );
  const metaX = right - metaWidth;
  const titleEnd = write(title, metaX, top, metaWidth, {
    bold: true,
    size: 17,
    align: 'right',
  });
  const headerEnd = student
    ? titleEnd
    : write(period, metaX, titleEnd + 4, metaWidth, {
        ...small,
        align: 'right',
      });
  y = Math.max(brandEnd, headerEnd, logoBottom) + 6;
  rule(y, colors.accent, 1.4);
  y += 17;

  if (student) {
    field('Nama Siswa', compact(student.name));
    field('Kelas', compact(student.educationLevel) || '-');
    field('Sekolah', compact(student.school) || '-');
  }
  field(
    student ? 'Kelompok Belajar' : 'Kelompok (Internal)',
    compact(snapshot.groupName),
  );
  if (student) field('Periode', period);

  const tutorHeadingStyle = { ...heading, size: 12 };
  for (const [index, section] of report.sections.entries()) {
    const tutor = compact(section.snapshot.tutorName) || '-';
    const tutorHeading = `Laporan Tentor ${index + 1}: ${tutor}`;
    const subject = compact(section.snapshot.subject) || '-';
    activeTutor = '';
    const sectionGap = index === 0 ? 5 : 14;
    ensureSpace(
      sectionGap +
        height(tutorHeading, width, tutorHeadingStyle) +
        3 +
        rowHeight('Mata Pelajaran', subject),
    );
    activeTutor = tutorHeading;
    y = write(tutorHeading, left, y + sectionGap, width, tutorHeadingStyle) + 3;

    const students = new Map(
      section.snapshot.sessions
        .flatMap((session) => session.students)
        .map((entry) => [entry.id, entry]),
    );
    const notes = section.notes.flatMap(({ studentId, note }) => {
      const target = students.get(studentId);
      if (!target || !note.trim()) return [];
      return [
        student ? note.trim() : compact(target.name) + ' - ' + note.trim(),
      ];
    });

    const counts = attendance(section.snapshot.sessions);
    const presences: [string, number][] = [
      ['Hadir', counts.present],
      ['Izin', counts.excused],
      ['Sakit', counts.sick],
      ['Alpha', counts.absent],
    ];
    if (counts.pending > 0) presences.push(['Belum diisi', counts.pending]);
    const attendanceSummary = presences
      .map(([label, count]) => `${label}: ${numberFormat.format(count)}`)
      .join(', ');

    for (const [label, value] of [
      ['Mata Pelajaran', subject],
      ['Materi Pembelajaran', section.content.material],
      ['Perkembangan & penguasaan konsep', section.content.progress],
      ['Hal yang perlu ditingkatkan & tindak lanjut', section.content.followUp],
      ['Catatan Orang Tua', section.content.parentNote],
      ['Catatan Khusus', notes.join('\n')],
      ['Presensi', attendanceSummary],
    ]) {
      row(label, value);
    }
  }

  const pages = doc.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    doc.switchToPage(index);
    const footerY = doc.page.height - 45;
    rule(footerY);
    write(
      'Laporan Perkembangan Belajar / ' + period,
      left,
      footerY + 8,
      width - 90,
      small,
    );
    write(
      `${index - pages.start + 1} / ${pages.count}`,
      right - 80,
      footerY + 8,
      80,
      {
        ...small,
        align: 'right',
      },
    );
  }
}
