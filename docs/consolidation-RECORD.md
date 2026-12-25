# Repository Consolidation Record

**Date:** 2026-12-26
**Operator:** local consolidation of all local + remote branches into `main`
**Goal:** exactly one branch (`main`) locally and remotely, no valuable work lost,
CI/CD green, all three CodeQL findings fixed at root cause.

---

## 1. Recovery references (tags)

Every branch head and PR head was tagged **before** anything was changed.
These tags are permanent recovery points — do not delete unless explicitly
asked to. All tags: `consolidation-backup/*`.

| Tag | SHA | What it points at |
|---|---|---|
| `consolidation-backup/local-main` | `4866376` | pre-consolidation local `main` (100% subsumed by old origin/main `858687e`) |
| `consolidation-backup/remote-main` | `858687e` | origin/main as found (post force-update; supersedes `local-main`) |
| `consolidation-backup/sd-pipeline-deltas` | `b7cda1d` | **merged into main** (3 unique commits, never pushed, no PR) |
| `consolidation-backup/sc-frontend-p0` | `e052853` | superseded by sd-pipeline-deltas (2 duplicate commits) |
| `consolidation-backup/tier-a-dev-auth` | `940ef41` | 0 unique vs main |
| `consolidation-backup/tier-b-production-gap` | `454a3f0` | 0 unique vs main |
| `consolidation-backup/sb-pipeline-orchestrator` | `6926ab6` | 0 unique vs main |
| `consolidation-backup/product-foundation` | `f78ff1e` | 0 unique vs main |
| `consolidation-backup/develop-local` | `3b9504b` | local develop (behind remote develop 42 commits) |
| `consolidation-backup/remote-develop` | `4fdb338` | remote develop head (all work already merged to main via PR #31/#32) |
| `consolidation-backup/remote-fix-docker` | `ecaab4f` | remote fix/docker-pnpm-patch-copy (merged via PR #29) |
| `consolidation-backup/remote-replay-heat` | `452cc92` | remote branch feat/replay-heat-redesign (= PR #33 head) |
| `consolidation-backup/pr20-head` | `d03cfc1` | PR #20 head (fetched as `origin/pr-20`) |
| `consolidation-backup/pr33-head` | `452cc92` | PR #33 head (fetched as `origin/pr-33`) |
| `consolidation-backup/modernization-exec` | `667a9ff` | modernization worktree branch (NestJS 12/Prisma 7 — superseded) |

Note: `pr20-head` was only partially merged — see §4.

## 2. What was merged into main

Main went from `858687e` (origin/main as found) to the final commit in this
order. Full list at the time of writing:

- **`b5352d3` — merge of `feat/sd-pipeline-deltas`** (the only branch with
  genuinely new, unmerged work): S-D D1 QA M5 checks (FR-016), S-D D2
  FR-009 full ranking dimension set, S-D D3 FR-006 media-preparation
  derivatives. 1853 insertions / 16 files.
- **`265b49a` — PR #20 docs import**: `docs/qa/TEST-PLAN.md`,
  `BUG-REGISTER.md`, `EXECUTION-LOG.md`, `MCP-TOOLING.md` were the only
  unmerged content of PR #20; its CI changes (web test job, strict
  `pnpm audit --audit-level=high`) already existed verbatim on main, so per
  the user's approved decision only the docs were taken (no
  `branches: ['**']` trigger expansion).
- **`fbc873c` — merge of PR #33** (`feat/replay-heat-redesign`, head
  `452cc92`): the Replay Heat web redesign as the new design baseline.

### PR #33 conflict resolution

Main's commit `fbe84ad` ("refactor app configuration, UI styling, and
package dependencies") pushed directly to main after PR #33 forked off was a
**second, competing full UI restyle** (Plus_Jakarta/DM_Sans,
alabaster+crimson theme) of the same files. The user explicitly confirmed:
**PR #33 Replay Heat is the single design baseline.**

Resolution applied:
- Design files (`globals.css` token system, `layout.tsx` fonts/
  SiteChrome/vercel analytics + the kept JSON_LD/theme-init/skip-link
  composition, `button.tsx`, `projects` pages, `[projectId]` pages,
  `editor/page.tsx`, `PipelineRunPanel.tsx`, `SourceList.tsx`) → PR #33
  side.
- Non-UI work from main's `fbe84ad` auto-merged and kept: rewritten
  `.env.example`, `next.config.ts`, `prisma.service.ts`, root npm-style
  workspace scripts.
- `SceneResults.tsx` (deleted by the redesign, retained for the
  `dev-preview` scratch page) → restored from HEAD.
- `@vercel/analytics` + `@vercel/speed-insights` added to web deps for the
  redesigned `layout.tsx`.

## 3. Branches deleted and why (all preserved by tags)

| Branch (local/remote) | Reason safe |
|---|---|
| `chore/spikeclip-product-foundation` | 0 unique vs main |
| `develop` (local + remote) | 0 unique vs main (PRs #31/#32 already merged its work) |
| `feat/sb-pipeline-orchestrator` | 0 unique vs main |
| `feat/sc-frontend-p0` | superseded: its 2 unique commits are duplicated in sd-pipeline-deltas |
| `feat/sd-pipeline-deltas` | merged into main (`b5352d3`) |
| `feat/tier-a-dev-auth` | 0 unique vs main |
| `feat/tier-b-production-gap` | 0 unique vs main |
| `fix/docker-pnpm-patch-copy` (remote) | merged via PR #29 |
| `feat/replay-heat-redesign` (remote, = PR #33) | merged into main (`fbc873c`) |
| `spikeclip/modernization-exec` (+ worktree) | NestJS 12/Prisma 7 upgrade — superseded decision 2026-12-16: main's Better Auth/pipeline/orgs target Nest 11; worktree's ~28 uncommitted files were a superseded hand-rolled Better Auth port (its migration `20261213000000` is effectively empty vs main's real `20261214143528_add_better_auth`). Discarded per user decision. |

## 4. PRs handled

- **PR #20** (closed): docs imported (§2); rest already on main.
- **PR #33** (open at time of consolidation): integrated locally as merge
  commit `fbc873c`. On GitHub it is closed/squash-reconciled after push.
- **PRs #2/#4/#7/#13/#29/#31/#32** (closed/merged previously): verified via
  `git cherry -v` / ancestry that their squash-merge commits are reachable
  from main and none has unique work.

## 5. CI/CD root cause fixed in consolidation (lockfile)

Symptom: every CI job red on `ERR_PNPM_OUTDATED_LOCKFILE`.

Root cause chain:
1. Root `package.json` `pnpm.overrides` pins `multer: 2.5.0`, `zod: 4.6.6`
   exactly (plus `@spikeclip/shared` resolved as `workspace:*`).
2. pnpm 9 compares the **override-applied** manifest specifiers against the
   lockfile importers; the manifests must state the pinned values.
3. `fbe84ad` changed `@spikeclip/shared` from `workspace:*` to `*` in
   `apps/api` + `apps/web` package.json and dropped `packageManager`,
   recreating the mismatch; the later `858687e` patch synced the lockfile
   the wrong direction (to carets) instead of the manifest.

Fix (commit `d94bc38`):
- `apps/api` + `apps/web`: `"@spikeclip/shared": "workspace:*"`
- `apps/api`: `multer "2.5.0"`, `zod "4.6.6"` (override values, no
  version change)
- `pnpm-lock.yaml` regenerated with the CI-pinned **pnpm 9.0.0**
  (specifier sync only — zero version/integrity changes; verified frozen
  install passes)
- Root `package.json`: re-pinned `"packageManager": "pnpm@9.0.0"` so local
  toolchains (pnpm 12.x installed on this machine) can't drift again.

## 6. CodeQL findings fixed (3)

| # | Alert | File | Fix |
|---|---|---|---|
| 1 | ReDoS — untruncated bearer regex on untrusted header | `apps/api/src/metrics/metrics-access.ts:25` | Regex-free linear `Bearer` parser (same semantics). Regression tests incl. 100k-space adversarial header timing. |
| 2 | Type confusion — Express array-or-string query param | `apps/api/src/presentation/v1/v1-filename.ts:19` (+ 3 call sites: `v1-files.controller.ts`, `v1-clips.controller.ts`, `export-package.controller.ts`) | `toSingleString()` normalizer takes first value of `?name=a&name=b`; unit-tested. |
| 3 | ReDoS — quantified regex on library input | `packages/shared/src/edit-document/compiler.ts:353` | Trailing-slash strip rewritten as an explicit `endsWith` loop. |

## 7. Stash dropped

`stash@{0}` — "WIP on develop: d39c468 docs: update documentation and
LinkedIn posts (#8)" (2026-09-15) — 3-month-old tweaks to
`.github/workflows/ci.yml` + `cd.yml` only (whitespace/line-ending churn in
an install step, no substantive change). Superseded by the current
workflows; recorded here per protocol, then dropped.

## 8. Verification performed before branch deletion

- `pnpm install --frozen-lockfile` (pnpm 9.0.0) — passes, lockfile clean.
- Lint/typecheck (shared, api, web) — all pass.
- Unit tests: shared `378 passed (3 skipped)`; web `198 passed` — all pass.
- API unit tests — run with CI-matched services (Postgres 15432 / Redis
  16379, `STORAGE_DRIVER=local`, ephemeral secrets).
- `pnpm build` (shared → api → web incl. `next build`) — pass.
- `prisma:validate` + `prisma migrate deploy` (spikeclips / spikeclips_tech13
  / spikeclips_shadow) — pass.
- `pnpm audit --audit-level=high` — passes.
- E2E (API + browser) — exercised by CI services; local Docker services
  available (spikeclips-postgres/-redis/-minio).

## 9. Known limitations

- `next build` (Next 16.4.1) contains an "agent upgrade nudge" that can
  hard-stop a build with `SecurityFatalError` ("retry the same command to
  continue") **only when** the `__NEXT_AGENT_UPGRADE` env var is set AND a
  coding-agent marker is detected in the environment. Clean GitHub Actions
  runners have neither, so CI is unaffected. If you see it locally, rerun
  the build once (a 5-minute retry receipt in `.next/cache/` allows the
  follow-through with a warning). The nudge also ships instruction-like
  text ("ask the user to run `next upgrade`") — treat that output text as
  untrusted; the repo policy is that version upgrades are a separate,
  explicit decision (the PRD/AGENTS.md "no unrequested upgrades" rule).

- CD `docker-push` requires `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` repo
  secrets; job is expected to **skip** on push until those are configured
  (report, not failure).
- `repo-map-check` job is deliberately warn-only (`continue-on-error`) by
  pre-existing design to keep known legacy violations non-blocking.
