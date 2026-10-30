import { useCallback, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"

import { fetchBrands } from "@/lib/api"
import { keys } from "@/lib/query-keys"

/** The managed brand behind a brand name, for its logo. */
export type BrandLogo = { id: string; hasLogo: boolean }

/**
 * Managed brands by lower-case name, for finders whose rows carry only the
 * brand's name (devices in stock). Until brands load, rows show initials.
 */
export function useBrandLogos(): (name: string) => BrandLogo | undefined {
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })
  const byName = useMemo(
    () =>
      new Map(
        (brands.data ?? []).map((brand) => [
          brand.name.toLocaleLowerCase(),
          { id: brand.id, hasLogo: brand.has_logo },
        ])
      ),
    [brands.data]
  )
  return useCallback(
    (name: string) => byName.get(name.toLocaleLowerCase()),
    [byName]
  )
}
