import { toast } from "@/lib/toast"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link, useBlocker, useNavigate } from "@tanstack/react-router"
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"

import { QueryGate } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { buttonVariants } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { SearchField } from "@/components/search-field"
import { SettingsList } from "@/components/settings-rows"
import { useOptionalAppearance } from "@/lib/appearance-context"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  fetchInventoryLocations,
  fetchLocalReadiness,
  fetchUsers,
} from "@/lib/api"
import { answerMove, isMoveAnswered } from "@/hooks/use-leave-guard"
import { useAuth } from "@/lib/auth"
import { loadMessages, useT, type MessageKey } from "@/lib/i18n/i18n"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole, isOwner } from "@/lib/roles"
import { sessionRuntime } from "@/lib/session-runtime"
import { settingsQueryOptions } from "@/lib/settings-query"
import { cn } from "@/lib/utils"

import { BusinessProfileSection } from "./business-profile"
import { AppearanceSection } from "./settings-appearance"
import {
  BusinessTeamSection,
  TeamDiscardDialog,
  type TeamTaskState,
} from "./settings-business-team"
import { CapabilitiesSection } from "./settings-capabilities"
import { DeviceInputSection } from "./settings-device-input"
import { SettingsBackLinkContext } from "./settings-back-link"
import { SectionHeader } from "./settings-chrome"
import { SettingsDirtyContext } from "./settings-dirty"
import { DocumentSettingsSection } from "./settings-documents"
import { LocationsSection } from "./settings-locations"
import {
  errorMessage,
  requireUsers,
  type SettingsSection,
} from "./settings-model"
import { ProfileSection } from "./settings-profile"
import { SecuritySection } from "./settings-security"
import { CommunicationSection } from "./settings-communication"
import { ReadinessSection } from "./settings-readiness"
import {
  matchSections,
  SECTION_GROUP_LABELS,
  SECTION_OPTIONS,
  useSettingsSections,
} from "./settings-sections"
import { ShopSection } from "./settings-shop"
import { DataSection } from "./settings-data"
import { SupportSection } from "./settings-support"
import { SystemSection } from "./settings-system"
import { TeamSection } from "./settings-team"
import { QuickKeysSection } from "./settings-quick-keys"
import { SalesChannelsSection } from "./settings-sales-channels"
import { RoomsSection } from "./settings-rooms"
import { TablesSection } from "./settings-tables"
import { WarrantySection } from "./settings-warranty"
import { SettingsPageSkeleton } from "./settings-states"

// The pages added on 12 Dec 2026 load on first open.
const RolesSection = lazy(() =>
  import("./settings-roles").then((module) => ({
    default: module.RolesSection,
  }))
)
const SidebarSettingsSection = lazy(() =>
  import("./settings-sidebar").then((module) => ({
    default: module.SidebarSettingsSection,
  }))
)
const CustomFieldsSection = lazy(() =>
  import("./settings-custom-fields").then((module) => ({
    default: module.CustomFieldsSection,
  }))
)
const TagsSection = lazy(() =>
  import("./settings-tags").then((module) => ({
    default: module.TagsSection,
  }))
)
const ActivityLogSection = lazy(() =>
  import("./settings-activity").then((module) => ({
    default: module.ActivityLogSection,
  }))
)
const TrashSection = lazy(() =>
  import("./settings-trash").then((module) => ({
    default: module.TrashSection,
  }))
)
// Built by the Agents lane; this page only places it.
const SettingsAgentsSection = lazy(() =>
  import("./settings-agents").then((module) => ({
    default: module.SettingsAgentsSection,
  }))
)
const SettingsIntegrationsSection = lazy(() =>
  Promise.all([
    import("./settings-integrations"),
    loadMessages("integrations"),
  ]).then(([module]) => ({ default: module.SettingsIntegrationsSection }))
)
const SettingsAiSection = lazy(() =>
  Promise.all([import("./settings-ai"), loadMessages("ai")]).then(
    ([module]) => ({ default: module.SettingsAiSection })
  )
)

/**
 * Pages that do not wait for shop settings: Profile comes from the session,
 * Preferences, devices and Sidebar live on this device or person, Contact
 * support and Imports & exports talk to Khanect, and the 12 Dec 2026 pages
 * load their own data.
 */
const PERSONAL_SECTIONS: ReadonlySet<SettingsSection> = new Set([
  "profile",
  "security",
  "communication",
  "appearance",
  "devices",
  "support",
  "data",
  "sidebar",
  "roles",
  "custom-fields",
  "tags",
  "agents",
  "ai",
  "integrations",
  "activity",
  "trash",
])

/**
 * Page widths. Most pages are one centered column (`max-w-2xl`); lists of
 * people, the permission grid, the activity log and Sidebar's list beside its
 * preview are wider (owner decision, 12 Dec 2026); Invoices & quotes uses the
 * full width for its settings beside the live paper.
 */
const SECTION_WIDTHS: Partial<
  Record<SettingsSection, "column" | "wide" | "full">
> = {
  documents: "full",
  team: "wide",
  roles: "wide",
  activity: "wide",
  integrations: "wide",
  sidebar: "wide",
}

function UnsavedChangesDialog({
  open,
  onOpenChange,
  onDiscard,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDiscard: () => void
}) {
  const t = useT()
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("settings.unsaved.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("settings.unsaved.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("settings.unsaved.keep")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            {t("settings.unsaved.discard")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * `/settings` (the phone Settings list, owner decision 12 Dec 2026): a
 * search over every page name and description, then each group as one
 * outlined list of rows with the page's icon, name, a short current value
 * where one is known, and a chevron.
 */
export function SettingsIndexPage() {
  const t = useT()
  const { groups } = useSettingsSections()
  const appearance = useOptionalAppearance()
  const [query, setQuery] = useState("")
  const shown = groups
    .map((group) => ({
      ...group,
      sections: matchSections(group.sections, query, t),
    }))
    .filter((group) => group.sections.length > 0)
  const themeValue: Partial<Record<SettingsSection, string>> = appearance
    ? {
        appearance: t(
          `settings.appearance.theme.${appearance.preferences.theme}` as MessageKey
        ),
      }
    : {}
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        title={t("settings.title")}
        titleIcon={Settings01Icon}
      />
      <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-4">
        <SearchField
          type="search"
          value={query}
          onValueChange={setQuery}
          placeholder={t("settings.searchSettings")}
          aria-label={t("settings.quickSearchLabel")}
        />
        <nav
          aria-label={t("settings.sectionsNav")}
          className="flex min-w-0 flex-col gap-4"
        >
          {shown.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("settings.noMatches", { query: query.trim() })}
            </p>
          ) : null}
          {shown.map((group) => (
            <section
              key={group.name}
              aria-labelledby={`settings-group-${group.name}`}
              className="flex flex-col gap-2"
            >
              <SectionTitle
                id={`settings-group-${group.name}`}
                level={2}
                size="sm"
                className="text-muted-foreground"
              >
                {t(SECTION_GROUP_LABELS[group.name])}
              </SectionTitle>
              <SettingsList>
                {group.sections.map((section) => (
                  <div key={section.value} role="listitem" className="flex">
                    <Item
                      variant="list-row"
                      size="row"
                      className="flex-1"
                      render={
                        <Link
                          to="/settings/$section"
                          params={{ section: section.value }}
                        />
                      }
                    >
                      <ItemMedia variant="icon">
                        <HugeiconsIcon icon={section.icon} aria-hidden="true" />
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>{t(section.label)}</ItemTitle>
                      </ItemContent>
                      <ItemActions>
                        {themeValue[section.value] ? (
                          <span
                            aria-hidden="true"
                            className="text-sm text-muted-foreground"
                          >
                            {themeValue[section.value]}
                          </span>
                        ) : null}
                        <HugeiconsIcon
                          icon={ArrowRight01Icon}
                          className="size-4 rtl:rotate-180"
                          aria-hidden="true"
                        />
                      </ItemActions>
                    </Item>
                  </div>
                ))}
              </SettingsList>
            </section>
          ))}
        </nav>
      </div>
    </div>
  )
}

/**
 * One Settings page. Changing page is a route change, so the route guard
 * below asks before unsaved card edits or a team change are left behind.
 */
export function SettingsPage({
  section,
  createRequested = false,
  onCreateHandled,
}: {
  section: SettingsSection
  /** `?create=true` on Team: opens Add team member or the invite. */
  createRequested?: boolean
  onCreateHandled?: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const navigate = useNavigate()
  const openRoles = () =>
    void navigate({ to: "/settings/$section", params: { section: "roles" } })
  const [mountedEpoch] = useState(() => sessionRuntime.getSnapshot().epoch)
  const mounted = useRef(true)
  const isCurrent = useCallback(
    () =>
      mounted.current && sessionRuntime.getSnapshot().epoch === mountedEpoch,
    [mountedEpoch]
  )
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const teamTask = useRef<TeamTaskState>({ dirty: false, locked: false })
  const [teamTaskState, setTeamTaskState] = useState<TeamTaskState>({
    dirty: false,
    locked: false,
  })
  const [dirtyCards, setDirtyCards] = useState<Record<string, boolean>>({})
  const cardsDirtyRef = useRef(false)
  // A retained team command has no discard option: it must finish first.
  useBlocker({
    shouldBlockFn: () => {
      if (!teamTask.current.locked) return false
      toast.error(t("settings.team.finishFirst"))
      return true
    },
    enableBeforeUnload: () => teamTask.current.locked,
    withResolver: false,
  })
  const routeGuard = useBlocker({
    shouldBlockFn: () =>
      !isMoveAnswered() &&
      !teamTask.current.locked &&
      (teamTask.current.dirty || cardsDirtyRef.current),
    enableBeforeUnload: () => teamTask.current.dirty || cardsDirtyRef.current,
    withResolver: true,
  })
  const leaving = routeGuard.status === "blocked"
  // Read state so the guard dialogs rerender as cards report changes.
  const cardsDirty = Object.values(dirtyCards).some(Boolean)
  const reportDirty = useCallback(
    (id: string, dirty: boolean) => {
      if (!isCurrent()) return
      setDirtyCards((current) => {
        if ((current[id] ?? false) === dirty) return current
        const next = { ...current, [id]: dirty }
        cardsDirtyRef.current = Object.values(next).some(Boolean)
        return next
      })
    },
    [isCurrent]
  )
  const reportTeamTask = useCallback(
    (state: TeamTaskState) => {
      if (!isCurrent()) return
      teamTask.current = state
      setTeamTaskState(state)
    },
    [isCurrent]
  )

  const isOwnerUser = Boolean(user && isOwner(user.role))
  const managedBusiness =
    user?.identity?.kind === "managed" ? user.current_business : undefined
  const settings = useQuery(settingsQueryOptions())
  const users = useQuery({
    queryKey: keys.users,
    queryFn: async () => requireUsers(await fetchUsers()),
    enabled: section === "team" && isOwnerUser && !managedBusiness,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: section === "locations",
  })
  const readiness = useQuery({
    queryKey: keys.readiness,
    queryFn: fetchLocalReadiness,
    enabled: isOwnerUser,
  })

  // A link can name a page this person cannot open (warranties off, a role
  // without access): move to the first one they can, so hidden content never
  // renders. Warranty waits for shop settings before deciding.
  const { visible, warrantyPending } = useSettingsSections()
  const allowed = visible.some((option) => option.value === section)
  const waiting = section === "warranty" && warrantyPending
  const fallback = visible[0]?.value
  useEffect(() => {
    if (allowed || waiting || !fallback) return
    void navigate({
      to: "/settings/$section",
      params: { section: fallback },
      replace: true,
    })
  }, [allowed, waiting, fallback, navigate])

  const isPersonalSection = PERSONAL_SECTIONS.has(section)
  const width = SECTION_WIDTHS[section] ?? "column"
  const sectionLabel = SECTION_OPTIONS.find(
    (option) => option.value === section
  )?.label
  const sectionTitle = sectionLabel ? t(sectionLabel) : t("settings.title")

  function renderPersonalSection(current: SettingsSection) {
    switch (current) {
      case "profile":
        return <ProfileSection />
      case "security":
        return <SecuritySection />
      case "communication":
        return <CommunicationSection />
      case "appearance":
        return <AppearanceSection />
      case "support":
        return <SupportSection />
      case "data":
        return <DataSection />
      case "devices":
        return <DeviceInputSection />
      case "sidebar":
        return <SidebarSettingsSection />
      case "roles":
        return <RolesSection />
      case "custom-fields":
        return <CustomFieldsSection />
      case "tags":
        return <TagsSection />
      case "agents":
        return <SettingsAgentsSection />
      case "ai":
        return <SettingsAiSection />
      case "integrations":
        return <SettingsIntegrationsSection />
      case "activity":
        return <ActivityLogSection />
      case "trash":
        return <TrashSection />
      default:
        return null
    }
  }

  function renderShopSection(data: NonNullable<typeof settings.data>) {
    const configures =
      user?.role === "owner" ||
      Boolean(user?.capabilities?.includes("business_configure"))
    switch (section) {
      case "shop":
        return managedBusiness && isOwnerUser ? (
          <BusinessProfileSection
            canConfigure={Boolean(
              user?.capabilities?.includes("business_configure")
            )}
          />
        ) : (
          <ShopSection settings={data} canEdit={isOwnerUser} />
        )
      case "locations":
        return (
          <LocationsSection
            locations={locations}
            canManage={can(user, "stock_manage")}
          />
        )
      case "warranty":
        return <WarrantySection settings={data} canEdit={isOwnerUser} />
      case "quick-keys":
        return <QuickKeysSection canEdit={can(user, "catalog_write")} />
      case "tables":
        return <TablesSection settings={data} canManage={configures} />
      case "rooms":
        return <RoomsSection />
      case "delivery-apps":
        return <SalesChannelsSection canManage={configures} />
      case "documents":
        return (
          <DocumentSettingsSection
            settings={data}
            canEdit={Boolean(user && isBooksRole(user.role))}
          />
        )
      case "team":
        return managedBusiness && user ? (
          <BusinessTeamSection
            key={`${managedBusiness.business_id}:${user.id}`}
            onTaskStateChange={reportTeamTask}
            businessId={managedBusiness.business_id}
            staffId={user.id}
            currentEmail={user.identity?.email ?? null}
            canManage={user.capabilities?.includes("member_manage") ?? false}
            createRequested={createRequested}
            onCreateHandled={onCreateHandled}
            onOpenRoles={openRoles}
          />
        ) : (
          <TeamSection
            onTaskStateChange={reportTeamTask}
            canManage={isOwnerUser}
            currentRole={user?.role}
            users={users}
            createRequested={createRequested}
            onCreateHandled={onCreateHandled}
            onOpenRoles={openRoles}
          />
        )
      case "capabilities":
        return <CapabilitiesSection settings={data} canEdit={isOwnerUser} />
      case "readiness":
        return isOwnerUser ? <ReadinessSection readiness={readiness} /> : null
      case "system":
        return <SystemSection settings={data} />
      default:
        return null
    }
  }

  function discardAndLeave() {
    if (!isCurrent()) return
    setDirtyCards({})
    cardsDirtyRef.current = false
    answerMove()
    routeGuard.proceed?.()
  }

  return (
    <SettingsDirtyContext.Provider value={reportDirty}>
      <SettingsBackLinkContext.Provider
        value={
          <Link
            to="/settings"
            activeOptions={{ exact: true }}
            aria-label={t("settings.allSettings")}
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              className="rtl:rotate-180"
              aria-hidden="true"
            />
          </Link>
        }
      >
        {/* One centered column: the page's own header (20px title and one
            line) leads it (owner decision, 12 Dec 2026). */}
        <div
          data-settings-width={width}
          className={cn(
            "@container/settings mx-auto flex w-full min-w-0 flex-col gap-6 pt-2 md:pt-6",
            width === "column" && "max-w-2xl",
            width === "wide" && "max-w-4xl",
            width === "full" && "max-w-none"
          )}
        >
          {/* Each section titles the page; this covers loading and errors. */}
          {!allowed || (!isPersonalSection && !settings.data) ? (
            <SectionHeader section={section} title={sectionTitle} />
          ) : null}
          {!allowed ? null : isPersonalSection ? (
            <Suspense fallback={<SettingsPageSkeleton />}>
              {renderPersonalSection(section)}
            </Suspense>
          ) : (
            <QueryGate
              isPending={settings.isPending}
              error={settings.error}
              errorTitle={t("settings.unavailable")}
              recovery={errorMessage(settings.error)}
              onRetry={() => void settings.refetch()}
              isRetrying={settings.isFetching}
            >
              {settings.data ? renderShopSection(settings.data) : null}
            </QueryGate>
          )}
          <div aria-live="polite">
            {section === "team" && teamTaskState.locked ? (
              <p
                id="settings-team-lock-reason"
                className="text-sm text-muted-foreground"
              >
                {t("settings.team.lockReason")}
              </p>
            ) : null}
          </div>
        </div>
      </SettingsBackLinkContext.Provider>
      <TeamDiscardDialog
        open={leaving && teamTaskState.dirty}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) routeGuard.reset?.()
        }}
        onDiscard={() => {
          if (!isCurrent() || teamTask.current.locked || !leaving) return
          teamTask.current = { dirty: false, locked: false }
          setTeamTaskState({ dirty: false, locked: false })
          // Unsaved cards still get their own question before leaving.
          if (cardsDirtyRef.current) return
          answerMove()
          routeGuard.proceed?.()
        }}
      />
      <UnsavedChangesDialog
        open={leaving && !teamTaskState.dirty && cardsDirty}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) routeGuard.reset?.()
        }}
        onDiscard={() => {
          if (!leaving) return
          discardAndLeave()
        }}
      />
    </SettingsDirtyContext.Provider>
  )
}
