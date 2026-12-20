import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ParentInvoicesQueryDto } from '../parents/dto/parent-portal-query.dto.js';
import { InvoiceQueryDto } from './dto/invoice-input.dto.js';
import type { SubmissionStatus } from './entities/payment-submission.entity.js';
import {
  invoicePaymentStatus,
  invoicePaymentStatuses,
} from './invoice-payment-status.js';

describe('Invoice payment workflow', () => {
  const today = '2026-12-16';
  it.each<{
    dueDate: string;
    submission: SubmissionStatus | null;
    expected: string;
  }>([
    { dueDate: today, submission: null, expected: 'unpaid' },
    { dueDate: '2026-12-15', submission: null, expected: 'overdue' },
    { dueDate: today, submission: 'pending', expected: 'verifying' },
    { dueDate: '2026-12-15', submission: 'pending', expected: 'verifying' },
    { dueDate: today, submission: 'rejected', expected: 'rejected' },
    { dueDate: '2026-12-15', submission: 'rejected', expected: 'rejected' },
    { dueDate: today, submission: 'cancelled', expected: 'unpaid' },
    { dueDate: '2026-12-15', submission: 'cancelled', expected: 'overdue' },
    // An approved proof is historical after a payment reversal.
    { dueDate: today, submission: 'approved', expected: 'unpaid' },
    { dueDate: '2026-12-15', submission: 'approved', expected: 'overdue' },
  ])(
    'shows $expected for $submission with due date $dueDate',
    ({ dueDate, submission, expected }) => {
      expect(
        invoicePaymentStatus({ paidAt: null, dueDate }, submission, today),
      ).toBe(expected);
    },
  );

  it.each<SubmissionStatus | null>([
    null,
    'pending',
    'approved',
    'rejected',
    'cancelled',
  ])(
    'keeps a recorded payment paid regardless of the latest proof: %s',
    (submission) => {
      expect(
        invoicePaymentStatus(
          { paidAt: new Date(), dueDate: '2026-01-01' },
          submission,
          today,
        ),
      ).toBe('paid');
    },
  );

  it('validates workflow filters for both admin and parent APIs', async () => {
    for (const dto of [InvoiceQueryDto, ParentInvoicesQueryDto]) {
      for (const paymentStatus of invoicePaymentStatuses)
        expect(
          await validate(plainToInstance(dto, { paymentStatus })),
        ).toHaveLength(0);
      expect(
        await validate(plainToInstance(dto, { paymentStatus: 'approved' })),
      ).not.toHaveLength(0);
    }
  });
});
