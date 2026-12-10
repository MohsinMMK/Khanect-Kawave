import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { fetchKitchenBoard, moveKitchenTicket } from "@/lib/api"
import type { KitchenTicket } from "@/lib/types"

import { KitchenScreen } from "./kitchen-screen"

const person = vi.hoisted(() => ({
  current: {
    role: "cashier",
    job: "kitchen",
    capabilities: ["kitchen_update"],
  },
}))
vi.mock("@/lib/api", () => ({
  fetchKitchenBoard: vi.fn(),
  moveKitchenTicket: vi.fn(),
}))
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: person.current }) }))
vi.mock("@/components/workspace-toolbar", () => ({
  WorkspaceToolbar: ({
    title,
    view,
    actions,
  }: {
    title: ReactNode
    view?: ReactNode
    actions?: ReactNode
  }) => (
    <header>
      <h1>{title}</h1>
      {view}
      {actions}
    </header>
  ),
}))

function ticket(overrides: Partial<KitchenTicket>): KitchenTicket {
  return {
    id: "ticket",
    station: "kitchen",
    status: "new",
    held_cart_id: "held",
    document_id: null,
    order_number: 12,
    order_type: "dine_in",
    table_label: "4",
    guests: 2,
    customer_name: null,
    created_by_name: "Sara",
    created_at: new Date().toISOString(),
    ready_at: null,
    done_at: null,
    lines: [
      {
        label: "Flat white",
        local_label: null,
        options: "Oat milk",
        quantity: "2.000",
        note: "Extra hot",
        added: true,
        note_changed: false,
      },
    ],
    ...overrides,
  }
}

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const onStationChange = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <KitchenScreen station={undefined} onStationChange={onStationChange} />
    </QueryClientProvider>
  )
  return { onStationChange }
}

beforeEach(() => {
  person.current = {
    role: "cashier",
    job: "kitchen",
    capabilities: ["kitchen_update"],
  }
  vi.mocked(fetchKitchenBoard).mockReset()
  vi.mocked(moveKitchenTicket).mockReset()
})

describe("kitchen screen", () => {
  it("only shows the tickets to a person who may not update them", async () => {
    person.current = { role: "cashier", job: "waiter", capabilities: [] }
    vi.mocked(fetchKitchenBoard).mockResolvedValue({
      open: [ticket({})],
      done: [],
    })
    setup()
    expect(await screen.findByText("Flat white")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Ready/ })).toBeNull()
  })

  it("shows tickets by lane and moves a ticket from its own status", async () => {
    const make = ticket({ id: "make" })
    const stop = ticket({
      id: "stop",
      station: "bar",
      order_number: 13,
      table_label: "7",
      lines: [
        {
          ...make.lines[0]!,
          label: "Cheesecake",
          options: "",
          quantity: "-1.000",
          note: "",
          added: false,
        },
      ],
    })
    const ready = ticket({
      id: "ready",
      status: "ready",
      order_number: 9,
      table_label: "2",
      ready_at: new Date().toISOString(),
    })
    vi.mocked(fetchKitchenBoard).mockResolvedValue({
      open: [make, stop, ready],
      done: [],
    })
    vi.mocked(moveKitchenTicket).mockResolvedValue({
      ...make,
      status: "ready",
    })
    const { onStationChange } = setup()
    const user = userEvent.setup()

    const toMake = await screen.findByRole("region", { name: "To make" })
    expect(
      within(toMake).getByText("#12 · Table 4 · Dine in · 2 guests")
    ).toBeInTheDocument()
    expect(within(toMake).getByText("2 ×")).toBeInTheDocument()
    expect(within(toMake).getByText("Oat milk")).toBeInTheDocument()
    expect(within(toMake).getByText("Extra hot")).toBeInTheDocument()
    expect(within(toMake).getByText("Cancel 1")).toBeInTheDocument()
    expect(within(toMake).getByText("Bar")).toBeInTheDocument()
    expect(
      within(screen.getByRole("region", { name: "Ready" })).getByText(
        "#9 · Table 2 · Dine in · 2 guests"
      )
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole("region", { name: "Done" })).getByText(
        "Nothing done yet."
      )
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", {
        name: "Ready: #12 · Table 4 · Dine in · 2 guests",
      })
    )
    await waitFor(() =>
      expect(moveKitchenTicket).toHaveBeenCalledWith("make", {
        from: "new",
        to: "ready",
      })
    )
    await user.click(
      screen.getByRole("button", {
        name: "Got it: #13 · Table 7 · Dine in · 2 guests",
      })
    )
    await waitFor(() =>
      expect(moveKitchenTicket).toHaveBeenCalledWith("stop", {
        from: "new",
        to: "done",
      })
    )
    await user.click(
      screen.getByRole("button", {
        name: "Served #9 · Table 2 · Dine in · 2 guests",
      })
    )
    await waitFor(() =>
      expect(moveKitchenTicket).toHaveBeenCalledWith("ready", {
        from: "ready",
        to: "done",
      })
    )

    await user.click(screen.getByRole("tab", { name: "Bar" }))
    expect(onStationChange).toHaveBeenCalledWith("bar")
  })
})
