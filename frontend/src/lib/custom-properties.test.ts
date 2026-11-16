import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  CUSTOM_VALUES_MAX_RECORDS,
  fetchCustomPropertiesFor,
  type CustomPropertySet,
} from "./custom-properties"
import { apiRequest } from "./http"

vi.mock("./http", () => ({ apiRequest: vi.fn() }))

const request = vi.mocked(apiRequest)

afterEach(() => request.mockReset())

/** One read's answer: each named record has a value, stamp and links. */
function answerFor(url: string): CustomPropertySet {
  const ids = decodeURIComponent(
    new URL(url, "http://kawave.test").searchParams.get("record_ids") ?? ""
  )
    .split(",")
    .filter(Boolean)
  const each = <V>(value: (id: string) => V) =>
    Object.fromEntries(ids.map((id) => [id, value(id)]))
  return {
    properties: [],
    values: each((id) => ({ note: `note ${id}` })),
    records: each((id) => `Name ${id}`),
    back_links: [
      {
        property: { id: "back" } as CustomPropertySet["properties"][number],
        links: each((id) => [`from-${id}`]),
      },
    ],
    stamps: {},
    labels: {},
    system_links: [
      {
        key: "invoices",
        label: "Invoices",
        target_kind: "customer",
        links: each((id) => [`inv-${id}`]),
      },
    ],
  }
}

describe("fetchCustomPropertiesFor", () => {
  it("reads more records than one read allows in parts and joins them", async () => {
    request.mockImplementation(async (_method, url) => answerFor(url))
    const ids = Array.from(
      { length: CUSTOM_VALUES_MAX_RECORDS + 3 },
      (_, index) => `r${index}`
    )

    const set = await fetchCustomPropertiesFor("customer", [...ids, "r0"])

    expect(request).toHaveBeenCalledTimes(2)
    const last = ids[ids.length - 1]
    expect(set.values.r0).toEqual({ note: "note r0" })
    expect(set.values[last]).toEqual({ note: `note ${last}` })
    expect(set.records[last]).toBe(`Name ${last}`)
    expect(set.back_links).toHaveLength(1)
    expect(set.back_links[0].links[last]).toEqual([`from-${last}`])
    expect(set.system_links[0].links.r0).toEqual(["inv-r0"])
    expect(set.system_links[0].links[last]).toEqual([`inv-${last}`])
  })

  it("reads the properties alone for no records", async () => {
    request.mockImplementation(async (_method, url) => answerFor(url))

    await fetchCustomPropertiesFor("customer", [])

    expect(request).toHaveBeenCalledWith(
      "GET",
      "/api/custom-properties?record_kind=customer&record_ids="
    )
  })
})
