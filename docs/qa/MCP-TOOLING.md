# QA Tooling — MCP and Local Test Utilities

## MCP servers already available in the SpikeClip development setup

The project workspace's existing OpenCode configuration records these local servers:

| Server | Existing command | QA use |
|---|---|---|
| Playwright | `npx @playwright/mcp@latest` | Real browser journeys, viewport changes, form interactions, screenshots and console inspection |
| Chrome DevTools | `chrome-devtools-mcp@latest` | Browser console/network diagnostics, performance traces and runtime inspection |
| Filesystem | `@modelcontextprotocol/server-filesystem` | Read/write repository files within the configured scope |
| GitHub | Connected GitHub MCP integration | Branch, commit, file, PR, workflow and review operations |

Do not install duplicate Playwright or Chrome DevTools servers. The repository already has Playwright test configuration and browser E2E tests.

## Recommended least-privilege configuration

- Restrict the filesystem server to the SpikeClip checkout, not the entire filesystem root. The previous global configuration exposed `/`; narrow that scope before using an autonomous coding agent.
- Keep Playwright and Chrome DevTools local to the development machine and use test-only accounts/data.
- Keep GitHub write access limited to the working branch and PR workflow. Never give an agent production deployment credentials for routine QA.
- Use a dedicated disposable Postgres database and MinIO bucket for test data.

## Optional additions

### PostgreSQL inspection MCP

Useful only if an agent needs interactive schema/query diagnosis while running integration tests. Connect it to a disposable test database with a read-only role by default. Do not connect an agent to production. Prisma migrations, repository tests and `psql` remain the authoritative ways to verify schema changes and data integrity.

### Docker/container inspection MCP

Potentially useful for inspecting service health, logs and container lifecycle in a local Compose environment. Docker CLI/Compose is sufficient for deterministic test setup; an MCP wrapper is optional, not a prerequisite.

### Redis MCP

Not recommended as a first addition. Use BullMQ integration tests and `redis-cli` against disposable Redis. Direct Redis mutation from an agent can invalidate test state and make failures nondeterministic.

## Why no additional local MCP server was installed in this audit

The current session can use the connected GitHub integration, but it cannot edit the developer machine's `~/.config/opencode/opencode.jsonc`, install npm packages there, start local Docker services, or access a local browser session. The existing Playwright/Chrome DevTools/filesystem setup is known from the project workspace notes, but those local MCP endpoints are not exposed as callable tools in this GitHub-connected session.

Do not claim a local MCP installation or browser run until it has been performed and verified on the developer machine. The next local execution phase should use the already configured Playwright and Chrome DevTools servers first; add database/container MCP servers only if a concrete debugging need remains.
