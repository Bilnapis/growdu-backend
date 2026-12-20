import { Test, type TestingModule } from '@nestjs/testing';
import { inflateSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { InvoiceDetailResponseDto } from './dto/invoice-response.dto.js';
import { InvoicePdfService } from './invoice-pdf.service.js';
import { InvoiceStore } from './invoice-store.service.js';
import { TenantEntity } from '../tenants/entities/tenant.entity.js';
import appConfig from '../config/app.config.js';

// Read the standard-font text from actual PDFKit content streams, without a
// browser or a platform-specific PDF reader in the test environment.
function pdfStreams(buffer: Buffer): string[] {
  return [
    ...buffer
      .toString('latin1')
      .matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ].map((stream) =>
    inflateSync(Buffer.from(stream[1], 'latin1')).toString('latin1'),
  );
}

function pdfPages(buffer: Buffer): string[] {
  return pdfStreams(buffer)
    .map((content) => {
      return [...content.matchAll(/\[([^\]]*)\]\s*TJ/g)]
        .map((line) =>
          new TextDecoder('windows-1252').decode(
            Buffer.concat(
              [...line[1].matchAll(/<([0-9a-f]+)>/gi)].map((part) =>
                Buffer.from(part[1], 'hex'),
              ),
            ),
          ),
        )
        .join('\n');
    })
    .filter(Boolean);
}

function exampleInvoice(): InvoiceDetailResponseDto {
  return {
    id: 'invoice-id',
    studentId: 'student-id',
    number: 'INV-202611-001',
    period: '2026-11',
    issuedDate: '2026-11-01',
    dueDate: '2026-11-10',
    suspensionDate: '2026-11-11',
    studentName: 'Alya Putri',
    groups: [],
    total: 450_000,
    status: 'unpaid',
    paymentStatus: 'unpaid',
    version: 1,
    updatedAt: new Date('2026-11-01T00:00:00+07:00'),
    snapshot: {
      tenantName: 'Bimbel GrowDu',
      tenantAddress: 'Jalan Pendidikan No. 10, Semarang',
      studentCode: 'SIS-001',
      studentName: 'Alya Putri',
      educationLevel: 'SD Kelas 6',
      school: 'SD Bina Ilmu',
      address: 'Jalan Melati No. 12, Semarang',
      parentName: 'Rina Putri',
      parentPhone: '081234567890',
      parentEmail: 'wali@example.com',
      groups: [{ id: 'group-id', name: 'Matematika Kelas 6' }],
      bankAccount: {
        bankName: 'Bank BCA',
        branch: 'Semarang',
        accountNumber: '1234567890',
        accountHolder: 'Bimbel GrowDu',
      },
    },
    items: [
      {
        id: 'tuition-id',
        kind: 'tuition',
        description: 'SPP November 2026',
        quantity: 1,
        unitAmount: 450_000,
        subtotal: 450_000,
      },
    ],
    payments: [],
    events: [],
    billingBlocked: false,
    studentStatus: 'active',
  };
}

describe('InvoicePdfService', () => {
  let module: TestingModule;
  let service: InvoicePdfService;
  let invoice: InvoiceDetailResponseDto;
  const detail = vi.fn();
  const findOneOrFail = vi.fn();

  beforeEach(async () => {
    invoice = exampleInvoice();
    detail.mockReset().mockResolvedValue(invoice);
    findOneOrFail.mockReset().mockResolvedValue({ primaryColor: '#1F8FE5' });
    module = await Test.createTestingModule({
      providers: [
        InvoicePdfService,
        {
          provide: appConfig.KEY,
          useValue: { publicBaseUrl: 'https://api.growdu.test' },
        },
        {
          provide: InvoiceStore,
          useValue: { detail, db: { manager: { findOneOrFail } } },
        },
      ],
    }).compile();
    service = module.get(InvoicePdfService);
  });
  afterEach(async () => {
    await module.close();
  });

  const generate = () => service.generate('tenant-id', 'invoice-id');

  it('produces a single-page A4 invoice with recipient, table, amount due and payment account', async () => {
    const { buffer, filename } = await generate();
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buffer.toString('latin1')).toContain(
      '/MediaBox [0 0 595.28 841.89]',
    );
    expect(filename).toBe('INV-202611-001.pdf');
    expect(detail).toHaveBeenCalledWith('tenant-id', 'invoice-id');
    expect(findOneOrFail).toHaveBeenCalledWith(TenantEntity, {
      where: { id: 'tenant-id' },
      select: { primaryColor: true, logoUrl: true },
    });
    const pages = pdfPages(buffer);
    expect(pages).toHaveLength(1);
    for (const value of [
      'Bimbel GrowDu',
      'Invoice',
      'SPP / November 2026',
      'INV-202611-001',
      '10 November 2026',
      'Kepada Yth.',
      'Rina Putri',
      'Alya Putri (SIS-001)',
      'Jalan Melati No. 12, Semarang',
      'Kelompok: Matematika Kelas 6',
      'DESKRIPSI',
      'JUMLAH (Rp)',
      '1 bulan x Rp 450.000',
      'TOTAL\nRp 450.000',
      'Pembayaran diterima\nRp 0',
      'TOTAL YANG HARUS DIBAYAR\nRp 450.000',
      'Status: BELUM BAYAR',
      '1234567890',
      'Administrasi',
    ])
      expect(pages[0]).toContain(value);
  });

  it('shows signed discounts, quantities and the final total without introducing taxes', async () => {
    invoice.items.push(
      {
        id: 'charge-id',
        kind: 'charge',
        description: 'Modul latihan',
        quantity: 2,
        unitAmount: 50_000,
        subtotal: 100_000,
      },
      {
        id: 'discount-id',
        kind: 'discount',
        description: 'Potongan biaya belajar',
        quantity: 1,
        unitAmount: 25_000,
        subtotal: -25_000,
      },
    );
    invoice.total = 525_000;
    const pages = pdfPages((await generate()).buffer);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('2 x Rp 50.000');
    expect(pages[0]).toContain('-Rp 25.000');
    expect(pages[0]).toContain('TOTAL YANG HARUS DIBAYAR\nRp 525.000');
    expect(pages[0]).not.toContain('PPN');
  });

  it('uses the latest bimbel theme when downloading the same issued invoice again', async () => {
    const pdfColors = (buffer: Buffer) =>
      [
        ...pdfStreams(buffer)
          .join('\n')
          .matchAll(/^([\d.]+) ([\d.]+) ([\d.]+) scn$/gm),
      ].map((match) =>
        `#${match
          .slice(1)
          .map((channel) =>
            Math.round(Number(channel) * 255)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')}`.toUpperCase(),
      );

    const first = await generate();
    expect(pdfColors(first.buffer)).toContain('#1F8FE5');
    findOneOrFail.mockResolvedValue({ primaryColor: '#7A5AF8' });
    const updated = await generate();
    expect(updated.filename).toBe(first.filename);
    expect(pdfPages(updated.buffer)).toEqual(pdfPages(first.buffer));
    expect(pdfColors(updated.buffer)).toContain('#7A5AF8');
    expect(pdfColors(updated.buffer)).not.toContain('#1F8FE5');
  });

  it('embeds the configured uploaded logo beside the name, including long institution names', async () => {
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
      'base64',
    );
    const filename = `${randomUUID()}.png`;
    const directory = join(process.cwd(), 'uploads', 'tenant-logos');
    const path = join(directory, filename);
    await mkdir(directory, { recursive: true });
    await writeFile(path, image, { flag: 'wx' });
    findOneOrFail.mockResolvedValue({
      primaryColor: '#1F8FE5',
      logoUrl: `https://api.growdu.test/uploads/tenant-logos/${filename}`,
    });
    try {
      const { buffer } = await generate();
      expect(buffer.toString('latin1')).toContain('/Subtype /Image');
      const pages = pdfPages(buffer);
      expect(pages).toHaveLength(1);
      expect(pages[0]).toContain('Bimbel GrowDu');
      expect(pages[0]).toContain('TOTAL YANG HARUS DIBAYAR');
      invoice.snapshot.tenantName = 'W'.repeat(150);
      const longNamePages = pdfPages((await generate()).buffer);
      for (const page of longNamePages) expect(page).toContain(invoice.number);
      expect(longNamePages[0]).toContain('Nomor:');
      expect(longNamePages.at(-1)).toContain('Administrasi');
      invoice.snapshot.tenantName = 'Bimbel GrowDu';
      // PDFKit recognizes extra JPEG frame markers; validate its own parsed
      // dimensions before it registers an image object in the document.
      await writeFile(
        path,
        Buffer.from([
          0xff, 0xd8, 0xff, 0xc8, 0, 11, 8, 0, 1, 0, 0, 1, 1, 0x11, 0, 0xff,
          0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xd9,
        ]),
      );
      const invalid = await generate();
      expect(invalid.buffer.toString('latin1')).not.toContain(
        '/Subtype /Image',
      );
      expect(pdfPages(invalid.buffer)).toHaveLength(1);
    } finally {
      await unlink(path);
    }
  });

  it('shows a zero balance and the valid settlement, ignoring reversed payments', async () => {
    invoice.status = 'paid';
    const payment = {
      id: 'payment-id',
      amount: 450_000,
      paidAt: new Date('2026-11-08T17:30:00Z'),
      method: 'bank_transfer' as const,
      reference: 'TRX-VALID',
      note: null,
      recordedByName: 'Admin GrowDu',
      proofName: null,
      reversedAt: null,
      reversalReason: null,
    };
    invoice.payments = [
      {
        ...payment,
        id: 'reversed-id',
        reference: 'TRX-CANCELLED',
        reversedAt: new Date('2026-11-09T00:00:00Z'),
        reversalReason: 'Koreksi',
      },
      payment,
    ];
    const pages = pdfPages((await generate()).buffer);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('Pembayaran diterima\nRp 450.000');
    expect(pages[0]).toContain('TOTAL YANG HARUS DIBAYAR\nRp 0');
    expect(pages[0]).toContain('Status: LUNAS');
    expect(pages[0]).toContain('Dibayar: 9 November 2026');
    expect(pages[0]).toContain('Transfer bank');
    expect(pages[0]).toContain('TRX-VALID');
    expect(pages[0]).not.toContain('TRX-CANCELLED');

    invoice.status = 'overdue';
    invoice.payments = [invoice.payments[0]];
    const reversedText = pdfPages((await generate()).buffer).join('\n');
    expect(reversedText).toContain('Pembayaran diterima\nRp 0');
    expect(reversedText).toContain('TOTAL YANG HARUS DIBAYAR\nRp 450.000');
    expect(reversedText).toContain('Status: TERLAMBAT');
    expect(reversedText).not.toContain('Dibayar:');
  });

  it('supports cash invoices without optional institution, guardian or bank details', async () => {
    Object.assign(invoice.snapshot, {
      tenantAddress: null,
      parentName: null,
      parentPhone: null,
      parentEmail: null,
      bankAccount: null,
      groups: [],
    });
    const text = pdfPages((await generate()).buffer).join('\n');
    expect(text).toContain('Alya Putri (SIS-001)');
    expect(text).toContain('Kelompok: -');
    expect(text).toContain('tunai melalui administrasi');
    expect(text).not.toMatch(/undefined|null|Pembayaran melalui:/);
  });

  it('keeps metadata on page one and headers on every page when addresses exceed a page', async () => {
    invoice.snapshot.tenantName = 'W'.repeat(150);
    invoice.snapshot.tenantAddress = `${'Alamat lembaga dengan keterangan panjang. '.repeat(125).slice(0, 4975)} AKHIR-LEMBAGA`;
    invoice.snapshot.address = `${'Alamat penerima dengan keterangan panjang. '.repeat(125).slice(0, 4975)} AKHIR-PENERIMA`;
    const { buffer } = await generate();
    const pages = pdfPages(buffer);
    expect(pages.length).toBeGreaterThan(2);
    expect(pages[0]).toContain('Nomor:');
    expect(pages[0]).toContain('Jatuh Tempo:');
    for (const page of pages) expect(page).toContain(invoice.number);
    const text = pages.join('\n');
    expect(text).toContain('AKHIR-LEMBAGA');
    expect(text).toContain('AKHIR-PENERIMA');
    expect(text).toContain('TOTAL YANG HARUS DIBAYAR');
    expect(pages.at(-1)).toContain('Administrasi');
    expect(buffer.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(
      pages.length,
    );
  });

  it('wraps multiline names and bank fields with invoice headings on continuation pages', async () => {
    invoice.snapshot.tenantName = `${'A\n'.repeat(70)}AAA`;
    invoice.snapshot.bankAccount!.bankName = `${'B\n'.repeat(48)}BBB`;
    invoice.items[0].description = `${'C\n'.repeat(98)}CCC`;
    const pages = pdfPages((await generate()).buffer);
    for (const page of pages) expect(page).toContain(invoice.number);
    expect(pages[0]).toContain('Nomor:');
    expect(pages.join('\n')).toContain('BBB');
    expect(pages.join('\n')).toContain('CCC');
    expect(pages.at(-1)).toContain('Administrasi');
  });

  it('keeps the balance consistent with invoice status during separate payment reads', async () => {
    invoice.payments = [
      {
        id: 'payment-id',
        amount: 450_000,
        paidAt: new Date('2026-11-08T17:30:00Z'),
        method: 'cash',
        reference: 'CONCURRENT-PAYMENT',
        note: null,
        recordedByName: 'Admin',
        proofName: null,
        reversedAt: null,
        reversalReason: null,
      },
    ];
    let text = pdfPages((await generate()).buffer).join('\n');
    expect(text).toContain('TOTAL YANG HARUS DIBAYAR\nRp 450.000');
    expect(text).toContain('Status: BELUM BAYAR');
    expect(text).not.toContain('CONCURRENT-PAYMENT');

    invoice.status = 'paid';
    invoice.payments = [];
    text = pdfPages((await generate()).buffer).join('\n');
    expect(text).toContain('TOTAL YANG HARUS DIBAYAR\nRp 0');
    expect(text).toContain('Status: LUNAS');
    expect(text).not.toContain('Mohon melakukan pembayaran');
  });

  it('paginates 100 lengthy items with repeated table headings and keeps the last item before totals', async () => {
    invoice.items = Array.from({ length: 100 }, (_, index) => ({
      id: `item-${index}`,
      kind: index === 0 ? 'tuition' : 'charge',
      description:
        `Rincian ${index + 1}: ${'Materi pembelajaran dan latihan tambahan. '.repeat(5)}`.slice(
          0,
          200,
        ),
      quantity: 120,
      unitAmount: 1_000_000_000,
      subtotal: 120_000_000_000,
    }));
    invoice.total = 12_000_000_000_000;
    const { buffer } = await generate();
    const pages = pdfPages(buffer);
    expect(pages.length).toBeGreaterThan(2);
    expect(
      pages.filter((page) => page.includes('DESKRIPSI')).length,
    ).toBeGreaterThan(1);
    expect(buffer.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(
      pages.length,
    );
    const text = pages.join('\n');
    for (let index = 1; index <= 100; index++)
      expect(text).toContain(`Rincian ${index}:`);
    expect(text.indexOf('Rincian 100:')).toBeLessThan(
      text.indexOf('TOTAL YANG HARUS DIBAYAR'),
    );
    expect(text).toContain('TOTAL YANG HARUS DIBAYAR\nRp 12.000.000.000.000');
    expect(pages.at(-1)).toContain('Administrasi');
  });
});
