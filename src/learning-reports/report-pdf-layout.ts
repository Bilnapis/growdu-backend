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
  number: number;
}

interface ReportLayout {
  sections: ReportPdfSection[];
  snapshot: ReportSnapshot;
  status: string;
  published: number;
  required: number;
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
  indent?: number;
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

  const style = (options: TextStyle) =>
    doc
      .font(options.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(options.size ?? 10)
      .fillColor(options.color ?? colors.text);
  const height = (value: string, textWidth = width, options: TextStyle = {}) =>
    style(options).heightOfString(value, {
      width: textWidth,
      lineGap,
      indent: options.indent,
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
      lineGap,
      align: options.align,
      indent: options.indent,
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
  const nextPage = () => {
    doc.addPage();
    write(title, left, top, width - 135, { ...heading, size: 9 });
    write(period, right - 125, top, 125, { ...small, align: 'right' });
    const headerEnd = activeTutor
      ? write(activeTutor, left, top + 16, width, small)
      : top + 11;
    rule(headerEnd + 8);
    y = headerEnd + 22;
  };
  const ensureSpace = (required: number) => {
    if (y + required > bottom) nextPage();
  };
  const field = (label: string, value: string, narrative = false) => {
    let remaining = value.trim();
    if (!remaining) return;

    const textX = narrative ? left : left + valueIndent;
    const textWidth = right - textX;
    let firstLineStyle = { indent: narrative ? valueIndent : 0 };
    const minimum = Math.min(
      height(remaining, textWidth, firstLineStyle),
      height('Ag\nAg'),
    );
    ensureSpace(minimum + 1);
    write(label, left, y, labelWidth, labelStyle);
    write(':', left + labelWidth, y, 10);

    while (remaining) {
      const available = bottom - y - 1;
      let end = remaining.length;
      if (height(remaining, textWidth, firstLineStyle) > available) {
        let low = 1;
        let high = remaining.length;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          if (
            height(remaining.slice(0, middle), textWidth, firstLineStyle) <=
            available
          )
            low = middle + 1;
          else high = middle - 1;
        }
        end = high;
        if (!/\s/.test(remaining[end] ?? '')) {
          const lastBreak = remaining.slice(0, end).search(/\s\S*$/);
          if (lastBreak > 0) end = lastBreak;
        }
      }
      y = write(
        remaining.slice(0, end).trimEnd(),
        textX,
        y,
        textWidth,
        firstLineStyle,
      );
      remaining = remaining.slice(end).trimStart();
      if (remaining) {
        nextPage();
        y = write(label + ' (lanjutan)', left, y, width, labelStyle) + 4;
        firstLineStyle = { indent: 0 };
      }
    }
    y += 7;
  };

  const metaWidth = 190;
  const brandWidth = width - metaWidth - 18;
  let logoWidth = 0;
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
          fit: [44, 44],
          align: 'center',
          valign: 'center',
        });
        logoWidth = 55;
      }
    } catch {
      // Laporan tetap tersedia jika logo tidak dapat dirender.
    }
  }
  const brandEnd = write(
    compact(snapshot.tenantName),
    left + logoWidth,
    top,
    brandWidth - logoWidth,
    { ...heading, size: 19 },
  );
  const metaX = right - metaWidth;
  const titleEnd = write(title, metaX, top, metaWidth, {
    bold: true,
    size: 17,
    align: 'right',
  });
  const periodEnd = write(period, metaX, titleEnd + 4, metaWidth, {
    ...small,
    align: 'right',
  });
  const publication =
    report.status === 'published'
      ? 'Terbit lengkap'
      : `Terbit sebagian (${report.published}/${report.required} tentor)`;
  const publicationEnd = write(publication, metaX, periodEnd + 4, metaWidth, {
    ...heading,
    align: 'right',
    size: 9,
  });
  y = Math.max(brandEnd, publicationEnd, top + logoWidth) + 12;
  rule(y, colors.accent, 1.4);
  y += 17;

  const student = snapshot.sessions
    .flatMap((session) => session.students)
    .find((entry) => entry.id === studentId);
  if (student) {
    field('Nama Siswa', compact(student.name));
    field('Kelas', compact(student.educationLevel) || '-');
    field('Sekolah', compact(student.school) || '-');
  }
  field(
    student ? 'Kelompok Belajar' : 'Kelompok (Internal)',
    compact(snapshot.groupName),
  );

  const columns = [
    'Sesi',
    'Hadir',
    'Izin',
    'Sakit',
    'Alpa',
    'Belum diisi',
    'Kehadiran',
  ];
  const cellWidth = width / columns.length;
  const cellStyle = { align: 'center' } as const;
  const tableTitle = 'Ringkasan Presensi';
  const tableHeight = height(tableTitle, width, heading) + 6 + 58;
  const table = (section: ReportPdfSection) => {
    const counts = attendance(section.snapshot.sessions);
    const rate =
      counts.percentage === null
        ? '-'
        : numberFormat.format(counts.percentage) + '%';
    const values = [
      counts.sessions,
      counts.present,
      counts.excused,
      counts.sick,
      counts.absent,
      counts.pending,
    ]
      .map((count) => numberFormat.format(count))
      .concat(rate);
    y = write(tableTitle, left, y, width, heading) + 6;
    doc.rect(left, y, width, 22).fill(colors.header);
    for (const [index, label] of columns.entries()) {
      const x = left + cellWidth * index;
      write(label, x, y + 5, cellWidth, { ...cellStyle, ...heading, size: 9 });
      write(values[index], x, y + 28, cellWidth, { ...cellStyle, bold: true });
    }
    rule(y + 45);
    y += 58;
  };

  for (const [index, section] of report.sections.entries()) {
    const tutor = compact(section.snapshot.tutorName);
    const subject = compact(section.snapshot.subject) || '-';
    activeTutor = '';
    const sectionStart =
      height(subject, width - valueIndent) +
      height(tutor, width - valueIndent) +
      height('Versi') +
      32;
    ensureSpace(sectionStart);
    if (index > 0) {
      rule(y);
      y += 12;
    }
    activeTutor = tutor;
    field('Mata Pelajaran', subject);
    field('Tentor/Guru Les', tutor);
    field('Versi Laporan', String(section.number));

    for (const [label, value] of [
      ['Materi Pembelajaran', section.content.material],
      [
        'Progres Belajar ' + (student ? 'Siswa' : 'Kelompok'),
        section.content.progress,
      ],
      ['Saran/Masukan', section.content.followUp],
      ['Catatan Orang Tua', section.content.parentNote],
    ]) {
      field(label, value, true);
    }
    const students = new Map(
      section.snapshot.sessions
        .flatMap((session) => session.students)
        .map((entry) => [entry.id, entry]),
    );
    for (const note of section.notes) {
      const target = students.get(note.studentId);
      if (target && note.note.trim()) {
        const value = student
          ? note.note
          : compact(target.name) + ' - ' + note.note;
        field('Catatan Khusus', value, true);
      }
    }
    y += 4;
    ensureSpace(tableHeight);
    table(section);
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
