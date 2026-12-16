import { createContext, useContext } from "react"

/**
 * The address values (search keys) that keep the sheet around this point on
 * screen: when one of them changes, the sheet closes or shows another record.
 * Set by `HeldByAddress`; empty where no sheet is held by the address.
 */
export const HeldAddressContext = createContext<readonly string[]>([])

export function useHeldAddress(): readonly string[] {
  return useContext(HeldAddressContext)
}
