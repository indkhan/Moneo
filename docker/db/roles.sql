-- Runs once when the database volume is first created: Moneo logs in with the generated POSTGRES_PASSWORD.
\set pgpass `echo "$POSTGRES_PASSWORD"`
ALTER USER postgres WITH PASSWORD :'pgpass';
