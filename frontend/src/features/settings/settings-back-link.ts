import { createContext, type ReactNode } from "react"

/** The back link a Settings page header shows on phones. */
export const SettingsBackLinkContext = createContext<ReactNode>(null)

/**
 * Where a Settings page's header renders: above the page's centered column,
 * full width like every workspace header. Without it (a section rendered on
 * its own) the header stays in place.
 */
export const SettingsHeaderSlotContext = createContext<HTMLElement | null>(null)
