import type { InvoiceDetailResponseDto } from './dto/invoice-response.dto.js';
import { tenantPdfColors } from '../common/pdf/tenant-pdf-theme.js';
import { maxTenantLogoPixels } from '../common/pdf/tenant-pdf-logo-image.js';

const bold = 'Helvetica-Bold';
const italic = 'Helvetica-Oblique';
const lineGap = 2.5;
const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
const rupiah = (value: number) =>
  `${value < 0 ? '-Rp' : 'Rp'} ${new Intl.NumberFormat('id-ID').format(Math.abs(value))}`;
const date = (value: string | Date) =>
  new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeZone: 'Asia/Jakarta',
  }).format(
    typeof value === 'string' ? new Date(`${value}T00:00:00+07:00`) : value,
  );

interface TextStyle {
  font?: 'Helvetica' | typeof bold | typeof italic;
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center';
  lineGap?: number;
}

export function renderInvoice(
  doc: PDFKit.PDFDocument,
  invoice: InvoiceDetailResponseDto,
  primaryColor: string,
  logo: Buffer | null = null,
): void {
  const colors = tenantPdfColors(primaryColor);
  const { snapshot } = invoice;
  const tenantName = compact(snapshot.tenantName);
  const tenantAddress = compact(snapshot.tenantAddress ?? '');
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const top = doc.page.margins.top;

  const setStyle = (style: TextStyle) =>
    doc
      .font(style.font ?? 'Helvetica')
      .fontSize(style.size ?? 9)
      .fillColor(style.color ?? colors.text);
  const height = (value: string, textWidth: number, style: TextStyle = {}) =>
    setStyle(style).heightOfString(value, {
      width: textWidth,
      lineGap: style.lineGap ?? lineGap,
    });
  const write = (
    value: string,
    x: number,
    y: number,
    textWidth: number,
    style: TextStyle = {},
  ) => {
    setStyle(style).text(value, x, y, {
      width: textWidth,
      lineGap: style.lineGap ?? lineGap,
      align: style.align ?? 'left',
    });
    return doc.y;
  };
  const rule = (y: number, color = colors.rule, weight = 1) => {
    doc
      .save()
      .strokeColor(color)
      .lineWidth(weight)
      .moveTo(left, y)
      .lineTo(right, y)
      .stroke()
      .restore();
  };
  const nextPage = () => {
    doc.addPage();
    const numberEnd = write(invoice.number, left, top, width - 130, {
      font: bold,
    });
    const titleEnd = write('Invoice SPP', right - 120, top, 120, {
      font: bold,
      color: colors.accentText,
      align: 'right',
    });
    const y = Math.max(numberEnd, titleEnd) + 10;
    rule(y);
    return y + 16;
  };
  const ensureSpace = (y: number, required: number) =>
    y + required > bottom ? nextPage() : y;

  // Flow unusually long addresses/groups explicitly so every continuation page
  // gets a heading and no column can trigger an implicit PDFKit page break.
  const flow = (value: string, startY: number) => {
    let remaining = value;
    let y = startY;
    while (remaining) {
      y = ensureSpace(y, height('Ag', width) + 1);
      const available = bottom - y - 1;
      let end = remaining.length;
      if (height(remaining, width) > available) {
        let low = 1;
        let high = remaining.length;
        end = 1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          if (height(remaining.slice(0, middle), width) <= available) {
            end = middle;
            low = middle + 1;
          } else high = middle - 1;
        }
        const lastSpace = remaining.lastIndexOf(' ', end);
        if (lastSpace > 0) end = lastSpace;
      }
      y = write(remaining.slice(0, end), left, y, width);
      remaining = remaining.slice(end).trimStart();
      if (remaining) y = nextPage();
    }
    return y;
  };

  // Two independent columns keep the institution and invoice details aligned.
  const metaX = right - 170;
  const metaStyle: TextStyle = { size: 8.5, align: 'right', lineGap: 0 };
  let metaEnd = write('DOKUMEN PENTING', metaX, top, 170, {
    ...metaStyle,
    size: 8,
    color: colors.muted,
  });
  metaEnd = write('Invoice', metaX, metaEnd + 3, 170, {
    ...metaStyle,
    font: bold,
    size: 26,
    color: colors.accent,
  });
  const period = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(`${invoice.period}-01T00:00:00+07:00`));
  metaEnd = write(`SPP / ${period}`, metaX, metaEnd + 2, 170, metaStyle);
  const headerBottom = Math.max(metaEnd, top + 80);
  const logoSize = 44;
  let logoWidth = 0;
  if (logo) {
    try {
      // PDFKit exposes this preflight at runtime but omits it from its typings.
      const image = (
        doc as PDFKit.PDFDocument & {
          openImage(source: Buffer): { width: number; height: number };
        }
      ).openImage(logo);
      if (
        Number.isSafeInteger(image.width) &&
        Number.isSafeInteger(image.height) &&
        image.width > 0 &&
        image.height > 0 &&
        image.width * image.height <= maxTenantLogoPixels
      ) {
        doc.image(logo, left, top, {
          fit: [logoSize, logoSize],
          align: 'center',
          valign: 'center',
        });
        logoWidth = logoSize + 12;
      }
    } catch {
      // Keep the original text layout if the stored image is unsupported/corrupt.
    }
  }
  const brandX = left + logoWidth;
  const brandWidth = width - 190 - logoWidth;
  let brandSize = 24;
  while (
    brandSize > 10 &&
    height(tenantName, brandWidth, { font: bold, size: brandSize }) >
      headerBottom - top
  )
    brandSize -= 2;
  const brandY =
    top +
    (logoWidth
      ? Math.max(
          0,
          (logoSize -
            height(tenantName, brandWidth, { font: bold, size: brandSize })) /
            2,
        )
      : 0);
  let brandEnd = write(tenantName, brandX, brandY, brandWidth, {
    font: bold,
    size: brandSize,
    color: colors.accent,
  });
  if (logoWidth) brandEnd = Math.max(brandEnd, top + logoSize);
  const addressFits =
    brandEnd + 10 + height(tenantAddress, width - 200) <= headerBottom + 24;
  if (tenantAddress && addressFits)
    brandEnd = write(tenantAddress, left, brandEnd + 10, width - 200, {
      color: colors.muted,
    });
  let y = Math.max(brandEnd, headerBottom) + 14;
  rule(y, colors.rule, 1.5);

  const metadata = [
    ['Nomor:', invoice.number],
    ['Tanggal:', date(invoice.issuedDate)],
    ['Jatuh Tempo:', date(invoice.dueDate)],
  ];
  const columnGap = 24;
  const columnWidth = (width - columnGap * 2) / 3;
  const labelHeight = Math.max(
    ...metadata.map(([label]) => height(label, columnWidth, { font: bold })),
  );
  const valuesY = y + 16 + labelHeight + 5;
  let metadataEnd = valuesY;
  metadata.forEach(([label, value], index) => {
    const x = left + index * (columnWidth + columnGap);
    write(label, x, y + 16, columnWidth, { font: bold });
    metadataEnd = Math.max(metadataEnd, write(value, x, valuesY, columnWidth));
  });
  y = metadataEnd + 8;
  if (tenantAddress && !addressFits)
    y = flow(`Alamat lembaga: ${tenantAddress}`, y + 16) + 4;

  const recipientLines = [
    snapshot.parentName ? `Orang tua/wali: ${snapshot.parentName}` : null,
    `${invoice.studentName} (${snapshot.studentCode})`,
    `${snapshot.educationLevel} - ${snapshot.school}`,
    snapshot.address,
    `Kelompok: ${snapshot.groups.map((group) => group.name).join(', ') || '-'}`,
    [snapshot.parentPhone, snapshot.parentEmail].filter(Boolean).join(' / '),
  ]
    .filter((value): value is string => Boolean(value))
    .map(compact);
  y = ensureSpace(
    y + 16,
    height('Kepada Yth.', width, { font: bold }) +
      5 +
      height(recipientLines[0], width),
  );
  y = write('Kepada Yth.', left, y, width, { font: bold }) + 5;
  for (const value of recipientLines) {
    y = flow(value, y) + 3;
  }
  y += 16;

  const descriptionX = left + 100;
  const amountX = right - 114;
  const descriptionWidth = amountX - descriptionX - 12;
  const tableHeader = (headerY: number) => {
    doc.save().rect(left, headerY, width, 28).fill(colors.header).restore();
    const style: TextStyle = {
      font: bold,
      color: colors.accentText,
      size: 8.5,
    };
    write('TAGIHAN', left + 10, headerY + 9, 80, style);
    write('DESKRIPSI', descriptionX, headerY + 9, descriptionWidth, style);
    write('JUMLAH (Rp)', amountX, headerY + 9, 104, {
      ...style,
      align: 'right',
    });
    return headerY + 28;
  };
  let needsHeader = true;
  for (const item of invoice.items) {
    const label =
      item.kind === 'tuition'
        ? 'SPP'
        : item.kind === 'discount'
          ? 'Potongan'
          : 'Biaya tambahan';
    const description = `${compact(item.description)}\n${item.quantity}${item.kind === 'tuition' ? ' bulan' : ''} x ${rupiah(item.unitAmount)}`;
    const amount = rupiah(item.subtotal);
    const rowHeight =
      Math.max(
        height(label, 80),
        height(description, descriptionWidth),
        height(amount, 104, { font: bold }),
      ) + 20;
    if (y + (needsHeader ? 28 : 0) + rowHeight + 2 > bottom) {
      y = nextPage();
      needsHeader = true;
    }
    if (needsHeader) {
      y = tableHeader(y);
      needsHeader = false;
    }
    write(label, left + 10, y + 10, 80);
    write(description, descriptionX, y + 10, descriptionWidth);
    write(amount, amountX, y + 10, 104, { font: bold, align: 'right' });
    y += rowHeight;
  }
  rule(y, colors.text, 1.2);

  // SPP payments settle the whole invoice. Use its status consistently even if
  // payment rows change between the store's separate reads during a reversal.
  const paidAmount = invoice.status === 'paid' ? invoice.total : 0;
  const summaryWidth = 300;
  const summaryX = right - summaryWidth;
  y = ensureSpace(y + 16, 105);
  for (const [label, amount, emphasized] of [
    ['TOTAL', invoice.total, false],
    ['Pembayaran diterima', paidAmount, false],
    ['TOTAL YANG HARUS DIBAYAR', invoice.total - paidAmount, true],
  ] as const) {
    const style: TextStyle = {
      font: emphasized || label === 'TOTAL' ? bold : 'Helvetica',
      size: emphasized ? 10 : 9,
      color: emphasized ? colors.accentText : colors.text,
    };
    const rowHeight = Math.max(
      height(label, 173, style),
      height(rupiah(amount), 115, style),
    );
    write(label, summaryX, y, 173, style);
    write(rupiah(amount), right - 115, y, 115, { ...style, align: 'right' });
    y += rowHeight + (emphasized ? 8 : 12);
  }
  y = write(
    `Status: ${invoice.status === 'paid' ? 'LUNAS' : invoice.status === 'overdue' ? 'TERLAMBAT' : 'BELUM BAYAR'}`,
    summaryX,
    y,
    summaryWidth,
    { font: bold, align: 'right' },
  );

  const payment =
    invoice.status === 'paid'
      ? invoice.payments.find((entry) => !entry.reversedAt)
      : undefined;
  const account = snapshot.bankAccount;
  const notes: { text: string; style?: TextStyle; gap?: number }[] = [
    { text: 'Catatan:', style: { font: bold } },
    {
      text:
        invoice.status === 'paid'
          ? 'Simpan invoice ini sebagai arsip pembayaran SPP.'
          : `Mohon melakukan pembayaran paling lambat ${date(invoice.dueDate)}.`,
      style: { font: italic },
    },
    {
      text: account
        ? 'Untuk transfer bank, sertakan nomor invoice sebagai keterangan dan kirimkan bukti pembayaran kepada administrasi.'
        : 'Pembayaran dapat dilakukan secara tunai melalui administrasi.',
      style: { font: italic },
      gap: 12,
    },
  ];
  if (payment)
    notes.push(
      { text: 'Informasi pembayaran:', style: { font: bold } },
      { text: `Dibayar: ${date(payment.paidAt)}` },
      {
        text: `Metode: ${payment.method === 'cash' ? 'Tunai' : 'Transfer bank'}`,
      },
      { text: `Referensi: ${payment.reference ?? '-'}` },
      ...(payment.recordedByName
        ? [{ text: `Dicatat oleh: ${payment.recordedByName}`, gap: 12 }]
        : []),
    );
  if (account)
    notes.push(
      { text: 'Pembayaran melalui:', style: { font: bold } },
      {
        text: `${account.bankName}${account.branch ? ` - ${account.branch}` : ''}`,
      },
      { text: account.accountNumber, style: { font: bold } },
      { text: `a.n. ${account.accountHolder}` },
    );

  for (const note of notes) note.text = compact(note.text);

  const notesWidth = width - 190;
  const signatureWidth = 160;
  const thanks = 'Terima kasih atas kepercayaan Anda.';
  const notesHeight = notes.reduce(
    (sum, note) =>
      sum + height(note.text, notesWidth, note.style) + (note.gap ?? 3),
    0,
  );
  const signatureHeight =
    98 +
    height('Administrasi', signatureWidth, { font: bold }) +
    3 +
    height(tenantName, signatureWidth) +
    6 +
    height(thanks, signatureWidth, { font: italic, size: 8.5 });
  const footerHeight = Math.max(notesHeight, signatureHeight);
  const footerY = ensureSpace(
    Math.max(y + 28, Math.min(590, bottom - footerHeight)),
    footerHeight,
  );
  let notesY = footerY;
  for (const note of notes)
    notesY =
      write(note.text, left, notesY, notesWidth, note.style) + (note.gap ?? 3);

  const signatureX = right - signatureWidth;
  write(date(invoice.issuedDate), signatureX, footerY, signatureWidth, {
    align: 'center',
  });
  let signatureY = write(
    'Administrasi',
    signatureX,
    footerY + 98,
    signatureWidth,
    {
      font: bold,
      align: 'center',
    },
  );
  signatureY = write(tenantName, signatureX, signatureY + 3, signatureWidth, {
    align: 'center',
  });
  write(thanks, signatureX, signatureY + 6, signatureWidth, {
    font: italic,
    size: 8.5,
    align: 'center',
  });
}
