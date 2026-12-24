alter table public.workspace_settings add column payee_name text, add column payee_iban text,
  add constraint workspace_settings_payee_name_check check (char_length(payee_name) between 1 and 70),
  add constraint workspace_settings_payee_iban_check check (payee_iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$');
