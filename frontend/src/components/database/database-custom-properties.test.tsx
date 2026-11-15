import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Clock01Icon } from "@hugeicons/core-free-icons"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  CustomProperty,
  CustomPropertyQuery,
  CustomPropertySet,
} from "@/lib/custom-properties"
import { ApiRequestError } from "@/lib/http"

import {
  customPropertyQueryOf,
  customQueryLanes,
  customRulesToQuery,
  customSortOf,
  serverRuleColumns,
  systemLinkColumnId,
  useCustomProperties,
} from "./database-custom-properties"
import {
  startsHidden,
  type DatabaseColumn,
  type DatabaseEditStart,
  type DatabaseView,
} from "./database-model"

const api = vi.hoisted(() => ({
  fetchCustomProperties: vi.fn(),
  createCustomProperty: vi.fn(),
  changeCustomProperty: vi.fn(),
  removeCustomProperty: vi.fn(),
  reorderCustomProperties: vi.fn(),
  setCustomValue: vi.fn(),
  searchCustomRecords: vi.fn(),
  searchCustomPeople: vi.fn(),
  checkCustomTypeChange: vi.fn(),
  setBuiltInLabel: vi.fn(),
  setCustomPropertyAccess: vi.fn(),
}))

vi.mock("@/lib/custom-properties", async (original) => ({
  ...(await original<typeof import("@/lib/custom-properties")>()),
  ...api,
}))

// People with `schema_manage` define properties; setting values follows
// `canWrite`.
const signedIn = vi.hoisted(() => ({
  user: { id: "u1", username: "owner", role: "owner" } as {
    id: string
    username: string
    role: string
    capabilities?: string[]
  },
}))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: signedIn.user, isLoading: false, isError: false }),
}))

afterEach(cleanup)

type Row = { id: string; name: string }
const ROW: Row = { id: "c1", name: "Aisha" }
const rowId = (row: Row) => row.id
const NO_COLUMNS: never[] = []
// The page's own columns for a test; none unless a test sets them.
let pageColumns: DatabaseColumn<Row>[] = NO_COLUMNS
const PHONE: DatabaseColumn<Row> = {
  id: "phone",
  label: "Phone",
  icon: Clock01Icon,
  width: 160,
  value: () => "",
  cell: () => null,
}

function property(patch: Partial<CustomProperty>): CustomProperty {
  return {
    id: "p1",
    record_kind: "customer",
    name: "Tier",
    property_type: "text",
    options: [],
    target_kind: null,
    position: 0,
    version: 1,
    access: { accountant: "edit", cashier: "edit" },
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
    ...patch,
  }
}

/*
 * Stands in for the column menus: "Edit property {name}" and Change type
 * open the property's panel the way the header and the record label do
 * (in place of the menu), and "New property" opens the add panel.
 */
function Harness({ canWrite }: { canWrite: boolean }) {
  const custom = useCustomProperties<Row>({
    kind: "customer",
    columns: pageColumns,
    rowId,
    canWrite,
  })
  const [open, setOpen] = useState<{
    column: string | null
    start?: DatabaseEditStart
  } | null>(null)
  const close = () => setOpen(null)
  const editing = open?.column
    ? custom.columns.find((column) => column.id === open.column)
    : undefined
  return (
    <>
      {custom.columns.map((column) => (
        <div
          key={column.id}
          data-testid={column.id}
          data-lock={column.valueLock}
          data-type-lock={column.typeLock}
          data-sortable={column.sortable ? "yes" : "no"}
        >
          <span>{column.label}</span>
          {column.cell(ROW, false)}
          {column.edit ? (
            <button
              type="button"
              onClick={() => setOpen({ column: column.id })}
            >
              {column.edit.label} {column.label}
            </button>
          ) : null}
          {column.rename ? (
            <button type="button" onClick={() => column.rename?.("Level")}>
              Rename {column.label}
            </button>
          ) : null}
          {column.retype?.options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() =>
                void Promise.resolve(
                  column.retype?.onSelect(option.value)
                ).then((start) => {
                  if (start) setOpen({ column: column.id, start })
                })
              }
            >
              Change {column.label} to {option.label}
            </button>
          ))}
        </div>
      ))}
      {custom.addNew ? (
        <button type="button" onClick={() => setOpen({ column: null })}>
          {custom.addNew.label}
        </button>
      ) : null}
      {open ? (
        <div role="region" aria-label="Panel">
          {open.column === null
            ? custom.addNew?.panel({ onClose: close })
            : editing?.edit?.panel({ start: open.start, onClose: close })}
        </div>
      ) : null}
    </>
  )
}

function show(
  set: Pick<CustomPropertySet, "properties" | "values"> &
    Partial<CustomPropertySet>,
  canWrite = true,
  /** Pages on one cache at once, such as a register and its open peek. */
  copies = 1
) {
  api.fetchCustomProperties.mockResolvedValue({
    records: {},
    back_links: [],
    system_links: [],
    stamps: {},
    labels: {},
    ...set,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      {Array.from({ length: copies }, (_, index) => (
        <Harness key={index} canWrite={canWrite} />
      ))}
    </QueryClientProvider>
  )
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset()
  signedIn.user = { id: "u1", username: "owner", role: "owner" }
  pageColumns = NO_COLUMNS
})

describe("useCustomProperties", () => {
  it("shows a lookup's and a rollup's values read only, unsorted, their type locked", async () => {
    show({
      properties: [
        property({
          id: "p1",
          name: "Services used",
          property_type: "lookup",
          source: {
            via: { property: "rel" },
            field: { built_in: "name" },
            target_kind: "catalog_service",
            money: false,
          },
        }),
        property({
          id: "p2",
          name: "Spent",
          property_type: "rollup",
          source: {
            via: { system: "invoices" },
            field: { built_in: "total" },
            aggregate: "sum",
            target_kind: "sale",
            money: true,
          },
        }),
      ],
      values: { c1: { p1: ["Battery swap", "Screen fit"], p2: "160" } },
    })
    const lookup = await screen.findByTestId("custom-p1")
    expect(lookup.textContent).toContain("Battery swap, Screen fit")
    const rollup = screen.getByTestId("custom-p2")
    expect(rollup.textContent).toMatch(/160/)
    // Nothing to type into, and Change type offers no type.
    expect(within(lookup).queryByRole("textbox")).toBeNull()
    expect(within(rollup).queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("button", { name: /Change Spent to/ })).toBeNull()
    for (const column of [lookup, rollup]) {
      expect(column.dataset.sortable).toBe("no")
      expect(column.dataset.typeLock).toMatch(/keeps its type/)
    }
  })

  it("never offers a lookup or rollup as another property's new type", async () => {
    show({ properties: [property({})], values: {} })
    expect(
      await screen.findByRole("button", { name: "Change Tier to Number" })
    ).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /Change Tier to Lookup/ })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Change Tier to Rollup/ })
    ).toBeNull()
  })

  it("adds a rollup through its links, calculation and property", async () => {
    const user = userEvent.setup()
    const hours = property({
      id: "h1",
      record_kind: "catalog_service",
      name: "Hours",
      property_type: "number",
    })
    api.fetchCustomProperties.mockImplementation(async (kind: string) =>
      kind === "catalog_service"
        ? {
            properties: [hours],
            values: {},
            records: {},
            back_links: [],
            system_links: [],
            stamps: {},
            labels: {},
          }
        : {
            properties: [
              property({
                id: "rel",
                name: "Services used",
                property_type: "relation",
                target_kind: "catalog_service",
              }),
            ],
            values: {},
            records: {},
            back_links: [],
            system_links: [
              {
                key: "invoices",
                label: "Invoices",
                target_kind: "sale",
                links: {},
              },
            ],
            stamps: {},
            labels: {},
          }
    )
    api.createCustomProperty.mockResolvedValue(
      property({ id: "new", name: "Rollup", property_type: "rollup" })
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <Harness canWrite />
      </QueryClientProvider>
    )
    await user.click(
      await screen.findByRole("button", { name: "New property" })
    )
    const panel = screen.getByRole("region", { name: "Panel" })
    await user.click(within(panel).getByRole("button", { name: /Rollup/ }))
    // The kind's own links first, then its built-in ones.
    expect(within(panel).getByRole("button", { name: /Invoices/ })).toBeTruthy()
    await user.click(
      within(panel).getByRole("button", { name: /Services used/ })
    )
    await user.click(within(panel).getByRole("button", { name: "Sum" }))
    // Only numbers and amounts sum; services keep no total.
    expect(within(panel).queryByRole("button", { name: /Total/ })).toBeNull()
    await user.click(
      await within(panel).findByRole("button", { name: /Hours/ })
    )
    await waitFor(() =>
      expect(api.createCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          property_type: "rollup",
          source: {
            via: { property: "rel" },
            field: { property: "h1" },
            aggregate: "sum",
          },
        })
      )
    )
  })

  it("shows each property as a column of its type with the record's value", async () => {
    show({
      properties: [
        property({ id: "p1", name: "Nickname" }),
        property({
          id: "p2",
          name: "Tier",
          property_type: "select",
          options: [
            { id: "o1", label: "Gold", color: "warning" },
            { id: "o2", label: "Silver", color: "secondary" },
          ],
        }),
      ],
      values: { c1: { p1: "Ash", p2: "o2" } },
    })
    expect(await screen.findByText("Nickname")).toBeTruthy()
    // An editable text property is an open field holding the value.
    expect(screen.getByDisplayValue("Ash")).toBeTruthy()
    expect(screen.getByTestId("custom-p2").textContent).toContain("Silver")
  })

  it("only shows to people who may not change the records", async () => {
    show({ properties: [property({})], values: { c1: { p1: "Gold" } } }, false)
    expect(await screen.findByText("Gold")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "New property" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Edit property/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull()
  })

  it("lets an accountant define properties until schema_manage is turned off", async () => {
    signedIn.user = {
      id: "u2",
      username: "books",
      role: "accountant",
      capabilities: ["party_write", "schema_manage"],
    }
    show({ properties: [property({})], values: { c1: { p1: "Gold" } } })
    expect(
      await screen.findByRole("button", { name: "New property" })
    ).toBeTruthy()
    cleanup()

    signedIn.user = { ...signedIn.user, capabilities: ["party_write"] }
    show({ properties: [property({})], values: { c1: { p1: "Gold" } } })
    // Values stay editable; the property itself is not.
    expect(await screen.findByDisplayValue("Gold")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "New property" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull()
  })

  it("only shows a property the owner made view only for the role", async () => {
    signedIn.user = {
      id: "u2",
      username: "books",
      role: "accountant",
      capabilities: ["party_write", "schema_manage"],
    }
    show({
      properties: [
        property({ access: { accountant: "read", cashier: "hidden" } }),
      ],
      values: { c1: { p1: "Gold" } },
    })
    expect(await screen.findByText("Gold")).toBeTruthy()
    // No field, a lock with its reason, and nothing to rename or edit.
    expect(screen.queryByDisplayValue("Gold")).toBeNull()
    expect(screen.getByTestId("custom-p1").dataset.lock).toBe(
      "Only the owner can change this"
    )
    expect(screen.queryByRole("button", { name: /Edit property/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull()
    // Defining new properties is still theirs.
    expect(screen.getByRole("button", { name: "New property" })).toBeTruthy()
  })

  it("lets only the owner say who can edit a property", async () => {
    const user = userEvent.setup()
    show({ properties: [property({})], values: {} })
    api.setCustomPropertyAccess.mockResolvedValue(
      property({
        version: 2,
        access: { accountant: "edit", cashier: "hidden" },
      })
    )
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    await user.click(screen.getByRole("button", { name: /Who can edit/ }))
    const cashier = screen.getByRole("group", { name: "Cashier" })
    await user.click(within(cashier).getByRole("button", { name: "Hidden" }))
    await waitFor(() =>
      expect(api.setCustomPropertyAccess).toHaveBeenCalledWith("p1", {
        access: { accountant: "edit", cashier: "hidden" },
        expected_version: 1,
      })
    )
    cleanup()

    signedIn.user = {
      id: "u2",
      username: "books",
      role: "accountant",
      capabilities: ["party_write", "schema_manage"],
    }
    show({ properties: [property({})], values: {} })
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    expect(screen.getByRole("button", { name: "Remove property" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Who can edit/ })).toBeNull()
  })

  it("adds a property from its name and type, then edits it in place", async () => {
    const user = userEvent.setup()
    show({ properties: [], values: {} })
    const shelf = property({ name: "Shelf", property_type: "select" })
    api.createCustomProperty.mockResolvedValue(shelf)
    await user.click(
      await screen.findByRole("button", { name: "New property" })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    await user.type(await screen.findByLabelText("Property name"), " Shelf ")
    await user.click(screen.getByRole("button", { name: "Select" }))
    await waitFor(() =>
      expect(api.createCustomProperty).toHaveBeenCalledWith({
        record_kind: "customer",
        name: "Shelf",
        property_type: "select",
        target_kind: undefined,
        idempotency_key: expect.stringMatching(/^custom-property-/),
      })
    )
    // The panel goes on to the new property's edit, with its choices.
    expect(await screen.findByText("Edit property")).toBeTruthy()
    expect(
      screen.getAllByRole("button", { name: "Add an option" }).length
    ).toBeGreaterThan(0)
    // The list is read again so the new column shows.
    expect(api.fetchCustomProperties).toHaveBeenCalledTimes(2)
  })

  it("names a property added without a name after its type", async () => {
    const user = userEvent.setup()
    show({ properties: [property({ name: "Number" })], values: {} })
    api.createCustomProperty.mockResolvedValue(property({ id: "p2" }))
    await user.click(
      await screen.findByRole("button", { name: "New property" })
    )
    await user.click(await screen.findByRole("button", { name: "Number" }))
    await waitFor(() =>
      expect(api.createCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Number 2", property_type: "number" })
      )
    )
  })

  it("renames a property for every record and keeps its choices", async () => {
    const user = userEvent.setup()
    const tier = property({
      property_type: "select",
      version: 3,
      options: [
        { id: "o1", label: "Gold", color: "warning" },
        { id: "o2", label: "Silver", color: "info" },
      ],
    })
    show({ properties: [tier], values: {} })
    api.changeCustomProperty.mockResolvedValue(tier)
    await user.click(await screen.findByRole("button", { name: "Rename Tier" }))
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith("p1", {
        expected_version: 3,
        name: "Level",
        options: [
          { id: "o1", label: "Gold", color: "warning" },
          { id: "o2", label: "Silver", color: "info" },
        ],
        id_prefix: undefined,
      })
    )
  })

  it("renames a built-in column for the whole shop", async () => {
    const user = userEvent.setup()
    pageColumns = [PHONE]
    show({ properties: [], values: {}, labels: { phone: "Mobile" } })
    // The shop's name for it is the one shown.
    expect(await screen.findByText("Mobile")).toBeTruthy()
    api.setBuiltInLabel.mockResolvedValue({ phone: "Level" })
    await user.click(screen.getByRole("button", { name: "Rename Mobile" }))
    await waitFor(() =>
      expect(api.setBuiltInLabel).toHaveBeenCalledWith({
        record_kind: "customer",
        field: "phone",
        label: "Level",
      })
    )
    expect(await screen.findByText("Level")).toBeTruthy()
  })

  it("leaves a built-in column's name alone without schema_manage", async () => {
    signedIn.user = {
      id: "u2",
      username: "books",
      role: "accountant",
      capabilities: ["party_write"],
    }
    pageColumns = [PHONE]
    show({ properties: [], values: {} })
    expect(await screen.findByText("Phone")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull()
  })

  it("adds who created and last edited each record, and when", async () => {
    show({
      properties: [],
      values: {},
      records: { u9: "Sara" },
      stamps: {
        c1: {
          created_at: "2026-11-14T08:00:00Z",
          created_by: "u9",
          edited_at: "2026-11-15T09:30:00Z",
          edited_by: null,
        },
      },
    })
    expect(await screen.findByText("Created time")).toBeTruthy()
    expect(screen.getByTestId("stamp-created_by").textContent).toContain("Sara")
    expect(screen.getByText("Last edited by")).toBeTruthy()
    // Kawave's own changes name nobody.
    expect(screen.getByTestId("stamp-edited_by").textContent).not.toContain(
      "Sara"
    )
    expect(screen.getByTestId("stamp-created_at").textContent).toContain("2026")
  })

  it("saves the name from the panel on Enter", async () => {
    const user = userEvent.setup()
    const tier = property({ version: 3 })
    show({ properties: [tier], values: {} })
    api.changeCustomProperty.mockResolvedValue({ ...tier, name: "Level" })
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    const name = await screen.findByLabelText("Property name")
    await user.clear(name)
    await user.type(name, "Level{Enter}")
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith(
        "p1",
        expect.objectContaining({ expected_version: 3, name: "Level" })
      )
    )
  })

  it("adds, recolours and removes choices as they change", async () => {
    const user = userEvent.setup()
    const tier = property({
      property_type: "select",
      version: 3,
      options: [
        { id: "o1", label: "Gold", color: "warning" },
        { id: "o2", label: "Silver", color: "info" },
      ],
    })
    show({ properties: [tier], values: {} })
    api.changeCustomProperty.mockResolvedValue(tier)
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    await user.click(screen.getByRole("button", { name: "Add an option" }))
    await user.type(screen.getByLabelText("New option"), "Bronze{Enter}")
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenLastCalledWith("p1", {
        expected_version: 3,
        name: "Tier",
        options: [
          { id: "o1", label: "Gold", color: "warning" },
          { id: "o2", label: "Silver", color: "info" },
          { label: "Bronze", color: "secondary" },
        ],
        id_prefix: undefined,
      })
    )
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("button", { name: "Edit option Silver" }))
    await user.click(await screen.findByRole("button", { name: "Red" }))
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenLastCalledWith(
        "p1",
        expect.objectContaining({
          options: [
            { id: "o1", label: "Gold", color: "warning" },
            { id: "o2", label: "Silver", color: "destructive" },
          ],
        })
      )
    )

    await user.click(screen.getByRole("button", { name: "Edit option Gold" }))
    await user.click(
      await screen.findByRole("button", { name: "Remove option" })
    )
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenLastCalledWith(
        "p1",
        expect.objectContaining({
          options: [{ id: "o2", label: "Silver", color: "info" }],
        })
      )
    )
  })

  it("lists a status's choices under its groups, each with its own add", async () => {
    const user = userEvent.setup()
    const stage = property({
      name: "Stage",
      property_type: "status",
      options: [
        { id: "o1", label: "Waiting", color: "secondary", group: "todo" },
        { id: "o2", label: "Fixed", color: "success", group: "done" },
      ],
    })
    show({ properties: [stage], values: {} })
    api.changeCustomProperty.mockResolvedValue(stage)
    await user.click(
      await screen.findByRole("button", { name: "Edit property Stage" })
    )
    expect(screen.getByText("To do")).toBeTruthy()
    await user.click(
      screen.getByRole("button", { name: "Add an option to In progress" })
    )
    await user.type(screen.getByLabelText("New option"), "Repairing{Enter}")
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith(
        "p1",
        expect.objectContaining({
          options: [
            { id: "o1", label: "Waiting", color: "secondary", group: "todo" },
            { id: "o2", label: "Fixed", color: "success", group: "done" },
            { label: "Repairing", color: "secondary", group: "in_progress" },
          ],
        })
      )
    )
  })

  it("keeps an ID's prefix and saves a new one on leaving it", async () => {
    const user = userEvent.setup()
    const job = property({
      name: "Job",
      property_type: "unique_id",
      id_prefix: "JOB",
      version: 2,
    })
    show({ properties: [job], values: {} })
    api.changeCustomProperty.mockResolvedValue(job)
    await user.click(
      await screen.findByRole("button", { name: "Edit property Job" })
    )
    const prefix = screen.getByLabelText("Prefix")
    await user.clear(prefix)
    await user.type(prefix, "rep{Enter}")
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith("p1", {
        expected_version: 2,
        name: "Job",
        options: undefined,
        id_prefix: "REP",
      })
    )
  })

  it("moves a property among the kind's properties", async () => {
    const user = userEvent.setup()
    const first = property({ id: "p1", name: "Tier", position: 0, version: 4 })
    const second = property({
      id: "p2",
      name: "Shelf",
      position: 1,
      version: 2,
    })
    show({ properties: [first, second], values: {} })
    api.reorderCustomProperties.mockResolvedValue([second, first])
    await user.click(
      await screen.findByRole("button", { name: "Edit property Shelf" })
    )
    expect(
      (screen.getByRole("button", { name: "Move down" }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
    await user.click(screen.getByRole("button", { name: /Move up/ }))
    await waitFor(() =>
      expect(api.reorderCustomProperties).toHaveBeenCalledWith("customer", [
        { id: "p2", expected_version: 2 },
        { id: "p1", expected_version: 4 },
      ])
    )
    // The order is read again so the columns follow.
    await waitFor(() =>
      expect(api.fetchCustomProperties).toHaveBeenCalledTimes(2)
    )
  })

  it("says why and reads the order again when it is out of date", async () => {
    const user = userEvent.setup()
    show({
      properties: [
        property({ id: "p1", name: "Tier", position: 0 }),
        property({ id: "p2", name: "Shelf", position: 1 }),
      ],
      values: {},
    })
    api.reorderCustomProperties.mockRejectedValue(
      new ApiRequestError("Someone else changed these properties.", 409)
    )
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    await user.click(screen.getByRole("button", { name: "Move down" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Someone else changed/
    )
    await waitFor(() =>
      expect(api.fetchCustomProperties).toHaveBeenCalledTimes(2)
    )
  })

  it("moves again from the server's answer, not an older list read", async () => {
    const user = userEvent.setup()
    const first = property({ id: "p1", name: "Tier", position: 0, version: 4 })
    const second = property({
      id: "p2",
      name: "Shelf",
      position: 1,
      version: 2,
    })
    const third = property({ id: "p3", name: "Aisle", position: 2, version: 1 })
    // The list read after the first move is still the old one.
    show({ properties: [first, second, third], values: {} })
    let answered: () => void = () => undefined
    const read = new Promise<void>((done) => {
      answered = done
    })
    api.reorderCustomProperties.mockImplementationOnce(async () => {
      answered()
      return [
        first,
        { ...third, position: 1, version: 2 },
        { ...second, position: 2, version: 3 },
      ]
    })
    api.reorderCustomProperties.mockResolvedValue([])
    await user.click(
      await screen.findByRole("button", { name: "Edit property Aisle" })
    )
    await user.click(screen.getByRole("button", { name: /Move up/ }))
    await read
    await user.click(screen.getByRole("button", { name: /Move up/ }))
    await waitFor(() =>
      expect(api.reorderCustomProperties).toHaveBeenCalledTimes(2)
    )
    expect(api.reorderCustomProperties).toHaveBeenLastCalledWith("customer", [
      { id: "p3", expected_version: 2 },
      { id: "p1", expected_version: 4 },
      { id: "p2", expected_version: 3 },
    ])
  })

  it("moves past a property the viewer may only read, which keeps its place", async () => {
    const user = userEvent.setup()
    signedIn.user = {
      id: "u2",
      username: "books",
      role: "accountant",
      capabilities: ["party_write", "schema_manage"],
    }
    const first = property({ id: "p1", name: "Tier", position: 0, version: 1 })
    const viewOnly = property({
      id: "p2",
      name: "Shelf",
      position: 1,
      version: 1,
      access: { accountant: "read", cashier: "read" },
    })
    const third = property({ id: "p3", name: "Aisle", position: 2, version: 1 })
    show({ properties: [first, viewOnly, third], values: {} })
    api.reorderCustomProperties.mockResolvedValue([third, viewOnly, first])
    await user.click(
      await screen.findByRole("button", { name: "Edit property Aisle" })
    )
    // Two the viewer may move: the view-only one is not counted.
    expect(screen.getByRole("button", { name: /Move up/ }).textContent).toMatch(
      /2 of 2/
    )
    await user.click(screen.getByRole("button", { name: /Move up/ }))
    await waitFor(() =>
      expect(api.reorderCustomProperties).toHaveBeenCalledWith("customer", [
        { id: "p3", expected_version: 1 },
        { id: "p2", expected_version: 1 },
        { id: "p1", expected_version: 1 },
      ])
    )
  })

  it("removes a property only after a second press", async () => {
    const user = userEvent.setup()
    show({ properties: [property({ version: 2 })], values: {} })
    api.removeCustomProperty.mockResolvedValue(undefined)
    await user.click(
      await screen.findByRole("button", { name: "Edit property Tier" })
    )
    await user.click(
      await screen.findByRole("button", { name: "Remove property" })
    )
    expect(api.removeCustomProperty).not.toHaveBeenCalled()
    expect(screen.getByRole("alert").textContent).toMatch(/cannot be undone/)
    await user.click(screen.getByRole("button", { name: "Remove for good" }))
    await waitFor(() =>
      expect(api.removeCustomProperty).toHaveBeenCalledWith("p1", 2)
    )
  })

  it("keeps the panel open and says why when the server refuses", async () => {
    const user = userEvent.setup()
    show({ properties: [], values: {} })
    api.createCustomProperty.mockRejectedValue(
      new Error("A property with this name already exists.")
    )
    await user.click(
      await screen.findByRole("button", { name: "New property" })
    )
    await user.type(await screen.findByLabelText("Property name"), "Tier")
    await user.click(screen.getByRole("button", { name: "Text" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /already exists/
    )
    expect(
      within(screen.getByRole("region", { name: "Panel" })).getByText(
        "New property"
      )
    ).toBeTruthy()
  })

  it("adds a linked record property with what it links to", async () => {
    const user = userEvent.setup()
    show({ properties: [], values: {} })
    api.createCustomProperty.mockResolvedValue(property({}))
    await user.click(
      await screen.findByRole("button", { name: "New property" })
    )
    await user.type(await screen.findByLabelText("Property name"), "Favourites")
    await user.click(screen.getByRole("button", { name: "Linked record" }))
    await user.click(
      await screen.findByRole("button", { name: "Catalog items" })
    )
    await waitFor(() =>
      expect(api.createCustomProperty).toHaveBeenCalledWith({
        record_kind: "customer",
        name: "Favourites",
        property_type: "relation",
        target_kind: "catalog_item",
        idempotency_key: expect.stringMatching(/^custom-property-/),
      })
    )
  })

  it("changes a type in the panel only after saying what would be cleared", async () => {
    const user = userEvent.setup()
    const size = property({ name: "Size", version: 2 })
    show({ properties: [size], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 5,
      unfit: 2,
      examples: ["large", "n/a"],
    })
    api.changeCustomProperty.mockResolvedValue({
      ...size,
      property_type: "number",
      values_cleared: 2,
    })
    await user.click(
      await screen.findByRole("button", { name: "Edit property Size" })
    )
    await user.click(screen.getByRole("button", { name: /^Type/ }))
    await user.click(await screen.findByRole("button", { name: "Number" }))
    expect(
      await screen.findByText(/2 of 5 values don't fit Number/)
    ).toBeTruthy()
    expect(screen.getByText("large")).toBeTruthy()
    expect(api.checkCustomTypeChange).toHaveBeenCalledWith("p1", {
      property_type: "number",
      target_kind: undefined,
    })
    expect(api.changeCustomProperty).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Change and clear" }))
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith("p1", {
        expected_version: 2,
        name: "Size",
        options: undefined,
        id_prefix: undefined,
        property_type: "number",
        target_kind: undefined,
      })
    )
  })

  it("changes a type from the column menu at once when every value fits", async () => {
    const user = userEvent.setup()
    const size = property({ name: "Size", version: 3 })
    show({ properties: [size], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 4,
      unfit: 0,
      examples: [],
    })
    api.changeCustomProperty.mockResolvedValue({
      ...size,
      property_type: "number",
      values_cleared: 0,
    })
    await user.click(
      await screen.findByRole("button", { name: "Change Size to Number" })
    )
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith("p1", {
        expected_version: 3,
        name: "Size",
        options: undefined,
        id_prefix: undefined,
        property_type: "number",
        target_kind: undefined,
      })
    )
    // Nothing to ask, so no panel opens.
    expect(screen.queryByRole("region", { name: "Panel" })).toBeNull()
  })

  it("keeps a select's choices when it becomes a status", async () => {
    const user = userEvent.setup()
    const tier = property({
      property_type: "select",
      options: [{ id: "o1", label: "Gold", color: "warning" }],
    })
    show({ properties: [tier], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 1,
      unfit: 0,
      examples: [],
    })
    api.changeCustomProperty.mockResolvedValue({
      ...tier,
      property_type: "status",
      values_cleared: 0,
    })
    await user.click(
      await screen.findByRole("button", { name: "Change Tier to Status" })
    )
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith(
        "p1",
        expect.objectContaining({
          property_type: "status",
          options: [{ id: "o1", label: "Gold", color: "warning" }],
        })
      )
    )
  })

  it("opens the panel to add choices when a new choice type has none", async () => {
    const user = userEvent.setup()
    const size = property({ name: "Size" })
    show({ properties: [size], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 0,
      unfit: 0,
      examples: [],
    })
    api.changeCustomProperty.mockResolvedValue({
      ...size,
      property_type: "select",
      values_cleared: 0,
    })
    await user.click(
      await screen.findByRole("button", { name: "Change Size to Select" })
    )
    // No choices: the server makes one of each value held now.
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith(
        "p1",
        expect.objectContaining({ property_type: "select", options: [] })
      )
    )
    expect(await screen.findByRole("region", { name: "Panel" })).toBeTruthy()
  })

  it("asks before a column menu change would clear values", async () => {
    const user = userEvent.setup()
    show({ properties: [property({ name: "Size" })], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 5,
      unfit: 2,
      examples: ["large"],
    })
    await user.click(
      await screen.findByRole("button", { name: "Change Size to Number" })
    )
    expect(
      await screen.findByText(/2 of 5 values don't fit Number/)
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Change and clear" })
    ).toBeTruthy()
    expect(api.changeCustomProperty).not.toHaveBeenCalled()
  })

  it("asks what a property changed to a linked record links to", async () => {
    const user = userEvent.setup()
    const size = property({ name: "Size", version: 4 })
    show({ properties: [size], values: {} })
    api.checkCustomTypeChange.mockResolvedValue({
      values: 0,
      unfit: 0,
      examples: [],
    })
    api.changeCustomProperty.mockResolvedValue({
      ...size,
      property_type: "relation",
      target_kind: "supplier",
      values_cleared: 0,
    })
    await user.click(
      await screen.findByRole("button", {
        name: "Change Size to Linked record",
      })
    )
    expect(await screen.findByText("Links to")).toBeTruthy()
    expect(api.changeCustomProperty).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Suppliers" }))
    await waitFor(() =>
      expect(api.changeCustomProperty).toHaveBeenCalledWith("p1", {
        expected_version: 4,
        name: "Size",
        options: undefined,
        id_prefix: undefined,
        property_type: "relation",
        target_kind: "supplier",
      })
    )
  })

  it("offers no type change to people who may not define properties", async () => {
    show({ properties: [property({ name: "Size" })], values: {} }, false)
    expect(await screen.findByText("Size")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Change Size to/ })).toBeNull()
  })

  it("shows a status choice, the people a record names and its ID", async () => {
    show({
      properties: [
        property({
          id: "p1",
          name: "Stage",
          property_type: "status",
          options: [
            { id: "o1", label: "Waiting", color: "secondary", group: "todo" },
            { id: "o2", label: "Fixed", color: "success", group: "done" },
          ],
        }),
        property({ id: "p2", name: "Owner", property_type: "person" }),
        property({
          id: "p3",
          name: "Job",
          property_type: "unique_id",
          id_prefix: "JOB",
        }),
      ],
      values: { c1: { p1: "o2", p2: ["u1", "gone"], p3: "4" } },
      records: { u1: "Sara" },
    })
    expect(await screen.findByText("Fixed")).toBeTruthy()
    expect(screen.getByTestId("custom-p2").textContent).toContain("Sara")
    expect(screen.getByTestId("custom-p2").textContent).not.toContain("gone")
    expect(screen.getByText("JOB-4")).toBeTruthy()
  })

  it("keeps a custom amount the server would refuse from being saved", async () => {
    const user = userEvent.setup()
    show({
      properties: [property({ name: "Deposit", property_type: "money" })],
      values: { c1: { p1: "10" } },
    })
    const field = await screen.findByDisplayValue("10")
    await user.clear(field)
    await user.type(field, "-5{Enter}")
    expect(field.getAttribute("aria-invalid")).toBe("true")
    expect(api.setCustomValue).not.toHaveBeenCalled()
  })

  it("links a record found by name and keeps its chip", async () => {
    const user = userEvent.setup()
    const favourites = property({
      name: "Favourites",
      property_type: "relation",
      target_kind: "catalog_item",
    })
    show({
      properties: [favourites],
      // A linked record since removed has no name and no chip.
      values: { c1: { p1: ["v1", "gone"] } },
      records: { v1: "Charger" },
    })
    api.searchCustomRecords.mockResolvedValue([
      { id: "v1", label: "Charger" },
      { id: "v2", label: "Cable" },
    ])
    api.setCustomValue.mockResolvedValue({
      property_id: "p1",
      record_id: "c1",
      value: ["v1", "v2"],
    })
    await user.click(
      await screen.findByRole("button", { name: "Favourites: Charger" })
    )
    // A saved link refreshes every property list; the server has it now.
    api.fetchCustomProperties.mockResolvedValue({
      properties: [favourites],
      values: { c1: { p1: ["v1", "v2"] } },
      records: { v1: "Charger", v2: "Cable" },
      back_links: [],
      system_links: [],
      stamps: {},
      labels: {},
    })
    await user.click(await screen.findByRole("option", { name: "Cable" }))
    await waitFor(() =>
      expect(api.setCustomValue).toHaveBeenCalledWith("p1", "c1", ["v1", "v2"])
    )
    expect(api.searchCustomRecords).toHaveBeenCalledWith("catalog_item", "")
    expect(
      await screen.findByRole("button", { name: "Favourites: Charger, Cable" })
    ).toBeTruthy()
  })

  it("steps through the records found with the arrows and links with Enter", async () => {
    const user = userEvent.setup()
    show({
      properties: [
        property({
          name: "Favourites",
          property_type: "relation",
          target_kind: "catalog_item",
        }),
      ],
      values: { c1: { p1: ["v1"] } },
      records: { v1: "Charger" },
    })
    api.searchCustomRecords.mockResolvedValue([
      { id: "v1", label: "Charger" },
      { id: "v2", label: "Cable" },
      { id: "v3", label: "Case" },
    ])
    api.setCustomValue.mockResolvedValue({
      property_id: "p1",
      record_id: "c1",
      value: ["v1", "v3"],
    })
    await user.click(
      await screen.findByRole("button", { name: "Favourites: Charger" })
    )
    const search = await screen.findByRole("combobox", {
      name: "Find a record to link to Favourites",
    })
    // The linked record is not offered again; the first found is ready.
    expect(await screen.findByRole("option", { name: "Cable" })).toBeTruthy()
    expect(screen.queryByRole("option", { name: "Charger" })).toBeNull()
    await user.click(search)
    await user.keyboard("{ArrowDown}")
    await waitFor(() =>
      expect(
        screen
          .getByRole("option", { name: "Case" })
          .hasAttribute("data-highlighted")
      ).toBe(true)
    )
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(api.setCustomValue).toHaveBeenCalledWith("p1", "c1", ["v1", "v3"])
    )
    // Linking keeps the search as it was typed.
    expect((search as HTMLInputElement).value).toBe("")
  })

  it("reads the values again once, after the last of several writes", async () => {
    const user = userEvent.setup()
    show({
      properties: [
        property({ id: "p1", name: "Nickname" }),
        property({ id: "p2", name: "Shelf" }),
      ],
      values: { c1: { p1: "Ash", p2: "Bay" } },
    })
    const answers: (() => void)[] = []
    api.setCustomValue.mockImplementation(
      (propertyId: string, recordId: string, value: unknown) =>
        new Promise((resolve) =>
          answers.push(() =>
            resolve({ property_id: propertyId, record_id: recordId, value })
          )
        )
    )
    const nickname = await screen.findByDisplayValue("Ash")
    await user.clear(nickname)
    await user.type(nickname, "Ashy{Enter}")
    const shelf = screen.getByDisplayValue("Bay")
    await user.clear(shelf)
    await user.type(shelf, "Top{Enter}")
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(api.fetchCustomProperties).toHaveBeenCalledTimes(1)

    // The first write's answer: the other is still saving, so no read yet,
    // which would put Shelf's old value back in view.
    await act(async () => answers[0]())
    await new Promise((settle) => setTimeout(settle, 20))
    expect(api.fetchCustomProperties).toHaveBeenCalledTimes(1)
    expect(screen.getByDisplayValue("Top")).toBeTruthy()

    // The last write's answer reads them again, once.
    await act(async () => answers[1]())
    await waitFor(() =>
      expect(api.fetchCustomProperties).toHaveBeenCalledTimes(2)
    )
    await new Promise((settle) => setTimeout(settle, 20))
    expect(api.fetchCustomProperties).toHaveBeenCalledTimes(2)
  })

  it("waits for writes made on another page of the same cache before reading again", async () => {
    const user = userEvent.setup()
    show(
      {
        properties: [
          property({ id: "p1", name: "Nickname" }),
          property({ id: "p2", name: "Shelf" }),
        ],
        values: { c1: { p1: "Ash", p2: "Bay" } },
      },
      true,
      2
    )
    const answers: (() => void)[] = []
    api.setCustomValue.mockImplementation(
      (propertyId: string, recordId: string, value: unknown) =>
        new Promise((resolve) =>
          answers.push(() =>
            resolve({ property_id: propertyId, record_id: recordId, value })
          )
        )
    )
    // One write from each page.
    const [nickname] = await screen.findAllByDisplayValue("Ash")
    await user.clear(nickname)
    await user.type(nickname, "Ashy{Enter}")
    const [, shelf] = screen.getAllByDisplayValue("Bay")
    await user.clear(shelf)
    await user.type(shelf, "Top{Enter}")
    await waitFor(() => expect(answers).toHaveLength(2))
    const reads = api.fetchCustomProperties.mock.calls.length

    // The first page's answer: the other page's write is still saving.
    await act(async () => answers[0]())
    await new Promise((settle) => setTimeout(settle, 20))
    expect(api.fetchCustomProperties).toHaveBeenCalledTimes(reads)

    // The last answer, from either page, reads them again.
    await act(async () => answers[1]())
    await waitFor(() =>
      expect(api.fetchCustomProperties.mock.calls.length).toBeGreaterThan(reads)
    )
  })

  it("shows the link back on the linked records, to read only", async () => {
    show({
      properties: [],
      values: {},
      records: { v9: "Charger" },
      back_links: [
        {
          property: property({
            id: "p7",
            record_kind: "catalog_item",
            name: "Bought by",
            property_type: "relation",
            target_kind: "customer",
          }),
          links: { c1: ["v9"] },
        },
      ],
    })
    expect(await screen.findByText("Bought by (catalog items)")).toBeTruthy()
    const column = screen.getByTestId("backlink-p7")
    expect(column.textContent).toContain("Charger")
    // The chip opens the record; nothing here changes the link.
    expect(screen.getByRole("button", { name: "Open Charger" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Edit property/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull()
  })

  it("shows a built-in link to read only, starting hidden", async () => {
    show({
      properties: [],
      values: {},
      records: { s1: "INV-2 · Mariam", s2: "INV-1 · Mariam" },
      system_links: [
        {
          key: "invoices",
          label: "Invoices",
          target_kind: "sale",
          links: { c1: ["s1", "s2"] },
        },
      ],
    })
    const column = await screen.findByTestId("system-invoices")
    expect(column.textContent).toContain("INV-2 · Mariam")
    expect(column.textContent).toContain("INV-1 · Mariam")
    expect(
      screen.getByRole("button", { name: "Open INV-2 · Mariam" })
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Edit property/ })).toBeNull()
    expect(startsHidden(systemLinkColumnId("invoices"))).toBe(true)
  })
})

describe("custom property queries", () => {
  type Item = { id: string }
  const NO_ICON = [] as unknown as DatabaseColumn<Item>["icon"]
  const TIER: DatabaseColumn<Item> = {
    id: "custom-p1",
    label: "Tier",
    type: "select",
    sortable: true,
    options: [
      { value: "o1", label: "Gold" },
      { value: "o2", label: "Silver" },
    ],
    icon: NO_ICON,
    width: 160,
    value: () => "",
    cell: () => null,
  }
  const NOTE: DatabaseColumn<Item> = {
    id: "custom-p2",
    label: "Note",
    type: "text",
    sortable: true,
    icon: NO_ICON,
    width: 160,
    value: () => "",
    cell: () => null,
  }
  const NAME: DatabaseColumn<Item> = {
    id: "name",
    label: "Name",
    type: "text",
    sortable: true,
    icon: NO_ICON,
    width: 160,
    value: () => "",
    cell: () => null,
  }
  const COLUMNS = [NAME, TIER, NOTE]

  function view(patch: Partial<DatabaseView>): DatabaseView {
    return {
      id: "v",
      name: "All",
      layout: "table",
      filters: {},
      sort: null,
      group: null,
      hidden: [],
      calcs: {},
      collapsed: [],
      widths: {},
      frozen: null,
      wrap: [],
      order: [],
      labels: {},
      rows: [],
      ...patch,
    }
  }

  it("never sends a lookup's or rollup's rules to the server", () => {
    const SPENT: DatabaseColumn<Item> = {
      ...NOTE,
      id: "custom-p3",
      label: "Spent",
      type: "money",
      sortable: false,
      propertyType: "rollup",
    }
    const SEEN: DatabaseColumn<Item> = {
      ...NOTE,
      id: "custom-p4",
      label: "Services",
      type: "relation",
      sortable: false,
      propertyType: "lookup",
    }
    const query = customRulesToQuery(
      [
        { id: "r1", column: "custom-p3", op: "gt", value: "100" },
        { id: "r2", column: "custom-p3", op: "empty", value: null },
        { id: "r3", column: "custom-p4", op: "not_empty", value: null },
      ],
      [...COLUMNS, SPENT, SEEN]
    )
    expect(query.filters).toEqual([])
    expect(query.unsupported.map((rule) => rule.id)).toEqual(["r1", "r2", "r3"])
    expect(
      customSortOf(
        view({
          sort: { column: "custom-p3", dir: "desc" },
          sorts: [{ column: "custom-p3", dir: "desc" }],
        }),
        [...COLUMNS, SPENT]
      )
    ).toBeNull()
  })

  it("sends the rules the server can apply and keeps the rest", () => {
    const query = customRulesToQuery(
      [
        { id: "r1", column: "custom-p1", op: "any_of", value: ["o1"] },
        // Two choices at once is not one server filter.
        { id: "r2", column: "custom-p1", op: "none_of", value: ["o2"] },
        { id: "r3", column: "custom-p2", op: "contains", value: "vip" },
        { id: "r4", column: "name", op: "contains", value: "a" },
      ],
      COLUMNS
    )
    expect(query.filters).toEqual([
      { propertyId: "p1", op: "is", value: "o1" },
      { propertyId: "p2", op: "contains", value: "vip" },
    ])
    expect(query.unsupported.map((rule) => rule.id)).toEqual(["r2"])
  })

  it("drops choices deleted since the view was saved", () => {
    const query = customRulesToQuery(
      [
        // Gold was deleted: nothing is sent, and the list still loads.
        { id: "r1", column: "custom-p1", op: "any_of", value: ["gone"] },
        // One of two picked choices is left, so it is one server filter.
        { id: "r2", column: "custom-p1", op: "any_of", value: ["gone", "o2"] },
      ],
      COLUMNS
    )
    expect(query.filters).toEqual([{ propertyId: "p1", op: "is", value: "o2" }])
    expect(query.unsupported).toEqual([])
  })

  it("sorts on the server only by a first custom key", () => {
    expect(
      customSortOf(
        view({
          sort: { column: "custom-p1", dir: "desc" },
          sorts: [{ column: "custom-p1", dir: "desc" }],
        }),
        COLUMNS
      )
    ).toEqual({ propertyId: "p1", direction: "desc" })
    expect(
      customSortOf(
        view({
          sort: { column: "name", dir: "asc" },
          sorts: [
            { column: "name", dir: "asc" },
            { column: "custom-p1", dir: "desc" },
          ],
        }),
        COLUMNS
      )
    ).toBeNull()
  })

  it("marks a column served only when every rule on it can be", () => {
    const served = serverRuleColumns(
      COLUMNS,
      view({
        rules: [
          { id: "r1", column: "custom-p1", op: "any_of", value: ["o1"] },
          { id: "r2", column: "custom-p2", op: "starts_with", value: "a" },
        ],
      }),
      () => false
    )
    expect(
      served.find((column) => column.id === "custom-p1")?.serverFilter
    ).toBe(true)
    expect(
      served.find((column) => column.id === "custom-p2")?.serverFilter
    ).toBeFalsy()
  })

  it("asks the API for custom rules and sort only when the view has them", () => {
    const ruled = view({
      sort: { column: "custom-p2", dir: "asc" },
      sorts: [{ column: "custom-p2", dir: "asc" }],
      rules: [{ id: "r1", column: "custom-p1", op: "any_of", value: ["o1"] }],
    })
    expect(
      customPropertyQueryOf(ruled, serverRuleColumns(COLUMNS, ruled))
    ).toEqual({
      cp_filters: [{ propertyId: "p1", op: "is", value: "o1" }],
      cp_sort: { propertyId: "p2", direction: "asc" },
    })
    // A view without either leaves the query as it was.
    const plain = view({})
    expect(
      customPropertyQueryOf(plain, serverRuleColumns(COLUMNS, plain))
    ).toEqual({})
  })

  it("gives an API query's select lanes their own choice beside its filters", () => {
    const lanes = customQueryLanes<
      Item,
      { search: string } & CustomPropertyQuery
    >([
      {
        id: "custom-p1",
        label: "Tier",
        options: TIER.options ?? [],
        value: () => "",
      },
    ] as never)
    const lane = lanes["custom-p1"]
    expect(lane?.({ search: "a" }, { value: "o2", label: "Silver" })).toEqual({
      search: "a",
      cp_filters: [{ propertyId: "p1", op: "is", value: "o2" }],
    })
    expect(
      lane?.(
        {
          search: "",
          cp_filters: [{ propertyId: "p2", op: "contains", value: "x" }],
        },
        { value: "", label: "No tier" }
      )?.cp_filters
    ).toEqual([
      { propertyId: "p2", op: "contains", value: "x" },
      { propertyId: "p1", op: "empty" },
    ])
  })
})
