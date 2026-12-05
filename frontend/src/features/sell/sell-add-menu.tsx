import { useState, type ReactElement } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FolderAddIcon,
  PlusSignIcon,
  Tag01Icon,
  Tag02Icon,
} from "@hugeicons/core-free-icons"

import { MenuNameField } from "@/components/database/database-column-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

import { sameName, useSectionSaves } from "./sell-section-saves"

type AddKind = "section" | "brand" | "tag"

const ADD_ICONS = {
  section: FolderAddIcon,
  brand: Tag02Icon,
  tag: Tag01Icon,
} as const

/**
 * Home's Sell "+" (owner direction, 5 Dec 2026): a new section, brand or
 * tag from the sidebar, each named in place in the menu like the Sell tabs'
 * "+". A new section opens on the Sell page (one of the same name opens
 * instead of a copy); a brand or tag says it was added. Each choice shows
 * only to people who may make it: sections and brands need catalog edit
 * (brands also the Owner or Accountant role), tags also the right to change
 * table fields, as Tags is a field on items.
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
  const t = useT()
  const saves = useSectionSaves()
  const [open, setOpen] = useState(false)
  const [naming, setNaming] = useState<AddKind | null>(null)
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

  const labels = {
    section: t("shell.sellNewSection"),
    brand: t("shell.sellNewBrand"),
    tag: t("shell.sellNewTag"),
  }
  const fieldLabels = {
    section: t("shell.sellSectionName"),
    brand: t("shell.sellBrandName"),
    tag: t("shell.sellTagName"),
  }

  async function save(kind: AddKind, name: string) {
    const trimmed = name.trim()
    if (!trimmed) return
    if (kind === "section") {
      const existing = sections.find((section) =>
        sameName(section.name, trimmed)
      )
      const id =
        existing?.id ?? (await saves.add(trimmed, t("shell.sellSectionFailed")))
      if (id) onSectionOpen(id)
      return
    }
    if (kind === "brand") {
      const result = await saves.addBrand(trimmed, t("shell.sellBrandFailed"))
      if (result === "added")
        toast.success(t("shell.sellBrandAdded", { name: trimmed }))
      else if (result === "exists")
        toast.info(t("shell.sellBrandExists", { name: trimmed }))
      return
    }
    const result = await saves.addTag(
      trimmed,
      t("shell.sellTagsField"),
      t("shell.sellTagFailed")
    )
    if (result === "added")
      toast.success(t("shell.sellTagAdded", { name: trimmed }))
    else if (result === "exists")
      toast.info(t("shell.sellTagExists", { name: trimmed }))
    else if (result === "wrong-type") toast.error(t("shell.sellTagsTaken"))
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setNaming(null)
      }}
    >
      <DropdownMenuTrigger render={trigger}>
        <HugeiconsIcon
          icon={PlusSignIcon}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      {open ? (
        <DropdownMenuContent align="end" width="auto" className="w-60">
          {naming ? (
            // The chosen kind's name field takes the typing at once.
            <div
              key={naming}
              ref={(node) => node?.querySelector("input")?.focus()}
            >
              <MenuNameField
                icon={ADD_ICONS[naming]}
                defaultValue=""
                label={fieldLabels[naming]}
                placeholder={labels[naming]}
                onSave={(name) => void save(naming, name)}
                onDone={() => {
                  setOpen(false)
                  setNaming(null)
                }}
              />
            </div>
          ) : (
            kinds.map((kind) => (
              <DropdownMenuItem
                key={kind}
                closeOnClick={false}
                onClick={() => setNaming(kind)}
              >
                <HugeiconsIcon
                  icon={ADD_ICONS[kind]}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                {labels[kind]}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  )
}
