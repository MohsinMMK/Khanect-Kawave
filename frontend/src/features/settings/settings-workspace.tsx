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
import { useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useRef, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { QueryGate } from "@/components/query-state"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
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
import { cn } from "@/lib/utils"

import { AppearanceSection } from "./settings-appearance"
import { CapabilitiesSection } from "./settings-capabilities"
import {
  errorMessage,
  requireSettings,
  requireUsers,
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

const SECTION_OPTIONS: {
  value: SettingsSection
  label: string
  icon: typeof Store01Icon
}[] = [
  { value: "shop", label: "Shop", icon: Store01Icon },
  { value: "locations", label: "Locations", icon: StoreLocation01Icon },
  { value: "warranty", label: "Warranty", icon: Shield01Icon },
  { value: "documents", label: "Invoices & quotes", icon: Invoice03Icon },
  { value: "team", label: "Team", icon: UserGroupIcon },
  { value: "system", label: "System", icon: Settings01Icon },
  { value: "appearance", label: "Appearance", icon: PaletteIcon },
  { value: "devices", label: "Printer and scanner", icon: PrinterIcon },
  { value: "capabilities", label: "Capabilities", icon: WorkflowSquare04Icon },
  { value: "readiness", label: "Readiness", icon: Task01Icon },
]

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
    return SECTION_OPTIONS.some((section) => section.value === requested)
      ? (requested as SettingsSection)
      : "shop"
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
      else {
        activeSectionRef.current = initialSection
        setActiveSection(initialSection)
      }
    })
    return () => {
      active = false
    }
  }, [initialSection, isCurrent, requestDiscard])
  const isOwnerUser = Boolean(user && isOwner(user.role))
  const managedBusiness =
    user?.identity?.kind === "managed" ? user.current_business : undefined
  const visibleSections = SECTION_OPTIONS.filter(
    (section) => section.value !== "readiness" || isOwnerUser
  )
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
    enabled: open && activeSection === "readiness" && isOwnerUser,
  })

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
    finishSectionChange(section)
  }
  function finishSectionChange(section: SettingsSection) {
    if (!isCurrent()) return
    activeSectionRef.current = section
    setActiveSection(section)
    if (dialogBodyRef.current) dialogBodyRef.current.scrollTop = 0
    if (contentRef.current) contentRef.current.scrollTop = 0
  }

  return (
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
            (settings.isPending || settings.error) && "p-5"
          )}
        >
          <QueryGate
            isPending={settings.isPending}
            error={settings.error}
            errorTitle="Settings data is unavailable"
            recovery={errorMessage(settings.error)}
            onRetry={() => void settings.refetch()}
            isRetrying={settings.isFetching}
          >
            {settings.data ? (
              <>
                <div className="sticky top-0 z-10 border-b bg-popover px-4 py-3 md:hidden">
                  <Field>
                    <FieldLabel htmlFor="settings-section">Section</FieldLabel>
                    <AppSelect
                      id="settings-section"
                      value={activeSection}
                      disabled={teamTaskState.locked}
                      onChange={(value) =>
                        selectSection(
                          value as SettingsSection,
                          document.getElementById("settings-section")
                        )
                      }
                      placeholder="Choose section"
                      options={visibleSections.map(({ value, label }) => ({
                        value,
                        label,
                      }))}
                    />
                  </Field>
                </div>
                <div className="grid min-w-0 md:h-full md:grid-cols-[13rem_minmax(0,1fr)]">
                  <nav
                    aria-label="Settings sections"
                    className="hidden border-e bg-muted/20 p-3 md:block md:overflow-y-auto"
                  >
                    <ul className="flex flex-col gap-1">
                      {visibleSections.map((section) => (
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
                              selectSection(section.value, event.currentTarget)
                            }
                          >
                            <HugeiconsIcon
                              icon={section.icon}
                              strokeWidth={2}
                              className="size-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="min-w-0">{section.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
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
                        Settings stays open while this Team change is pending or
                        its outcome is unknown. Finish the change or retry the
                        same change before closing Settings or switching
                        sections.
                      </p>
                    ) : null}
                    {activeSection === "shop" ? (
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
                    ) : activeSection === "appearance" ? (
                      <AppearanceSection />
                    ) : activeSection === "devices" ? (
                      <DeviceInputSection />
                    ) : activeSection === "capabilities" ? (
                      <CapabilitiesSection
                        settings={settings.data}
                        canEdit={isOwnerUser}
                      />
                    ) : activeSection === "readiness" && isOwnerUser ? (
                      <ReadinessSection readiness={readiness} />
                    ) : (
                      <SystemSection settings={settings.data} />
                    )}
                  </div>
                </div>
              </>
            ) : null}
          </QueryGate>
        </div>
        <TeamDiscardDialog
          open={discardAction !== null}
          finalFocus={() => {
            if (!isCurrent()) return false
            return transitionOrigin.current?.isConnected
              ? transitionOrigin.current
              : dialogTitleRef.current
          }}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setDiscardAction(null)
          }}
          onDiscard={() => {
            if (!isCurrent() || teamTask.current.locked || !discardAction)
              return
            const next = discardAction
            teamTask.current = { dirty: false, locked: false }
            setTeamTaskState({ dirty: false, locked: false })
            setDiscardAction(null)
            if (next.section) finishSectionChange(next.section)
            else finishOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
