import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { formatMoney } from "@/lib/money"
import type { ZReport, ZReportView } from "@/lib/types"

import { ZReportPanel } from "./z-report"

function report(overrides: Partial<ZReport> = {}): ZReport {
  return {
    version: 1,
    session_id: "till-1",
    z_number: 1,
    opened_at: "2026-12-03T06:00:00Z",
    opened_by_user_id: "u1",
    until: "2026-12-03T18:00:00Z",
    closed_by_user_id: "u1",
    sales: {
      count: 2,
      items: "40.00",
      discounts: "8.00",
      service_charge: "1.60",
      tips: "3.00",
      net_sales: "33.60",
      total: "36.60",
      average_bill: "18.30",
    },
    order_types: [
      { order_type: "dine_in", count: 1, total: "20.60", guests: 2 },
      { order_type: "takeaway", count: 1, total: "16.00", guests: 0 },
    ],
    payments: [
      { method: "cash", amount: "20.60" },
      { method: "bank_transfer", amount: "10.00" },
      { method: "on_account", amount: "6.00" },
    ],
    returns: { count: 1, amount: "8.00" },
    cancellations: { count: 1, amount: "17.60" },
    cash: {
      opening: "100.00",
      brought_in: "0.00",
      taken_out: "0.00",
      tips_paid_out: "3.00",
      cash_payments: "12.60",
      expected: "109.60",
      counted: "109.00",
      variance: "-0.60",
    },
    ...overrides,
  }
}

function row(section: string, label: string) {
  const group = screen.getByRole("region", { name: section })
  const term = within(group).getByText(label)
  return term.closest("div")!.textContent
}

describe("ZReportPanel", () => {
  it("shows the frozen report with its number, mix, payments and count", () => {
    render(<ZReportPanel view={{ status: "final", report: report() }} />)
    expect(
      screen.getByRole("heading", { name: "Z report 1" })
    ).toBeInTheDocument()
    expect(row("Sales", "Items (2)")).toContain(formatMoney("40.00"))
    expect(row("Sales", "Service charge")).toContain(formatMoney("1.60"))
    expect(row("Sales", "Tips")).toContain(formatMoney("3.00"))
    expect(row("Sales", "Net sales")).toContain(formatMoney("33.60"))
    expect(row("Sales", "Average bill")).toContain(formatMoney("18.30"))
    expect(row("Order types", "Dine in (1)")).toContain(formatMoney("20.60"))
    expect(row("Payments", "Bank transfer")).toContain(formatMoney("10.00"))
    expect(row("Payments", "On account")).toContain(formatMoney("6.00"))
    expect(row("Returns and cancellations", "Cancellations (1)")).toContain(
      formatMoney("17.60")
    )
    expect(row("Cash", "Tips paid out")).toContain(formatMoney("3.00"))
    expect(row("Cash", "Should be in the till")).toContain(
      formatMoney("109.60")
    )
    expect(row("Cash", "Short")).toContain(formatMoney("0.60"))
  })

  it("keeps a quiet shift short while the till is open", () => {
    const quiet = report({
      z_number: null,
      sales: {
        count: 0,
        items: "0.00",
        discounts: "0.00",
        service_charge: "0.00",
        tips: "0.00",
        net_sales: "0.00",
        total: "0.00",
        average_bill: null,
      },
      order_types: [],
      payments: [],
      returns: { count: 0, amount: "0.00" },
      cancellations: { count: 0, amount: "0.00" },
      cash: {
        opening: "50.00",
        brought_in: "0.00",
        taken_out: "0.00",
        tips_paid_out: "0.00",
        cash_payments: "0.00",
        expected: "50.00",
        counted: null,
        variance: null,
      },
    })
    render(<ZReportPanel view={{ status: "live", report: quiet }} />)
    expect(
      screen.getByRole("heading", { name: "Shift so far" })
    ).toBeInTheDocument()
    for (const label of [
      "Service charge",
      "Tips",
      "Average bill",
      "Tips paid out",
      "Counted",
    ])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    for (const section of [
      "Order types",
      "Payments",
      "Returns and cancellations",
    ])
      expect(
        screen.queryByRole("region", { name: section })
      ).not.toBeInTheDocument()
  })

  it("says a till closed before Z reports has none, and ignores a stray reply", () => {
    const { rerender, container } = render(
      <ZReportPanel view={{ status: "unavailable", report: null }} />
    )
    expect(
      screen.getByText("This till closed before Z reports, so it has none.")
    ).toBeInTheDocument()
    rerender(<ZReportPanel view={{ ok: true } as unknown as ZReportView} />)
    expect(container).toBeEmptyDOMElement()
  })
})
