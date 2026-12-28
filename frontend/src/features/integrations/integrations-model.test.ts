import { describe, expect, it } from "vite-plus/test"

import type { IncomingHook } from "./integrations-api"
import {
  SENDER_IDS,
  believesOther,
  emptyReceiver,
  hostOf,
  incomingDraft,
  incomingInput,
  isWebAddress,
  linesOf,
  readableBody,
  receiverComplete,
  receiverHeaders,
  senderOf,
  toggleScope,
} from "./integrations-model"

const hook = (over: Partial<IncomingHook>): IncomingHook => ({
  hook_id: "hook-1",
  name: "Sender",
  address_last4: "abcd",
  check_kind: "standard",
  check_header: null,
  check_encoding: null,
  ready: true,
  status: "on",
  last_received_at: null,
  refused_count: 0,
  last_refused_at: null,
  last_refused_for: null,
  created_at: "2026-12-28T00:00:00Z",
  ...over,
})

describe("access", () => {
  it("keeps seeing and editing customers together", () => {
    expect(toggleScope([], "customers.write", true)).toEqual([
      "customers.read",
      "customers.write",
    ])
    expect(
      toggleScope(
        ["customers.read", "customers.write"],
        "customers.read",
        false
      )
    ).toEqual([])
    expect(
      toggleScope(
        ["customers.read", "customers.write"],
        "customers.write",
        false
      )
    ).toEqual(["customers.read"])
  })
})

describe("what the receiver asks for", () => {
  it("leaves saved headers alone and clears them only when nothing is asked", () => {
    expect(receiverHeaders(emptyReceiver("saved"))).toBeUndefined()
    expect(receiverHeaders(emptyReceiver("none"))).toEqual([])
  })

  it("writes a token and a user name with any letters as an Authorization header", () => {
    expect(
      receiverHeaders({ ...emptyReceiver("token"), token: " abc " })
    ).toEqual([{ name: "Authorization", value: "Bearer abc" }])
    const [basic] = receiverHeaders({
      ...emptyReceiver("password"),
      username: "متجر",
      password: "a:b",
    })!
    const bytes = Uint8Array.from(
      atob(basic.value.replace("Basic ", "")),
      (letter) => letter.charCodeAt(0)
    )
    expect(new TextDecoder().decode(bytes)).toBe("متجر:a:b")
  })

  it("is complete only with every field of the chosen way", () => {
    expect(receiverComplete(emptyReceiver("none"))).toBe(true)
    expect(receiverComplete(emptyReceiver("token"))).toBe(false)
    expect(receiverComplete(emptyReceiver("password"))).toBe(false)
    expect(receiverComplete(emptyReceiver("headers"))).toBe(false)
  })
})

describe("incoming senders", () => {
  it("reads each sender back from what it saves", () => {
    for (const sender of SENDER_IDS) {
      const { check } = incomingInput({
        name: "Sender",
        sender,
        header: "X-Own-Header",
        encoding: "base64",
        secret: "",
      })
      expect(
        senderOf({
          check_kind: check.kind,
          check_header: check.header ?? null,
          check_encoding: check.encoding ?? null,
        })
      ).toBe(sender)
    }
  })

  it("asks for the password when what is believed changes, not for a new name", () => {
    const saved = hook({
      check_kind: "signed_body",
      check_header: "x-hub-signature-256",
      check_encoding: "hex",
    })
    const draft = incomingDraft(saved)
    expect(
      believesOther(saved, incomingInput({ ...draft, name: "Other" }))
    ).toBe(false)
    expect(
      believesOther(saved, incomingInput({ ...draft, secret: "new" }))
    ).toBe(true)
    expect(
      believesOther(saved, incomingInput({ ...draft, sender: "stripe" }))
    ).toBe(true)
  })

  it("never sends a secret for an address that checks nothing", () => {
    expect(
      incomingInput({ ...incomingDraft(null), sender: "address", secret: "x" })
    ).not.toHaveProperty("secret")
  })
})

describe("addresses and messages", () => {
  it("shows the host alone and takes whole web addresses", () => {
    expect(hostOf("https://hooks.example.com/a/secret?k=1")).toBe(
      "hooks.example.com"
    )
    expect(isWebAddress("https://example.com/a")).toBe(true)
    expect(isWebAddress("example.com")).toBe(false)
    expect(isWebAddress("javascript:alert(1)")).toBe(false)
    expect(linesOf(" https://a.example \n\n https://b.example")).toEqual([
      "https://a.example",
      "https://b.example",
    ])
  })

  it("lays out JSON and leaves other text as it came", () => {
    expect(readableBody('{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(readableBody({ a: 1 })).toBe('{\n  "a": 1\n}')
    expect(readableBody("a=1&b=2")).toBe("a=1&b=2")
  })
})
