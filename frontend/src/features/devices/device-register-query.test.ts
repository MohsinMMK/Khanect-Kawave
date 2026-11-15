import { Tag01Icon } from "@hugeicons/core-free-icons"
import { describe, expect, it, vi } from "vite-plus/test"

import { serverRuleColumns } from "@/components/database/database-custom-properties"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import type { DeviceView } from "@/lib/types"

import { deviceColumns, deviceStatusServed } from "./device-database"
import { deviceQueryOf, fetchDevices } from "./device-register-query"

const requested = vi.hoisted(() => ({ paths: [] as string[] }))

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiRequest: vi.fn(async (_method: string, path: string) => {
    requested.paths.push(path)
    return { items: [], next_cursor: null }
  }),
}))

const colour: DatabaseColumn<DeviceView> = {
  id: "custom-colour",
  label: "Colour",
  icon: Tag01Icon,
  width: 140,
  type: "select",
  options: [
    { value: "red", label: "Red" },
    { value: "blue", label: "Blue" },
  ],
  value: () => null,
  cell: () => null,
}
const columns = [...deviceColumns({ books: true }), colour]
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
/** The view's columns as the register gives them (`byView`). */
const columnsOf = (entry: DatabaseView) =>
  serverRuleColumns(columns, entry, (rule, column) =>
    column.id === "status" ? deviceStatusServed(rule, entry) : false
  )
const served = (entry: DatabaseView) =>
  columnsOf(entry)
    .filter((column) => column.serverFilter)
    .map((column) => column.id)

describe("device register query", () => {
  it("sends one Status rule as status and property rules as cp_filter", async () => {
    const entry = view({
      rules: [
        { id: "s", column: "status", op: "any_of", value: ["sold"] },
        { id: "c", column: "custom-colour", op: "any_of", value: ["red"] },
      ],
    })
    expect(served(entry)).toEqual(["status", "custom-colour"])
    const query = deviceQueryOf({}, entry, "", columnsOf(entry))
    expect(query.status).toBe("sold")
    expect(query.cpFilters).toEqual([
      { propertyId: "colour", op: "is", value: "red" },
    ])
    requested.paths = []
    await fetchDevices(query, null, 25)
    const [path] = requested.paths
    expect(path.startsWith("/api/devices/page?")).toBe(true)
    const params = new URLSearchParams(path.split("?")[1])
    expect(params.get("status")).toBe("sold")
    expect(params.getAll("cp_filter")).toEqual(["colour:is:red"])
    // The pages follow the device id: never a property sort.
    expect(params.has("cp_sort")).toBe(false)
  })

  it("never sends a property sort, even when the view sorts by one", () => {
    const entry = view({ sort: { column: "custom-colour", dir: "asc" } })
    const query = deviceQueryOf({}, entry, "", columnsOf(entry))
    expect(query).not.toHaveProperty("sort")
    expect(query.cpFilters).toEqual([])
  })

  it("leaves Status rules the server cannot take to the loaded devices", () => {
    const two = view({
      rules: [
        {
          id: "s",
          column: "status",
          op: "any_of",
          value: ["sold", "available"],
        },
      ],
    })
    expect(served(two)).toEqual([])
    expect(deviceQueryOf({}, two, "", columnsOf(two)).status).toBeUndefined()
    // A saved Status filter keeps the server's one status.
    const saved = view({
      filters: { status: ["sold"] },
      rules: [
        { id: "s", column: "status", op: "any_of", value: ["available"] },
      ],
    })
    expect(served(saved)).toEqual([])
    expect(deviceQueryOf({}, saved, "", columnsOf(saved)).status).toBe("sold")
  })
})
