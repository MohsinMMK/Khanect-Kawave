import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import type { CatalogCategory, SellVariant } from "@/lib/types"

import {
  ALL_SECTION,
  KEYS_SECTION,
  NO_SECTION,
  SERVICES_SECTION,
  type SellCatalogSection,
} from "./sell-catalog"
import { withEmptySections, type SellSections } from "./sell-section-order"
import { SellEmptySection, SellSectionTabs } from "./sell-section-tabs"

const api = vi.hoisted(() => ({
  createCatalogCategory: vi.fn(),
  updateCatalogCategory: vi.fn(),
  updateProduct: vi.fn(),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}))

const section = (
  id: string,
  name: string,
  count: number
): SellCatalogSection => ({ id, name, icon: null, colour: null, count })

const coffee = section("coffee", "Coffee", 4)
const tea = section("tea", "Tea", 2)
const cakes = section("cakes", "Cakes", 3)
const other = section(NO_SECTION, "Other", 1)

function sellSections(
  shown: SellCatalogSection[],
  hidden: SellCatalogSection[] = []
): SellSections {
  return {
    loaded: true,
    sections: [...shown, ...hidden],
    shown,
    hidden,
    movable: shown
      .filter((item) => item.id !== NO_SECTION && item.count > 0)
      .map((item) => item.id),
    isHidden: (id) => hidden.some((item) => item.id === id),
    setHidden: vi.fn(),
    arrange: vi.fn(async () => true),
    move: vi.fn(),
  }
}

function renderTabs(
  props: Partial<Parameters<typeof SellSectionTabs>[0]> & {
    sections: SellSections
  }
) {
  const onChange = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <SellSectionTabs
        value={ALL_SECTION}
        keys
        services
        canEdit
        onChange={onChange}
        {...props}
      />
    </QueryClientProvider>
  )
  return {
    onChange,
    row: screen.getByRole("group", { name: "Section" }),
    user: userEvent.setup(),
  }
}

describe("withEmptySections", () => {
  const category = (
    id: string,
    name: string,
    sort_order: number,
    is_active = true
  ) => ({ id, name, sort_order, is_active }) as CatalogCategory

  it("adds active sections that sell nothing yet before Other", () => {
    expect(
      withEmptySections(
        [coffee, other],
        [
          category("coffee", "Coffee", 0),
          category("new", "New", 5),
          category("bakery", "Bakery", 2),
          category("old", "Old", 1, false),
        ]
      ).map((item) => [item.id, item.count])
    ).toEqual([
      ["coffee", 4],
      ["bakery", 0],
      ["new", 0],
      [NO_SECTION, 1],
    ])
  })

  it("keeps the sections as sold when the categories are not known", () => {
    expect(withEmptySections([coffee, other], undefined)).toEqual([
      coffee,
      other,
    ])
  })
})

describe("SellSectionTabs", () => {
  it("shows Keys, All items, the shown sections and Services as one row", async () => {
    const { row, onChange, user } = renderTabs({
      sections: sellSections([coffee, tea, other], [cakes]),
    })
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.title)
    ).toEqual([
      "Keys",
      "All items",
      "Coffee",
      "Tea",
      "Other",
      "Services",
      "Add a section",
    ])
    expect(within(row).getByTitle("All items")).toHaveAttribute(
      "aria-current",
      "page"
    )
    await user.click(within(row).getByTitle("Tea"))
    expect(onChange).toHaveBeenCalledWith("tea")
  })

  it("leaves out Keys, Services and + when the shop or person has none", () => {
    const { row } = renderTabs({
      sections: sellSections([coffee]),
      keys: false,
      services: false,
      canEdit: false,
    })
    expect(within(row).queryByTitle("Keys")).toBeNull()
    expect(within(row).queryByTitle("Services")).toBeNull()
    expect(
      within(row).queryByRole("button", { name: "Add a section" })
    ).toBeNull()
  })

  it("renames, moves and hides the open section from its menu", async () => {
    api.updateCatalogCategory.mockResolvedValue({})
    const sections = sellSections([coffee, tea, other])
    const { row, user } = renderTabs({ sections, value: "tea" })

    await user.click(within(row).getByTitle("Tea"))
    const name = await screen.findByRole("textbox", { name: "Section name" })
    expect(name).toHaveValue("Tea")
    // Tea is last of the sections that move, so it only moves left.
    expect(
      screen.getByRole("menuitem", { name: "Move right" })
    ).toHaveAttribute("aria-disabled", "true")
    await user.clear(name)
    await user.type(name, "Teas{Enter}")
    await waitFor(() =>
      expect(api.updateCatalogCategory).toHaveBeenCalledWith("tea", {
        name: "Teas",
      })
    )

    await user.click(within(row).getByTitle("Tea"))
    await user.click(await screen.findByRole("menuitem", { name: "Move left" }))
    expect(sections.move).toHaveBeenCalledWith("tea", -1)

    await user.click(within(row).getByTitle("Tea"))
    await user.click(
      await screen.findByRole("menuitem", { name: "Hide section" })
    )
    expect(sections.setHidden).toHaveBeenCalledWith("tea", true)
  })

  it("lets anyone hide Other or show a hidden section, but not rename", async () => {
    const sections = sellSections([coffee, other], [cakes])
    const { row, user } = renderTabs({
      sections,
      value: NO_SECTION,
      canEdit: false,
    })
    await user.click(within(row).getByTitle("Other"))
    await screen.findByRole("menuitem", { name: "Hide section" })
    expect(screen.queryByRole("textbox", { name: "Section name" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Move left" })).toBeNull()
    await user.click(screen.getByRole("menuitem", { name: "Show Cakes" }))
    expect(sections.setHidden).toHaveBeenCalledWith("cakes", false)
  })

  it("gives a hidden open section Show section", async () => {
    const sections = sellSections([coffee, cakes])
    sections.isHidden = (id) => id === "cakes"
    const { row, user } = renderTabs({ sections, value: "cakes" })
    await user.click(within(row).getByTitle("Cakes"))
    await user.click(
      await screen.findByRole("menuitem", { name: "Show section" })
    )
    expect(sections.setHidden).toHaveBeenCalledWith("cakes", false)
  })

  it("adds a section with + and opens it", async () => {
    api.createCatalogCategory.mockResolvedValue({
      id: "juice",
      name: "Juice",
      is_active: true,
    })
    const { row, onChange, user } = renderTabs({
      sections: sellSections([coffee]),
    })
    await user.click(within(row).getByRole("button", { name: "Add a section" }))
    await user.type(
      await screen.findByRole("textbox", { name: "New section name" }),
      " Juice {Enter}"
    )
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("juice"))
    expect(api.createCatalogCategory).toHaveBeenCalledWith({ name: "Juice" })
  })

  it("opens a section of the same name instead of adding another", async () => {
    api.createCatalogCategory.mockClear()
    const { row, onChange, user } = renderTabs({
      sections: sellSections([coffee]),
    })
    await user.click(within(row).getByRole("button", { name: "Add a section" }))
    await user.type(
      await screen.findByRole("textbox", { name: "New section name" }),
      "coffee{Enter}"
    )
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("coffee"))
    expect(api.createCatalogCategory).not.toHaveBeenCalled()
  })

  it("adds a section named Other instead of opening the unsectioned items", async () => {
    api.createCatalogCategory.mockResolvedValue({
      id: "other-section",
      name: "Other",
      is_active: true,
    })
    const { row, onChange, user } = renderTabs({
      sections: sellSections([coffee, other]),
    })
    await user.click(within(row).getByRole("button", { name: "Add a section" }))
    await user.type(
      await screen.findByRole("textbox", { name: "New section name" }),
      "other{Enter}"
    )
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("other-section"))
    expect(api.createCatalogCategory).toHaveBeenCalledWith({ name: "other" })
  })

  it("has no menu on Keys when nothing is hidden", async () => {
    const { row, user, onChange } = renderTabs({
      sections: sellSections([coffee]),
      value: KEYS_SECTION,
    })
    await user.click(within(row).getByTitle("Keys"))
    expect(screen.queryByRole("menu")).toBeNull()
    expect(onChange).toHaveBeenCalledWith(KEYS_SECTION)
    await user.click(within(row).getByTitle("Services"))
    expect(onChange).toHaveBeenCalledWith(SERVICES_SECTION)
  })
})

describe("SellEmptySection", () => {
  const item = (
    id: string,
    product: string,
    category: string | null,
    is_active = true
  ) =>
    ({
      id,
      name: `${product} ${id}`,
      product_id: product.toLowerCase(),
      product_name: product,
      category_id: category,
      category_name: category ? "Coffee" : null,
      is_active,
    }) as SellVariant

  const items = [
    item("small", "Latte", "coffee"),
    item("large", "Latte", "coffee"),
    item("one", "Muffin", null),
    item("old", "Scone", null, false),
    item("here", "Juice", "juice"),
  ]

  function renderEmpty(canEdit = true) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <SellEmptySection
          sectionId="juice"
          name="Juice"
          items={items}
          canEdit={canEdit}
        />
      </QueryClientProvider>
    )
    return userEvent.setup()
  }

  it("moves a whole product into the new section from Add items", async () => {
    api.updateProduct.mockReset()
    api.updateProduct.mockResolvedValue({})
    const user = renderEmpty()
    expect(screen.getByText(/No items in/)).toHaveTextContent(
      "No items in Juice yet."
    )
    await user.click(screen.getByRole("button", { name: "Add items" }))
    await screen.findByRole("combobox", {
      name: "Find an item to move to Juice",
    })
    // Each product once, sizes together; not what is already there or retired.
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Lattefrom Coffee",
      "Muffinfrom Other",
    ])
    await user.click(screen.getByRole("option", { name: /Latte/ }))
    await waitFor(() =>
      expect(api.updateProduct).toHaveBeenCalledWith("latte", {
        category_id: "juice",
      })
    )
    expect(screen.queryByRole("option", { name: /Latte/ })).toBeNull()
  })

  it("puts a product back in the list when the move fails", async () => {
    api.updateProduct.mockReset()
    api.updateProduct.mockRejectedValue(new Error("offline"))
    const user = renderEmpty()
    await user.click(screen.getByRole("button", { name: "Add items" }))
    await user.click(await screen.findByRole("option", { name: /Muffin/ }))
    await waitFor(() => expect(api.updateProduct).toHaveBeenCalled())
    expect(
      await screen.findByRole("option", { name: /Muffin/ })
    ).toBeInTheDocument()
  })

  it("only says the section is empty to someone who cannot edit the menu", () => {
    renderEmpty(false)
    expect(screen.getByText(/No items in/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add items" })).toBeNull()
  })
})
