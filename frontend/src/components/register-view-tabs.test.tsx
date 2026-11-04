import { useState } from "react"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  DashboardSquare01Icon,
  LayoutGridIcon,
  ListViewIcon,
} from "@hugeicons/core-free-icons"

import { Tabs } from "@/components/ui/tabs"
import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "./register-view-tabs"

type View = "list" | "board" | "grouped"

const VIEWS: readonly RegisterViewDefinition<View>[] = [
  {
    value: "list",
    label: "List",
    description: "Every record",
    icon: ListViewIcon,
  },
  {
    value: "board",
    label: "Board",
    description: "Cards by state",
    icon: DashboardSquare01Icon,
  },
  {
    value: "grouped",
    label: "Grouped",
    description: "Rows in groups",
    icon: LayoutGridIcon,
  },
]

function Register({
  initialTabs = ["list", "board"],
  initialActive = "list",
  locked = false,
}: {
  initialTabs?: View[]
  initialActive?: View
  locked?: boolean
}) {
  const [tabs, setTabs] = useState<View[]>(initialTabs)
  const [active, setActive] = useState<View>(initialActive)
  return (
    <Tabs value={active} onValueChange={(next: View) => setActive(next)}>
      <RegisterViewTabs
        label="Invoice views"
        views={VIEWS}
        tabs={tabs}
        active={active}
        locked={locked}
        onOpen={setActive}
        onAdd={(view) => setTabs((current) => [...current, view])}
        onRemove={(view) =>
          setTabs((current) => current.filter((item) => item !== view))
        }
      />
    </Tabs>
  )
}

const tabNames = () =>
  within(screen.getByRole("tablist", { name: "Invoice views" }))
    .getAllByRole("tab")
    .map((tab) => tab.getAttribute("aria-label"))

describe("RegisterViewTabs", () => {
  it("scrolls the open tab fully into view when a tab is opened", async () => {
    const user = userEvent.setup()
    const scrollIntoView = vi.fn()
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      render(<Register />)
      scrollIntoView.mockClear()

      await user.click(screen.getByRole("tab", { name: "Board" }))

      expect(scrollIntoView).toHaveBeenCalledWith({
        block: "nearest",
        inline: "nearest",
      })
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(
        screen.getByRole("tab", { name: "Board" })
      )
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("finds a view in the + View picker, adds it and opens it", async () => {
    const user = userEvent.setup()
    render(<Register />)
    expect(tabNames()).toEqual(["List", "Board"])

    await user.click(
      screen.getByRole("combobox", { name: "Add or remove views" })
    )
    const find = await screen.findByRole("combobox", { name: "Find a view" })
    await user.type(find, "group")
    expect(screen.queryByRole("option", { name: "Open Board" })).toBeNull()
    await user.click(screen.getByRole("option", { name: "Add Grouped view" }))

    expect(tabNames()).toEqual(["List", "Board", "Grouped"])
    expect(screen.getByRole("tab", { name: "Grouped" })).toHaveAttribute(
      "aria-selected",
      "true"
    )

    await user.click(
      screen.getByRole("combobox", { name: "Add or remove views" })
    )
    await user.type(
      await screen.findByRole("combobox", { name: "Find a view" }),
      "nothing like it"
    )
    expect(screen.getByText("No view matches.")).toBeInTheDocument()
  })

  it("removes the open view and opens its neighbour, and keeps the last tab", async () => {
    const user = userEvent.setup()
    render(<Register initialTabs={["list", "board"]} initialActive="board" />)

    await user.click(
      screen.getByRole("combobox", { name: "Add or remove views" })
    )
    await user.click(
      await screen.findByRole("button", { name: "Remove Board tab" })
    )
    expect(tabNames()).toEqual(["List"])
    expect(screen.getByRole("tab", { name: "List" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    // A removed view can be added back; the last one cannot be removed.
    expect(
      screen.getByRole("option", { name: "Add Board view" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Remove List tab" })
    ).toBeDisabled()
  })

  it("removes the focused tab with Delete and hands focus to the tab that stays open", async () => {
    const user = userEvent.setup()
    render(<Register initialTabs={["list", "board", "grouped"]} />)

    const list = screen.getByRole("tab", { name: "List" })
    expect(list).toHaveAttribute("aria-keyshortcuts", "Delete")
    act(() => list.focus())
    await user.keyboard("{Delete}")

    expect(tabNames()).toEqual(["Board", "Grouped"])
    const board = screen.getByRole("tab", { name: "Board" })
    expect(board).toHaveAttribute("aria-selected", "true")
    await waitFor(() => expect(board).toHaveFocus())
  })

  it("holds every other tab and the picker while the open view saves", () => {
    render(<Register locked />)
    expect(screen.getByRole("tab", { name: "Board" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByRole("tab", { name: "List" })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByRole("tab", { name: "List" })).not.toHaveAttribute(
      "aria-keyshortcuts"
    )
    expect(
      screen.getByRole("combobox", { name: "Add or remove views" })
    ).toBeDisabled()
  })
})
