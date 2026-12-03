// Checks the live database against the security rules in CLAUDE.md:
// RLS on every table, no policies, and no grants to the API roles.
import { Client } from "pg";
import { requireEnv } from "./env";

async function main() {
  const client = new Client({
    connectionString: requireEnv("SUPABASE_DB_URL"),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const tables = await client.query<{ tablename: string; rowsecurity: boolean }>(
    `select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename`,
  );
  const policies = await client.query<{ tablename: string; policyname: string }>(
    `select tablename, policyname from pg_policies where schemaname = 'public'`,
  );
  const grants = await client.query<{ table_name: string; grantee: string; privilege_type: string }>(
    `select table_name, grantee, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated')`,
  );
  const vector = await client.query(`select 1 from pg_extension where extname = 'vector'`);
  // The server key must be able to read and write every table.
  const serverAccess = await client.query<{ tablename: string }>(
    `select tablename from pg_tables
      where schemaname = 'public'
        and not (has_table_privilege('service_role', format('public.%I', tablename), 'select')
             and has_table_privilege('service_role', format('public.%I', tablename), 'insert')
             and has_table_privilege('service_role', format('public.%I', tablename), 'update')
             and has_table_privilege('service_role', format('public.%I', tablename), 'delete'))`,
  );
  await client.end();

  let ok = true;
  for (const t of tables.rows) {
    console.log(`${t.rowsecurity ? "RLS on " : "RLS OFF"}  ${t.tablename}`);
    if (!t.rowsecurity) ok = false;
  }
  if (policies.rows.length) {
    ok = false;
    console.log("Unexpected policies:", policies.rows);
  }
  if (grants.rows.length) {
    ok = false;
    console.log("Unexpected grants to anon/authenticated:", grants.rows);
  }
  if (serverAccess.rows.length) {
    ok = false;
    console.log("Server key cannot read and write:", serverAccess.rows.map((r) => r.tablename));
  }
  console.log(`pgvector: ${vector.rowCount ? "enabled" : "NOT enabled"}`);
  if (!vector.rowCount) ok = false;

  console.log(ok ? "\nAll security checks passed." : "\nSecurity checks FAILED.");
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  // Print only the message. Connection errors can include the host.
  console.error("Check failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
