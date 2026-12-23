-- Roles and grants that a hosted Supabase project already has.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login password 'postgres' noinherit;
grant anon, authenticated, service_role to authenticator;
create role supabase_auth_admin login password 'postgres' createrole noinherit;
create schema auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path = auth;
grant create on database postgres to supabase_auth_admin;
grant usage on schema auth, public to anon, authenticated, service_role;

-- On a hosted project, migrations run as a role that is not a superuser. Same here,
-- so a migration that needs too much fails locally first.
create role hosted_owner login password 'postgres' nosuperuser createrole bypassrls;
grant create on database postgres to hosted_owner;
grant all on schema public to hosted_owner with grant option;
grant usage on schema auth to hosted_owner;
alter default privileges for role supabase_auth_admin in schema auth grant all on tables to hosted_owner;
alter default privileges for role supabase_auth_admin in schema auth grant execute on functions to hosted_owner;
-- Hosted projects grant new public objects to the API roles by default. Copy that,
-- so tests prove that the migrations lock things down by themselves.
alter default privileges for role hosted_owner in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role hosted_owner in schema public grant all on functions to anon, authenticated, service_role;
