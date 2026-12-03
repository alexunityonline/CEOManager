-- The server-side key (service_role) needs explicit table privileges.
-- This project does not grant them by default, so without this the app
-- gets "permission denied" even though service_role bypasses RLS.
-- anon and authenticated still get nothing.

grant select, insert, update, delete on all tables in schema public to service_role;

-- Future tables created by migrations get the same, and only this.
alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to service_role;
