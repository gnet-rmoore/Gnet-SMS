export type InstallmentDraft = {
  academicPeriodId: string;
  periodLabel: string;
  periodOrder: number;
  percentage: number;
  dueDate: string | Date;
};

export function validateInstallmentDrafts(
  drafts: InstallmentDraft[],
  expectedAcademicPeriodIds: string[]
): void {
  const expected = new Set(expectedAcademicPeriodIds);
  const seen = new Set<string>();
  if (drafts.length !== expected.size || expected.size === 0) {
    throw Object.assign(new Error("Every academic period must have one installment"), {
      status: 400,
      code: "INSTALLMENT_PERIODS_INCOMPLETE",
    });
  }

  for (const draft of drafts) {
    const percentage = Number(draft.percentage);
    if (
      !draft.academicPeriodId ||
      !expected.has(draft.academicPeriodId) ||
      seen.has(draft.academicPeriodId)
    ) {
      throw Object.assign(new Error("Installment periods must be unique and match the calendar"), {
        status: 400,
        code: "INVALID_INSTALLMENT_PERIOD",
      });
    }
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      throw Object.assign(new Error("Each installment percentage must be greater than 0 and at most 100"), {
        status: 400,
        code: "INVALID_INSTALLMENT_PERCENTAGE",
      });
    }
    if (!draft.periodLabel.trim() || !Number.isInteger(draft.periodOrder)) {
      throw Object.assign(new Error("Each installment needs a period label and order"), {
        status: 400,
        code: "INVALID_INSTALLMENT_PERIOD",
      });
    }
    if (!Number.isFinite(new Date(draft.dueDate).getTime())) {
      throw Object.assign(new Error("Each installment needs a valid due date"), {
        status: 400,
        code: "INVALID_INSTALLMENT_DUE_DATE",
      });
    }
    seen.add(draft.academicPeriodId);
  }

  const total = drafts.reduce((sum, draft) => sum + Number(draft.percentage), 0);
  if (Math.abs(total - 100) > 0.01) {
    throw Object.assign(new Error("Installment percentages must total 100%"), {
      status: 400,
      code: "INSTALLMENT_PERCENTAGES_MUST_TOTAL_100",
    });
  }
}

export function splitAmountIntoInstallments(
  totalAmount: number,
  percentages: number[]
): number[] {
  const totalCents = Math.round(Number(totalAmount) * 100);
  const percentageTotal = percentages.reduce((sum, percentage) => sum + Number(percentage), 0);
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents <= 0 ||
    percentages.length === 0 ||
    percentages.some((value) => !Number.isFinite(Number(value)) || Number(value) <= 0) ||
    Math.abs(percentageTotal - 100) > 0.01
  ) {
    throw Object.assign(new Error("Cannot split this amount using the installment plan"), {
      status: 400,
      code: "INVALID_INSTALLMENT_SPLIT",
    });
  }

  let allocated = 0;
  return percentages.map((percentage, index) => {
    if (index === percentages.length - 1) return (totalCents - allocated) / 100;
    const cents = Math.round((totalCents * Number(percentage)) / 100);
    allocated += cents;
    return cents / 100;
  });
}

export function summarizeInstallmentClearance(
  invoices: Array<{ amount: number; amountPaid: number; status: string }>
): { eligible: boolean; outstanding: number } {
  const outstandingCents = invoices.reduce((sum, invoice) => {
    if (invoice.status === "VOIDED" || invoice.status === "WRITTEN_OFF") return sum;
    const amount = Math.round(Number(invoice.amount) * 100);
    const paid = Math.round(Number(invoice.amountPaid) * 100);
    return sum + Math.max(0, amount - paid);
  }, 0);
  return {
    eligible: outstandingCents === 0,
    outstanding: outstandingCents / 100,
  };
}
