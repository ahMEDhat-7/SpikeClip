/**
 * dependency-cruiser configuration — SpikeClip architecture rules.
 *
 * Run locally:  pnpm repo-map   (also emits warnings)
 * CI job:       repo-map-check  (warn-only, .github/workflows/ci.yml)
 *
 * Rule source of truth: docs/ARCHITECTURE.md §3 (dependency direction:
 * presentation → application → domain ← infrastructure).
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies make modules harder to test and refactor.",
      from: {},
      to: { circular: true },
    },
    {
      name: "domain-is-pure",
      severity: "error",
      comment:
        "The domain layer must not depend on NestJS, Prisma, Express/BullMQ or any framework module.",
      from: { path: ["^apps/api/src/domain/", "^apps/web/src/domain/", "^packages/shared/src/"] },
      to: { path: ["@nestjs/", "^express", "bullmq", "@prisma/", "typeorm", "mongoose", "^next/"] },
    },
    {
      name: "domain-no-self-infra",
      severity: "error",
      comment:
        "Domain code must not import from the infrastructure layer — use ports (dependency inversion).",
      from: { path: ["^apps/api/src/domain/", "^apps/web/src/domain/"] },
      to: { path: ["apps/api/src/infrastructure/", "apps/web/src/infrastructure/"] },
    },
    {
      name: "api-application-no-presentation",
      severity: "error",
      comment:
        "Application services/use-cases must not import HTTP presentation modules.",
      from: { path: "^apps/api/src/application/" },
      to: { path: "^apps/api/src/presentation/" },
    },
    {
      name: "api-application-no-prisma-direct",
      severity: "error",
      comment:
        "Application service/use-case classes must reach Prisma only through domain repository interfaces. " +
        "NestJS @Module wiring files are the accepted DI registration point and are excluded.",
      from: {
        path: "^apps/api/src/application/",
        pathNot: ["\\.spec\\.ts$", "\\.test\\.ts$", "__tests__/", "\\.module\\.ts$"],
      },
      to: { path: "^apps/api/src/infrastructure/database/(prisma|repositories|edit-document)" },
    },
    {
      name: "no-orphans",
      severity: "warn",
      comment:
        "File is imported by nothing — candidate for deletion (workers/tests/entrypoints may legitimately be uncruised).",
      from: { orphan: true },
      to: {},
    },
  ],
  options: {
    includeOnly: [
      "^apps/api/src/",
      "^apps/web/src/",
      "^packages/shared/src/",
      "^apps/api/prisma/",
    ],
    doNotFollow: { path: ["node_modules", "\\.next", "dist"] },
    enhancedResolveOptions: {
      conditionNames: ["require", "default"],
      mainFields: ["main", "module"],
    },
  },
};
