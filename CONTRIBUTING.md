# Contributing to SpikeClip

Thanks for contributing. This guide describes the repository workflow and engineering conventions.

## Engineering standards

The authoritative standards are:
- [Master Engineering Roadmap](docs/MASTER-ENGINEERING-ROADMAP.md)
- [Engineering Standards](docs/ENGINEERING-STANDARDS.md)
- [Backend Readiness Matrix](docs/BACKEND-READINESS-MATRIX.md)
- [Production Readiness](docs/PRODUCTION-READINESS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Pipeline Specification](docs/PIPELINE-SPECIFICATION.md)

Key rules:
- TypeScript strict mode; do not introduce any.
- Clean Architecture dependency direction: Presentation → Application → Domain; Infrastructure implements inner-layer interfaces.
- Validate HTTP, environment, queue, provider, AI, upload, and editing inputs at runtime.
- Keep controllers thin and business invariants in domain/application logic.
- Enforce ownership and tenant authorization server-side.
- Workers must be idempotent, bounded, recoverable, observable, and clean up temporary resources.
- Never fabricate provider data or process unauthorized/incomplete media.
- Use comments for non-obvious rationale and constraints; avoid comments that merely restate code.
- Follow existing workspace conventions and avoid unnecessary style churn.

## Pull requests

The repository uses a main-centered pull-request workflow. Create a short-lived feature/fix/docs branch from the latest main, then open a PR targeting main. Do not assume a develop branch exists.

```bash
git checkout main
git pull --ff-only
git checkout -b feat/short-description
```

Before opening a PR:
1. Inspect affected package scripts and run relevant format/lint/typecheck/test/build commands.
2. Add regression tests for behavior and failure paths.
3. Validate Prisma schema/migrations when applicable.
4. Review the complete diff, including security and data-loss risks.
5. Update documentation and readiness status with evidence.

PR requirements:
- Explain user/business impact and implementation approach.
- Document migrations, security/authorization implications, and operational effects.
- List tests and checks actually run.
- State external verification limitations and remaining risks.
- Keep changes cohesive and reviewable.
- Do not merge until all required CI/security checks pass.
- Verify the merged commit on main.

## Commit conventions

| Prefix | Usage |
|---|---|
| feat: | Feature |
| fix: | Bug fix |
| chore: | Maintenance/configuration |
| docs: | Documentation |
| refactor: | Behavior-preserving restructuring |
| test: | Tests |
| style: | Formatting-only |
| ci: | CI/CD |

## Development setup

```bash
git clone https://github.com/ahMEDhat-7/SpikeClip.git
cd SpikeClip
pnpm install --frozen-lockfile
./scripts/dev.sh
```

Use the repository's current .env.example and local runbook for environment configuration. Never commit secrets or production credentials.

## Tests

Inspect package scripts before running commands. Typical workspace commands include:

```bash
pnpm lint
pnpm test
pnpm --filter @spikeclip/shared test
pnpm --filter @spikeclip/api test
pnpm --filter @spikeclip/api test:e2e
```

Not every package necessarily exposes every script; use the actual package manifest as the source of truth.

## Repository layout

- apps/api: NestJS backend, domain/application/infrastructure/presentation.
- apps/web: Next.js frontend.
- packages/shared: shared contracts and deterministic algorithms.
- docs: product, architecture, pipeline, standards, readiness, and operations.
- deploy, docker, scripts: deployment and infrastructure tooling.
