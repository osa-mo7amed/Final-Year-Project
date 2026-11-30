# Saved Jobs

Save/unsave is separate from applications. Dashboard cards, search cards, job details and skill analysis share database-backed controls. Profile lists saved listings, including closed and expired jobs. Navigation to Skill Analysis offers only saved jobs; explicit `?job_id=` links still analyze available unsaved jobs. Closed and expired listings cannot be analyzed or applied to.

## Database upgrade

Apply only `supabase/migrations/20261129174325_saved_jobs.sql` once to an existing database after the existing migrations. It creates `saved_jobs`, three ownership policies, a private ownership lookup and an additional job read policy. It does not update existing rows, replace recommendation functions or change application policies. No administrator override grants access to another user's saves.

The private lookup uses a fixed empty search path and the authenticated caller's ID and active-session check. This avoids recursive RLS when validating a save against a job while allowing owners to read their saved closed jobs. Inserts accept only currently available jobs; deletes remain possible after closure. The composite primary key prevents duplicates. Deadline checks use the inclusive Asia/Kuala_Lumpur date, matching existing application and analysis rules.

`db/008_saved_jobs.sql` is the source. `node scripts/build-db.cjs` reproduces the pending migration and fresh-environment bootstrap. Historical migrations remain immutable. **Never run `db/000_run_all.sql` against an existing database.** The upgrade is transactional; migration history prevents reapplying it.

The migration was applied to the connected InternMatch project on 30 November 2026 after authorization to enable the feature. Supabase records it as `20261130015150_saved_jobs`; the repository source is `20261129174325_saved_jobs.sql` (the tool assigns the hosted application timestamp). Do not apply it again. The table has RLS enabled and all three ownership policies. The existing job, application and recommendation data hashes matched before and after the upgrade.

For a different environment, deploy the migration before the frontend. Until it is applied, save controls report a loading error and allow retry; existing recommendations and profile editing remain usable.

## Local verification

```powershell
node --test tests/*.test.cjs
# With Playwright installed (or PLAYWRIGHT_MODULE set to its installed path):
node --test tests/saved-jobs-browser.cjs
```

Database tests use disposable PGlite PostgreSQL and real RLS. They apply the exact generated migration to populated fixtures, verify preservation, ownership, uniqueness, session revocation, saved closed/expired visibility, and application/analysis restrictions. Browser tests use mocked Supabase and headless Microsoft Edge; they exercise save/unsave across pages, direct navigation, explicit unsaved links, empty states, failed writes, closed jobs, details and mobile layout. They do not claim live Supabase integration verification.

## Live verification — 30 November 2026

`tests/saved-jobs-live.cjs` additionally passed against real Supabase Auth/REST and the local frontend in Edge: save, duplicate rejection, cross-user read/write isolation, nested job details, profile display, saved-only selection, unsave, explicit unsaved-job analysis, reload, and sign-out/sign-in persistence. Saving created no application. `tests/saved-jobs-live-rollback.sql` verified closed/expired saved listings remain readable, unavailable applications and analyses are denied, and unsaving still works. Its test vacancies were rolled back; the two synthetic accounts and their sessions were removed afterward.

To reproduce with explicit live-test authorization: run `node tests/saved-jobs-live.cjs prepare`, execute the generated ignored `tmp/saved-jobs-live-setup.sql`, run `node tests/saved-jobs-live.cjs verify`, execute the rollback SQL, and always execute `tmp/saved-jobs-live-cleanup.sql` afterward (including on failure). Credentials are random and remain in ignored `tmp/`; never commit them. The verification mode writes only synthetic users' saves and does not submit applications or edit existing vacancies.
