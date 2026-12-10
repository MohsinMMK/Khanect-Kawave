import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { CreateShopDialog } from "./create-shop-dialog"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  switchBusiness: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock("@/lib/profile-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/profile-api")>()),
  createMyBusiness: mocks.create,
}))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ switchBusiness: mocks.switchBusiness }),
}))
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
}))

function renderDialog(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateShopDialog open onClose={onClose} />
    </QueryClientProvider>
  )
  return onClose
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("CreateShopDialog", () => {
  it("asks for a name before creating anything", async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByRole("button", { name: "Add shop" }))
    expect(screen.getByText("Enter the shop name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Shop name")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it("creates the shop, switches to it and opens setup", async () => {
    mocks.create.mockResolvedValue({ business_id: "b-2" })
    mocks.switchBusiness.mockResolvedValue(undefined)
    const user = userEvent.setup()
    const onClose = renderDialog()
    await user.type(screen.getByLabelText("Shop name"), "  Second Shop ")
    await user.click(screen.getByRole("button", { name: "Add shop" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(mocks.create).toHaveBeenCalledWith("Second Shop")
    expect(mocks.switchBusiness).toHaveBeenCalledWith("b-2")
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/" })
  })

  it("keeps the dialog open with the server's reason", async () => {
    mocks.create.mockRejectedValue(
      new Error(
        "You have 3 shops that aren’t open yet. You can add another once one opens."
      )
    )
    const user = userEvent.setup()
    const onClose = renderDialog()
    await user.type(screen.getByLabelText("Shop name"), "Third Shop")
    await user.click(screen.getByRole("button", { name: "Add shop" }))
    expect(await screen.findByText(/aren’t open yet/)).toBeInTheDocument()
    // The name is fine, so the field is not marked wrong.
    expect(screen.getByLabelText("Shop name")).not.toHaveAttribute(
      "aria-invalid"
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(mocks.switchBusiness).not.toHaveBeenCalled()
  })
})
