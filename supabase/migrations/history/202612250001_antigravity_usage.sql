alter table public.ai_usage drop constraint ai_usage_source_check;
alter table public.ai_usage add constraint ai_usage_source_check check (source in ('chatgpt','claude','antigravity','openai','openrouter','local','unknown'));
