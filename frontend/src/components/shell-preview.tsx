import { cn } from "cn"

import { KawaveMark } from "@/components/kawave-mark"
import { useT } from "@/lib/i18n/i18n"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  DashboardSquare01Icon,
  Home01Icon,
  Money01Icon,
  Package01Icon,
  Search01Icon,
  Settings01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SidebarLeftIcon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons"

const rail = [
  { icon: Home01Icon, label: "Home", active: true },
  { icon: ShoppingCart01Icon, label: "Sales" },
  { icon: ShoppingBag01Icon, label: "Purchasing" },
  { icon: Package01Icon, label: "Inventory" },
  { icon: Money01Icon, label: "Money" },
] as const

const RAIL_PICTURE_ITEM =
  "flex h-11 w-16 flex-col items-center justify-center gap-0.5 rounded-lg text-3xs leading-tight"

/** Until a shop name is typed, the switcher shows where it will appear. */
const PLACEHOLDER_SHOP_NAME = "Your shop"

function firstLetter(text: string) {
  return Array.from(text.trim())[0]?.toLocaleUpperCase() ?? ""
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(firstLetter).join("")
}

/** A grey bar standing in for text the picture does not spell out. */
function Placeholder({ className }: { className: string }) {
  return (
    <span
      className={cn("block h-2 rounded-full bg-muted-foreground/20", className)}
    />
  )
}

/**
 * The account-entry card's picture of the app (after Meteroid's onboarding):
 * a quiet drawing of the staff shell on Home (`shop`) or of the Console
 * (`console`), with grey bars for content. The shop picture shows the shop
 * name and the owner's name as they are typed, where the real shell's shop
 * switcher and account menu put them (sidebar-shop-menu.tsx). It keeps the
 * same space above and below it in its panel, runs off the end edge, and is
 * hidden from assistive tech behind one label.
 */
export function ShellPreview({
  kind = "shop",
  shopName = "",
  personName = "",
}: {
  kind?: "shop" | "console"
  shopName?: string
  personName?: string
}) {
  return kind === "console" ? (
    <ConsolePicture />
  ) : (
    <ShopPicture shopName={shopName} personName={personName} />
  )
}

const PICTURE =
  "pointer-events-none absolute inset-y-16 start-12 flex w-[52rem] max-w-none overflow-hidden rounded-s-2xl border-y border-s border-border bg-background text-start text-foreground select-none"

/** The Console is one panel of groups, so its picture has no rail. */
function ConsolePicture() {
  const t = useT()
  return (
    <figure aria-label={t("console.preview.label")} className={PICTURE}>
      <div aria-hidden="true" className="contents">
        <div className="flex w-60 shrink-0 flex-col gap-1 border-e border-sidebar-border bg-sidebar p-2 text-sm text-sidebar-foreground [&_svg]:size-4">
          <div className="flex h-12 items-center gap-2 px-2">
            <KawaveMark className="h-5 shrink-0" />
            <span className="truncate font-heading text-sm font-medium">
              {t("console.title")}
            </span>
          </div>
          <span className="mt-2 px-2 text-xs text-sidebar-foreground">
            {t("console.nav.run")}
          </span>
          <span className="flex h-8 items-center gap-2 rounded-lg bg-sidebar-accent px-2 font-medium text-sidebar-accent-foreground">
            <HugeiconsIcon icon={DashboardSquare01Icon} />
            {t("console.nav.overview")}
          </span>
          {["w-16", "w-28", "w-20"].map((width, index) => (
            <span key={index} className="flex h-8 items-center gap-2 px-2">
              <HugeiconsIcon icon={Package01Icon} />
              <Placeholder className={width} />
            </span>
          ))}
          <span className="mt-4 px-2 text-xs text-sidebar-foreground">
            {t("console.nav.watch")}
          </span>
          {["w-28", "w-16"].map((width, index) => (
            <span key={index} className="flex h-8 items-center gap-2 px-2">
              <HugeiconsIcon icon={Package01Icon} />
              <Placeholder className={width} />
            </span>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-6">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 font-heading text-sm font-medium [&_svg]:size-4">
              <HugeiconsIcon icon={DashboardSquare01Icon} />
              {t("console.nav.overview")}
            </span>
            <span className="h-9 w-24 rounded-full bg-primary" />
          </div>
          <span className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((card) => (
              <span
                key={card}
                className="flex h-24 flex-col justify-end gap-2 rounded-2xl border border-border p-4"
              >
                <Placeholder className="w-16" />
                <Placeholder className="h-4 w-12" />
              </span>
            ))}
          </span>
          <span className="flex flex-col gap-3 rounded-2xl border border-border p-4">
            {[0, 1, 2, 3].map((row) => (
              <span key={row} className="flex items-center gap-3">
                <Placeholder className="w-40" />
                <Placeholder className="w-16" />
              </span>
            ))}
          </span>
        </div>
      </div>
    </figure>
  )
}

function ShopPicture({
  shopName,
  personName,
}: {
  shopName: string
  personName: string
}) {
  const shownShop = shopName.trim() || PLACEHOLDER_SHOP_NAME
  const personInitials = initials(personName)

  return (
    <figure
      aria-label="Example of Kawave with your shop's name"
      className={PICTURE}
    >
      <div aria-hidden="true" className="contents">
        <div className="flex w-(--sidebar-rail-width) shrink-0 flex-col items-center gap-1 border-e border-sidebar-border bg-sidebar py-3 text-sidebar-foreground [&_svg]:size-4">
          <span className="grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={SidebarLeftIcon} />
          </span>
          {rail.map((item) => (
            <span
              key={item.label}
              className={cn(
                RAIL_PICTURE_ITEM,
                "active" in item &&
                  "bg-sidebar-accent text-sidebar-accent-foreground"
              )}
            >
              <HugeiconsIcon icon={item.icon} />
              {item.label}
            </span>
          ))}
          <span className={cn(RAIL_PICTURE_ITEM, "mt-auto")}>
            <HugeiconsIcon icon={Settings01Icon} />
            Settings
          </span>
        </div>
        <div className="flex w-60 shrink-0 flex-col gap-1 border-e border-sidebar-border bg-sidebar p-2 text-sm text-sidebar-foreground [&_svg]:size-4">
          <div className="flex h-12 items-center gap-2 rounded-lg px-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-accent font-medium text-sidebar-accent-foreground">
              {firstLetter(shownShop)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                dir="auto"
                className={cn(
                  "truncate font-medium",
                  !shopName.trim() && "text-sidebar-foreground"
                )}
              >
                {shownShop}
              </span>
              <span className="truncate text-xs text-sidebar-foreground">
                Owner
              </span>
            </span>
            <HugeiconsIcon
              icon={UnfoldMoreIcon}
              className="text-sidebar-foreground"
            />
          </div>
          <div className="flex h-8 items-center justify-between ps-2">
            <span className="font-heading text-sm font-medium">Home</span>
            <HugeiconsIcon icon={Search01Icon} />
          </div>
          <span className="flex h-8 items-center gap-2 px-2">
            <HugeiconsIcon icon={Add01Icon} />
            New sale
          </span>
          <span className="flex h-8 items-center gap-2 rounded-lg bg-sidebar-accent px-2 font-medium text-sidebar-accent-foreground">
            <HugeiconsIcon icon={Home01Icon} />
            Home
          </span>
          <span className="mt-4 flex flex-col gap-3 px-2">
            <Placeholder className="w-16" />
            <Placeholder className="w-36" />
            <Placeholder className="w-28" />
          </span>
          <div className="mt-auto flex h-12 items-center gap-2 px-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
              {personInitials}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              {personName.trim() ? (
                <span dir="auto" className="truncate font-medium">
                  {personName.trim()}
                </span>
              ) : (
                <Placeholder className="w-24" />
              )}
              <Placeholder className="w-28" />
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-6">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 font-heading text-sm font-medium [&_svg]:size-4">
              <HugeiconsIcon icon={Home01Icon} />
              Home
            </span>
            <span className="h-9 w-24 rounded-full bg-primary" />
          </div>
          <span className="flex flex-col gap-3 rounded-2xl border border-border p-4">
            <span className="font-medium">Setup checklist</span>
            {[0, 1].map((row) => (
              <span
                key={row}
                className="flex flex-col gap-2 rounded-xl border border-border p-3"
              >
                <Placeholder className="w-48" />
                <Placeholder className="w-24" />
              </span>
            ))}
          </span>
          <span className="grid grid-cols-2 gap-3">
            <span className="flex h-40 flex-col justify-end gap-2 rounded-2xl bg-muted p-4">
              <Placeholder className="w-20" />
              <Placeholder className="h-4 w-28" />
            </span>
            <span className="flex flex-col gap-3">
              {[0, 1].map((card) => (
                <span
                  key={card}
                  className="flex flex-1 flex-col justify-center gap-2 rounded-2xl border border-border px-4"
                >
                  <Placeholder className="w-28" />
                  <Placeholder className="w-16" />
                </span>
              ))}
            </span>
          </span>
        </div>
      </div>
    </figure>
  )
}
