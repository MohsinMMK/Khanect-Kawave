import { StrictMode, useState } from "react"
import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { SessionWorkspaceBoundary } from "./session-workspace"
import { sessionRuntime } from "./session-runtime"
const a = {
  id: "staff",
  username: "staff",
  role: "owner" as const,
  current_business: { business_id: "a", display_name: "A" },
}
afterEach(() => sessionRuntime.adopt(null, true))
function Editor() {
  const [draft, setDraft] = useState("")
  const client = useQueryClient()
  const [opened, setOpened] = useState(true)
  return (
    <>
      <button onClick={() => setOpened(!opened)}>Toggle</button>
      {opened ? (
        <input
          aria-label="Draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : null}
      <span>{String(client.getQueryData(["same-record"]) ?? "empty")}</span>
    </>
  )
}
describe("workspace cache and editor lifecycle", () => {
  it("retains a closed editor's draft within one session, then clears it and separates the cache on business switch", async () => {
    sessionRuntime.adopt(a, true)
    let active!: QueryClient
    render(
      <StrictMode>
        <SessionWorkspaceBoundary>
          {(client) => {
            active = client
            return <Editor />
          }}
        </SessionWorkspaceBoundary>
      </StrictMode>
    )
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("Draft"), "business A edit")
    await user.click(screen.getByRole("button", { name: "Toggle" }))
    await user.click(screen.getByRole("button", { name: "Toggle" }))
    expect(screen.getByLabelText("Draft")).toHaveValue("business A edit")
    const old = active
    old.setQueryData(["same-record"], "A private")
    act(() =>
      sessionRuntime.adopt(
        { ...a, current_business: { business_id: "b", display_name: "B" } },
        true
      )
    )
    expect(active).not.toBe(old)
    expect(screen.getByLabelText("Draft")).toHaveValue("")
    expect(active.getQueryData(["same-record"])).toBeUndefined()
    // Even a callback that deliberately ignores cancellation can only write its retired client.
    old.setQueryData(["same-record"], "late A response")
    expect(active.getQueryData(["same-record"])).toBeUndefined()
    expect(screen.queryByText("late A response")).not.toBeInTheDocument()
  })
  it("unmounts editors and clears records as soon as another tab's authority needs checking", async () => {
    sessionRuntime.adopt(a, true)
    let active!: QueryClient
    render(
      <SessionWorkspaceBoundary>
        {(client) => {
          active = client
          return <Editor />
        }}
      </SessionWorkspaceBoundary>
    )
    const old = active
    await userEvent.setup().type(screen.getByLabelText("Draft"), "pending")
    act(() => sessionRuntime.beginCheck())
    expect(active).not.toBe(old)
    expect(old.getQueryCache().getAll()).toHaveLength(0)
    expect(screen.getByLabelText("Draft")).toHaveValue("")
    act(() => sessionRuntime.adopt(a))
    expect(active).not.toBe(old)
    expect(screen.getByLabelText("Draft")).toHaveValue("")
  })
})
