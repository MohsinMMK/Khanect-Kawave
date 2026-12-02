import { describe, expect, it } from "vite-plus/test"

import {
  checkSalesChannelDraft,
  percentText,
  salesChannelDraft,
  sortSalesChannels,
  toggledSalesChannel,
} from "./sales-channel-model"
import type { SalesChannel } from "@/lib/types"

function channel(overrides: Partial<SalesChannel> = {}): SalesChannel {
  return {
    id: "ch1",
    name: "Talabat",
    commission_percent: "18.00",
    customer_id: "cust1",
    customer_name: "Talabat",
    active: true,
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  }
}

describe("delivery app drafts", () => {
  it("starts a new app on with no commission and reads a saved percent plainly", () => {
    expect(salesChannelDraft(null)).toEqual({
      name: "",
      commission: "",
      customerId: null,
      active: true,
    })
    expect(salesChannelDraft(channel())).toMatchObject({
      commission: "18",
      customerId: "cust1",
    })
    expect(percentText("12.50")).toBe("12.5")
  })

  it("checks the name and commission as the server does", () => {
    const draft = salesChannelDraft(null)
    expect(checkSalesChannelDraft({ ...draft, name: "  " })).toEqual({
      name: "settings.deliveryApps.nameNeeded",
    })
    expect(
      checkSalesChannelDraft({ ...draft, name: "x".repeat(61) }).name
    ).toBe("settings.deliveryApps.nameTooLong")
    for (const commission of ["100.01", "-1", "1.234", "abc"])
      expect(
        checkSalesChannelDraft({ ...draft, name: "Keeta", commission })
          .commission
      ).toBe("settings.deliveryApps.commissionRange")
    // A blank commission is 0: own riders keep everything.
    expect(
      checkSalesChannelDraft({ ...draft, name: " Own riders " }).body
    ).toEqual({
      name: "Own riders",
      commission_percent: "0",
      customer_id: null,
      active: true,
    })
    expect(
      checkSalesChannelDraft({
        ...draft,
        name: "Snoonu",
        commission: "100",
        customerId: "c2",
      }).body
    ).toMatchObject({ commission_percent: "100", customer_id: "c2" })
  })

  it("lists active apps first by name and toggles one without changing the rest", () => {
    const sorted = sortSalesChannels([
      channel({ id: "a", name: "snoonu", active: false }),
      channel({ id: "b", name: "Talabat" }),
      channel({ id: "c", name: "keeta" }),
    ])
    expect(sorted.map((item) => item.id)).toEqual(["c", "b", "a"])
    expect(toggledSalesChannel(channel())).toEqual({
      name: "Talabat",
      commission_percent: "18.00",
      customer_id: "cust1",
      active: false,
    })
  })
})
