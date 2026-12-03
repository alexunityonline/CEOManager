# CEO dashboard build pack: a new copy of Jeff for Alex

Prepared 3 December 2026 by Max Planck.

## Summary

Alex gets his own copy of Jeff under his own name: a separate repo, database, web address and set of keys. Jeff is built for one owner behind one shared password, so a second login on Max's copy is not an option.

The build starts from a clean export of Jeff's code (this folder), not from an empty folder. About 17,000 lines already work, and Claude Code's first job is to strip, rename and re-point them.

| Part | What happens to it |
| --- | --- |
| Task board, Future board, Inbox, paste import | Kept as is |
| HUD look, orb, Command view layout | Kept, with his name, logo and accent colour |
| Claude connector (add cards by voice or chat) | Kept, with his own token |
| SLT Weekly Brief | Kept, with the prompt rewritten for the CEO's seat |
| SEO and Paid pulse panels | Kept as the Performance view until his department panels exist |
| Nudges and regular messages | Switched off until he decides who he chases and how |
| Spine | Removed. It is moving to its own app |
| Max's cards, Trello export, decisions log, keys | Never copied |

Set-up of the board, look, connector and SLT brief is one to two days. The cross-department pulse is the real build and depends on what Alex wants to see each morning.

## Accounts and keys to set up

Nine things, all in Alex's name or the company's, none shared with Max's copy. Check current pricing on each provider's site before committing.

| # | Account or key | What it is for | Notes |
| --- | --- | --- | --- |
| 1 | Claude plan with Claude Code | Building the app | Pro or Max plan on his own login. Install Claude Code on his PC. |
| 2 | GitHub account, one private repo | Holds the code. Vercel deploys from it | Private from the first commit. A company organisation is better than a personal account. |
| 3 | Vercel account, one project | Hosts the app and runs the scheduled jobs | Hobby is for personal, non-commercial use and limits each job to one run a day. A CEO dashboard on company data should go on Pro. |
| 4 | Supabase account, one project | The database | London region. Free plan works to start, pauses after a week idle and has no downloadable backups. Free allows two active projects per account, and Max's two are in use, so this must be a different account. |
| 5 | Claude API key (console.anthropic.com) | The judgement step in the SLT brief and any drafting | Separate from the Claude plan in row 1, billed by usage. His own key keeps his cost visible. |
| 6 | monday.com personal API token | Briefings read the boards | Avatar > Developers > My access tokens. Briefings can only read what his monday.com login can see. |
| 7 | Google service account | Reads the UO Performance sheet for the SLT brief | Either a new service account in Google Cloud, or Max shares the existing one's email and key. The sheet must be shared with that email as Viewer. |
| 8 | Three secrets he generates | Sign-in password, cron secret, connector token | APP_PASSWORD is a long passphrase. The other two come from the one-line command in .env.example. |
| 9 | Custom connector in Claude | Adding cards by voice or chat | Set up last, once the app is live. Needs the app's web address and the connector token. |

Not needed: SE Ranking (only the Spine used it), n8n, Trello, and Microsoft Graph or any Entra admin approval.

Optional later: a company domain for the app's address, and an email sender such as Resend if sign-in moves from the shared password to email links.

## What Alex needs on his PC

- Node.js 22 LTS. It brings npm with it.
- Git, for commits and pushing to GitHub.
- Claude Code, in the Claude desktop app or the terminal, signed in with his own plan.
- A project folder, for example Documents/Claude/<his-app-name>, holding the unzipped export.

Nothing else is installed by hand. The Supabase command line tool, Next.js and the rest arrive with npm install.

## What is and is not in the zip

In: src, supabase/migrations, scripts, public, docs/design, .env.example, .gitignore, README.md, AGENTS.md, the config files, plus CLAUDE.md (the brief Claude Code reads), START-HERE.md and this file.

Left out: Max's .env keys, the git history, his Trello export, his own CLAUDE.md and decisions log, the Spine split plan, and all build output.

The Spine code is still in the zip. Claude Code removes it as step one, so the removal is a reviewed commit in Alex's own history.

One line needs changing before the database is created: supabase/migrations/20260924120200_task_board_logic.sql seeds the owner user as Max. Step 2 of CLAUDE.md covers it.

## Set-up order

The app runs locally at step 7 and is live at step 10. Steps 1 to 5 involve no code.

1. Pick the name and accent colour. The name goes into the brief, the repo name and the Vercel project name.
2. Create the accounts in rows 1 to 4 above. In Supabase, create the project in London and save the database password.
3. Collect the keys in rows 5 to 8. Keep them in a password manager, not in a document or a chat.
4. Install Node.js 22, Git and Claude Code.
5. Unzip the export into the project folder. Open CLAUDE.md and fill in [APP NAME], [OWNER NAME], [OWNER EMAIL] and [ACCENT COLOUR].
6. Open Claude Code in the folder and run the six prompts in START-HERE.md in order. Prompts 1 to 3 strip and rename before any database exists.
7. Create .env from .env.example with his own values, then npm install, npm run db:push, npm run db:check, npm run dev. The board should open at localhost:3000 behind the password.
8. Push to GitHub. Create the private repo, add it as the remote, push.
9. Deploy on Vercel. Import the repo, add every variable from .env under Settings > Environment Variables (Production), deploy. vercel.json sets up the scheduled jobs.
10. Check the live app. Sign in, add a card, then run the SLT brief once by hand from its page.
11. Connect Claude. Settings > Connectors > Add custom connector, URL https://<app-address>/api/mcp, request header Authorization with value Bearer <connector token>. Test by asking Claude to add a card.
12. Set up a backup. The free Supabase plan has none, so run a nightly pg_dump to a local folder, or move to the paid plan.

Use it as the real board for a fortnight before building department panels.

## Decisions for Alex before the build starts

- [ ] Name. What the app is called.
- [ ] Accent colour. Keep Unity purple or pick his own.
- [ ] Who owns the accounts. Personal GitHub, Vercel and Supabase, or company ones. Company-owned avoids a handover later.
- [ ] Paid plans from day one? Vercel Pro and Supabase Pro remove the personal-use limit, the one-run-a-day cron limit, the idle pause and the missing backups.
- [ ] His lists. What his Day to Day and Future lists should be called.
- [ ] His four numbers. What sits in the corners of the orb each morning, and where each number lives today.
- [ ] Department boards. Which monday.com boards Sales, Client Services and Design and Development run on, and whether his login can see them.
- [ ] Nudges. Whether he wants to chase the Heads from the dashboard at all.
- [ ] Google service account. A new one, or reuse the one already shared on the UO Performance sheet.
