import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"

import { BUSINESS_PROFILES } from "@/lib/types"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

/**
 * Screens ask `useShop()` (lib/business-type.ts) what the shop has; they
 * never name a shop type or read its saved switches themselves. Otherwise a
 * new type has to be added in many places, and one of them gets missed.
 *
 * A file that must use the saved values goes in EXCEPTIONS with its reason,
 * and an exception that no longer matches fails.
 */
const SOURCE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
)

const TYPE_NAME = new RegExp(`(["'\`])(${BUSINESS_PROFILES.join("|")})\\1`)
const SAVED_TYPE = /\bbusiness_profile\b/
// The user's permissions are also called capabilities, so a bare
// `.capabilities` says nothing; a feature read off one does.
const SAVED_FEATURE = new RegExp(
  `\\bcapabilities\\??\\.(${Object.keys(shopSettingsFixture().capabilities).join("|")})\\b` +
    `|\\b\\w*[sS]ettings(\\.data)?\\??\\.capabilities\\b(?!\\.)`
)
// In a file that loads settings, any other name for the answer counts too.
const LOADS_SETTINGS = /\b(settingsQueryOptions|fetchSettings|ShopSettings)\b/
const ANY_FEATURES = /(?<!\buser\??)(?<!["']settings)\??\.capabilities\b/

const EXCEPTIONS: readonly { file: string; reason: string }[] = [
  {
    file: "lib/business-type.ts",
    reason: "The one definition; everything else asks it.",
  },
  { file: "lib/types.ts", reason: "The shape of the server's answers." },
  { file: "lib/api.ts", reason: "The shape of the Features save." },
  {
    file: "lib/business-configuration.ts",
    reason: "The shape of the sign-up save.",
  },
  {
    file: "lib/settings-query.ts",
    reason: "Refuses a settings answer with an unknown type.",
  },
  {
    file: "features/settings/settings-capabilities.tsx",
    reason: "Settings › Features edits the saved values.",
  },
  {
    file: "features/settings/shop-types.ts",
    reason: "Checks the values being edited before they are saved.",
  },
  {
    file: "features/onboarding/onboarding-wizard.tsx",
    reason: "Sign-up chooses the values.",
  },
  {
    file: "features/console/console-api.ts",
    reason: "Other shops' answers, read by Khanect staff.",
  },
  {
    file: "features/console/console-shop-profile.tsx",
    reason: "Names another shop's type for Khanect staff.",
  },
]

/** Comments may name a type; only code counts. Message keys live in i18n. */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1")
}

function readsShopDirectly(source: string): boolean {
  const text = code(source)
  return (
    TYPE_NAME.test(text) ||
    SAVED_TYPE.test(text) ||
    SAVED_FEATURE.test(text) ||
    (LOADS_SETTINGS.test(text) && ANY_FEATURES.test(text))
  )
}

const found = fs
  .readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll(path.sep, "/"))
  .filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      !/\.test\.tsx?$/.test(file) &&
      !/^(qa|test|lib\/i18n)\//.test(file)
  )
  .filter((file) =>
    readsShopDirectly(fs.readFileSync(path.join(SOURCE_ROOT, file), "utf8"))
  )

describe("one business definition", () => {
  it("finds a shop type or saved switch read outside it", () => {
    for (const source of [
      'if (type === "restaurant") hide()',
      "const type = settings.business_profile",
      "settings.data?.capabilities.table_service",
      "const { capabilities } = x; capabilities?.trade_ins",
      "shopFeatures(settings.data?.capabilities)",
      "useQuery(settingsQueryOptions()); const { delivery } = data.capabilities",
      'useQuery(settingsQueryOptions()); show(data?.capabilities["delivery"])',
    ]) {
      expect(readsShopDirectly(source), source).toBe(true)
    }
    for (const source of [
      'user.capabilities.includes("catalog_write")',
      "// a restaurant hides it: business_profile",
      "useShop().features.table_service",
      't("settings.capabilities.save")',
    ]) {
      expect(readsShopDirectly(source), source).toBe(false)
    }
  })

  it("has every screen ask useShop()", () => {
    expect(
      found.filter((file) => !EXCEPTIONS.some((known) => known.file === file))
    ).toEqual([])
  })

  it("lists only exceptions that are still needed", () => {
    expect(
      EXCEPTIONS.filter((known) => !found.includes(known.file)).map(
        (known) => known.file
      )
    ).toEqual([])
  })
})
