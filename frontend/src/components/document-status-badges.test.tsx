import { render, screen } from "@testing-library/react"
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
  it.each([
    ["draft", "Draft", "outline"],
    ["posted", "Posted", "secondary"],
    ["reversed", "Cancelled", "destructive"],
  ] as const)("labels %s documents", (state, label, variant) => {
    render(<DocumentStatusBadge state={state} />)
    expect(screen.getByText(label)).toHaveAttribute("data-variant", variant)
  })

  it.each([
    ["paid", "Paid", "success"],
    ["partially_paid", "Partly paid", "warning"],
    ["unpaid", "Unpaid", "secondary"],
    ["overdue", "Overdue", "warning"],
    ["mystery", "Unavailable", "outline"],
    [null, "Unavailable", "outline"],
  ] as const)("labels payment state %s", (state, label, variant) => {
    render(<PaymentStatusBadge state={state} />)
    expect(screen.getByText(label)).toHaveAttribute("data-variant", variant)
  })

  it("renders no payment badge when payment does not apply", () => {
    const { container } = render(<PaymentStatusBadge state="not_applicable" />)
    expect(container).toBeEmptyDOMElement()
    expect(paymentStatusPresentation("not_applicable")).toBeNull()
  })

  it("keeps planned-sale wording and adds Declined for a declined revision", () => {
    expect(salesWorkStatusLabel("partially_fulfilled")).toBe("Partly fulfilled")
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
