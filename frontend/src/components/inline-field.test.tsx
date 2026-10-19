import type { ReactNode } from "react"
import { BarCode02Icon, Note01Icon, UserIcon } from "@hugeicons/core-free-icons"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { InlineField } from "./inline-field"

function renderField(field: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <dl>{field}</dl>
    </QueryClientProvider>
  )
}

describe("InlineField", () => {
  it("reads and types a code left to right without automatic changes", async () => {
    renderField(
      <InlineField
        icon={BarCode02Icon}
        label="Item code"
        value="IPH-15-BLK"
        addLabel="Add item code"
        editor={{ kind: "text", maxLength: 200, code: true }}
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const read = screen.getByText("IPH-15-BLK")
    expect(read.tagName).toBe("BDI")
    expect(read).toHaveAttribute("dir", "ltr")

    await userEvent.click(
      screen.getByRole("button", { name: /^Edit item code/ })
    )
    const field = screen.getByRole("textbox", { name: "Item code" })
    expect(field).toHaveValue("IPH-15-BLK")
    expect(field).toHaveAttribute("dir", "ltr")
    expect(field).toHaveAttribute("autocapitalize", "off")
    expect(field).toHaveAttribute("autocorrect", "off")
    expect(field).toHaveAttribute("autocomplete", "off")
    expect(field).toHaveAttribute("spellcheck", "false")
  })

  it("asks before saving when a confirm step is given and keeps the field open on no", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const confirm = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    renderField(
      <InlineField
        icon={UserIcon}
        label="Name"
        value="Ahmed"
        addLabel="Add name"
        canEdit
        confirm={confirm}
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole("button", { name: /^Edit name/ }))
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.clear(field)
    await user.type(field, "Aisha{Enter}")
    await waitFor(() => expect(confirm).toHaveBeenCalledWith("Aisha"))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Aisha")

    await user.type(screen.getByRole("textbox", { name: "Name" }), "{Enter}")
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Aisha"))
  })

  it("keeps ordinary text in the page's reading direction", async () => {
    renderField(
      <InlineField
        icon={UserIcon}
        label="Name"
        value="Ahmed"
        addLabel="Add name"
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.getByText("Ahmed").tagName).not.toBe("BDI")
    await userEvent.click(screen.getByRole("button", { name: /^Edit name/ }))
    const field = screen.getByRole("textbox", { name: "Name" })
    expect(field).toHaveAttribute("dir", "auto")
    expect(field).not.toHaveAttribute("autocapitalize")
  })

  it("adds a line on Enter, saves on Ctrl or Cmd+Enter and cancels on Escape in a multiline field", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        icon={Note01Icon}
        label="Notes"
        value="First note"
        addLabel="Add notes"
        editor={{ kind: "multiline", maxLength: 4000 }}
        canEdit
        onSave={onSave}
      />
    )

    await user.click(screen.getByRole("button", { name: /^Edit notes/ }))
    const field = screen.getByRole("textbox", { name: "Notes" })
    await user.type(field, "{Enter}Second line")
    expect(field).toHaveValue("First note\nSecond line")
    expect(onSave).not.toHaveBeenCalled()

    await user.keyboard("{Control>}{Enter}{/Control}")
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("First note\nSecond line")
    )
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull()
    )

    onSave.mockClear()
    await user.click(screen.getByRole("button", { name: /^Edit notes/ }))
    await user.type(screen.getByRole("textbox", { name: "Notes" }), " more")
    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("First note more"))

    onSave.mockClear()
    await user.click(screen.getByRole("button", { name: /^Edit notes/ }))
    await user.type(screen.getByRole("textbox", { name: "Notes" }), " gone")
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("says what a blank field needs instead of closing when saved blank", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        icon={UserIcon}
        label="Unit"
        value=""
        addLabel="Add unit"
        editor={{ kind: "select", options: [] }}
        canEdit
        validate={(value) =>
          value ? undefined : "Add a unit under Units first."
        }
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole("button", { name: "Add unit" }))
    await user.click(screen.getByRole("button", { name: "Save unit" }))
    expect(
      await screen.findByText("Add a unit under Units first.")
    ).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("saves once when Enter is pressed again while the confirm question is open", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    let answer: (confirmed: boolean) => void = () => {}
    const confirm = vi.fn(
      () => new Promise<boolean>((resolve) => (answer = resolve))
    )
    renderField(
      <InlineField
        icon={UserIcon}
        label="Name"
        value="Ahmed"
        addLabel="Add name"
        canEdit
        confirm={confirm}
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole("button", { name: /^Edit name/ }))
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.clear(field)
    await user.type(field, "Aisha{Enter}{Enter}")
    expect(confirm).toHaveBeenCalledTimes(1)
    answer(true)
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  })

  it("puts focus back in the field when a save fails, so a retry works from the keyboard", async () => {
    const user = userEvent.setup()
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Someone else changed this customer."))
      .mockResolvedValueOnce(undefined)
    renderField(
      <InlineField
        icon={Note01Icon}
        label="About"
        value="Regular"
        addLabel="Add about"
        editor={{ kind: "multiline", maxLength: 4000 }}
        canEdit
        onSave={onSave}
      />
    )

    await user.click(screen.getByRole("button", { name: /^Edit about/ }))
    await user.type(screen.getByRole("textbox", { name: "About" }), " buyer")
    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await screen.findByText("Someone else changed this customer.")
    const field = screen.getByRole("textbox", { name: "About" })
    await waitFor(() => expect(field).toHaveFocus())

    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    expect(onSave).toHaveBeenLastCalledWith("Regular buyer")
  })
})
