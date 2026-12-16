import { lazy, Suspense, useState } from "react"
import { Link } from "@tanstack/react-router"
import {
  Add01Icon,
  LeftToRightListBulletIcon,
  Store01Icon,
  UnfoldMoreIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  businessLogoUrl,
  shopRoleLabel,
  useBusinessChoices,
} from "@/components/business-choices"
import { SwitchShopDialog } from "@/components/business-switcher"
import { ErrorAlert } from "@/components/query-state"
import { ShopMark } from "@/components/shop-mark"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarFolded,
} from "@/components/ui/sidebar"
import { useSettingsSections } from "@/features/settings/settings-sections"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { jobLabel } from "@/lib/jobs"
import type { Job } from "@/lib/types"

const CreateShopDialog = lazy(() =>
  import("@/components/create-shop-dialog").then((module) => ({
    default: module.CreateShopDialog,
  }))
)

/**
 * The shop's row at the top of the sidebar panel: logo or initial, name and
 * the person's role, or the mark alone when the sidebar is closed. Its menu lists the person's shops when there is more
 * than one, each with its own logo, name and role, and Your shops and Add
 * shop for a managed sign-in, then Shop profile and Add
 * team member for those allowed (owner direction, 21 Oct 2026).
 */
export function SidebarShopMenu({
  role,
  shopName,
  logoSrc,
  onNavigate,
}: {
  role: Job
  /** The shop name from settings; a managed sign-in's shop name wins. */
  shopName?: string
  logoSrc?: string | null
  /** Closes the phone sidebar after a link is followed. */
  onNavigate: () => void
}) {
  const t = useT()
  const auth = useAuth()
  const folded = useSidebarFolded()
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  // Null until Add shop is first chosen, when its form is downloaded.
  const [creating, setCreating] = useState<boolean | null>(null)
  const managed = auth.user?.identity?.kind === "managed"
  const business = auth.user?.current_business
  const name =
    business?.display_name?.trim() ||
    shopName?.trim() ||
    t("shell.shopFallback")
  const choices = useBusinessChoices(managed && Boolean(business))
  const shops = choices.data?.businesses ?? []
  const { visible } = useSettingsSections()
  const showProfile = visible.some((section) => section.value === "shop")
  const showTeam = visible.some((section) => section.value === "team")
  const showShops = shops.length > 1

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="account"
                // The name read out carries the words shown, so voice control
                // can find the button by them.
                aria-label={`${t("shell.shopMenu", { shop: name })}, ${t(jobLabel(role))}`}
              />
            }
          >
            <ShopMark name={name} logoSrc={logoSrc} />
            <span className="flex min-w-0 flex-1 flex-col text-start leading-tight group-data-[collapsible=icon]:hidden">
              <span dir="auto" className="truncate font-medium">
                {name}
              </span>{" "}
              <span className="truncate text-xs text-sidebar-foreground">
                {t(jobLabel(role))}
              </span>
            </span>
            <HugeiconsIcon
              icon={UnfoldMoreIcon}
              strokeWidth={2}
              aria-hidden="true"
              className="text-sidebar-foreground group-data-[collapsible=icon]:hidden"
            />
          </DropdownMenuTrigger>
          {/* Closed to icons, the menu opens beside the sidebar. */}
          <DropdownMenuContent
            side={folded ? "inline-end" : "bottom"}
            align="start"
            sideOffset={6}
          >
            {showShops ? (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("shell.shops")}</DropdownMenuLabel>
                {/* Each shop shows as itself: its own logo, name and the
                    person's role there; the tick marks the current one and
                    picking another asks before switching. Picking the current
                    shop again only closes the menu. */}
                <DropdownMenuRadioGroup
                  value={business?.business_id ?? ""}
                  onValueChange={(value: string) => {
                    if (value !== business?.business_id) setSwitchTo(value)
                  }}
                >
                  {shops.map((shop) => {
                    const current = shop.business_id === business?.business_id
                    const shopName =
                      shop.display_name?.trim() || t("shell.shopFallback")
                    return (
                      <DropdownMenuRadioItem
                        key={shop.business_id}
                        value={shop.business_id}
                        closeOnClick
                      >
                        <ShopMark
                          name={shopName}
                          logoSrc={
                            current
                              ? logoSrc
                              : businessLogoUrl(shop.business_id)
                          }
                        />
                        <span className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span dir="auto" className="truncate">
                            {shopName}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {shopRoleLabel(shop, t)}
                          </span>
                        </span>
                      </DropdownMenuRadioItem>
                    )
                  })}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            ) : null}
            {managed && business ? (
              <>
                {showShops ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem
                  render={
                    <Link
                      to="/your-shops"
                      onClick={() => {
                        // Your shops shows the same failed switch.
                        auth.dismissSwitchError()
                        onNavigate()
                      }}
                    />
                  }
                >
                  <HugeiconsIcon
                    icon={LeftToRightListBulletIcon}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  {t("shell.yourShops")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setCreating(true)}>
                  <HugeiconsIcon
                    icon={Add01Icon}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  {t("shell.addShop")}
                </DropdownMenuItem>
                {showProfile || showTeam ? <DropdownMenuSeparator /> : null}
              </>
            ) : null}
            {showProfile ? (
              <DropdownMenuItem
                render={
                  <Link
                    to="/settings/$section"
                    params={{ section: "shop" }}
                    onClick={onNavigate}
                  />
                }
              >
                <HugeiconsIcon
                  icon={Store01Icon}
                  strokeWidth={2}
                  aria-hidden="true"
                />
                {t("shell.shopProfile")}
              </DropdownMenuItem>
            ) : null}
            {showTeam ? (
              <DropdownMenuItem
                render={
                  <Link
                    to="/settings/$section"
                    params={{ section: "team" }}
                    search={{ create: true }}
                    onClick={onNavigate}
                  />
                }
              >
                <HugeiconsIcon
                  icon={UserAdd01Icon}
                  strokeWidth={2}
                  aria-hidden="true"
                />
                {t("shell.addTeamMember")}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {auth.switchError ? (
          <ErrorAlert
            error={auth.switchError}
            title={t("shell.switchShop.failed")}
            recovery={t("shell.switchShop.failedHelp")}
            onDismiss={auth.dismissSwitchError}
          />
        ) : null}
        <SwitchShopDialog
          businessId={switchTo}
          onClose={() => setSwitchTo(null)}
        />
        {managed && business && creating !== null ? (
          <Suspense fallback={null}>
            <CreateShopDialog
              open={creating}
              onClose={() => setCreating(false)}
            />
          </Suspense>
        ) : null}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
