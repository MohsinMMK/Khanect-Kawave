import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { FolderAddIcon, Tag01Icon, Tag02Icon } from "@hugeicons/core-free-icons"

import { MenuNameField } from "@/components/database/database-column-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

import type { AddKind } from "./sell-add-menu"
import { NO_SECTION } from "./sell-catalog"
import { sameName, useSectionSaves } from "./sell-section-saves"

const ADD_ICONS = {
  section: FolderAddIcon,
  brand: Tag02Icon,
  tag: Tag01Icon,
} as const

/**
 * The open Sell "+" menu: its choices, then the chosen kind's name field and
 * save. Loaded only when the menu opens, so the name field and the catalog
 * and field saves stay out of every visit's start-up download.
 */
export default function SellAddMenuContent({
  kinds,
  sections,
  onSectionOpen,
  onClose,
}: {
  kinds: readonly AddKind[]
  sections: readonly { id: string; name: string }[]
  onSectionOpen: (id: string) => void
  onClose: () => void
}) {
  const t = useT()
  const saves = useSectionSaves()
  const [naming, setNaming] = useState<AddKind | null>(null)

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
      // "Other" holds unsectioned items; a new section of that name is made.
      const existing = sections.find(
        (section) =>
          section.id !== NO_SECTION && sameName(section.name, trimmed)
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

  if (naming) {
    // The chosen kind's name field takes the typing at once.
    return (
      <div key={naming} ref={(node) => node?.querySelector("input")?.focus()}>
        <MenuNameField
          icon={ADD_ICONS[naming]}
          defaultValue=""
          label={fieldLabels[naming]}
          placeholder={labels[naming]}
          onSave={(name) => void save(naming, name)}
          onDone={onClose}
        />
      </div>
    )
  }
  return kinds.map((kind) => (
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
}
