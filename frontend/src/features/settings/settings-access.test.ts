import { describe, expect, it } from "vite-plus/test"

import { settingsSectionVisible, type SettingsSection } from "./settings-model"

const ALL: SettingsSection[] = [
  "profile",
  "appearance",
  "devices",
  "shop",
  "locations",
  "documents",
  "warranty",
  "quick-keys",
  "team",
  "capabilities",
  "system",
  "readiness",
  "ai",
  "integrations",
]

function visible(
  role: "owner" | "accountant" | "cashier",
  capabilities?: readonly string[],
  warrantiesEnabled?: boolean
) {
  return ALL.filter((section) =>
    settingsSectionVisible(section, { role, capabilities, warrantiesEnabled })
  )
}

describe("settingsSectionVisible", () => {
  it("shows who pays for AI to the owner alone", () => {
    expect(visible("owner")).toContain("ai")
    expect(visible("owner")).toContain("integrations")
    const every = ["member_manage", "business_configure", "schema_manage"]
    expect(visible("accountant", every)).not.toContain("ai")
    expect(visible("accountant", every)).not.toContain("integrations")
    expect(visible("cashier", every)).not.toContain("ai")
  })

  it("keeps every section for an owner and hides warranty only when its capability is off", () => {
    expect(visible("owner")).toEqual(ALL)
    expect(visible("owner", [])).toEqual(ALL)
    expect(visible("owner", undefined, false)).not.toContain("warranty")
    expect(visible("owner", undefined, true)).toContain("warranty")
  })

  it("gives cashiers and accountants only the sections their role or capabilities allow", () => {
    expect(visible("cashier", [])).toEqual([
      "profile",
      "appearance",
      "devices",
      "system",
    ])
    expect(visible("accountant", [])).toEqual([
      "profile",
      "appearance",
      "devices",
      "locations",
      "documents",
      "warranty",
      "system",
    ])
    expect(visible("accountant", [], false)).not.toContain("warranty")

    // catalog_write opens Quick keys.
    expect(visible("cashier", ["catalog_write"])).toContain("quick-keys")
    expect(visible("accountant", [])).not.toContain("quick-keys")

    // member_manage opens Team; business_configure opens shop policy.
    expect(visible("cashier", ["member_manage"])).toContain("team")
    expect(visible("cashier", ["member_manage"])).not.toContain("shop")
    expect(visible("cashier", ["business_configure"])).not.toContain("warranty")
    expect(visible("accountant", ["business_configure"])).toEqual(
      expect.arrayContaining(["shop", "warranty", "capabilities", "documents"])
    )
    expect(visible("accountant", ["business_configure"])).not.toContain("team")
    expect(visible("accountant", ["business_configure"])).not.toContain(
      "readiness"
    )
  })
})

describe("support and data sections", () => {
  it("need an email sign-in, and only owners download the shop's records", () => {
    const shown = (
      role: "owner" | "accountant" | "cashier",
      managed: boolean | undefined
    ) =>
      (["support", "data"] as const).filter((section) =>
        settingsSectionVisible(section, { role, managed })
      )
    expect(shown("owner", true)).toEqual(["support", "data"])
    expect(shown("cashier", true)).toEqual(["support"])
    expect(shown("accountant", true)).toEqual(["support"])
    expect(shown("owner", false)).toEqual([])
    expect(shown("owner", undefined)).toEqual([])
  })
})
