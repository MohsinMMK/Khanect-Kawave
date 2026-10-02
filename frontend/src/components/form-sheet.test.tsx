import { useRef, useState } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"

import { FormSheet } from "./form-sheet"
import { DirectionProvider } from "@/components/ui/direction"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

function SheetHarness({
  fail = false,
  headerClose = false,
}: {
  fail?: boolean
  headerClose?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        Open sheet
      </Button>
      <FormSheet
        mobileClosePlacement={headerClose ? "header" : "footer"}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) {
            setName("")
            setError(null)
          }
        }}
        title="Add item"
        description="Focused create"
        dirty={name.trim() !== ""}
        initialFocusRef={nameRef}
        pending={pending}
        footer={
          <Button type="submit" disabled={pending}>
            Save item
          </Button>
        }
        form={{
          onSubmit: (event) => {
            event.preventDefault()
            setPending(true)
            if (fail) {
              setError("Server rejected")
              setPending(false)
              return
            }
            setPending(false)
            setOpen(false)
            setName("")
          },
        }}
      >
        <Field>
          <FieldLabel htmlFor="sheet-name">Name</FieldLabel>
          <Input
            id="sheet-name"
            ref={nameRef}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "sheet-name-error" : undefined}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {error ? (
          <p id="sheet-name-error" role="alert">
            {error}
          </p>
        ) : (
          <p>
            {Array.from({ length: 30 }, (_, index) => `Line ${index}`).join(
              " "
            )}
          </p>
        )}
      </FormSheet>
    </>
  )
}

describe("FormSheet", () => {
  it("starts an on-demand layered editor closed before opening and focusing its own field", async () => {
    render(
      <>
        <FormSheet
          open
          onOpenChange={() => {}}
          title="Parent profile"
          footer={null}
        >
          <Input aria-label="Parent field" />
        </FormSheet>
        <FormSheet
          motion="layered"
          open
          onOpenChange={() => {}}
          title="Nested editor"
          footer={null}
        >
          <Input aria-label="Editor field" />
        </FormSheet>
      </>
    )
    expect(screen.queryByRole("dialog", { name: "Nested editor" })).toBeNull()
    expect(
      await screen.findByRole("dialog", { name: "Nested editor" })
    ).toBeVisible()
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Editor field" })
      ).toHaveFocus()
    )
  })

  it("focuses first task field when opened and scrolls the body", async () => {
    const user = userEvent.setup()
    render(<SheetHarness />)
    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    const name = await screen.findByLabelText("Name")
    await waitFor(() => expect(name).toHaveFocus())
    expect(document.querySelector('[data-slot="form-sheet-body"]')).toHaveClass(
      "overflow-y-auto"
    )
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toHaveAttribute("data-side", "right")
  })

  it("falls back to first task control when no explicit ref exists", async () => {
    render(
      <FormSheet
        open
        onOpenChange={() => undefined}
        title="Fallback"
        footer={<Button>Save</Button>}
      >
        <Input aria-label="First task" />
      </FormSheet>
    )
    const input = await screen.findByLabelText("First task")
    await waitFor(() => expect(input).toHaveFocus())
  })

  it("asks to discard dirty state and keeps values after a failed submit", async () => {
    const user = userEvent.setup()
    render(<SheetHarness fail />)
    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    await user.type(screen.getByLabelText("Name"), "Phone")
    await user.keyboard("{Escape}")
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Name")).toHaveValue("Phone")
    expect(screen.getByLabelText("Name")).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Server rejected"
    )
    expect(screen.getByLabelText("Name")).toHaveValue("Phone")
    expect(screen.getByText("Add item")).toBeInTheDocument()
  })

  it("uses the RTL end side", async () => {
    const user = userEvent.setup()
    render(
      <DirectionProvider direction="rtl">
        <SheetHarness />
      </DirectionProvider>
    )
    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    expect(
      await screen.findByRole("heading", { name: "Add item" })
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toHaveAttribute("data-side", "left")
  })
})

describe("mobile task drawer", () => {
  it("uses a bottom drawer and preserves dirty values through cancel and failure", async () => {
    const originalWidth = window.innerWidth
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    try {
      const user = userEvent.setup()
      render(<SheetHarness fail headerClose />)
      await user.click(screen.getByRole("button", { name: "Open sheet" }))
      await waitFor(() =>
        expect(
          document.querySelector('[data-slot="drawer-popup"]')
        ).toBeInTheDocument()
      )
      expect(
        document.querySelector('[data-slot="sheet-content"]')
      ).not.toBeInTheDocument()
      await user.type(screen.getByLabelText("Name"), "Phone")
      expect(
        screen
          .getByRole("button", { name: "Close" })
          .closest('[data-slot="drawer-header"]')
      ).not.toBeNull()
      expect(
        document.querySelector('[data-slot="drawer-footer"]')?.textContent
      ).not.toContain("Close")
      await user.click(screen.getByRole("button", { name: "Close" }))
      expect(
        await screen.findByText("Discard unsaved changes?")
      ).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Keep editing" }))
      expect(screen.getByLabelText("Name")).toHaveValue("Phone")
      await user.click(screen.getByRole("button", { name: "Save item" }))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Server rejected"
      )
      await user.keyboard("{Escape}")
      await user.click(await screen.findByRole("button", { name: "Discard" }))
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      )
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      })
    }
  })
})
