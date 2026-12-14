/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ["mjs", "js", "json", "ts"],
  rootDir: "src",
  testRegex: ".*\\.spec\\.ts$",
  transform: {
    "^.+\\.ts$": "ts-jest",
    // better-auth is ESM-only (`"type":"module"`, no `require` export) and
    // Jest 29's CommonJS runtime cannot `require()` an ES module, so its
    // .mjs/.js output is transpiled to CommonJS. `.cjs` is left untouched
    // (see test/jest-e2e.js for why) and target must stay >= ES2022 so
    // `#private` fields are not downlevelled.
    "^.+\\.m?js$": [
      "ts-jest",
      {
        tsconfig: {
          allowJs: true,
          module: "commonjs",
          moduleResolution: "node",
          target: "ES2022",
          esModuleInterop: true,
        },
        isolatedModules: true,
      },
    ],
  },
  transformIgnorePatterns: [
    "^(?!.*node_modules/(better-auth|better-call|@better-auth|@noble|jose|nanostores|rou3|kysely)/).*node_modules/",
  ],
  collectCoverageFrom: ["**/*.(t|j)s"],
  coverageDirectory: "../coverage",
  testEnvironment: "node",
  moduleNameMapper: {
    "^@spikeclip/shared$": "<rootDir>/../../../packages/shared/src",
  },
};
