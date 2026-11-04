import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Store01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { PaletteDialog } from "@/components/command-palette/palette-dialog"
import {
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
} from "@/components/ui/command"
import { useT } from "@/lib/i18n/i18n"
import { STALE } from "@/lib/query-policy"

import { consoleKeys, fetchConsoleShops, type ConsoleShop } from "./console-api"
import { matchesShopSearch } from "./console-register"

/** How many shops the search lists before the query narrows them. */
const SEARCH_RESULTS = 8

export type ConsolePage = {
  key: string
  label: string
  icon: Parameters<typeof HugeiconsIcon>[0]["icon"]
  open: () => void
}

/**
 * The Console's ⌘K / Ctrl K search: its pages, then shops by name, owner or
 * email. It reads the shop list the register already holds and opens a shop
 * in the register's record sheet.
 */
export function ConsoleSearch({
  open,
  onOpenChange,
  pages,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pages: readonly ConsolePage[]
}) {
  const t = useT()
  const navigate = useNavigate()
  // The query starts empty each time the search opens.
  const [search, setSearch] = useState({ open, query: "" })
  if (search.open !== open) setSearch({ open, query: "" })
  const query = search.query
  const setQuery = (next: string) =>
    setSearch((current) => ({ ...current, query: next }))
  const shops = useQuery({
    queryKey: consoleKeys.shops,
    queryFn: ({ signal }) => fetchConsoleShops(signal),
    enabled: open,
    staleTime: STALE.route,
    retry: false,
  })
  const needle = query.trim().toLocaleLowerCase()
  const matchingPages = pages.filter((page) =>
    page.label.toLocaleLowerCase().includes(needle)
  )
  const matchingShops = (shops.data?.shops ?? [])
    .filter((shop) => matchesShopSearch(shop, query))
    .slice(0, needle ? undefined : SEARCH_RESULTS)

  function choose(action: () => void) {
    onOpenChange(false)
    action()
  }

  function openShop(shop: ConsoleShop) {
    void navigate({ to: "/console", search: { shop: shop.business_id } })
  }

  return (
    <PaletteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("console.search.title")}
      note={t("console.search.note")}
      placeholder={t("console.search.placeholder")}
      query={query}
      onQueryChange={setQuery}
    >
      {matchingPages.length > 0 ? (
        <CommandGroup>
          <CommandGroupLabel>{t("console.search.pages")}</CommandGroupLabel>
          {matchingPages.map((page) => (
            <CommandItem
              key={page.key}
              value={`page-${page.key}`}
              onClick={() => choose(page.open)}
            >
              <HugeiconsIcon
                icon={page.icon}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              {page.label}
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {matchingShops.length > 0 ? (
        <CommandGroup>
          <CommandGroupLabel>{t("console.nav.shops")}</CommandGroupLabel>
          {matchingShops.map((shop) => (
            <CommandItem
              key={shop.business_id}
              value={`shop-${shop.business_id}`}
              onClick={() => choose(() => openShop(shop))}
            >
              <HugeiconsIcon
                icon={Store01Icon}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span dir="auto" className="min-w-0 truncate">
                {shop.shop_name}
              </span>
              <span
                dir="auto"
                className="ms-auto min-w-0 truncate text-xs font-normal text-muted-foreground"
              >
                {shop.owner_email}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {matchingPages.length === 0 && matchingShops.length === 0 ? (
        // Pages and shops are filtered here, so the list itself is empty (the
        // built-in empty state needs the Command's own items).
        <p
          role="status"
          className="py-6 text-center text-base text-muted-foreground md:text-sm"
        >
          {shops.isPending
            ? t("console.home.loading")
            : t("console.search.none")}
        </p>
      ) : null}
    </PaletteDialog>
  )
}
