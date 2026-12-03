// Loads .env for command-line scripts. Never prints values.
import { config } from "dotenv";

config({ path: ".env", quiet: true });

const PLACEHOLDER = /replace_me|your-project-ref|YOUR-PASSWORD/;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || PLACEHOLDER.test(value)) {
    console.error(`${name} is missing or still a placeholder in .env. See .env.example.`);
    process.exit(1);
  }
  return value;
}
