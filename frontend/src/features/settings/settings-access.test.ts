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
  it("keeps every section for an owner, including when capabilities are omitted", () => {
    expect(visible("owner")).toEqual(ALL)
    expect(visible("owner", [])).toEqual(ALL)
  })

  it("hides warranty only when that retail capability is off", () => {
    expect(visible("owner", undefined, false)).not.toContain("warranty")
    expect(visible("owner", undefined, true)).toContain("warranty")
  })

  it("gives cashiers only the sections they can use", () => {
    expect(visible("cashier", [])).toEqual([
      "profile",
      "appearance",
      "devices",
      "system",
    ])
  })

  it("gives accountants locations, invoices and warranty, not shop policy or team", () => {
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
  })

  it("shows Profile to every role", () => {
    for (const role of ["owner", "accountant", "cashier"] as const) {
      expect(visible(role, [])).toContain("profile")
    }
  })

  it("shows team for member_manage and shop policy for business_configure", () => {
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

describe("shopNameError", () => {
  it("states the 120-byte limit in plain words", () => {
    expect(shopNameError("   ")).toBe("Shop name is required.")
    expect(shopNameError("a".repeat(120))).toBeUndefined()
    expect(shopNameError("م".repeat(60))).toBeUndefined()
    expect(shopNameError("م".repeat(61))).toBe(SHOP_NAME_LIMIT_MESSAGE)
    expect(SHOP_NAME_LIMIT_MESSAGE).not.toMatch(/character/i)
  })
})
