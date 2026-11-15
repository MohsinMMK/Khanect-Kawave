import { cleanup, configure } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import userEvent from "@testing-library/user-event"
import { afterEach } from "vite-plus/test"

// Files run in parallel; give async queries headroom under CPU contention
// instead of the 1 s default. Assertions are unchanged.
configure({ asyncUtilTimeout: 10_000 })

// user-event pauses for a timer tick between every key and pointer action by
// default. Each action is already wrapped in act(), so tests skip the pause;
// a test can still pass its own `delay` to userEvent.setup().
const setupUserEvent = userEvent.setup
Object.defineProperty(userEvent, "setup", {
  configurable: true,
  value: (options?: Parameters<typeof setupUserEvent>[0]) =>
    setupUserEvent({ delay: null, ...options }),
})

const storage = new Map<string, string>()
if (
  !globalThis.localStorage ||
  typeof globalThis.localStorage.getItem !== "function"
) {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value))
      },
      removeItem: (key: string) => {
        storage.delete(key)
      },
      clear: () => {
        storage.clear()
      },
      key: (index: number) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size
      },
    },
  })
}

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList
}

// jsdom has no Web Animations; Base UI's Scroll Area (register tables) asks
// an element for its running animations after a scroll settles. With the stub
// in place, Base UI's own flag keeps popups closing at once, as they did when
// jsdom had no `getAnimations` at all.
if (typeof Element.prototype.getAnimations !== "function") {
  Element.prototype.getAnimations = () => []
}
Object.assign(globalThis, { BASE_UI_ANIMATIONS_DISABLED: true })

// jsdom has no layout and logs "Not implemented" for every scrollTo call; the
// router's scroll restoration calls it on each navigation.
window.scrollTo = (() => undefined) as typeof window.scrollTo

// Node's BroadcastChannel reaches every worker thread in the process, so a
// login/logout notice from one parallel test file would re-check the session
// in another. Keep channel delivery inside the current test file.
const fileChannels = new Map<string, Set<FileLocalBroadcastChannel>>()
class FileLocalBroadcastChannel extends EventTarget {
  readonly name: string
  onmessage: ((event: MessageEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent) => void) | null = null
  private closed = false
  constructor(name: string) {
    super()
    this.name = String(name)
    const peers = fileChannels.get(this.name) ?? new Set()
    peers.add(this)
    fileChannels.set(this.name, peers)
  }
  postMessage(message: unknown) {
    if (this.closed)
      throw new DOMException("Channel is closed", "InvalidStateError")
    for (const peer of fileChannels.get(this.name) ?? []) {
      if (peer === this) continue
      setTimeout(() => {
        if (peer.closed) return
        const event = new MessageEvent("message", {
          data: structuredClone(message),
        })
        peer.onmessage?.(event)
        peer.dispatchEvent(event)
      }, 0)
    }
  }
  close() {
    this.closed = true
    fileChannels.get(this.name)?.delete(this)
  }
}
Object.defineProperty(globalThis, "BroadcastChannel", {
  configurable: true,
  writable: true,
  value: FileLocalBroadcastChannel,
})

afterEach(() => {
  cleanup()
  // Registers keep their open view tab per browser tab; start each test fresh.
  window.sessionStorage.clear()
})
