import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { CashSessionView } from "@/lib/types"
import { SalePaymentFields } from "./sale-payment-fields"

const openTill: CashSessionView = {
  id: "open-till",
  status: "open",
  opened_by_user_id: "owner",
  opened_at: "2026-10-09T22:50:43Z",
  closed_at: null,
  opening_cash: "100.00",
  counted_cash: null,
  expected_cash: null,
  variance_amount: null,
  notes: "",
}

describe("SalePaymentFields", () => {
  it("shows applied cash attribution with either next method", async () => {
    for (const method of ["card", "bank"] as const) {
      const onChange = vi.fn()
      const onMethodChange = vi.fn()
      const value = {
        ...EMPTY_SETTLEMENT,
        cash: "20.00",
        cash_session_id: "closed-till",
      }
      const { unmount } = render(
        <SalePaymentFields
          value={value}
          onChange={onChange}
          appliedPayments={[{ id: 1, method: "cash", amount: "20.00" }]}
          onRemove={vi.fn()}
          method={method}
          onMethodChange={onMethodChange}
          amount="10.00"
          onAmountChange={vi.fn()}
          remaining="10.00"
          onApply={vi.fn()}
          canApply
          received=""
          onReceivedChange={vi.fn()}
          sessions={[openTill]}
          requireTillSelection
        />
      )
      const user = userEvent.setup()
      await user.click(screen.getByRole("combobox", { name: "Till" }))
      await user.click(
        await screen.findByRole("option", {
          name: "Till opened 10 Oct 2026, 01:50",
        })
      )
      expect(screen.getByRole("combobox", { name: "Till" })).toBeInTheDocument()
      expect(onChange).toHaveBeenCalledWith({
        ...value,
        cash_session_id: "open-till",
      })
      expect(onMethodChange).not.toHaveBeenCalled()
      expect(
        screen.queryByLabelText("Cash handed over")
      ).not.toBeInTheDocument()
      unmount()
    }
  })
})
