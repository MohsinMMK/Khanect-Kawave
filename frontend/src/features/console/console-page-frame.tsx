import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  Moon02Icon,
  Sun01Icon,
} from "@hugeicons/core-free-icons"
import { Link, useRouterState } from "@tanstack/react-router"

import { KawaveMark } from "@/components/kawave-mark"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { useDirectionSetting } from "@/lib/direction-context"
import { useT } from "@/lib/i18n/i18n"

import { useConsoleSummaryPolling, useConsoleWaiting } from "./console-api"
import {
  CONSOLE_SECTION_ICONS,
  CONSOLE_SECTION_LABEL_KEYS,
  CONSOLE_SECTIONS,
  consoleSection,
  consoleViewSearch,
  validateConsoleSearch,
  type ConsoleSection,
} from "./console-register"

/**
 * The Console is the product owner's own app, outside the shop workspace:
 * the shared sidebar (the shop shell's primitive, collapsing to icons, a
 * sheet on phones) with its pages, Approvals and Shops, and the page beside
 * it with the same padding as the shop shell, so the shared workspace
 * header lines up as it does there. Each page switches between its views
 * with chips (`ConsoleHome`). The waiting count on Approvals is reread every
 * minute and on window focus. The frame brings its own `<main id="main">`,
 * so the shell adds only the skip link (`isConsolePage` in
 * `lib/public-routes.ts`).
 */
export function ConsolePageFrame({ children }: { children: ReactNode }) {
  const { direction } = useDirectionSetting()
  const rtl = direction === "rtl"
  return (
    <SidebarProvider>
      <ConsoleSidebar rtl={rtl} />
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
  )
}

function ConsoleSidebar({ rtl }: { rtl: boolean }) {
  const t = useT()
  const { isMobile, setOpenMobile } = useSidebar()
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  useConsoleSummaryPolling(true)
  const waiting = useConsoleWaiting(true)
  const location = useRouterState({ select: (state) => state.location })
  // A shop's own page (`/console/$id`) sits under Shops.
  const onHome = location.pathname.replace(/\/$/, "") === "/console"
  const current = onHome
    ? consoleSection(
        validateConsoleSearch(location.search as Record<string, unknown>)
          .view ?? "all"
      )
    : "shops"
  const closeMobile = () => setOpenMobile(false)

  return (
    <Sidebar
      variant="frame"
      collapsible="icon"
      side={rtl ? "right" : "left"}
      dir={rtl ? "rtl" : "ltr"}
    >
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="account"
              render={<Link to="/console" />}
              tooltip={t("console.title")}
              onClick={closeMobile}
            >
              <KawaveMark className="h-6 shrink-0" aria-hidden="true" />
              <span className="font-heading text-base font-medium">
                {t("console.title")}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("console.nav.label")}>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {(Object.keys(CONSOLE_SECTIONS) as ConsoleSection[]).map(
                  (section) => {
                    const active = section === current
                    const label = t(CONSOLE_SECTION_LABEL_KEYS[section])
                    const count = section === "approvals" ? waiting : 0
                    return (
                      <SidebarMenuItem key={section}>
                        <SidebarMenuButton
                          render={
                            <Link
                              to="/console"
                              search={consoleViewSearch(
                                CONSOLE_SECTIONS[section][0]
                              )}
                            />
                          }
                          isActive={active}
                          // A shop page sits under Shops without being that page.
                          aria-current={active && onHome ? "page" : undefined}
                          tooltip={label}
                          onClick={closeMobile}
                        >
                          <HugeiconsIcon
                            icon={CONSOLE_SECTION_ICONS[section]}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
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
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              tooltip={t(dark ? "console.lightMode" : "console.darkMode")}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              <HugeiconsIcon
                icon={dark ? Sun01Icon : Moon02Icon}
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span>{t(dark ? "console.lightMode" : "console.darkMode")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/" />}
              tooltip={t("console.backToApp")}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                strokeWidth={1.8}
                className="rtl:rotate-180"
                aria-hidden="true"
              />
              <span>{t("console.backToApp")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      {isMobile ? null : <SidebarRail />}
    </Sidebar>
  )
}
