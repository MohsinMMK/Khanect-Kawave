import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"
import { webHref } from "@/lib/contact-links"

import { defaultCellActions } from "./database-cell-actions-model"
import { propertyColumn } from "./database-property"

afterEach(() => {
  cleanup()
  setShopLocation(null)
  vi.restoreAllMocks()
})

type Row = { phone: string; email: string; site: string }

const ROW: Row = {
  phone: "+974 5555 1234",
  email: "sara@example.test",
  site: "example.test/shop",
}

describe("defaultCellActions", () => {
  it("offers Copy first, then Call and WhatsApp for a phone, the mail apps for an email and Open for a web link", () => {
    const phone = defaultCellActions("phone", "+974 5555 1234")
    expect(phone?.copy.label).toBe("Copy number")
    expect(phone?.menu.map((action) => action.label)).toEqual([
      "Call",
      "WhatsApp",
    ])
    expect(phone?.menu[0]).toMatchObject({ href: "tel:+97455551234" })
    expect(phone?.menu[1]).toMatchObject({
      href: "https://wa.me/97455551234",
      newTab: true,
    })

    expect(
      defaultCellActions("email", "a@b.test")?.menu.map((a) => a.label)
    ).toEqual(["Open in mail app", "Open in Gmail"])

    expect(defaultCellActions("url", "example.test")?.menu).toEqual([
      expect.objectContaining({
        label: "Open link",
        href: "https://example.test/",
      }),
    ])
  })

  it("leaves out what cannot work and adds nothing for an empty value", () => {
    expect(
      defaultCellActions("phone", "12345")?.menu.map((a) => a.label)
    ).toEqual(["Call"])
    expect(defaultCellActions("url", "javascript:alert(1)")?.menu).toEqual([])
    expect(defaultCellActions("email", "  ")).toBeNull()
  })

  it("opens only http and https links", () => {
    expect(webHref("https://a.test/x")).toBe("https://a.test/x")
    expect(webHref("a.test")).toBe("https://a.test/")
    expect(webHref("mailto:a@b.test")).toBeUndefined()
    expect(webHref("")).toBeUndefined()
  })
})

describe("contact cells", () => {
  it("puts Copy and the ⋯ menu on every phone, email and link cell, editable or not", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    })
    const phone = propertyColumn<Row>({
      id: "phone",
      label: "Phone",
      type: "phone",
      read: (row) => row.phone,
      save: vi.fn(),
    })
    const email = propertyColumn<Row>({
      id: "email",
      label: "Email",
      type: "email",
      read: (row) => row.email,
    })
    const site = propertyColumn<Row>({
      id: "site",
      label: "Website",
      type: "url",
      read: (row) => row.site,
    })
    render(
      <>
        {phone.cell(ROW, false)}
        {email.cell(ROW, false)}
        {site.cell(ROW, false)}
      </>
    )

    await user.click(screen.getByRole("button", { name: /^Copy number \+974/ }))
    expect(writeText).toHaveBeenCalledWith(
      expect.stringMatching(/^\+974 ?5555 ?1234$/)
    )

    await user.click(
      screen.getByRole("button", { name: "More for sara@example.test" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Open in Gmail" })
    ).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/?view=cm&fs=1&to=sara%40example.test"
    )
    expect(
      screen.getByRole("menuitem", { name: "Copy email address" })
    ).toBeInTheDocument()

    expect(
      screen.getByRole("button", { name: "Copy link example.test/shop" })
    ).toBeInTheDocument()
  })

  it("adds nothing to an empty cell", () => {
    const phone = propertyColumn<Row>({
      id: "phone",
      label: "Phone",
      type: "phone",
      read: () => "",
    })
    render(<>{phone.cell(ROW, false)}</>)
    expect(screen.queryByRole("button")).toBeNull()
  })
})
