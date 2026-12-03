// Applies any new migrations in supabase/migrations to the hosted
// database. Pass --dry-run to list what would be applied.
import { spawnSync } from "node:child_process";
import { requireEnv } from "./env";

const dbUrl = requireEnv("SUPABASE_DB_URL");
const extra = process.argv.includes("--dry-run") ? ["--dry-run"] : [];

// Run the CLI through node directly, not a shell, so special characters
// in the password never need escaping and the URL is never echoed.
const result = spawnSync(
  process.execPath,
  ["node_modules/supabase/dist/supabase.js", "db", "push", "--db-url", dbUrl, "--yes", ...extra],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
