import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { StepFlow, StepPanel } from "./step-flow"

function Harness({
  prerequisite = true,
  pending = false,
  post = () => undefined,
}: {
  prerequisite?: boolean
  pending?: boolean
  post?: () => void
}) {
  const [name, setName] = useState("")
  return (
    <StepFlow
      pending={pending}
      steps={[
        {
          title: "Details",
          description: "Enter name",
          valid: prerequisite && name.trim().length > 0,
          hint: "Name required",
        },
        { title: "Payment", description: "Record payment" },
        { title: "Review", description: "Confirm" },
      ]}
    >
      <StepPanel step={0}>
        <input
          aria-label="Name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </StepPanel>
      <StepPanel step={1}>
        <input aria-label="Amount" />
      </StepPanel>
      <StepPanel step={2}>
        <button onClick={post}>Post</button>
      </StepPanel>
    </StepFlow>
  )
}

describe("StepFlow", () => {
  it("gates sequential steps, preserves drafts going back, and only exposes posting on review", async () => {
    const user = userEvent.setup()
    const post = vi.fn()
    render(<Harness post={post} />)
    expect(
      screen.getByRole("progressbar", { name: "Task progress" })
    ).toHaveAttribute("aria-valuenow", "1")
    expect(screen.queryByText("Enter name")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Amount")).not.toBeInTheDocument()
    expect(screen.queryByText("Post")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(screen.getByLabelText("Name"), "Phone")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: "Task progress" })
    ).toHaveAttribute("aria-valuenow", "2")
    expect(screen.getByRole("heading", { name: "Payment" })).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Name")).toHaveValue("Phone")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.queryByLabelText("Amount")).not.toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Post" }))
    expect(post).toHaveBeenCalledOnce()
  })

  it("returns to a prerequisite invalidated in the background without jumping ahead again", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness />)
    await user.type(screen.getByLabelText("Name"), "Phone")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    rerender(<Harness prerequisite={false} />)
    expect(screen.queryByText("Post")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toHaveValue("Phone")
    rerender(<Harness prerequisite />)
    expect(screen.getByRole("heading", { name: "Details" })).toBeInTheDocument()
  })

  it("blocks editing, back navigation and skipping while posting", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness />)
    await user.type(screen.getByLabelText("Name"), "Phone")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    rerender(<Harness pending />)
    expect(screen.getByLabelText("Amount")).toBeDisabled()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    rerender(<></>)

    const onSkip = vi.fn()
    render(
      <StepFlow
        steps={[
          {
            title: "Contact",
            description: "Optional contact",
            optional: true,
            valid: false,
          },
          { title: "Documents", description: "Document defaults" },
        ]}
        pending
        onSkip={onSkip}
      >
        Fields
      </StepFlow>
    )
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(onSkip).not.toHaveBeenCalled()
    expect(screen.getByRole("heading", { name: "Contact" })).toBeInTheDocument()
  })
})

describe("StepFlow Enter", () => {
  it("continues from a one-line field only when the step is valid, never posts from the last step", async () => {
    const user = userEvent.setup()
    const post = vi.fn()
    render(<Harness post={post} />)
    await user.click(screen.getByLabelText("Name"))
    await user.keyboard("{Enter}")
    expect(screen.getByRole("heading", { name: "Details" })).toBeInTheDocument()
    await user.type(screen.getByLabelText("Name"), "Phone{Enter}")
    expect(screen.getByRole("heading", { name: "Payment" })).toHaveFocus()
    await user.type(screen.getByLabelText("Amount"), "5{Shift>}{Enter}{/Shift}")
    expect(screen.getByRole("heading", { name: "Payment" })).toBeInTheDocument()
    await user.type(screen.getByLabelText("Amount"), "{Enter}")
    expect(screen.getByRole("heading", { name: "Review" })).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(post).not.toHaveBeenCalled()
  })

  it("leaves Enter to text areas, comboboxes, buttons and a pending step", async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <StepFlow
        steps={[
          { title: "Extras", description: "Extras" },
          { title: "Done", description: "Finish" },
        ]}
      >
        <StepPanel step={0}>
          <textarea aria-label="Notes" />
          <input aria-label="Account" role="combobox" />
          <input aria-label="Paid" type="checkbox" />
        </StepPanel>
      </StepFlow>
    )
    await user.type(screen.getByLabelText("Notes"), "one{Enter}two")
    expect(screen.getByLabelText("Notes")).toHaveValue("one\ntwo")
    await user.type(
      screen.getByRole("combobox", { name: "Account" }),
      "{Enter}"
    )
    await user.type(screen.getByLabelText("Paid"), "{Enter}")
    expect(screen.getByRole("heading", { name: "Extras" })).toBeInTheDocument()
    rerender(<Harness pending />)
    screen.getByLabelText("Name").focus()
    await user.keyboard("{Enter}")
    expect(screen.getByRole("heading", { name: "Details" })).toBeInTheDocument()
  })
})

describe("StepFlow opt-in foundations", () => {
  const steps = [
    {
      title: "Contact",
      description: "Optional contact",
      optional: true,
      valid: false,
    },
    { title: "Documents", description: "Document defaults" },
    { title: "Done", description: "Finish" },
  ]

  it("skips optional invalid steps without losing Back or allowing a required invalid step", async () => {
    const user = userEvent.setup()
    const onSkip = vi.fn()
    const onSkipStep = vi.fn()
    render(
      <StepFlow
        steps={[
          { ...steps[0]!, onSkip: onSkipStep },
          { ...steps[1]!, valid: false },
          steps[2]!,
        ]}
        onSkip={onSkip}
      >
        <StepPanel step={0}>
          <input aria-label="Retained optional draft" defaultValue="kept" />
        </StepPanel>
      </StepFlow>
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(onSkip).toHaveBeenCalledExactlyOnceWith(0)
    expect(onSkipStep).toHaveBeenCalledOnce()
    expect(screen.getByRole("heading", { name: "Documents" })).toHaveFocus()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Skip for now" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Retained optional draft")).toHaveValue("kept")
  })
})
