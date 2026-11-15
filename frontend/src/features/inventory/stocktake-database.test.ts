import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"
import type { StocktakeSummary } from "@/lib/types"

import {
  latestUpdatedFirst,
  stocktakeColumns,
  stocktakeInView,
  stocktakeSearchText,
} from "./stocktake-database"

function count(
  id: string,
  updated_at: string,
  overrides: Partial<StocktakeSummary> = {}
): StocktakeSummary {
  return {
    id,
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Main shop",
    status: "draft",
    version: 1,
    snapshot_at: "2026-11-01T06:00:00Z",
    note: "",
    stale: false,
    approval_reason: "",
    posted_document_id: null,
    counted_lines: 0,
    created_at: "2026-11-01T06:00:00Z",
    updated_at,
    ...overrides,
  }
}

const ROWS = [
  count("old", "2026-11-02T06:00:00Z"),
  count("applied", "2026-11-05T06:00:00Z", { posted_document_id: "doc-1" }),
  count("stale", "2026-11-04T06:00:00Z", {
    stale: true,
    location_id: "loc-2",
    location_name: "Store",
    note: "Shelf B",
  }),
]

function shown(filters: Record<string, string[]>, search = "") {
  const view = makeView({ id: "v", name: "View", layout: "table", filters })
  return clientViewRows(
    latestUpdatedFirst(ROWS) ?? [],
    stocktakeColumns(),
    view,
    { search, match: stocktakeInView, searchText: stocktakeSearchText }
  ).map((row) => row.id)
}

describe("stock counts on the shared engine", () => {
  it("lists the latest update first when the view has no sort", () => {
    expect(shown({})).toEqual(["applied", "stale", "old"])
  })

  it("narrows by state, location and the note or location searched", () => {
    expect(shown({ status: ["out_of_date"] })).toEqual(["stale"])
    expect(shown({ status: ["applied"] })).toEqual(["applied"])
    expect(shown({ location: ["loc-2"] })).toEqual(["stale"])
    expect(shown({}, "shelf")).toEqual(["stale"])
  })
})
