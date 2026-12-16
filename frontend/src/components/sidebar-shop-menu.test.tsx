import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { ApiRequestError } from "@/lib/http"

import { SidebarShopMenu } from "./sidebar-shop-menu"

const switchState = vi.hoisted(() => ({
  error: null as unknown,
  dismiss: vi.fn(),
  // The shop the switch dialog was last asked about.
  dialogFor: null as string | null,
}))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: {
      identity: { kind: "managed" },
      current_business: { business_id: "b-1", display_name: "Doha Mobile" },
    },
    switchError: switchState.error,
    dismissSwitchError: switchState.dismiss,
  }),
}))
vi.mock("@/components/business-choices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./business-choices")>()),
  useBusinessChoices: () => ({
    data: {
      businesses: [
        { business_id: "b-1", display_name: "Doha Mobile", role: "admin" },
        {
          business_id: "b-2",
          display_name: "Al Wakra Branch",
          role: "cashier",
        },
        {
          business_id: "b-3",
          display_name: "Lusail Shop",
          role: "admin",
          access_pending: true,
        },
      ],
    },
  }),
}))
vi.mock("@/features/settings/settings-sections", () => ({
  useSettingsSections: () => ({ visible: [] }),
}))
vi.mock("@/components/business-switcher", () => ({
  SwitchShopDialog: ({ businessId }: { businessId: string | null }) => {
    switchState.dialogFor = businessId
    return null
  },
}))
vi.mock("@/components/create-shop-dialog", () => ({
  CreateShopDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" aria-label="Add a shop" /> : null,
}))
vi.mock("@tanstack/react-router", () => ({ Link: () => null }))

afterEach(() => {
  cleanup()
  switchState.error = null
  switchState.dismiss.mockReset()
  switchState.dialogFor = null
})

describe("SidebarShopMenu", () => {
  it("shows each shop with its own logo, name and role", async () => {
    const user = userEvent.setup()
    render(
      <SidebarProvider>
        <SidebarShopMenu
          role="owner"
          logoSrc="/api/settings/logo?v=1"
          onNavigate={vi.fn()}
        />
      </SidebarProvider>
    )
    await user.click(
      screen.getByRole("button", { name: /^Shop menu for Doha Mobile,/ })
    )
    const menu = await screen.findByRole("menu")
    const current = within(menu).getByRole("menuitemradio", {
      name: /Doha Mobile/,
    })
    expect(current).toHaveAttribute("aria-checked", "true")
    expect(current).toHaveTextContent("Owner")
    // The current shop reuses its saved logo; the others ask for theirs.
    expect(current.querySelector("img")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=1"
    )
    const branch = within(menu).getByRole("menuitemradio", { name: /Al Wakra/ })
    expect(branch).toHaveTextContent("Cashier")
    const branchLogo = branch.querySelector("img")
    expect(branchLogo).toHaveAttribute("src", "/api/auth/businesses/b-2/logo")
    // The initial shows until the logo loads, and stays when there is none.
    expect(branch).toHaveTextContent("A")
    fireEvent.error(branchLogo!)
    expect(branch).toHaveTextContent("A")
    const waiting = within(menu).getByRole("menuitemradio", { name: /Lusail/ })
    expect(waiting).toHaveTextContent("Owner · Waiting")
  })

  it("opens the Add shop form, which loads when first chosen", async () => {
    const user = userEvent.setup()
    render(
      <SidebarProvider>
        <SidebarShopMenu role="owner" onNavigate={vi.fn()} />
      </SidebarProvider>
    )
    await user.click(
      screen.getByRole("button", { name: /^Shop menu for Doha Mobile,/ })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Add shop" }))
    expect(
      await screen.findByRole("dialog", { name: "Add a shop" })
    ).toBeInTheDocument()
  })

  it("ignores the current shop and asks before switching to another", async () => {
    const user = userEvent.setup()
    render(
      <SidebarProvider>
        <SidebarShopMenu role="owner" onNavigate={vi.fn()} />
      </SidebarProvider>
    )
    const trigger = screen.getByRole("button", {
      name: /^Shop menu for Doha Mobile,/,
    })
    await user.click(trigger)
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitemradio", {
        name: /Doha Mobile/,
      })
    )
    expect(switchState.dialogFor).toBeNull()

    await user.click(trigger)
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitemradio", {
        name: /Al Wakra/,
      })
    )
    expect(switchState.dialogFor).toBe("b-2")
  })

  it("shows why a switch was refused, and the notice can be hidden", async () => {
    switchState.error = new ApiRequestError(
      "This shop is paused. Contact Kawave.",
      403,
      "shop_suspended"
    )
    const user = userEvent.setup()
    render(
      <SidebarProvider>
        <SidebarShopMenu role="owner" onNavigate={vi.fn()} />
      </SidebarProvider>
    )
    const alert = screen
      .getByText("This shop is paused. Contact Kawave.")
      .closest('[role="alert"]')
    expect(alert).toHaveTextContent("We couldn’t confirm the switch")
    await user.click(screen.getByRole("button", { name: "Hide message" }))
    expect(switchState.dismiss).toHaveBeenCalledTimes(1)
  })
})
