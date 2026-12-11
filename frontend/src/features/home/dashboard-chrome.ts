import { createContext, type ReactNode } from "react"

/**
 * What the grid hands each card: in edit mode the card's bar (handle, size,
 * duplicate, remove) takes the place of its period switch and link.
 */
export type CardChrome = { editBar: ReactNode | null }

export const CardChromeContext = createContext<CardChrome>({ editBar: null })
