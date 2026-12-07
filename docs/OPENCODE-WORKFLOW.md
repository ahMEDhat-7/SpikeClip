# OpenCode CLI Workflow for SpikeClip

## 1. Goals

Use OpenCode as a model-agnostic engineering agent. The project must not hardcode HY4 or Big Pickle into core project instructions. The user may switch models per session or task.

OpenCode currently supports project instructions, custom agents, skills and slash commands. Confirm exact behavior against the installed CLI version before relying on configuration examples.

## 2. Model selection

The OpenCode Console model catalog has documented identifiers for:
- Big Pickle: `big-pickle`
- Hy4 Flash Free: `hy4-flash-free`

Provider-qualified IDs may be shown as `opencode/big-pickle` and `opencode/hy4-flash-free`, but always confirm exact IDs in `/models` for the configured provider and account. Catalog availability and names can change.

Recommended workflow:
- Keep `model` unset in project `opencode.jsonc`.
- Use `/models` to choose model interactively.
- Use `opencode run --model <provider/model> "..."` for one-off tasks after verifying the ID.
- Avoid agent-specific model pins unless a repeatable benchmark justifies them.
- Do not assume one model is always better; evaluate task outcomes.

## 3. Project configuration

Recommended locations:
- `AGENTS.md` — concise project rules and verification commands.
- `.opencode/agents/` — specialized agent roles.
- `.opencode/skills/<skill-id>/SKILL.md` — reusable domain workflows.
- `.opencode/commands/<name>.md` — repeatable slash commands.
- `opencode.jsonc` — schema, instructions and permissions.

Do not overwrite the repository's existing `AGENTS.md` without merging. This package provides a proposed baseline.

## 4. Agent roles

- `architect`: read-first architecture and migration plans.
- `implementer`: focused implementation from an approved spec.
- `reviewer`: read-only review and regression analysis.
- `qa`: test strategy and verification.
- `product-designer`: UI/UX specification and Figma handoff.

## 5. Skills

Recommended project-specific skills:
- `spikeclip-domain-model`
- `spikeclip-pipeline-stage`
- `spikeclip-ai-analysis`
- `spikeclip-video-rendering`
- `spikeclip-better-auth`
- `spikeclip-api-contracts`
- `spikeclip-testing`
- `spikeclip-ui-ux`
- `spikeclip-security-review`

Each skill should contain concise instructions and links to relevant docs. Avoid copying the entire PRD into every skill.

## 6. Commands

Suggested slash commands:
- `/audit-repo` — inspect repository and create audit report.
- `/plan-feature <name>` — read PRD and produce an implementation plan only.
- `/spec-feature <name>` — create implementation-ready spec and acceptance criteria.
- `/implement <spec-path>` — implement approved spec in small slices.
- `/review-diff` — review current diff for bugs/security/regressions.
- `/verify` — run relevant checks and summarize evidence.
- `/update-docs <area>` — reconcile docs with implemented behavior.
- `/design-review <screen>` — audit UI against Figma spec and accessibility.

## 7. Standard development loop

1. Select model with `/models`.
2. Start in Plan mode for repository exploration and architecture decisions.
3. Ask the agent to read the relevant PRD/spec and existing code.
4. Produce a plan with affected files, migrations, tests, risks and rollback.
5. Review and approve plan.
6. Switch to Build mode only for implementation.
7. Implement one vertical slice.
8. Run focused tests and typecheck.
9. Run reviewer agent.
10. Update docs and acceptance status.
11. Inspect git diff and commit intentionally.

## 8. Model interchangeability guardrails

- Keep prompts and skills provider-neutral.
- Avoid provider-specific syntax unless isolated in an adapter.
- Use explicit schemas and deterministic tests.
- Require evidence from repository files, not guessed implementation.
- Ask agents to state uncertainty.
- Require a summary of changed files and tests.
- Do not ask two models to edit the same files concurrently.
- Parallelize read-only research/review; serialize conflicting edits.
- Use a second model for independent review only after implementation is stable.

## 9. First OpenCode prompt

```text
Read AGENTS.md, README.md, docs/PRD.md, docs/REPOSITORY-BASELINE.md,
docs/PIPELINE-SPECIFICATION.md, docs/ARCHITECTURE.md and docs/ROADMAP.md.

Do not modify application code yet.

Perform a repository audit against the PRD. Inspect the actual source code,
package manifests, Prisma schema/migrations, queues, auth, editor, rendering,
storage, tests and deployment files.

Create docs/audit/REPOSITORY-AUDIT.md with:
- what exists and is verified,
- what is partially implemented,
- what is planned but absent,
- contradictions with this PRD,
- migration risks,
- files/modules affected,
- recommended implementation order,
- open questions.

Do not invent code paths or claim a feature exists based only on README.
Do not overwrite existing documentation. End with a concise gap analysis.
```

## 10. Second prompt

```text
Using the approved repository audit, produce implementation-ready specifications
for Phase 1 only. Include domain changes, Better Auth integration approach,
migration plan, API contracts, database migrations, authorization matrix,
tests, rollback strategy and UI states. Do not implement until the plan is
reviewed and approved.
```
