import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"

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
    expect(group).toHaveAccessibleDescription("Used on new documents.")
    const input = within(group).getByRole("textbox", {
      name: "Quote validity",
    })
    expect(input).toHaveAccessibleDescription("Days a quote stays open.")
    expect(input).not.toHaveAttribute("aria-invalid")
    // The explanation is not printed under the label any more; it sits in
    // the info button's tooltip and in hidden text for assistive technology.
    expect(screen.getByText("Days a quote stays open.")).toHaveClass("sr-only")
    expect(
      within(group).getByRole("button", { name: "About Quote validity" })
    ).toBeInTheDocument()
    expect(
      within(group).getByRole("button", { name: "About Defaults" })
    ).toBeInTheDocument()
  })

  it("shows the description in a tooltip on focus and on click", async () => {
    const user = userEvent.setup()
    render(
      <SettingsRow
        label="Default paper"
        description="A4 or A5 sheets, or an 80 mm receipt roll."
      >
        {(control) => <div role="radiogroup" {...control} />}
      </SettingsRow>
    )
    const info = screen.getByRole("button", { name: "About Default paper" })
    expect(screen.queryByRole("tooltip")).toBeNull()
    await user.tab()
    expect(info).toHaveFocus()
    const tooltip = await screen.findByRole("tooltip")
    expect(tooltip).toHaveTextContent(
      "A4 or A5 sheets, or an 80 mm receipt roll."
    )
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())

    // A tap on a touch screen arrives as a click, which opens it too.
    await user.click(info)
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "A4 or A5 sheets, or an 80 mm receipt roll."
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
    expect(
      screen.getByRole("button", { name: "About Password" })
    ).toBeInTheDocument()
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

  it("puts an inline row's note under its label, beside the switch", () => {
    render(
      <SettingsRow
        label="Trade-ins"
        description="Let customers trade in old phones."
        note="Default for Cashier: on."
        htmlFor="trade-ins"
        inline
      >
        {(control) => <Switch {...control} />}
      </SettingsRow>
    )
    const label = screen
      .getByText("Trade-ins")
      .closest("[data-slot=settings-row-label]")
    expect(label).not.toBeNull()
    expect(
      within(label as HTMLElement).getByText("Default for Cashier: on.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("switch", { name: "Trade-ins" })
    ).toHaveAccessibleDescription(
      "Let customers trade in old phones. Default for Cashier: on."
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

describe("SettingsGroup", () => {
  it("shows a visible note and an action in the heading row", () => {
    render(
      <SettingsGroup
        title="Features"
        note="Changing these does not change saved documents."
        action={<button type="button">Add</button>}
      >
        <p>rows</p>
      </SettingsGroup>
    )
    const group = screen.getByRole("group", { name: "Features" })
    expect(
      within(group).getByRole("heading", { name: "Features", level: 2 })
    ).toBeInTheDocument()
    expect(
      within(group).getByText("Changing these does not change saved documents.")
    ).not.toHaveClass("sr-only")
    expect(within(group).getByRole("button", { name: "Add" })).toBeVisible()
    expect(within(group).queryByRole("button", { name: /About/ })).toBeNull()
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
