import { describe, expect, it } from "vite-plus/test"

import { translate, type Translate } from "@/lib/i18n/i18n"
import type { PosQuickKeyPage } from "@/lib/types"

import { quickKeyLayoutBody, quickKeyPageNameError } from "./pos-quick-keys"

const t: Translate = (key, values) => translate("en", key, values)

const page = (name: string): PosQuickKeyPage => ({ name, keys: [] })

describe("quick key pages", () => {
  it("counts characters the way the server does and ignores case for names", () => {
    // 24 emoji are 24 characters, not 48 UTF-16 units.
    expect(quickKeyPageNameError([page("🙂".repeat(24))], 0, t)).toBeUndefined()
    expect(quickKeyPageNameError([page("a".repeat(25))], 0, t)).toBe(
      "Use 1 to 24 characters."
    )
    expect(quickKeyPageNameError([page("   ")], 0, t)).toBe(
      "Use 1 to 24 characters."
    )
    expect(
      quickKeyPageNameError([page("Drinks"), page(" drinks ")], 1, t)
    ).toBe("Another page has this name.")
    expect(quickKeyPageNameError([page("Hot\ndrinks")], 0, t)).toBe(
      "Remove the hidden characters."
    )
  })

  it("sends trimmed names and bare key references", () => {
    expect(
      quickKeyLayoutBody([
        {
          name: " Drinks ",
          keys: [
            { kind: "variant", id: "latte", name: "Latte", available: true },
          ],
        },
      ])
    ).toEqual([{ name: "Drinks", keys: [{ kind: "variant", id: "latte" }] }])
  })
})
