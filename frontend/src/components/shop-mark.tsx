import { useState } from "react"

import { IconTile } from "@/components/icon-tile"
import { shopInitial } from "@/features/settings/shop-logo-model"

/**
 * A shop's mark: its logo, or its initial until the logo loads and when it
 * has none (the logo route answers 204 then).
 */
export function ShopMark({
  name,
  logoSrc,
}: {
  name: string
  logoSrc?: string | null
}) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const showLogo = Boolean(logoSrc) && loaded === logoSrc
  return (
    <IconTile size="shop" aria-hidden="true">
      {logoSrc ? (
        <img
          src={logoSrc}
          alt=""
          className={showLogo ? "size-full object-contain" : "hidden"}
          onLoad={() => setLoaded(logoSrc)}
          onError={() => setLoaded(null)}
        />
      ) : null}
      {showLogo ? null : (
        <span className="text-sm font-medium" dir="auto">
          {shopInitial(name)}
        </span>
      )}
    </IconTile>
  )
}
