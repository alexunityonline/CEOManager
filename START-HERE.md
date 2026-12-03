# Start here

This folder is a clean export of Jeff, ready to become your own dashboard under your own name. It holds code only: no keys, no cards, no client data.

## Before you open Claude Code
1. Choose the app's name and accent colour.
2. Create the accounts: a Claude plan with Claude Code, GitHub (one private repo), Vercel (one project), Supabase (one project, London region, on an account that is not Max's).
3. Collect the keys: a Claude API key, your monday.com personal API token, and a Google service account shared as Viewer on the UO Performance sheet.
4. Install Node.js 22 LTS, Git and Claude Code.
5. Open CLAUDE.md and replace [APP NAME], [OWNER NAME], [OWNER EMAIL] and [ACCENT COLOUR].

## Then give Claude Code these prompts, one at a time
1. Read CLAUDE.md and the codebase. Tell me in plain English what is here, what the conversion work will change, and anything in the brief that does not match the code. Change nothing yet.
2. Do conversion steps 1 and 2. Commit each separately. Show me the list of deleted files before you delete them.
3. Do steps 3, 5 and 6. Then search the whole repo for Jeff, Max and max.planck and list anything left, with a reason for each.
4. Walk me through creating .env from .env.example one value at a time, then run install, db:push, db:check and dev. Stop at the first error.
5. Do steps 8 and 9, then step 7. Show me the new SLT prompt and wait for my approval before committing it.
6. Walk me through pushing to a new private GitHub repo and deploying on Vercel, including every environment variable. Then help me connect the Claude connector and test it.

## Keep safe
Never paste a key into a chat, a document or a commit. Keys live in .env on your PC and in Vercel's environment variables, nowhere else.

The full build pack (accounts table, set-up order, decisions to make) is BUILD-PACK.md in this folder. Read it first.
