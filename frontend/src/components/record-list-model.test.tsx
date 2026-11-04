import { describe, expect, it } from "vite-plus/test"

import { factSaid, recordListFacts } from "@/components/record-list-model"
import type { RecordsTableColumn } from "@/components/records-table"
import { ContactListCell, TextCell } from "@/components/register-cells"

type Row = { id: string }

function column(
  id: string,
  extra: Partial<RecordsTableColumn<Row>> = {}
): RecordsTableColumn<Row> {
  return { id, header: id, cell: () => id, ...extra }
}

describe("recordListFacts", () => {
  it("takes the title and picture, status, number and two details from the columns", () => {
    const media = () => "picture"
    const facts = recordListFacts<Row>([
      column("name", { media }),
      column("brand"),
      column("status", { kind: "status" }),
      column("items", { numeric: true }),
      column("group"),
      column("added"),
      column("actions", { kind: "actions" }),
    ])
    expect(facts.title.header).toBe("name")
    expect(facts.media).toBe(media)
    expect(facts.status?.header).toBe("status")
    expect(facts.value?.header).toBe("items")
    expect(facts.details.map((fact) => fact.header)).toEqual(["brand", "group"])
  })
})

describe("factSaid", () => {
  it("leaves out a fact that would only draw a dash", () => {
    expect(factSaid("—")).toBe(false)
    expect(factSaid(<TextCell value=" " />)).toBe(false)
    expect(factSaid(<ContactListCell main={null} />)).toBe(false)
    expect(factSaid(<TextCell value="Doha" />)).toBe(true)
    expect(factSaid("Apple")).toBe(true)
  })
})
