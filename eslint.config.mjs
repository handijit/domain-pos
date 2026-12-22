import { library, patterns } from "@handijitcom/config/eslint";

// One layer per entry (section 21): where its code runs decides what it may import, and
// scripts/verify-build.mjs checks the same on the built files. An entry reaches another only by
// its published name, so a program that loads several holds one copy of each.
const otherEntries = (own) => ({
  group: [
    ...["shared", "sqlite", "testing", "types"]
      .filter((entry) => entry !== own)
      .flatMap((entry) => [`../${entry}/*`, `../../${entry}/*`]),
    "../index",
    "../../index",
    `@handijitcom/domain-pos/${own}`,
  ],
  message:
    "Import another entry by its published name: @handijitcom/domain-pos or @handijitcom/domain-pos/<entry>.",
});

const NO_ELECTRON = {
  ...patterns.electron,
  message:
    "The package never imports Electron: the program opens the file and passes the connection in.",
};

export default [
  ...library({
    rootDir: import.meta.dirname,
    layers: {
      // The pure entry loads in every process: main, the data process, a preload and a page.
      index: {
        environment: "shared",
        files: ["lib/index.ts", "lib/shared/**/*.ts", "lib/types/**/*.ts"],
        zod: "forbid",
        restrict: [
          {
            group: ["@handijitcom/domain-pos", "@handijitcom/domain-pos/*"],
            message:
              "The pure entry stands alone; it depends on no other entry.",
          },
          NO_ELECTRON,
        ],
      },
      // The data process (Electron's utility process, or Node in a test): node:sqlite.
      sqlite: {
        environment: "main",
        zod: "forbid",
        restrict: [otherEntries("sqlite"), NO_ELECTRON],
      },
      // Tests of a program or a package that builds on the flows.
      testing: {
        environment: "main",
        zod: "forbid",
        restrict: [otherEntries("testing"), NO_ELECTRON],
      },
    },
  }),
  {
    files: ["scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
];
