import { describe, expect, it } from "vite-plus/test"

import {
  SHOP_NAME_LIMIT_MESSAGE,
  settingsSectionVisible,
  shopNameError,
  type SettingsSection,
} from "./settings-model"

const ALL: SettingsSection[] = [
  "profile",
  "appearance",
  "devices",
  "shop",
  "locations",
  "documents",
  "warranty",
  "team",
  "capabilities",
  "system",
  "readiness",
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

describe("shopNameError", () => {
  it("states the 120-byte limit in plain words", () => {
    expect(shopNameError("   ")).toBe("Shop name is required.")
    expect(shopNameError("a".repeat(120))).toBeUndefined()
    expect(shopNameError("م".repeat(60))).toBeUndefined()
    expect(shopNameError("م".repeat(61))).toBe(SHOP_NAME_LIMIT_MESSAGE)
    expect(SHOP_NAME_LIMIT_MESSAGE).not.toMatch(/character/i)
  })
})
