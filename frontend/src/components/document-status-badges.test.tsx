import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import {
  paymentStatusPresentation,
  quoteStatusPresentation,
  salesWorkStatusLabel,
} from "@/lib/document-status"
import {
  DocumentStatusBadge,
  PaymentStatusBadge,
  QuoteStatusBadge,
} from "./document-status-badges"

describe("document status presentation", () => {
  it("labels draft, saved and cancelled documents", () => {
    for (const [state, label, variant] of [
      ["draft", "Draft", "outline"],
      ["posted", "Saved", "secondary"],
      ["reversed", "Cancelled", "destructive"],
    ] as const) {
      const view = render(<DocumentStatusBadge state={state} />)
      expect(screen.getByText(label)).toHaveAttribute("data-variant", variant)
      view.unmount()
    }
  })

  it("labels payment and planned-sale states, omitting payment when it does not apply", () => {
    for (const [state, label, variant] of [
      ["paid", "Paid", "success"],
      ["partially_paid", "Partly paid", "warning"],
      ["unpaid", "Unpaid", "secondary"],
      ["overdue", "Overdue", "warning"],
      ["mystery", "Unavailable", "outline"],
      [null, "Unavailable", "outline"],
    ] as const) {
      const view = render(<PaymentStatusBadge state={state} />)
      expect(screen.getByText(label)).toHaveAttribute("data-variant", variant)
      view.unmount()
    }
    // No payment badge when payment does not apply.
    const { container } = render(<PaymentStatusBadge state="not_applicable" />)
    expect(container).toBeEmptyDOMElement()
    expect(paymentStatusPresentation("not_applicable")).toBeNull()
    cleanup()

    // Planned-sale wording, plus Declined for a declined revision.
    expect(salesWorkStatusLabel("partially_fulfilled")).toBe("Partly invoiced")
    expect(quoteStatusPresentation("accepted")).toEqual({
      label: "Accepted",
      variant: "success",
    })
    expect(quoteStatusPresentation("cancelled").variant).toBe("destructive")
    expect(quoteStatusPresentation("draft", "declined")).toEqual({
      label: "Draft",
      variant: "secondary",
    })
    render(<QuoteStatusBadge status="issued" revisionState="declined" />)
    expect(screen.getByText("Declined")).toHaveAttribute(
      "data-variant",
      "warning"
    )
  })
})
