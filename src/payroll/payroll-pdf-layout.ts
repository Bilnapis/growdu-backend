import type {
  PayrollPaymentEntity,
  SlipItem,
} from './entities/payroll.entity.js';
import { tenantPdfColors } from '../common/pdf/tenant-pdf-theme.js';
import { maxTenantLogoPixels } from '../common/pdf/tenant-pdf-logo-image.js';

const gray = '#666666';
const bold = 'Helvetica-Bold';
const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
const amount = (value: string) =>
  new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(
    Number(value),
  );
const date = (value: string) =>
  new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(`${value}T00:00:00+07:00`));

interface TextStyle {
  font?: string;
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center';
}

export function renderPayrollSlip(
  doc: PDFKit.PDFDocument,
  payment: PayrollPaymentEntity,
  primaryColor: string,
  logo: Buffer | null = null,
): void {
  const colors = tenantPdfColors(primaryColor);
  const slip = payment.snapshot;
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const top = doc.page.margins.top;
  const bottom = doc.page.height - 80;
  const amountWidth = 140;
  const labelWidth = width - amountWidth - 12;
  const period = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(`${slip.startDate}T00:00:00+07:00`));
  const style = (options: TextStyle = {}) =>
    doc
      .font(options.font ?? 'Helvetica')
      .fontSize(options.size ?? 10.5)
      .fillColor(options.color ?? gray);
  const height = (value: string, textWidth = width, options: TextStyle = {}) =>
    style(options).heightOfString(value, { width: textWidth, lineGap: 2 });
  const write = (
    value: string,
    x: number,
    y: number,
    textWidth = width,
    options: TextStyle = {},
  ) => {
    style(options).text(value, x, y, {
      width: textWidth,
      lineGap: 2,
      align: options.align ?? 'left',
    });
    return doc.y;
  };
  const rule = (y: number) => {
    doc
      .save()
      .strokeColor(gray)
      .lineWidth(0.7)
      .moveTo(left, y)
      .lineTo(right, y)
      .stroke()
      .restore();
  };
  const cancelled = (y: number) =>
    payment.reversedAt
      ? write('PEMBAYARAN DIBATALKAN', left, y, width, {
          font: bold,
          color: '#B42318',
        }) + 10
      : y;

  let y = top;
  const nextPage = () => {
    doc.addPage();
    y =
      write(`SLIP GAJI TENTOR | ${slip.number}`, left, top, width, {
        font: bold,
        size: 9,
      }) + 10;
    y = cancelled(y);
    rule(y);
    y += 14;
  };
  const ensureSpace = (required: number) => {
    if (y + required > bottom) nextPage();
  };
  const paragraph = (
    value: string,
    textWidth = width,
    options: TextStyle = {},
    gap = 4,
  ) => {
    let remaining = compact(value);
    while (remaining) {
      ensureSpace(height('Ag', textWidth, options) + gap);
      const available = bottom - y - gap;
      let end = remaining.length;
      if (height(remaining, textWidth, options) > available) {
        let low = 1;
        let high = remaining.length;
        end = 1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          if (
            height(remaining.slice(0, middle), textWidth, options) <= available
          ) {
            end = middle;
            low = middle + 1;
          } else high = middle - 1;
        }
        const lastSpace = remaining.lastIndexOf(' ', end);
        if (lastSpace > 0) end = lastSpace;
      }
      y = write(remaining.slice(0, end), left, y, textWidth, options) + gap;
      remaining = remaining.slice(end).trimStart();
      if (remaining) nextPage();
    }
  };
  const rowHeight = (label: string, value: string, options: TextStyle = {}) =>
    Math.max(
      height(label, labelWidth, options),
      height(value, amountWidth, options),
    ) + 8;
  const row = (label: string, value: string, options: TextStyle = {}) => {
    const required = rowHeight(label, value, options);
    ensureSpace(required);
    write(label, left, y, labelWidth, options);
    write(value, right - amountWidth, y, amountWidth, {
      ...options,
      align: 'right',
    });
    y += required;
  };

  const brandWidth = width - 200;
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
        doc.image(logo, left, y, {
          fit: [44, 44],
          align: 'center',
          valign: 'center',
        });
        logoWidth = 56;
      }
    } catch {
      // Optional branding must not prevent opening a payslip.
    }
  }
  let brandSize = 20;
  const brandNameWidth = brandWidth - logoWidth;
  while (
    brandSize > 10 &&
    height(compact(slip.tenantName), brandNameWidth, {
      font: bold,
      size: brandSize,
    }) > 80
  )
    brandSize -= 2;
  let brandEnd = write(
    compact(slip.tenantName),
    left + logoWidth,
    y,
    brandNameWidth,
    {
      font: bold,
      size: brandSize,
      color: colors.accent,
    },
  );
  const address = compact(slip.tenantAddress ?? '');
  const addressFits = height(address, brandNameWidth, { size: 9 }) <= 42;
  if (address && addressFits)
    brandEnd = write(address, left + logoWidth, brandEnd + 6, brandNameWidth, {
      size: 9,
    });
  if (logoWidth) brandEnd = Math.max(brandEnd, y + 44);
  const metaX = right - 185;
  let metaEnd = write('SLIP GAJI TENTOR', metaX, y, 185, {
    font: bold,
    size: 15,
    align: 'right',
  });
  metaEnd = write(`Periode ${period}`, metaX, metaEnd + 6, 185, {
    size: 10,
    align: 'right',
  });
  metaEnd = write(slip.number, metaX, metaEnd + 6, 185, {
    size: 8.5,
    align: 'right',
  });
  y = Math.max(brandEnd, metaEnd) + 12;
  y = cancelled(y);
  rule(y);
  y += 16;
  const identityY = y;
  paragraph(slip.tutorName, brandWidth, { font: bold });
  paragraph(slip.subject ?? '-', brandWidth, { size: 9 });
  paragraph(`${slip.tutorPhone} / ${slip.tutorEmail ?? '-'}`, brandWidth, {
    size: 9,
  });
  let datesEnd = write(
    `Tanggal gaji: ${date(slip.payDate)}`,
    metaX,
    identityY,
    185,
    { size: 9, align: 'right' },
  );
  datesEnd = write(
    `Periode sesi:\n${date(slip.startDate)} - ${date(slip.endDate)}`,
    metaX,
    datesEnd + 6,
    185,
    { size: 9, align: 'right' },
  );
  y = Math.max(y, datesEnd) + 16;
  if (address && !addressFits) {
    paragraph(`Alamat lembaga: ${address}`, width, { size: 9 });
    y += 12;
  }

  const totalStyle: TextStyle = {
    font: bold,
    size: 14,
    color: colors.accentText,
  };
  const totalLabel = 'Jumlah Gaji yang Diterima';
  const totalAmount = amount(slip.total);
  const totalHeight = rowHeight(totalLabel, totalAmount, totalStyle) + 8;
  const signatureName = compact(payment.recordedByName);
  const signatureHeight =
    80 +
    height(signatureName, 114, { font: bold }) +
    height('Administrasi', 114);

  // Render saved items together, retaining signed adjustments so the visible
  // breakdown still agrees with the historical payment total.
  const headingStyle: TextStyle = {
    font: bold,
    color: colors.accentText,
    size: 11.5,
  };
  const heading = () => {
    y = write('Penghasilan Mengajar', left, y, width, headingStyle) + 8;
  };
  const itemHeight = (item: SlipItem) =>
    rowHeight(compact(item.description), amount(item.subtotal)) +
    (item.kind === 'teaching'
      ? height('Sesi', labelWidth, { size: 8.5 }) + 1
      : 0);
  const closingHeight = totalHeight + 18 + signatureHeight;
  ensureSpace(
    height('Penghasilan Mengajar', width, headingStyle) +
      8 +
      (slip.items[0] ? itemHeight(slip.items[0]) : closingHeight),
  );
  heading();
  for (const [index, item] of slip.items.entries()) {
    const required =
      itemHeight(item) +
      (index === slip.items.length - 1 ? closingHeight + 6 : 0);
    if (y + required > bottom) {
      nextPage();
      heading();
    }
    const label = compact(item.description);
    write(label, left, y, labelWidth);
    write(amount(item.subtotal), right - amountWidth, y, amountWidth, {
      align: 'right',
    });
    if (item.kind === 'teaching') {
      const quantity = item.sourceCount + item.sessionAdjustment;
      write(
        `${quantity} sesi x Rp ${amount(item.rate)}`,
        left,
        y + height(label, labelWidth) + 1,
        labelWidth,
        { size: 8.5 },
      );
    }
    y += itemHeight(item);
  }
  y += 6;

  ensureSpace(totalHeight + 18 + signatureHeight);
  rule(y);
  y += 8;
  row(totalLabel, totalAmount, totalStyle);
  rule(y);
  y += 18;

  const notesWidth = width - 150;
  const signatureX = right - 114;
  write('Mengetahui,', signatureX, y, 114);
  const signatureBottom = write(signatureName, signatureX, y + 76, 114, {
    font: bold,
  });
  write('Administrasi', signatureX, signatureBottom + 4, 114);

  if (payment.method === 'bank_transfer') {
    paragraph('Ditransfer ke:', notesWidth, { font: bold });
    paragraph(
      `${slip.bankName ?? '-'} - ${slip.accountName ?? '-'}`,
      notesWidth,
    );
    paragraph(`Acc No. ${slip.accountNumber ?? '-'}`, notesWidth);
  } else {
    paragraph('Dibayarkan secara:', notesWidth, { font: bold });
    paragraph('Tunai', notesWidth);
    paragraph(`Diterima oleh: ${slip.tutorName}`, notesWidth);
  }
  y += 10;
  paragraph('Catatan:', notesWidth, { font: bold });
  paragraph(payment.note || '-', notesWidth);
  if (payment.reversedAt) {
    paragraph('Alasan pembatalan:', notesWidth, {
      font: bold,
      color: '#B42318',
    });
    paragraph(payment.reversalReason ?? '-', notesWidth);
  }
  y += 6;
  paragraph(
    `Dibayar: ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(payment.paidAt)} WIB`,
    notesWidth,
    { size: 8 },
    1,
  );
  paragraph(
    `Referensi: ${payment.reference ?? '-'}`,
    notesWidth,
    { size: 8 },
    1,
  );
  paragraph(
    `Dicatat oleh: ${payment.recordedByName}`,
    notesWidth,
    { size: 8 },
    1,
  );
  // Buffered pages let every sheet carry the same footer, including pages
  // created for long descriptions or notes.
  const pages = doc.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    doc.switchToPage(index);
    const footer = `${compact(slip.tenantName)} | E-PAYSLIP | ${period.toLocaleUpperCase('id-ID')}${pages.count > 1 ? ` | ${index + 1}/${pages.count}` : ''}`;
    const footerStyle: TextStyle = { size: 8, align: 'center' };
    const footerY = doc.page.height - 24 - height(footer, width, footerStyle);
    rule(footerY - 7);
    write(footer, left, footerY, width, footerStyle);
  }
}
