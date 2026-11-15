import { describe, expect, it } from "vite-plus/test"

import type { CustomProperty } from "@/lib/custom-properties"

import { propertyWrite, retypePatch } from "./database-custom-property-write"

function property(patch: Partial<CustomProperty>): CustomProperty {
  return {
    id: "p1",
    record_kind: "customer",
    name: "Stage",
    property_type: "status",
    options: [],
    target_kind: null,
    id_prefix: null,
    position: 0,
    version: 3,
    access: { accountant: "edit", cashier: "edit" },
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...patch,
  }
}

describe("retypePatch", () => {
  const stage = property({
    options: [
      { id: "a", label: "New", color: "secondary", group: "todo" },
      { id: "b", label: "Won", color: "success", group: "done" },
    ],
  })

  it("drops status groups when a status becomes a select", () => {
    const patch = { ...propertyWrite(stage), ...retypePatch(stage, "select") }
    expect(patch.options).toEqual([
      { id: "a", label: "New", color: "secondary" },
      { id: "b", label: "Won", color: "success" },
    ])
  })

  it("keeps status groups when the type stays a status", () => {
    expect(retypePatch(stage, "status").options?.[1]).toMatchObject({
      group: "done",
    })
  })

  it("drops an ID's prefix when it stops being an ID", () => {
    const job = property({ property_type: "unique_id", id_prefix: "JOB" })
    expect(propertyWrite(job).id_prefix).toBe("JOB")
    const patch = { ...propertyWrite(job), ...retypePatch(job, "text") }
    expect(patch.id_prefix).toBeUndefined()
    expect(patch.options).toBeUndefined()
  })

  it("starts a choice type made from another with no choices sent", () => {
    const note = property({ property_type: "text" })
    expect(retypePatch(note, "multi_select").options).toEqual([])
  })
})
