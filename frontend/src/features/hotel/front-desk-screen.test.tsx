import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { shopFrom } from "@/lib/business-type"
import type { Stay } from "@/lib/types"

import { FrontDeskScreen } from "./front-desk-screen"

const api = vi.hoisted(() => ({
  fetchRooms: vi.fn(),
  fetchStays: vi.fn(),
  fetchParties: vi.fn(),
  moveStay: vi.fn(),
  saveStay: vi.fn(),
  billStay: vi.fn(),
}))
const navigate = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  ...api,
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u", username: "o", role: "owner", capabilities: [] },
  }),
}))
vi.mock("@/lib/business-type", async (original) => {
  const real = await original<typeof import("@/lib/business-type")>()
  const shop = real.shopFrom(undefined)
  return {
    ...real,
    useShop: (): ReturnType<typeof shopFrom> => ({
      ...shop,
      features: { ...shop.features, rooms: true },
    }),
  }
})

const guest: Stay = {
  id: "s1",
  room_id: "r1",
  room_label: "101",
  party_id: "p1",
  guest_name: "Noor Ali",
  guest_phone: "",
  arrives_on: "2026-12-11",
  departs_on: "2026-12-14",
  nightly_rate: "300.00",
  guests: 2,
  nationality: null,
  note: null,
  status: "in_house",
  version: 3,
  nights_billed: 0,
  open_bill_id: null,
}

function show(view: "today" | "calendar" = "today") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FrontDeskScreen view={view} onViewChange={() => undefined} />
    </QueryClientProvider>
  )
}

describe("Front desk", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.fetchRooms.mockResolvedValue({
      rooms: [
        {
          id: "r1",
          label: "101",
          area: null,
          variant_id: "v",
          type_name: "Double",
          nightly_price: "300.00",
          housekeeping: "clean",
        },
      ],
      types: [],
    })
    api.fetchStays.mockResolvedValue({ today: "2026-12-12", stays: [guest] })
    api.fetchParties.mockResolvedValue([])
  })

  it("checks a guest out early for the nights stayed and opens the bill", async () => {
    api.moveStay.mockResolvedValue({ held_cart_id: "cart" })
    show()
    fireEvent.click(await screen.findByRole("button", { name: /Noor Ali/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Check out" }))
    expect(
      await screen.findByRole("button", { name: "All nights booked" })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "1 night stayed" }))
    await waitFor(() =>
      expect(api.moveStay).toHaveBeenCalledWith("s1", 3, {
        to: "check_out",
        charge: "stayed",
      })
    )
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/sell",
        search: { order: "cart" },
      })
    )
  })

  it("starts a booking from the sheet's room with its price", async () => {
    show("calendar")
    const free = await screen.findAllByRole("button", { name: /^Book 101/ })
    fireEvent.click(free.at(-1)!)
    expect(
      ((await screen.findByLabelText("Price per night")) as HTMLInputElement)
        .value
    ).toBe("300.00")
  })
})
