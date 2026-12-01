# Reviewed JSearch publication — 1 December 2026

The shared Supabase database publication gate is enabled. The ignored local `.env` now sets
`JOBS_PUBLISH_ENABLED=true`; restart an already-running local server to load it. Render configuration
and deployment were not changed from this session. No real candidate was approved or published.
All 47 existing candidates remain pending. The final **Publish approved listings** action belongs
to the administrator.

## Changes and verification

- Added `db/010_job_publication_review.sql`. Local CLI migration:
  `20261201053148_job_publication_review.sql`; applied hosted migration:
  `20261201053817_job_publication_review`. Do not reapply it under the local timestamp.
- Uncertain candidates now require an explicit eligibility-resolution confirmation alongside
  a substantive review note and source-rights confirmation. Null notes and unknown decisions
  cannot bypass approval. Existing uncertain approvals would require another review.
- Publication rechecks review evidence, completed/bounded run status, source availability,
  deadline, expiry and preview freshness. A missing database setting fails closed.
- The administrator interface reports both gates and enables publication only when a completed
  or bounded run has approved, unprocessed candidates. Approval and gate changes do not publish.
- Existing serialized upserts, stable job IDs, manual duplicate protection, administrator-edit
  conflict protection, saved jobs and application preservation remain in place. Explicit source
  expiry/withdrawal can still close an existing imported listing without changing its content.
- Compatibility scoring was not modified.

63 regression tests passed. Three route tests initially encountered sandbox-denied localhost
connections, then passed outside the sandbox. The pre-existing untracked `real-vacancies.test.cjs`
was excluded because it rewrites unrelated import evidence. Existing untracked files were untouched.
The 10 synthetic browser checks at 1440px and 390px passed with no page errors or horizontal overflow.
Publication screenshots were visually inspected. Tests cover disabled/enabled publication, review,
outages, empty imports, direct external Apply now navigation and zero application writes.
Browser publication requests were intercepted synthetic requests, never live database publication.
Evidence: `docs/evidence/job-publication/`.

Hosted verification before/after enabling:

| Check | Before | After |
| --- | --- | --- |
| Database publication gate | false | true |
| Jobs | 35 | 35 |
| Saved jobs | 2 | 2 |
| Applications | 1 | 1 |
| Import runs / candidates | 3 / 47 | 3 / 47 |
| Job content fingerprint | `6d11e51e1ddb7b373efcb87b6a461789` | unchanged |
| Scoring function fingerprint | `f514b3dacba87a385324fcfaa82921b7` | unchanged |

Zero candidate publication outcomes were recorded. Anonymous execution of publication/status RPCs
and authenticated updates to the private gate are denied. Security advisors still report the
existing disabled leaked-password protection warning and intentional guarded SECURITY DEFINER RPCs;
the new status RPC checks the active administrator and has an empty search path and no anonymous grant.

## Finish the Render deployment

1. Deploy the reviewed source changes to the Git branch connected to the InternMatch Render web
   service. Include the server and frontend changes; do not add `.env`, unrelated import files,
   or secrets. Keep the start command `node scripts/serve.cjs` and Node.js 22 or newer.
2. In Render Dashboard, select the InternMatch web service, then **Environment → Edit**.
3. Set `JOBS_PUBLISH_ENABLED` to exactly `true`. Ensure `SUPABASE_URL` points to
   `https://uszwimitxmzqwtqlugxx.supabase.co`, `SUPABASE_ANON_KEY` contains that project's public
   anon key, and `JSEARCH_API_KEY` contains the replacement provider key. Enter keys only in
   Render's environment controls. No service-role key is needed.
4. Choose **Save, rebuild, and deploy** after the updated source is available. If that source
   is already deployed, **Save and deploy** applies environment changes to the existing build.
   **Save only** does not activate the new environment until a later deployment.
5. Sign in as an active administrator and open `/admin/imports`. Confirm **Publication enabled**.
   Select a completed/bounded import and review individual candidates. Resolve eligibility
   concerns and confirm source rights. Refresh previews older than 24 hours.
6. Only when you choose, click **Publish approved listings**. Merely deploying, opening this
   page, changing either gate, or approving a candidate does not publish it.

Render reference: https://render.com/docs/configure-environment-variables

## Disable publication again

As database owner, execute in the shared project's SQL editor:

```sql
update private.job_import_settings
set publication_enabled = false
where singleton = true;
```

Then set `JOBS_PUBLISH_ENABLED=false` in Render and use **Save and deploy**. Set it to `false`
in the ignored local `.env` as well and restart local servers. The database gate takes effect
immediately and blocks direct publication RPCs, including calls bypassing the Node server.
Disabling gates does not remove previously published jobs or history. It also disables the
separate close-expired action; existing availability rules continue to hide expired/stale jobs.
