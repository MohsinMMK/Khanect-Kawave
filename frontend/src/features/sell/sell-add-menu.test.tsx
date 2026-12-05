import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { CustomProperty } from "@/lib/custom-properties"

import { SellAddMenu } from "./sell-add-menu"
import { NO_SECTION } from "./sell-catalog"

const api = vi.hoisted(() => ({
  createCatalogCategory: vi.fn(),
  createBrand: vi.fn(),
  fetchBrands: vi.fn(),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}))

const properties = vi.hoisted(() => ({
  fetchCustomProperties: vi.fn(),
  createCustomProperty: vi.fn(),
  changeCustomProperty: vi.fn(),
}))
vi.mock("@/lib/custom-properties", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/custom-properties")>()),
  ...properties,
}))

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast }))

function tagsField(overrides: Partial<CustomProperty> = {}): CustomProperty {
  return {
    id: "tags",
    record_kind: "catalog_product",
    name: "Tags",
    property_type: "multi_select",
    options: [{ id: "vegan", label: "Vegan", color: "gray" }],
    target_kind: null,
    position: 0,
    version: 3,
    access: { accountant: "edit", cashier: "read" },
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  } as CustomProperty
}

function renderMenu(props: Partial<Parameters<typeof SellAddMenu>[0]> = {}) {
  const onSectionOpen = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <SellAddMenu
        trigger={<button type="button" aria-label="Add" />}
        sections={[{ id: "coffee", name: "Coffee" }]}
        canSection
        canBrand
        canTag
        onSectionOpen={onSectionOpen}
        {...props}
      />
    </QueryClientProvider>
  )
  return { ...view, onSectionOpen }
}

async function name(kind: RegExp, value: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "Add" }))
  await user.click(await screen.findByRole("menuitem", { name: kind }))
  const field = await screen.findByRole("textbox")
  await waitFor(() => expect(field).toHaveFocus())
  await user.type(field, `${value}{Enter}`)
}

describe("SellAddMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("offers only what the person may add, and nothing without a right", async () => {
    const user = userEvent.setup()
    const { unmount } = renderMenu({ canBrand: false, canTag: false })
    await user.click(screen.getByRole("button", { name: "Add" }))
    expect(
      await screen.findByRole("menuitem", { name: "New section" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "New brand" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "New tag" })).toBeNull()
    unmount()

    renderMenu({ canSection: false, canBrand: false, canTag: false })
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull()
  })

  it("adds a section and opens it, or opens one of the same name", async () => {
    api.createCatalogCategory.mockResolvedValue({ id: "tea", name: "Tea" })
    const first = renderMenu()
    await name(/New section/, "Tea")
    await waitFor(() => expect(first.onSectionOpen).toHaveBeenCalledWith("tea"))
    expect(api.createCatalogCategory).toHaveBeenCalledWith({ name: "Tea" })
    first.unmount()

    const second = renderMenu()
    await name(/New section/, "coffee")
    await waitFor(() =>
      expect(second.onSectionOpen).toHaveBeenCalledWith("coffee")
    )
    expect(api.createCatalogCategory).toHaveBeenCalledTimes(1)
  })

  it("adds a section named Other instead of opening the unsectioned items", async () => {
    api.createCatalogCategory.mockResolvedValue({ id: "other", name: "Other" })
    const { onSectionOpen } = renderMenu({
      sections: [
        { id: "coffee", name: "Coffee" },
        { id: NO_SECTION, name: "Other" },
      ],
    })
    await name(/New section/, "Other")
    await waitFor(() => expect(onSectionOpen).toHaveBeenCalledWith("other"))
    expect(api.createCatalogCategory).toHaveBeenCalledWith({ name: "Other" })
  })

  it("adds a brand once, whatever its case", async () => {
    api.fetchBrands.mockResolvedValue([
      { id: "b1", name: "Lavazza", has_logo: false, is_active: false },
    ])
    api.createBrand.mockResolvedValue({
      id: "b2",
      name: "Illy",
      has_logo: false,
      is_active: true,
    })
    const first = renderMenu()
    await name(/New brand/, "lavazza")
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        expect.stringContaining("lavazza")
      )
    )
    expect(api.createBrand).not.toHaveBeenCalled()
    first.unmount()

    renderMenu()
    await name(/New brand/, "Illy")
    await waitFor(() =>
      expect(api.createBrand).toHaveBeenCalledWith({ name: "Illy" })
    )
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Illy"))
  })

  it("makes the Tags field with the first tag", async () => {
    properties.fetchCustomProperties.mockResolvedValue({ properties: [] })
    properties.createCustomProperty.mockResolvedValue(tagsField())
    renderMenu()
    await name(/New tag/, "Spicy")
    await waitFor(() =>
      expect(properties.createCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          record_kind: "catalog_product",
          name: "Tags",
          property_type: "multi_select",
          options: [{ label: "Spicy" }],
          idempotency_key: expect.any(String),
        })
      )
    )
    expect(toast.success).toHaveBeenCalled()
  })

  it("adds a tag as a new choice and keeps the others", async () => {
    properties.fetchCustomProperties.mockResolvedValue({
      properties: [tagsField()],
    })
    properties.changeCustomProperty.mockResolvedValue(tagsField())
    renderMenu()
    await name(/New tag/, "Spicy")
    await waitFor(() =>
      expect(properties.changeCustomProperty).toHaveBeenCalledWith("tags", {
        expected_version: 3,
        name: "Tags",
        options: [{ id: "vegan", label: "Vegan" }, { label: "Spicy" }],
      })
    )
    expect(properties.createCustomProperty).not.toHaveBeenCalled()
  })

  it("adds the tag to the multi-select Tags when another field shares the name", async () => {
    properties.fetchCustomProperties.mockResolvedValue({
      properties: [
        tagsField({ id: "old", property_type: "text", options: [] }),
        tagsField(),
      ],
    })
    properties.changeCustomProperty.mockResolvedValue(tagsField())
    renderMenu()
    await name(/New tag/, "Spicy")
    await waitFor(() =>
      expect(properties.changeCustomProperty).toHaveBeenCalledWith(
        "tags",
        expect.objectContaining({ name: "Tags" })
      )
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("says when the tag is there or the Tags field takes no choices", async () => {
    properties.fetchCustomProperties.mockResolvedValue({
      properties: [tagsField()],
    })
    const first = renderMenu()
    await name(/New tag/, "vegan")
    await waitFor(() => expect(toast.info).toHaveBeenCalled())
    first.unmount()

    properties.fetchCustomProperties.mockResolvedValue({
      properties: [tagsField({ property_type: "text", options: [] })],
    })
    renderMenu()
    await name(/New tag/, "Spicy")
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(properties.changeCustomProperty).not.toHaveBeenCalled()
    expect(properties.createCustomProperty).not.toHaveBeenCalled()
  })
})
