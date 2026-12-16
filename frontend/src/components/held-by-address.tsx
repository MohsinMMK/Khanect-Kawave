import type { ReactNode } from "react"

import { HeldAddressContext, useHeldAddress } from "@/hooks/use-held-address"

/**
 * Names the address values that keep the sheets inside it open (`task`,
 * `returnFor`, a register's record key), so browser Back or a link that
 * changes one asks before typed values go (`UnsavedLeaveGuard`). Name only
 * the keys whose change takes the sheet away; a search, filter or tab that
 * leaves it open is not one. Nested use adds to the keys around it.
 */
export function HeldByAddress({
  keys,
  children,
}: {
  keys: readonly (string | undefined)[]
  children: ReactNode
}) {
  const around = useHeldAddress()
  const held = [...around]
  for (const key of keys) if (key && !held.includes(key)) held.push(key)
  return (
    <HeldAddressContext.Provider value={held}>
      {children}
    </HeldAddressContext.Provider>
  )
}
