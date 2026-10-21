import { useState } from "react"
import { Link } from "@tanstack/react-router"
import {
  Add01Icon,
  Store01Icon,
  Tick02Icon,
  UnfoldMoreIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  businessLogoUrl,
  useBusinessChoices,
  type BusinessChoice,
} from "@/components/business-choices"
import { SwitchShopDialog } from "@/components/business-switcher"
import { CreateShopDialog } from "@/components/create-shop-dialog"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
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

const MEMBERSHIP_ROLE_LABELS: Record<BusinessChoice["role"], MessageKey> = {
  admin: "shell.role.owner",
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
 * the person's role. Its menu lists the person's shops when there is more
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
  const [open, setOpen] = useState(false)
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

  function follow() {
    setOpen(false)
    onNavigate()
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <SidebarMenuButton
                size="account"
                aria-label={t("shell.shopMenu", { shop: name })}
              />
            }
          >
            <ShopMark name={name} logoSrc={logoSrc} />
            <span className="flex min-w-0 flex-1 flex-col text-start leading-tight">
              <span dir="auto" className="truncate font-medium">
                {name}
              </span>
              <span className="truncate text-xs text-sidebar-foreground/65">
                {t(ROLE_LABELS[role])}
              </span>
            </span>
            <HugeiconsIcon
              icon={UnfoldMoreIcon}
              strokeWidth={2}
              aria-hidden="true"
              className="text-sidebar-foreground/65"
            />
          </PopoverTrigger>
          <PopoverContent
            variant="compact-menu"
            side="bottom"
            align="start"
            sideOffset={6}
            className="w-(--anchor-width) min-w-56"
          >
            {showShops ? (
              <>
                <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
                  {t("shell.shops")}
                </p>
                {shops.map((shop) => {
                  const current = shop.business_id === business?.business_id
                  const shopName =
                    shop.display_name?.trim() || t("shell.shopFallback")
                  const roleLabel = t(MEMBERSHIP_ROLE_LABELS[shop.role])
                  return (
                    <Button
                      key={shop.business_id}
                      type="button"
                      variant="menu-row"
                      size="menu-row"
                      aria-current={current ? "true" : undefined}
                      onClick={() => {
                        setOpen(false)
                        if (!current) setSwitchTo(shop.business_id)
                      }}
                      // A <button> centres text by default; the label fills the row.
                      className="text-start"
                    >
                      {/* Each shop shows as itself: its own logo, name and
                          the person's role there. */}
                      <ShopMark
                        name={shopName}
                        logoSrc={
                          current ? logoSrc : businessLogoUrl(shop.business_id)
                        }
                      />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span dir="auto" className="truncate">
                          {shopName}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {shop.access_pending
                            ? t("shell.shopRoleWaiting", { role: roleLabel })
                            : roleLabel}
                        </span>
                      </span>
                      {current ? (
                        <HugeiconsIcon
                          icon={Tick02Icon}
                          strokeWidth={2}
                          data-icon="inline-end"
                          aria-hidden="true"
                        />
                      ) : null}
                    </Button>
                  )
                })}
              </>
            ) : null}
            {managed && business ? (
              <>
                <Button
                  type="button"
                  variant="menu-row"
                  size="menu-row"
                  onClick={() => {
                    setOpen(false)
                    setCreating(true)
                  }}
                >
                  <HugeiconsIcon
                    icon={Add01Icon}
                    strokeWidth={2}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  {t("shell.addShop")}
                </Button>
                {showProfile || showTeam ? (
                  <div className="mx-2 my-1 border-t border-border" />
                ) : null}
              </>
            ) : null}
            {showProfile ? (
              <Button
                role="link"
                nativeButton={false}
                variant="menu-row"
                size="menu-row"
                render={
                  <Link
                    to="/settings/$section"
                    params={{ section: "shop" }}
                    onClick={follow}
                  />
                }
              >
                <HugeiconsIcon
                  icon={Store01Icon}
                  strokeWidth={2}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                {t("shell.shopProfile")}
              </Button>
            ) : null}
            {showTeam ? (
              <Button
                role="link"
                nativeButton={false}
                variant="menu-row"
                size="menu-row"
                render={
                  <Link
                    to="/settings/$section"
                    params={{ section: "team" }}
                    search={{ create: true }}
                    onClick={follow}
                  />
                }
              >
                <HugeiconsIcon
                  icon={UserAdd01Icon}
                  strokeWidth={2}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                {t("shell.addTeamMember")}
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
        {auth.switchError ? (
          <ErrorAlert
            error={auth.switchError}
            title="We couldn’t confirm the switch"
            recovery="Access was checked again. The shop name above is the shop you are signed in to."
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
