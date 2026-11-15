import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { BUILT_IN_TYPES } from "@/lib/custom-properties"

import { BuiltInPropertyPanel } from "./database-built-in-property"

const api = vi.hoisted(() => ({
  checkBuiltInField: vi.fn(),
  copyBuiltInField: vi.fn(),
}))

vi.mock("@/lib/custom-properties", async (original) => ({
  ...(await original<typeof import("@/lib/custom-properties")>()),
  ...api,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

afterEach(cleanup)
beforeEach(() => {
  api.checkBuiltInField.mockReset()
  api.copyBuiltInField.mockReset()
})

function show(onCreated = vi.fn(), onClose = vi.fn()) {
  render(
    <BuiltInPropertyPanel
      kind="customer"
      field="group"
      name="Group"
      current="select"
      noun="customers"
      onClose={onClose}
      onCreated={onCreated}
    />
  )
  return { onCreated, onClose }
}

describe("BuiltInPropertyPanel", () => {
  it("never offers a linked record, an ID or a person", () => {
    expect(BUILT_IN_TYPES).not.toContain("relation")
    expect(BUILT_IN_TYPES).not.toContain("unique_id")
    expect(BUILT_IN_TYPES).not.toContain("person")
  })

  it("checks the change, warns about values that don't fit, then copies", async () => {
    const user = userEvent.setup()
    api.checkBuiltInField.mockResolvedValue({
      values: 10,
      unfit: 3,
      examples: ["VIP"],
    })
    api.copyBuiltInField.mockResolvedValue({ id: "cp-1", name: "Group" })
    const { onCreated, onClose } = show()

    await user.click(screen.getByRole("button", { name: /^Type/ }))
    await user.click(screen.getByRole("button", { name: "Number" }))
    expect(api.checkBuiltInField).toHaveBeenCalledWith({
      record_kind: "customer",
      field: "group",
      property_type: "number",
    })
    expect(await screen.findByText(/7 values copied/)).toBeTruthy()
    expect(screen.getByText(/3 of 10 values don't fit/)).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Change type" }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("cp-1"))
    expect(api.copyBuiltInField).toHaveBeenCalledWith(
      expect.objectContaining({
        record_kind: "customer",
        field: "group",
        name: "Group",
        property_type: "number",
      })
    )
    expect(onClose).toHaveBeenCalled()
  })

  it("changes nothing when kept as is", async () => {
    const user = userEvent.setup()
    api.checkBuiltInField.mockResolvedValue({
      values: 2,
      unfit: 0,
      examples: [],
    })
    show()
    await user.click(screen.getByRole("button", { name: /^Type/ }))
    await user.click(screen.getByRole("button", { name: "Text" }))
    await user.click(await screen.findByRole("button", { name: "Keep as is" }))
    expect(api.copyBuiltInField).not.toHaveBeenCalled()
    expect(screen.getByText("Edit property")).toBeTruthy()
  })
})
