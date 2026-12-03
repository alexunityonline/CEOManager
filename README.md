# CEO Manager

Alex Pattenden's operating system for Unity Online. See `CLAUDE.md` for the brief.

## How this copy runs

- Code: private repo `alexunityonline/ceomanager`, deployed by Vercel (team Unity Online) on every push to `main`.
- Database: Supabase project in the Unity Online organisation, London region.
- Secrets: set in Vercel, Settings > Environment Variables. Never in chat, documents or commits.
- Switched off: nudges, team messages and due-today (`src/lib/features.ts`). The SEO and Paid briefings write signals only.

## First run (local, optional)

1. Copy `.env.example` to `.env` and fill in the values, including `APP_PASSWORD` (the app will not load without it) and `CRON_SECRET`. Never commit `.env`.
2. `npm install`
3. `npm run db:push` applies the migrations in `supabase/migrations` to hosted Supabase.
4. `npm run db:check` confirms RLS is on for every table and the public API roles have no access.
5. `npm run seed` adds mock clients and cards (optional).
6. `npm run dev` then open http://localhost:3000

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app locally |
| `npm run db:push` | Applies new migrations. Add `-- --dry-run` to preview |
| `npm run db:check` | Checks the live database against the security rules |
| `npm run seed` | Adds or resets the mock data |
| `npm run seed:clear` | Removes the mock data. Never touches real cards |
| `npm run mcp:test` | Smoke tests the Claude connector locally. Add `-- https://<app-url>` for production |

## Board shortcuts

- **N** jumps to adding a card in Today
- **Enter** on a focused card opens it
- **Space** on a focused card picks it up. Arrow keys move it, Space drops it, Escape cancels
- On a phone, press and hold a card to drag it

## Paste import

**Paste** on the Inbox list turns pasted briefing text into Inbox cards, one per line, after a preview where you can untick any you do not want. Headings tag the cards under them. A card like an open card is still added, with a "Similar" flag.

## Claude connector

CEO Manager is a remote MCP server at `/api/mcp`, so Claude can add and manage cards by voice or chat. Tools: `add_card`, `list_cards`, `move_card`, `update_card`, `complete_card`, `get_today_summary`. Every call is logged to `mcp_calls`, and cards made this way show a "Claude" tag.

**Connect it.** In Claude, Settings > Connectors > Add custom connector. URL: `https://<app-url>/api/mcp`. Under Request headers add `Authorization` with the value `Bearer <MCP_TOKEN>`, including the word Bearer. If the dialog has no Request headers section, header auth has not reached the account yet and the connector cannot connect. Claude Code takes the header directly: `claude mcp add --transport http ceo-manager https://<app-url>/api/mcp --header "Authorization: Bearer <token>"`.

**Rotate the token.** Generate a new one (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`), set `MCP_TOKEN` in Vercel (Settings > Environment Variables, Production) and in `.env`, redeploy, then edit the connector's Authorization header in Claude. The old token stops working as soon as the new deployment is live.
