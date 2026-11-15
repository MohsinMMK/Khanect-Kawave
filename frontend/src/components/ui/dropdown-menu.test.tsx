import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu"

afterEach(cleanup)

function Menu({ onPick }: { onPick: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger value="Balance">Group</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onClick={onPick}>Status</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

describe("drill-down menus", () => {
  it("opens a row's choices as a titled page and steps back", async () => {
    const user = userEvent.setup()
    render(<Menu onPick={vi.fn()} />)
    await user.click(screen.getByRole("button", { name: "Open" }))

    const row = await screen.findByRole("menuitem", { name: /Group/ })
    await user.hover(row)
    expect(screen.queryByRole("menuitem", { name: "Status" })).toBeNull()

    await user.click(row)
    const back = await screen.findByRole("menuitem", {
      name: "Back from Group",
    })
    expect(document.activeElement).toBe(back)
    expect(screen.getByRole("menuitem", { name: "Status" })).toBeTruthy()

    await user.click(back)
    expect(screen.queryByRole("menuitem", { name: "Status" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeTruthy()
  })

  it("Escape on a page goes back one page, not out of the menu", async () => {
    const user = userEvent.setup()
    render(<Menu onPick={vi.fn()} />)
    await user.click(screen.getByRole("button", { name: "Open" }))
    await user.click(await screen.findByRole("menuitem", { name: /Group/ }))
    await screen.findByRole("menuitem", { name: "Back from Group" })

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("menuitem", { name: "Status" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeTruthy()
  })
})
