import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  confirmWithGoogle,
  continueWithGoogle,
  GOOGLE_RESULT_CODES,
  googleNavigation,
  googleResultMessage,
  googleSearch,
  GoogleWindowError,
  parseGoogleResult,
  parseGoogleWindowTag,
  reportGoogleWindowResult,
  stepUpBody,
} from "./google-sign-in"

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Google result codes", () => {
  it("accepts only the codes the server callback sends and keeps only known codes in the page search", () => {
    for (const code of GOOGLE_RESULT_CODES)
      expect(parseGoogleResult(code)).toBe(code)
    expect(parseGoogleResult("CANCELLED")).toBeUndefined()
    expect(parseGoogleResult("<script>")).toBeUndefined()
    expect(parseGoogleResult(undefined)).toBeUndefined()
    expect(parseGoogleResult(["cancelled"])).toBeUndefined()
    expect(googleSearch({ google: "expired" })).toEqual({ google: "expired" })
    expect(googleSearch({ google: "made_up" })).toEqual({})
    expect(googleSearch({})).toEqual({})
    // Every code has its own plain title and a message with no sign-in jargon.
    const titles = new Set<string>()
    for (const code of GOOGLE_RESULT_CODES) {
      const { title, message } = googleResultMessage(code)
      expect(message.trim()).not.toBe("")
      expect(message).not.toMatch(/oauth|token|nonce|state|pkce/i)
      titles.add(title)
    }
    expect(titles.size).toBe(GOOGLE_RESULT_CODES.length)
    // A paused shop keeps password sign-in's words and never blames Google.
    expect(googleSearch({ google: "shop_suspended" })).toEqual({
      google: "shop_suspended",
    })
    expect(googleResultMessage("shop_suspended")).toEqual({
      title: "Shop paused",
      message: "This shop is paused. Contact Kawave.",
    })
  })
})

describe("continueWithGoogle", () => {
  it("posts the purpose with cookies, leaves for the returned Google address and stays when the server refuses", async () => {
    const assign = vi
      .spyOn(googleNavigation, "assign")
      .mockImplementation(() => undefined)
    const fetch = vi.fn(async (_path: string, _init?: RequestInit) =>
      json({ authorization_url: "https://accounts.google.test/auth?s=1" })
    )
    vi.stubGlobal("fetch", fetch)
    await continueWithGoogle("sign_up", { business_name: "Doha Phones" })
    expect(fetch).toHaveBeenCalledOnce()
    const [path, init] = fetch.mock.calls[0]
    expect(path).toBe("/api/auth/google/start")
    expect(init).toMatchObject({ method: "POST", credentials: "include" })
    expect(JSON.parse(init?.body as string)).toEqual({
      purpose: "sign_up",
      business_name: "Doha Phones",
    })
    expect(assign).toHaveBeenCalledWith("https://accounts.google.test/auth?s=1")

    // A refusal to start keeps the person on the page.
    assign.mockClear()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({ error: { code: "signup_closed", message: "Closed" } }, 403)
      )
    )
    await expect(continueWithGoogle("sign_up")).rejects.toMatchObject({
      code: "signup_closed",
    })
    expect(assign).not.toHaveBeenCalled()
  })
})

describe("confirmWithGoogle", () => {
  function fakePopup() {
    return {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
    }
  }

  it("opens the Google window at once and returns the confirmation after the done page reports", async () => {
    const popup = fakePopup()
    const open = vi.fn(() => popup)
    vi.stubGlobal("open", open)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          authorization_url: "https://accounts.google.test/confirm",
          confirmation: "confirmation-1",
          window: "00000000000000a1",
        })
      )
    )
    const result = confirmWithGoogle()
    // Opened synchronously, inside the click, so the browser allows it.
    expect(open).toHaveBeenCalledOnce()
    await vi.waitFor(() =>
      expect(popup.location.href).toBe("https://accounts.google.test/confirm")
    )
    // A window another tab opened, or an untagged report, never finishes this one.
    let settled = false
    void result.finally(() => {
      settled = true
    })
    reportGoogleWindowResult({
      result: "confirmed",
      window: "00000000000000ff",
    })
    reportGoogleWindowResult({ result: "confirmed" })
    reportGoogleWindowResult({ error: "expired" })
    reportGoogleWindowResult({ error: "expired", window: "00000000000000ff" })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    reportGoogleWindowResult({
      result: "confirmed",
      window: "00000000000000a1",
    })
    await expect(result).resolves.toBe("confirmation-1")
    expect(popup.close).not.toHaveBeenCalled()
  })

  it("reports a blocked window in plain words and passes on an error code from the done page", async () => {
    vi.stubGlobal(
      "open",
      vi.fn(() => null)
    )
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const failure = await confirmWithGoogle().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(GoogleWindowError)
    expect(failure).toMatchObject({ code: "blocked" })
    expect(fetch).not.toHaveBeenCalled()

    // An error code from the done page is passed on and closes the window.
    const popup = fakePopup()
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          authorization_url: "https://accounts.google.test/confirm",
          confirmation: "confirmation-2",
          window: "00000000000000a2",
        })
      )
    )
    const result = confirmWithGoogle().catch((error: unknown) => error)
    await vi.waitFor(() => expect(popup.location.href).not.toBe(""))
    reportGoogleWindowResult({
      error: "email_mismatch",
      window: "00000000000000a2",
    })
    const mismatch = await result
    expect(mismatch).toBeInstanceOf(GoogleWindowError)
    expect(mismatch).toMatchObject({
      code: "email_mismatch",
      message: googleResultMessage("email_mismatch").message,
    })
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it("stops with `closed` when the calling dialog cancels", async () => {
    const popup = fakePopup()
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          authorization_url: "https://accounts.google.test/confirm",
          confirmation: "confirmation-3",
          window: "00000000000000a3",
        })
      )
    )
    const controller = new AbortController()
    const result = confirmWithGoogle(controller.signal).catch(
      (error: unknown) => error
    )
    await vi.waitFor(() => expect(popup.location.href).not.toBe(""))
    controller.abort()
    expect(await result).toMatchObject({ code: "closed" })
    expect(popup.close).toHaveBeenCalledOnce()
  })
})

describe("parseGoogleWindowTag", () => {
  it("keeps only the server's 16-hex window tag", () => {
    expect(parseGoogleWindowTag("0123456789abcdef")).toBe("0123456789abcdef")
    expect(parseGoogleWindowTag("0123456789ABCDEF")).toBeUndefined()
    expect(parseGoogleWindowTag("0123")).toBeUndefined()
    expect(parseGoogleWindowTag(7)).toBeUndefined()
  })
})

describe("stepUpBody", () => {
  it("sends a password or a Google confirmation, never both", () => {
    expect(stepUpBody("Current-password-2026!")).toEqual({
      current_password: "Current-password-2026!",
    })
    expect(stepUpBody({ google_confirmation: "c-1" })).toEqual({
      google_confirmation: "c-1",
    })
  })
})
