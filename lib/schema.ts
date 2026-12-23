import { sql } from "drizzle-orm";
import { pgTable, pgSchema, uuid, text, smallint, timestamp, date, bigint, integer, numeric, jsonb, boolean, uniqueIndex, unique, index, check, primaryKey, foreignKey, type AnyPgColumn } from "drizzle-orm/pg-core";

export const dashboardLayouts = pgTable("dashboard_layouts", {
  workspaceId: uuid("workspace_id").primaryKey().references((): AnyPgColumn => workspaces.id, { onDelete: "cascade" }),
  items: text("items").array().notNull(),
  cells: jsonb("cells").notNull().default({}),
  custom: jsonb("custom").notNull().default({}),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("dashboard_layouts_items_check", sql`cardinality(${table.items}) <= 50`),
  check("dashboard_layouts_version_check", sql`${table.version} > 0`),
  check("dashboard_layouts_cells_check", sql`jsonb_typeof(${table.cells}) = 'object'`),
  check("dashboard_layouts_custom_check", sql`jsonb_typeof(${table.custom}) = 'object'`),
]);

const authUsers = pgSchema("auth").table("users", { id: uuid("id").primaryKey() });

export const summaryRuns = pgTable("summary_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").notNull().references((): AnyPgColumn => backgroundJobs.id),
  periodStart: date("period_start").notNull(),
  cadence: text("cadence").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("summary_runs_workspace_id_cadence_period_start_key").on(table.workspaceId, table.cadence, table.periodStart),
  check("summary_runs_cadence_check", sql`${table.cadence} in ('weekly','monthly')`),
]);

export const transactionSplitSets = pgTable("transaction_split_sets", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id),
  transactionId: uuid("transaction_id").notNull().references((): AnyPgColumn => transactions.id),
  requestId: uuid("request_id").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  before: jsonb("before").notNull(), after: jsonb("after").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [
  unique("transaction_split_sets_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  uniqueIndex("transaction_split_sets_one_active").on(table.transactionId).where(sql`${table.undoneAt} is null`),
]);

export const expensePeople = pgTable("expense_people", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("expense_people_workspace").on(table.workspaceId),
  unique("expense_people_workspace_id_normalized_name_key").on(table.workspaceId, table.normalizedName),
  unique("expense_people_id_workspace_id_key").on(table.id, table.workspaceId),
  check("expense_people_name_check", sql`char_length(btrim(${table.name})) between 1 and 100`),
  check("expense_people_normalized_name_check", sql`${table.normalizedName} = lower(btrim(${table.name}))`),
]);

export const sharedPaybackReviews = pgTable("shared_payback_reviews", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id, { onDelete: "cascade" }),
  paymentId: uuid("payment_id").notNull().unique().references((): AnyPgColumn => transactions.id),
  paymentVersion: integer("payment_version").notNull().default(0),
  personId: uuid("person_id").references(() => expensePeople.id, { onDelete: "set null" }),
  candidatePersonIds: uuid("candidate_person_ids").array().notNull().default(sql`'{}'::uuid[]`),
  suggestedShareIds: uuid("suggested_share_ids").array().notNull().default(sql`'{}'::uuid[]`),
  status: text("status").notNull().default("pending"),
  decidedRequestId: uuid("decided_request_id"),
  decision: jsonb("decision"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  actorId: uuid("actor_id").references(() => authUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("shared_payback_reviews_decided_request").on(table.workspaceId, table.decidedRequestId).where(sql`${table.decidedRequestId} is not null`),
  index("shared_payback_reviews_open").on(table.workspaceId, table.createdAt).where(sql`${table.status} in ('pending','needs_fix')`),
  check("shared_payback_reviews_payment_version_check", sql`${table.paymentVersion} >= 0`),
  check("shared_payback_reviews_status_check", sql`${table.status} in ('pending','confirmed','unrelated','needs_fix')`),
  check("shared_payback_reviews_decided_check", sql`${table.status} not in ('confirmed','unrelated') or ${table.decidedRequestId} is not null`),
  check("shared_payback_reviews_candidate_person_ids_check", sql`cardinality(${table.candidatePersonIds}) <= 50`),
  check("shared_payback_reviews_suggested_share_ids_check", sql`cardinality(${table.suggestedShareIds}) <= 50`),
]);

export const sharedPaybackAllocations = pgTable("shared_payback_allocations", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id, { onDelete: "cascade" }),
  paymentId: uuid("payment_id").notNull().references((): AnyPgColumn => transactions.id),
  shareId: uuid("share_id").notNull().references(() => transactionSplits.id),
  personId: uuid("person_id").notNull().references(() => expensePeople.id),
  payerPersonId: uuid("payer_person_id").references(() => expensePeople.id, { onDelete: "set null" }),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  shareMinor: bigint("share_minor", { mode: "bigint" }),
  shareCurrency: text("share_currency"),
  requestId: uuid("request_id").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  correctionEventId: uuid("correction_event_id").references((): AnyPgColumn => correctionEvents.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
  undoneRequestId: uuid("undone_request_id"),
}, (table) => [
  unique("shared_payback_allocations_workspace_id_request_id_share_id_key").on(table.workspaceId, table.requestId, table.shareId),
  uniqueIndex("shared_payback_allocations_undo_request").on(table.workspaceId, table.undoneRequestId).where(sql`${table.undoneRequestId} is not null`),
  index("shared_payback_allocations_payment").on(table.paymentId).where(sql`${table.undoneAt} is null`),
  index("shared_payback_allocations_share").on(table.shareId).where(sql`${table.undoneAt} is null`),
  index("shared_payback_allocations_person").on(table.personId).where(sql`${table.undoneAt} is null`),
  check("shared_payback_allocations_amount_minor_check", sql`${table.amountMinor} <> 0`),
  check("shared_payback_allocations_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("shared_payback_allocations_share_currency_check", sql`(${table.shareMinor} is null and ${table.shareCurrency} is null)
    or (${table.shareMinor} is not null and ${table.shareMinor} <> 0 and sign(${table.shareMinor}) = sign(${table.amountMinor}) and ${table.shareCurrency} is not null and ${table.shareCurrency} <> ${table.currencyCode})`),
]);

export const transactionSplits = pgTable("transaction_splits", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references((): AnyPgColumn => workspaces.id),
  parentTransactionId: uuid("parent_transaction_id").notNull().references((): AnyPgColumn => transactions.id),
  splitSetId: uuid("split_set_id").notNull().references(() => transactionSplitSets.id),
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id),
  personId: uuid("person_id"),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  note: text("note").notNull().default(""),
  ordinal: integer("ordinal").notNull(),
}, (table) => [
  index("transaction_splits_workspace").on(table.workspaceId),
  unique("transaction_splits_split_set_id_ordinal_key").on(table.splitSetId, table.ordinal),
  uniqueIndex("transaction_splits_one_person_line").on(table.splitSetId, table.personId).where(sql`${table.personId} is not null`),
  index("transaction_splits_person").on(table.personId).where(sql`${table.personId} is not null`),
  foreignKey({ columns: [table.personId, table.workspaceId], foreignColumns: [expensePeople.id, expensePeople.workspaceId], name: "transaction_splits_person_id_fkey" }),
  check("transaction_splits_amount_minor_check", sql`${table.amountMinor} <> 0`),
  check("transaction_splits_note_check", sql`char_length(${table.note}) <= 500`),
  check("transaction_splits_ordinal_check", sql`${table.ordinal} between 1 and 20`),
  check("transaction_splits_person_category_check", sql`${table.personId} is null or ${table.categoryId} is null`),
]);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: uuid("owner_id").notNull().unique().references(() => authUsers.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("My finances"),
  displayCurrency: text("display_currency").notNull().default("EUR"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const accounts = pgTable("accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  type: text("type").notNull().default("checking"),
  currencyCode: text("currency_code").notNull(),
  version: integer("version").notNull().default(1),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("accounts_workspace").on(table.workspaceId, table.id),
]);

export const balanceSnapshots = pgTable("balance_snapshots", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  provenance: text("provenance").notNull(),
  boundaryKind: text("boundary_kind").notNull().default("date_only"),
  balanceType: text("balance_type"),
  sourceTransactionId: uuid("source_transaction_id").references((): AnyPgColumn => sourceTransactions.id),
  coveredTransactions: jsonb("covered_transactions"),
  actorId: uuid("actor_id").references(() => authUsers.id),
  commandInput: jsonb("command_input"),
  version: integer("version").notNull().default(1),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("balance_snapshots_workspace_id").on(table.workspaceId, table.id),
  check("balance_snapshots_boundary_kind_check", sql`${table.boundaryKind} in ('date_only','after_transaction','reviewed_activity') and (${table.boundaryKind} <> 'after_transaction' or ${table.sourceTransactionId} is not null) and (${table.boundaryKind} <> 'reviewed_activity' or (${table.coveredTransactions} is not null and jsonb_typeof(${table.coveredTransactions}) = 'array' and ${table.actorId} is not null))`),
  check("balance_snapshots_version_check", sql`${table.version} > 0`),
  check("balance_snapshots_balance_type_check", sql`${table.balanceType} is null or ${table.balanceType} ~ '^[A-Z]{4}$'`),
]);

export const dataSources = pgTable("data_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  accountId: uuid("account_id").references(() => accounts.id),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("data_sources_workspace").on(table.workspaceId),
]);

export const imports = pgTable("imports", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  sourceId: uuid("source_id").references(() => dataSources.id),
  filename: text("filename").notNull(),
  storagePath: text("storage_path").notNull(),
  fileHash: text("file_hash").notNull(),
  status: text("status").notNull().default("pending"),
  runVersion: integer("run_version").notNull().default(1),
  routeAccounts: jsonb("route_accounts").notNull().default({}),
  mapping: jsonb("mapping"),
  totalRows: integer("total_rows").notNull().default(0),
  newRows: integer("new_rows").notNull().default(0),
  matchedRows: integer("matched_rows").notNull().default(0),
  reviewRows: integer("review_rows").notNull().default(0),
  classificationReviewRows: integer("classification_review_rows").notNull().default(0),
  rejectedRows: integer("rejected_rows").notNull().default(0),
  error: text("error"),
  attentionDismissedAt: timestamp("attention_dismissed_at", { withTimezone: true }),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
    uniqueIndex("imports_workspace_hash_unique").on(table.workspaceId, table.fileHash).where(sql`${table.status} <> 'undone'`),
  check("imports_classification_review_rows_check", sql`${table.classificationReviewRows} >= 0`),
  check("imports_run_version_check", sql`${table.runVersion} > 0`),
  check("imports_route_accounts_check", sql`jsonb_typeof(${table.routeAccounts}) = 'object'`),
]);

export const bankConnections = pgTable("bank_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  provider: text("provider").notNull().default("enable_banking"),
  aspspName: text("aspsp_name").notNull(),
  aspspCountry: text("aspsp_country").notNull(),
  sessionIdEncrypted: text("session_id_encrypted"),
  authState: uuid("auth_state").defaultRandom().notNull().unique(),
  status: text("status").notNull().default("pending"),
  validUntil: timestamp("valid_until", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
  lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
  lastError: text("last_error"),
  syncLeaseToken: uuid("sync_lease_token"),
  syncLeaseUntil: timestamp("sync_lease_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("bank_connections_workspace_idx").on(table.workspaceId),
  check("bank_connections_provider_check", sql`${table.provider} = 'enable_banking'`),
  check("bank_connections_aspsp_name_check", sql`char_length(${table.aspspName}) between 1 and 200`),
  check("bank_connections_aspsp_country_check", sql`${table.aspspCountry} ~ '^[A-Z]{2}$'`),
  check("bank_connections_status_check", sql`${table.status} in ('pending','active','expired','revoked','error')`),
  check("bank_connections_last_error_check", sql`char_length(${table.lastError}) <= 1000`),
  check("bank_connections_check", sql`${table.status} <> 'active' or (${table.sessionIdEncrypted} is not null and ${table.validUntil} is not null)`),
]);

export const bankConnectionAccounts = pgTable("bank_connection_accounts", {
  connectionId: uuid("connection_id").notNull().references(() => bankConnections.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  providerAccountUid: text("provider_account_uid").notNull(),
  iban: text("iban"),
  currencyCode: text("currency_code").notNull(),
  accountName: text("account_name").notNull(),
  lastBookedOn: date("last_booked_on"),
  lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
  nextAllowedAt: timestamp("next_allowed_at", { withTimezone: true }),
  lastError: text("last_error"),
  accountId: uuid("account_id").references(() => accounts.id, { onDelete: "set null" }),
  asksAccountId: uuid("asks_account_id").references(() => accounts.id, { onDelete: "set null" }),
  asksMatches: integer("asks_matches"),
}, (table) => [
  index("bank_connection_accounts_workspace").on(table.workspaceId),
  index("bank_connection_accounts_account").on(table.accountId).where(sql`${table.accountId} is not null`),
  check("bank_connection_accounts_asks_matches_check", sql`${table.asksMatches} > 0`),
  primaryKey({ columns: [table.connectionId, table.providerAccountUid] }),
  check("bank_connection_accounts_provider_account_uid_check", sql`char_length(${table.providerAccountUid}) between 1 and 200`),
  check("bank_connection_accounts_iban_check", sql`char_length(${table.iban}) <= 34`),
  check("bank_connection_accounts_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("bank_connection_accounts_account_name_check", sql`char_length(${table.accountName}) between 1 and 100`),
  check("bank_connection_accounts_last_error_check", sql`char_length(${table.lastError}) <= 1000`),
]);

export const scalableConnections = pgTable("scalable_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  authState: uuid("auth_state").defaultRandom().notNull().unique(),
  pkceVerifierEncrypted: text("pkce_verifier_encrypted"),
  tokensEncrypted: text("tokens_encrypted"),
  status: text("status").notNull().default("pending"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastError: text("last_error"),
  portfolio: jsonb("portfolio"),
  tradingAccess: text("trading_access"),
  historyStatus: text("history_status"),
  historyCheckedOn: date("history_checked_on"),
  historyError: text("history_error"),
  tokenVersion: integer("token_version").notNull().default(0),
  refreshClaimedUntil: timestamp("refresh_claimed_until", { withTimezone: true }),
  portfolioFetchedAt: timestamp("portfolio_fetched_at", { withTimezone: true }),
  transfersBackfilledAt: timestamp("transfers_backfilled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("scalable_connections_workspace_idx").on(table.workspaceId),
  check("scalable_connections_client_id_check", sql`char_length(${table.clientId}) between 1 and 200`),
  check("scalable_connections_redirect_uri_check", sql`char_length(${table.redirectUri}) between 1 and 500`),
  check("scalable_connections_status_check", sql`${table.status} in ('pending','active','expired','revoked','error')`),
  check("scalable_connections_last_error_check", sql`char_length(${table.lastError}) <= 1000`),
  check("scalable_connections_trading_access_check", sql`${table.tradingAccess} in ('full','read')`),
  check("scalable_connections_check", sql`${table.status} <> 'active' or ${table.tokensEncrypted} is not null`),
  check("scalable_connections_portfolio_check", sql`${table.portfolio} is null or jsonb_typeof(${table.portfolio}) = 'object'`),
  check("scalable_connections_history_status_check", sql`${table.historyStatus} in ('ok','failed')`),
  check("scalable_connections_history_error_check", sql`char_length(${table.historyError}) <= 1000`),
]);

export const scalableTransfers = pgTable("scalable_transfers", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  providerId: text("provider_id").notNull(),
  type: text("type").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  onDate: date("on_date").notNull(),
  status: text("status").notNull(),
  isCancellation: boolean("is_cancellation").notNull().default(false),
  description: text("description"),
  returnsProviderId: text("returns_provider_id"),
  revision: integer("revision").notNull().default(1),
  revisions: jsonb("revisions").notNull().default(sql`'[]'::jsonb`),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.providerId] }),
  index("scalable_transfers_date").on(table.workspaceId, table.onDate),
  check("scalable_transfers_type_check", sql`${table.type} in ('DEPOSIT','WITHDRAWAL')`),
  check("scalable_transfers_amount_minor_check", sql`${table.amountMinor} <> 0`),
  check("scalable_transfers_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
]);

export const iouRepayments = pgTable("iou_repayments", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => wealthItems.id, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  wealthEventId: uuid("wealth_event_id").notNull().references(() => wealthEvents.id, { onDelete: "cascade" }),
  appliedMinor: bigint("applied_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  transactionAmountMinor: bigint("transaction_amount_minor", { mode: "bigint" }).notNull(),
  transactionPostedOn: date("transaction_posted_on").notNull(),
  requestId: uuid("request_id").notNull(),
  actorId: uuid("actor_id").references(() => authUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
}, (table) => [
  unique("iou_repayments_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  index("iou_repayments_transaction").on(table.transactionId),
  index("iou_repayments_item").on(table.itemId),
  check("iou_repayments_applied_minor_check", sql`${table.appliedMinor} > 0`),
  check("iou_repayments_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
]);

export const scalableTradeDetails = pgTable("scalable_trade_details", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  providerId: text("provider_id").notNull(),
  isin: text("isin").notNull(),
  priceText: text("price_text"),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.providerId] }),
  check("scalable_trade_details_price_text_check", sql`${table.priceText} ~ '^[0-9]+(\\.[0-9]+)?$'`),
]);

export const scalableSecurityCharts = pgTable("scalable_security_charts", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  isin: text("isin").notNull(),
  timeframe: text("timeframe").notNull(),
  currencyCode: text("currency_code").notNull(),
  points: jsonb("points").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.isin, table.timeframe] }),
  check("scalable_security_charts_isin_check", sql`${table.isin} ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'`),
  check("scalable_security_charts_timeframe_check", sql`${table.timeframe} in ('one_day','seven_days','one_month','one_year','max')`),
  check("scalable_security_charts_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("scalable_security_charts_points_check", sql`jsonb_typeof(${table.points}) = 'array'`),
]);

export const scalableSecurityTrades = pgTable("scalable_security_trades", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  providerId: text("provider_id").notNull(),
  isin: text("isin").notNull(),
  side: text("side").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  quantityText: text("quantity_text").notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.providerId] }),
  index("scalable_security_trades_isin").on(table.workspaceId, table.isin, table.occurredAt),
  check("scalable_security_trades_provider_id_check", sql`char_length(${table.providerId}) between 1 and 200`),
  check("scalable_security_trades_isin_check", sql`${table.isin} ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'`),
  check("scalable_security_trades_side_check", sql`${table.side} in ('BUY','SELL')`),
  check("scalable_security_trades_quantity_text_check", sql`${table.quantityText} ~ '^[0-9]+(\\.[0-9]+)?$'`),
]);

export const scalableValueHistory = pgTable("scalable_value_history", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  onDate: date("on_date").notNull(),
  currencyCode: text("currency_code").notNull(),
  securitiesMinor: bigint("securities_minor", { mode: "bigint" }).notNull(),
  cryptoMinor: bigint("crypto_minor", { mode: "bigint" }).notNull(),
  cashMinor: bigint("cash_minor", { mode: "bigint" }).notNull(),
  totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.onDate] }),
  check("scalable_value_history_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("scalable_value_history_check", sql`${table.totalMinor} = ${table.securitiesMinor} + ${table.cryptoMinor} + ${table.cashMinor}`),
]);

export const serviceKeys = pgTable("service_keys", {
  name: text("name").primaryKey(),
  valueEncrypted: text("value_encrypted").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("service_keys_name_check", sql`${table.name} in ('openai_api_key','openrouter_api_key','enable_banking_app_id','enable_banking_private_key')`),
  check("service_keys_value_encrypted_check", sql`char_length(${table.valueEncrypted}) between 1 and 20000`),
]);

export const ownAccountIdentifiers = pgTable("own_account_identifiers", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").references(() => accounts.id, { onDelete: "cascade" }),
  iban: text("iban"),
  nameKey: text("name_key"),
  confirmed: boolean("confirmed").notNull().default(false),
  label: text("label").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique("own_account_identifiers_workspace_id_iban_key").on(table.workspaceId, table.iban),
  unique("own_account_identifiers_workspace_id_name_key_key").on(table.workspaceId, table.nameKey),
  check("own_account_identifiers_iban_check", sql`${table.iban} ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$'`),
  check("own_account_identifiers_name_key_check", sql`${table.nameKey} is null or char_length(${table.nameKey}) between 1 and 120`),
  check("own_account_identifiers_identity_check", sql`(${table.iban} is not null) <> (${table.nameKey} is not null)`),
  check("own_account_identifiers_label_check", sql`char_length(btrim(${table.label})) between 1 and 120`),
]);

export const importControlEvents = pgTable("import_control_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  importId: uuid("import_id").notNull().references(() => imports.id),
  requestId: uuid("request_id").notNull(), action: text("action").notNull(), result: jsonb("result").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [unique("import_control_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  check("import_control_events_action_check", sql`${table.action} in ('cancel','resume')`),
  check("import_control_events_result_check", sql`jsonb_typeof(${table.result}) = 'object'`)]);

export const importStaging = pgTable("import_staging", {
  importId: uuid("import_id").primaryKey().references(() => imports.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  stageVersion: integer("stage_version").notNull(),
  fileHash: text("file_hash").notNull(),
  mapping: jsonb("mapping").notNull(),
  routeAccounts: jsonb("route_accounts").notNull(),
  rows: jsonb("rows").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("import_staging_workspace").on(table.workspaceId),
  check("import_staging_stage_version_check", sql`${table.stageVersion} = 1`),
  check("import_staging_rows_check", sql`jsonb_typeof(${table.rows}) = 'array' and jsonb_array_length(${table.rows}) <= 10000 and octet_length(${table.rows}::text) <= 64000000`),
]);

export const sourceTransactions = pgTable("source_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  importId: uuid("import_id").notNull().references(() => imports.id),
  rowNumber: integer("row_number").notNull(),
  originalRow: jsonb("original_row").notNull(),
  feeEvidence: jsonb("fee_evidence"),
  normalizedRow: jsonb("normalized_row"),
  externalId: text("external_id"),
  reviewReasons: text("review_reasons").array().notNull().default(sql`'{}'::text[]`),
  status: text("status").notNull().default("new"),
}, (table) => [
  index("source_transactions_workspace_id").on(table.workspaceId, table.id),
  index("source_transactions_import_external_idx").using("hash", table.externalId),
  check("source_transactions_normalized_row_check", sql`${table.normalizedRow} is null or jsonb_typeof(${table.normalizedRow}) = 'object'`),
  unique("source_transactions_import_row_unique").on(table.importId, table.rowNumber),
  check("source_transactions_fee_evidence_check", sql`${table.feeEvidence} is null or (jsonb_typeof(${table.feeEvidence}) = 'object' and ${table.feeEvidence} ? 'treatment' and ${table.feeEvidence}->>'treatment' is not null and ${table.feeEvidence}->>'treatment' in ('included','additional','unknown'))`),
  check("source_transactions_review_reasons_check", sql`${table.reviewReasons} <@ array['source_transfer','source_exchange','source_type','refund_sign','fee_semantics','excluded_by_review']::text[]`),
]);

export const importRowDecisions = pgTable("import_row_decisions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  sourceId: uuid("source_id").notNull().references(() => sourceTransactions.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  sourceRecord: jsonb("source_record").notNull(),
  transactionRecord: jsonb("transaction_record"),
  balanceRecords: jsonb("balance_records").notNull().default([]),
  actorId: uuid("actor_id").references(() => authUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id, { onDelete: "set null" }),
}, table => [
  uniqueIndex("import_row_decisions_active").on(table.sourceId).where(sql`${table.undoneAt} is null`),
  index("import_row_decisions_workspace").on(table.workspaceId, table.sourceId),
  check("import_row_decisions_action_check", sql`${table.action} in ('accepted','rejected')`),
]);

export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  createdBy: text("created_by").notNull().default("owner"),
  ownerTouched: boolean("owner_touched").notNull().default(false),
}, (table) => [unique("categories_workspace_name_unique").on(table.workspaceId, table.name), unique("categories_id_workspace_key").on(table.id, table.workspaceId),
  check("categories_created_by_check", sql`${table.createdBy} in ('owner','ai')`)]);

export const merchants = pgTable("merchants", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: text("created_by").notNull().default("owner"),
  ownerTouched: boolean("owner_touched").notNull().default(false),
}, (table) => [
  check("merchants_created_by_check", sql`${table.createdBy} in ('owner','ai')`),
  unique("merchants_workspace_normalized_unique").on(table.workspaceId, table.normalizedName),
  index("merchants_workspace_normalized_idx").on(table.workspaceId, table.normalizedName),
  check("merchants_name_check", sql`char_length(${table.name}) between 1 and 100`),
  check("merchants_normalized_name_check", sql`char_length(${table.normalizedName}) between 1 and 100`),
]);

export const organizationRules = pgTable("organization_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, {onDelete:"cascade"}),
  descriptionKey: text("description_key").notNull(),
  merchantId: uuid("merchant_id").references(() => merchants.id),
  categoryId: uuid("category_id").references(() => categories.id),
  approvedBy: uuid("approved_by").notNull().references(() => authUsers.id),
  enabled: boolean("enabled").notNull().default(true),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", {withTimezone:true}).defaultNow().notNull(),
}, table => [
  unique("organization_rules_workspace_id_description_key_key").on(table.workspaceId,table.descriptionKey),
  check("organization_rules_description_key_check", sql`char_length(${table.descriptionKey}) between 3 and 1000`),
  check("organization_rules_version_check", sql`${table.version}>0`),
  check("organization_rules_check", sql`${table.merchantId} is not null or ${table.categoryId} is not null`),
]);

export const transactions = pgTable("transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  postedOn: date("posted_on").notNull(),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  description: text("description").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  eventName: text("event_name"),
  reviewReasons: text("review_reasons").array().notNull().default(sql`'{}'::text[]`),
  status: text("status").notNull().default("posted"),
  kind: text("kind").notNull().default("ordinary"),
  categoryId: uuid("category_id").references(() => categories.id),
  merchantId: uuid("merchant_id").references(() => merchants.id, { onDelete: "set null" }),
  note: text("note"),
  transferId: uuid("transfer_id").references((): AnyPgColumn => transactions.id, { onDelete: "set null" }),
  refundOfId: uuid("refund_of_id").references((): AnyPgColumn => transactions.id, { onDelete: "set null" }),
  version: integer("version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  organizedBy: text("organized_by"),
  aiConfidence: text("ai_confidence"),
  aiReason: text("ai_reason"),
  organizeOpId: uuid("organize_op_id"),
  identityId: uuid("identity_id").references((): AnyPgColumn => organizeIdentities.id, { onDelete: "set null" }),
  meaning: text("meaning"),
  meaningBy: text("meaning_by"),
}, (table) => [
  index("transactions_unsure").on(table.workspaceId).where(sql`${table.meaning} = 'unsure'`),
  check("transactions_meaning_check", sql`${table.meaning} in ('earned','back','neither','unsure')`),
  check("transactions_meaning_by_check", sql`${table.meaningBy} in ('system','ai','owner')`),
  check("transactions_meaning_by", sql`(${table.meaning} is null) = (${table.meaningBy} is null)`),
  index("transactions_workspace_id").on(table.workspaceId, table.id),
  index("transactions_workspace_posted").on(table.workspaceId, table.postedOn.desc(), table.id.desc()),
  index("transactions_import_description_idx").using("hash", table.description),
  index("transactions_merchant_id_idx").on(table.merchantId).where(sql`${table.merchantId} is not null`),
  index("transactions_account_posted_at_idx").on(table.workspaceId, table.accountId, table.postedAt).where(sql`${table.postedAt} is not null`),
  index("transactions_transfer_id_idx").on(table.transferId).where(sql`${table.transferId} is not null`),
  index("transactions_refund_of_id_idx").on(table.refundOfId).where(sql`${table.refundOfId} is not null`),
  index("transactions_identity_idx").on(table.identityId).where(sql`${table.identityId} is not null`),
  check("transactions_review_reasons_check", sql`${table.reviewReasons} <@ array['source_transfer','source_exchange','source_type','refund_sign','fee_semantics']::text[]`),
  check("transactions_tags_count", sql`cardinality(${table.tags}) <= 20`),
  check("transactions_event_name_length", sql`length(${table.eventName}) <= 120`),
  check("transactions_kind_check", sql`${table.kind} in ('ordinary', 'transfer', 'refund')`),
  check("transactions_no_self_transfer", sql`${table.transferId} is null or ${table.transferId} <> ${table.id}`),
  check("transactions_no_self_refund", sql`${table.refundOfId} is null or ${table.refundOfId} <> ${table.id}`),
  check("transactions_organized_by_check", sql`${table.organizedBy} in ('owner','rule','memory','ai','system')`),
  check("transactions_ai_confidence_check", sql`${table.aiConfidence} in ('high','medium','low')`),
  check("transactions_ai_reason_check", sql`char_length(${table.aiReason}) <= 500`),
]);

export const bankTransactionRaw = pgTable("bank_transaction_raw", {
  importId: uuid("import_id").notNull().references(() => imports.id, { onDelete: "cascade" }),
  rowNumber: integer("row_number").notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  bankId: text("bank_id"),
  raw: jsonb("raw").notNull().default(sql`'{}'::jsonb`),
  paymentType: text("payment_type").notNull().default("unknown"),
  bankCode: text("bank_code"),
  bankSubCode: text("bank_sub_code"),
  mcc: text("mcc"),
  counterpartyName: text("counterparty_name"),
  counterpartyIban: text("counterparty_iban"),
  counterpartyBic: text("counterparty_bic"),
  counterpartyIds: jsonb("counterparty_ids").notNull().default(sql`'[]'::jsonb`),
  ownSideIds: jsonb("own_side_ids").notNull().default(sql`'[]'::jsonb`),
  creditorId: text("creditor_id"),
  mandateRef: text("mandate_ref"),
  instructedAmount: text("instructed_amount"),
  instructedCurrency: text("instructed_currency"),
  exchangeRate: text("exchange_rate"),
  ownAccount: boolean("own_account").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ columns: [table.importId, table.rowNumber] }),
  index("bank_transaction_raw_workspace_idx").on(table.workspaceId),
  check("bank_transaction_raw_row_number_check", sql`${table.rowNumber} >= 2`),
  check("bank_transaction_raw_payment_type_check", sql`${table.paymentType} in ('card','transfer','direct_debit','cash','fee_interest','top_up','exchange','unknown')`),
  check("bank_transaction_raw_raw_check", sql`jsonb_typeof(${table.raw}) = 'object' and octet_length(${table.raw}::text) <= 65536`),
]);

export const transactionSources = pgTable("transaction_sources", {
  transactionId: uuid("transaction_id").notNull().references(() => transactions.id),
  sourceTransactionId: uuid("source_transaction_id").notNull().unique().references(() => sourceTransactions.id),
}, table => [index("transaction_sources_transaction_idx").on(table.transactionId)]);

export const organizationReviews = pgTable("organization_reviews", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id,{onDelete:"cascade"}),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  requestId: uuid("request_id").notNull(),
  selection: jsonb("selection").notNull(), snapshots: jsonb("snapshots").notNull(), patch: jsonb("patch").notNull(),
  merchantName: text("merchant_name"), ruleKey: text("rule_key"), ruleVersion: integer("rule_version").notNull().default(0),
  evidence: jsonb("evidence").notNull(), status: text("status").notNull().default("pending"),
  batchId: uuid("batch_id").references(() => transactionBatches.id),
  savedRuleId: uuid("saved_rule_id").references(() => organizationRules.id),
  savedRuleBefore: jsonb("saved_rule_before"), savedRuleAfter: jsonb("saved_rule_after"),
  createdAt: timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),
}, table => [
  unique("organization_reviews_workspace_id_request_id_key").on(table.workspaceId,table.requestId),
  check("organization_reviews_merchant_name_check",sql`char_length(${table.merchantName}) between 1 and 100`),
  check("organization_reviews_rule_key_check",sql`char_length(${table.ruleKey}) between 3 and 1000`),
  check("organization_reviews_rule_version_check",sql`${table.ruleVersion}>=0`),
  check("organization_reviews_status_check",sql`${table.status} in ('pending','applied','dismissed')`),
  check("organization_reviews_selection_check",sql`jsonb_typeof(${table.selection})='array' and jsonb_array_length(${table.selection}) between 1 and 50`),
  check("organization_reviews_snapshots_check",sql`jsonb_typeof(${table.snapshots})='array' and jsonb_array_length(${table.snapshots})=jsonb_array_length(${table.selection})`),
  check("organization_reviews_patch_check",sql`jsonb_typeof(${table.patch})='object' and ${table.patch}-array['merchant_id','category_id']='{}'::jsonb`),
  check("organization_reviews_evidence_check",sql`jsonb_typeof(${table.evidence})='array' and jsonb_array_length(${table.evidence})<=2000`),
  check("organization_reviews_check",sql`(${table.status}='applied')=(${table.batchId} is not null)`),
]);

export const correctionEvents = pgTable("correction_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  transactionId: uuid("transaction_id").notNull().references(() => transactions.id),
  actorId: uuid("actor_id").notNull(),
  before: jsonb("before").notNull(),
  after: jsonb("after").notNull(),
  undone: boolean("undone").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  origin: text("origin").notNull().default("owner"),
}, (table) => [
  index("correction_events_workspace").on(table.workspaceId),
  check("correction_events_origin_check", sql`${table.origin} in ('owner','ai')`),
]);

export const organizerOps = pgTable("organizer_ops", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
  proposalId: uuid("proposal_id").references(() => agentProposals.id, { onDelete: "set null" }),
  transactionId: uuid("transaction_id").notNull().references(() => transactions.id, { onDelete: "cascade" }),
  identityKey: text("identity_key").notNull(),
  categoryId: uuid("category_id"),
  merchantId: uuid("merchant_id"),
  before: jsonb("before").notNull(),
  after: jsonb("after").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  suppressed: boolean("suppressed").notNull().default(false),
}, table => [
  index("organizer_ops_workspace_created").on(table.workspaceId, table.createdAt.desc()),
  index("organizer_ops_transaction").on(table.transactionId),
  index("organizer_ops_proposal").on(table.proposalId).where(sql`${table.proposalId} is not null`),
  index("organizer_ops_suppressed").on(table.workspaceId, table.identityKey).where(sql`${table.suppressed}`),
  check("organizer_ops_identity_key_check", sql`char_length(${table.identityKey}) <= 1000`),
  check("organizer_ops_check", sql`${table.categoryId} is not null or ${table.merchantId} is not null`),
]);

export const organizeIdentities = pgTable("organize_identities", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  displayName: text("display_name").notNull(),
  merchantId: uuid("merchant_id").references(() => merchants.id, { onDelete: "set null" }),
  personId: uuid("person_id").references(() => expensePeople.id, { onDelete: "set null" }),
  createdBy: text("created_by").notNull().default("system"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("organize_identities_workspace").on(table.workspaceId),
  index("organize_identities_person").on(table.personId).where(sql`${table.personId} is not null`),
  check("organize_identities_kind_check", sql`${table.kind} in ('merchant','person','processor','own_account','internal')`),
  check("organize_identities_display_name_check", sql`char_length(btrim(${table.displayName})) between 1 and 200`),
  check("organize_identities_created_by_check", sql`${table.createdBy} in ('system','ai','owner')`),
]);

export const organizeIdentityAliases = pgTable("organize_identity_aliases", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  identityId: uuid("identity_id").notNull().references(() => organizeIdentities.id, { onDelete: "cascade" }),
  aliasType: text("alias_type").notNull(),
  value: text("value").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique("organize_identity_aliases_workspace_id_alias_type_value_key").on(table.workspaceId, table.aliasType, table.value),
  index("organize_identity_aliases_identity").on(table.identityId),
  check("organize_identity_aliases_alias_type_check", sql`${table.aliasType} in ('creditor_id','iban','card_merchant','counterparty_name','description_key')`),
  check("organize_identity_aliases_value_check", sql`char_length(${table.value}) between 1 and 1000`),
]);

export const organizeQuestions = pgTable("organize_questions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  identityKey: text("identity_key").notNull(),
  identityId: uuid("identity_id").references(() => organizeIdentities.id, { onDelete: "set null" }),
  question: text("question").notNull(),
  transactionIds: uuid("transaction_ids").array().notNull().default(sql`'{}'::uuid[]`),
  status: text("status").notNull().default("open"),
  answer: jsonb("answer"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
}, table => [
  unique("organize_questions_workspace_id_identity_key_key").on(table.workspaceId, table.identityKey),
  index("organize_questions_open").on(table.workspaceId, table.createdAt.desc()).where(sql`${table.status} = 'open'`),
  check("organize_questions_identity_key_check", sql`char_length(${table.identityKey}) between 1 and 1000`),
  check("organize_questions_question_check", sql`char_length(btrim(${table.question})) between 1 and 500`),
  check("organize_questions_transaction_ids_check", sql`cardinality(${table.transactionIds}) <= 500`),
  check("organize_questions_status_check", sql`${table.status} in ('open','answered','dismissed')`),
  check("organize_questions_answer_check", sql`${table.answer} is null or (jsonb_typeof(${table.answer}) = 'object' and octet_length(${table.answer}::text) <= 8192)`),
  check("organize_questions_created_by_check", sql`${table.createdBy} in ('system','ai')`),
]);

export const organizeMemory = pgTable("organize_memory", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  identityId: uuid("identity_id").notNull().references(() => organizeIdentities.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
  merchantId: uuid("merchant_id").references(() => merchants.id, { onDelete: "set null" }),
  purpose: text("purpose"),
  source: text("source").notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  suppressed: jsonb("suppressed").notNull().default(sql`'[]'::jsonb`),
  incoming: text("incoming"),
}, table => [
  unique("organize_memory_workspace_id_identity_id_key").on(table.workspaceId, table.identityId),
  check("organize_memory_incoming_check", sql`${table.incoming} in ('earned','back','neither')`),
  check("organize_memory_purpose_check", sql`char_length(btrim(${table.purpose})) between 1 and 200`),
  check("organize_memory_source_check", sql`${table.source} in ('owner','ai')`),
  check("organize_memory_suppressed_check", sql`jsonb_typeof(${table.suppressed}) = 'array' and jsonb_array_length(${table.suppressed}) <= 200`),
  check("organize_memory_check", sql`${table.source} <> 'owner' or ${table.confirmedAt} is not null`),
]);

export const payeeAnswers = pgTable("payee_answers", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  identityId: uuid("identity_id").notNull().references(() => organizeIdentities.id, { onDelete: "cascade" }),
  incoming: text("incoming").notNull(),
  before: text("before"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
}, table => [
  index("payee_answers_workspace").on(table.workspaceId, table.createdAt.desc()),
  index("payee_answers_identity").on(table.identityId),
  check("payee_answers_incoming_check", sql`${table.incoming} in ('earned','back','neither')`),
  check("payee_answers_before_check", sql`${table.before} in ('earned','back','neither')`),
]);

export const goals = pgTable("goals", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  targetMinor: bigint("target_minor", { mode: "bigint" }).notNull(),
  plannedMonthlyMinor: bigint("planned_monthly_minor", { mode: "bigint" }).notNull().default(0n),
  contributionStartsOn: date("contribution_starts_on"),
  recordedSavedMinor: bigint("recorded_saved_minor", { mode: "bigint" }),
  savedAsOf: date("saved_as_of"),
  currencyCode: text("currency_code").notNull(),
  targetDate: date("target_date"),
  priority: integer("priority").notNull().default(0),
  status: text("status").notNull().default("active"),
  notes: text("notes"),
  version: integer("version").notNull().default(0),
  idempotencyKey: text("idempotency_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("goals_workspace_idempotency_unique").on(table.workspaceId, table.idempotencyKey),
  check("goals_target_minor_check", sql`${table.targetMinor} > 0`),
  check("goals_planned_monthly_minor_check", sql`${table.plannedMonthlyMinor} >= 0`),
  check("goals_recorded_saved_minor_check", sql`${table.recordedSavedMinor} >= 0`),
  check("goals_saved_evidence_check", sql`(${table.recordedSavedMinor} is null) = (${table.savedAsOf} is null)`),
  check("goals_contribution_date_check", sql`${table.plannedMonthlyMinor} = 0 or ${table.contributionStartsOn} is not null`),
]);

export const goalEvents = pgTable("goal_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  goalId: uuid("goal_id").notNull().references(() => goals.id),
  actorId: uuid("actor_id").references(() => authUsers.id),
  before: jsonb("before"), after: jsonb("after").notNull(), requestId: uuid("request_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undone: boolean("undone").notNull().default(false),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [unique("goal_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const wealthItems = pgTable("wealth_items", {
  id: uuid("id").primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  kind: text("kind").notNull(), name: text("name").notNull(), currencyCode: text("currency_code").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(), quantityText: text("quantity_text"), unitPriceText: text("unit_price_text"),
  costBasisMinor: bigint("cost_basis_minor", { mode: "bigint" }), asOf: date("as_of").notNull(),
  linkedAccountId: uuid("linked_account_id").references(() => accounts.id), paymentAccountId: uuid("payment_account_id").references(() => accounts.id),
  annualRateText: text("annual_rate_text"), monthlyPaymentMinor: bigint("monthly_payment_minor", { mode: "bigint" }), nextPaymentOn: date("next_payment_on"),
  paymentAssumptionId: uuid("payment_assumption_id").references((): AnyPgColumn => financialAssumptions.id), paymentTransactionId: uuid("payment_transaction_id").references(() => transactions.id),
  version: integer("version").notNull().default(1), removedAt: timestamp("removed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(), updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  personId: uuid("person_id"),
}, (table) => [
  index("wealth_items_person").on(table.personId).where(sql`${table.personId} is not null`),
  foreignKey({ name: "wealth_items_person_id_fkey", columns: [table.personId, table.workspaceId], foreignColumns: [expensePeople.id, expensePeople.workspaceId] }),
  index("wealth_items_workspace").on(table.workspaceId),
  check("wealth_items_kind_check", sql`${table.kind} in ('holding','asset','debt')`),
  check("wealth_items_name_check", sql`char_length(${table.name}) between 1 and 120`),
  check("wealth_items_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("wealth_items_check", sql`(${table.kind} = 'debt' and ${table.amountMinor} <= 0) or (${table.kind} <> 'debt' and ${table.amountMinor} >= 0)`),
  check("wealth_items_cost_basis_minor_check", sql`${table.costBasisMinor} is null or ${table.costBasisMinor} >= 0`),
  check("wealth_items_monthly_payment_minor_check", sql`${table.monthlyPaymentMinor} is null or ${table.monthlyPaymentMinor} >= 0`),
]);

export const wealthEvents = pgTable("wealth_events", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  itemId: uuid("item_id").notNull().references(() => wealthItems.id), actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  requestId: uuid("request_id").notNull(), before: jsonb("before"), after: jsonb("after").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [unique("wealth_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const forecastPreferences = pgTable("forecast_preferences", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id), currencyCode: text("currency_code").notNull(),
  safetyBufferMinor: bigint("safety_buffer_minor", { mode: "bigint" }).notNull().default(0n), dailySpendingMinor: bigint("daily_spending_minor", { mode: "bigint" }).notNull().default(0n),
  uncertaintyBps: integer("uncertainty_bps").notNull().default(1000), spendingAccountId: uuid("spending_account_id").references(() => accounts.id), spendingStartsOn: date("spending_starts_on"),
  version: integer("version").notNull().default(1), updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("forecast_preferences_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("forecast_preferences_safety_buffer_minor_check", sql`${table.safetyBufferMinor} >= 0`), check("forecast_preferences_daily_spending_minor_check", sql`${table.dailySpendingMinor} >= 0`),
  check("forecast_preferences_uncertainty_bps_check", sql`${table.uncertaintyBps} between 0 and 10000`), check("forecast_preferences_version_check", sql`${table.version} > 0`),
  check("forecast_preferences_check", sql`${table.dailySpendingMinor} = 0 or (${table.spendingAccountId} is not null and ${table.spendingStartsOn} is not null)`),
]);

export const forecastPreferenceEvents = pgTable("forecast_preference_events", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id), actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  before: jsonb("before"), after: jsonb("after").notNull(), requestId: uuid("request_id").notNull(), undoOf: uuid("undo_of").references((): AnyPgColumn => forecastPreferenceEvents.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(), undoneAt: timestamp("undone_at", { withTimezone: true }),
}, (table) => [unique("forecast_preference_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const goalAllocations = pgTable("goal_allocations", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  goalId: uuid("goal_id").notNull().references(() => goals.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  version: integer("version").notNull().default(1),
}, (table) => [
  index("goal_allocations_workspace").on(table.workspaceId),
  unique("goal_allocations_goal_account_unique").on(table.goalId, table.accountId),
  check("goal_allocations_amount_minor_check", sql`${table.amountMinor} >= 0`),
]);

export const goalReservationEvents = pgTable("goal_reservation_events", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  allocationId: uuid("allocation_id").notNull().references(() => goalAllocations.id), actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  before: jsonb("before").notNull(), after: jsonb("after").notNull(), requestId: uuid("request_id").notNull(),
  undoOf: uuid("undo_of").references((): AnyPgColumn => goalReservationEvents.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [unique("goal_reservation_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const financialAssumptions = pgTable("financial_assumptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  accountId: uuid("account_id").references(() => accounts.id),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  cadence: text("cadence").notNull(),
  startsOn: date("starts_on").notNull(),
  scheduleAnchorOn: date("schedule_anchor_on"),
  recurringEvidenceEligible: boolean("recurring_evidence_eligible").notNull().default(false),
  categoryId: uuid("category_id"),
  endsOn: date("ends_on"),
  source: text("source").notNull(),
  confidence: integer("confidence"),
  confirmed: boolean("confirmed").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  version: integer("version").notNull().default(1),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("financial_assumptions_workspace").on(table.workspaceId),
  foreignKey({ name: "financial_assumptions_category_fkey", columns: [table.categoryId, table.workspaceId], foreignColumns: [categories.id, categories.workspaceId] }).onDelete("set null"),
  check("financial_assumptions_cadence_check", sql`${table.cadence} in ('once', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')`),
  check("financial_assumptions_confidence_check", sql`${table.confidence} between 0 and 100`),
  check("financial_assumptions_dates", sql`${table.endsOn} is null or ${table.endsOn} >= ${table.startsOn}`),
]);

export const scenarios = pgTable("scenarios", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  name: text("name").notNull(),
  description: text("description"),
  version: integer("version").notNull().default(1),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("scenarios_workspace").on(table.workspaceId),
]);

export const scenarioOverrides = pgTable("scenario_overrides", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  scenarioId: uuid("scenario_id").notNull().references(() => scenarios.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  assumptionId: uuid("assumption_id").references(() => financialAssumptions.id),
  name: text("name").notNull(),
  amountDeltaMinor: bigint("amount_delta_minor", { mode: "bigint" }).notNull(),
  currencyCode: text("currency_code").notNull(),
  cadence: text("cadence").notNull(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on"),
  version: integer("version").notNull().default(1),
  removedAt: timestamp("removed_at", { withTimezone: true }),
}, (table) => [
  index("scenario_overrides_workspace").on(table.workspaceId),
  check("scenario_overrides_cadence_check", sql`${table.cadence} in ('once', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')`),
  check("scenario_overrides_dates", sql`${table.endsOn} is null or ${table.endsOn} >= ${table.startsOn}`),
]);

export const scenarioEvents = pgTable("scenario_events", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  entityType: text("entity_type").notNull(), entityId: uuid("entity_id").notNull(), actorId: uuid("actor_id").references(() => authUsers.id),
  before: jsonb("before"), after: jsonb("after").notNull(), requestId: uuid("request_id"), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undone: boolean("undone").notNull().default(false), undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
}, table => [unique("scenario_events_workspace_id_request_id_key").on(table.workspaceId,table.requestId),check("scenario_events_entity_type_check",sql`${table.entityType} in ('scenario','override')`)]);

export const forecastRuns = pgTable("forecast_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  scenarioId: uuid("scenario_id").references(() => scenarios.id),
  horizonStart: date("horizon_start").notNull(),
  horizonEnd: date("horizon_end").notNull(),
  inputs: jsonb("inputs").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("forecast_runs_workspace").on(table.workspaceId),
  check("forecast_runs_dates", sql`${table.horizonEnd} >= ${table.horizonStart}`),
]);

export const backgroundJobs = pgTable("background_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  kind: text("kind").notNull(),
  requestId: uuid("request_id"),
  chatRequestId: uuid("chat_request_id").references((): AnyPgColumn => chatRequests.id, { onDelete: "set null" }),
  reviewRequest: jsonb("review_request"),
  reviewProgress: jsonb("review_progress"),
  workflowRunId: text("workflow_run_id"),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  status: text("status").notNull().default("queued"),
  stage: text("stage").notNull().default("queued"),
  error: text("error"),
  attentionDismissedAt: timestamp("attention_dismissed_at", { withTimezone: true }),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("background_jobs_kind_check", sql`${table.kind} = 'financial_review'`),
  check("background_jobs_status_check", sql`${table.status} in ('queued', 'running', 'completed', 'failed', 'canceled')`),
  unique("background_jobs_workspace_request_key").on(table.workspaceId, table.requestId),
  unique("background_jobs_workflow_run_key").on(table.workflowRunId),
  check("background_jobs_review_request_check", sql`${table.reviewRequest} is null or (jsonb_typeof(${table.reviewRequest}) = 'object' and octet_length(${table.reviewRequest}::text) <= 65536)`),
  check("background_jobs_review_progress_check", sql`${table.reviewProgress} is null or (jsonb_typeof(${table.reviewProgress}) = 'object' and octet_length(${table.reviewProgress}::text) <= 262144)`),
]);

export const savedAnalyses = pgTable("saved_analyses", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  jobId: uuid("job_id").notNull().unique().references(() => backgroundJobs.id),
  title: text("title").notNull(),
  body: text("body").notNull(),
  evidence: jsonb("evidence").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("saved_analyses_workspace").on(table.workspaceId),
]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  title: text("title").notNull(),
  titleSettled: boolean("title_settled").default(false).notNull(),
  artifactId: uuid("artifact_id"),
  model: text("model"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  foreignKey({ name: "conversations_artifact_fkey", columns: [table.artifactId, table.workspaceId], foreignColumns: [artifacts.id, artifacts.workspaceId] }).onDelete("cascade"),
  uniqueIndex("conversations_artifact").on(table.artifactId).where(sql`${table.artifactId} is not null`),
  index("conversations_workspace_live").on(table.workspaceId, table.createdAt.desc(), table.id.desc()).where(sql`${table.deletedAt} is null`),
  check("conversations_model_check", sql`${table.model} is null or length(btrim(${table.model})) between 1 and 200`),
  index("conversations_title_unsettled").on(table.createdAt.desc()).where(sql`not ${table.titleSettled} and ${table.deletedAt} is null and ${table.artifactId} is null`),
]);

export const messages = pgTable("messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
  role: text("role").notNull(),
  requestId: uuid("request_id"),
  replyTo: uuid("reply_to"),
  answerOf: uuid("answer_of"),
  chatRequestId: uuid("chat_request_id"),
  content: text("content").notNull(),
  context: jsonb("context"),
  attachments: jsonb("attachments").notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("messages_workspace").on(table.workspaceId),
  uniqueIndex("messages_request_unique").on(table.conversationId, table.requestId).where(sql`${table.requestId} is not null`),
  uniqueIndex("messages_reply_unique").on(table.conversationId, table.replyTo).where(sql`${table.replyTo} is not null`),
  index("messages_conversation_created").on(table.conversationId, table.createdAt),
  index("messages_chat_request").on(table.chatRequestId),
  check("messages_role_check", sql`${table.role} in ('user', 'assistant')`),
  check("messages_attachments_check", sql`jsonb_typeof(${table.attachments}) = 'array' and jsonb_array_length(${table.attachments}) <= 4`),
]);

export const artifacts = pgTable("artifacts", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  firstPrompt: text("first_prompt"),
  firstPromptClaimedAt: timestamp("first_prompt_claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("artifacts_workspace_live").on(table.workspaceId, table.updatedAt.desc()).where(sql`${table.deletedAt} is null`),
  unique("artifacts_id_workspace_key").on(table.id, table.workspaceId),
  check("artifacts_title_check", sql`length(btrim(${table.title})) between 1 and 120`),
  check("artifacts_first_prompt_check", sql`length(${table.firstPrompt}) <= 4000`),
]);

export const artifactVersions = pgTable("artifact_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  artifactId: uuid("artifact_id").notNull().references(() => artifacts.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  prompt: text("prompt").notNull(),
  html: text("html").notNull(),
  queries: jsonb("queries").notNull().default([]),
  model: text("model"),
  requestId: uuid("request_id").references(() => chatRequests.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("artifact_versions_workspace").on(table.workspaceId),
  index("artifact_versions_request").on(table.requestId).where(sql`${table.requestId} is not null`),
  unique("artifact_versions_artifact_id_version_key").on(table.artifactId, table.version),
]);

export const artifactCards = pgTable("artifact_cards", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  artifactId: uuid("artifact_id").notNull(),
  title: text("title").notNull(),
  publishedVersion: integer("published_version"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  unique("artifact_cards_id_workspace_id_key").on(table.id, table.workspaceId),
  foreignKey({ name: "artifact_cards_artifact_id_workspace_id_fkey", columns: [table.artifactId, table.workspaceId], foreignColumns: [artifacts.id, artifacts.workspaceId] }).onDelete("cascade"),
  index("artifact_cards_artifact").on(table.artifactId, table.createdAt).where(sql`${table.deletedAt} is null`),
  check("artifact_cards_title_check", sql`length(btrim(${table.title})) between 1 and 80`),
  check("artifact_cards_published_version_check", sql`${table.publishedVersion} >= 1`),
]);

export const artifactCardVersions = pgTable("artifact_card_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  preset: text("preset"),
  source: text("source").notNull(),
  compiled: text("compiled").notNull(),
  queries: jsonb("queries").notNull().default([]),
  params: jsonb("params").notNull().default([]),
  prompt: text("prompt").notNull(),
  model: text("model"),
  requestId: uuid("request_id").references(() => chatRequests.id, { onDelete: "set null" }),
  suggestedW: smallint("suggested_w"),
  suggestedH: smallint("suggested_h"),
  legacySize: text("legacy_size"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("artifact_card_versions_request").on(table.requestId).where(sql`${table.requestId} is not null`),
  unique("artifact_card_versions_card_id_version_key").on(table.cardId, table.version),
  foreignKey({ name: "artifact_card_versions_card_id_workspace_id_fkey", columns: [table.cardId, table.workspaceId], foreignColumns: [artifactCards.id, artifactCards.workspaceId] }).onDelete("cascade"),
  check("artifact_card_versions_version_check", sql`${table.version} >= 1`),
  check("artifact_card_versions_title_check", sql`length(btrim(${table.title})) between 1 and 80`),
  check("artifact_card_versions_kind_check", sql`${table.kind} in ('preset','code')`),
  check("artifact_card_versions_suggested_w_check", sql`${table.suggestedW} between 1 and 12`),
  check("artifact_card_versions_suggested_h_check", sql`${table.suggestedH} between 1 and 12`),
  check("artifact_card_versions_suggested_check", sql`(${table.suggestedW} is null) = (${table.suggestedH} is null)`),
  check("artifact_card_versions_legacy_size_check", sql`${table.legacySize} in ('S','M','L','XL')`),
]);

export const recurringSeries = pgTable("recurring_series", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  label: text("label").notNull(),
  normalizedLabel: text("normalized_label").notNull(),
  runAnchorId: uuid("run_anchor_id"),
  merchantIdentity: text("merchant_identity"),
  cadence: text("cadence").notNull(),
  currencyCode: text("currency_code").notNull(),
  amountMinMinor: bigint("amount_min_minor", { mode: "bigint" }).notNull(),
  amountMaxMinor: bigint("amount_max_minor", { mode: "bigint" }).notNull(),
  occurrences: integer("occurrences").notNull(),
  confidence: integer("confidence"),
  status: text("status").notNull().default("pending"),
  assumptionId: uuid("assumption_id").references(() => financialAssumptions.id, { onDelete: "set null" }),
  evidenceInvalidated: boolean("evidence_invalidated").notNull().default(false),
  evidenceBaseline: jsonb("evidence_baseline"), assumptionRestore: jsonb("assumption_restore"), invalidatedAssumptionVersion: integer("invalidated_assumption_version"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("recurring_series_workspace_unique").on(table.workspaceId, table.accountId, table.normalizedLabel, table.cadence, table.currencyCode),
  index("recurring_series_workspace_status").on(table.workspaceId, table.status),
  check("recurring_series_cadence_check", sql`${table.cadence} in ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')`),
  check("recurring_series_occurrences_check", sql`${table.occurrences} >= 3`),
  check("recurring_series_confidence_check", sql`${table.confidence} between 0 and 100`),
  check("recurring_series_status_check", sql`${table.status} in ('pending', 'confirmed', 'dismissed')`),
  check("recurring_series_amounts", sql`${table.amountMinMinor} <= ${table.amountMaxMinor}`),
]);

export const recurringSeriesTransactions = pgTable("recurring_series_transactions", {
  seriesId: uuid("series_id").notNull().references(() => recurringSeries.id, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id").notNull().references(() => transactions.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
}, (table) => [
  index("recurring_series_transactions_workspace").on(table.workspaceId),
  primaryKey({ columns: [table.seriesId, table.transactionId] }),
  index("recurring_series_transactions_transaction").on(table.transactionId),
]);

export const recurringOccurrenceSettlements = pgTable("recurring_occurrence_settlements", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  assumptionId: uuid("assumption_id").notNull(),
  scheduledOn: date("scheduled_on").notNull(),
  transactionId: uuid("transaction_id").notNull(),
  completesOccurrence: boolean("completes_occurrence").notNull(),
  receipt: jsonb("receipt").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("recurring_occurrence_active_transaction").on(table.transactionId).where(sql`${table.undoneAt} is null`),
  index("recurring_occurrence_workspace").on(table.workspaceId, table.assumptionId, table.scheduledOn),
  check("recurring_occurrence_settlements_receipt_check", sql`jsonb_typeof(${table.receipt}) = 'object'`),
]);

export const fxRates = pgTable("fx_rates", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  fromCurrency: text("from_currency").notNull(),
  toCurrency: text("to_currency").notNull(),
  rateText: text("rate_text").notNull(),
  rateDate: date("rate_date").notNull(),
  source: text("source").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("fx_rates_workspace_pair_date_unique").on(table.workspaceId, table.fromCurrency, table.toCurrency, table.rateDate),
  check("fx_rates_from_currency_check", sql`${table.fromCurrency} ~ '^[A-Z]{3}$'`),
  check("fx_rates_to_currency_check", sql`${table.toCurrency} ~ '^[A-Z]{3}$'`),
  check("fx_rates_rate_text_check", sql`char_length(${table.rateText}) <= 40 and ${table.rateText} ~ '^[0-9]+(\\.[0-9]+)?$'`),
  check("fx_rates_source_check", sql`char_length(${table.source}) between 1 and 120`),
  check("fx_rates_different_currencies", sql`${table.fromCurrency} <> ${table.toCurrency}`),
  check("fx_rates_positive_rate", sql`${table.rateText}::numeric > 0`),
]);

export const spendingPlans = pgTable("spending_plans", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
  currencyCode: text("currency_code").notNull(),
  limitMinor: bigint("limit_minor", { mode: "bigint" }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  rollover: boolean("rollover").notNull().default(false),
  rolloverFrom: date("rollover_from").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("spending_plans_workspace_category_currency_unique").on(table.workspaceId, table.categoryId, table.currencyCode),
  index("spending_plans_workspace_idx").on(table.workspaceId),
  check("spending_plans_currency_code", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("spending_plans_limit_positive", sql`${table.limitMinor} > 0`),
  check("spending_plans_rollover_from_check", sql`extract(day from ${table.rolloverFrom})=1`),
]);

export const spendingPlanLimits = pgTable("spending_plan_limits", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id), planId: uuid("plan_id").notNull(),
  limitMinor: bigint("limit_minor", { mode: "bigint" }).notNull(), enabled: boolean("enabled").notNull(), version: integer("version").notNull(),
  effectiveMonth: date("effective_month").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [unique("spending_plan_limits_workspace_id_plan_id_version_key").on(table.workspaceId,table.planId,table.version),
  check("spending_plan_limits_limit_minor_check",sql`${table.limitMinor}>0`), check("spending_plan_limits_version_check",sql`${table.version}>0`),
  check("spending_plan_limits_effective_month_check",sql`extract(day from ${table.effectiveMonth})=1`)]);

export const insightPreferences = pgTable("insight_preferences", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }), importantOnly: boolean("important_only").notNull().default(true),
  minimumChangeMinor: bigint("minimum_change_minor", { mode: "bigint" }).notNull().default(2000n), currencyCode: text("currency_code").notNull().default("EUR"),
  upcomingDays: integer("upcoming_days").notNull().default(7), maxItems: integer("max_items").notNull().default(8), updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [check("insight_preferences_minimum_change_minor_check",sql`${table.minimumChangeMinor}>=0`),check("insight_preferences_currency_code_check",sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
  check("insight_preferences_upcoming_days_check",sql`${table.upcomingDays} between 1 and 30`),check("insight_preferences_max_items_check",sql`${table.maxItems} between 1 and 20`)]);

export const insightDismissals = pgTable("insight_dismissals", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }), evidenceKey: text("evidence_key").notNull(), insightType: text("insight_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [primaryKey({ columns: [table.workspaceId,table.evidenceKey] }),check("insight_dismissals_evidence_key_check",sql`${table.evidenceKey} ~ '^[0-9a-f]{64}$'`),
  check("insight_dismissals_insight_type_check",sql`${table.insightType} in ('spending_changes','budget_pressure','unusual_activity','recurring_changes','upcoming_obligations','cash_shortfall','goal_progress','asset_debt','data_quality')`)]);

export const transactionLinks = pgTable("transaction_links", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  primaryTransactionId: uuid("primary_transaction_id").notNull().references(() => transactions.id), counterpartTransactionId: uuid("counterpart_transaction_id").notNull().references(() => transactions.id),
  operation: text("operation").notNull(), requestId: uuid("request_id").notNull(), input: jsonb("input").notNull(),
  beforeRows: jsonb("before_rows").notNull(), afterRows: jsonb("after_rows").notNull(), fxEvidence: jsonb("fx_evidence"), originalEquivalentMinor: bigint("original_equivalent_minor", { mode: "bigint" }),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
  automatic: boolean("automatic").notNull().default(false),
}, table => [unique("transaction_links_workspace_id_request_id_key").on(table.workspaceId,table.requestId),
  uniqueIndex("transaction_links_active_primary").on(table.primaryTransactionId).where(sql`${table.undoneAt} is null`),check("transaction_links_operation_check",sql`${table.operation} in ('transfer','refund')`)]);

export const transactionLinkFees = pgTable("transaction_link_fees", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id), linkId: uuid("link_id").notNull().references(() => transactionLinks.id),
  transactionId: uuid("transaction_id").notNull().references(() => transactions.id), feeMinor: bigint("fee_minor", { mode: "bigint" }).notNull(), treatment: text("treatment").notNull(),
  categoryId: uuid("category_id").references(() => categories.id), note: text("note").notNull(),
}, table => [unique("transaction_link_fees_link_id_transaction_id_key").on(table.linkId,table.transactionId), check("transaction_link_fees_fee_minor_check",sql`${table.feeMinor}>0`),
  index("transaction_link_fees_workspace").on(table.workspaceId),
  check("transaction_link_fees_treatment_check",sql`${table.treatment} in ('included','additional')`),check("transaction_link_fees_note_check",sql`length(btrim(${table.note})) between 1 and 500`)]);

export const transactionViews = pgTable("transaction_views", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  filters: jsonb("filters").notNull().default({}),
  version: integer("version").notNull().default(1),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("transaction_views_workspace_idx").on(table.workspaceId, table.createdAt.desc()),
  check("transaction_views_name_length", sql`char_length(${table.name}) between 1 and 80`),
  check("transaction_views_filters_object", sql`jsonb_typeof(${table.filters}) = 'object'`),
]);

export const moneyMetadataEvents = pgTable("money_metadata_events", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  entityType: text("entity_type").notNull(), entityId: uuid("entity_id").notNull(), actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  before: jsonb("before").notNull(), after: jsonb("after").notNull(), input: jsonb("input").notNull(), requestId: uuid("request_id").notNull(),
  undoOf: uuid("undo_of").references((): AnyPgColumn => moneyMetadataEvents.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
}, table => [unique("money_metadata_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  check("money_metadata_events_entity_type_check", sql`${table.entityType} in ('account','transaction_view')`)]);

export const planningEvents = pgTable("planning_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  actorId: uuid("actor_id").references(() => authUsers.id),
  before: jsonb("before"),
  after: jsonb("after"),
  requestId: uuid("request_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undone: boolean("undone").notNull().default(false),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [
  unique("planning_events_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  index("planning_events_entity_idx").on(table.workspaceId, table.entityType, table.entityId, table.createdAt),
  check("planning_events_entity_type_check", sql`${table.entityType} in ('assumption', 'spending_plan')`),
]);

export const aiUsage = pgTable("ai_usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  task: text("task").notNull(),
  modelId: text("model_id").notNull(),
  source: text("source").notNull(),
  inputTokens: bigint("input_tokens", { mode: "number" }),
  outputTokens: bigint("output_tokens", { mode: "number" }),
  reasoningTokens: bigint("reasoning_tokens", { mode: "number" }),
  cachedInputTokens: bigint("cached_input_tokens", { mode: "number" }),
  audioSeconds: numeric("audio_seconds", { precision: 12, scale: 3 }),
  durationMs: integer("duration_ms"),
  status: text("status").notNull(),
  errorKind: text("error_kind"),
  conversationId: uuid("conversation_id"),
  jobId: uuid("job_id"),
  agentRunId: uuid("agent_run_id"),
}, (table) => [
  index("ai_usage_workspace_created").on(table.workspaceId, table.createdAt.desc()),
  check("ai_usage_task_check", sql`${table.task} ~ '^[a-z_]{1,40}$'`),
  check("ai_usage_model_id_check", sql`char_length(${table.modelId}) between 1 and 200`),
  check("ai_usage_source_check", sql`${table.source} in ('chatgpt','claude','openai','openrouter','local','unknown')`),
  check("ai_usage_input_tokens_check", sql`${table.inputTokens} >= 0`),
  check("ai_usage_output_tokens_check", sql`${table.outputTokens} >= 0`),
  check("ai_usage_reasoning_tokens_check", sql`${table.reasoningTokens} >= 0`),
  check("ai_usage_cached_input_tokens_check", sql`${table.cachedInputTokens} >= 0`),
  check("ai_usage_audio_seconds_check", sql`${table.audioSeconds} >= 0`),
  check("ai_usage_duration_ms_check", sql`${table.durationMs} >= 0`),
  check("ai_usage_status_check", sql`${table.status} in ('succeeded','failed','canceled')`),
  check("ai_usage_error_kind_check", sql`char_length(${table.errorKind}) between 1 and 100`),
]);

export const appLogs = pgTable("app_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  level: text("level").notNull(),
  area: text("area").notNull(),
  event: text("event").notNull(),
  message: text("message").notNull(),
  details: jsonb("details"),
  conversationId: uuid("conversation_id"),
  usageId: uuid("usage_id"),
  agentRunId: uuid("agent_run_id"),
  jobId: uuid("job_id"),
  audioPath: text("audio_path"),
}, (table) => [
  index("app_logs_workspace_created").on(table.workspaceId, table.createdAt.desc()),
  check("app_logs_level_check", sql`${table.level} in ('error','warn','info')`),
  check("app_logs_area_check", sql`${table.area} in ('ai','voice','sync','import','jobs','server','browser')`),
  check("app_logs_event_check", sql`${table.event} ~ '^[a-z0-9_.:-]{1,80}$'`),
  check("app_logs_message_check", sql`char_length(${table.message}) between 1 and 2000`),
  check("app_logs_audio_path_check", sql`char_length(${table.audioPath}) between 1 and 300`),
]);

export const chatRequests = pgTable("chat_requests", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  message: text("message").notNull(),
  context: jsonb("context").notNull().default({}),
  regenerates: uuid("regenerates").references((): AnyPgColumn => chatRequests.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id").references((): AnyPgColumn => chatRequests.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("running"),
  allowedTransactionId: uuid("allowed_transaction_id"),
  allowedCategory: text("allowed_category"),
  actionResult: jsonb("action_result"),
  usage: jsonb("usage"),
  toolCalls: jsonb("tool_calls"),
  answer: text("answer"),
  error: text("error"),
  attentionDismissedAt: timestamp("attention_dismissed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("chat_requests_workspace_created").on(table.workspaceId, table.createdAt),
  index("chat_requests_parent").on(table.parentId),
  index("chat_requests_conversation_created").on(table.conversationId, table.createdAt),
  check("chat_requests_status_check", sql`${table.status} in ('running','completed','failed','canceled')`),
]);

export const chatSteers = pgTable("chat_steers", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  chatRequestId: uuid("chat_request_id").notNull().references(() => chatRequests.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
}, (table) => [
  index("chat_steers_workspace").on(table.workspaceId),
  index("chat_steers_pending").on(table.chatRequestId, table.createdAt).where(sql`${table.consumedAt} is null and ${table.closedAt} is null`),
  check("chat_steers_content_check", sql`length(btrim(${table.content})) between 1 and 4000`),
]);

export const manualTransactionEntries = pgTable("manual_transaction_entries", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  requestId: uuid("request_id").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  originalRecord: jsonb("original_record").notNull(),
  version: integer("version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => authUsers.id),
}, (table) => [unique("manual_transaction_entries_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const transactionBatches = pgTable("transaction_batches", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id),
  selection: jsonb("selection").notNull(),
  patch: jsonb("patch").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  undone: boolean("undone").notNull().default(false),
}, (table) => [unique("transaction_batches_workspace_id_request_id_key").on(table.workspaceId, table.requestId)]);

export const workspaceSettings = pgTable("workspace_settings", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull(),
  locale: text("locale").notNull().default("en-GB"),
  theme: text("theme").notNull().default("system"),
  voice: text("voice").notNull().default("marin"),
  aiModels: jsonb("ai_models").notNull().default(sql`'{}'::jsonb`),
  aiDataScopes: text("ai_data_scopes").array().notNull().default(sql`array['accounts','transactions','planning','imports']::text[]`),
  mutedInsightTypes: text("muted_insight_types").array().notNull().default(sql`'{}'::text[]`),
  summaryCadence: text("summary_cadence").notNull().default("none"),
  summaryTime: text("summary_time").notNull().default("09:00"),
  artifactScalableData: text("artifact_scalable_data").notNull().default("snapshot"),
  logRetention: text("log_retention").notNull().default("14"),
  exchangeRates: text("exchange_rates").notNull().default("daily"),
  payeeName: text("payee_name"),
  payeeIban: text("payee_iban"),
  uncategorizedSkippedAt: timestamp("uncategorized_skipped_at", { withTimezone: true }),
  aiSetupSkippedAt: timestamp("ai_setup_skipped_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("workspace_settings_timezone_check", sql`length(${table.timezone}) between 1 and 100`),
  check("workspace_settings_locale_check", sql`length(${table.locale}) between 1 and 50`),
  check("workspace_settings_theme_check", sql`${table.theme} in ('system','light','dark')`),
  check("workspace_settings_voice_check", sql`${table.voice} in ('marin','cedar','alloy','ash','ballad','coral','echo','sage','shimmer','verse')`),
  check("workspace_settings_ai_models_check", sql`jsonb_typeof(${table.aiModels}) = 'object'`),
  check("workspace_settings_ai_data_scopes_check", sql`${table.aiDataScopes} <@ array['accounts','transactions','planning','imports']::text[]`),
  check("workspace_settings_muted_insight_types_check", sql`${table.mutedInsightTypes} <@ array['spending_changes','budget_pressure','unusual_activity','recurring_changes','upcoming_obligations','cash_shortfall','goal_progress','asset_debt','data_quality']::text[]`),
  check("workspace_settings_summary_cadence_check", sql`${table.summaryCadence} in ('none','weekly','monthly')`),
  check("workspace_settings_summary_time_check", sql`${table.summaryTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  check("workspace_settings_artifact_scalable_data_check", sql`${table.artifactScalableData} in ('snapshot','live')`),
  check("workspace_settings_log_retention_check", sql`${table.logRetention} in ('7','14','30','90','forever')`),
  check("workspace_settings_exchange_rates_check", sql`${table.exchangeRates} in ('daily','manual')`),
  check("workspace_settings_payee_name_check", sql`char_length(${table.payeeName}) between 1 and 70`),
  check("workspace_settings_payee_iban_check", sql`${table.payeeIban} ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$'`),
]);

export const voiceCalls = pgTable("voice_calls", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  durationSeconds: integer("duration_seconds").notNull(),
  transcript: jsonb("transcript").notNull(),
  tasks: jsonb("tasks").notNull(),
  requestIds: uuid("request_ids").array().notNull().default(sql`'{}'::uuid[]`),
  summary: text("summary"),
  summaryStatus: text("summary_status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("voice_calls_conversation_created").on(table.conversationId, table.createdAt),
  index("voice_calls_request_ids").using("gin", table.requestIds),
  check("voice_calls_request_ids_check", sql`cardinality(${table.requestIds}) <= 30`),
  check("voice_calls_duration_check", sql`${table.durationSeconds} between 0 and 86400`),
  check("voice_calls_transcript_check", sql`jsonb_typeof(${table.transcript}) = 'array' and octet_length(${table.transcript}::text) <= 60000`),
  check("voice_calls_tasks_check", sql`jsonb_typeof(${table.tasks}) = 'array' and octet_length(${table.tasks}::text) <= 60000`),
  check("voice_calls_summary_check", sql`length(${table.summary}) <= 2000`),
  check("voice_calls_summary_status_check", sql`${table.summaryStatus} in ('pending','done','failed')`),
]);

export const pendingHoldResolutions = pgTable("pending_hold_resolutions", {
  id: uuid("id").defaultRandom().primaryKey(), workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  pendingTransactionId: uuid("pending_transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  postedTransactionId: uuid("posted_transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  operation: text("operation").notNull(), releasedMinor: bigint("released_minor", { mode: "bigint" }).notNull(),
  requestId: uuid("request_id").notNull(), input: jsonb("input").notNull(), receipt: jsonb("receipt").notNull(), note: text("note").notNull(),
  actorId: uuid("actor_id").notNull().references(() => authUsers.id), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  undoneAt: timestamp("undone_at", { withTimezone: true }), undoneBy: uuid("undone_by").references(() => authUsers.id),
}, table => [unique("pending_hold_resolutions_workspace_id_request_id_key").on(table.workspaceId, table.requestId),
  index("pending_hold_resolutions_active_pending").on(table.pendingTransactionId).where(sql`${table.undoneAt} is null`),
  uniqueIndex("pending_hold_resolutions_active_posted").on(table.postedTransactionId).where(sql`${table.undoneAt} is null and ${table.postedTransactionId} is not null`),
  check("pending_hold_resolutions_operation_check", sql`${table.operation} in ('settle','cancel')`),
  check("pending_hold_resolutions_released_minor_check", sql`${table.releasedMinor}>0`),
  check("pending_hold_resolutions_note_check", sql`length(btrim(${table.note})) between 1 and 500`)]);

export const financialEvidenceReceipts = pgTable("financial_evidence_receipts", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  scopes: text("scopes").array().notNull(),
  receipt: jsonb("receipt").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("financial_evidence_receipts_workspace_created").on(table.workspaceId, table.createdAt),
  check("financial_evidence_receipts_scopes_check", sql`cardinality(${table.scopes}) between 0 and 4 and ${table.scopes} <@ array['accounts','transactions','planning','imports']::text[]`),
  check("financial_evidence_receipts_payload_check", sql`(jsonb_typeof(${table.receipt}) = 'object' and octet_length(${table.receipt}::text) <= 16777216
    and ${table.receipt}->>'id' = ${table.id}::text and ${table.receipt}->>'workspaceId' = ${table.workspaceId}::text
    and jsonb_typeof(${table.receipt}->'query') = 'object' and jsonb_typeof(${table.receipt}->'metrics') = 'array'
    and jsonb_typeof(${table.receipt}->'sources') = 'array' and ${table.receipt}->'scopes' = to_jsonb(${table.scopes})) is true`),
]);

export const agentRuns = pgTable("agent_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  trigger: text("trigger").notNull().default("manual"),
  status: text("status").notNull().default("queued"),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  workflowRunId: text("workflow_run_id"),
  plan: jsonb("plan").notNull().default(sql`'[]'::jsonb`),
  briefing: text("briefing"),
  modelCalls: integer("model_calls").notNull().default(0),
  modelBudget: integer("model_budget").notNull().default(6),
  modelStatus: text("model_status").notNull().default("unknown"),
  error: text("error"),
  rerunTrigger: text("rerun_trigger"),
  dataFingerprint: text("data_fingerprint"),
  organizeAfter: timestamp("organize_after", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, table => [
  uniqueIndex("agent_runs_import_unique").on(table.importId).where(sql`${table.importId} is not null`),
  uniqueIndex("agent_runs_one_active").on(table.workspaceId).where(sql`${table.status} in ('queued','running')`),
  index("agent_runs_workspace_created").on(table.workspaceId, table.createdAt),
  check("agent_runs_trigger_check", sql`${table.trigger} in ('import','manual','sync','backlog')`),
  check("agent_runs_status_check", sql`${table.status} in ('queued','running','completed','failed','canceled')`),
  check("agent_runs_model_status_check", sql`${table.modelStatus} in ('unknown','available','unavailable','budget_exhausted','disabled')`),
  check("agent_runs_budget_check", sql`${table.modelBudget} between 0 and 200 and ${table.modelCalls} between 0 and ${table.modelBudget}`),
  check("agent_runs_plan_check", sql`jsonb_typeof(${table.plan})='array'`),
  check("agent_runs_rerun_trigger_check", sql`${table.rerunTrigger} in ('import','sync')`),
  check("agent_runs_data_fingerprint_check", sql`char_length(${table.dataFingerprint}) <= 200`),
]);

export const agentTasks = pgTable("agent_tasks", {
  id: uuid("id").defaultRandom().primaryKey(),
  runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  agent: text("agent").notNull(),
  position: integer("position").notNull().default(0),
  status: text("status").notNull().default("pending"),
  step: text("step"),
  events: jsonb("events").notNull().default(sql`'[]'::jsonb`),
  summary: text("summary"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, table => [
  index("agent_tasks_workspace").on(table.workspaceId),
  unique("agent_tasks_run_agent_key").on(table.runId, table.agent),
  check("agent_tasks_agent_check", sql`${table.agent} in ('lead','categorizer','recurring','anomaly','forecaster','budget','writer')`),
  check("agent_tasks_status_check", sql`${table.status} in ('pending','running','done','failed','skipped','canceled')`),
  check("agent_tasks_events_check", sql`jsonb_typeof(${table.events})='array' and jsonb_array_length(${table.events})<=60`),
]);

export const agentProposals = pgTable("agent_proposals", {
  id: uuid("id").defaultRandom().primaryKey(),
  runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  agent: text("agent").notNull(),
  kind: text("kind").notNull(),
  conflictKey: text("conflict_key").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  evidence: jsonb("evidence").notNull().default(sql`'{}'::jsonb`),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  confidence: integer("confidence").notNull().default(50),
  notes: text("notes").array().notNull().default(sql`'{}'::text[]`),
  status: text("status").notNull().default("proposed"),
  result: jsonb("result"),
  chatRequestId: uuid("chat_request_id").references(() => chatRequests.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique("agent_proposals_run_conflict_key").on(table.runId, table.conflictKey),
  index("agent_proposals_workspace_status").on(table.workspaceId, table.status),
  index("agent_proposals_chat_request").on(table.chatRequestId).where(sql`${table.chatRequestId} is not null`),
  uniqueIndex("agent_proposals_standalone_conflict_key").on(table.workspaceId, table.conflictKey).where(sql`${table.runId} is null`),
  check("agent_proposals_kind_check", sql`${table.kind} in ('categorize','recurring','budget','finding','iou_create','iou_settle','transaction_create','balance_set','recurring_edit','scalable_order','scalable_cancel','own_transfer','cash_withdrawal','organize_answer','shared_split','mcp_action')`),
  check("agent_proposals_status_check", sql`${table.status} in ('proposed','applying','accepted','rejected','failed')`),
  check("agent_proposals_confidence_check", sql`${table.confidence} between 0 and 100`),
  check("agent_proposals_title_check", sql`char_length(${table.title}) between 1 and 200`),
]);

export const customizations = pgTable("customizations", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaceSettings.workspaceId, { onDelete: "cascade" }),
  document: jsonb("document").notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  check("customizations_document_check", sql`jsonb_typeof(${table.document}) = 'object' and octet_length(${table.document}::text) <= 100000`),
  check("customizations_version_check", sql`${table.version} > 0`),
]);

export const customizationVersions = pgTable("customization_versions", {
  workspaceId: uuid("workspace_id").notNull().references(() => customizations.workspaceId, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  document: jsonb("document").notNull(),
  summary: text("summary").notNull(),
  source: text("source").notNull(),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ columns: [table.workspaceId, table.version] }),
  check("customization_versions_document_check", sql`jsonb_typeof(${table.document}) = 'object' and octet_length(${table.document}::text) <= 100000`),
  check("customization_versions_version_check", sql`${table.version} > 0`),
  check("customization_versions_summary_check", sql`char_length(${table.summary}) between 1 and 300`),
  check("customization_versions_source_check", sql`${table.source} in ('owner', 'ai')`),
  check("customization_versions_name_check", sql`char_length(${table.name}) between 1 and 60`),
]);

export const mcpClients = pgTable("mcp_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: text("redirect_uris").array().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const mcpConnections = pgTable("mcp_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  access: text("access").notNull(),
  clientId: text("client_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, table => [
  unique("mcp_connections_id_workspace_id_key").on(table.id, table.workspaceId),
  index("mcp_connections_workspace").on(table.workspaceId, table.createdAt.desc()),
  check("mcp_connections_kind_check", sql`${table.kind} in ('token','oauth')`),
  check("mcp_connections_access_check", sql`${table.access} in ('read','suggest','write')`),
]);

export const mcpTokens = pgTable("mcp_tokens", {
  hash: text("hash").primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => mcpConnections.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  resource: text("resource"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("mcp_tokens_connection").on(table.connectionId),
  check("mcp_tokens_hash_check", sql`${table.hash} ~ '^[0-9a-f]{64}$'`),
  check("mcp_tokens_kind_check", sql`${table.kind} in ('personal','access','refresh')`),
]);

export const mcpCodes = pgTable("mcp_codes", {
  hash: text("hash").primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => mcpConnections.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  resource: text("resource").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
}, table => [
  index("mcp_codes_connection").on(table.connectionId),
  check("mcp_codes_hash_check", sql`${table.hash} ~ '^[0-9a-f]{64}$'`),
]);

export const mcpActivity = pgTable("mcp_activity", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  connectionId: uuid("connection_id").notNull(),
  requestKey: text("request_key").notNull(),
  inputHash: text("input_hash").notNull(),
  tool: text("tool").notNull(),
  status: text("status").notNull(),
  summary: text("summary").notNull(),
  href: text("href"),
  outcome: jsonb("outcome"),
  undo: jsonb("undo"),
  proposalId: uuid("proposal_id").references(() => agentProposals.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  foreignKey({ name: "mcp_activity_connection_id_workspace_id_fkey", columns: [table.connectionId, table.workspaceId], foreignColumns: [mcpConnections.id, mcpConnections.workspaceId] }).onDelete("cascade"),
  unique("mcp_activity_connection_id_request_key_key").on(table.connectionId, table.requestKey),
  index("mcp_activity_workspace").on(table.workspaceId, table.createdAt.desc()),
  index("mcp_activity_proposal").on(table.proposalId).where(sql`${table.proposalId} is not null`),
  check("mcp_activity_status_check", sql`${table.status} in ('running','done','failed','suggested','undone')`),
]);
