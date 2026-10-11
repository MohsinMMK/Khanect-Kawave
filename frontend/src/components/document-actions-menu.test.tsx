import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  orderDocumentActionGroups,
  type DocumentActionGroup,
} from "@/lib/document-actions"
import { DocumentActionsMenu } from "./document-actions-menu"

function groups(onDuplicate = vi.fn(), onReverse = vi.fn()) {
  return [
    {
      id: "document",
      actions: [
        {
          id: "reverse",
          label: "Reverse",
          onSelect: onReverse,
          variant: "destructive",
        },
        { id: "duplicate", label: "Duplicate", onSelect: onDuplicate },
        {
          id: "return",
          label: "Start return",
          disabledReason: "Nothing left to return",
        },
      ],
    },
    {
      id: "share",
      label: "Share",
      actions: [{ id: "email", label: "Email customer", onSelect: vi.fn() }],
    },
  ] satisfies DocumentActionGroup[]
}

describe("DocumentActionsMenu", () => {
  it("orders destructive actions into a final group", () => {
    const ordered = orderDocumentActionGroups(groups())
    expect(ordered.map((group) => group.id)).toEqual([
      "document",
      "share",
      "destructive",
    ])
    expect(ordered[0].actions.map((action) => action.id)).toEqual([
      "duplicate",
      "return",
    ])
    expect(orderDocumentActionGroups([{ id: "empty", actions: [] }])).toEqual(
      []
    )
  })

  it("keeps destructive actions in the destructive colour", async () => {
    const user = userEvent.setup()
    render(<DocumentActionsMenu groups={groups()} />)
    await user.click(screen.getByRole("button", { name: "Actions" }))
    const reverse = await screen.findByRole("menuitem", { name: "Reverse" })
    expect(reverse).toHaveAttribute("data-variant", "destructive")
    expect(reverse.className).toContain(
      "data-[variant=destructive]:text-destructive"
    )
    // The menu surface must not repaint destructive items in the accent colour.
    const menu = screen.getByRole("menu")
    expect(menu.className).not.toMatch(
      /data-\[variant=destructive\]:(\*\*:)?text-accent-foreground/
    )
  })

  it("shows unavailable actions with a visible, described reason", async () => {
    const user = userEvent.setup()
    const onDuplicate = vi.fn()
    const onReverse = vi.fn()
    render(<DocumentActionsMenu groups={groups(onDuplicate, onReverse)} />)
    await user.click(screen.getByRole("button", { name: "Actions" }))
    const items = await screen.findAllByRole("menuitem")
    expect(items.map((item) => item.textContent)).toEqual([
      "Duplicate",
      "Start returnNothing left to return",
      "Email customer",
      "Reverse",
    ])
    const unavailable = items[1]
    expect(unavailable).toHaveAttribute("aria-disabled", "true")
    expect(unavailable).toHaveAccessibleDescription("Nothing left to return")
    expect(screen.getByText("Nothing left to return")).toBeVisible()
    expect(items[3]).toHaveAttribute("data-variant", "destructive")

    await user.click(items[0])
    expect(onDuplicate).toHaveBeenCalledOnce()
    expect(onReverse).not.toHaveBeenCalled()
  })

  it("ignores selection of an unavailable action", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <DocumentActionsMenu
        label="More"
        groups={[
          {
            id: "only",
            actions: [
              {
                id: "issue",
                label: "Issue",
                onSelect,
                disabledReason: "Add a line first",
              },
            ],
          },
        ]}
      />
    )
    await user.click(screen.getByRole("button", { name: "More" }))
    await user.click(await screen.findByRole("menuitem", { name: /Issue/ }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("renders a link action as a link", async () => {
    const user = userEvent.setup()
    render(
      <DocumentActionsMenu
        groups={[
          {
            id: "open",
            actions: [
              {
                id: "customer",
                label: "View customer",
                link: <a href="/parties/customer-1" />,
              },
            ],
          },
        ]}
      />
    )
    await user.click(screen.getByRole("button", { name: "Actions" }))
    const item = await screen.findByRole("menuitem", { name: "View customer" })
    expect(item.tagName).toBe("A")
    expect(item).toHaveAttribute("href", "/parties/customer-1")
  })

  it("keeps the Actions name when the phone trigger is icon-only", async () => {
    const user = userEvent.setup()
    render(<DocumentActionsMenu groups={groups()} compactOnPhone />)
    const trigger = screen.getByRole("button", { name: "Actions" })
    expect(trigger.querySelector(".max-sm\\:sr-only")).toHaveTextContent(
      "Actions"
    )
    await user.click(trigger)
    expect(
      await screen.findByRole("menuitem", { name: "Duplicate" })
    ).toBeInTheDocument()
  })

  it("names the row trigger after its record and keeps it icon-only", async () => {
    const user = userEvent.setup()
    render(
      <DocumentActionsMenu
        groups={groups()}
        trigger="row"
        label="Actions for SI-1"
      />
    )
    const trigger = screen.getByRole("button", { name: "Actions for SI-1" })
    expect(trigger).toHaveTextContent("")
    await user.click(trigger)
    expect(
      await screen.findByRole("menuitem", { name: "Duplicate" })
    ).toBeInTheDocument()
  })

  it("renders nothing without actions", () => {
    const { container } = render(<DocumentActionsMenu groups={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
