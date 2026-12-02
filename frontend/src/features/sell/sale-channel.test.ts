import { describe, expect, it } from "vite-plus/test"

import type { SalesChannel } from "@/lib/types"

import {
  effectiveSaleChannel,
  offeredSaleChannels,
  resumesOnAccount,
  saleChannelSwitch,
} from "./sale-channel"
import { saleService } from "./sale-lines"

function channel(overrides: Partial<SalesChannel>): SalesChannel {
  return {
    id: "talabat",
    name: "Talabat",
    commission_percent: "15.00",
    customer_id: "cust-talabat",
    customer_name: "Talabat",
    active: true,
    updated_at: "2026-12-03T00:00:00Z",
    ...overrides,
  }
}

const talabat = channel({})
const own = channel({
  id: "own",
  name: "Own delivery",
  commission_percent: "0.00",
  customer_id: null,
  customer_name: null,
})

describe("effectiveSaleChannel", () => {
  const base = {
    choiceId: "talabat",
    orderType: "delivery" as const,
    partyId: "cust-talabat",
    channels: [talabat, own],
  }

  it("keeps an app on a delivery order to its customer", () => {
    expect(effectiveSaleChannel(base)).toBe(talabat)
    expect(
      effectiveSaleChannel({ ...base, choiceId: "own", partyId: "" })
    ).toBe(own)
  })

  it("drops a choice the server would refuse", () => {
    expect(effectiveSaleChannel({ ...base, orderType: "takeaway" })).toBeNull()
    expect(effectiveSaleChannel({ ...base, partyId: "someone" })).toBeNull()
    expect(
      effectiveSaleChannel({
        ...base,
        channels: [channel({ active: false })],
      })
    ).toBeNull()
    expect(effectiveSaleChannel({ ...base, channels: undefined })).toBeNull()
    expect(effectiveSaleChannel({ ...base, choiceId: "" })).toBeNull()
  })
})

describe("resumesOnAccount", () => {
  const base = {
    channelId: "talabat",
    orderType: "delivery" as const,
    partyId: "cust-talabat",
    channels: [talabat, own],
    tendered: false,
  }

  it("puts an untendered app order back on account", () => {
    expect(resumesOnAccount(base)).toBe(true)
  })

  it("keeps the restored method otherwise", () => {
    expect(resumesOnAccount({ ...base, tendered: true })).toBe(false)
    expect(resumesOnAccount({ ...base, channelId: "own", partyId: "" })).toBe(
      false
    )
    expect(resumesOnAccount({ ...base, partyId: "someone" })).toBe(false)
    expect(resumesOnAccount({ ...base, channels: undefined })).toBe(false)
  })
})

describe("offeredSaleChannels", () => {
  it("offers only channels that are on, by name", () => {
    expect(
      offeredSaleChannels([
        channel({ id: "z", name: "Snoonu" }),
        channel({ id: "off", name: "Keeta", active: false }),
        own,
      ]).map((item) => item.id)
    ).toEqual(["own", "z"])
  })
})

describe("saleChannelSwitch", () => {
  it("sells to an app's customer on account", () => {
    expect(
      saleChannelSwitch({
        from: null,
        to: talabat,
        partyId: "",
        paymentMethod: "cash",
      })
    ).toEqual({ partyId: "cust-talabat", onAccount: true })
  })

  it("undoes only what the app set", () => {
    expect(
      saleChannelSwitch({
        from: talabat,
        to: own,
        partyId: "cust-talabat",
        paymentMethod: "on_account",
      })
    ).toEqual({ partyId: "", onAccount: false })
    expect(
      saleChannelSwitch({
        from: talabat,
        to: null,
        partyId: "cust-talabat",
        paymentMethod: "card",
      })
    ).toEqual({ partyId: "" })
    expect(
      saleChannelSwitch({
        from: talabat,
        to: null,
        partyId: "someone-else",
        paymentMethod: "on_account",
      })
    ).toEqual({})
  })
})

describe("saleService with a channel", () => {
  it("sends the channel only on a delivery order", () => {
    expect(saleService("delivery", "", "", "talabat")).toEqual({
      order_type: "delivery",
      channel_id: "talabat",
    })
    expect(saleService("delivery", "", "")).toEqual({
      order_type: "delivery",
    })
    expect(saleService("takeaway", "", "", "talabat")).toEqual({
      order_type: "takeaway",
    })
  })
})
