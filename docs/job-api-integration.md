# Jobs API integration — 1 December 2026

**Update:** publication hardening has been applied and the shared database/local configuration
gates enabled. Render deployment remains a separate step. See [current status, verification,
deployment and rollback instructions](job-publication.md). The initial rollout record below
describes the earlier disabled state.

**Migration applied to the shared Supabase project on 1 December 2026 after explicit approval.**
Project: `uszwimitxmzqwtqlugxx`. Hosted migration: `20261130230556_job_api_imports`.
All existing row counts/fingerprints and the scoring function match the pre-migration snapshot.
Publication remains disabled; import tables are empty. See
[`live-migration-receipt.json`](evidence/job-api/live-migration-receipt.json).
The replacement API key is configured in the ignored local `.env`. It must be configured
separately in the deployed server's environment; Git pushes never transfer `.env`.
The first real preview remains pending an authenticated administrator action.
No credentialed provider requests, subscriptions, account changes or live imports were performed. The key exposed in
chat was not saved or used. The pre-existing untracked Malaysia import, scripts and tests were
preserved. Its test writes to its historical receipt, so it was excluded from this regression run.

## Review artifacts

- Administrator entry: `/admin/imports`, also linked from Manage jobs.
- `node scripts/preview-job-import.cjs` produces `tmp/job-api-preview.json` using synthetic
  fixtures only. This can run without credentials or a migrated database.
- `docs/evidence/job-api/` contains desktop/mobile screenshots and `results.json` for the
  administrator review, search, dashboard, skill analysis and saved-job profile screens.
- `db/009_job_api_imports.sql` is the canonical upgrade. The CLI-created migration is
  `supabase/migrations/20261130181038_job_api_imports.sql`. The CLI's UTC filename precedes
  the client-local date; do not rename it. It is applied under the hosted timestamp above;
  do not blindly push it again.

## Provider and limits

Use OpenWeb Ninja's direct JSearch `/search-v2` endpoint. The official schema confirms
`data.jobs` and `data.cursor`. Each requested page consumes a request credit; this integration
always requests one page at a time. It passes the country explicitly, starting with `my`.

The provider advertises a free 200-request monthly plan with a 1,000/hour limit. The local
default is a conservative 150 attempts per UTC calendar month, at most six attempts per run,
including retries. This is an application budget, **not** the provider's billing counter or
reset date. Requests from the portal/other tools also consume the provider quota. Provider
429 responses remain authoritative. No paid-plan overages are enabled by this integration.

Provider sources checked on 1 December 2026:

- [Coverage and pricing](https://www.openwebninja.com/api/jsearch)
- [Endpoint documentation](https://www.openwebninja.com/api/jsearch/llms.txt)
- [OpenAPI schema](https://openwebninja.s3.us-east-1.amazonaws.com/portal/openapi/jsearch.yaml)
- [Storage/display terms](https://www.openwebninja.com/terms)

The provider licenses API data for use in a broader product, limited to its own rights;
original-source rights still apply. It prohibits a competing standalone data/API product.
No unrestricted retention right is assumed. The administrator must confirm source rights
for intended storage and display before publication. Staging includes normalized descriptions
and evidence, so the operator must also ensure its staging use is permitted. No complete raw
provider response is stored; a response fingerprint is retained. Do not import sources whose
terms prohibit this use. Reviewers can replace displayed descriptions with an evidenced summary.

## Setup and deployment sequence

1. Regenerate the exposed provider key in the provider account.
2. Run `node scripts/setup-job-api-env.cjs`. It creates `.env` only if absent, copying the
   existing **public** Supabase URL/anon key and leaving `JSEARCH_API_KEY` blank. Paste the
   replacement key into that ignored server file. Do not put it in frontend configuration.
   No Supabase service-role key is needed.
3. Review the synthetic preview, screenshots and pending migration. A real import preview
   needs the staging schema installed in a local/test Supabase environment or an explicitly
   approved target. The staging schema is now installed on the approved shared target.
4. Completed for the shared target. For another environment, after target-specific approval,
   apply the **single new migration**, transactionally, to an
   environment already containing the security, honest-scoring and saved-jobs migrations.
   Do not blindly push all migrations: earlier hosted timestamps differ from local history.
   For a completely fresh environment use the generated `db/000_run_all.sql` instead.
5. Restart `node scripts/serve.cjs`, sign in as an active administrator, then open
   `/admin/imports`. Fetching stages candidates and audit records; it does not publish jobs.
6. Inspect eligible/rejected/uncertain candidates, original links, unassessed requirements,
   skill evidence and proposed changes. Approve individual candidates with a rights
   confirmation and evidence-based review note. Failed/partial runs cannot be approved.
7. Publication remains disabled in **both** server and database. After reviewing a real
   preview and authorizing publication, set `JOBS_PUBLISH_ENABLED=true` on the server and
   have the database owner enable `private.job_import_settings.publication_enabled` for
   the singleton row. Neither setting is enabled by this migration. Then publish the
   approved candidates. Normal authenticated users and administrators cannot change the
   database gate through REST.

Keep server environment variables out of Git and logs. `.env.example` contains placeholders.
The Node server's asset allowlist does not serve server code, environment files, import data
or database scripts. API error responses contain stable codes, never provider response dumps.

## Two independent stages

Platform filtering uses server-owned `server/jobs/config.json` (or `JOBS_CONFIG_PATH`).
Countries and region text filters are configurable. Initial role families are computing,
engineering and business. Unknown field/location/type/experience information enters review.
Explicit senior/management roles, incompatible countries, mandatory 3+ years experience,
expired/withdrawn jobs and duplicates are rejected. Mandatory two years and contradictory
fresh-graduate language require review. Remote listings require applicant-location evidence.
Search results are not an exhaustive inventory, and a title alone cannot prove all eligibility.

Skill mapping is deterministic and conservative: catalogue names/reviewed aliases in
qualification sections or explicit requirement language only. Each mapped skill retains its
supporting text and required/preferred flag. Alternatives, negation, conflicting mappings,
ambiguous catalogue names and requirements outside the model remain unassessed. Duties and
provider-generated enriched technologies do not become prerequisites. The catalogue is not
automatically expanded. The administrator's existing job editor still manages published skills.

Personal compatibility continues to call the **unchanged** `score_compatibility` function:
50 required, 20 preferred, 15 field and 15 interest points; field is currently unassessed/zero,
interests use titles only, missing weights are not redistributed, no skills means null score.
The recommendation RPC gains only an imported-listing availability condition. Provenance is
retrieved separately through an invoker-security RPC, never passed into scoring as role text.

## Repeat safety, ownership and lifecycle

- Provider ID has a database unique index. Publication is transactional and import writers
  are serialized with an advisory lock. Row locks protect update/conflict comparisons.
- Repeated previews update the same job ID. Existing saved jobs and applications survive.
  Manual/legacy natural identities and matching role/application URLs are preserved, not
  adopted or overwritten. Shared careers URLs alone do not identify a job.
- Imported fields and skill mappings are compared with their last published snapshot.
  Any administrator change protects the entire posting from automatic provider refresh.
  The run records a conflict for review. Archived postings are never reopened by refresh.
- Explicit expiry/withdrawal may close availability without overwriting administrator text.
  An old preview cannot overwrite a newer source snapshot. Previews older than 24 hours
  must be refreshed before publication.
- Missing search results never imply withdrawal. A separate 14-day freshness limit hides
  stale imported jobs from public browsing and scoring without inventing an employer
  deadline. Saved/application owners can still read their historical listing. The admin
  action closes expired/stale rows without deleting relationships. A stale closed row
  needs deliberate administrator handling; imports do not reopen it automatically.
- External actions open a website and never create a Submitted application. Direct employer
  links and intermediary links use different labels. Legacy description-based application
  URLs are recognized. The new application RLS rule also rejects external submissions.

## Failure handling and operational limits

12-second provider timeout, at most three attempts, bounded backoff and Retry-After handling.
Long Retry-After values fail with a retry-later state rather than retrying prematurely. Every
attempt reserves quota transactionally before the request. Invalid response envelopes fail;
malformed individual records make the run partial. Cursor repetition fails the run. A configured
page cap produces a visibly bounded sample, not a claim of complete coverage. Complete zero-result
imports are successful. Partial/failed batches cannot publish. Runs interrupted for ten minutes
are marked failed when another run starts.

The preview request is synchronous and bounded; configure the deployment proxy timeout for the
maximum run duration. There is no scheduled import, background queue or automated purchasing.
Unknown source fields and regex interpretation limits remain reviewable rather than asserted facts.
Production provider quality/coverage and live authenticated import flow still need verification
with the replacement key and an approved migrated environment.

## Verification

The final local regression run passed **60 tests** (excluding the pre-existing legacy import
test that rewrites its evidence file). All **10 browser screen checks** passed with no page
errors or horizontal overflow. Screenshots were visually inspected. Hosted security advisors
were run before/after migration. They flag six new intentionally exposed SECURITY DEFINER
entry points in addition to five existing ones; each new entry point enforces the active-session
database administrator check and denies anonymous execution. The existing disabled leaked-password
protection warning is unchanged. See the
[function advisory](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)
and [password protection guidance](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
Live verification also confirmed RLS on all four staging tables, publication disabled, and
rejection of import creation by an authenticated database role without an active user session.

Local PGlite tests cover gating, role/session isolation, repeated publication, stable IDs,
manual duplicates, administrator conflicts, closure, stale visibility, save/application
preservation, budgets, partial runs and unchanged scoring. Adapter tests cover pagination,
empty success, malformed envelopes, timeouts/outages, rate limits and looping cursors.
HTTP tests reject missing and forged/non-admin authority before provider access.

Browser checks use synthetic responses in headless Microsoft Edge at 1440px and 390px.
They exercise candidate review, empty success, outages, disabled publication, external
application navigation with zero local submissions, and user-facing source/requirement text.
These are **not live provider or hosted-database verification**.

Commands:

```powershell
node scripts/preview-job-import.cjs
node --test tests/job-api.test.cjs tests/job-api-database.test.cjs tests/job-api-http.test.cjs tests/recommendation-scores.test.cjs
# Set PLAYWRIGHT_MODULE to the installed Playwright path if needed.
node tests/job-api-browser.cjs
```
