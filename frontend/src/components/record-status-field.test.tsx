import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { RecordStatusField } from "@/components/record-status-field"

describe("RecordStatusField", () => {
  it("returns the focus to the field after its question is declined", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn(async () => undefined)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RecordStatusField
          active
          canEdit
          name="Galaxy S24"
          archiveEffect="It leaves Sell."
          onChange={onChange}
        />
      </QueryClientProvider>
    )

    const field = screen.getByRole("combobox", { name: "Status" })
    await user.click(field)
    await user.click(await screen.findByRole("option", { name: "Archived" }))
    await user.click(
      await screen.findByRole("button", { name: "Keep active" })
    )

    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveTextContent("Active")
    expect(onChange).not.toHaveBeenCalled()
  })
})
