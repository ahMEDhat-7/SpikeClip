# SpikeClip — QA Finding and Bug Register

**Target:** `feat/tier-c-production-readiness`  
**Audit branch:** `qa/tier-c-full-audit`  
**Target commit at audit start:** `601f6b4b7f223402384c956d0f7b415a6fa9ca65`  
**Last updated:** 2026-12-17  
**Important:** This register separates verified process/coverage gaps from runtime defects. A code-level suspicion is not a confirmed bug until reproduced.

## Summary

| Category | Count |
|---|---:|
| Verified CI / QA coverage gaps | 6 |
| Verified branch integration risk | 1 |
| Runtime defects reproduced in this audit | 0 |
| Runtime defects pending execution | Not yet assessed |

## Findings

### QA-001 — CI did not run for the requested feature branch

- **State:** Fix committed to audit branch; workflow execution pending
- **Severity:** P1 (verification gap)
- **Area:** `.github/workflows/ci.yml`
- **Evidence:** Push trigger lists only `main` and `develop`; pull-request trigger targets only `main` and `develop`. No workflow run was returned for `feat/tier-c-production-readiness` at audit start.
- **Impact:** Commits on this feature branch can change without the repository's CI workflow executing. A PR targeting another base branch also does not match the current PR trigger.
- **Expected:** CI should run on all supported development branches and pull requests targeting supported release branches.
- **Remediation committed:** Push triggers now include `feat/**` and `qa/**`; pull-request trigger targets all branches. Commit: `df2b2a2a9e892cc548aa9ad0193c778631dae684`.
- **Verification:** Push a harmless QA commit to the audit branch and confirm a run starts; inspect every job result.

### QA-002 — Web Jest suite was not explicitly run in the CI test job

- **State:** Fix committed to audit branch; workflow execution pending
- **Severity:** P1 (test coverage gap)
- **Area:** `.github/workflows/ci.yml`, `apps/web/package.json`
- **Evidence:** CI test job invokes shared and API Jest commands. It does not invoke `pnpm --filter @spikeclip/web test` or root `pnpm test`. The web workspace defines a Jest test script and contains frontend tests.
- **Impact:** Frontend unit/integration regressions may not be caught by CI even though the web workspace is type-checked/built elsewhere.
- **Expected:** Web Jest tests run in CI with retained failure output and an appropriate coverage policy.
- **Remediation committed:** Added an explicit web Jest coverage step to the CI unit-test job. Commit: `df2b2a2a9e892cc548aa9ad0193c778631dae684`.
- **Verification:** Confirm CI reports the web suite and fails on a deliberately failing isolated test in a temporary test branch.

### QA-003 — Dependency audit was non-blocking even for high-severity findings

- **State:** CI fix verified; security gate now correctly fails on current dependency findings
- **Severity:** P1 (security gate gap)
- **Area:** `.github/workflows/ci.yml`
- **Evidence:** Security job executes `pnpm audit --audit-level=high || true`.
- **Impact:** The command's non-zero exit is ignored; known high/critical dependency vulnerabilities cannot fail the workflow.
- **Expected:** High/critical findings fail the security gate, with documented exceptions and expiry dates.
- **Remediation committed:** Removed unconditional `|| true`; high-severity audit findings now return a failing CI exit code. Commit: `df2b2a2a9e892cc548aa9ad0193c778631dae684`.
- **Verification:** Verified on both push run #140 and PR run #141: `pnpm audit --audit-level=high` exits 1 and blocks the workflow. The audit reported 108 vulnerabilities (7 low, 56 moderate, 34 high, 11 critical).

### QA-008 — Dependency tree contains 45 high/critical vulnerability findings

- **State:** Confirmed by GitHub Actions security audit; remediation not yet started
- **Severity:** P0 (security release blocker until triaged)
- **Area:** Root lockfile and transitive dependencies across API/web workspaces
- **Evidence:** CI run #140 (push) and #141 (pull request), security audit job, on 2026-12-17. `pnpm audit --audit-level=high` exited 1 and reported 108 total findings: 11 critical, 34 high, 56 moderate and 7 low. The advisory output includes critical findings affecting dependency chains containing Next.js, Sentry, Handlebars and other packages; high findings include `effect`, `ws` and `cross-spawn`. Some findings are transitive and appear through multiple dependency paths, so do not equate advisory count with unique exploitable flaws.
- **Impact:** Known vulnerable dependency versions are present in the resolved dependency tree. Actual exploitability depends on the affected version, code path, configuration and exposure; this audit alone does not prove a reachable exploit.
- **Expected:** Every high/critical advisory is mapped to its resolved package/version, direct/transitive parent, affected workspace and reachability; patched versions are applied where compatible; documented exceptions have compensating controls and expiry dates.
- **Proposed remediation:** Generate a full machine-readable audit report; use `pnpm why` for each critical/high package; upgrade direct dependencies and/or use narrowly scoped pnpm overrides only after compatibility checks; rerun unit, API E2E, web, build and audit jobs. Do not blindly run `pnpm audit --fix` or blanket-upgrade the lockfile.
- **Verification:** Both workflow runs fail only at the security audit job; unit tests, Prisma validation, lint/type-check and architecture checks pass. Re-run audit after remediation and require zero critical/high findings or explicit approved exceptions.

### QA-004 — Architecture/dependency gate is warning-only

- **State:** Reproduced by workflow inspection
- **Severity:** P2 (maintainability gate gap)
- **Area:** `.github/workflows/ci.yml`, `.dependency-cruiser.cjs`
- **Evidence:** `repo-map-check` has `continue-on-error: true`; dependency-cruiser failures are converted to a warning.
- **Impact:** Circular imports and layering violations do not block merges.
- **Expected:** Known baseline violations are tracked; new violations fail CI, then the entire gate becomes blocking after cleanup.
- **Proposed remediation:** Establish a checked-in baseline/allowlist and fail on new violations; remove `continue-on-error` once baseline is clean.
- **Verification:** Add a temporary forbidden dependency in a test branch and verify the gate fails.

### QA-005 — Fully populated Studio/editor workflows remain unverified

- **State:** Existing audit reports an environment/data blocker
- **Severity:** P1 (critical journey verification gap)
- **Area:** `apps/web/docs/frontend-quality-audit/AUDIT-REPORT.md`, `ISSUES-AND-FIXES.md`
- **Evidence:** Existing frontend audit states that Studio/editor full populated states could not be exercised because processed media was unavailable; the editor showed its empty state.
- **Impact:** Empty/loading states do not prove timeline editing, render initiation, progress, cancellation, QA, export and recovery work together.
- **Expected:** A controlled fixture completes the full authenticated media-to-export journey in browser/API E2E tests.
- **Proposed remediation:** Create deterministic test media and a repeatable test pipeline fixture; exercise populated states and preserve screenshots/traces/reports.
- **Verification:** Run the complete journey with a real test account and disposable services; retain redacted evidence.

### QA-006 — Repository audit document is stale relative to the target branch

- **State:** Reproduced by source/metadata inspection
- **Severity:** P2 (documentation and change-control gap)
- **Area:** `docs/audit/REPOSITORY-AUDIT.md`
- **Evidence:** The audit identifies itself as audited at `develop @ 454a3f0` and lists 10 migrations through `audit_events`. The target branch contains a subsequent retention-record migration, making the branch's migration inventory at least 11. The target branch also adds/changes Tier C modules and workflows after the audit baseline.
- **Impact:** Reviewers may rely on outdated architecture, migration and readiness assumptions.
- **Expected:** The audit is refreshed against the exact target HEAD, including all migrations, services, workers, tests, security boundaries and deployment behavior.
- **Proposed remediation:** Update the repository audit after executing the test plan; cite exact paths and distinguish code-verified behavior from planned behavior.
- **Verification:** Compare every audit inventory section against the branch tree and source.

### QA-007 — Target branch has diverged from main

- **State:** Reproduced by GitHub compare metadata
- **Severity:** P2 (integration risk; not a runtime bug)
- **Area:** Git history / merge readiness
- **Evidence:** At audit start, target was 22 commits ahead and 2 commits behind `main`; compare status was `diverged`.
- **Impact:** Merge conflicts or behavior changes from the two main-only commits may invalidate tests run against the target branch alone.
- **Expected:** Review the two incoming commits, resolve conflicts on an integration branch, and rerun all affected suites against the merge result.
- **Proposed remediation:** Do not force-push or merge blindly. Create a merge/rebase validation branch after reviewing the exact incoming commits.
- **Verification:** Compare the two commits, integrate with an explicit strategy, and run the full regression suite.

## Runtime defect log

No application-runtime defect has been reproduced in this audit yet. The remote repository inspection cannot execute the project, its containers, browser, external providers or real media pipeline. Runtime findings will be added below only with a reproduction path and evidence.

| ID | Severity | Component | Reproduction | Expected | Actual | Evidence | Fix commit | Regression |
|---|---|---|---|---|---|---|---|---|
| — | — | — | No runtime execution yet | — | — | — | — | — |

## Required evidence for every new runtime finding

- Stable ID, date, target commit and environment.
- Severity and affected requirement/user journey.
- Exact steps, input fixture and expected/actual result.
- Redacted logs, stack trace, screenshot, trace or test report.
- Root cause supported by source inspection.
- Fix commit and files changed.
- Focused regression test and broader regression results.
- Any migration, security or operational implications.

## Closure policy

A finding is closed only when the fix is committed, the reproducer fails before/ passes after the fix, relevant regression suites pass, and evidence is attached. If the environment cannot verify it, leave it open and identify the missing prerequisite.
