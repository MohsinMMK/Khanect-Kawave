import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { Input } from "@/components/ui/input"

import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
  SettingsSaveBar,
} from "./settings-rows"
import { settingsRegionOf } from "./settings-region"

describe("SettingsRow", () => {
  it("names the control by its label and links the description", () => {
    render(
      <SettingsGroup title="Defaults" description="Used on new documents.">
        <SettingsRow
          label="Quote validity"
          description="Days a quote stays open."
          htmlFor="quote-validity"
        >
          {(control) => <Input {...control} />}
        </SettingsRow>
      </SettingsGroup>
    )
    const group = screen.getByRole("group", { name: "Defaults" })
    const input = within(group).getByRole("textbox", {
      name: "Quote validity",
    })
    expect(input).toHaveAccessibleDescription("Days a quote stays open.")
    expect(input).not.toHaveAttribute("aria-invalid")
  })

  it("announces an error at the row and marks the control invalid", () => {
    render(
      <SettingsRow
        label="Invoice number start"
        description="Letters and numbers."
        htmlFor="invoice-prefix"
        error="Use letters and numbers only."
      >
        {(control) => <Input {...control} />}
      </SettingsRow>
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use letters and numbers only."
    )
    const input = screen.getByRole("textbox", { name: "Invoice number start" })
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAccessibleDescription(
      "Letters and numbers. Use letters and numbers only."
    )
  })

  it("names a grouped control through aria-labelledby and marks its region", () => {
    render(
      <SettingsRow label="Paper" highlight="paper">
        {(control) => (
          <div role="radiogroup" {...control}>
            <button type="button">A4</button>
          </div>
        )}
      </SettingsRow>
    )
    const radios = screen.getByRole("radiogroup", { name: "Paper" })
    expect(settingsRegionOf(screen.getByRole("button", { name: "A4" }))).toBe(
      "paper"
    )
    expect(settingsRegionOf(null)).toBeNull()
    expect(radios.closest("[data-settings-region]")).toHaveAttribute(
      "data-settings-region",
      "paper"
    )
  })
})

describe("SettingsSaveBar", () => {
  it("stays hidden with nothing to save", () => {
    render(<SettingsSaveBar count={0} onSave={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull()
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
  })

  it("counts changes politely and calls Save and Discard", async () => {
    const onSave = vi.fn()
    const onDiscard = vi.fn()
    const { rerender } = render(
      <SettingsSaveBar count={1} onSave={onSave} onDiscard={onDiscard} />
    )
    expect(screen.getByRole("status")).toHaveTextContent("1 unsaved change")
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Save" }))
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onDiscard).toHaveBeenCalledTimes(1)

    rerender(
      <SettingsSaveBar count={3} onSave={onSave} onDiscard={onDiscard} />
    )
    expect(screen.getByRole("status")).toHaveTextContent("3 unsaved changes")
  })

  it("locks both buttons while saving and shows the error", () => {
    render(
      <SettingsSaveBar
        count={2}
        pending
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        error="We couldn't save. Try again."
      />
    )
    expect(screen.getByRole("button", { name: /Saving…/ })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We couldn't save. Try again."
    )
  })

  it("submits the surrounding form when no onSave is given", async () => {
    const onSubmit = vi.fn((event: SubmitEvent) => event.preventDefault())
    render(
      <form
        onSubmit={(event) => onSubmit(event.nativeEvent as SubmitEvent)}
        aria-label="Settings form"
      >
        <SettingsSaveBar count={1} onDiscard={vi.fn()} saveLabel="Save shop" />
      </form>
    )
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Save shop" }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe("SettingsList", () => {
  it("renders each record as a list item with its actions", () => {
    render(
      <SettingsList aria-label="Signed-in sessions">
        <SettingsListItem
          title="This device"
          description="Active now"
          actions={<button type="button">Sign out</button>}
        />
        <SettingsListItem title="Phone" />
      </SettingsList>
    )
    const list = screen.getByRole("list", { name: "Signed-in sessions" })
    const items = within(list).getAllByRole("listitem")
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText("Active now")).toBeInTheDocument()
    expect(
      within(items[0]).getByRole("button", { name: "Sign out" })
    ).toBeInTheDocument()
  })
})
