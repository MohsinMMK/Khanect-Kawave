import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"
import type { TransferSummary } from "@/lib/types"

import {
  transferColumns,
  transferInView,
  transferSearchText,
} from "./transfer-database"

function transfer(
  id: string,
  source_location_id: string,
  dest_location_id: string,
  status = "draft"
): TransferSummary {
  return {
    id,
    source_location_id,
    dest_location_id,
    status,
    note: "",
    created_at: "2026-11-01T06:00:00Z",
    updated_at: "2026-11-01T06:00:00Z",
    dispatched_at: null,
    completed_at: null,
  }
}

const NAMES: Record<string, string> = {
  "loc-1": "Main shop",
  "loc-2": "Store",
  "loc-3": "Kiosk",
}
const locationName = (id: string) => NAMES[id] ?? id

const ROWS = [
  transfer("out", "loc-1", "loc-2"),
  transfer("in", "loc-3", "loc-1", "completed"),
  transfer("elsewhere", "loc-2", "loc-3", "in_transit"),
]

function shown(filters: Record<string, string[]>, search = "") {
  const view = makeView({ id: "v", name: "View", layout: "table", filters })
  return clientViewRows(ROWS, transferColumns(locationName), view, {
    search,
    match: transferInView,
    searchText: (row) => transferSearchText(row, locationName),
  }).map((row) => row.id)
}

describe("transfers on the shared engine", () => {
  it("keeps a transfer whose route starts or ends at the chosen location", () => {
    expect(shown({ location: ["loc-1"] })).toEqual(["out", "in"])
  })

  it("narrows by status and searches either end's name", () => {
    expect(shown({ status: ["completed"] })).toEqual(["in"])
    expect(shown({}, "kiosk")).toEqual(["in", "elsewhere"])
  })
})
