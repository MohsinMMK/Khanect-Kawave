import { describe, expect, it } from "vite-plus/test"

import {
  COUNTRIES,
  countryByCode,
  countryMatches,
  currencyLabel,
  formatLocationSample,
  locationFor,
  zoneChoices,
  zoneOffset,
} from "./countries"

describe("country list", () => {
  it("gives every country a calling code, a currency, its minor units and its zones", () => {
    expect(COUNTRIES.length).toBeGreaterThan(240)
    expect(countryByCode("QA")).toEqual({
      code: "QA",
      name: "Qatar",
      dial: "974",
      currency: "QAR",
      minor_units: 2,
      zones: ["Asia/Qatar"],
    })
    expect(countryByCode("KW")?.minor_units).toBe(3)
    expect(countryByCode("JP")?.minor_units).toBe(0)
    expect(countryByCode("US")?.zones).toContain("America/Chicago")
    expect(countryByCode("XX")).toBeNull()
    expect(countryByCode("CA")?.dial).toBe("1")
    expect(countryByCode("KZ")?.dial).toBe("7")
    for (const country of COUNTRIES)
      expect(country.dial).toMatch(/^[1-9]\d{0,2}$/)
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

  it("names currencies, orders a country's zones west to east and finds a country by name, code or currency", () => {
    expect(currencyLabel(countryByCode("QA")!)).toMatch(
      /^Qatari riyal \(QAR\)$/i
    )
    const january = new Date("2026-01-15T12:00:00Z")
    expect(zoneOffset("Asia/Kolkata", january)).toBe("UTC+5:30")
    expect(zoneOffset("America/Chicago", january)).toBe("UTC−6")
    expect(zoneOffset("Europe/London", january)).toBe("UTC")
    const us = zoneChoices(countryByCode("US")!, january)
    expect(us[0].label).toMatch(/\(UTC−10\)$/)
    expect(us.at(-1)?.label).toMatch(/\(UTC−5\)$/)
    expect(us).toContainEqual({
      zone: "America/Los_Angeles",
      label: "Los Angeles (UTC−8)",
    })

    const india = countryByCode("IN")!
    expect(countryMatches(india, "ind")).toBe(true)
    expect(countryMatches(india, "IN")).toBe(true)
    expect(countryMatches(india, "inr")).toBe(true)
    expect(countryMatches(india, "qatar")).toBe(false)
    expect(countryMatches(india, " ")).toBe(true)
  })
})
