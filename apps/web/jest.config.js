module.exports = {
  testEnvironment: "jsdom",
  transform: {
    "^.+\\.tsx?$": "ts-jest",
    // next-intl/use-intl ship ESM-only; transpile them for Jest.
    "^.+\\.(js|mjs|cjs)$": ["ts-jest", { tsconfig: { allowJs: true } }],
  },
  transformIgnorePatterns: ["node_modules/(?!.*(?:next-intl|use-intl|intl-messageformat|@formatjs))"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  // `setupFiles` runs BEFORE Jest installs the test framework, so the
  // `expect` global does not exist yet — only pre-framework polyfills belong
  // here. `@testing-library/jest-dom` extends `expect` and therefore MUST run
  // in `setupFilesAfterEnv` (root cause of BLK-005).
  setupFiles: ["<rootDir>/src/test-setup.ts"],
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["**/__tests__/**/*.test.{ts,tsx}"],
  testTimeout: 30000,
};
