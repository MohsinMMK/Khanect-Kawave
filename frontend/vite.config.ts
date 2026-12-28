import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import { defineConfig } from "vite-plus"
import { contentPolicy } from "./qa/content-policy.ts"

const apiProxyTarget =
  process.env.KHANECT_API_PROXY_TARGET ?? "http://127.0.0.1:8080"

// Since 4.5 the icon package's main entry is one file with every icon, which
// cannot be split: icons used only on lazy screens would all load at start-up.
// Production builds read its one-file-per-icon entry instead. Development and
// tests keep the single file, which loads faster there.
const splitIcons = {
  name: "kawave:split-icons",
  apply: "build" as const,
  config: () => ({
    resolve: {
      alias: [
        {
          find: /^@hugeicons\/core-free-icons$/,
          replacement: path.resolve(
            import.meta.dirname,
            "node_modules/@hugeicons/core-free-icons/dist/esm/index.barrel.js"
          ),
        },
      ],
    },
  }),
}

// https://vite.dev/config/
export default defineConfig({
  lint: {
    plugins: ["oxc", "typescript", "unicorn", "react"],
    categories: {
      correctness: "warn",
    },
    env: {
      builtin: true,
    },
    ignorePatterns: ["dist", "src/routeTree.gen.ts"],
    overrides: [
      {
        files: ["**/*.{ts,tsx}"],
        rules: {
          "constructor-super": "error",
          "for-direction": "error",
          "getter-return": "error",
          "no-async-promise-executor": "error",
          "no-case-declarations": "error",
          "no-class-assign": "error",
          "no-compare-neg-zero": "error",
          "no-cond-assign": "error",
          "no-const-assign": "error",
          "no-constant-binary-expression": "error",
          "no-constant-condition": "error",
          "no-control-regex": "error",
          "no-debugger": "error",
          "no-delete-var": "error",
          "no-dupe-class-members": "error",
          "no-dupe-else-if": "error",
          "no-dupe-keys": "error",
          "no-duplicate-case": "error",
          "no-empty": "error",
          "no-empty-character-class": "error",
          "no-empty-pattern": "error",
          "no-empty-static-block": "error",
          "no-ex-assign": "error",
          "no-extra-boolean-cast": "error",
          "no-fallthrough": "error",
          "no-func-assign": "error",
          "no-global-assign": "error",
          "no-import-assign": "error",
          "no-invalid-regexp": "error",
          "no-irregular-whitespace": "error",
          "no-loss-of-precision": "error",
          "no-misleading-character-class": "error",
          "no-new-native-nonconstructor": "error",
          "no-nonoctal-decimal-escape": "error",
          "no-obj-calls": "error",
          "no-prototype-builtins": "error",
          "no-redeclare": "error",
          "no-regex-spaces": "error",
          "no-self-assign": "error",
          "no-setter-return": "error",
          "no-shadow-restricted-names": "error",
          "no-sparse-arrays": "error",
          "no-this-before-super": "error",
          "no-unassigned-vars": "error",
          "no-undef": "error",
          "no-unexpected-multiline": "error",
          "no-unreachable": "error",
          "no-unsafe-finally": "error",
          "no-unsafe-negation": "error",
          "no-unsafe-optional-chaining": "error",
          "no-unused-labels": "error",
          "no-unused-private-class-members": "error",
          "no-unused-vars": "error",
          "no-useless-assignment": "error",
          "no-useless-backreference": "error",
          "no-useless-catch": "error",
          "no-useless-escape": "error",
          "no-with": "error",
          "preserve-caught-error": "error",
          "require-yield": "error",
          "use-isnan": "error",
          "valid-typeof": "error",
          "no-array-constructor": "error",
          "no-unused-expressions": "error",
          "typescript/ban-ts-comment": "error",
          "typescript/no-duplicate-enum-values": "error",
          "typescript/no-empty-object-type": "error",
          "typescript/no-explicit-any": "error",
          "typescript/no-extra-non-null-assertion": "error",
          "typescript/no-misused-new": "error",
          "typescript/no-namespace": "error",
          "typescript/no-non-null-asserted-optional-chain": "error",
          "typescript/no-require-imports": "error",
          "typescript/no-this-alias": "error",
          "typescript/no-unnecessary-type-constraint": "error",
          "typescript/no-unsafe-declaration-merging": "error",
          "typescript/no-unsafe-function-type": "error",
          "typescript/no-wrapper-object-types": "error",
          "typescript/prefer-as-const": "error",
          "typescript/prefer-namespace-keyword": "error",
          "typescript/triple-slash-reference": "error",
          "react/rules-of-hooks": "error",
          "react/exhaustive-deps": "warn",
          // oxlint 1.91 (vite-plus 1.5.0) widened this rule to flag local
          // cancellation flags reassigned in effect cleanups and calls to
          // hoisted functions, none of which touch React state. Back on once
          // it narrows again (docs/status.md, DEP-1).
          "react/immutability": "off",
          "react/only-export-components": [
            "error",
            {
              allowConstantExport: true,
              allowExportNames: [
                "useTheme",
                "Route",
                "useDirectionSetting",
                "useAuth",
                "useOptionalAuthUser",
              ],
            },
          ],
        },
        env: {
          browser: true,
        },
      },
      {
        files: ["src/routes/**/*.{ts,tsx}", "src/components/ui/**/*.{ts,tsx}"],
        rules: {
          "react/only-export-components": "off",
        },
      },
      {
        files: ["src/components/ui/**/*.{ts,tsx}"],
        rules: {
          "shadcn/no-restyle": "off",
          "shadcn/no-arbitrary-values": "off",
          "shadcn/require-static-classes": "off",
        },
      },
      {
        files: ["vite.config.ts", "qa/**/*.ts", "e2e/**/*.ts"],
        env: {
          node: true,
        },
      },
      {
        // Vendored kloq calendar (MIT, @kloq registry), kept as delivered: only the rules its upstream source trips are off.
        files: ["src/components/kloq/**/*.{ts,tsx}"],
        rules: {
          "shadcn/no-arbitrary-values": "off",
          "shadcn/no-inline-styles": "off",
          "shadcn/no-unknown-classes": "off",
          "shadcn/no-raw-colors": "off",
          "shadcn/no-restyle": "off",
          "shadcn/require-static-classes": "off",
          "react/only-export-components": "off",
          "react/exhaustive-deps": "off",
          "react/immutability": "off",
          "react/refs": "off",
          "react/purity": "off",
          "react/set-state-in-effect": "off",
          "typescript/unbound-method": "off",
          "typescript/no-floating-promises": "off",
          "unicorn/no-new-array": "off",
          "unicorn/no-useless-spread": "off",
          "no-empty": "off",
          "no-useless-assignment": "off",
          "no-undef": "off",
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
      "@shadcn/lint",
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "shadcn/no-restyle": ["warn", { allow: ["layout"] }],
      "shadcn/no-raw-colors": "warn",
      "shadcn/no-arbitrary-values": ["warn", { allow: ["layout"] }],
      "shadcn/no-inline-styles": "warn",
      "shadcn/no-unknown-classes": [
        "warn",
        {
          // Exact selectors in the authored CSS files imported by their owners.
          // Keep this list narrow so new unknown classes still produce warnings.
          allow: [
            "catalog-label-barcode",
            "catalog-label-dialog",
            "catalog-label-dialog-grid",
            "catalog-label-preview-canvas",
            "catalog-label-preview-frame",
            "catalog-label-preview-panel",
            "catalog-label-preview-physical",
            "catalog-label-print-root",
            "catalog-label-print-row",
            "catalog-label-measure",
            "catalog-label-sample",
            "catalog-product-label-brand",
            "catalog-product-label-code",
            "catalog-product-label-copy",
            "catalog-product-label-meta",
            "catalog-product-label-price",
            "catalog-product-label-sku",
            "catalog-product-label-variant",
            "customer-invoice",
            "device-test-print-edges",
            "device-test-print-root",
            "device-test-print-title",
            "doc-paper",
            "doc-paper-brand",
            "doc-paper-detail",
            "doc-paper-footer",
            "doc-paper-head",
            "doc-paper-headline",
            "doc-paper-item",
            "doc-paper-items",
            "doc-paper-label",
            "doc-paper-logo",
            "doc-paper-mark",
            "doc-paper-meta",
            "doc-paper-note",
            "doc-paper-parties",
            "doc-paper-party",
            "doc-paper-party-line",
            "doc-paper-party-name",
            "doc-paper-repeat",
            "doc-paper-section",
            "doc-paper-shop",
            "doc-paper-sign-line",
            "doc-paper-signature",
            "doc-paper-signer",
            "doc-paper-status",
            "doc-paper-subtitle",
            "doc-paper-title",
            "doc-paper-total",
            "doc-paper-totals",
            "invoice-item-identity",
            "invoice-item-price",
            "invoice-item-total",
            "invoice-item-totals",
            "invoice-items",
            "invoice-paper",
            "invoice-paper-columns",
            "invoice-paper-footer",
            "invoice-paper-footer-text",
            "invoice-paper-header",
            "invoice-paper-issuer",
            "invoice-paper-logo",
            "invoice-paper-presentation",
            "invoice-paper-items",
            "invoice-paper-meta",
            "invoice-paper-details",
            "invoice-paper-note",
            "invoice-paper-payments",
            "invoice-paper-reference",
            "invoice-paper-status",
            "invoice-paper-total",
            "invoice-paper-total-label",
            "invoice-print-dialog",
            "invoice-print-preview",
            "invoice-print-root",
            "invoice-print-toolbar",
            "invoice-repeat-reference",
            "mobile-dock-content",
            "mobile-section-dock",
            "mobile-section-dock__create",
            "mobile-section-dock__glass",
            "mobile-section-dock__label",
            "mobile-section-dock__label-full",
            "mobile-section-dock__label-short",
            "mobile-section-dock__tab",
            "mobile-section-dock__tabs",
            "paper-preview-canvas",
            "paper-preview-frame",
            "paper-preview-sheet",
            "paper-preview-stage",
            "paper-preview-zoom",
          ],
        },
      ],
      "shadcn/require-static-classes": "warn",
    },
  },
  fmt: {
    endOfLine: "lf",
    semi: false,
    singleQuote: false,
    tabWidth: 2,
    trailingComma: "es5",
    printWidth: 80,
    sortTailwindcss: {
      stylesheet: "src/index.css",
      functions: ["cn", "cva"],
    },
    sortPackageJson: false,
    ignorePatterns: [
      "node_modules/",
      "coverage/",
      ".pnpm-store/",
      ".playwright-cli/",
      "output/",
      "dist/",
      ".tanstack/",
      "pnpm-lock.yaml",
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "src/routeTree.gen.ts",
      // Vendored kloq calendar source stays in its upstream format.
      "src/components/kloq/**",
    ],
  },
  plugins: [
    splitIcons,
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
    contentPolicy(),
  ],
  build: {
    // A font written into the stylesheet is refused by the page's content
    // policy, so even the smallest one stays a file.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
    rolldownOptions: {
      output: {
        // Everything the first page imports statically ships as two files
        // instead of ~50 small preloaded ones: its libraries, which keep their
        // hash (and the browser's copy) across most releases, and the app's
        // own code. Lazy routes stay their own chunks; only modules already
        // loaded at start join these groups.
        codeSplitting: {
          groups: [
            {
              name: "vendor",
              tags: ["$initial"],
              test: /[\\/]node_modules[\\/]/,
              priority: 1,
            },
            { name: "app", tags: ["$initial"] },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  // Pre-commit checks for staged files (.githooks/pre-commit runs `vp staged`).
  staged: {
    "*": "vp check --fix",
  },
  run: {
    tasks: {
      // Cached lint and test steps for local verification
      // (scripts/ci-checks.sh with KAWAVE_TASK_CACHE=1). A passing run replays
      // while the files it read, its arguments and its environment are
      // unchanged. The native type checker's reads are invisible to the
      // tracker, so lint also depends on the TypeScript inputs listed here;
      // both name this config, whose rules and test settings they follow.
      "cached:lint": {
        command: "vp lint . --max-warnings=0",
        cache: {
          input: [
            { auto: true },
            "src/**",
            "qa/**",
            "e2e/**",
            "vite.config.ts",
            "tsconfig*.json",
            "package.json",
            "pnpm-lock.yaml",
          ],
        },
      },
      "cached:test": {
        command: "vp test --run",
        cache: { input: [{ auto: true }, "vite.config.ts"] },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: false,
    pool: "vmThreads",
    // Workers keep growing as they reuse their sandbox. Past this size a
    // worker is replaced, which stops the suite pushing the machine into swap
    // and freezing single tests until they time out.
    vmMemoryLimit: "400MB",
    // Parallel files share CPU; long workflow tests need more than 5 s.
    testTimeout: 30_000,
    setupFiles: ["./src/test/setup.ts", "./src/lib/i18n/test-setup.ts"],
  },
})
