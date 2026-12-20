import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { InvoiceStore } from './invoice-store.service.js';
import {
  InvoiceEntity,
  InvoiceSettingsEntity,
} from './entities/invoice.entity.js';

describe('InvoiceStore payment account', () => {
  let module: TestingModule;
  let store: InvoiceStore;
  let invoice: InvoiceEntity;
  const findOneBy = vi.fn();
  const bank = {
    bankName: 'BCA',
    branch: '',
    accountNumber: '1234567890',
    accountHolder: 'Bimbel',
  };

  beforeEach(async () => {
    findOneBy.mockReset().mockResolvedValue({ bankAccount: bank });
    module = await Test.createTestingModule({
      providers: [
        InvoiceStore,
        { provide: DataSource, useValue: { manager: { findOneBy } } },
      ],
    }).compile();
    store = module.get(InvoiceStore);
    invoice = new InvoiceEntity();
    invoice.tenantId = 'tenant-id';
    invoice.paidAt = null;
    invoice.snapshot = {
      tenantName: 'Bimbel',
      tenantAddress: null,
      studentCode: 'SIS-001',
      studentName: 'Alya',
      educationLevel: 'SD',
      school: 'SD Bina Ilmu',
      address: '',
      parentName: null,
      parentPhone: null,
      parentEmail: null,
      groups: [],
      bankAccount: null,
    };
  });

  afterEach(async () => {
    await module.close();
  });

  it('uses the current account for an unpaid invoice without changing its snapshot', async () => {
    expect(await store.paymentAccount(invoice)).toEqual(bank);
    expect(findOneBy).toHaveBeenCalledWith(InvoiceSettingsEntity, {
      tenantId: invoice.tenantId,
    });
    expect(invoice.snapshot.bankAccount).toBeNull();
  });

  it('retains an existing account even when tenant settings changed', async () => {
    const original = { ...bank, accountNumber: '9999999999' };
    invoice.snapshot.bankAccount = original;
    expect(await store.paymentAccount(invoice)).toEqual(original);
    expect(findOneBy).not.toHaveBeenCalled();
  });

  it('does not apply the current account to a paid invoice', async () => {
    invoice.paidAt = new Date();
    expect(await store.paymentAccount(invoice)).toBeNull();
    expect(findOneBy).not.toHaveBeenCalled();
  });

  it.each([null, { bankAccount: null }])(
    'keeps the account empty when settings have no account: %j',
    async (settings) => {
      findOneBy.mockResolvedValue(settings);
      expect(await store.paymentAccount(invoice)).toBeNull();
    },
  );
});
