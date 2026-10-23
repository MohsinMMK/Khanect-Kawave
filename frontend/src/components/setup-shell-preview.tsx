import { cn } from "cn"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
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
  { icon: Home01Icon, active: true },
  { icon: ShoppingCart01Icon },
  { icon: ShoppingBag01Icon },
  { icon: Package01Icon },
  { icon: Money01Icon },
] as const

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
 * Setup's picture of the app (after Meteroid's onboarding): a quiet drawing
 * of the staff shell on Home, with grey bars for content, that shows the
 * shop name and the owner's name as they are typed, where the real shell's
 * shop switcher and account menu put them (sidebar-shop-menu.tsx). It keeps the
 * same space above and below it in its panel, runs off the end edge, and is
 * hidden from assistive tech behind one label.
 */
export function SetupShellPreview({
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
      className="pointer-events-none absolute inset-y-16 start-12 flex w-[52rem] max-w-none overflow-hidden rounded-s-2xl border-y border-s border-border bg-background text-start text-foreground select-none"
    >
      <div aria-hidden="true" className="contents">
        <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-e border-sidebar-border bg-sidebar py-3 text-sidebar-foreground [&_svg]:size-4">
          <span className="grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={SidebarLeftIcon} />
          </span>
          {rail.map((item, index) => (
            <span
              key={index}
              className={cn(
                "grid size-8 place-items-center rounded-lg",
                "active" in item && "bg-sidebar-accent"
              )}
            >
              <HugeiconsIcon icon={item.icon} />
            </span>
          ))}
          <span className="mt-auto grid size-8 place-items-center rounded-lg">
            <HugeiconsIcon icon={Settings01Icon} />
          </span>
        </div>
        <div className="flex w-60 shrink-0 flex-col gap-1 border-e border-sidebar-border bg-sidebar p-2 text-sm text-sidebar-foreground [&_svg]:size-4">
          <div className="flex h-12 items-center gap-2 rounded-lg px-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-accent font-medium">
              {firstLetter(shownShop)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                dir="auto"
                className={cn(
                  "truncate font-medium",
                  !shopName.trim() && "text-sidebar-foreground/65"
                )}
              >
                {shownShop}
              </span>
              <span className="truncate text-xs text-sidebar-foreground/65">
                Owner
              </span>
            </span>
            <HugeiconsIcon
              icon={UnfoldMoreIcon}
              className="text-sidebar-foreground/65"
            />
          </div>
          <div className="flex h-8 items-center justify-between ps-2">
            <span className="font-heading text-base font-medium">Home</span>
            <HugeiconsIcon icon={Search01Icon} />
          </div>
          <span className="flex h-8 items-center gap-2 px-2">
            <HugeiconsIcon icon={Add01Icon} />
            New sale
          </span>
          <span className="flex h-8 items-center gap-2 rounded-lg bg-sidebar-accent px-2 font-medium">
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
            <span className="flex items-center gap-2 font-heading text-lg font-medium [&_svg]:size-5">
              <HugeiconsIcon icon={Home01Icon} />
              Home
            </span>
            <span className="h-9 w-24 rounded-full bg-primary" />
          </div>
          <span className="flex flex-col gap-3 rounded-2xl border border-border p-4">
            <span className="font-medium">Get ready to sell</span>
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
