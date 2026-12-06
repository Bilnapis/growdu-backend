import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type SubmissionStatus =
  'pending' | 'approved' | 'rejected' | 'cancelled';

@Entity('invoice_payment_submissions')
@Index('UQ_submission_request', ['tenantId', 'requestId'], { unique: true })
@Index('UQ_submission_pending', ['tenantId', 'pendingInvoiceId'], {
  unique: true,
})
@Index('IDX_submission_queue', ['tenantId', 'status', 'createdAt'])
@Index('IDX_submission_invoice', ['tenantId', 'invoiceId', 'createdAt'])
@Index('UQ_submission_payment', ['paymentId'], { unique: true })
export class PaymentSubmissionEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'tenant_id', type: 'char', length: 36 }) tenantId: string;
  @Column({ name: 'invoice_id', type: 'char', length: 36 }) invoiceId: string;
  @Column({ name: 'parent_id', type: 'char', length: 36 }) parentId: string;
  @Column({ name: 'submitted_by', type: 'char', length: 36 })
  submittedBy: string;
  @Column({ name: 'request_id', type: 'char', length: 36 }) requestId: string;
  @Column({ name: 'request_hash', type: 'char', length: 64 })
  requestHash: string;
  @Column({ name: 'invoice_version', type: 'int', unsigned: true })
  invoiceVersion: number;
  @Column({
    type: 'decimal',
    precision: 14,
    scale: 0,
    transformer: {
      to: (v: number) => v,
      from: (v: string | number) => Number(v),
    },
  })
  amount: number;
  @Column({ name: 'paid_at', type: 'datetime', precision: 6 }) paidAt: Date;
  @Column({ type: 'varchar', length: 100, nullable: true }) reference:
    string | null;
  @Column({ type: 'varchar', length: 1000, nullable: true }) note:
    string | null;
  @Column({ name: 'proof_key', type: 'varchar', length: 60, select: false })
  proofKey: string;
  @Column({ name: 'proof_name', type: 'varchar', length: 200 })
  proofName: string;
  @Column({ name: 'proof_mime', type: 'varchar', length: 20 })
  proofMime: string;
  @Column({ type: 'varchar', length: 12, default: 'pending' })
  status: SubmissionStatus;
  @Column({
    name: 'pending_invoice_id',
    type: 'char',
    length: 36,
    nullable: true,
    asExpression: "CASE WHEN status = 'pending' THEN invoice_id ELSE NULL END",
    generatedType: 'STORED',
    insert: false,
    update: false,
    select: false,
  })
  pendingInvoiceId: string | null;
  @Column({ name: 'reviewed_by', type: 'char', length: 36, nullable: true })
  reviewedBy: string | null;
  @Column({
    name: 'reviewed_at',
    type: 'datetime',
    precision: 6,
    nullable: true,
  })
  reviewedAt: Date | null;
  @Column({ type: 'varchar', length: 1000, nullable: true }) reason:
    string | null;
  @Column({ name: 'payment_id', type: 'char', length: 36, nullable: true })
  paymentId: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 6 })
  updatedAt: Date;
}
