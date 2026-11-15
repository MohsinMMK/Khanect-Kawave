import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"

import { gmailComposeHref, telHref, whatsAppHref } from "@/lib/contact-links"

import {
  mapLinkLabel,
  partyEmailChoices,
  partyPhoneChoices,
} from "./party-contact-links"

describe("party contact links", () => {
  afterEach(() => setShopLocation(null))

  it("dials, chats, opens Gmail to the encoded address and names a map link by its place, the address or the service", () => {
    expect(telHref("+974 5555-1234")).toBe("tel:+97455551234")
    expect(whatsAppHref("+974 5555 1234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("0097455551234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("5555 1234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("12345")).toBeUndefined()
    expect(whatsAppHref("919876543210")).toBe("https://wa.me/919876543210")

    expect(gmailComposeHref(" a+b@example.test ")).toBe(
      "https://mail.google.com/mail/?view=cm&fs=1&to=a%2Bb%40example.test"
    )

    expect(
      mapLinkLabel(
        "https://www.google.com/maps/place/Souq+Waqif,+Doha/@25.28,51.53,17z"
      )
    ).toEqual({ label: "Souq Waqif, Doha", provider: "Google Maps" })
    expect(mapLinkLabel("https://maps.google.com/?q=Al+Sadd+Street")).toEqual({
      label: "Al Sadd Street",
      provider: "Google Maps",
    })
    expect(
      mapLinkLabel(
        "https://maps.app.goo.gl/Abc123",
        "\n Building 12, Street 340\nDoha"
      )
    ).toEqual({ label: "Building 12, Street 340", provider: "Google Maps" })
    expect(mapLinkLabel("https://maps.app.goo.gl/Abc123")).toEqual({
      label: "Open in Google Maps",
      provider: "Google Maps",
    })
    expect(mapLinkLabel("https://maps.google.com/?q=25.28,51.53")).toEqual({
      label: "Open in Google Maps",
      provider: "Google Maps",
    })
    expect(mapLinkLabel("https://maps.example.test/x")).toEqual({
      label: "maps.example.test",
      provider: "maps.example.test",
    })
  })
})

describe("saved contact choices", () => {
  it("names every saved mobile as the sheet does without repeats, skips blanks and names an unnamed contact person", () => {
    expect(
      partyPhoneChoices({
        phone: "+974 5555 1234",
        extra_phones: ["+974 6666 1234", "+974 5555 1234"],
        contact_name: "Khalid Rahman",
        contact_phone: "+974 7777 1234",
        contact_extra_phones: ["+974 3333 1234"],
      })
    ).toEqual([
      { label: "Mobile", value: "+974 5555 1234" },
      { label: "Mobile 2", value: "+974 6666 1234" },
      { label: "Khalid Rahman", value: "+974 7777 1234" },
      { label: "Khalid Rahman · Mobile 2", value: "+974 3333 1234" },
    ])

    expect(
      partyEmailChoices({
        extra_emails: ["Shop@Example.qa"],
        contact_email: "shop@example.qa",
        contact_extra_emails: ["owner@example.qa"],
      })
    ).toEqual([
      { label: "Email 2", value: "Shop@Example.qa" },
      { label: "Contact person · Email 2", value: "owner@example.qa" },
    ])
  })

  it("reads a bare local number as the shop country's, not Qatar's", () => {
    setShopLocation({
      country_code: "GB",
      time_zone: "Europe/London",
      base_currency: "GBP",
      money_scale: 2,
    })
    expect(whatsAppHref("07700 900123")).toBe("https://wa.me/447700900123")
    expect(whatsAppHref("+974 5555 1234")).toBe("https://wa.me/97455551234")
  })
})
