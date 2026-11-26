# Commonwealth Governance

A complete Minecraft government portal for **jacksonmatott-cmd/governance**. Original founding laws and civic systems inspired by DemocracyCraft’s approach to player government, adapted to a Governor and a smaller server. Rename the Commonwealth, set your Minecraft server address, and edit public pages in the Admin Portal.

**Use Cloudflare Workers with Static Assets + D1 on the Free plan.** The backend implements real accounts, shared forum posts, private government requests, and elections. GitHub Pages or a static-only Cloudflare Pages upload cannot run those services. Cloudflare Pages Functions could support an equivalent backend but this project is built for Workers.

## Included

- A Governor with **exactly five real-life calendar months per term** and **unlimited consecutive and nonconsecutive reelection**. Month-end dates clamp to the final day of the destination month. Term expiration removes elected editing authority on the server.
- **xKaelz** is reserved for you. You create the account yourself using your privately supplied owner setup key. Its SHA-256 verifier is bundled in the server code with your authorization; the original key is not included. Registration starts one founding five-month Governor term; later terms require election results.
- **Electoral Officers**, appointed or removed **only by xKaelz**, whether Governor or not. xKaelz is permanently one. Officers can administer elections, edit pages and site details, moderate forums, and review confidential government applications and Minecraft identity records. Passwords, recovery codes, and individual ballot choices are never available in their portal views.
- A five-seat Assembly with two-month terms, public referendums (majority or two-thirds), candidate platforms, approval review, frozen electoral rolls, final ballots, receipt checks, concealed live totals, and computed certification. Governor voting uses a single choice with a Reopen nominations option. Assembly uses approval voting for up to five candidates.
- A Constitution, Electoral Code, criminal/civil codes, ethics, budgets, property and planning, transparency, forum rules, privacy, citizen guide, and six department pages: **17 editable pages** with public revision history and conflict detection.
- **11 structured government forms**: citizenship/voter registration, jobs and tryouts, business registration, building permits, public records, petitions/law proposals, court filings/appeals, incident/misconduct reports, grants, events, and support.
- Private request tracking, staff questions, reasoned decisions, notifications, Minecraft UUID verification, and citizenship approval.
- Public forums with six categories, search, pagination, replies, official-only notices, pin/lock/hide controls, private reports, and moderator review.
- Public treasury ledger, public activity register, print-friendly laws, responsive navigation, keyboard access, session authentication, CSRF protection, and rate limits. No paid service, email delivery, external fonts, or analytics are required.

## Database setup on first load

The Worker automatically creates missing database tables and starter content on the first API request. You do not need to run a separate migration command after importing this repository into Cloudflare. The setup runs in a transaction, preserves existing accounts, requests, votes, terms, settings, and edited pages, and records the original migration names so Wrangler does not reapply them later.

If an earlier deployment showed **“Database setup is incomplete. Apply the database migrations.”**, deploy the latest `main` commit to the **same Worker and existing DB binding**, then reload. Do not delete or replace the database. If GitHub automatic deployments are enabled, this fix deploys with the new commit; otherwise use the Worker’s build/redeploy control.

The database binding must be named `DB`. No manual setup-secret variables are required for this server. Owner registration checks the bundled SHA-256 verifier of the owner’s privately supplied code, and the ballot secret is generated automatically. A separate cryptographically random ballot secret is generated once and saved in a private database table. The private ballot key and configured owner verifier are never returned to the browser. Existing `BOOTSTRAP_TOKEN` and `BALLOT_SECRET` configurations remain supported.

## Publish on Cloudflare from Windows

1. Download this repository (**Code → Download ZIP**) and extract it. Install [Node.js 22.13 or newer](https://nodejs.org/) if needed. Node 24 is recommended for local development.
2. Double-click **Setup-Windows.bat**. It installs dependencies, opens Cloudflare sign-in, creates a D1 database and publishes the Worker. The first page load initializes its tables and private ballot key automatically. Keep the Cloudflare account on **Workers Free**.
3. Open the Worker URL printed at completion. Choose **Create account**, use the exact username **xKaelz**, expand the owner setup section, and enter your private owner setup key. For hash-based configuration, enter the original value, not its hash. Choose your own password and save the separate account recovery code.

The command-line equivalent is:

```powershell
npm ci
npm run setup
```

There is no fake `database_id` in the source configuration. Setup creates your real database and writes its ID to `wrangler.jsonc`. The database ID is not a secret. If a database named `governance-db` already exists, use its existing ID in this file instead of deleting it. Rerunning setup preserves existing data and migration history. **Do not replace an existing election key**: it must remain stable to enforce duplicate-vote checks. Automatically generated keys are retained in `installation_secrets`. Existing deployments using a Cloudflare `BALLOT_SECRET` continue using it; restore that original secret if it is lost. A fingerprint mismatch locks voting.

### Automatic GitHub updates

After first setup, commit the updated `wrangler.jsonc` containing the real database ID. In Cloudflare, connect this GitHub repository as a **Worker** (Workers & Pages → Create → Import a repository). Use:

| Setting | Value |
|---|---|
| Repository / production branch | `jacksonmatott-cmd/governance` / `main` |
| Root directory | repository root |
| Build command | `npm ci` |
| Deploy command | `npx wrangler deploy` |
| Worker name | `governance` |
| Database binding | `DB` → the existing `governance-db` |

Keep the same Worker and database so account data and domain routing remain intact. The owner-approved SHA-256 verifier is included in this repository. The original owner key is not included. Automatically generated ballot secrets stay in the private D1 installation table. Optional Cloudflare secrets stay in the Worker. A custom domain is optional; the free `workers.dev` address works. Cloudflare account sign-in and initial resource setup must be completed by the account owner. Publishing source to GitHub does not deploy to Cloudflare by itself.

### Free plan limits

As checked on November 26, 2026, Workers Free includes **100,000 dynamic requests per day** and static asset requests are free and unlimited. D1 Free includes **5 million rows read/day**, **100,000 rows written/day**, and **5 GB total account storage**, with **500 MB per database**. Keep the Free plan: exceeding quotas can interrupt the site rather than giving it unlimited capacity. No paid subscriptions or paid APIs are required by this application.

Sources: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## Your first government session

1. **Admin Portal → Site details:** set your government name, Minecraft address, welcome message, and optional Discord invite.
2. Verify your own founding Minecraft identity in **Players** using its actual UUID. For other users, witness their account code in Minecraft before verifying. The website cannot prove account ownership from a typed name.
3. Submit the citizenship form and approve it from **Requests**. Citizenship and Minecraft verification are separate. Only citizens approved before polls open join that election’s roll.
4. Have trusted players create their own accounts. While signed in as xKaelz, open **Players → Access**, check **Appoint as Electoral Officer**, and give a reason. This appointment works even after your Governor term ends. Officers cannot appoint other officers or change staff access.
5. Schedule elections in **Elections**. Use UTC timestamps and the exact outgoing term end from the office directory for regular inauguration. Review candidates before the opening time, then open the poll during its first hour. The poll must have at least 72 hours remaining. If the opening is missed, publish a replacement contest.
6. After closing, certify the mathematical result. The portal creates the winner’s term with its published start/end; it does not choose winners for officials or extend terms. Ties, no votes, and a winning Reopen nominations option require a new election. A tied Assembly cutoff records no elected office holders and requires a rerun. Future terms activate by timestamp; no paid scheduler is required.

## Roles and confidential access

| Capability | xKaelz (owner) | Electoral Officer | Current Governor | Clerk | Moderator | Resident |
|---|---|---|---|---|---|---|
| Appoint/remove Electoral Officers | Yes, always | No | No | No | No | No |
| Assign clerk/moderator access, suspend accounts | Yes | No | No | No | No | No |
| Schedule/open/certify elections, review candidates | Yes | Yes | Only if also an officer | No | No | No |
| Edit laws, department pages, and site details | Yes | Yes | Yes, during active term | No | No | No |
| View all confidential service forms and reply/decide | Yes | Yes | Yes, during active term | Yes | No | Own only |
| Review Minecraft identity evidence and UUIDs | Yes | Yes | Yes, during active term | Yes | No | Own only |
| Moderate forums and view private reports | Yes | Yes | Yes, during active term | No | Yes | No |
| Add treasury ledger entries | Yes | Yes | Yes, during active term | No | No | No |
| View individual ballot choices in portal | No | No | No | No | No | No |
| View passwords or recovery codes in portal | No | No | No | No | No | Own recovery code once on issue |

Electoral Officer status is independent of the other roles. Revoking it immediately removes its privileges on subsequent server requests, even for an existing session. The founding owner cannot be demoted, suspended, or removed as an officer through the portal. A clerk sees **all** service types in this release; department-level confidentiality partitions are not implemented. Do not submit highly sensitive real-world information.

## What the website records and what staff do in Minecraft

The portal manages accounts, requests, discussions, election counts, terms, legal texts, and financial records. It does **not** install Minecraft plugins, transfer in-game currency, grant LuckPerms ranks, run practical tryouts, hold hearings, confirm judicial appointments, or conduct Assembly bill roll calls automatically. Those activities are coordinated by staff and documented through forms, forums, and the legal register. A page edit is not a substitute for a lawful Assembly vote. Emergency vacancies, resignation, removal, judicial challenges, data exports/deletions, and independent caretaker appointments require an owner-coordinated documented process in this first release.

## Development and verification

```sh
npm ci
npm run dev
npm test
npm run check
npx wrangler deploy --dry-run
```

Local preview: `http://localhost:3000`. **Start-Local-Windows.bat** runs the same preview. The local-only owner setup key is `local-development-owner-key`. Local SQLite state lives in ignored `.wrangler/dev.sqlite`; it is entirely separate from production D1. The preview’s fixed test secrets are never deployed to the Worker.

Tests cover empty-database first load, partial setup recovery, safe initialization with existing records, atomic rollback/retry, concurrent initialization, real SQL migrations, and the API’s role checks, private-record isolation, CSRF enforcement, UUID uniqueness, citizenship, forums, calendar-month terms, nomination/vote/certification timing, receipt privacy, duplicate-vote prevention, tie handling, recovery-code rotation, and officer access outside a Governor term. CI runs the same tests and a Worker bundle check.

Enter the owner’s original privately supplied code when creating xKaelz. Do not enter the published hash. This server needs no manual owner or ballot secret settings. Optional private `BOOTSTRAP_TOKEN` and `BOOTSTRAP_TOKEN_HASH` values remain supported as additional setup keys for compatibility. To revoke the bundled setup code for another installation, replace `ownerKeyHash` in `src/installation.js` and redeploy. The application generates its separate ballot key automatically.

See [SECURITY.md](SECURITY.md) for operational details. Do not edit applied migrations; add a new numbered migration for future updates. `src/content.js` is the seed source for a fresh install; **Admin Portal edits update the live database**, not GitHub. Do not regenerate seed migrations against an already deployed database. After adding a new numbered migration, run `npm run build:migrations` to update the tracked runtime bundle; `npm run check` rejects stale bundles.

## Inspiration

The separation of branches, public statutes, citizen services, and civic discussion were informed by [DemocracyCraft’s government overview](https://wiki.democracycraft.net/Government) and [public law index](https://www.democracycraft.net/threads/laws.5/). The laws, artwork, code, term rules, and page text here are original. This project is independent of DemocracyCraft and is not affiliated with Mojang or Microsoft.
