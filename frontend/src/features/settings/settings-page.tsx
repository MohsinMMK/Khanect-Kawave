import { toast } from "@/lib/toast"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link, useBlocker, useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useRef, useState } from "react"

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
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  fetchInventoryLocations,
  fetchLocalReadiness,
  fetchUsers,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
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
import {
  SettingsBackLinkContext,
  SettingsHeaderSlotContext,
} from "./settings-back-link"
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

/**
 * Profile comes from the signed-in session, Appearance and devices live on
 * this device, and Contact support and Your data talk to Khanect, so none of
 * them waits for shop data.
 */
const PERSONAL_SECTIONS: ReadonlySet<SettingsSection> = new Set([
  "profile",
  "security",
  "communication",
  "appearance",
  "devices",
  "support",
  "data",
])

/**
 * Pages that use the full content width (a settings column beside a live
 * preview). Every other page is one centered column (`max-w-2xl`), as in the
 * Settings reference (owner decision, 20 Oct 2026).
 */
const WIDE_SECTIONS: ReadonlySet<SettingsSection> = new Set(["documents"])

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

/** `/settings`: every Settings page this person may open, by group. */
export function SettingsIndexPage() {
  const t = useT()
  const { groups } = useSettingsSections()
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        title={t("settings.title")}
        titleIcon={Settings01Icon}
      />
      <nav
        aria-label={t("settings.sectionsNav")}
        className="flex max-w-2xl min-w-0 flex-col gap-6"
      >
        {groups.map((group) => (
          <section
            key={group.name}
            aria-labelledby={`settings-group-${group.name}`}
            className="flex flex-col gap-2"
          >
            <SectionTitle
              id={`settings-group-${group.name}`}
              level={2}
              size="sm"
            >
              {t(SECTION_GROUP_LABELS[group.name])}
            </SectionTitle>
            <ItemGroup>
              {group.sections.map((section) => (
                <Item
                  key={section.value}
                  variant="outline"
                  size="sm"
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
                    <HugeiconsIcon
                      icon={ArrowRight01Icon}
                      className="size-4 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </section>
        ))}
      </nav>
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
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null)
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
  const sectionLabel = SECTION_OPTIONS.find(
    (option) => option.value === section
  )?.label
  const sectionTitle = sectionLabel ? t(sectionLabel) : t("settings.title")

  function discardAndLeave() {
    if (!isCurrent()) return
    setDirtyCards({})
    cardsDirtyRef.current = false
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
        <SettingsHeaderSlotContext.Provider value={headerSlot}>
          {/* The section's header spans the page like every workspace header;
            the page itself stays one centered column. */}
          <div className="flex min-w-0 flex-col gap-4">
            <div
              ref={setHeaderSlot}
              data-slot="settings-header"
              className="contents"
            />
            <div
              data-settings-width={
                WIDE_SECTIONS.has(section) ? "wide" : "column"
              }
              className={cn(
                "@container/settings flex w-full min-w-0 flex-col gap-4",
                !WIDE_SECTIONS.has(section) && "mx-auto max-w-2xl"
              )}
            >
              {/* Each section titles the page; this covers loading and errors. */}
              {!allowed || (!isPersonalSection && !settings.data) ? (
                <SectionHeader section={section} title={sectionTitle} />
              ) : null}
              {!allowed ? null : isPersonalSection ? (
                section === "profile" ? (
                  <ProfileSection />
                ) : section === "security" ? (
                  <SecuritySection />
                ) : section === "communication" ? (
                  <CommunicationSection />
                ) : section === "appearance" ? (
                  <AppearanceSection />
                ) : section === "support" ? (
                  <SupportSection />
                ) : section === "data" ? (
                  <DataSection />
                ) : (
                  <DeviceInputSection />
                )
              ) : (
                <QueryGate
                  isPending={settings.isPending}
                  error={settings.error}
                  errorTitle={t("settings.unavailable")}
                  recovery={errorMessage(settings.error)}
                  onRetry={() => void settings.refetch()}
                  isRetrying={settings.isFetching}
                >
                  {settings.data ? (
                    section === "shop" ? (
                      managedBusiness && isOwnerUser ? (
                        <BusinessProfileSection
                          canConfigure={Boolean(
                            user?.capabilities?.includes("business_configure")
                          )}
                        />
                      ) : (
                        <ShopSection
                          settings={settings.data}
                          canEdit={isOwnerUser}
                        />
                      )
                    ) : section === "locations" ? (
                      <LocationsSection
                        locations={locations}
                        canManage={can(user, "stock_manage")}
                      />
                    ) : section === "warranty" ? (
                      <WarrantySection
                        settings={settings.data}
                        canEdit={isOwnerUser}
                      />
                    ) : section === "quick-keys" ? (
                      <QuickKeysSection canEdit={can(user, "catalog_write")} />
                    ) : section === "tables" ? (
                      <TablesSection
                        settings={settings.data}
                        canManage={
                          user?.role === "owner" ||
                          Boolean(
                            user?.capabilities?.includes("business_configure")
                          )
                        }
                      />
                    ) : section === "rooms" ? (
                      <RoomsSection />
                    ) : section === "delivery-apps" ? (
                      <SalesChannelsSection
                        canManage={
                          user?.role === "owner" ||
                          Boolean(
                            user?.capabilities?.includes("business_configure")
                          )
                        }
                      />
                    ) : section === "documents" ? (
                      <DocumentSettingsSection
                        settings={settings.data}
                        canEdit={Boolean(user && isBooksRole(user.role))}
                      />
                    ) : section === "team" ? (
                      managedBusiness && user ? (
                        <BusinessTeamSection
                          key={`${managedBusiness.business_id}:${user.id}`}
                          onTaskStateChange={reportTeamTask}
                          businessId={managedBusiness.business_id}
                          staffId={user.id}
                          currentEmail={user.identity?.email ?? null}
                          canManage={
                            user.capabilities?.includes("member_manage") ??
                            false
                          }
                          createRequested={createRequested}
                          onCreateHandled={onCreateHandled}
                        />
                      ) : (
                        <TeamSection
                          onTaskStateChange={reportTeamTask}
                          canManage={isOwnerUser}
                          currentRole={user?.role}
                          users={users}
                          createRequested={createRequested}
                          onCreateHandled={onCreateHandled}
                        />
                      )
                    ) : section === "capabilities" ? (
                      <CapabilitiesSection
                        settings={settings.data}
                        canEdit={isOwnerUser}
                      />
                    ) : section === "readiness" && isOwnerUser ? (
                      <ReadinessSection readiness={readiness} />
                    ) : (
                      <SystemSection settings={settings.data} />
                    )
                  ) : null}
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
          </div>
        </SettingsHeaderSlotContext.Provider>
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
