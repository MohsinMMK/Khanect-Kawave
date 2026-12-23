import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import {
  RecordStatusCell,
  RecordStatusField,
} from "@/components/record-status-field"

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
    await user.click(await screen.findByRole("button", { name: "Keep active" }))

    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveTextContent("Active")
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe("RecordStatusCell", () => {
  it("asks once before archiving and saves only on yes", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn(async () => undefined)
    render(
      <RecordStatusCell
        active
        canEdit
        name="Galaxy S24"
        archiveEffect="It leaves Sell."
        onChange={onChange}
      />
    )
    const cell = screen.getByRole("button", { name: "Status: Active" })
    await user.click(cell)
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Archived" })
    )
    expect(
      await screen.findByRole("alertdialog", { name: "Archive Galaxy S24?" })
    ).toBeInTheDocument()
    // The menu is gone behind the question, not waiting under it.
    await waitFor(() => expect(cell).toHaveAttribute("aria-expanded", "false"))
    await user.click(screen.getByRole("button", { name: "Keep active" }))
    expect(onChange).not.toHaveBeenCalled()
    await waitFor(() => expect(cell).toHaveFocus())

    // The cell shows the picked choice until the answer settles, so wait for
    // it to return to Active.
    await user.click(
      await screen.findByRole("button", { name: "Status: Active" })
    )
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Archived" })
    )
    await user.click(await screen.findByRole("button", { name: "Archive" }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(false))
  })

  it("is a plain tag for people who cannot change it", () => {
    render(
      <RecordStatusCell
        active
        canEdit={false}
        name="Galaxy S24"
        onChange={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByText("Active")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
