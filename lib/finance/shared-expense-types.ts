export type ExpensePerson = { id: string; name: string };

export type SharedExpenseShare = {
  id: string;
  personId: string;
  personName: string;
  transactionId: string;
  transactionVersion: number;
  description: string;
  postedOn: string;
  currencyCode: string;
  originalMinor: string;
  openMinor: string;
};

export type PersonLoan = Omit<SharedExpenseShare, "transactionId" | "transactionVersion"> & { loanVersion: number; valuedOn: string };
export type PersonLine = SharedExpenseShare | PersonLoan;
export const isLoanLine = (line: PersonLine): line is PersonLoan => "loanVersion" in line;

export type SharedPaybackReview = {
  paymentId: string;
  paymentVersion: number;
  personId: string | null;
  candidatePersonIds: string[];
  suggestedShareIds: string[];
  description: string;
  postedOn: string;
  currencyCode: string;
  amountMinor: string;
  remainingMinor: string;
  status: "pending" | "confirmed" | "unrelated" | "needs_fix";
};

export type SharedPaybackAllocation = {
  id: string;
  paymentId: string;
  paymentVersion: number;
  shareId: string;
  amountMinor: string;
  currencyCode: string;
  settledMinor: string;
  settledCurrency: string;
  description: string;
  postedOn: string;
};

export type LoanRepayment = SharedPaybackAllocation & { wealthEventId: string; loanVersion: number };
export const isLoanRepayment = (link: SharedPaybackAllocation | LoanRepayment): link is LoanRepayment => "wealthEventId" in link;

export type SharedPaybackDecision = {
  paymentId: string;
  paymentVersion: number;
  requestId: string;
} & (
  | {
      kind: "confirm";
      shares: { shareId: string; transactionVersion: number; amountMinor: string; shareMinor?: string }[];
      loans?: { itemId: string; amountMinor: string }[];
      payerPersonId?: string;
      rememberSenderAs?: string;
    }
  | { kind: "unrelated" }
);

export type SharedPeopleMovement = {
  personId: string;
  currencyCode: string;
  postedOn: string;
  deltaMinor: string;
  source: "purchase" | "refund" | "payback";
  sourceTransactionId: string;
  shareId: string | null;
};

export type SharedPaybackSuggestion = {
  paymentId: string;
  paymentVersion: number;
  personId: string | null;
  candidatePersonIds: string[];
  suggestedShareIds: string[];
};
