# InternMatch wording review

Completed 1 December 2026 (Asia/Kuala_Lumpur).

Reviewed the README, deployment instructions, all 12 HTML pages, frontend controllers,
and existing regression/browser tests. No applicable AGENTS.md was found in the
workspace or its parent directories. Database records, scoring rules, routes, IDs,
authentication flows, and styles were not changed.

## Editorial changes

- Replaced exaggerated homepage language with concrete descriptions of job search,
  saved jobs, skill comparisons, and learning suggestions.
- Standardised sentence case and action labels: Create account, Sign in, Sign out,
  Save job, Remove saved job, View details, View skill analysis, Submit application,
  Save changes, and Save posting. Shortened navigation and placeholders for mobile.
- Renamed readiness/precision indicators to profile completeness. Removed the claim
  that adding skills unlocks recommendations, and removed academic project credits
  from normal product copy. Research references in source comments remain internal.
- Clarified required versus preferred skills, self-reported profile skills, missing
  comparison data, suggested learning times, and the unassessed field-of-study component.
- Retained sample-listing and hiring-probability disclosures. Added visible application
  delivery limitations before submission and in success feedback.
- Made registration feedback reflect whether a session was returned. Verification
  and password-reset copy does not assert confirmed email delivery.
- Replaced raw backend messages in registration, applications, administration, saved
  jobs, recommendation loading, and evaluation with contextual retry guidance.
- Clarified empty states and the evaluation button's actual action: loading saved
  synthetic results, not running a live benchmark or independent validation.

## Verification

- `node --test tests/*.test.cjs`: 51 passed, 0 failed. Includes existing unrelated
  vacancy tests without modifying their files. Added registration feedback coverage
  for confirmation settings and backend error masking.
- `node tests/browser-check.cjs`: 12 pages at 1440px and 390px, 24 successful page
  checks with no uncaught errors or page-level horizontal overflow. Mocked SDK;
  not a live-auth or email-delivery test. Updated the fixture and selected a saved
  job explicitly so skill analysis is exercised under its current behaviour.
- `node tests/saved-jobs-browser.cjs`: passed; save/remove persistence, no application
  on save, unavailable listings, failed writes, and recovery from failed initial reads.
- `node tests/ui-acceptance.cjs`: 44 passed in Chrome and Edge at desktop/mobile sizes,
  covering filtering, accessible labels, outage recovery, and keyboard dialog behaviour.
- Inspected rendered desktop/mobile homepage, registration, dashboard, profile/saved
  jobs, skill analysis, and administrator screens. Long mobile navigation labels and
  profile placeholders were shortened. Updated screenshots are in `evidence/browser`.

## Functional and layout issues retained for separate work

1. Applications only insert a database record. There is no employer delivery,
   employer application workflow, or delivery confirmation in these handlers.
   Copy now discloses this; implementation is unchanged.
2. Login does not display the `reason=service` or `reason=account` values supplied by
   protected-page redirects. Verification-link failures and expired-link recovery
   also lack a dedicated status view/resend flow. Wording cannot add these flows.
3. Dashboard profile/skill reads and search/admin skill-catalogue reads do not
   consistently surface loading failures. An outage can resemble incomplete data;
   admin job creation is enabled even after a failed skill-catalogue load.
4. Some application/admin handlers do not catch thrown network failures, so a
   disabled button may remain pending. Returned API errors have improved wording;
   network-control-flow changes remain outside this copy review.
5. The existing homepage preview card overlaps the lower photo-caption line on
   desktop. Narrow administrator tables and long job selectors retain their existing
   internal scrolling/truncation. Styles were preserved as requested.
6. Email delivery and real authenticated deployment journeys were not verified by
   mocked browser tests. Public-deployment verification requires its URL; neither
   repository metadata nor GitHub deployment history supplied one during this review.

Unrelated vacancy import files and scripts were excluded from the changes.
