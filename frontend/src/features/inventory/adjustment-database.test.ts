import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"
import type { AdjustmentSummary } from "@/lib/types"

import {
  adjustmentColumns,
  adjustmentInView,
  adjustmentSearchText,
} from "./adjustment-database"

function correction(
  id: string,
  value_total: string,
  overrides: Partial<AdjustmentSummary> = {}
): AdjustmentSummary {
  return {
    id,
    location_id: "loc-1",
    reason_code: "damaged",
    note: "",
    document_id: `doc-${id}`,
    line_count: 1,
    value_total,
    ...overrides,
  }
}

const ROWS = [
  correction("added", "25.000"),
  correction("removed", "-10.000"),
  correction("zero", "0.000"),
  correction("other-place", "5.000", { location_id: "loc-2" }),
]

const locationName = (id: string) => (id === "loc-1" ? "Main shop" : "Store")

function shown(filters: Record<string, string[]>, search = "") {
  const view = makeView({ id: "v", name: "View", layout: "table", filters })
  return clientViewRows(ROWS, adjustmentColumns({ locationName }), view, {
    search,
    match: adjustmentInView,
    searchText: (row) => adjustmentSearchText(row, locationName),
  }).map((row) => row.id)
}

describe("stock corrections on the shared engine", () => {
  it("keeps a correction worth nothing under both directions", () => {
    expect(shown({ direction: ["added"] })).toEqual([
      "added",
      "zero",
      "other-place",
    ])
    expect(shown({ direction: ["removed"] })).toEqual(["removed", "zero"])
  })

  it("narrows by the Location chip and searches the location's name", () => {
    expect(shown({ location: ["loc-2"] })).toEqual(["other-place"])
    expect(shown({}, "store")).toEqual(["other-place"])
  })
})
