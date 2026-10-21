import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { Input } from "@/components/ui/input"

import { SettingsGroup, SettingsRow, SettingsSaveBar } from "./settings-rows"
import { settingsRegionOf } from "./settings-region"

describe("SettingsRow", () => {
  it("names plain and grouped controls by their labels and links the description", () => {
    render(
      <SettingsGroup title="Defaults" description="Used on new documents.">
        <SettingsRow
          label="Quote validity"
          description="Days a quote stays open."
          htmlFor="quote-validity"
        >
          {(control) => <Input {...control} />}
        </SettingsRow>
        <SettingsRow label="Paper" highlight="paper">
          {(control) => (
            <div role="radiogroup" {...control}>
              <button type="button">A4</button>
            </div>
          )}
        </SettingsRow>
      </SettingsGroup>
    )
    const group = screen.getByRole("group", { name: "Defaults" })
    expect(group).toHaveAccessibleDescription("Used on new documents.")
    const input = within(group).getByRole("textbox", {
      name: "Quote validity",
    })
    expect(input).toHaveAccessibleDescription("Days a quote stays open.")
    expect(input).not.toHaveAttribute("aria-invalid")
    // The explanation is printed under the label, not hidden behind a button.
    expect(screen.getByText("Days a quote stays open.")).toBeVisible()
    expect(screen.getByText("Days a quote stays open.")).not.toHaveClass(
      "sr-only"
    )
    expect(screen.getByText("Used on new documents.")).toBeVisible()
    expect(within(group).queryByRole("button", { name: /^About / })).toBeNull()

    // A grouped control is named through aria-labelledby and marks its region.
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

  it("keeps a note visible, names a composed label and links both to the control", () => {
    render(
      <SettingsRow
        label={<span>Password</span>}
        labelText="Password"
        description="Used to sign in."
        note="Changing it signs you out on every device."
      >
        {(control) => <button type="button" {...control} />}
      </SettingsRow>
    )
    const note = screen.getByText("Changing it signs you out on every device.")
    expect(note).not.toHaveClass("sr-only")
    expect(
      screen.getByRole("button", { name: "Password" })
    ).toHaveAccessibleDescription(
      "Used to sign in. Changing it signs you out on every device."
    )
    expect(screen.getByText("Used to sign in.")).toBeVisible()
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
})

describe("SettingsSaveBar", () => {
  it("stays hidden with nothing to save, counts changes politely, calls Save and Discard and submits the form without onSave", async () => {
    const empty = render(
      <SettingsSaveBar count={0} onSave={vi.fn()} onDiscard={vi.fn()} />
    )
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull()
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
    empty.unmount()

    const onSave = vi.fn()
    const onDiscard = vi.fn()
    const { rerender, unmount } = render(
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
    unmount()

    const onSubmit = vi.fn((event: SubmitEvent) => event.preventDefault())
    render(
      <form
        onSubmit={(event) => onSubmit(event.nativeEvent as SubmitEvent)}
        aria-label="Settings form"
      >
        <SettingsSaveBar count={1} onDiscard={vi.fn()} saveLabel="Save shop" />
      </form>
    )
    await user.click(screen.getByRole("button", { name: "Save shop" }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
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
})
