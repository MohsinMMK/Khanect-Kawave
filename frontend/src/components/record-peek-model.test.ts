import { describe, expect, it } from "vite-plus/test"

import { recordPeekTarget } from "./record-peek-model"

describe("recordPeekTarget", () => {
  it("opens a pinned customer, supplier or device in place", () => {
    expect(recordPeekTarget("/customers?customer=c1")).toEqual({
      kind: "customer",
      id: "c1",
      register: "/customers",
    })
    expect(recordPeekTarget("/suppliers?supplier=s1")?.kind).toBe("supplier")
    expect(recordPeekTarget("/devices?device=d1")?.id).toBe("d1")
  })

  it("leaves pages, invoices and bare registers to open as pages", () => {
    expect(recordPeekTarget("/customers")).toBeNull()
    expect(recordPeekTarget("/sales/invoices/i1")).toBeNull()
    expect(recordPeekTarget("/customers?supplier=s1")).toBeNull()
  })
})
