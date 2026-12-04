import { effectiveAmountPaid, invoiceBalance, roundMoney } from "./feePaymentMath";

export type ExamClearanceInvoice = {
  studentId: string;
  templateId: string | null;
  dueDate: Date;
  amount: number;
  amountPaid: number | null;
  status: string;
};

export function examClearanceOutstanding(
  studentId: string,
  applicableTemplateIds: ReadonlySet<string>,
  sittingStartAt: Date,
  invoices: ExamClearanceInvoice[]
): number {
  return roundMoney(
    invoices
      .filter(
        (invoice) =>
          invoice.studentId === studentId &&
          invoice.templateId !== null &&
          applicableTemplateIds.has(invoice.templateId) &&
          invoice.dueDate <= sittingStartAt &&
          invoice.status !== "VOIDED" &&
          invoice.status !== "WRITTEN_OFF"
      )
      .reduce((sum, invoice) => {
        const amountPaid = effectiveAmountPaid(invoice);
        return sum + invoiceBalance(invoice.amount, amountPaid, invoice.status);
      }, 0)
  );
}
