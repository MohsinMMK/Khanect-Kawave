import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"

import {
  termColumns,
  termInView,
  termSearchText,
  type TermRow,
} from "./warranty-database"

function term(
  id: string,
  is_active: boolean,
  overrides: Partial<TermRow> = {}
): TermRow {
  return {
    id,
    name: id,
    duration_days: 365,
    coverage_text: "",
    not_legal_guidance: false,
    is_active,
    ...overrides,
  }
}

const ROWS = [
  term("Standard", true, { coverage_text: "Screen and battery" }),
  term("Old plan", false),
]

function shown(filters: Record<string, string[]>, search = "") {
  const view = makeView({ id: "v", name: "View", layout: "table", filters })
  return clientViewRows(ROWS, termColumns(), view, {
    search,
    match: termInView,
    searchText: termSearchText,
  }).map((row) => row.id)
}

describe("warranty terms on the shared engine", () => {
  it("narrows by the Status chip", () => {
    expect(shown({ status: ["inactive"] })).toEqual(["Old plan"])
    expect(shown({ status: ["active"] })).toEqual(["Standard"])
    expect(shown({})).toEqual(["Standard", "Old plan"])
  })

  it("searches the coverage", () => {
    expect(shown({}, "battery")).toEqual(["Standard"])
  })
})
