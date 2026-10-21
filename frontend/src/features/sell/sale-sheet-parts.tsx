import { useState } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

/**
 * The task sheet's header icon, where a record sheet shows its picture. A
 * new icon (the tick when a sale completes) scales in gently (DESIGN.md
 * Motion); the one the sheet opens with arrives with the sheet.
 */
export function SaleSheetIcon({ icon }: { icon: IconSvgElement }) {
  const [shownIcon, setShownIcon] = useState(icon)
  const [arrivals, setArrivals] = useState(0)
  if (icon !== shownIcon) {
    setShownIcon(icon)
    setArrivals((count) => count + 1)
  }
  return (
    <Avatar>
      <AvatarFallback>
        <HugeiconsIcon
          // A fresh element restarts the arrival for each new icon.
          key={arrivals}
          icon={icon}
          aria-hidden="true"
          data-arriving={arrivals > 0 || undefined}
          className="data-arriving:animate-in data-arriving:duration-(--duration-moderate) data-arriving:ease-(--ease-enter) data-arriving:fade-in-0 data-arriving:zoom-in-75"
        />
      </AvatarFallback>
    </Avatar>
  )
}

/**
 * Stands in for the empty sale while it loads: customer row, item tabs and
 * the two item fields, so a content-sized phone drawer opens at the height
 * the sale keeps.
 */
export function SaleLoadingBody({ label }: { label: string }) {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label={label}>
      <Skeleton className="h-11 w-full" />
      <div className="mt-3 flex flex-col gap-6 md:mt-4">
        <Skeleton className="h-11 w-full" />
        <div className="flex flex-col gap-4 pb-4 md:gap-6 md:pb-6">
          <div className="flex flex-col gap-4">
            <SaleLoadingField />
            <SaleLoadingField />
          </div>
          <Skeleton className="mt-2 h-11 w-full" />
        </div>
      </div>
    </div>
  )
}

function SaleLoadingField() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-4.75 w-28" />
      <Skeleton className="h-11 w-full" />
    </div>
  )
}

/** The empty sale's footer shape (subtotal, then actions) with a live Close. */
export function SaleLoadingFooter({
  onClose,
  disabled = false,
}: {
  onClose: () => void
  disabled?: boolean
}) {
  return (
    <div className="flex w-full flex-col gap-2 py-3">
      <Skeleton className="h-19.5 w-full" />
      <div className="flex items-center gap-2">
        <Skeleton className="h-11 min-w-0 flex-1" />
        <Button variant="outline" disabled={disabled} onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}
