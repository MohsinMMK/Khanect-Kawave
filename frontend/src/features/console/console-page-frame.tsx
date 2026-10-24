import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  CustomerSupportIcon,
  DashboardSquare01Icon,
  Layers01Icon,
  LockPasswordIcon,
  Login03Icon,
  Mail01Icon,
  Megaphone01Icon,
  SearchIcon,
  ServerStack01Icon,
  UserGroupIcon,
  UserIcon,
  UserLock01Icon,
} from "@hugeicons/core-free-icons"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"

import { KawaveMark } from "@/components/kawave-mark"
import { AccountMenu } from "@/components/sidebar-account-menu"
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
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import { useAppearance } from "@/lib/appearance-context"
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
  CONSOLE_SECTION_ICONS,
  CONSOLE_SECTION_LABEL_KEYS,
  CONSOLE_SECTIONS,
  consoleSection,
  consoleViewSearch,
  validateConsoleSearch,
  type ConsoleSection,
} from "./console-register"
import { ConsoleSearch, type ConsolePage } from "./console-search"
import {
  useConsoleEnded,
  useConsoleOperator,
  useOperatorAppearance,
} from "./console-session"

/**
 * The Console is the product owner's own app, outside the shop workspace,
 * in the shop shell's frame: the shared sidebar (open or folded to icons
 * with the button at its top or ⌘B, starting as Settings › Appearance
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
  const { preferences } = useAppearance()
  const operator = useConsoleOperator()
  useOperatorAppearance(operator)
  const [sidebarState, setSidebarState] = useState({
    preference: preferences.sidebar,
    open: preferences.sidebar === "expanded",
  })
  if (sidebarState.preference !== preferences.sidebar) {
    setSidebarState({
      preference: preferences.sidebar,
      open: preferences.sidebar === "expanded",
    })
  }
  const rtl = direction === "rtl"
  return (
    <TooltipProvider>
      <SidebarProvider
        style={{ "--sidebar-width": "17rem" } as CSSProperties}
        open={sidebarState.open}
        onOpenChange={(open) =>
          setSidebarState((current) => ({ ...current, open }))
        }
      >
        <ConsoleSidebar rtl={rtl} operator={operator} />
        <SidebarInset className="min-w-0 overflow-x-hidden">
          <main
            id="main"
            tabIndex={-1}
            className="page-frame flex min-w-0 flex-1 flex-col gap-6 px-4 py-6 outline-none sm:px-6 sm:py-8 xl:px-10"
          >
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}

type ConsolePlace =
  | ConsoleSection
  | "overview"
  | "support"
  | "plans"
  | "signup"
  | "announcements"
  | "team"
  | "activity"
  | "signIns"
  | "email"
  | "system"
  | "profile"
  | "security"
  | null

const PLACE_PATHS: Record<
  string,
  Exclude<ConsolePlace, ConsoleSection | null>
> = {
  "/console/overview": "overview",
  "/console/support": "support",
  "/console/plans": "plans",
  "/console/signup": "signup",
  "/console/announcements": "announcements",
  "/console/team": "team",
  "/console/activity": "activity",
  "/console/sign-ins": "signIns",
  "/console/email": "email",
  "/console/system": "system",
  "/console/profile": "profile",
  "/console/security": "security",
}

function useConsolePlace(): { place: ConsolePlace; exact: boolean } {
  const location = useRouterState({ select: (state) => state.location })
  const path = location.pathname.replace(/\/$/, "")
  if (path === "/console") {
    const view =
      validateConsoleSearch(location.search as Record<string, unknown>).view ??
      "all"
    return { place: consoleSection(view), exact: true }
  }
  const page = PLACE_PATHS[path]
  if (page) return { place: page, exact: true }
  // A shop's own page (`/console/$id`) sits under Shops.
  return { place: "shops", exact: false }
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

  const sections = Object.keys(CONSOLE_SECTIONS) as ConsoleSection[]
  const searchPages: ConsolePage[] = [
    {
      key: "overview",
      label: t("console.nav.overview"),
      icon: DashboardSquare01Icon,
      open: () => void navigate({ to: "/console/overview" }),
    },
    ...sections.map((section) => ({
      key: section,
      label: t(CONSOLE_SECTION_LABEL_KEYS[section]),
      icon: CONSOLE_SECTION_ICONS[section],
      open: () =>
        void navigate({
          to: "/console",
          search: consoleViewSearch(CONSOLE_SECTIONS[section][0]),
        }),
    })),
    {
      key: "support",
      label: t("console.nav.support"),
      icon: CustomerSupportIcon,
      open: () => void navigate({ to: "/console/support" }),
    },
    {
      key: "plans",
      label: t("console.nav.plans"),
      icon: Layers01Icon,
      open: () => void navigate({ to: "/console/plans" }),
    },
    {
      key: "signup",
      label: t("console.nav.signup"),
      icon: Login03Icon,
      open: () => void navigate({ to: "/console/signup" }),
    },
    {
      key: "announcements",
      label: t("console.nav.announcements"),
      icon: Megaphone01Icon,
      open: () => void navigate({ to: "/console/announcements" }),
    },
    {
      key: "team",
      label: t("console.nav.team"),
      icon: UserGroupIcon,
      open: () => void navigate({ to: "/console/team" }),
    },
    {
      key: "activity",
      label: t("console.nav.activity"),
      icon: Activity01Icon,
      open: () => void navigate({ to: "/console/activity" }),
    },
    {
      key: "signIns",
      label: t("console.nav.signIns"),
      icon: UserLock01Icon,
      open: () => void navigate({ to: "/console/sign-ins" }),
    },
    {
      key: "email",
      label: t("console.nav.email"),
      icon: Mail01Icon,
      open: () => void navigate({ to: "/console/email" }),
    },
    {
      key: "system",
      label: t("console.nav.system"),
      icon: ServerStack01Icon,
      open: () => void navigate({ to: "/console/system" }),
    },
    {
      key: "profile",
      label: t("console.profile.title"),
      icon: UserIcon,
      open: () => void navigate({ to: "/console/profile" }),
    },
    {
      key: "security",
      label: t("console.security.title"),
      icon: LockPasswordIcon,
      open: () => void navigate({ to: "/console/security" }),
    },
  ]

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

  function navRow({
    key,
    label,
    icon,
    link,
    active,
    count = 0,
  }: {
    key: string
    label: string
    icon: ConsolePage["icon"]
    link: ReactElement
    active: boolean
    count?: number
  }) {
    return (
      <SidebarMenuItem key={key}>
        <SidebarMenuButton
          render={link}
          isActive={active}
          // A shop page sits under Shops without being that page.
          aria-current={active && exact ? "page" : undefined}
          tooltip={{ children: label, side: rtl ? "left" : "right" }}
          onClick={closeMobile}
        >
          <span className="relative flex">
            <HugeiconsIcon icon={icon} strokeWidth={1.8} aria-hidden="true" />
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
            <SidebarTrigger className="size-11 shrink-0 max-md:hidden" />
            <Link
              to="/console"
              className="flex min-w-0 flex-1 items-center gap-2 ps-1 outline-hidden group-data-[collapsible=icon]:hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              onClick={closeMobile}
            >
              <KawaveMark className="h-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate font-heading text-base font-medium">
                {t("console.title")}
              </span>
            </Link>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 group-data-[collapsible=icon]:hidden max-md:size-11"
              aria-label={t("console.search.open", { shortcut: commandKey })}
              onClick={openSearch}
            >
              <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
            </Button>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label={t("console.nav.label")}>
            <SidebarGroup size="compact">
              <SidebarGroupLabel>{t("console.nav.run")}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navRow({
                    key: "overview",
                    label: t("console.nav.overview"),
                    icon: DashboardSquare01Icon,
                    link: <Link to="/console/overview" />,
                    active: place === "overview",
                  })}
                  {sections.map((section) =>
                    navRow({
                      key: section,
                      label: t(CONSOLE_SECTION_LABEL_KEYS[section]),
                      icon: CONSOLE_SECTION_ICONS[section],
                      link: (
                        <Link
                          to="/console"
                          search={consoleViewSearch(
                            CONSOLE_SECTIONS[section][0]
                          )}
                        />
                      ),
                      active: place === section,
                      count: section === "approvals" ? waiting : 0,
                    })
                  )}
                  {navRow({
                    key: "support",
                    label: t("console.nav.support"),
                    icon: CustomerSupportIcon,
                    link: <Link to="/console/support" />,
                    active: place === "support",
                  })}
                  {navRow({
                    key: "plans",
                    label: t("console.nav.plans"),
                    icon: Layers01Icon,
                    link: <Link to="/console/plans" />,
                    active: place === "plans",
                  })}
                  {navRow({
                    key: "signup",
                    label: t("console.nav.signup"),
                    icon: Login03Icon,
                    link: <Link to="/console/signup" />,
                    active: place === "signup",
                  })}
                  {navRow({
                    key: "announcements",
                    label: t("console.nav.announcements"),
                    icon: Megaphone01Icon,
                    link: <Link to="/console/announcements" />,
                    active: place === "announcements",
                  })}
                  {navRow({
                    key: "team",
                    label: t("console.nav.team"),
                    icon: UserGroupIcon,
                    link: <Link to="/console/team" />,
                    active: place === "team",
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarGroup size="compact">
              <SidebarGroupLabel>{t("console.nav.watch")}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navRow({
                    key: "activity",
                    label: t("console.nav.activity"),
                    icon: Activity01Icon,
                    link: <Link to="/console/activity" />,
                    active: place === "activity",
                  })}
                  {navRow({
                    key: "signIns",
                    label: t("console.nav.signIns"),
                    icon: UserLock01Icon,
                    link: <Link to="/console/sign-ins" />,
                    active: place === "signIns",
                  })}
                  {navRow({
                    key: "email",
                    label: t("console.nav.email"),
                    icon: Mail01Icon,
                    link: <Link to="/console/email" />,
                    active: place === "email",
                  })}
                  {navRow({
                    key: "system",
                    label: t("console.nav.system"),
                    icon: ServerStack01Icon,
                    link: <Link to="/console/system" />,
                    active: place === "system",
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarGroup size="compact">
              <SidebarGroupLabel>{t("console.nav.you")}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navRow({
                    key: "profile",
                    label: t("console.profile.title"),
                    icon: UserIcon,
                    link: <Link to="/console/profile" />,
                    active: place === "profile",
                  })}
                  {navRow({
                    key: "security",
                    label: t("console.security.title"),
                    icon: LockPasswordIcon,
                    link: <Link to="/console/security" />,
                    active: place === "security",
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </nav>
        </SidebarContent>
        <SidebarFooter>
          {operator ? (
            <AccountMenu
              name={operator.display_name?.trim() || operator.email}
              detail={operator.email}
              avatarSrc={consolePhotoUrl(operator.photo_version)}
              links={[
                {
                  label: t("console.profile.title"),
                  icon: UserIcon,
                  render: <Link to="/console/profile" />,
                },
                {
                  label: t("console.security.title"),
                  icon: LockPasswordIcon,
                  render: <Link to="/console/security" />,
                },
              ]}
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
