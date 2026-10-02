import { useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import type {
  TransactionDateDraft,
  TransactionDateRules,
} from "@/lib/transaction-date"
import { TransactionDateFields } from "./transaction-date-fields"

const rules: TransactionDateRules = {
  businessToday: "2026-10-02",
  period: { startsOn: "2026-06-01", endsOn: "2026-10-31", isOpen: true },
  earliestAllowedDate: "2026-06-10",
  canBackdate: true,
  historicalUnsupportedReason: null,
  reasonCharacterLimit: 100,
}
function Form({ serverError }: { serverError?: string }) {
  const [value, setValue] = useState<TransactionDateDraft>({
    date: "2026-06-15",
    reason: "Recorded late",
  })
  return (
    <TransactionDateFields
      idPrefix="test"
      rules={rules}
      value={value}
      onChange={setValue}
      serverError={serverError}
    />
  )
}

describe("shared transaction date fields", () => {
  it("labels business date and recorded time separately and connects visible errors", () => {
    render(
      <TransactionDateFields
        idPrefix="test"
        rules={rules}
        value={{ date: "2026-06-09", reason: "" }}
        onChange={vi.fn()}
      />
    )
    const date = screen.getByLabelText("Transaction date")
    expect(date).toHaveAttribute("aria-invalid", "true")
    expect(date).toHaveAccessibleDescription(
      expect.stringContaining("Recorded time is set when you post")
    )
    expect(date).toHaveAccessibleDescription(
      expect.stringContaining("earlier than 2026-06-10")
    )
    expect(date).toHaveAccessibleDescription(
      expect.stringContaining("Selected period: 2026-06-01 to 2026-10-31")
    )
    expect(date).toHaveAttribute("min", "2026-06-10")
    expect(date).toHaveAttribute("max", "2026-10-02")
  })
  it("retains edits and presents server rejection without translating it into success", () => {
    const view = render(<Form />)
    fireEvent.change(screen.getByLabelText("Reason for earlier date"), {
      target: { value: "Retained explanation" },
    })
    view.rerender(
      <Form serverError="The business already has later activity." />
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The business already has later activity."
    )
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-06-15")
    expect(screen.getByLabelText("Reason for earlier date")).toHaveValue(
      "Retained explanation"
    )
  })
  it("states unsupported history explicitly and preserves the selected earlier date", () => {
    render(
      <TransactionDateFields
        idPrefix="test"
        rules={{
          ...rules,
          historicalUnsupportedReason:
            "Returns support today's transaction date only.",
        }}
        value={{ date: "2026-06-15", reason: "" }}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-06-15")
    expect(
      screen.getByText("Returns support today's transaction date only.")
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
  })
  it("makes today-only permissions read-only without silently clearing an earlier draft", () => {
    render(
      <TransactionDateFields
        idPrefix="test"
        rules={{ ...rules, canBackdate: false }}
        value={{ date: "2026-06-15", reason: "Retained reason" }}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByLabelText("Transaction date")).toBeDisabled()
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-06-15")
    expect(
      screen.getByLabelText("Transaction date")
    ).toHaveAccessibleDescription(
      expect.stringContaining("You do not have permission")
    )
  })
  it("warns that posting today ends the earlier-date window while leaving the draft omitted", () => {
    const changed = vi.fn()
    render(
      <TransactionDateFields
        idPrefix="test"
        rules={rules}
        value={{ date: "", reason: "" }}
        onChange={changed}
      />
    )
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-10-02")
    expect(screen.getByRole("status")).toHaveTextContent(
      "Posting today prevents entering earlier transaction dates afterward."
    )
    expect(changed).not.toHaveBeenCalled()
  })
  it("blocks changes while pending or rules are unavailable", () => {
    const changed = vi.fn()
    const view = render(
      <TransactionDateFields
        idPrefix="test"
        rules={rules}
        value={{ date: "2026-06-15", reason: "Reason" }}
        onChange={changed}
        pending
      />
    )
    expect(screen.getByLabelText("Transaction date")).toBeDisabled()
    expect(screen.getByLabelText("Reason for earlier date")).toBeDisabled()
    view.rerender(
      <TransactionDateFields
        idPrefix="test"
        rules={null}
        value={{ date: "", reason: "" }}
        onChange={changed}
      />
    )
    expect(screen.getByLabelText("Transaction date")).toBeDisabled()
    expect(
      screen.getByText(/Transaction date rules unavailable/)
    ).toBeInTheDocument()
    expect(changed).not.toHaveBeenCalled()
  })
})

it.each(["2026-10-02", ""])(
  "keeps the earlier reason visible and clearable after selecting today/default %j",
  (date) => {
    render(<Form />)
    fireEvent.change(screen.getByLabelText("Transaction date"), {
      target: { value: date },
    })
    const reason = screen.getByLabelText("Reason for earlier date")
    expect(reason).toHaveValue("Recorded late")
    expect(reason).not.toBeRequired()
    expect(reason).toHaveAttribute("aria-invalid", "true")
    expect(reason).toHaveAccessibleDescription(
      expect.stringContaining("Clear this retained reason")
    )
    fireEvent.change(reason, { target: { value: "" } })
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Clear this retained reason/)
    ).not.toBeInTheDocument()
  }
)
