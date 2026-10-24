import { cloneElement, useState, type ReactElement } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ComputerIcon,
  Logout01Icon,
  Moon02Icon,
  Sun01Icon,
  UnfoldMoreIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { errorMessage } from "@/components/form-utils"
import { useTheme } from "@/components/theme-provider"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { personInitials } from "@/features/settings/team-access"
import {
  accountQueryKeys,
  avatarVersionOf,
  fetchAvatarDirectory,
  staffAvatarUrl,
} from "@/lib/account-api"
import type { AppearanceTheme } from "@/lib/appearance"
import { useT, type MessageKey } from "@/lib/i18n/i18n"

const THEME_CHOICES = [
  { value: "light", label: "shell.theme.light", icon: Sun01Icon },
  { value: "dark", label: "shell.theme.dark", icon: Moon02Icon },
  { value: "system", label: "shell.theme.system", icon: ComputerIcon },
] as const satisfies ReadonlyArray<{
  value: AppearanceTheme
  label: MessageKey
  icon: unknown
}>

/** One menu row that opens a page; closes the menu and the phone sidebar. */
export type AccountMenuLink = {
  label: string
  icon: IconSvgElement
  /** The link element, for example `<Link to="/console/profile" />`. */
  render: ReactElement<{ onClick?: () => void }>
}

/**
 * The person's row at the foot of the sidebar panel: picture, name and
 * email. Its menu holds Profile settings, the theme (Light, Dark, System
 * as icons, like the reference) and Sign out (owner direction, 21 Oct 2026).
 */
export function SidebarAccountMenu({
  userId,
  name,
  detail,
  onNavigate,
  onSignOut,
}: {
  /** Picks this person's picture from the shop's avatar directory. */
  userId: string
  /** The person's saved name, or their sign-in name without one. */
  name: string
  /** The second line: the sign-in email, or the role without one. */
  detail: string
  /** Closes the phone sidebar after a link is followed. */
  onNavigate: () => void
  onSignOut: () => Promise<void>
}) {
  const t = useT()
  // Shared with Settings › Profile and Team, so a new picture shows here too.
  const avatars = useQuery({
    queryKey: accountQueryKeys.avatars(),
    queryFn: ({ signal }) => fetchAvatarDirectory(signal),
    staleTime: 60_000,
    retry: false,
  })
  const avatarVersion = avatarVersionOf(avatars.data, userId)
  return (
    <AccountMenu
      name={name}
      detail={detail}
      avatarSrc={avatarVersion ? staffAvatarUrl(userId, avatarVersion) : null}
      links={[
        {
          label: t("shell.profileSettings"),
          icon: UserIcon,
          render: (
            <Link to="/settings/$section" params={{ section: "profile" }} />
          ),
        },
      ]}
      onNavigate={onNavigate}
      onSignOut={onSignOut}
    />
  )
}

/**
 * The account row and its menu without a source for the picture or pages:
 * the shop shell and the Console each bring their own.
 */
export function AccountMenu({
  name,
  detail,
  avatarSrc,
  links,
  onNavigate,
  onSignOut,
  onTheme,
}: {
  name: string
  detail: string
  avatarSrc?: string | null
  links: readonly AccountMenuLink[]
  onNavigate: () => void
  onSignOut: () => Promise<void>
  /** After a theme is chosen here; the Console saves it to the account. */
  onTheme?: (theme: AppearanceTheme) => void
}) {
  const t = useT()
  const { theme, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const initials = personInitials(name)
  const avatarImage = avatarSrc ? <AvatarImage src={avatarSrc} alt="" /> : null

  function follow() {
    setOpen(false)
    onNavigate()
  }

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await onSignOut()
      setOpen(false)
    } catch (error: unknown) {
      setSignOutError(errorMessage(error, t("shell.signOutFailed")))
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <SidebarMenuButton
                size="account"
                aria-label={t("shell.accountMenu", { username: name })}
              />
            }
          >
            <Avatar aria-hidden="true">
              {avatarImage}
              <AvatarFallback variant="brand">{initials}</AvatarFallback>
            </Avatar>
            <span className="flex min-w-0 flex-1 flex-col text-start leading-tight">
              <span dir="auto" className="truncate font-medium">
                {name}
              </span>
              <span
                dir="auto"
                className="truncate text-xs text-sidebar-foreground/65"
              >
                {detail}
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
            side="top"
            align="start"
            sideOffset={6}
            className="w-(--anchor-width) min-w-56"
          >
            <div className="flex min-w-0 items-center gap-2.5 px-2.5 py-2">
              <Avatar aria-hidden="true">
                {avatarImage}
                <AvatarFallback variant="brand">{initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <PopoverTitle dir="auto" variant="compact">
                  {name}
                </PopoverTitle>
                <p
                  dir="auto"
                  className="truncate text-xs text-muted-foreground"
                >
                  {detail}
                </p>
              </div>
            </div>
            <Separator variant="menu" />
            {links.map((link) => (
              <Button
                key={link.label}
                role="link"
                nativeButton={false}
                variant="menu-row"
                size="menu-row"
                render={cloneElement(link.render, { onClick: follow })}
              >
                <HugeiconsIcon
                  icon={link.icon}
                  strokeWidth={2}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                {link.label}
              </Button>
            ))}
            <p className="px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
              {t("shell.theme")}
            </p>
            <div className="px-1 pb-1">
              <ToggleGroup
                aria-label={t("shell.colorTheme")}
                variant="menu-choice"
                size="menu-choice"
                spacing={1}
                className="grid w-full grid-cols-3"
                value={[theme]}
                onValueChange={(values) => {
                  const choice = THEME_CHOICES.find(
                    (option) => option.value === values[0]
                  )
                  // Choosing the active theme again keeps it.
                  if (!choice) return
                  setTheme(choice.value)
                  onTheme?.(choice.value)
                }}
              >
                {THEME_CHOICES.map((option) => (
                  <ToggleGroupItem
                    key={option.value}
                    value={option.value}
                    aria-label={t(option.label)}
                  >
                    <HugeiconsIcon
                      icon={option.icon}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <Separator variant="menu" />
            <Button
              type="button"
              variant="menu-row"
              size="menu-row"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
            >
              <HugeiconsIcon
                icon={Logout01Icon}
                strokeWidth={2}
                data-icon="inline-start"
                aria-hidden="true"
              />
              {signingOut ? t("shell.signingOut") : t("shell.signOut")}
            </Button>
            {signOutError ? (
              <p role="alert" className="px-2 pb-1 text-xs text-destructive">
                {signOutError}
              </p>
            ) : null}
          </PopoverContent>
        </Popover>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
