import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { locationFor } from "@/lib/countries"

import { LocationPreview } from "./location-preview"

const NOW = new Date("2026-10-22T18:05:00Z")

describe("LocationPreview", () => {
  it("shows the date, time and a price for the shop's location", () => {
    render(
      <LocationPreview
        location={locationFor("QA")}
        countryName="Qatar"
        now={NOW}
      />
    )
    const preview = screen.getByLabelText("How dates and prices show in Qatar")
    expect(preview).toHaveTextContent("22 Oct 2026")
    expect(preview).toHaveTextContent("21:05 UTC+3")
    expect(preview).toHaveTextContent("QAR 1,250.50")
  })

  it("follows another country's zone, offset and currency decimals", () => {
    render(
      <LocationPreview
        location={locationFor("IN")}
        countryName="India"
        now={NOW}
      />
    )
    const preview = screen.getByLabelText("How dates and prices show in India")
    expect(preview).toHaveTextContent("22 Oct 2026")
    expect(preview).toHaveTextContent("23:35 UTC+5:30")
    expect(preview).toHaveTextContent("INR 1,250.50")
  })

  it("waits with dashes until the zone is chosen", () => {
    render(
      <LocationPreview location={null} countryName="United States" now={NOW} />
    )
    const preview = screen.getByLabelText(
      "How dates and prices show in United States"
    )
    expect(preview).toHaveTextContent("Today—Time—A price—")
  })
})
