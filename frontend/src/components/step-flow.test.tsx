import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { StepFlow, StepPanel, StepContinue } from "./step-flow"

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

  it("blocks editing and back navigation while posting", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Harness />)
    await user.type(screen.getByLabelText("Name"), "Phone")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    rerender(<Harness pending />)
    expect(screen.getByLabelText("Amount")).toBeDisabled()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  })
  it("keeps an inline cart action guarded and returns focus on Back", async () => {
    const user = userEvent.setup()
    function InlineHarness() {
      const [valid, setValid] = useState(false)
      return (
        <StepFlow
          compact
          steps={[
            {
              title: "Cart",
              description: "Add items",
              valid,
              hint: "Add one item",
              inlineNavigation: true,
            },
            { title: "Payment", description: "Pay" },
          ]}
        >
          <StepPanel step={0}>
            <button onClick={() => setValid(!valid)}>Toggle item</button>
            <StepContinue>Continue to payment</StepContinue>
          </StepPanel>
          <StepPanel step={1}>
            <input aria-label="Tender" />
          </StepPanel>
        </StepFlow>
      )
    }
    render(<InlineHarness />)
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Continue" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toHaveAccessibleDescription("Add one item")
    await user.click(screen.getByRole("button", { name: "Toggle item" }))
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
    expect(screen.getByRole("heading", { name: "Payment" })).toHaveFocus()
    expect(
      screen.queryByRole("button", { name: "Continue to payment" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Toggle item" }))
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(screen.queryByLabelText("Tender")).not.toBeInTheDocument()
  })
})

describe("StepFlow controlled step", () => {
  it("keeps a Money-owned step across remounts and clamps invalidated prerequisites", async () => {
    const user = userEvent.setup()
    function ControlledHarness({
      step,
      onStepChange,
      prerequisite = true,
    }: {
      step: number
      onStepChange: (step: number) => void
      prerequisite?: boolean
    }) {
      const [note, setNote] = useState("draft-note")
      return (
        <StepFlow
          step={step}
          onStepChange={onStepChange}
          steps={[
            {
              title: "Details",
              description: "Enter details",
              valid: prerequisite,
              hint: "Details required",
            },
            { title: "Payment", description: "Record payment" },
            { title: "Review", description: "Confirm" },
          ]}
        >
          <StepPanel step={0}>
            <input
              aria-label="Note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </StepPanel>
          <StepPanel step={1}>
            <input aria-label="Amount" />
          </StepPanel>
          <StepPanel step={2}>
            <button>Post</button>
          </StepPanel>
        </StepFlow>
      )
    }
    function Owner() {
      const [step, setStep] = useState(0)
      const [prerequisite, setPrerequisite] = useState(true)
      const [mounted, setMounted] = useState(true)
      return (
        <>
          <button onClick={() => setMounted(!mounted)}>Toggle flow</button>
          <button onClick={() => setPrerequisite(!prerequisite)}>
            Toggle prerequisite
          </button>
          {mounted ? (
            <ControlledHarness
              step={step}
              onStepChange={setStep}
              prerequisite={prerequisite}
            />
          ) : null}
        </>
      )
    }
    render(<Owner />)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      screen.getByRole("progressbar", { name: "Task progress" })
    ).toHaveAttribute("aria-valuenow", "2")
    // Responsive replacement remounts the flow; the owner-held step survives.
    await user.click(screen.getByRole("button", { name: "Toggle flow" }))
    expect(screen.queryByLabelText("Amount")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Toggle flow" }))
    expect(screen.getByLabelText("Amount")).toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: "Task progress" })
    ).toHaveAttribute("aria-valuenow", "2")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByRole("button", { name: "Post" })).toBeInTheDocument()
    // A background-invalidated prerequisite pulls the owned step back.
    await user.click(
      screen.getByRole("button", { name: "Toggle prerequisite" })
    )
    expect(screen.getByLabelText("Note")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Post" })
    ).not.toBeInTheDocument()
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

  it("renders installed progress with the step label and value", async () => {
    const user = userEvent.setup()
    render(
      <StepFlow steps={steps} showProgress>
        <StepPanel step={0}>Optional fields</StepPanel>
      </StepFlow>
    )
    expect(
      screen.getByRole("progressbar", { name: "Step 1 of 3" })
    ).toHaveAttribute("aria-valuenow", "1")
    expect(
      screen.getByRole("progressbar", { name: "Step 1 of 3" })
    ).toHaveAttribute("aria-valuemax", "3")
    await user.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(
      screen.getByRole("progressbar", { name: "Step 2 of 3" })
    ).toHaveAttribute("aria-valuenow", "2")
  })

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

  it("locks skipping while pending", async () => {
    const onSkip = vi.fn()
    render(
      <StepFlow steps={steps} pending onSkip={onSkip}>
        Fields
      </StepFlow>
    )
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeDisabled()
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Skip for now" }))
    expect(onSkip).not.toHaveBeenCalled()
    expect(screen.getByRole("heading", { name: "Contact" })).toBeInTheDocument()
  })

  it("supports skip beside inline Continue", async () => {
    render(
      <StepFlow steps={[{ ...steps[0]!, inlineNavigation: true }, steps[1]!]}>
        <StepContinue />
      </StepFlow>
    )
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Skip for now" }))
    expect(screen.getByRole("heading", { name: "Documents" })).toHaveFocus()
  })
})
