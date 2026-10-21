import { describe, expect, it } from "vite-plus/test"

import { describeDevice } from "./device-label"

describe("describeDevice", () => {
  it("names common devices and browsers", () => {
    expect(
      describeDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
      )
    ).toEqual({ device: "mac", kind: "laptop", browser: "Chrome" })
    expect(
      describeDevice(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1"
      )
    ).toEqual({ device: "iphone", kind: "phone", browser: "Safari" })
    expect(
      describeDevice(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0"
      )
    ).toEqual({ device: "windows", kind: "desktop", browser: "Edge" })
    expect(
      describeDevice(
        "Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36"
      )
    ).toEqual({
      device: "androidPhone",
      kind: "phone",
      browser: "Samsung Internet",
    })
    expect(
      describeDevice(
        "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
      )
    ).toEqual({ device: "androidTablet", kind: "tablet", browser: "Chrome" })
    expect(
      describeDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15.6; rv:143.0) Gecko/20100101 Firefox/143.0"
      )
    ).toEqual({ device: "mac", kind: "laptop", browser: "Firefox" })
  })

  it("falls back when nothing was recorded", () => {
    expect(describeDevice(null)).toEqual({
      device: "unknown",
      kind: "desktop",
      browser: null,
    })
    expect(describeDevice("curl/8.7.1")).toEqual({
      device: "unknown",
      kind: "desktop",
      browser: null,
    })
  })
})
