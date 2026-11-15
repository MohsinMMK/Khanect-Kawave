import type { ComponentProps } from "react"
import userEvent from "@testing-library/user-event"
import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import type { RenderDocument } from "@/lib/render-document"
import { DocumentDetail } from "./document-detail"
import { lineIdentityLines } from "@/lib/line-identity"
import type {
  DocumentLineView,
  DocumentView,
  LineIdentityView,
} from "@/lib/types"
import { unrecordedLineIdentity } from "@/lib/types"

// The component links with TanStack Link; these tests render it without a
// router, so Link becomes a plain anchor with the route's resolved href.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    ...props
  }: ComponentProps<"a"> & {
    to: string
    params?: Record<string, string>
    search?: Record<string, string | undefined>
  }) => {
    let path = to
    for (const [key, value] of Object.entries(params ?? {})) {
      path = path.replace(`$${key}`, encodeURIComponent(value))
    }
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(search ?? {})) {
      if (value !== undefined) query.set(key, value)
    }
    const text = query.toString()
    return <a {...props} href={text ? `${path}?${text}` : path} />
  },
}))

function identity(
  partial: Partial<LineIdentityView> &
    Pick<LineIdentityView, "recorded_at_posting">
): LineIdentityView {
  return { ...unrecordedLineIdentity, ...partial }
}

function deviceLine(
  overrides: Partial<DocumentLineView> = {}
): DocumentLineView {
  return {
    line_no: 1,
    line_kind: "device",
    variant_id: "v1",
    device_id: "d1",
    service_id: null,
    quantity: "1",
    unit_price: "1500.00",
    unit_cost: "1000.00",
    line_amount: "1500.00",
    memo: "",
    identity: identity({
      recorded_at_posting: true,
      product_name: "QA Phone",
      variant_name: "128GB",
      sku: "QA-PHONE",
      imeis: ["111111111111111", "222222222222222"],
    }),
    ...overrides,
  }
}

function saleDoc(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "per1",
    party_id: "p1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-01-01T00:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [deviceLine()],
    journal_lines: [
      {
        line_no: 1,
        account_id: "acc-cogs",
        debit: "1000.00",
        credit: "0.00",
        party_id: null,
        memo: "cogs",
      },
    ],
    settlements: [
      {
        id: "s-cash",
        method: "cash",
        amount: "1000.00",
        terminal_reference: null,
        cash_session_id: null,
      },
    ],
    original_on_account: "550.00",
    ...overrides,
  }
}

describe("DocumentDetail", () => {
  it("hides cost and GL from print DOM when present on screen and omits redacted fields for cashier receipts", async () => {
    {
      render(<DocumentDetail document={saleDoc()} />)
      // Unit cost shows on screen; the Items section hides its column in print.
      const cost = screen.getByRole("columnheader", { name: /Unit cost/ })
      expect(cost).toHaveAttribute("data-col", "unit_cost")
      let printRule: Element | null = cost
      while (printRule && !printRule.className.toString().includes("print:"))
        printRule = printRule.parentElement
      expect(printRule?.className).toContain(
        "print:[&_[data-col=unit\\_cost]]:hidden"
      )
      // Accounting entries are technical: collapsed until staff open them.
      expect(screen.queryByText("acc-cogs")).not.toBeInTheDocument()
      await userEvent.click(
        screen.getByRole("button", {
          name: "Technical details · Accounting entries",
        })
      )
      expect(screen.getByText("acc-cogs").closest(".no-print")).not.toBeNull()
      expect(screen.getByText("cogs")).toBeInTheDocument()
    }
    cleanup()
    {
      render(
        <DocumentDetail
          document={saleDoc({
            journal_id: "j1",
            lines: [deviceLine({ unit_cost: null })],
            journal_lines: [],
          })}
        />
      )
      expect(
        screen.queryByRole("columnheader", { name: /Unit cost/ })
      ).not.toBeInTheDocument()
      expect(screen.queryByText("acc-cogs")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("columnheader", { name: "Account" })
      ).not.toBeInTheDocument()
    }
    cleanup()
    {
      // The record page shows cost on screen as anywhere else; its printed
      // customer copy leaves the column out through the same print rule.
      render(<DocumentDetail document={saleDoc()} presentation="page" />)
      const cost = screen.getByRole("columnheader", { name: /Unit cost/ })
      expect(cost.closest("[class*='data-col=unit']")?.className).toContain(
        "print:[&_[data-col=unit\\_cost]]:hidden"
      )
    }
  })

  it("prints posted identity name SKU dual IMEI not later catalog rename", () => {
    render(
      <DocumentDetail
        document={saleDoc({
          lines: [
            deviceLine(),
            {
              line_no: 2,
              line_kind: "service",
              variant_id: null,
              device_id: null,
              service_id: "svc1",
              quantity: "1",
              unit_price: "50.00",
              unit_cost: null,
              line_amount: "50.00",
              memo: "",
              identity: identity({
                recorded_at_posting: true,
                service_name: "QA Setup",
              }),
            },
          ],
        })}
      />
    )
    expect(screen.getByText("QA Phone 128GB")).toBeInTheDocument()
    expect(screen.getByText("Item code QA-PHONE")).toBeInTheDocument()
    expect(screen.getByText("IMEI 111111111111111")).toBeInTheDocument()
    expect(screen.getByText("IMEI 222222222222222")).toBeInTheDocument()
    expect(screen.getByText("QA Setup")).toBeInTheDocument()
    expect(screen.queryByText("RENAMED PHONE")).not.toBeInTheDocument()
    expect(screen.queryByText("d1")).not.toBeInTheDocument()

    const parts = lineIdentityLines(
      deviceLine({
        identity: identity({
          recorded_at_posting: true,
          product_name: "QA Phone",
          sku: "QA-PHONE",
          imeis: ["111111111111111"],
        }),
      })
    )
    expect(parts).toEqual([
      "QA Phone",
      "Item code QA-PHONE",
      "IMEI 111111111111111",
    ])
    expect(parts.join(" ")).not.toContain("RENAMED")
  })

  it("shows an honest missing-snapshot fallback and a reversal line total as negated copied economics", () => {
    render(
      <DocumentDetail
        document={saleDoc({
          lines: [
            deviceLine({
              identity: unrecordedLineIdentity,
            }),
          ],
        })}
      />
    )
    expect(
      screen.getByText("IMEI or serial number not recorded")
    ).toBeInTheDocument()
    expect(screen.queryByText("QA Phone 128GB")).not.toBeInTheDocument()
    expect(screen.queryByText("Item code QA-PHONE")).not.toBeInTheDocument()

    cleanup()
    render(
      <DocumentDetail
        document={saleDoc({
          id: "rv-1",
          doc_type: "reversal",
          doc_number: "RV-1",
          lines: [
            deviceLine({
              line_kind: "accessory",
              device_id: null,
              quantity: "-2.0000",
              unit_price: "10.00",
              unit_cost: "10.00",
              line_amount: "-20.00",
              identity: identity({
                recorded_at_posting: true,
                product_name: "QA Case",
                variant_name: "Clear",
                sku: "QA-CASE",
                imeis: [],
              }),
            }),
          ],
          journal_lines: [],
          settlements: [],
        })}
      />
    )
    expect(screen.getByText("-2")).toBeInTheDocument()
    expect(screen.getAllByText("-QAR 20.00").length).toBeGreaterThan(0)
    expect(screen.getAllByText("QAR 10.00").length).toBeGreaterThan(0)
    expect(screen.getByText(/Line total/)).toBeInTheDocument()
    expect(screen.queryByText("QAR 20.00")).not.toBeInTheDocument()
  })

  it("shows the base unit captured on a posted quantity line and links the current party name to its party detail", () => {
    render(
      <DocumentDetail
        document={saleDoc({
          doc_type: "supplier_purchase",
          lines: [
            deviceLine({
              line_kind: "accessory",
              device_id: null,
              quantity: "1.0000",
              identity: identity({
                recorded_at_posting: true,
                product_name: "QA Rice",
                variant_name: "Premium",
                sku: "QA-RICE-KG",
                base_unit_name: "Kilogram",
                base_unit_symbol: "kg",
                imeis: [],
              }),
            }),
          ],
        })}
      />
    )
    expect(screen.getByText("1 kg")).toBeInTheDocument()

    cleanup()
    render(<DocumentDetail document={saleDoc()} partyName="RENAMED PARTY" />)
    expect(
      screen.getByText("Customer or supplier", { exact: true })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "RENAMED PARTY" })).toHaveAttribute(
      "href",
      "/parties/p1"
    )
    expect(screen.queryByText(/^Party:/)).not.toBeInTheDocument()
    cleanup()
    render(
      <DocumentDetail
        document={saleDoc({ doc_type: "supplier_purchase" })}
        partyName="Gulf Parts"
      />
    )
    expect(screen.getByRole("link", { name: "Gulf Parts" })).toHaveAttribute(
      "href",
      "/suppliers?supplier=p1"
    )
  })

  it("prints posted original on-account from DTO not tender gap or open balance, after trade-in offset and on a signed return", () => {
    {
      render(
        <DocumentDetail
          document={saleDoc({
            lines: [
              deviceLine(),
              {
                line_no: 2,
                line_kind: "service",
                variant_id: null,
                device_id: null,
                service_id: "svc1",
                quantity: "1",
                unit_price: "50.00",
                unit_cost: null,
                line_amount: "50.00",
                memo: "",
                identity: identity({
                  recorded_at_posting: true,
                  service_name: "QA Setup",
                }),
              },
              {
                line_no: 3,
                line_kind: "account",
                variant_id: null,
                device_id: null,
                service_id: null,
                quantity: "1",
                unit_price: "100.00",
                unit_cost: null,
                line_amount: "100.00",
                memo: "discount",
                identity: unrecordedLineIdentity,
              },
            ],
            settlements: [
              {
                id: "s-cash",
                method: "cash",
                amount: "1000.00",
                terminal_reference: null,
                cash_session_id: null,
              },
            ],
            original_on_account: "450.00",
          })}
        />
      )
      expect(screen.getByText(/Original on-account amount/)).toBeInTheDocument()
      expect(screen.getByText("QAR 450.00")).toBeInTheDocument()
      expect(screen.queryByText("QAR 650.00")).not.toBeInTheDocument()
      expect(
        screen.queryByText("On account (original)")
      ).not.toBeInTheDocument()
    }
    cleanup()
    {
      const { rerender } = render(
        <DocumentDetail
          document={saleDoc({
            offset_amount: "800.00",
            original_on_account: "800.00",
            settlements: [
              {
                id: "s-cash",
                method: "cash",
                amount: "2000.00",
                terminal_reference: null,
                cash_session_id: null,
              },
            ],
          })}
        />
      )
      expect(
        screen.getByText(/Original on-account amount/).closest("div")
      ).toHaveTextContent("QAR 800.00")
      rerender(
        <DocumentDetail
          document={saleDoc({
            id: "sr-1",
            doc_type: "sale_return",
            doc_number: "SR-1",
            original_on_account: "-550.00",
            settlements: [],
          })}
        />
      )
      expect(screen.getByText(/Original on-account amount/)).toBeInTheDocument()
      expect(screen.getByText("-QAR 550.00")).toBeInTheDocument()
    }
  })
})

describe("generic frozen document dates", () => {
  it("prints supplier effective date separately from actual recording and labels a missing historical date without borrowing the live one", () => {
    const frozen: RenderDocument = {
      contract_version: 1,
      document_id: "purchase",
      document_type: "supplier_purchase",
      document_number: "PO-1",
      snapshot_version: 1,
      identity_provenance: "recorded_at_issue",
      issuer: { name: "Frozen shop", address: null, phone: null, email: null },
      customer: null,
      party_id: "p1",
      currency: "QAR",
      issued_at: "2026-10-02T10:00:00Z",
      transaction_date: "2026-06-01",
      transaction_date_source: "explicit",
      tax_status: "not_configured",
      tax_applied: false,
      lines: [],
      amounts: {
        subtotal: "0.00",
        discount: "0.00",
        tax: "0.00",
        total: "0.00",
      },
      original_on_account: "0.00",
      terms: { payment_terms_days: null, due_on: null, provenance: "unknown" },
      references: { originating_document_id: null, linked_document_id: null },
    }
    const withInternalFields = {
      ...frozen,
      backdate_reason: "PRIVATE-DATE-REASON",
      transaction_sequence: 884414,
    }
    const { container } = render(
      <DocumentDetail
        document={saleDoc({
          doc_type: "supplier_purchase",
          posted_at: "2030-01-01T00:00:00Z",
          render_document: withInternalFields,
        })}
      />
    )
    expect(container).toHaveTextContent("Date1 June 2026")
    expect(container).toHaveTextContent("Date entered by staff.")
    expect(container).toHaveTextContent("Saved at")
    expect(container).toHaveTextContent("13:00")
    expect(container).not.toHaveTextContent("2030")
    expect(container).not.toHaveTextContent("PRIVATE-DATE-REASON")
    expect(container).not.toHaveTextContent("884414")

    cleanup()
    render(<DocumentDetail document={saleDoc()} />)
    expect(screen.getByText("Original date unavailable")).toBeInTheDocument()
    expect(screen.getByText("Saved at")).toBeInTheDocument()
    expect(screen.getByText("1 Jan 2026, 03:00")).toBeInTheDocument()
  })
})
