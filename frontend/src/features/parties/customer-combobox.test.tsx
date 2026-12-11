import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { CustomerCombobox } from "./customer-combobox"
import {
  customerMatches,
  selectedCustomerLabel,
  type CustomerChoice,
} from "./customer-search"

const parties: CustomerChoice[] = [
  {
    id: "maya",
    display_name: "Maya Stores",
    is_customer: true,
    is_active: true,
    phone: "+974 5555 1234",
    email: "accounts@maya.test",
    has_overdue_receivables: true,
  },
  {
    id: "noor",
    display_name: "Noor Trading",
    is_customer: true,
    is_active: true,
    email: "noor@example.test",
  },
  {
    id: "old",
    display_name: "Old Client",
    is_customer: true,
    is_active: false,
  },
  {
    id: "supplier",
    display_name: "Parts Supplier",
    is_customer: false,
    is_active: true,
  },
]

afterEach(() => vi.unstubAllGlobals())

function Harness({
  initial = null,
  onChange = vi.fn(),
  shown = parties,
}: {
  initial?: string | null
  shown?: CustomerChoice[]
  onChange?: (value: string | null) => void
}) {
  const [value, setValue] = useState<string | null>(initial)
  return (
    <QueryClientProvider client={new QueryClient()}>
      <CustomerCombobox
        value={value}
        onChange={(next) => {
          setValue(next)
          onChange(next)
        }}
        parties={shown}
      />
      <output aria-label="Selected id">{value ?? "none"}</output>
    </QueryClientProvider>
  )
}

describe("customer search", () => {
  it("matches every token against name, email or phone digits and labels inactive and missing selections", () => {
    expect(customerMatches(parties[0], "maya")).toBe(true)
    expect(customerMatches(parties[0], "MAYA accounts@")).toBe(true)
    expect(customerMatches(parties[0], "5555")).toBe(true)
    expect(customerMatches(parties[0], "+974-5555")).toBe(true)
    expect(customerMatches(parties[0], "1234x")).toBe(false)
    expect(customerMatches(parties[0], "97455551234")).toBe(true)
    expect(customerMatches(parties[1], "maya")).toBe(false)
    expect(customerMatches(parties[1], "  ")).toBe(true)

    expect(selectedCustomerLabel("noor", parties)).toBe("Noor Trading")
    expect(selectedCustomerLabel("old", parties)).toBe("Old Client · Inactive")
    expect(selectedCustomerLabel("gone", parties)).toBe("Unavailable customer")
  })
})

describe("CustomerCombobox", () => {
  it("searches active customers only and selects one", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const input = screen.getByRole("combobox", { name: "Customer" })
    await user.click(input)
    const listbox = await screen.findByRole("listbox")
    expect(within(listbox).getByText("Maya Stores")).toBeInTheDocument()
    expect(within(listbox).queryByText("Old Client")).not.toBeInTheDocument()
    expect(
      within(listbox).queryByText("Parts Supplier")
    ).not.toBeInTheDocument()
    await user.type(input, "noor@")
    await waitFor(() =>
      expect(
        within(screen.getByRole("listbox")).queryByText("Maya Stores")
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("option", { name: /Noor Trading/ }))
    expect(onChange).toHaveBeenLastCalledWith("noor")
    expect(screen.getByLabelText("Selected id")).toHaveTextContent("noor")
  })

  it("says how to add the first customer", async () => {
    const user = userEvent.setup()
    render(<Harness shown={[]} />)
    const input = screen.getByRole("combobox", { name: "Customer" })
    await user.click(input)
    expect(
      await screen.findByText("Type a name to add a customer")
    ).toBeInTheDocument()
    await user.type(input, "Sara")
    expect(
      await screen.findByRole("option", { name: "Add customer “Sara”" })
    ).toBeInTheDocument()
  })

  it("keeps an inactive selection visible without offering it again", async () => {
    const user = userEvent.setup()
    render(<Harness initial="old" />)
    const input = screen.getByRole("combobox", { name: "Customer" })
    expect(input).toHaveValue("Old Client · Inactive")
    expect(input).toHaveAccessibleDescription(
      /no longer active\. Choose an active customer/
    )
    await user.click(input)
    await user.clear(input)
    const listbox = await screen.findByRole("listbox")
    expect(within(listbox).queryByText(/Old Client/)).not.toBeInTheDocument()
  })

  it("warns about overdue receivables for the selected customer and names the options trigger", () => {
    render(<Harness initial="maya" />)
    expect(
      screen.getByText("This customer has overdue unpaid invoices")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Warning only. The credit limit is checked when you save."
      )
    ).toBeInTheDocument()

    cleanup()
    render(<Harness />)
    expect(
      screen.getByRole("button", { name: "Show customers" })
    ).toBeInTheDocument()
  })

  it("adds a typed customer through the quick sheet and selects it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: "zed",
              display_name: "Zed Mobile",
              is_customer: true,
              is_supplier: false,
              is_active: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
      )
    )
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const input = screen.getByRole("combobox", { name: "Customer" })
    await user.type(input, "Zed Mobile")
    await user.click(
      await screen.findByRole("option", { name: "Add customer “Zed Mobile”" })
    )
    const sheet = await screen.findByRole("dialog", { name: "Add customer" })
    expect(within(sheet).getByRole("textbox", { name: /name/i })).toHaveValue(
      "Zed Mobile"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("zed"))
  })
})
