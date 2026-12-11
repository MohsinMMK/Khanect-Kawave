import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { apiRequest } from "@/lib/http"

import {
  archiveAgent,
  clearAgentChats,
  saveAgentSettings,
  setAgentChatFavourite,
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
