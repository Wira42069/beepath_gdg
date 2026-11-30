# BeePath

A career compass for Binus students. Pick a tech role, open any stage of its skill path, and get a full page of recommended certificates from the campus-approved archive (3,500+ entries, most of them unrelated to any given career). Each certificate has its own detailed page. Students who complete one save their proof on their device, rate it and leave a comment, and those reviews help rank certificates for everyone. Built for STACK 2026, Case 1 (Smarter Campus and Learning).

**Stack:**
- **App:** Next.js 16 (App Router, React, TypeScript) on Vercel
- **Database:** Turso (libSQL) for certificates, matches and reviews
- **Tagging:** Gemini Flash-Lite, run offline once
- **Scraper:** Playwright

The full product description is in [docs/BeePath-PRD-v0.3.pdf](docs/BeePath-PRD-v0.3.pdf).

## Status

| Piece | State |
| --- | --- |
| Five roles: Frontend, Backend, Data Analyst, UI/UX, Cybersecurity (55 stages) | Working. The five career paths come from Binus; the skill trees (stages) were drafted by Claude. The Frontend path was checked against roadmap.sh and current job postings on 30 November 2026; the other four will be checked the same way before tagging. |
| Path map and stage pages | Working. A full-width map; each stage has its own page with top picks, search (with an option to include the whole archive), sort and filters. |
| Certificate pages | Working. Full details, the stages that recommend it and why, look-up actions (Google, copy name, copy Binus code), course credit and reviews. |
| Completion with proof | Working. Students add a file (JPG, JPEG, PNG, TIFF or PDF, up to 5 MB, images at least 700 x 700) or a link. It stays on their device and is not verified. Testers can use a "sample file". |
| Reviews | Working. Stars plus an optional comment, one per certificate per browser. They're anonymous, have basic personal-data and spam protection, and the team can moderate them (`npm run moderate`). |
| My progress | Working. Shows picked paths only, all completed certificates with their proof, and a CV draft. |
| Free resource links | All 78 checked on 2026-11-28 (`npm run links`). 5 sites refuse scripts, so open those once by hand. |
| Archive scraper | Working against the live site. See [scraper/README.md](scraper/README.md). |
| Real archive data | Scraped into `raw/` (git-ignored). Not in the repo. |
| AI tagging | Built and tested against a fake Gemini API. **Not yet run on the real API.** Start with the 40-certificate trial. |
| Turso and Vercel | Tested only with a local libSQL database. **A remote Turso database and a Vercel deployment have not been tried.** |
| Sample data | 89 self-authored entries with fictional providers, clearly labelled in the UI. |

## AI assistance

Team members planned the product, ran the research and survey, and directed and prompted the work. Claude (Anthropic) wrote the code under the team's direction, assisted with architecture and design, drafted the skill trees, and helped edit the proposal and tally the survey. Google Gemini (Flash-Lite) is planned for one-time certificate tagging; it has only been tested against a fake API so far.

## Run it

```bash
npm install
npm run dev            # http://localhost:3000, seeds the sample data into .data/beepath.db on first run
```

No accounts or keys are needed for local development: the database is a SQLite file in `.data/` (git-ignored).

```bash
npm test               # data validation, app + database tests, importer tests, scraper unit tests, tagging CLI tests
npm run test:scraper   # scraper end to end against a local mock of the Binus site (about 2 min)
npm run e2e            # browser test of the whole student flow on desktop and phone (builds first if needed)
npm run typecheck
npm run links          # check every learning-resource link
npm run moderate       # list recent reviews; delete or clear one (see "Reviews")
```

## How students use it

1. **Pick a role.** The role page shows a full-width honeycomb map. **Add to My paths** follows it; students can follow several. All stages stay open.
2. **Open a stage.** It gets its own page:
   - what the stage covers, the student's status and free resources
   - the **top 3 picks**, then everything else that stage recommends
   - **Search** covers name, issuer, institution, description, learning outcomes and Binus code. "Also search the whole archive" adds other certificates, labelled "Not recommended for this stage".
   - **Sort** by best match, highest rated or A to Z; **filter** by issuer, has reviews, or 10 hours or less
   - 20 results at a time; search and filters stay in the URL, so going back keeps them
3. **Open a certificate.** Its page shows everything the archive says about it, why it's recommended, and how to find it. The archive has no provider links, so "Search on Google" uses its exact name and issuer.
4. **Mark as completed.** Students add proof (a file or a link, the two options on the Binus upload form) and the completion month. Coming from a stage, BeePath then asks whether the stage is done.
5. **Review it.** After completing a certificate, students can give 1 to 5 stars and an optional comment, and edit or delete it later. Removing a completion also deletes its proof and review.
6. **Show it.** My progress lists picked paths, completed certificates (view, replace or remove proof, tick "submitted to Binus", Add to LinkedIn) and an editable CV draft.

## From the Binus archive to the app

One command per step. Every step can be re-run and keeps earlier work.

```bash
# 1. Scrape the archive with your own student login (about 30 min for the list, about 3 h for detail pages)
npm run scrape                       # a Chrome window opens: sign in to BinusMaya, open Certification
npm run scrape -- --relist           # afterwards: walk the list again for entries that moved during the scrape

# 2. Turn it into a BeePath dataset
npm run import -- raw/binus-archive/archive.json --out data/binus --field-map scripts/field_map.binus.json

# 3. Tag it once with AI: category, "relevant to a tech career?", up to 3 stage matches with a reason
cp .env.example .env                 # add GEMINI_API_KEY (Google AI Studio)
npm run tag -- --dataset binus --dry-run      # see the exact prompt, costs nothing
npm run tag -- --dataset binus --sample 40    # trial on 40 from across the archive (separate files, data untouched)
npm run tag -- --dataset binus --sample 40 --model gemini-3.8-flash   # optional: compare another model on the same 40
npm run tag -- --dataset binus                # tag everything (saved per batch; re-run to resume)

# 4. Hand-check data/binus/llm-review.csv (a random 10%, at least 30, plus every borderline match) and each
#    stage's top picks. Fix a wrong match in data/binus/mappings.json and set "method": "manual".

# 5. Validate, load into the database, and serve it
npm run validate
npm run db:seed -- --dataset binus
BEEPATH_DATASET=binus npm run dev    # PowerShell: $env:BEEPATH_DATASET='binus'; npm run dev
```

What each step guarantees:
- **Scraper** ([scraper/README.md](scraper/README.md)): read-only, one page at a time. It never stores your password, name or student ID, and never touches the upload form.
- **Importer** (`scripts/import_scraped.py`):
  - keeps only certificate fields, with full text including paragraphs and lists, and blanks anything that looks like an email or ID number
  - bases each id on the Binus archive's own record id, so reviews stay attached across re-imports
  - removes duplicates (same name and issuer), always keeping the copy with the lowest code
  - keeps hand-made (`manual`) matches from the previous import
  - parses durations ("36 Jam" → 36 h, "2 hours 34 minutes" → 2.6 h; "2 Hari" stays as text)
  - keeps only real course-credit mappings
  - removes "(Not in your curriculum)" markers, which describe the scraping student's own curriculum, and does not import the list's "Non Credit Earning Only" label for the same reason
- **Tagging** (`scripts/tag-gemini.mjs`):
  - runs offline and once; students never trigger it
  - defaults to `gemini-3.1-flash-lite` at 4 requests a minute, in batches of 20 (both adjustable)
  - a schema pins answers to the fixed lists in `data/categories.json` and `data/roles.json`
  - each batch is saved as it finishes; a batch that keeps failing is recorded in `llm-failures.jsonl` and skipped
  - it stops after 3 failures in a row, when the daily quota is used up (resume after midnight Pacific time), or on a wrong key or model name; whatever was saved is applied either way
  - after re-running the importer, `--apply-only` re-applies saved tags without new requests
  - **Free-tier limits change and reports conflict, so check yours in Google AI Studio.** Free-tier data may be used to improve Google's products.

Keep `data/<name>/` (any dataset except `data/sample/`), `raw/` and `.auth/` out of git (already ignored), and describe the data source honestly in the proposal.

## Reviews

- One review per certificate per browser: 1 to 5 stars (required) and a plain-text comment (optional, up to 500 characters). Reviews belong to the certificate, not to a stage, so changing the skill trees doesn't detach them.
- Only students who marked the certificate completed see the review form. Without accounts, the server can't check this.
- Comments are shown as text, never as code. Text that looks like an email, phone number or student ID is refused, and the form asks students not to share personal details; this won't catch everything.
- A posting limit (10 reviews per browser and 30 per network address every 10 minutes) slows spam, but won't stop someone determined.
- Other students never receive a reviewer's browser id.
- **Moderation:**
  - `npm run moderate -- list --comments` shows recent reviews with their ids
  - `npm run moderate -- clear-comment <id>` removes a comment and keeps the stars
  - `npm run moderate -- delete <id>` removes a review
  - Set `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` to moderate the deployed database.

## Deploy (Vercel + Turso)

1. Create a database: `turso db create beepath`, then `turso db show beepath --url` and `turso db tokens create beepath`.
2. Seed it from your machine, with those two values in `.env`: `npm run db:seed -- --dataset sample` (and/or `binus`).
3. Import the repo into Vercel. Set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and optionally `BEEPATH_DATASET=binus` (and `BEEPATH_HASH_SALT`, any random text) in the project's environment variables.

Without `TURSO_DATABASE_URL`, the app refuses to start on Vercel instead of silently writing to a temporary disk. Re-seeding replaces certificates and matches but keeps students' reviews. Older databases are upgraded automatically: earlier per-stage ratings become per-certificate reviews. **Decide whether a public deployment may show real Binus archive data before you deploy it.**

## How it fits together

```
app/          /  ·  /role/[id] (map)  ·  /role/[id]/[stage]  ·  /certificate/[id]  ·  /archive  ·  /me
              /api/reviews  ·  /api/certificates
components/   RoleMap, StageSearch, CertCard, CertificateClient (actions, reviews), ProofForm, MyProgress, ArchiveFilters
lib/          repo.ts (all SQL), ranking.ts, reviewText.ts + proofRules.ts (shared checks), schema.mjs + seed.mjs,
              store.ts + proofStore.ts + completion.ts (browser: paths, progress, completions, proof files, own reviews)
data/         roles.json + categories.json (team-owned fixed lists), sample/ (placeholder dataset), seed_reviews.json
scraper/      the archive scraper (Playwright)
scripts/      import_scraped.py, tag-gemini.mjs, db-seed.mjs, moderate.mjs, validate_data.py, check_links.mjs, draft_roles.py
tests/        app/ (Vitest), test_import_scraped.py, e2e.mjs (Playwright), scraper + tagging (node:test)
```

| Item | Meaning | Stored |
| --- | --- | --- |
| User | One browser with a random id; no account | Browser (id also sent with reviews) |
| Role path, stage | A path has many stages | `data/roles.json` |
| Certificate | One archive entry after duplicates are removed | Database |
| Match | Links stages and certificates (many to many) with a strength, method and reason | Database |
| Picked path, stage status, completion + proof | Per user | Browser (proof files in IndexedDB) |
| Review | One per user and certificate; no link to a stage | Database, copy in browser |

Clearing browser data loses progress and proof. Server reviews remain but can no longer be edited from that browser.

### Data format (`data/<dataset>/`)

- `certificates.json`: `id, title, code, issuer, institution, category, description, outcomes, creditOptions, providerType, url, price{amount,currency}, hours, durationText, level, careerRelevant, source, sample`. Fields a dataset doesn't have are null or absent. The real archive has no prices or provider links, so the UI hides those filters.
- `mappings.json`: `certificateId, skillId, relevance (0-1), method (manual | keyword | llm), reason?`.
- `meta.json`: what the dataset is. It drives the banner and the "Sample data" pill.
- `../seed_reviews.json`: only reviews real testers gave (`certificateId, stars 1-5, comment?`).

### How ranking works (`lib/ranking.ts`)

Score = 0.7 × match strength + 0.3 × stars.
- **Match strength:** comes only from the fixed match (keyword, AI or hand-made).
- **Stars:** averaged toward 3.5 as if 3 reviews already existed, so one 5-star review can't outrank ten solid ones.
- **Scope:** stars count in every stage that recommends the certificate, but never add a certificate to a stage. Comments don't affect ranking.

The weights live in `lib/config.ts`.

## User test

Your success target is recommendation relevance of at least 4 out of 5. Stars measure certificate quality, not relevance, so **ask about relevance in the post-test survey**. Reviews are in the database (`npm run moderate -- list`), and each tester can also use **Export my reviews (JSON)** in the footer.

## Known limitations

- The skill trees still need the team's review.
- Tagging hasn't run on real data. Rough keyword matching isn't good enough to show students: for example, "DOM and browser APIs" and "UX accessibility" get no matches.
- Up to 208 archive entries may have been missed in the first scrape; run `npm run scrape -- --relist`.
- Proof is not verified, and "review only after completing" is enforced only by the app's screens.
- Comment protection is basic, and there's no report button or language filter. That suits a small trial only.
- Not built: accounts, syncing across devices, the campus career study plan, the interview-prep checklist.
