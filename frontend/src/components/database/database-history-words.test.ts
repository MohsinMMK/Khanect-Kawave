import { describe, expect, it } from "vite-plus/test"

import type { RecordActivity } from "@/lib/custom-properties"

import { historyWords } from "./database-history-words"

function entry(patch: Partial<RecordActivity>): RecordActivity {
  return {
    id: "a",
    occurred_at: "2026-11-15T10:00:00Z",
    actor: null,
    action: "party.update",
    changes: [],
    ...patch,
  }
}

describe("historyWords", () => {
  it("names the property a value was set on", () => {
    expect(
      historyWords(
        entry({ action: "custom_property.set_value", property: "Tier" })
      )
    ).toBe("changed Tier")
  })

  it("says created, archived and restored", () => {
    expect(historyWords(entry({ action: "party.create" }))).toBe("created this")
    expect(historyWords(entry({ action: "catalog_item.archive" }))).toBe(
      "archived this"
    )
    expect(historyWords(entry({ action: "party.reactivate" }))).toBe(
      "restored this"
    )
  })

  it("lists the fields changed in words", () => {
    const change = (field: string) => ({ field, before: null, after: "x" })
    expect(
      historyWords(
        entry({ changes: [change("phone"), change("contactEmail")] })
      )
    ).toBe("changed phone and contact email")
    expect(
      historyWords(
        entry({
          changes: ["a", "b", "c", "d"].map(change),
        })
      )
    ).toBe("changed a, b and more")
    expect(historyWords(entry({}))).toBe("changed this")
  })
})
