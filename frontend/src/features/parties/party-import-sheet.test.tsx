import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { PartyImportSheet } from "./party-import-sheet"

const { preview, commit } = vi.hoisted(() => ({
  preview: vi.fn(),
  commit: vi.fn(),
}))
vi.mock("./party-import", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./party-import")>()),
  previewPartyImport: preview,
  commitPartyImport: commit,
}))

function sampleFile() {
  const file = new File(
    ["display_name,role,notes\nSample customer,customer,Example"],
    "parties.csv",
    { type: "text/csv" }
  )
  Object.defineProperty(file, "text", {
    value: async () =>
      "display_name,role,notes\nSample customer,customer,Example",
  })
  return file
}

describe("party import workflow", () => {
  it("previews before saving and reuses the key after an uncertain response", async () => {
    preview.mockResolvedValue({
      preview_token: "preview-token",
      row_count: 1,
      issues: [],
    })
    commit
      .mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockResolvedValueOnce({ parties_created: 1, replayed: true })
    const onCommitted = vi.fn().mockResolvedValue(undefined)
    const onOpenChange = vi.fn()
    render(
      <PartyImportSheet
        open
        onOpenChange={onOpenChange}
        onCommitted={onCommitted}
      />
    )
    const user = userEvent.setup()
    await user.upload(screen.getByLabelText("CSV or Excel file"), sampleFile())
    await user.click(screen.getByRole("button", { name: "Preview import" }))
    expect(
      await screen.findByText("1 customer or supplier ready to import.")
    ).toBeInTheDocument()
    const previewTable = screen.getByRole("table", { name: "Import preview" })
    expect(
      within(previewTable).getByText("Sample customer")
    ).toBeInTheDocument()
    expect(within(previewTable).getByText("Customer")).toBeInTheDocument()
    expect(commit).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole("button", { name: "Import customers and suppliers" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Connection interrupted"
    )
    await user.click(
      screen.getByRole("button", { name: "Import customers and suppliers" })
    )
    await waitFor(() => expect(onCommitted).toHaveBeenCalledOnce())
    expect(commit.mock.calls[0]).toEqual(commit.mock.calls[1])
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("does not allow committing a preview with row errors", async () => {
    preview.mockResolvedValue({
      preview_token: "invalid",
      row_count: 1,
      issues: [{ row_number: 2, message: "Name already exists" }],
    })
    render(
      <PartyImportSheet
        open
        onOpenChange={() => {}}
        onCommitted={async () => {}}
      />
    )
    const user = userEvent.setup()
    await user.upload(screen.getByLabelText("CSV or Excel file"), sampleFile())
    await user.click(screen.getByRole("button", { name: "Preview import" }))
    expect(
      await screen.findByText("Row 2: Name already exists")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Import customers and suppliers" })
    ).toBeDisabled()
  })
})
