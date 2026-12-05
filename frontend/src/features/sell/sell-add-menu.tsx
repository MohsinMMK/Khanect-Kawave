import { lazy, Suspense, useState, type ReactElement } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { PlusSignIcon } from "@hugeicons/core-free-icons"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export type AddKind = "section" | "brand" | "tag"

const loadContent = () => import("./sell-add-menu-content")
const SellAddMenuContent = lazy(loadContent)

/**
 * Home's Sell "+" (owner direction, 5 Dec 2026): a new section, brand or
 * tag from the sidebar, each named in place in the menu like the Sell tabs'
 * "+". A new section opens on the Sell page (one of the same name opens
 * instead of a copy); a brand or tag says it was added. Each choice shows
 * only to people who may make it: sections and brands need catalog edit
 * (brands also the Owner or Accountant role), tags also the right to change
 * table fields, as Tags is a field on items.
 *
 * The shell draws only the button; the menu's choices, name field and saves
 * load when it is pointed at or opened, keeping start-up small.
 */
export function SellAddMenu({
  trigger,
  sections,
  canSection,
  canBrand,
  canTag,
  onSectionOpen,
}: {
  /** The "+" button; the menu renders its own icon inside it. */
  trigger: ReactElement
  /** The shop's sections, to open one of the same name. */
  sections: readonly { id: string; name: string }[]
  canSection: boolean
  canBrand: boolean
  canTag: boolean
  onSectionOpen: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const kinds = (
    [
      ["section", canSection],
      ["brand", canBrand],
      ["tag", canTag],
    ] as const
  )
    .filter(([, allowed]) => allowed)
    .map(([kind]) => kind)
  if (!kinds.length) return null

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={trigger}
        onPointerEnter={() => void loadContent()}
        onFocus={() => void loadContent()}
      >
        <HugeiconsIcon
          icon={PlusSignIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      {open ? (
        <DropdownMenuContent align="end" width="auto" className="w-60">
          <Suspense fallback={null}>
            <SellAddMenuContent
              kinds={kinds}
              sections={sections}
              onSectionOpen={onSectionOpen}
              onClose={() => setOpen(false)}
            />
          </Suspense>
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  )
}
