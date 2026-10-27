import { useRef, useState } from "react"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { FormSheet } from "./form-sheet"
import { StepFlow, StepPanel } from "./step-flow"
import { TaskActionBar } from "./task-action-bar"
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

/** An item sheet whose Photos editor opens inside it, as in the catalog. */
function StackHarness() {
  const [itemOpen, setItemOpen] = useState(true)
  const [photosOpen, setPhotosOpen] = useState(false)
  const [caption, setCaption] = useState("")
  return (
    <FormSheet
      open={itemOpen}
      onOpenChange={setItemOpen}
      title="Item"
      footer={null}
    >
      <Button type="button" onClick={() => setPhotosOpen(true)}>
        Open photos
      </Button>
      {photosOpen ? (
        <FormSheet
          open
          onOpenChange={(next) => {
            if (next) return
            setPhotosOpen(false)
            setCaption("")
          }}
          title="Photos"
          dirty={caption !== ""}
          footer={null}
        >
          <Field>
            <FieldLabel htmlFor="photo-caption">Caption</FieldLabel>
            <Input
              id="photo-caption"
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
            />
          </Field>
        </FormSheet>
      ) : null}
    </FormSheet>
  )
}

/**
 * The open sheet titled `name`. Lower sheets are hidden from assistive tech
 * while one is open above, so they cannot be found by role and name.
 */
function querySheet(name: string) {
  return (
    [
      ...document.querySelectorAll<HTMLElement>('[data-slot="sheet-content"]'),
    ].find(
      (sheet) =>
        sheet.querySelector('[data-slot="sheet-title"]')?.textContent === name
    ) ?? null
  )
}

function getSheet(name: string) {
  const sheet = querySheet(name)
  if (!sheet) throw new Error(`No open sheet titled ${name}`)
  return sheet
}

const findSheet = (name: string) => waitFor(() => getSheet(name))

/** Gives a sheet popup a layout box, which jsdom does not compute. */
function placeSheet(element: Element, left: number, width: number) {
  Object.defineProperty(element, "offsetLeft", {
    configurable: true,
    value: left,
  })
  Object.defineProperty(element, "offsetWidth", {
    configurable: true,
    value: width,
  })
  element.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: left, y: 8, width, height: 784 })
}

describe("sheet stack", () => {
  it("keeps the lower sheet in view, closes down to a pressed sheet and asks before losing changes", async () => {
    const user = userEvent.setup()
    render(<StackHarness />)
    const openPhotos = async () => {
      await user.click(
        await screen.findByRole("button", { name: "Open photos" })
      )
      return findSheet("Photos")
    }

    const photos = await openPhotos()
    const item = getSheet("Item")
    expect(item).toHaveAttribute("data-stack", "below")
    expect(photos).not.toHaveAttribute("data-stack")
    expect(
      document.querySelector('[data-slot="sheet-overlay"]')
    ).toHaveAttribute("data-stack", "base")
    // Two 672px sheets at the right edge of a 1280px screen: the lower one
    // slides left until 22% of it shows.
    placeSheet(item, 600, 672)
    placeSheet(photos, 600, 672)
    window.dispatchEvent(new Event("resize"))
    expect(item.style.transform).toBe("translateX(-148px)")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(querySheet("Photos")).toBeNull())
    expect(getSheet("Item")).toBeVisible()
    expect(item).not.toHaveAttribute("data-stack")
    expect(item.style.transform).toBe("")

    await openPhotos()
    await user.click(getSheet("Item"))
    await waitFor(() => expect(querySheet("Photos")).toBeNull())
    expect(getSheet("Item")).toBeVisible()

    await openPhotos()
    await user.type(screen.getByLabelText("Caption"), "Front")
    const backdrop = document.querySelector('[data-slot="sheet-overlay"]')!
    await user.click(backdrop)
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    // The prompt nests in the Photos sheet, so the Item sheet still counts
    // Photos as the sheet over it (on phones this keeps its strip).
    expect(getSheet("Photos")).toHaveAttribute("data-nested-dialog-open")
    expect(getSheet("Item")).toHaveAttribute("data-nested-dialog-open")
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Caption")).toHaveValue("Front")
    expect(getSheet("Item")).toBeVisible()
    expect(getSheet("Item")).toHaveAttribute("data-stack", "below")

    await user.click(backdrop)
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    await waitFor(() => expect(querySheet("Item")).toBeNull())
    expect(querySheet("Photos")).toBeNull()
  })

  it("closes only the top of two sheets opened side by side on Escape or a press on the lower one", async () => {
    const user = userEvent.setup()
    function Siblings() {
      const [customerOpen, setCustomerOpen] = useState(true)
      const [invoiceOpen, setInvoiceOpen] = useState(true)
      return (
        <>
          <FormSheet
            open={customerOpen}
            onOpenChange={setCustomerOpen}
            title="Customer"
            footer={null}
          >
            <p>Customer details</p>
          </FormSheet>
          <FormSheet
            open={invoiceOpen}
            onOpenChange={setInvoiceOpen}
            title="Invoice"
            footer={null}
          >
            <p>Invoice lines</p>
          </FormSheet>
          <Button type="button" onClick={() => setInvoiceOpen(true)}>
            Reopen invoice
          </Button>
        </>
      )
    }
    render(<Siblings />)
    await findSheet("Invoice")
    const overlays = document.querySelectorAll('[data-slot="sheet-overlay"]')
    expect(overlays[0]).toHaveAttribute("data-stack", "base")
    expect(overlays[1]).toHaveAttribute("data-stack", "upper")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(querySheet("Invoice")).toBeNull())
    expect(getSheet("Customer")).toBeVisible()

    act(() => {
      screen.getByText("Reopen invoice").click()
    })
    await findSheet("Invoice")
    placeSheet(getSheet("Customer"), 452, 672)
    placeSheet(getSheet("Invoice"), 600, 672)
    // The invoice's clear backdrop lies over the customer's strip.
    await user.pointer({
      keys: "[MouseLeft]",
      target: document.querySelectorAll('[data-slot="sheet-overlay"]')[1],
      coords: { clientX: 500, clientY: 300 },
    })
    await waitFor(() => expect(querySheet("Invoice")).toBeNull())
    expect(getSheet("Customer")).toBeVisible()
  })
})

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

  it("focuses the first task field, scrolls the body and falls back to the first control without a ref", async () => {
    const user = userEvent.setup()
    const harness = render(<SheetHarness />)
    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    const name = await screen.findByLabelText("Name")
    await waitFor(() => expect(name).toHaveFocus())
    expect(document.querySelector('[data-slot="form-sheet-body"]')).toHaveClass(
      "overflow-y-auto"
    )
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toHaveAttribute("data-side", "right")
    harness.unmount()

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

  it("opens a saved record on its title, not inside its open fields", async () => {
    render(
      <FormSheet
        open
        onOpenChange={() => undefined}
        title="Al Noor Trading"
        footer={<Button>Close</Button>}
      >
        <div data-slot="record-field">
          <Input aria-label="Record name" />
        </div>
      </FormSheet>
    )
    const title = await screen.findByRole("heading", {
      name: "Al Noor Trading",
    })
    await waitFor(() => expect(title).toHaveFocus())
    expect(screen.getByLabelText("Record name")).not.toHaveFocus()
  })

  it("asks to discard dirty state, keeps values after a failed submit and uses the RTL end side", async () => {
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

    cleanup()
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

  it("asks again after a Discard when the parent reopens the sheet", async () => {
    const user = userEvent.setup()
    render(<SheetHarness />)
    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    await user.type(await screen.findByLabelText("Name"), "Phone")
    await user.keyboard("{Escape}")
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Add item" })).toBeNull()
    )

    await user.click(screen.getByRole("button", { name: "Open sheet" }))
    await user.type(await screen.findByLabelText("Name"), "Cable")
    await user.keyboard("{Escape}")
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toHaveValue("Cable")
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

describe("task actions inside a sheet", () => {
  it("keeps a StepFlow action bar contained without stepFooter", async () => {
    render(
      <>
        <TaskActionBar>
          <Button type="button">Page action</Button>
        </TaskActionBar>
        <FormSheet
          open
          onOpenChange={() => {}}
          title="Move stock"
          footer={null}
        >
          <StepFlow
            steps={[
              { title: "Items", description: "" },
              { title: "Review", description: "" },
            ]}
          >
            <StepPanel step={0}>
              <Input aria-label="Quantity" />
            </StepPanel>
          </StepFlow>
        </FormSheet>
      </>
    )
    const sheet = await screen.findByRole("dialog", { name: "Move stock" })
    expect(
      sheet.querySelector('[data-slot="task-action-bar"]')
    ).toHaveAttribute("data-mobile-presentation", "contained")
    expect(
      screen
        .getByRole("button", { name: "Page action", hidden: true })
        .closest('[data-slot="task-action-bar"]')
    ).toHaveAttribute("data-mobile-presentation", "dock")
  })
})

describe("presentation across the phone breakpoint", () => {
  function ResizeHarness({ keepMounted = true }: { keepMounted?: boolean }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <Button type="button" onClick={() => setOpen(true)}>
          Open draft
        </Button>
        <FormSheet
          open={open}
          onOpenChange={setOpen}
          title="Draft"
          keepMounted={keepMounted}
          footer={null}
        >
          <Input aria-label="Draft note" />
        </FormSheet>
      </>
    )
  }

  const originalWidth = window.innerWidth
  const originalMatchMedia = window.matchMedia
  const listeners = new Set<() => void>()
  const resize = (width: number) =>
    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      for (const listener of listeners) listener()
    })

  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: window.innerWidth < 768,
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }))
  })

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalWidth,
    })
    vi.stubGlobal("matchMedia", originalMatchMedia)
    vi.unstubAllGlobals()
    listeners.clear()
  })

  it("holds an open task's presentation across a resize, keeps a kept-mounted draft's values and takes the new presentation when reopened", async () => {
    resize(1024)
    const user = userEvent.setup()
    render(<ResizeHarness />)
    await user.click(screen.getByRole("button", { name: "Open draft" }))
    await user.type(await screen.findByLabelText("Draft note"), "Keep me")
    resize(390)
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="drawer-popup"]')
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Draft note")).toHaveValue("Keep me")
    // A kept-mounted draft stays in its presentation after closing too.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Draft" })).toBeNull()
    )
    await user.click(screen.getByRole("button", { name: "Open draft" }))
    expect(await screen.findByLabelText("Draft note")).toHaveValue("Keep me")

    cleanup()
    resize(390)
    render(<ResizeHarness keepMounted={false} />)
    await user.click(screen.getByRole("button", { name: "Open draft" }))
    await user.type(await screen.findByLabelText("Draft note"), "Keep me")
    // Rotating a phone to landscape keeps the open drawer and its values.
    resize(1024)
    expect(
      document.querySelector('[data-slot="drawer-popup"]')
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Draft note")).toHaveValue("Keep me")
    // Closing after the resize still closes the drawer it opened in, so
    // focus goes back to the button that opened it.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Draft" })).toBeNull()
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open draft" })).toHaveFocus()
    )
    await user.click(screen.getByRole("button", { name: "Open draft" }))
    await screen.findByLabelText("Draft note")
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toBeInTheDocument()
  })
})
