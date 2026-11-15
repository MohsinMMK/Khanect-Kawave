import type { ReactNode } from "react"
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
      <button type="button">Elsewhere</button>
    </QueryClientProvider>
  )
}

describe("InlineField", () => {
  it("shows the saved value in an open field in the page's reading direction, with no edit button", () => {
    renderField(
      <InlineField
        label="Name"
        value="Ahmed"
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Ahmed")
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull()
    const field = screen.getByRole("textbox", { name: "Name" })
    expect(field).toHaveAttribute("dir", "auto")
    expect(field).not.toHaveAttribute("autocapitalize")
  })

  it("shows a tick beside the label for a moment after a save", async () => {
    const user = userEvent.setup()
    const { container } = renderField(
      <InlineField
        label="Name"
        value="Ahmed"
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const tick = container.querySelector('[data-slot="record-field-saved"]')
    expect(tick).toHaveAttribute("aria-hidden", "true")
    expect(tick).not.toHaveAttribute("data-visible")

    const field = screen.getByRole("textbox", { name: "Name" })
    await user.type(field, " Ali{Enter}")
    await waitFor(() => expect(tick).toHaveAttribute("data-visible"))

    // Typing again takes the tick away until the next save.
    await user.type(field, "x")
    expect(tick).not.toHaveAttribute("data-visible")
  })

  it("shows plain text to someone who cannot edit", () => {
    renderField(
      <InlineField
        label="Item code"
        value="IPH-15-BLK"
        editor={{ kind: "text", code: true }}
        canEdit={false}
        onSave={vi.fn()}
      />
    )
    const read = screen.getByText("IPH-15-BLK")
    expect(read.tagName).toBe("BDI")
    expect(read).toHaveAttribute("dir", "ltr")
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("types a code left to right without automatic changes", () => {
    renderField(
      <InlineField
        label="Item code"
        value="IPH-15-BLK"
        editor={{ kind: "text", maxLength: 200, code: true }}
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const field = screen.getByRole("textbox", { name: "Item code" })
    expect(field).toHaveValue("IPH-15-BLK")
    expect(field).toHaveAttribute("dir", "ltr")
    expect(field).toHaveAttribute("autocapitalize", "off")
    expect(field).toHaveAttribute("autocorrect", "off")
    expect(field).toHaveAttribute("autocomplete", "off")
    expect(field).toHaveAttribute("spellcheck", "false")
  })

  it("saves a change on Enter and when the person leaves the field", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField label="Name" value="Ahmed" canEdit onSave={onSave} />
    )
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.clear(field)
    await user.type(field, "Aisha{Enter}")
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Aisha"))

    onSave.mockClear()
    await user.type(field, " Khan")
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Aisha Khan"))
  })

  it("does not save when the person leaves without changing anything, and puts the saved value back on Escape", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField label="Name" value="Ahmed" canEdit onSave={onSave} />
    )
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.click(field)
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    expect(onSave).not.toHaveBeenCalled()

    await user.type(field, " typo{Escape}")
    expect(field).toHaveValue("Ahmed")
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    expect(onSave).not.toHaveBeenCalled()
  })

  it("asks before saving when a confirm step is given and puts the saved value back on no", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const confirm = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    renderField(
      <InlineField
        label="Name"
        value="Ahmed"
        canEdit
        confirm={confirm}
        onSave={onSave}
      />
    )
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.clear(field)
    await user.type(field, "Aisha{Enter}")
    await waitFor(() => expect(confirm).toHaveBeenCalledWith("Aisha"))
    await waitFor(() => expect(field).toHaveValue("Ahmed"))
    expect(onSave).not.toHaveBeenCalled()

    await user.clear(field)
    await user.type(field, "Aisha{Enter}")
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Aisha"))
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
        label="Name"
        value="Ahmed"
        canEdit
        confirm={confirm}
        onSave={onSave}
      />
    )
    const field = screen.getByRole("textbox", { name: "Name" })
    await user.clear(field)
    await user.type(field, "Aisha{Enter}{Enter}")
    expect(confirm).toHaveBeenCalledTimes(1)
    answer(true)
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  })

  it("undoes a typed note on Escape, adds a line on Enter and saves on Ctrl or Cmd+Enter in a multiline field", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { rerender } = renderField(
      <InlineField
        label="Notes"
        value="First note"
        editor={{ kind: "multiline", maxLength: 4000 }}
        canEdit
        onSave={onSave}
      />
    )
    const field = screen.getByRole("textbox", { name: "Notes" })
    await user.type(field, " gone{Escape}")
    expect(field).toHaveValue("First note")
    expect(onSave).not.toHaveBeenCalled()

    await user.type(field, "{Enter}Second line")
    expect(field).toHaveValue("First note\nSecond line")
    expect(onSave).not.toHaveBeenCalled()

    await user.keyboard("{Control>}{Enter}{/Control}")
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("First note\nSecond line")
    )

    // The record comes back with the saved note.
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <dl>
          <InlineField
            label="Notes"
            value={"First note\nSecond line"}
            editor={{ kind: "multiline", maxLength: 4000 }}
            canEdit
            onSave={onSave}
          />
        </dl>
      </QueryClientProvider>
    )
    onSave.mockClear()
    const again = screen.getByRole("textbox", { name: "Notes" })
    await user.type(again, " more")
    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("First note\nSecond line more")
    )
  })

  it("saves a choice as soon as it is picked", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Type"
        value="company"
        editor={{
          kind: "select",
          options: [
            { value: "company", label: "Company" },
            { value: "individual", label: "Individual" },
          ],
        }}
        canEdit
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole("combobox", { name: "Type" }))
    await user.click(await screen.findByRole("option", { name: "Individual" }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("individual"))
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it("keeps the choice that is saving when another is picked meanwhile", async () => {
    const user = userEvent.setup()
    let finish: () => void = () => undefined
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    renderField(
      <InlineField
        label="Type"
        value="company"
        editor={{
          kind: "select",
          options: [
            { value: "company", label: "Company" },
            { value: "individual", label: "Individual" },
            { value: "government", label: "Government" },
          ],
        }}
        canEdit
        onSave={onSave}
      />
    )
    const select = screen.getByRole("combobox", { name: "Type" })
    await user.click(select)
    await user.click(await screen.findByRole("option", { name: "Individual" }))
    await waitFor(() => expect(select).toHaveAttribute("aria-busy", "true"))
    // The list keeps its focus and shows the saving choice; it takes no other.
    expect(select).toHaveAttribute("aria-readonly", "true")

    await user.click(select)
    const other = await screen.findByRole("option", { name: "Government" })
    await user.click(other)
    expect(select).toHaveTextContent("Individual")
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith("individual")

    finish()
    await waitFor(() => expect(select).not.toHaveAttribute("aria-busy"))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it("closes an open list on Escape without undoing or leaving the field", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Brand"
        value=""
        placeholder="Needs brand"
        editor={{
          kind: "select",
          options: [{ value: "apple", label: "Apple" }],
        }}
        validate={(value) => (value ? undefined : "Choose a brand.")}
        canEdit
        onSave={onSave}
      />
    )
    const select = screen.getByRole("combobox", { name: "Brand" })
    // A blank saved value starts on its prompt, not the first choice.
    expect(select).toHaveTextContent("Needs brand")
    select.focus()
    await user.keyboard("{Enter}")
    await screen.findByRole("option", { name: "Apple" })
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: "Apple" })).toBeNull()
    )
    expect(onSave).not.toHaveBeenCalled()
  })

  it("names a blank choice from the list and saves it as blank", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Customer group"
        value="vip"
        editor={{
          kind: "select",
          options: [
            { value: "", label: "Default or base price" },
            { value: "vip", label: "VIP" },
          ],
        }}
        canEdit
        onSave={onSave}
      />
    )
    const select = screen.getByRole("combobox", { name: "Customer group" })
    expect(select).toHaveTextContent("VIP")
    await user.click(select)
    await user.click(
      await screen.findByRole("option", { name: "Default or base price" })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(""))
  })

  it("puts the saved choice back when asking first is declined", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Status"
        value="active"
        editor={{
          kind: "select",
          options: [
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ],
        }}
        confirm={() => false}
        canEdit
        onSave={onSave}
      />
    )
    const select = screen.getByRole("combobox", { name: "Status" })
    await user.click(select)
    await user.click(await screen.findByRole("option", { name: "Archived" }))
    await waitFor(() => expect(select).toHaveTextContent("Active"))
    expect(onSave).not.toHaveBeenCalled()
  })

  it("says what a blank field needs when Enter is pressed on it", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Unit"
        value=""
        editor={{ kind: "text" }}
        canEdit
        validate={(value) =>
          value ? undefined : "Add a unit under Units first."
        }
        onSave={onSave}
      />
    )
    await user.type(screen.getByRole("textbox", { name: "Unit" }), "{Enter}")
    expect(
      await screen.findByText("Add a unit under Units first.")
    ).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("keeps the typed value and shows the reason when a save fails", async () => {
    const user = userEvent.setup()
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Someone else changed this customer."))
      .mockResolvedValueOnce(undefined)
    renderField(
      <InlineField label="About" value="Regular" canEdit onSave={onSave} />
    )
    const field = screen.getByRole("textbox", { name: "About" })
    await user.type(field, " buyer{Enter}")
    await screen.findByText("Someone else changed this customer.")
    expect(field).toHaveValue("Regular buyer")
    expect(field).toHaveAttribute("aria-invalid", "true")

    await user.type(field, "{Enter}")
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    expect(onSave).toHaveBeenLastCalledWith("Regular buyer")
  })

  it("drops a just-added extra left blank", async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    renderField(
      <InlineField
        label="Mobile 2"
        value=""
        canEdit
        startEditing
        onCancel={onCancel}
        onSave={vi.fn()}
      />
    )
    expect(screen.getByRole("textbox", { name: "Mobile 2" })).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it("keeps a blank phone row open while its country code list is open", async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Mobile 2"
        value=""
        editor={{ kind: "phone" }}
        canEdit
        startEditing
        onCancel={onCancel}
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole("combobox", { name: "Country code" }))
    await user.click(await screen.findByRole("option", { name: /^India / }))
    expect(onCancel).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()

    await user.type(
      screen.getByRole("textbox", { name: "Mobile 2" }),
      "55551234"
    )
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    expect(onSave).toHaveBeenCalledWith("+91 55551234")
    expect(onCancel).not.toHaveBeenCalled()
  })

  it("saves a typed number once, with the code chosen after typing it", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Mobile"
        value="+974 5555 1234"
        editor={{ kind: "phone" }}
        canEdit
        onSave={onSave}
      />
    )
    const number = screen.getByRole("textbox", { name: "Mobile" })
    await user.clear(number)
    await user.type(number, "66667777")

    await user.click(screen.getByRole("combobox", { name: "Country code" }))
    expect(await screen.findByRole("option", { name: /^India / })).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole("option", { name: /^India / }))
    expect(onSave).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    expect(onSave).toHaveBeenCalledWith("+91 66667777")
  })

  it("still keeps a typed number when the list is closed and the row is left", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderField(
      <InlineField
        label="Mobile"
        value="+974 5555 1234"
        editor={{ kind: "phone" }}
        canEdit
        onSave={onSave}
      />
    )
    const number = screen.getByRole("textbox", { name: "Mobile" })
    await user.clear(number)
    await user.type(number, "66667777")
    await user.click(screen.getByRole("combobox", { name: "Country code" }))
    await screen.findByRole("option", { name: /^India / })
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /^India / })).toBeNull()
    )
    expect(onSave).not.toHaveBeenCalled()
    expect(number).toHaveValue("66667777")

    await user.click(screen.getByRole("button", { name: "Elsewhere" }))
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    expect(onSave).toHaveBeenCalledWith("+974 66667777")
  })

  it("shows a unit after the number", () => {
    renderField(
      <InlineField
        label="Payment terms"
        value="30"
        editor={{ kind: "text", maxLength: 4, suffix: "days" }}
        canEdit
        onSave={vi.fn()}
      />
    )
    expect(screen.getByRole("textbox", { name: "Payment terms" })).toHaveValue(
      "30"
    )
    expect(screen.getByText("days")).toBeInTheDocument()
  })
})
