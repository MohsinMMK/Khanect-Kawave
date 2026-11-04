import { useState } from "react"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import {
  RegisterDisplayMenu,
  type RegisterColumnOption,
  type RegisterSortOption,
  type SortDirection,
} from "./register-display-menu"

type SortKey = "date" | "name"
type Column = "mobile" | "email"

const OPTIONS: readonly RegisterSortOption<SortKey>[] = [
  {
    key: "date",
    label: "Date",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
  {
    key: "name",
    label: "Name",
    directions: ["A to Z", "Z to A"],
    initial: "asc",
  },
]

const COLUMNS: readonly RegisterColumnOption<Column>[] = [
  { id: "mobile", label: "Mobile" },
  { id: "email", label: "Email" },
]

function SortedMenu({
  onSortChange,
}: {
  onSortChange: (key: SortKey, direction: SortDirection) => void
}) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: "date",
    direction: "desc",
  })
  return (
    <RegisterDisplayMenu
      sortKey={sort.key}
      direction={sort.direction}
      options={OPTIONS}
      onSortChange={(key, direction) => {
        onSortChange(key, direction)
        setSort({ key, direction })
      }}
    />
  )
}

/** Submenus open from the keyboard, as a shopper's arrow would. */
async function openSubmenu(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp
) {
  const row = await screen.findByRole("menuitem", { name })
  act(() => row.focus())
  await user.keyboard("{ArrowRight}")
}

/** Picks a menu row from the keyboard, so an opening popup cannot block it. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  row: HTMLElement
) {
  act(() => row.focus())
  await user.keyboard("{Enter}")
}

describe("RegisterDisplayMenu", () => {
  it("names the current order, starts a new key in its own order and flips the order", async () => {
    const onSortChange = vi.fn()
    const user = userEvent.setup()
    render(<SortedMenu onSortChange={onSortChange} />)

    await user.click(
      screen.getByRole("button", {
        name: "Display options. Sorted by Date, Newest first",
      })
    )
    await openSubmenu(user, /^Sort by/)
    await choose(
      user,
      await screen.findByRole("menuitemradio", { name: "Name" })
    )
    expect(onSortChange).toHaveBeenLastCalledWith("name", "asc")
    // The menu stays open; its button already names the new order.
    expect(
      await screen.findByRole("button", {
        name: "Display options. Sorted by Name, A to Z",
        hidden: true,
      })
    ).toBeInTheDocument()
    await choose(
      user,
      await screen.findByRole("menuitemradio", { name: "Z to A" })
    )
    expect(onSortChange).toHaveBeenLastCalledWith("name", "desc")
  })

  it("counts the shown columns and switches one off and on again", async () => {
    const user = userEvent.setup()
    function ColumnsMenu() {
      const [hidden, setHidden] = useState<Column[]>(["email"])
      return (
        <RegisterDisplayMenu<never, Column>
          columns={COLUMNS}
          hiddenColumns={hidden}
          onToggleColumn={(column, shown) =>
            setHidden((current) =>
              shown
                ? current.filter((item) => item !== column)
                : [...current, column]
            )
          }
        />
      )
    }
    render(<ColumnsMenu />)

    // A columns-only menu has no sort to name.
    await user.click(screen.getByRole("button", { name: "Display options" }))
    expect(screen.queryByRole("menuitem", { name: /^Sort by/ })).toBeNull()
    expect(
      await screen.findByRole("menuitem", { name: /^Columns.*1 of 2/ })
    ).toBeInTheDocument()
    await openSubmenu(user, /^Columns/)
    const email = await screen.findByRole("menuitemcheckbox", { name: "Email" })
    expect(email).toHaveAttribute("aria-checked", "false")
    await user.click(email)
    // The menu stays open while columns are switched.
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Email" })
      ).toHaveAttribute("aria-checked", "true")
    )
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Mobile" }))
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Mobile" })
      ).toHaveAttribute("aria-checked", "false")
    )
  })

  it("shows no button when there is nothing to sort, show or hide", () => {
    render(<RegisterDisplayMenu layouts={false} />)
    expect(screen.queryByRole("button")).toBeNull()
  })
})
