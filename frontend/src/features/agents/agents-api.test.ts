import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { apiRequest } from "@/lib/http"

import {
  archiveAgent,
  clearAgentChats,
  messageKeys,
  saveAgentSettings,
  sendAgentMessage,
  setAgentChatFavourite,
  startAgentChat,
  updateAgent,
  type AgentInput,
} from "./agents-api"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiRequest: vi.fn(async () => ({})),
}))

const request = vi.mocked(apiRequest)

/** The body of the one request the call sent. */
function sentBody() {
  expect(request).toHaveBeenCalledTimes(1)
  return (request.mock.calls[0]![2] as { body?: unknown }).body
}

const input: AgentInput = {
  name: "Stock helper",
  job: "Suggests reorders",
  colour: "blue",
  model: "fast",
  tone: "short",
  can_read: ["stock"],
  instructions: "Suggest what to reorder.",
  always_know: "",
  enabled: true,
}

/*
 * Each write sends exactly what its server struct accepts: these routes
 * refuse unknown fields, and a change is fenced by version, not by a key.
 */
describe("agents writes", () => {
  beforeEach(() => request.mockClear())

  it("updates with the version and no key (AgentWrite)", async () => {
    await updateAgent({ id: "a1", version: 3 }, input)
    expect(sentBody()).toEqual({ ...input, expected_version: 3 })
  })

  it("archives with the version only (VersionOnly)", async () => {
    await archiveAgent({ id: "a1", version: 3 })
    expect(sentBody()).toEqual({ expected_version: 3 })
  })

  it("saves settings with their fields and version (SettingsWrite)", async () => {
    await saveAgentSettings({ keep_days: 30, allowed_roles: ["cashier"] }, 5)
    expect(sentBody()).toEqual({
      keep_days: 30,
      allowed_roles: ["cashier"],
      expected_version: 5,
    })
  })

  it("marks a favourite with the flag only (FavouriteWrite)", async () => {
    await setAgentChatFavourite("c1", true)
    expect(sentBody()).toEqual({ favourite: true })
  })

  it("clears every chat with an empty object", async () => {
    await clearAgentChats()
    expect(sentBody()).toEqual({})
  })
})

/* A saved message must never be saved twice, so its key follows its words. */
describe("message keys", () => {
  beforeEach(() => request.mockClear())

  it("keeps the key for the same words and makes one for other words", () => {
    const keys = messageKeys("agent-message")
    const first = keys.keyFor("Hello")
    expect(keys.keyFor("Hello")).toBe(first)
    expect(keys.keyFor("Hello again")).not.toBe(first)
  })

  it("makes a new key for the same words after they were sent", () => {
    const keys = messageKeys("agent-message")
    const first = keys.keyFor("Hello")
    keys.sent()
    expect(keys.keyFor("Hello")).not.toBe(first)
  })

  it("sends the key it was given", async () => {
    await startAgentChat("helper", "Hello", "key-1")
    expect(sentBody()).toEqual({
      agent_id: "helper",
      text: "Hello",
      idempotency_key: "key-1",
    })
    request.mockClear()
    await sendAgentMessage("chat-1", "Hello", "key-2")
    expect(sentBody()).toEqual({ text: "Hello", idempotency_key: "key-2" })
  })
})
