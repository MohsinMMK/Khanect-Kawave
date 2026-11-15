import {
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { SearchIcon } from "@hugeicons/core-free-icons"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"

import { AppFrame } from "@/components/app-frame"
import { useDatabaseRegisterView } from "@/components/database/use-database-register-page"
import { KawaveMark } from "@/components/kawave-mark"
import { AccountMenu } from "@/components/sidebar-account-menu"
import { SidebarTitle } from "@/components/sidebar-title"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import { useDirectionSetting } from "@/lib/direction-context"
import { useT } from "@/lib/i18n/i18n"

import {
  consoleGone,
  consoleKeys,
  consoleSignedOut,
  consolePhotoUrl,
  signOutOfConsole,
  updateConsoleProfile,
  useConsoleSummaryPolling,
  useConsoleWaiting,
  type ConsoleOperator,
} from "./console-api"
import {
  CONSOLE_NAV,
  CONSOLE_NAV_GROUPS,
  type ConsoleNavItem,
  type ConsoleNavKey,
} from "./console-nav"
import {
  CONSOLE_SECTIONS,
  consoleSection,
  consoleViewSearch,
  validateConsoleSearch,
} from "./console-register"
import { ConsoleSearch, type ConsolePage } from "./console-search"
import {
  SHOP_VIEWS_STORAGE_KEY,
  defaultShopViews,
  viewSection,
} from "./console-shop-database"
import {
  useConsoleEnded,
  useConsoleOperator,
  useOperatorAppearance,
} from "./console-session"

/**
 * The Console is the product owner's own app, outside the shop workspace,
 * in the shop shell's `AppFrame`: the shared sidebar (open or folded to icons
 * with the button at its top or ⌘B, starting as the account's Appearance
 * says, a sheet on phones), its pages grouped under headings, and the
 * operator's account at the foot (Profile, Security, Theme, Sign out).
 * ⌘K / Ctrl K searches its pages and shops. The page beside it has the
 * shop shell's padding, so the shared workspace header lines up as it does
 * there and brings the phone's sidebar button. The waiting count on
 * Approvals is reread every minute and on window focus; folded, it shows
 * as a dot. The frame brings its own `<main id="main">`, so the shell adds
 * only the skip link (`isConsolePage` in `lib/public-routes.ts`).
 */
export function ConsolePageFrame({ children }: { children: ReactNode }) {
  const { direction } = useDirectionSetting()
  const operator = useConsoleOperator()
  useOperatorAppearance(operator)
  const rtl = direction === "rtl"
  return (
    <TooltipProvider>
      <AppFrame
        width="17rem"
        sidebar={<ConsoleSidebar rtl={rtl} operator={operator} />}
        mainClassName="flex flex-col gap-6 outline-none"
      >
        {children}
      </AppFrame>
    </TooltipProvider>
  )
}

/** The page a Console address belongs to; a shop's own page sits under Shops. */
type ConsolePlace = ConsoleNavKey | null

/** The nav page whose address is `path` (Approvals and Shops share `/console`). */
const PLACE_BY_PATH = new Map<string, ConsoleNavKey>(
  CONSOLE_NAV.filter((item) => !item.section).map((item) => [item.to, item.key])
)

function useConsolePlace(): { place: ConsolePlace; exact: boolean } {
  const location = useRouterState({ select: (state) => state.location })
  const t = useT()
  // The shops register's open saved view tells Approvals from Shops once a
  // link's `view` has been read and left the URL.
  const defaults = useMemo(() => defaultShopViews(t), [t])
  const activeView = useDatabaseRegisterView({
    storageKey: SHOP_VIEWS_STORAGE_KEY,
    defaults,
    firstGroup: "standing",
  })
  const path = location.pathname.replace(/\/$/, "")
  if (path === "/console") {
    const { view } = validateConsoleSearch(
      location.search as Record<string, unknown>
    )
    return {
      place: view ? consoleSection(view) : viewSection(activeView),
      exact: true,
    }
  }
  const page = PLACE_BY_PATH.get(path)
  if (page) return { place: page, exact: true }
  // A shop's own page (`/console/$id`) sits under Shops.
  return { place: "shops", exact: false }
}

/** The link to a nav page; Approvals and Shops open on their first view. */
function navLink(item: ConsoleNavItem): ReactElement<{ onClick?: () => void }> {
  return item.section ? (
    <Link
      to="/console"
      search={consoleViewSearch(CONSOLE_SECTIONS[item.section][0])}
    />
  ) : (
    <Link to={item.to} />
  )
}

function ConsoleSidebar({
  rtl,
  operator,
}: {
  rtl: boolean
  operator: ConsoleOperator | undefined
}) {
  const t = useT()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  const { isMobile, setOpenMobile, state } = useSidebar()
  const [searchOpen, setSearchOpen] = useState(false)
  useConsoleSummaryPolling(true)
  const waiting = useConsoleWaiting(true)
  const { place, exact } = useConsolePlace()
  const folded = !isMobile && state === "collapsed"
  const commandKey = usesCommandKey() ? "⌘K" : "Ctrl K"
  const closeMobile = () => setOpenMobile(false)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "KeyK") return
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.altKey || event.shiftKey) return
      event.preventDefault()
      setSearchOpen((current) => !current)
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [])

  const searchPages: ConsolePage[] = CONSOLE_NAV.map((item) => ({
    key: item.key,
    label: t(item.label),
    icon: item.icon,
    open: () =>
      void navigate(
        item.section
          ? {
              to: "/console",
              search: consoleViewSearch(CONSOLE_SECTIONS[item.section][0]),
            }
          : { to: item.to }
      ),
  }))

  function openSearch() {
    closeMobile()
    setSearchOpen(true)
  }

  // The theme follows the account to other browsers; a failed save keeps
  // it on this device only.
  async function saveTheme(theme: ConsoleOperator["theme"]) {
    try {
      await updateConsoleProfile({ theme })
      await queryClient.invalidateQueries({ queryKey: consoleKeys.me })
    } catch (error) {
      if (consoleGone(error) || consoleSignedOut(error)) ended()
    }
  }

  async function signOut() {
    await signOutOfConsole()
    queryClient.removeQueries({ queryKey: ["console"] })
    await navigate({ to: "/console/sign-in", replace: true })
  }

  function navRow(item: ConsoleNavItem) {
    const label = t(item.label)
    const count = item.key === "approvals" ? waiting : 0
    return (
      <SidebarMenuItem key={item.key}>
        <SidebarMenuButton
          render={navLink(item)}
          isActive={place === item.key}
          // A shop page sits under Shops without being that page.
          aria-current={place === item.key && exact ? "page" : undefined}
          tooltip={{ children: label, side: rtl ? "left" : "right" }}
          onClick={closeMobile}
        >
          <span className="relative flex">
            <HugeiconsIcon
              icon={item.icon}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            {count > 0 && folded ? (
              <Badge
                variant="dot"
                className="absolute -end-1 -top-1"
                aria-hidden="true"
              />
            ) : null}
          </span>
          <span className="flex-1">{label}</span>
          {count > 0 ? (
            <>
              <Badge
                variant="count"
                className="group-data-[collapsible=icon]:hidden"
                aria-hidden="true"
              >
                {count}
              </Badge>
              <span className="sr-only">
                {`, ${t("console.register.waitingBadge", { count })}`}
              </span>
            </>
          ) : null}
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  return (
    <>
      <Sidebar
        variant="frame"
        collapsible="icon"
        side={rtl ? "right" : "left"}
        dir={rtl ? "rtl" : "ltr"}
      >
        <SidebarHeader size="compact">
          <div className="flex h-11 min-w-0 items-center gap-1">
            <SidebarTrigger className="shrink-0 max-md:hidden" />
            <Link
              to="/console"
              className="flex min-w-0 flex-1 items-center gap-2 ps-1 outline-hidden group-data-[collapsible=icon]:hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              onClick={closeMobile}
            >
              <KawaveMark className="h-5 shrink-0" aria-hidden="true" />
              <SidebarTitle>{t("console.title")}</SidebarTitle>
            </Link>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 group-data-[collapsible=icon]:hidden"
              aria-label={t("console.search.open", { shortcut: commandKey })}
              onClick={openSearch}
            >
              <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
            </Button>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label={t("console.nav.label")}>
            {CONSOLE_NAV_GROUPS.map((group) => (
              <SidebarGroup key={group.id} size="compact">
                <SidebarGroupLabel>{t(group.label)}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {CONSOLE_NAV.filter((item) => item.group === group.id).map(
                      navRow
                    )}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </nav>
        </SidebarContent>
        <SidebarFooter>
          {operator ? (
            <AccountMenu
              name={operator.display_name?.trim() || operator.email}
              detail={operator.email}
              avatarSrc={consolePhotoUrl(operator.photo_version)}
              links={CONSOLE_NAV.filter((item) => item.group === "you").map(
                (item) => ({
                  label: t(item.label),
                  icon: item.icon,
                  render: navLink(item),
                })
              )}
              onNavigate={closeMobile}
              onSignOut={signOut}
              onTheme={(theme) => void saveTheme(theme)}
            />
          ) : null}
        </SidebarFooter>
        {isMobile ? null : <SidebarRail />}
      </Sidebar>
      <ConsoleSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        pages={searchPages}
      />
    </>
  )
}
