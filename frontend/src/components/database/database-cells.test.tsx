import { useState } from "react"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vite-plus/test"

import { DatabaseSelectCell, DatabaseTextCell } from "./database-cells"

afterEach(cleanup)

/** A save the test settles when it chooses. */
function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** Chooses an option; a radio choice leaves the menu open for the next. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  shown: string,
  next: string
) {
  if (!screen.queryByRole("menu")) {
    await user.click(screen.getByRole("button", { name: `Tier: ${shown}` }))
  }
  await user.click(await screen.findByRole("menuitemradio", { name: next }))
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: `Tier: ${next}`, hidden: true })
    ).toBeTruthy()
  )
}

const OPTIONS = [
  { value: "a", label: "Alpha", tone: "secondary" as const },
  { value: "b", label: "Beta", tone: "secondary" as const },
  { value: "c", label: "Gamma", tone: "secondary" as const },
]

describe("DatabaseSelectCell", () => {
  it("keeps a newer choice in view when an older save settles first", async () => {
    const user = userEvent.setup()
    const saves = [deferred(), deferred()]
    const sent: string[] = []
    render(
      <DatabaseSelectCell
        value="a"
        label="Tier"
        options={OPTIONS}
        onSave={(next) => {
          sent.push(next)
          return saves[sent.length - 1].promise
        }}
      />
    )
    await choose(user, "Alpha", "Beta")
    await choose(user, "Beta", "Gamma")
    expect(sent).toEqual(["b", "c"])
    expect(
      screen.getByRole("button", { name: "Tier: Gamma", hidden: true })
    ).toBeTruthy()

    // The older save settles: the newer choice is still saving.
    await act(async () => saves[0].resolve())
    expect(
      screen.getByRole("button", { name: "Tier: Gamma", hidden: true })
    ).toBeTruthy()

    // The newer one settles: the cell shows the saved value it is given.
    await act(async () => saves[1].resolve())
    expect(
      screen.getByRole("button", { name: "Tier: Alpha", hidden: true })
    ).toBeTruthy()
  })

  it("saves a choice back to the saved value while another is saving", async () => {
    const user = userEvent.setup()
    const sent: string[] = []
    render(
      <DatabaseSelectCell
        value="a"
        label="Tier"
        options={OPTIONS}
        onSave={(next) => {
          sent.push(next)
          return new Promise(() => undefined)
        }}
      />
    )
    await choose(user, "Alpha", "Beta")
    await choose(user, "Beta", "Alpha")
    expect(sent).toEqual(["b", "a"])
    expect(
      screen.getByRole("button", { name: "Tier: Alpha", hidden: true })
    ).toBeTruthy()
  })
})

describe("a cell that holds a scanned code", () => {
  it("saves each scan in place of the last, never joined to it", async () => {
    const user = userEvent.setup()
    const saved: string[] = []
    function Cell() {
      const [value, setValue] = useState("8806095299525")
      return (
        <DatabaseTextCell
          value={value}
          label="Barcode"
          scanned
          onSave={(next) => {
            saved.push(next)
            setValue(next)
          }}
        />
      )
    }
    render(<Cell />)
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Barcode",
    })
    await user.click(field)
    await waitFor(() => expect(field.selectionStart).toBe(0))

    await user.keyboard("036000291452{Enter}")
    await user.keyboard("01234565{Enter}")

    expect(saved).toEqual(["036000291452", "01234565"])
  })
})
