import type { SelectQueryBuilder } from 'typeorm';
import { jakartaDate } from '../common/jakarta-date.js';
import type { InvoiceEntity } from './entities/invoice.entity.js';
import {
  PaymentSubmissionEntity,
  type SubmissionStatus,
} from './entities/payment-submission.entity.js';
import { invoiceStatus } from './invoice-rules.js';

export const invoicePaymentStatuses = [
  'unpaid',
  'verifying',
  'paid',
  'rejected',
  'overdue',
] as const;
export type InvoicePaymentStatus = (typeof invoicePaymentStatuses)[number];

export function invoicePaymentStatus(
  invoice: Pick<InvoiceEntity, 'paidAt' | 'dueDate'>,
  submissionStatus: SubmissionStatus | null,
  today = jakartaDate(),
): InvoicePaymentStatus {
  if (invoice.paidAt) return 'paid';
  if (submissionStatus === 'pending') return 'verifying';
  if (submissionStatus === 'rejected') return 'rejected';
  return invoiceStatus(invoice, today);
}

/** Join the latest proof once for filtering or aggregation, without duplicating invoices. */
export function selectInvoicePaymentStatus(
  query: SelectQueryBuilder<InvoiceEntity>,
  alias: 'invoice' | 'i',
) {
  query.leftJoin(
    PaymentSubmissionEntity,
    'latestPaymentSubmission',
    `latestPaymentSubmission.tenant_id=${alias}.tenant_id AND latestPaymentSubmission.invoice_id=${alias}.id AND latestPaymentSubmission.id=(SELECT latest.id FROM invoice_payment_submissions latest WHERE latest.tenant_id=${alias}.tenant_id AND latest.invoice_id=${alias}.id ORDER BY latest.created_at DESC,latest.id DESC LIMIT 1)`,
  );
  query.setParameter('paymentStatusToday', jakartaDate());
  return `CASE WHEN ${alias}.paid_at IS NOT NULL THEN 'paid' WHEN latestPaymentSubmission.status='pending' THEN 'verifying' WHEN latestPaymentSubmission.status='rejected' THEN 'rejected' WHEN ${alias}.due_date<:paymentStatusToday THEN 'overdue' ELSE 'unpaid' END`;
}

export function filterInvoicePaymentStatus(
  query: SelectQueryBuilder<InvoiceEntity>,
  alias: 'invoice' | 'i',
  status: InvoicePaymentStatus,
) {
  const expression = selectInvoicePaymentStatus(query, alias);
  query.andWhere(`(${expression})=:paymentStatus`, { paymentStatus: status });
}
