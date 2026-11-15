import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vite-plus/test"

import { DatabaseSelectCell } from "./database-cells"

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
