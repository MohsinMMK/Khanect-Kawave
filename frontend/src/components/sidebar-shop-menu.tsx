import { useState } from "react"
import { Link } from "@tanstack/react-router"
import {
  Add01Icon,
  Store01Icon,
  UnfoldMoreIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  businessLogoUrl,
  MEMBERSHIP_ROLE_LABELS,
  useBusinessChoices,
} from "@/components/business-choices"
import { SwitchShopDialog } from "@/components/business-switcher"
import { CreateShopDialog } from "@/components/create-shop-dialog"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert } from "@/components/query-state"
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
import { shopInitial } from "@/features/settings/shop-logo-model"
import { useAuth } from "@/lib/auth"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import type { Role } from "@/lib/types"

const ROLE_LABELS: Record<Role, MessageKey> = {
  owner: "shell.role.owner",
  accountant: "shell.role.accountant",
  cashier: "shell.role.cashier",
}

/**
 * A shop's mark: its logo, or its initial until the logo loads and when it
 * has none (the logo route answers 204 then).
 */
function ShopMark({
  name,
  logoSrc,
}: {
  name: string
  logoSrc?: string | null
}) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const showLogo = Boolean(logoSrc) && loaded === logoSrc
  return (
    <IconTile size="shop" aria-hidden="true">
      {logoSrc ? (
        <img
          src={logoSrc}
          alt=""
          className={showLogo ? "size-full object-contain" : "hidden"}
          onLoad={() => setLoaded(logoSrc)}
          onError={() => setLoaded(null)}
        />
      ) : null}
      {showLogo ? null : (
        <span className="text-sm font-medium" dir="auto">
          {shopInitial(name)}
        </span>
      )}
    </IconTile>
  )
}

/**
 * The shop's row at the top of the sidebar panel: logo or initial, name and
 * the person's role, or the mark alone when the sidebar is closed. Its menu lists the person's shops when there is more
 * than one, each with its own logo, name and role, and Add shop for a managed sign-in, then Shop profile and Add
 * team member for those allowed (owner direction, 21 Oct 2026).
 */
export function SidebarShopMenu({
  role,
  shopName,
  logoSrc,
  onNavigate,
}: {
  role: Role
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
  const [creating, setCreating] = useState(false)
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
                aria-label={`${t("shell.shopMenu", { shop: name })}, ${t(ROLE_LABELS[role])}`}
              />
            }
          >
            <ShopMark name={name} logoSrc={logoSrc} />
            <span className="flex min-w-0 flex-1 flex-col text-start leading-tight group-data-[collapsible=icon]:hidden">
              <span dir="auto" className="truncate font-medium">
                {name}
              </span>{" "}
              <span className="truncate text-xs text-sidebar-foreground">
                {t(ROLE_LABELS[role])}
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
                    const roleLabel = t(MEMBERSHIP_ROLE_LABELS[shop.role])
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
                            {shop.suspended
                              ? t("shell.shopRolePaused", { role: roleLabel })
                              : shop.access_pending
                                ? t("shell.shopRoleWaiting", {
                                    role: roleLabel,
                                  })
                                : roleLabel}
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
        {managed && business ? (
          <CreateShopDialog
            open={creating}
            onClose={() => setCreating(false)}
          />
        ) : null}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
