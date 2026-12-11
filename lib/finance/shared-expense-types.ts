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
  description: string;
  postedOn: string;
};

export type SharedPaybackDecision = {
  paymentId: string;
  paymentVersion: number;
  requestId: string;
} & (
  | {
      kind: "confirm";
      shares: { shareId: string; transactionVersion: number; amountMinor: string }[];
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
