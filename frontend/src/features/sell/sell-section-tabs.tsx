import { useLayoutEffect, useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  DashboardSquare01Icon,
  Layers01Icon,
  PlusSignIcon,
  ViewIcon,
  ViewOffIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"

import { MenuNameField } from "@/components/database/database-column-menu"
import { BarTip } from "@/components/database/database-pills"
import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import { useDirection } from "@/components/ui/direction"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  DatabaseBarButton,
  DatabaseTab,
  DatabaseTabList,
  DatabaseTabs,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { menuSectionIcon } from "@/features/catalog/menu-sections"
import {
  createCatalogCategory,
  updateCatalogCategory,
  updateProduct,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { CatalogCategory, SellVariant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  ALL_SECTION,
  KEYS_SECTION,
  NO_SECTION,
  SERVICES_SECTION,
} from "./sell-catalog"
import type { SellSections } from "./sell-section-order"

type SectionTab = {
  id: string
  label: string
  icon: Parameters<typeof HugeiconsIcon>[0]["icon"]
  /** A section of the shop's menu (Other included), which can be hidden. */
  section: boolean
}

const sameName = (left: string, right: string) =>
  left.localeCompare(right, undefined, { sensitivity: "accent" }) === 0

/** The saves behind the tabs' menu and "+", each refreshing the till's lists. */
function useSectionSaves() {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const refresh = () => {
    void client.invalidateQueries({ queryKey: keys.catalogCategories })
    void client.invalidateQueries({ queryKey: keys.products })
    void client.invalidateQueries({ queryKey: keys.sellVariants })
  }
  return {
    async add(name: string): Promise<string | null> {
      try {
        const created = await businessAction(() =>
          createCatalogCategory({ name })
        )
        client.setQueryData<CatalogCategory[]>(
          keys.catalogCategories,
          (current) => (current ? [...current, created] : current)
        )
        refresh()
        return created.id
      } catch (error) {
        toast.error(errorMessage(error, "The section was not added."))
        return null
      }
    },
    async rename(id: string, name: string) {
      try {
        await businessAction(() => updateCatalogCategory(id, { name }))
        refresh()
      } catch (error) {
        toast.error(errorMessage(error, "The new name was not saved."))
      }
    },
    async moveProduct(productId: string, sectionId: string) {
      try {
        await businessAction(() =>
          updateProduct(productId, { category_id: sectionId })
        )
        void client.invalidateQueries({ queryKey: keys.variants })
        refresh()
        return true
      } catch (error) {
        toast.error(errorMessage(error, "The item was not moved."))
        return false
      }
    },
  }
}

/**
 * The Sell page's sections as one row of tabs that scrolls sideways (owner
 * direction, 5 Dec 2026), after Notion's view tabs: Keys, All items, each
 * section of the shop's menu, then Services. It replaces the Section select
 * and shares Home's sidebar order and hiding (`useSellSections`).
 *
 * The open tab opens its menu: catalog editors rename a section or move it
 * left or right in the shop's menu; anyone hides a section for themselves or
 * shows a hidden one again. Catalog editors add a section with "+", which
 * opens it.
 */
export function SellSectionTabs({
  value,
  sections,
  keys: hasKeys,
  services,
  canEdit,
  onChange,
}: {
  /** The section shown, which may be the page's default. */
  value: string | undefined
  sections: SellSections
  /** Whether the shop has quick keys to offer as a section. */
  keys: boolean
  /** Whether services are sold, so they show as a section. */
  services: boolean
  /** Catalog edit: add, rename and move sections. */
  canEdit: boolean
  onChange: (section: string) => void
}) {
  const saves = useSectionSaves()
  const direction = useDirection()
  const [list, setList] = useState<HTMLDivElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [adding, setAdding] = useState(false)

  const tabs: SectionTab[] = [
    ...(hasKeys
      ? [
          {
            id: KEYS_SECTION,
            label: "Keys",
            icon: DashboardSquare01Icon,
            section: false,
          },
        ]
      : []),
    { id: ALL_SECTION, label: "All items", icon: Layers01Icon, section: false },
    ...sections.shown.map((section) => ({
      id: section.id,
      label: section.name,
      icon: menuSectionIcon(section.icon),
      section: true,
    })),
    ...(services
      ? [
          {
            id: SERVICES_SECTION,
            label: "Services",
            icon: Wrench01Icon,
            section: false,
          },
        ]
      : []),
  ]

  // The open tab stays in sight when the row scrolls.
  useLayoutEffect(() => {
    list
      ?.querySelector<HTMLElement>("[aria-current=page]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [list, value])

  const open = tabs.find((tab) => tab.id === value)
  const renamable = canEdit && open?.section && open.id !== NO_SECTION
  const place = open ? sections.movable.indexOf(open.id) : -1
  const movable = canEdit && place >= 0 && sections.movable.length > 1
  // In a right-to-left page the earlier tab is on the right.
  const leftBy = direction === "rtl" ? 1 : -1
  const hasMenu =
    renamable || movable || open?.section || sections.hidden.length > 0

  async function add(name: string) {
    const trimmed = name.trim()
    if (!trimmed) return
    const existing = sections.sections.find((section) =>
      sameName(section.name, trimmed)
    )
    const id = existing?.id ?? (await saves.add(trimmed))
    if (id) onChange(id)
  }

  return (
    <DatabaseTabs aria-label="Section" role="group">
      <DatabaseTabList ref={setList}>
        {tabs.map((tab) =>
          tab.id === value && hasMenu ? (
            <DropdownMenu
              key={tab.id}
              open={menuOpen}
              onOpenChange={setMenuOpen}
            >
              <DropdownMenuTrigger
                render={
                  <DatabaseTab
                    active
                    icon={tab.icon}
                    label={tab.label}
                    caret
                    aria-current="page"
                    title={tab.label}
                  />
                }
              />
              {menuOpen ? (
                <DropdownMenuContent
                  align="start"
                  width="auto"
                  className="w-60"
                >
                  {renamable ? (
                    <>
                      <MenuNameField
                        key={tab.id}
                        icon={tab.icon}
                        defaultValue={tab.label}
                        label="Section name"
                        onSave={(name) => {
                          const trimmed = name.trim()
                          if (trimmed && trimmed !== tab.label)
                            void saves.rename(tab.id, trimmed)
                        }}
                        onDone={() => setMenuOpen(false)}
                      />
                      <DropdownMenuSeparator />
                    </>
                  ) : null}
                  {movable || open?.section ? (
                    <DropdownMenuGroup>
                      {movable ? (
                        <>
                          <DropdownMenuItem
                            disabled={!sections.movable[place + leftBy]}
                            onClick={() => sections.move(tab.id, leftBy)}
                          >
                            <HugeiconsIcon
                              icon={ArrowLeft01Icon}
                              aria-hidden="true"
                            />
                            Move left
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={!sections.movable[place - leftBy]}
                            onClick={() =>
                              sections.move(tab.id, (leftBy * -1) as 1 | -1)
                            }
                          >
                            <HugeiconsIcon
                              icon={ArrowRight01Icon}
                              aria-hidden="true"
                            />
                            Move right
                          </DropdownMenuItem>
                        </>
                      ) : null}
                      {open?.section ? (
                        sections.isHidden(tab.id) ? (
                          <DropdownMenuItem
                            onClick={() => sections.setHidden(tab.id, false)}
                          >
                            <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
                            Show section
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            onClick={() => sections.setHidden(tab.id, true)}
                          >
                            <HugeiconsIcon
                              icon={ViewOffIcon}
                              aria-hidden="true"
                            />
                            Hide section
                          </DropdownMenuItem>
                        )
                      ) : null}
                    </DropdownMenuGroup>
                  ) : null}
                  {sections.hidden.length > 0 ? (
                    <>
                      {movable || open?.section ? (
                        <DropdownMenuSeparator />
                      ) : null}
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Hidden sections</DropdownMenuLabel>
                        {sections.hidden.map((section) => (
                          <DropdownMenuItem
                            key={section.id}
                            onClick={() =>
                              sections.setHidden(section.id, false)
                            }
                          >
                            <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
                            <span className="truncate" dir="auto">
                              Show {section.name}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </>
                  ) : null}
                </DropdownMenuContent>
              ) : null}
            </DropdownMenu>
          ) : (
            <DatabaseTab
              key={tab.id}
              active={tab.id === value}
              aria-current={tab.id === value ? "page" : undefined}
              icon={tab.icon}
              label={tab.label}
              title={tab.label}
              onClick={() => onChange(tab.id)}
            />
          )
        )}
      </DatabaseTabList>

      {canEdit ? (
        <DropdownMenu open={adding} onOpenChange={setAdding}>
          <BarTip
            label="Add a section"
            trigger={
              <DropdownMenuTrigger
                render={
                  <DatabaseBarButton
                    aria-label="Add a section"
                    className="ms-0.5"
                  />
                }
              />
            }
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
          </BarTip>
          {adding ? (
            <DropdownMenuContent align="start" width="auto" className="w-60">
              <MenuNameField
                icon={PlusSignIcon}
                defaultValue=""
                label="New section name"
                placeholder="New section"
                onSave={(name) => void add(name)}
                onDone={() => setAdding(false)}
              />
            </DropdownMenuContent>
          ) : null}
        </DropdownMenu>
      ) : null}
    </DatabaseTabs>
  )
}

type OfferedProduct = {
  id: string
  name: string
  /** The section it sells in now. */
  from: string
}

/**
 * A section with nothing to sell yet: says so and, for catalog editors,
 * offers the shop's other items to move into it. An item moves with all its
 * sizes, out of the section it was in.
 */
export function SellEmptySection({
  sectionId,
  name,
  items,
  canEdit,
}: {
  sectionId: string
  name: string
  /** Every item the till sells. */
  items: readonly SellVariant[]
  canEdit: boolean
}) {
  const saves = useSectionSaves()
  const [text, setText] = useState("")
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set())
  const offered = useMemo(() => {
    const byProduct = new Map<string, OfferedProduct>()
    for (const item of items) {
      if (!item.is_active || item.category_id === sectionId) continue
      if (moved.has(item.product_id) || byProduct.has(item.product_id)) continue
      byProduct.set(item.product_id, {
        id: item.product_id,
        name: item.product_name ?? item.name,
        from: item.category_name ?? "Other",
      })
    }
    const needle = text.trim().toLocaleLowerCase()
    return [...byProduct.values()]
      .filter(
        (product) =>
          !needle || product.name.toLocaleLowerCase().includes(needle)
      )
      .sort((left, right) => left.name.localeCompare(right.name))
      .slice(0, 50)
  }, [items, sectionId, moved, text])

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">
        No items in <bdi>{name}</bdi> yet.
      </p>
      {canEdit ? (
        <Popover>
          <PopoverTrigger render={<Button type="button" variant="outline" />}>
            <HugeiconsIcon icon={PlusSignIcon} data-icon="inline-start" />
            Add items
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            variant="compact-menu"
            className="w-80"
          >
            <Command
              items={offered}
              filter={null}
              value={text}
              onValueChange={(next, details) => {
                if (details.reason !== "item-press") setText(next)
              }}
            >
              <CommandInput
                dir="auto"
                aria-label={`Find an item to move to ${name}`}
                placeholder="Search items"
              />
              <CommandEmpty>Nothing matches</CommandEmpty>
              <CommandList>
                {(product: OfferedProduct) => (
                  <CommandItem
                    key={product.id}
                    value={product}
                    onClick={async () => {
                      setMoved((current) => new Set(current).add(product.id))
                      if (!(await saves.moveProduct(product.id, sectionId)))
                        setMoved((current) => {
                          const next = new Set(current)
                          next.delete(product.id)
                          return next
                        })
                    }}
                  >
                    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
                      <bdi className="truncate">{product.name}</bdi>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        from <bdi>{product.from}</bdi>
                      </span>
                    </span>
                  </CommandItem>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
