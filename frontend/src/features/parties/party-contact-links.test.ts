import { describe, expect, it } from "vite-plus/test"

import {
  gmailComposeHref,
  mapLinkLabel,
  telHref,
  whatsAppHref,
} from "./party-contact-links"

describe("party contact links", () => {
  it("dials and chats with the number's country code", () => {
    expect(telHref("+974 5555-1234")).toBe("tel:+97455551234")
    expect(whatsAppHref("+974 5555 1234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("0097455551234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("5555 1234")).toBe("https://wa.me/97455551234")
    expect(whatsAppHref("12345")).toBeUndefined()
  })

  it("opens a Gmail message to the encoded address", () => {
    expect(gmailComposeHref(" a+b@example.test ")).toBe(
      "https://mail.google.com/mail/?view=cm&fs=1&to=a%2Bb%40example.test"
    )
  })

  it("names a map link by its place, the address, or the service", () => {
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
