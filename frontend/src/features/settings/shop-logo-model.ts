import { businessLogoUrl } from "@/lib/api"
import { translate, type Translate } from "@/lib/i18n/i18n"
import type { ShopSettings } from "@/lib/types"

/** English wording when no interface translator is passed (tests, defaults). */
const englishT: Translate = (key, values) => translate("en", key, values)

/** Mirrors `POST /api/settings/logo` (docs/api.md); the server stays authoritative. */
export const LOGO_MAX_BYTES = 256 * 1024
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
export type LogoMime = (typeof LOGO_TYPES)[number]

/** Client-side pre-check before reading a chosen logo file. */
export function logoFileError(
  file: {
    type: string
    size: number
  },
  t: Translate = englishT
): string | undefined {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type))
    return t("settings.shop.logo.errorType")
  if (file.size > LOGO_MAX_BYTES)
    return t("settings.shop.logo.errorSize", {
      size: Math.ceil(file.size / 1024).toLocaleString(),
    })
  if (file.size === 0) return t("settings.shop.logo.errorEmpty")
  return undefined
}

/** Base64 of a file without a `data:` prefix. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  return btoa(binary)
}

/** The shop's first letter for the logo stand-in; blank names show nothing. */
export function shopInitial(name: string): string {
  const first = Array.from(name.trim())[0] ?? ""
  return first.toLocaleUpperCase()
}

/** The saved logo's address, cache-busted by its content hash. */
export function savedLogoSrc(settings: ShopSettings): string | null {
  return settings.logo
    ? `${businessLogoUrl()}?v=${encodeURIComponent(settings.logo.sha256)}`
    : null
}
