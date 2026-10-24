import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Store01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useT } from "@/lib/i18n/i18n"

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
    staleTime: 30_000,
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent variant="command" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{t("console.search.title")}</DialogTitle>
          <DialogDescription>{t("console.search.note")}</DialogDescription>
        </DialogHeader>
        <Command label={t("console.search.title")} shouldFilter={false} loop>
          <CommandInput
            dir="auto"
            value={query}
            onValueChange={setQuery}
            placeholder={t("console.search.placeholder")}
          />
          <CommandList>
            {matchingPages.length > 0 ? (
              <CommandGroup heading={t("console.search.pages")}>
                {matchingPages.map((page) => (
                  <CommandItem
                    key={page.key}
                    value={`page-${page.key}`}
                    onSelect={() => choose(page.open)}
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
              <CommandGroup heading={t("console.nav.shops")}>
                {matchingShops.map((shop) => (
                  <CommandItem
                    key={shop.business_id}
                    value={`shop-${shop.business_id}`}
                    onSelect={() => choose(() => openShop(shop))}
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
            <CommandEmpty>
              {shops.isPending
                ? t("console.home.loading")
                : t("console.search.none")}
            </CommandEmpty>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
