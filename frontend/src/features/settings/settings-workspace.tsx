import { toast } from "sonner"
import { BusinessProfileSection } from "./business-profile"
import {
  Invoice03Icon,
  PaletteIcon,
  PrinterIcon,
  Settings01Icon,
  Shield01Icon,
  StoreLocation01Icon,
  Task01Icon,
  Store01Icon,
  UserGroupIcon,
  WorkflowSquare04Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useBlocker, useNavigate } from "@tanstack/react-router"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react"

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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select"
import {
  fetchInventoryLocations,
  fetchLocalReadiness,
  fetchSettings,
  fetchUsers,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { sessionRuntime } from "@/lib/session-runtime"
import { keys } from "@/lib/query-keys"
import { isBooksRole, isOwner } from "@/lib/roles"
import type { LocalReadiness } from "@/lib/types"
import { cn } from "@/lib/utils"

import { SettingsDirtyContext } from "./settings-dirty"
import { AppearanceSection } from "./settings-appearance"
import { CapabilitiesSection } from "./settings-capabilities"
import {
  errorMessage,
  requireSettings,
  requireUsers,
  settingsSectionVisible,
  type SettingsSection,
} from "./settings-model"
import { ShopSection } from "./settings-shop"
import { LocationsSection } from "./settings-locations"
import { ReadinessSection } from "./settings-readiness"
import { SystemSection } from "./settings-system"
import { DeviceInputSection } from "./settings-device-input"
import { TeamSection } from "./settings-team"
import {
  BusinessTeamSection,
  TeamDiscardDialog,
  type TeamTaskState,
} from "./settings-business-team"
import { WarrantySection } from "./settings-warranty"
import { DocumentSettingsSection } from "./settings-documents"

type SectionGroupName = "You" | "Shop"

const SECTION_OPTIONS: {
  value: SettingsSection
  label: string
  group: SectionGroupName
  icon: typeof Store01Icon
}[] = [
  { value: "appearance", label: "Appearance", group: "You", icon: PaletteIcon },
  {
    value: "devices",
    label: "Printer and scanner",
    group: "You",
    icon: PrinterIcon,
  },
  { value: "shop", label: "Shop", group: "Shop", icon: Store01Icon },
  {
    value: "locations",
    label: "Locations",
    group: "Shop",
    icon: StoreLocation01Icon,
  },
  {
    value: "documents",
    label: "Invoices & quotes",
    group: "Shop",
    icon: Invoice03Icon,
  },
  { value: "warranty", label: "Warranty", group: "Shop", icon: Shield01Icon },
  { value: "team", label: "Team", group: "Shop", icon: UserGroupIcon },
  {
    value: "capabilities",
    label: "Capabilities",
    group: "Shop",
    icon: WorkflowSquare04Icon,
  },
  { value: "system", label: "System", group: "Shop", icon: Settings01Icon },
  { value: "readiness", label: "Readiness", group: "Shop", icon: Task01Icon },
]

const DEVICE_SECTIONS: ReadonlySet<SettingsSection> = new Set([
  "appearance",
  "devices",
])

/**
 * The Home "Get ready to sell" steps that gate the Readiness rail position:
 * catalog, period, and opening stock or a purchase (OD8). Absent steps count
 * as not observed, so an incomplete catalog keeps Readiness first.
 */
function readinessNeedsAttention(data: LocalReadiness | undefined): boolean {
  if (!data || !Array.isArray(data.steps)) return false
  const statusOf = (id: string) =>
    data.steps.find((step) => step.id === id)?.status
  return (
    statusOf("catalog") !== "observed" ||
    statusOf("period") !== "observed" ||
    (statusOf("opening_stock") !== "observed" &&
      statusOf("purchase") !== "observed")
  )
}

function UnsavedChangesDialog({
  open,
  onOpenChange,
  onDiscard,
  finalFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDiscard: () => void
  finalFocus?: ComponentProps<typeof AlertDialogContent>["finalFocus"]
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your edits have not been saved. Leaving this section will lose them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            Discard changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function SettingsWorkspace({
  open = true,
  onOpenChange,
  initialSection,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  initialSection?: SettingsSection
}) {
  const { user } = useAuth()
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
  const navigate = useNavigate()
  const dialogBodyRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const dialogTitleRef = useRef<HTMLHeadingElement>(null)
  const [activeSection, setActiveSection] = useState<SettingsSection>(() => {
    if (initialSection) return initialSection
    const requested = new URLSearchParams(window.location.search).get("section")
    const known = SECTION_OPTIONS.some((section) => section.value === requested)
    if (known && requested && user) {
      const section = requested as SettingsSection
      // Warranty stays requested until shop settings say the capability is
      // off. Any other hidden section starts on one this person can use.
      if (
        settingsSectionVisible(section, {
          role: user.role,
          capabilities: user.capabilities,
        })
      )
        return section
    } else if (known && requested && !user) {
      return requested as SettingsSection
    }
    return user && !isOwner(user.role) ? "appearance" : "shop"
  })
  const activeSectionRef = useRef(activeSection)
  const transitionOrigin = useRef<HTMLElement | null>(null)
  const teamTask = useRef<TeamTaskState>({ dirty: false, locked: false })
  const [teamTaskState, setTeamTaskState] = useState<TeamTaskState>({
    dirty: false,
    locked: false,
  })
  const [discardAction, setDiscardAction] = useState<{
    section?: SettingsSection
  } | null>(null)
  const [cardDiscardAction, setCardDiscardAction] = useState<{
    section?: SettingsSection
  } | null>(null)
  const [dirtyCards, setDirtyCards] = useState<Record<string, boolean>>({})
  const cardsDirtyRef = useRef(false)
  // The dialog must resolve departure before the shell observes a new URL.
  // Retained Team commands have no discard option; editable cards reuse theirs.
  useBlocker({
    shouldBlockFn: () => {
      if (!open || !teamTask.current.locked) return false
      toast.error("Finish the retained Team change before leaving Settings.")
      return true
    },
    enableBeforeUnload: () => open && teamTask.current.locked,
    withResolver: false,
  })
  const routeGuard = useBlocker({
    shouldBlockFn: () =>
      open &&
      !teamTask.current.locked &&
      (teamTask.current.dirty || cardsDirtyRef.current),
    enableBeforeUnload: () =>
      open && (teamTask.current.dirty || cardsDirtyRef.current),
    withResolver: true,
  })
  const routeDiscard = routeGuard.status === "blocked"
  // Read state to rerender the guard as cards report changes.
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
  const requestDiscard = useCallback(
    (action: { section?: SettingsSection }, origin?: HTMLElement | null) => {
      if (!isCurrent()) return
      transitionOrigin.current =
        origin ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null)
      setDiscardAction(action)
    },
    [isCurrent]
  )
  const requestCardDiscard = useCallback(
    (action: { section?: SettingsSection }, origin?: HTMLElement | null) => {
      if (!isCurrent()) return
      transitionOrigin.current =
        origin ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null)
      setCardDiscardAction(action)
    },
    [isCurrent]
  )
  useEffect(() => {
    if (!initialSection) return
    let active = true
    queueMicrotask(() => {
      if (
        !active ||
        !isCurrent() ||
        initialSection === activeSectionRef.current ||
        teamTask.current.locked
      )
        return
      if (teamTask.current.dirty) requestDiscard({ section: initialSection })
      else if (cardsDirtyRef.current)
        requestCardDiscard({ section: initialSection })
      else {
        activeSectionRef.current = initialSection
        setActiveSection(initialSection)
      }
    })
    return () => {
      active = false
    }
  }, [initialSection, isCurrent, requestDiscard, requestCardDiscard])
  const isOwnerUser = Boolean(user && isOwner(user.role))
  const managedBusiness =
    user?.identity?.kind === "managed" ? user.current_business : undefined
  const canManageLocations = Boolean(user && isBooksRole(user.role))
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: async () => requireSettings(await fetchSettings()),
    enabled: open,
  })
  const users = useQuery({
    queryKey: keys.users,
    queryFn: async () => requireUsers(await fetchUsers()),
    enabled:
      open && activeSection === "team" && isOwnerUser && !managedBusiness,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: open && activeSection === "locations",
  })
  const readiness = useQuery({
    queryKey: keys.readiness,
    queryFn: fetchLocalReadiness,
    enabled: open && isOwnerUser,
  })

  const warrantiesEnabled = settings.data
    ? settings.data.capabilities.warranties !== false
    : undefined
  const visibleSections = SECTION_OPTIONS.filter((section) => {
    if (!user) {
      if (section.value === "readiness") return false
      if (section.value === "warranty") return warrantiesEnabled !== false
      return true
    }
    return settingsSectionVisible(section.value, {
      role: user.role,
      capabilities: user.capabilities,
      warrantiesEnabled,
    })
  }).map((section) =>
    section.value === "shop" && managedBusiness && isOwnerUser
      ? { ...section, label: "Business" }
      : section
  )
  const youSections = visibleSections.filter(
    (section) => section.group === "You"
  )
  const shopSections = visibleSections.filter(
    (section) => section.group === "Shop"
  )
  if (
    isOwnerUser &&
    readinessNeedsAttention(readiness.data) &&
    shopSections.some((section) => section.value === "readiness")
  ) {
    shopSections.sort((a, b) =>
      a.value === "readiness" ? -1 : b.value === "readiness" ? 1 : 0
    )
  }

  // A deep link or prop can name a section the rail hides (disabled
  // warranties, a role without access): fall back to the first visible
  // section so hidden content never renders and the phone selector always
  // has a matching option. The correction queues like the initial-section
  // effect above instead of setting state inside the effect body.
  useEffect(() => {
    const values = visibleSections.map((section) => section.value)
    if (values.length === 0 || values.includes(activeSection)) return
    // Warranty visibility needs the settings answer; wait for it before
    // correcting a warranty request, while role-gated sections correct now.
    if (settings.isPending && activeSection === "warranty") return
    const fallback = values[0] ?? "shop"
    let active = true
    queueMicrotask(() => {
      if (!active || !isCurrent()) return
      // Re-check: a section change may have landed while queued.
      if (activeSectionRef.current === activeSection) {
        activeSectionRef.current = fallback
        setActiveSection(fallback)
      }
    })
    return () => {
      active = false
    }
  }, [visibleSections, activeSection, settings.isPending, isCurrent])

  function handleOpenChange(nextOpen: boolean, origin?: EventTarget | null) {
    if (!isCurrent()) return
    if (!nextOpen) {
      if (teamTask.current.locked) return
      if (teamTask.current.dirty) {
        requestDiscard(
          {},
          origin instanceof HTMLElement
            ? (origin.closest<HTMLElement>('[data-slot="dialog-close"]') ??
                origin)
            : null
        )
        return
      }
      if (cardsDirtyRef.current) {
        requestCardDiscard(
          {},
          origin instanceof HTMLElement
            ? (origin.closest<HTMLElement>('[data-slot="dialog-close"]') ??
                origin)
            : null
        )
        return
      }
    }
    finishOpenChange(nextOpen)
  }
  function finishOpenChange(nextOpen: boolean) {
    if (!isCurrent()) return
    if (onOpenChange) {
      onOpenChange(nextOpen)
    } else if (!nextOpen) {
      void navigate({ to: "/" })
    }
  }

  function selectSection(
    section: SettingsSection,
    origin?: HTMLElement | null
  ) {
    if (!isCurrent()) return
    if (teamTask.current.locked) return
    if (section === activeSection) return
    if (teamTask.current.dirty) {
      requestDiscard({ section }, origin)
      return
    }
    if (cardsDirtyRef.current) {
      requestCardDiscard({ section }, origin)
      return
    }
    finishSectionChange(section)
  }
  function finishSectionChange(section: SettingsSection) {
    if (!isCurrent()) return
    activeSectionRef.current = section
    setActiveSection(section)
    if (dialogBodyRef.current) dialogBodyRef.current.scrollTop = 0
    if (contentRef.current) contentRef.current.scrollTop = 0
  }
  function discardCardsAndProceed(action: { section?: SettingsSection }) {
    if (!isCurrent()) return
    setDirtyCards({})
    cardsDirtyRef.current = false
    setCardDiscardAction(null)
    if (action.section) finishSectionChange(action.section)
    else if (routeDiscard) routeGuard.proceed?.()
    else finishOpenChange(false)
  }

  const isDeviceSection = DEVICE_SECTIONS.has(activeSection)
  const showGateState =
    !isDeviceSection && (settings.isPending || settings.error)

  return (
    <SettingsDirtyContext.Provider value={reportDirty}>
      <Dialog
        open={open}
        onOpenChange={(nextOpen, details) =>
          handleOpenChange(nextOpen, details.event?.target)
        }
      >
        <DialogContent
          initialFocus={dialogTitleRef}
          variant="workspace"
          closeButtonProps={{
            disabled: teamTaskState.locked,
            "aria-describedby": teamTaskState.locked
              ? "settings-team-lock-reason"
              : undefined,
          }}
        >
          <DialogHeader variant="workspace">
            <DialogTitle ref={dialogTitleRef} tabIndex={-1} variant="workspace">
              Settings
            </DialogTitle>
            <DialogDescription className="sr-only">
              Manage shop, staff, device, and appearance settings.
            </DialogDescription>
          </DialogHeader>
          <div
            ref={dialogBodyRef}
            className={cn(
              "min-h-0 flex-1 overflow-y-auto md:overflow-hidden",
              showGateState && "p-5"
            )}
          >
            <div className="sticky top-0 z-10 border-b bg-popover px-4 py-3 md:hidden">
              <Field>
                <FieldLabel htmlFor="settings-section">Section</FieldLabel>
                <NativeSelect
                  id="settings-section"
                  value={activeSection}
                  disabled={teamTaskState.locked}
                  onChange={(event) =>
                    selectSection(
                      event.target.value as SettingsSection,
                      event.currentTarget
                    )
                  }
                  className="w-full min-w-0"
                >
                  <NativeSelectOptGroup label="You">
                    {youSections.map((section) => (
                      <NativeSelectOption
                        key={section.value}
                        value={section.value}
                      >
                        {section.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelectOptGroup>
                  <NativeSelectOptGroup label="Shop">
                    {shopSections.map((section) => (
                      <NativeSelectOption
                        key={section.value}
                        value={section.value}
                      >
                        {section.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelectOptGroup>
                </NativeSelect>
              </Field>
            </div>
            <div className="grid min-w-0 md:h-full md:grid-cols-[13rem_minmax(0,1fr)]">
              <nav
                aria-label="Settings sections"
                className="hidden border-e bg-muted/20 p-3 md:block md:overflow-y-auto"
              >
                <div className="flex flex-col gap-4">
                  {(
                    [
                      { heading: "You", sections: youSections },
                      { heading: "Shop", sections: shopSections },
                    ] as const
                  ).map(
                    (group) =>
                      group.sections.length > 0 && (
                        <div key={group.heading}>
                          <h3 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                            {group.heading}
                          </h3>
                          <ul className="flex flex-col gap-1">
                            {group.sections.map((section) => (
                              <li key={section.value}>
                                <button
                                  type="button"
                                  disabled={teamTaskState.locked}
                                  aria-current={
                                    activeSection === section.value
                                      ? "page"
                                      : undefined
                                  }
                                  className={cn(
                                    "flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-start text-sm transition-colors outline-none hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/30",
                                    activeSection === section.value
                                      ? "bg-muted font-semibold text-foreground"
                                      : "font-medium text-foreground/80"
                                  )}
                                  onClick={(event) =>
                                    selectSection(
                                      section.value,
                                      event.currentTarget
                                    )
                                  }
                                >
                                  <HugeiconsIcon
                                    icon={section.icon}
                                    strokeWidth={2}
                                    className="size-4 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span className="min-w-0">
                                    {section.label}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
                  )}
                </div>
              </nav>
              <div
                ref={contentRef}
                className="@container/settings min-w-0 p-4 md:overflow-y-auto md:p-5"
                aria-live="polite"
              >
                {activeSection === "team" &&
                managedBusiness &&
                teamTaskState.locked ? (
                  <p
                    id="settings-team-lock-reason"
                    className="text-sm text-muted-foreground"
                  >
                    Settings stays open while this Team change is pending or its
                    outcome is unknown. Finish the change or retry the same
                    change before closing Settings or switching sections.
                  </p>
                ) : null}
                {isDeviceSection ? (
                  activeSection === "appearance" ? (
                    <AppearanceSection />
                  ) : (
                    <DeviceInputSection />
                  )
                ) : (
                  <QueryGate
                    isPending={settings.isPending}
                    error={settings.error}
                    errorTitle="Settings data is unavailable"
                    recovery={errorMessage(settings.error)}
                    onRetry={() => void settings.refetch()}
                    isRetrying={settings.isFetching}
                  >
                    {settings.data ? (
                      activeSection === "shop" ? (
                        managedBusiness && isOwnerUser ? (
                          <BusinessProfileSection
                            canConfigure={Boolean(
                              user?.capabilities?.includes("business_configure")
                            )}
                            onOpenDocumentSettings={(origin) =>
                              selectSection("documents", origin)
                            }
                          />
                        ) : (
                          <ShopSection
                            settings={settings.data}
                            canEdit={isOwnerUser}
                          />
                        )
                      ) : activeSection === "locations" ? (
                        <LocationsSection
                          locations={locations}
                          canManage={canManageLocations}
                        />
                      ) : activeSection === "warranty" ? (
                        <WarrantySection
                          settings={settings.data}
                          canEdit={isOwnerUser}
                        />
                      ) : activeSection === "documents" ? (
                        <DocumentSettingsSection
                          settings={settings.data}
                          canEdit={Boolean(user && isBooksRole(user.role))}
                        />
                      ) : activeSection === "team" ? (
                        managedBusiness ? (
                          <BusinessTeamSection
                            key={`${managedBusiness.business_id}:${user!.id}`}
                            onTaskStateChange={reportTeamTask}
                            businessId={managedBusiness.business_id}
                            staffId={user!.id}
                            currentEmail={user?.identity?.email ?? null}
                            canManage={
                              user?.capabilities?.includes("member_manage") ??
                              false
                            }
                          />
                        ) : (
                          <TeamSection
                            canManage={isOwnerUser}
                            currentRole={user?.role}
                            users={users}
                          />
                        )
                      ) : activeSection === "capabilities" ? (
                        <CapabilitiesSection
                          settings={settings.data}
                          canEdit={isOwnerUser}
                        />
                      ) : activeSection === "readiness" && isOwnerUser ? (
                        <ReadinessSection readiness={readiness} />
                      ) : (
                        <SystemSection settings={settings.data} />
                      )
                    ) : null}
                  </QueryGate>
                )}
              </div>
            </div>
          </div>
          <TeamDiscardDialog
            open={
              discardAction !== null || (routeDiscard && teamTaskState.dirty)
            }
            finalFocus={() => {
              if (!isCurrent()) return false
              return transitionOrigin.current?.isConnected
                ? transitionOrigin.current
                : dialogTitleRef.current
            }}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                setDiscardAction(null)
                routeGuard.reset?.()
              }
            }}
            onDiscard={() => {
              if (
                !isCurrent() ||
                teamTask.current.locked ||
                (!discardAction && !routeDiscard)
              )
                return
              const next = discardAction ?? {}
              teamTask.current = { dirty: false, locked: false }
              setTeamTaskState({ dirty: false, locked: false })
              setDiscardAction(null)
              if (cardsDirtyRef.current) {
                setCardDiscardAction(
                  next.section ? { section: next.section } : {}
                )
                return
              }
              if (next.section) finishSectionChange(next.section)
              else if (routeDiscard) routeGuard.proceed?.()
              else finishOpenChange(false)
            }}
          />
          <UnsavedChangesDialog
            open={
              cardDiscardAction !== null ||
              (routeDiscard && !teamTaskState.dirty && cardsDirty)
            }
            finalFocus={() => {
              if (!isCurrent()) return false
              return transitionOrigin.current?.isConnected
                ? transitionOrigin.current
                : dialogTitleRef.current
            }}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                setCardDiscardAction(null)
                routeGuard.reset?.()
              }
            }}
            onDiscard={() => {
              if (!isCurrent() || (!cardDiscardAction && !routeDiscard)) return
              discardCardsAndProceed(cardDiscardAction ?? {})
            }}
          />
        </DialogContent>
      </Dialog>
    </SettingsDirtyContext.Provider>
  )
}
