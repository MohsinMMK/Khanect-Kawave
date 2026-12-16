import { useLiveOrders } from "@/lib/live-orders"
import { jobOf, onlyPage } from "@/lib/jobs"
import {
  isConsolePage,
  isPublicEntry,
  isStandalonePublicPage,
} from "@/lib/public-routes"
import { CommandPaletteMount } from "@/components/command-palette/command-palette-mount"
import { SessionAccessGate } from "@/components/session-access"
import { usePageArrival } from "@/lib/page-arrival"
import {
  SaleWorkspaceMount,
  SaleWorkspaceProvider,
} from "@/features/sell/sale-workspace-provider"
import { OnboardingHost } from "@/components/onboarding/onboarding-host"
import {
  AgentChatAside,
  AgentChatProvider,
  AskAgentProvider,
  useAgentChatController,
} from "@/features/agents/agent-chat-provider"
import {
  agentsHiddenFor,
  agentsQueryOptions,
  pickAgent,
  usableAgents,
} from "@/features/agents/agents-access"
import "@/components/mobile-section-dock.css"
import { lazy, Suspense, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useRouterState } from "@tanstack/react-router"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { savedLogoSrc } from "@/features/settings/shop-logo-model"
import { LANGUAGE_OPTIONS, useT } from "@/lib/i18n/i18n"
import { AppFrame } from "@/components/app-frame"
import { RecordPeekProvider } from "@/components/record-peek"
import { ShopNoticesBar } from "@/components/shop-notices"
import { useSignOut } from "@/hooks/use-sign-out"
import { useAuth } from "@/lib/auth"
import { useAppearance } from "@/lib/appearance-context"
import type { AppearanceLanguage } from "@/lib/appearance"
import { useDirectionSetting } from "@/lib/direction-context"
import { shopFrom } from "@/lib/business-type"
import { settingsQueryOptions } from "@/lib/settings-query"
import { BOOKS_ROLES, canRole } from "@/lib/roles"
import { AppSidebar } from "@/components/app-sidebar"
import { MobileSectionDock } from "@/components/mobile-section-dock"
import {
  BOOKS_WORKSPACE_HEADER_PATHS,
  dockDestinations,
  dockVisible,
  isFullPagePath,
} from "@/components/shell-nav"

const ReadyOrderNotices = lazy(() =>
  import("@/features/kitchen/ready-order-notices").then((module) => ({
    default: module.ReadyOrderNotices,
  }))
)

function ChromeControls({
  language,
  dark,
  onLanguage,
  onTheme,
}: {
  language: AppearanceLanguage
  dark: boolean
  onLanguage: (language: AppearanceLanguage) => void
  onTheme: () => void
}) {
  const t = useT()
  // Offer the other language, named in that language.
  const other = LANGUAGE_OPTIONS.find((option) => option.value !== language)
  return (
    <div className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
      {other ? (
        <Button
          variant="outline"
          size="sm"
          lang={other.value}
          onClick={() => onLanguage(other.value)}
        >
          {other.label}
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={onTheme}>
        {dark ? t("shell.theme.light") : t("shell.theme.dark")}
      </Button>
    </div>
  )
}

function SkipLink() {
  const t = useT()
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
    >
      {t("shell.skipToMain")}
    </a>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useT()
  const { direction } = useDirectionSetting()
  const { resolvedTheme, setTheme } = useTheme()
  const { preferences, setPreferences } = useAppearance()
  const { user, isLoading: sessionLoading, isError: sessionError } = useAuth()
  // A shop waiting for approval, or a person who still has to create their
  // first password, has no settings to read yet.
  const settings = useQuery({
    ...settingsQueryOptions(),
    enabled:
      Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user),
  })
  const { signOut } = useSignOut({ leaveOnFailure: false })
  const pathname = useRouterState({
    // The destination URL can change before its loader replaces the Outlet.
    // Keep workspace providers with the route that is still being rendered.
    select: (state) =>
      state.matches.at(-1)?.pathname ?? state.location.pathname,
  })
  const hasPermissionGatedPageHeader =
    user !== null &&
    ((canRole(user.role, BOOKS_ROLES) &&
      BOOKS_WORKSPACE_HEADER_PATHS.has(pathname)) ||
      (user.role === "owner" && pathname === "/adjustments"))
  // The Calendar fills the window: its own toolbar is the header (with the
  // phone menu button), the panel folds to the rail and the page has no padding.
  const fullPage = isFullPagePath(pathname)
  const onAgents = pathname === "/agents" || pathname.startsWith("/agents/")
  const hasMobilePageHeader =
    fullPage ||
    pathname === "/" ||
    pathname === "/dashboard" ||
    onAgents ||
    pathname === "/sell" ||
    pathname === "/invoices" ||
    pathname.startsWith("/invoices/") ||
    pathname === "/quotes" ||
    pathname.startsWith("/quotes/") ||
    pathname === "/money" ||
    pathname === "/till" ||
    pathname === "/tables" ||
    pathname === "/kitchen" ||
    pathname === "/front-desk" ||
    pathname === "/housekeeping" ||
    pathname === "/accounting" ||
    pathname === "/reports" ||
    pathname === "/lots" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/trade-ins" ||
    pathname === "/check" ||
    pathname.startsWith("/documents/") ||
    pathname.startsWith("/devices/") ||
    pathname === "/customers" ||
    pathname.startsWith("/customers/") ||
    pathname === "/suppliers" ||
    pathname.startsWith("/suppliers/") ||
    pathname === "/catalog" ||
    pathname === "/devices" ||
    pathname === "/warranties" ||
    hasPermissionGatedPageHeader
  const rtl = direction === "rtl"
  const dark = resolvedTheme === "dark"
  const { features } = shopFrom(settings.data)
  const job = user ? jobOf(user) : undefined
  // A job with one page has no search, sale or alerts.
  const onePage = Boolean(onlyPage(job))
  // The checkout takes the whole page, so the side menu folds to its icons.
  const [checkoutShown, setCheckoutShown] = useState(false)
  useLiveOrders(
    user && (features.table_service || features.rooms) && job !== "housekeeping"
      ? `${user.current_business?.business_id}:${user.id}:${user.business_context?.context_key}`
      : null
  )
  // Agents leave the sidebar only when the server says this person may not
  // use them (owner choice in Settings › Agents); the same answer feeds the
  // Agents page, so opening it reads nothing twice.
  const agentsAllowedToLoad = Boolean(
    user && !onePage && !waitingForAccess(user) && !needsFirstPassword(user)
  )
  const agents = useQuery({
    ...agentsQueryOptions(),
    enabled: agentsAllowedToLoad,
  })
  const agentsHidden = agentsHiddenFor(agents, job)
  const navFeatures = { ...features, agentsHidden }
  const agentChat = useAgentChatController(
    `${user?.current_business?.business_id ?? ""}:${user?.id ?? ""}`,
    onePage || agentsHidden
  )
  // The Ask button in a page's header opens the shop's default agent. It
  // stays away while a chat is open, on the Agents pages (they ask already)
  // and on the checkout, which holds one task.
  const checkoutPage = pathname === "/sell" && checkoutShown
  const askAgent =
    agentChat.target || onePage || agentsHidden || onAgents || checkoutPage
      ? undefined
      : pickAgent(usableAgents(agents.data), undefined)
  const salesItems = dockDestinations("sales", job, features)
  const purchasingItems = dockDestinations("purchasing", job, features)
  const inventoryItems = dockDestinations("inventory", job, features)
  const financeItems = dockDestinations("finance", job, features)
  const hasMobileDock =
    dockVisible("sales", salesItems, pathname) ||
    dockVisible("purchasing", purchasingItems, pathname) ||
    dockVisible("inventory", inventoryItems, pathname) ||
    dockVisible("finance", financeItems, pathname)
  const pageRef = useRef<HTMLElement>(null)
  usePageArrival(pageRef, pathname)

  const chrome = {
    dark,
    language: preferences.language,
    onLanguage: (language: AppearanceLanguage) =>
      setPreferences((current) => ({ ...current, language })),
    onTheme: () => setTheme(dark ? "light" : "dark"),
  }

  return (
    <TooltipProvider>
      {features.table_service && (job === "waiter" || job === "cashier") ? (
        <Suspense fallback={null}>
          <ReadyOrderNotices pathname={pathname} />
        </Suspense>
      ) : null}
      {(pathname === "/" && !user && !sessionLoading) ||
      isStandalonePublicPage(pathname) ||
      isConsolePage(pathname) ? (
        // Signed-out `/` is the public landing page. It brings its own header
        // and `<main id="main">`; waiting for the session check keeps it from
        // flashing over Home while a signed-in session is confirmed. The
        // privacy and terms pages do the same for everyone, and so does the
        // Console, a separate app with its own accounts and guard.
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          {children}
        </div>
      ) : isPublicEntry(pathname) ||
        (pathname === "/onboarding" && Boolean(user)) ? (
        <div className="min-h-svh bg-background text-foreground">
          <SkipLink />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      ) : user ? (
        <SaleWorkspaceProvider
          separateMount
          disabled={onePage}
          onCheckoutChange={setCheckoutShown}
        >
          <RecordPeekProvider>
            <AgentChatProvider value={agentChat}>
              <AskAgentProvider value={askAgent?.id ?? null}>
                <SkipLink />
                <AppFrame
                  width="20rem"
                  resizable
                  closedWidth="var(--sidebar-closed-width)"
                  sidebar={
                    <AppSidebar
                      role={jobOf(user)}
                      rtl={rtl}
                      userId={user.id}
                      username={
                        user.identity?.display_name?.trim() || user.username
                      }
                      email={user.identity?.email}
                      shopName={settings.data?.shop_name}
                      shopLogo={
                        settings.data ? savedLogoSrc(settings.data) : null
                      }
                      features={navFeatures}
                      onSignOut={signOut}
                    />
                  }
                  aside={<AgentChatAside control={agentChat} />}
                  asideOpen={Boolean(agentChat.target)}
                  insetVariant={hasMobileDock ? "mobile-dock" : "default"}
                  insetOverflow={hasMobilePageHeader ? "clip" : "hidden"}
                  mainRef={pageRef}
                  panelHidden={fullPage || checkoutPage}
                  mainClassName={
                    fullPage
                      ? "p-0 sm:p-0 xl:p-0"
                      : hasMobileDock
                        ? "max-md:pb-32"
                        : undefined
                  }
                  after={
                    <>
                      <MobileSectionDock
                        section="sales"
                        items={salesItems}
                        pathname={pathname}
                        role={user.role}
                        rtl={rtl}
                      />
                      <MobileSectionDock
                        section="purchasing"
                        items={purchasingItems}
                        pathname={pathname}
                        role={user.role}
                        rtl={rtl}
                      />
                      <MobileSectionDock
                        section="finance"
                        items={financeItems}
                        pathname={pathname}
                        role={user.role}
                        rtl={rtl}
                      />
                      <MobileSectionDock
                        section="inventory"
                        items={inventoryItems}
                        pathname={pathname}
                        role={user.role}
                        rtl={rtl}
                      />
                      {onePage ? null : <CommandPaletteMount />}
                      <OnboardingHost
                        name={
                          user.identity?.display_name?.trim().split(/\s+/)[0] ||
                          user.username
                        }
                        role={user.role}
                      />
                    </>
                  }
                >
                  <SidebarTrigger
                    printHidden
                    data-tour="menu"
                    className={`mb-4 md:hidden ${hasMobilePageHeader ? "max-md:hidden" : ""}`}
                  />
                  <ShopNoticesBar />
                  {children}
                  {/* The sale keeps its state here and draws on the Sell page;
                  inside the frame, so its page sees the sidebar. */}
                  <SaleWorkspaceMount />
                </AppFrame>
              </AskAgentProvider>
            </AgentChatProvider>
          </RecordPeekProvider>
        </SaleWorkspaceProvider>
      ) : (
        <div className="flex min-h-svh flex-col bg-background text-foreground">
          <SkipLink />
          <header className="no-print border-b border-border">
            <div className="flex items-center gap-2 px-4 py-3">
              <p className="font-heading text-sm font-medium">Khanect Kawave</p>
              <Badge variant="outline">{t("shell.signIn")}</Badge>
              <ChromeControls {...chrome} />
            </div>
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl min-w-0 flex-1 px-4 py-6 sm:py-8"
          >
            <SessionAccessGate
              userPresent={false}
              isLoading={sessionLoading}
              isError={sessionError}
            >
              {children}
            </SessionAccessGate>
          </main>
        </div>
      )}
    </TooltipProvider>
  )
}
