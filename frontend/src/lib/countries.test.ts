import { describe, expect, it } from "vite-plus/test"

import {
  COUNTRIES,
  countryByCode,
  formatLocationSample,
  locationFor,
} from "./countries"

describe("country list", () => {
  it("gives every country a currency, its minor units and its zones", () => {
    expect(COUNTRIES.length).toBeGreaterThan(240)
    expect(countryByCode("QA")).toEqual({
      code: "QA",
      name: "Qatar",
      currency: "QAR",
      minor_units: 2,
      zones: ["Asia/Qatar"],
    })
    expect(countryByCode("KW")?.minor_units).toBe(3)
    expect(countryByCode("JP")?.minor_units).toBe(0)
    expect(countryByCode("US")?.zones).toContain("America/Chicago")
    expect(countryByCode("XX")).toBeNull()
    for (const country of COUNTRIES)
      for (const zone of country.zones)
        expect(() =>
          new Intl.DateTimeFormat("en-GB", { timeZone: zone }).format(0)
        ).not.toThrow()
  })

  it("derives a location and needs a zone only where a country has several", () => {
    expect(locationFor("IN")).toEqual({
      country_code: "IN",
      time_zone: "Asia/Kolkata",
      base_currency: "INR",
      money_scale: 2,
    })
    expect(locationFor("US")).toBeNull()
    expect(locationFor("US", "America/Chicago")?.base_currency).toBe("USD")
    expect(locationFor("QA", "Asia/Dubai")).toBeNull()
  })

  it("shows a sample date, time and price for a location", () => {
    const instant = new Date("2026-10-23T11:05:00Z")
    expect(formatLocationSample(locationFor("KW")!, instant)).toEqual({
      date: "23 Oct 2026",
      time: "14:05",
      price: "KWD 1,250.500",
    })
    expect(formatLocationSample(locationFor("JP")!, instant)).toEqual({
      date: "23 Oct 2026",
      time: "20:05",
      price: "JPY 1,250",
    })
    expect(
      formatLocationSample(locationFor("US", "America/Los_Angeles")!, instant)
    ).toEqual({ date: "23 Oct 2026", time: "04:05", price: "USD 1,250.50" })
  })
})
