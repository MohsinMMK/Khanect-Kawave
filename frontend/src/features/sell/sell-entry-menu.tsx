import type { SaleEntryKind, SellItemTab } from "./sale-entry"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useT } from "@/lib/i18n/i18n"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowDown01Icon,
  CircleQuestionMarkIcon,
} from "@hugeicons/core-free-icons"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"

/**
 * How a sale goes and its tax and warranty, in one small help at the end of
 * the search row (owner decision, 5 Dec 2026).
 */
export function SellSaleHelp({
  taxApplied,
  warrantiesOn,
}: {
  taxApplied?: boolean
  warrantiesOn: boolean
}) {
  const t = useT()
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("onboarding.tip.sell.title")}
          />
        }
      >
        <HugeiconsIcon icon={CircleQuestionMarkIcon} />
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverHeader>
          <PopoverTitle>{t("onboarding.tip.sell.title")}</PopoverTitle>
          <PopoverDescription>
            {t("onboarding.tip.sell.text")}
          </PopoverDescription>
        </PopoverHeader>
        <p className="text-sm text-muted-foreground">
          {taxApplied
            ? "Tax follows the shop configuration."
            : "No tax is currently applied."}
          {warrantiesOn &&
            " Warranty terms are saved with the device when the sale is completed."}
        </p>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Entering an item by hand: one menu, or one button when the shop sells only
 * stock items (owner decision, 5 Dec 2026).
 */
export function SellEntryMenu({
  deviceIdentity,
  servicesOn,
  shownItemTab,
  onOpen,
}: {
  deviceIdentity: boolean
  servicesOn: boolean
  shownItemTab: SellItemTab
  onOpen: (kind: SaleEntryKind) => void
}) {
  const entryKinds: { kind: SaleEntryKind; label: string }[] = [
    ...(deviceIdentity ? [{ kind: "device" as const, label: "Device" }] : []),
    {
      kind: "accessory",
      label: deviceIdentity ? "Accessory" : "Item",
    },
    ...(servicesOn ? [{ kind: "service" as const, label: "Service" }] : []),
  ]
  return entryKinds.length === 1 ? (
    <Button
      type="button"
      variant="outline"
      aria-label="Enter an item by hand"
      aria-pressed={shownItemTab === "accessory"}
      onClick={() => onOpen("accessory")}
    >
      <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
      Item
    </Button>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            aria-label="Enter an item by hand"
          />
        }
      >
        <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
        Item
        <HugeiconsIcon icon={ArrowDown01Icon} data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="auto" className="w-44">
        {entryKinds.map(({ kind, label }) => (
          <DropdownMenuItem key={kind} onClick={() => onOpen(kind)}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
