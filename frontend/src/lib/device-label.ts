/**
 * Names the device and browser behind a sign-in from its recorded browser
 * string (Settings › Security › Active sessions): “Mac · Chrome”,
 * “iPhone · Safari”. Only for display; the server never trusts it.
 */
export type DeviceKind = "laptop" | "desktop" | "phone" | "tablet"

export type DeviceName =
  | "mac"
  | "windows"
  | "chromebook"
  | "linux"
  | "iphone"
  | "ipad"
  | "androidPhone"
  | "androidTablet"
  | "unknown"

export type BrowserName =
  | "Chrome"
  | "Safari"
  | "Edge"
  | "Firefox"
  | "Opera"
  | "Samsung Internet"

export type DeviceLabel = {
  device: DeviceName
  kind: DeviceKind
  /** `null` when the browser string names none we know. */
  browser: BrowserName | null
}

function deviceOf(agent: string): Pick<DeviceLabel, "device" | "kind"> {
  if (/iPhone|iPod/.test(agent)) return { device: "iphone", kind: "phone" }
  if (/iPad/.test(agent)) return { device: "ipad", kind: "tablet" }
  if (/Android/.test(agent)) {
    // Android tablets leave “Mobile” out of the browser string.
    return /Mobile/.test(agent)
      ? { device: "androidPhone", kind: "phone" }
      : { device: "androidTablet", kind: "tablet" }
  }
  if (/CrOS/.test(agent)) return { device: "chromebook", kind: "laptop" }
  if (/Macintosh|Mac OS X/.test(agent)) {
    // iPadOS asks for desktop sites as a Mac; a touch screen gives it away
    // only in the browser, so the server-side string stays “Mac” here.
    return { device: "mac", kind: "laptop" }
  }
  if (/Windows/.test(agent)) return { device: "windows", kind: "desktop" }
  if (/Linux|X11/.test(agent)) return { device: "linux", kind: "desktop" }
  return { device: "unknown", kind: "desktop" }
}

function browserOf(agent: string): BrowserName | null {
  // Order matters: Edge, Opera and Samsung also say “Chrome” and “Safari”.
  if (/Edg(e|A|iOS)?\//.test(agent)) return "Edge"
  if (/OPR\/|Opera/.test(agent)) return "Opera"
  if (/SamsungBrowser\//.test(agent)) return "Samsung Internet"
  if (/Firefox\/|FxiOS\//.test(agent)) return "Firefox"
  if (/Chrome\/|CriOS\//.test(agent)) return "Chrome"
  if (/Safari\//.test(agent)) return "Safari"
  return null
}

export function describeDevice(
  userAgent: string | null | undefined
): DeviceLabel {
  const agent = userAgent?.trim() ?? ""
  if (!agent) return { device: "unknown", kind: "desktop", browser: null }
  return { ...deviceOf(agent), browser: browserOf(agent) }
}
