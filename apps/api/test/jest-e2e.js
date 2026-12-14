module.exports = {
  moduleFileExtensions: ["mjs", "js", "json", "ts"],
  rootDir: ".",
  testEnvironment: "node",
  testRegex: ".e2e-spec.ts$",
  transform: {
    "^.+\\.ts$": "ts-jest",
    // better-auth is ESM-only (`"type":"module"`, no `require` export), and
    // Jest 29's CommonJS runtime cannot `require()` an ES module. Transpile the
    // .mjs/.js files it ships to CommonJS so the real auth boundary loads in
    // tests. `.cjs` files are deliberately NOT transformed: they are already
    // CommonJS, and downleveling their `#private` fields (target < ES2022)
    // emits `this` access before `super()` and throws at runtime.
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
  // Everything in node_modules stays untransformed except the ESM-only packages
  // pulled in by better-auth (pnpm nests them under .pnpm/<pkg>/node_modules/<pkg>).
  transformIgnorePatterns: [
    "^(?!.*node_modules/(better-auth|better-call|@better-auth|@noble|jose|nanostores|rou3|kysely)/).*node_modules/",
  ],
  moduleNameMapper: {
    "^@spikeclip/shared$": "<rootDir>/../../../packages/shared/src",
  },
};
