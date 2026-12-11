import { useState } from "react"

const PREFIX = "kawave:device-switch:v1:"

/** An on/off choice this browser remembers; off until turned on. */
export function useDeviceSwitch(name: string) {
  const [on, setOn] = useState(() => {
    try {
      return window.localStorage.getItem(PREFIX + name) === "on"
    } catch {
      return false
    }
  })
  return [
    on,
    (next: boolean) => {
      setOn(next)
      try {
        window.localStorage.setItem(PREFIX + name, next ? "on" : "off")
      } catch {
        // Private browsing: the choice lasts until the page closes.
      }
    },
  ] as const
}
