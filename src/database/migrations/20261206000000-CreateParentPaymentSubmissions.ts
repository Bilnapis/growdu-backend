import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateParentPaymentSubmissions20261206000000 implements MigrationInterface {
  name = 'CreateParentPaymentSubmissions20261206000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE invoice_payment_submissions (
      id char(36) PRIMARY KEY, tenant_id char(36) NOT NULL, invoice_id char(36) NOT NULL,
      parent_id char(36) NOT NULL, submitted_by char(36) NOT NULL, request_id char(36) NOT NULL,
      request_hash char(64) NOT NULL, invoice_version int unsigned NOT NULL, amount decimal(14,0) NOT NULL,
      paid_at datetime(6) NOT NULL, reference varchar(100) NULL, note varchar(1000) NULL,
      proof_key varchar(60) NOT NULL, proof_name varchar(200) NOT NULL, proof_mime varchar(20) NOT NULL,
      status varchar(12) NOT NULL DEFAULT 'pending',
      pending_invoice_id char(36) GENERATED ALWAYS AS (CASE WHEN status='pending' THEN invoice_id ELSE NULL END) STORED,
      reviewed_by char(36) NULL, reviewed_at datetime(6) NULL, reason varchar(1000) NULL, payment_id char(36) NULL,
      created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY UQ_submission_request (tenant_id,request_id),
      UNIQUE KEY UQ_submission_pending (tenant_id,pending_invoice_id),
      UNIQUE KEY UQ_submission_payment (payment_id),
      KEY IDX_submission_queue (tenant_id,status,created_at),
      KEY IDX_submission_invoice (tenant_id,invoice_id,created_at),
      FOREIGN KEY (tenant_id,invoice_id) REFERENCES invoices(tenant_id,id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id,parent_id) REFERENCES parents(tenant_id,id) ON DELETE RESTRICT,
      FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (payment_id) REFERENCES invoice_payments(id) ON DELETE RESTRICT,
      CONSTRAINT CHK_submission_status CHECK (status IN ('pending','approved','rejected','cancelled')),
      CONSTRAINT CHK_submission_amount CHECK (amount>0)
    )`);
    await q.query(
      'CREATE INDEX IDX_session_student_parent ON class_session_students(student_id,session_id)',
    );
  }
  async down(q: QueryRunner): Promise<void> {
    // MySQL may replace its implicit student FK index with the new composite index.
    const supporting: { Key_name: string }[] = await q.query(
      "SHOW INDEX FROM class_session_students WHERE Column_name='student_id' AND Seq_in_index=1 AND Key_name<>'IDX_session_student_parent'",
    );
    if (supporting.length === 0)
      await q.query(
        'CREATE INDEX student_id ON class_session_students(student_id)',
      );
    await q.query(
      'DROP INDEX IDX_session_student_parent ON class_session_students',
    );
    await q.query('DROP TABLE invoice_payment_submissions');
  }
}
