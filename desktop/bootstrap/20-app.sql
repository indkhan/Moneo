-- Moneo Desktop bootstrap, part 3 (scripts/setup.mjs runs it too): what Moneo's migrations expect next to
-- Postgres itself. lib/db/engine.ts says who is asking in request.jwt.claims; auth.jwt() and auth.uid()
-- read it for the row-level security rules, the same way as in databases Supabase's servers set up. Files live in a folder next to the database (lib/db/files.ts);
-- the two storage tables are only here because older migrations name them.
-- Databases made while Moneo still ran Supabase's servers already have all of this and are left alone.
DO $bootstrap$ BEGIN
  IF to_regprocedure('auth.jwt()') IS NULL THEN
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
      AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
      AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') $$;
    ALTER FUNCTION auth.jwt() OWNER TO supabase_auth_admin;
  END IF;

  IF to_regclass('storage.objects') IS NULL THEN
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL UNIQUE, public boolean DEFAULT false);
    CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets (id), name text);
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE
      AS $$ SELECT trim_array(string_to_array(name, '/'), 1) $$;
    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.buckets OWNER TO supabase_storage_admin;
    ALTER TABLE storage.objects OWNER TO supabase_storage_admin;
    ALTER FUNCTION storage.foldername(text) OWNER TO supabase_storage_admin;
    GRANT ALL ON storage.buckets, storage.objects TO postgres;
  END IF;
END $bootstrap$;
