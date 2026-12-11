import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Cancel01Icon,
  Key01Icon,
  MoreHorizontalIcon,
  Shield01Icon,
  UserBlock01Icon,
  UserCheck01Icon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { SettingsList, SettingsListItem } from "@/components/settings-rows"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { createUser, patchUser } from "@/lib/api"
import type { StaffPermissionsResult } from "@/lib/business-access"
import type { StepUpBody } from "@/lib/google-sign-in"
import { apiRequest } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { Role, UserRecord } from "@/lib/types"

import {
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import { TeamJobsList } from "./settings-team-jobs"
import { countJobs } from "./settings-team-jobs-model"
import {
  errorMessage,
  passwordError,
  usernameError,
  type EditorStage,
  type RoleFilter,
  type StatusFilter,
} from "./settings-model"
import {
  jobChoices,
  jobDescription,
  jobLabel,
  jobOf,
  jobRole,
} from "@/lib/jobs"
import type { Job } from "@/lib/types"
import { useShop } from "@/lib/business-type"
import {
  PersonAvatar,
  RoleChoice,
  RoleDefaultsList,
  RolesSheet,
  StaffPermissionsSheet,
  TeamListSection,
} from "./staff-permissions-sheet"
import {
  type PermissionTarget,
  type PermissionsCommand,
  type TeamTaskState,
} from "./team-access"

/** Staff count above which Team shows search and filters. */
const TEAM_FILTERS_FROM = 8

/** Legacy staff rows gain `permissions` + `permissions_version` (12 Oct 2026). */
type StaffRecord = UserRecord & {
  permissions?: unknown
  permissions_version?: unknown
}

function staffTarget(row: StaffRecord): PermissionTarget {
  return {
    id: row.id,
    name: row.username,
    role: jobOf(row),
    permissions: row.permissions,
    permissions_version: row.permissions_version,
  }
}

/** `PUT /api/business/staff/{user_id}/permissions` for a legacy shop (owner). */
function saveStaffPermissions(
  userId: string,
  body: PermissionsCommand & StepUpBody
) {
  return apiRequest<StaffPermissionsResult>(
    "PUT",
    `/api/business/staff/${encodeURIComponent(userId)}/permissions`,
    { body }
  )
}

export function TeamSection({
  canManage,
  currentRole,
  users,
  onTaskStateChange,
  createRequested = false,
  onCreateHandled,
  onOpenRoles,
}: {
  canManage: boolean
  currentRole?: Role
  users: UseQueryResult<UserRecord[], Error>
  /** Reports an open permissions change so Settings can guard or block leaving. */
  onTaskStateChange?: (state: TeamTaskState) => void
  /** Opens Add team member on arrival (the sidebar's Add team member). */
  createRequested?: boolean
  onCreateHandled?: () => void
  /** Opens Roles & permissions from a job row. */
  onOpenRoles?: () => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const features = useShop().features
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [rolesOpen, setRolesOpen] = useState(false)
  const [createUserSession, setCreateUserSession] = useState(0)
  const [permissionsUser, setPermissionsUser] = useState<StaffRecord | null>(
    null
  )
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const [permissionsSession, setPermissionsSession] = useState(0)
  const [permissionsTask, setPermissionsTask] = useState<TeamTaskState>({
    dirty: false,
    locked: false,
  })
  const permissionsTrigger = useRef<HTMLButtonElement | null>(null)
  const reportedDirty = permissionsOpen && permissionsTask.dirty
  const reportedLocked = permissionsOpen && permissionsTask.locked
  // Same guard as managed Team: edits ask before leaving, and a pending or
  // unconfirmed save blocks leaving until it is finished or retried.
  useEffect(() => {
    onTaskStateChange?.({ dirty: reportedDirty, locked: reportedLocked })
  }, [onTaskStateChange, reportedDirty, reportedLocked])
  useEffect(
    () => () => onTaskStateChange?.({ dirty: false, locked: false }),
    [onTaskStateChange]
  )
  const filteredUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase()
    return (users.data ?? []).filter(
      (row) =>
        (!normalizedSearch ||
          row.username.toLocaleLowerCase().includes(normalizedSearch)) &&
        (roleFilter === "all" || jobOf(row) === roleFilter) &&
        (statusFilter === "all" ||
          (statusFilter === "active" ? row.is_active : !row.is_active))
    )
  }, [roleFilter, search, statusFilter, users.data])
  const filtersActive =
    search.trim() !== "" || roleFilter !== "all" || statusFilter !== "all"

  function resetFilters() {
    setSearch("")
    setRoleFilter("all")
    setStatusFilter("all")
  }

  // Search and filters help only once the team is longer than a glance.
  const showFilters =
    filtersActive || (users.data?.length ?? 0) > TEAM_FILTERS_FROM

  function openCreate() {
    setCreateUserSession((session) => session + 1)
    setCreateOpen(true)
  }

  const openRequestedCreate = useEffectEvent(() => {
    if (canManage) openCreate()
    onCreateHandled?.()
  })
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (active) openRequestedCreate()
    })
    return () => {
      active = false
    }
  }, [createRequested])

  function closePermissions() {
    setPermissionsOpen(false)
    setPermissionsTask({ dirty: false, locked: false })
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="team-heading"
    >
      <SectionHeader
        section="team"
        id="team-heading"
        title={t("settings.section.team")}
        moreActions={[
          {
            label: t("settings.team.roles.compare"),
            onSelect: () => setRolesOpen(true),
          },
        ]}
        primaryAction={
          canManage
            ? {
                label: t("settings.team.members.add"),
                shortLabel: t("settings.team.members.addShort"),
                onClick: openCreate,
              }
            : null
        }
      />
      {!canManage ? (
        <div className="flex flex-col gap-4">
          <SettingsPermissionNotice>
            {t("settings.team.members.ownerOnly")}
          </SettingsPermissionNotice>
          <RoleDefaultsList role={currentRole ?? "cashier"} />
        </div>
      ) : (
        <>
          <TeamListSection
            id="team-staff"
            title={t("settings.team.list.staff")}
            hideTitle
          >
            {showFilters ? (
              <div className="grid grid-cols-2 gap-2 @lg/settings:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @xl/settings:grid-cols-[minmax(0,1fr)_8.5rem_8.5rem_auto] @xl/settings:items-end">
                <Field className="col-span-2 @lg/settings:col-span-3 @xl/settings:col-span-1">
                  <FieldLabel htmlFor="staff-search" className="sr-only">
                    {t("settings.team.members.searchLabel")}
                  </FieldLabel>
                  <SearchField
                    id="staff-search"
                    type="search"
                    placeholder={t("settings.team.members.searchPlaceholder")}
                    value={search}
                    onValueChange={setSearch}
                    clearLabel={t("settings.team.members.clearSearch")}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="staff-role" className="sr-only">
                    {t("settings.team.members.role")}
                  </FieldLabel>
                  <AppSelect
                    id="staff-role"
                    value={roleFilter}
                    onChange={(value) => setRoleFilter(value as RoleFilter)}
                    placeholder={t("settings.team.members.role")}
                    options={[
                      {
                        value: "all",
                        label: t("settings.team.members.allRoles"),
                      },
                      ...jobChoices(features).map((job) => ({
                        value: job,
                        label: t(jobLabel(job)),
                      })),
                    ]}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="staff-status" className="sr-only">
                    {t("settings.team.members.status")}
                  </FieldLabel>
                  <AppSelect
                    id="staff-status"
                    value={statusFilter}
                    onChange={(value) => setStatusFilter(value as StatusFilter)}
                    placeholder={t("settings.team.members.status")}
                    options={[
                      {
                        value: "all",
                        label: t("settings.team.members.allStatuses"),
                      },
                      {
                        value: "active",
                        label: t("settings.team.members.active"),
                      },
                      {
                        value: "inactive",
                        label: t("settings.team.list.disabled"),
                      },
                    ]}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  className="col-span-2 justify-start @lg/settings:col-span-1"
                  disabled={!filtersActive}
                  onClick={resetFilters}
                >
                  <HugeiconsIcon
                    icon={Cancel01Icon}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  {t("settings.team.members.resetFilters")}
                </Button>
              </div>
            ) : null}
            <QueryGate
              isPending={users.isPending}
              error={users.error}
              errorTitle={t("settings.team.members.unavailable")}
              recovery={errorMessage(users.error)}
              onRetry={() => void users.refetch()}
              isRetrying={users.isFetching}
            >
              {filtersActive ? (
                <p className="text-sm text-muted-foreground">
                  {t("settings.team.members.shown", {
                    shown: filteredUsers.length,
                    total: (users.data ?? []).length,
                  })}
                </p>
              ) : null}
              <SettingsList aria-label={t("settings.team.members.caption")}>
                {filteredUsers.length === 0 ? (
                  <div
                    role="listitem"
                    className="flex flex-col items-start gap-3 py-4 text-sm"
                  >
                    <p className="font-medium">
                      {filtersActive
                        ? t("settings.team.members.emptyFiltered")
                        : t("settings.team.members.empty")}
                    </p>
                    {filtersActive ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={resetFilters}
                      >
                        {t("settings.team.members.resetFilters")}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  filteredUsers.map((row) => (
                    <SettingsListItem
                      key={row.id}
                      media={
                        <PersonAvatar name={row.username} userId={row.id} />
                      }
                      title={
                        <span className="break-all" dir="auto">
                          {row.username}
                        </span>
                      }
                      actions={
                        row.role === "owner" ? (
                          <>
                            <Badge variant="outline">
                              {t("settings.team.members.protected")}
                            </Badge>
                            <span className="text-sm text-muted-foreground">
                              {t(jobLabel(jobOf(row)))}
                            </span>
                          </>
                        ) : (
                          <>
                            {row.is_active ? null : (
                              <Badge variant="warning">
                                {t("settings.team.list.disabled")}
                              </Badge>
                            )}
                            <span className="text-sm text-muted-foreground">
                              {t(jobLabel(jobOf(row)))}
                            </span>
                            <UserActions
                              row={row}
                              onPermissions={(trigger) => {
                                permissionsTrigger.current = trigger
                                setPermissionsUser(row)
                                setPermissionsSession((session) => session + 1)
                                setPermissionsOpen(true)
                              }}
                            />
                          </>
                        )
                      }
                    />
                  ))
                )}
              </SettingsList>
            </QueryGate>
          </TeamListSection>
          {users.data ? (
            <TeamJobsList
              counts={countJobs(
                users.data.filter((row) => row.is_active),
                (row) => jobOf(row)
              )}
              onOpenRoles={onOpenRoles}
            />
          ) : null}
          {permissionsUser ? (
            <StaffPermissionsSheet
              key={permissionsSession}
              open={permissionsOpen}
              target={staffTarget(permissionsUser)}
              save={(body) => saveStaffPermissions(permissionsUser.id, body)}
              reload={async () => {
                const result = await users.refetch()
                if (result.error) throw result.error
                const fresh = (result.data ?? []).find(
                  (row) => row.id === permissionsUser.id && row.is_active
                )
                return fresh ? staffTarget(fresh) : null
              }}
              onSaved={() => {
                void queryClient.invalidateQueries({ queryKey: keys.users })
                toast.success(
                  t("settings.team.permissions.saved", {
                    name: permissionsUser.username,
                  })
                )
                closePermissions()
              }}
              onClose={closePermissions}
              onTaskStateChange={setPermissionsTask}
              returnFocusRef={permissionsTrigger}
            />
          ) : null}
          <CreateUserSheet
            key={createUserSession}
            open={createOpen}
            onOpenChange={setCreateOpen}
          />
        </>
      )}
      <RolesSheet
        jobs={jobChoices(features)}
        open={rolesOpen}
        onOpenChange={setRolesOpen}
      />
    </section>
  )
}

export function UserActions({
  row,
  onPermissions,
}: {
  row: UserRecord
  onPermissions: (trigger: HTMLButtonElement | null) => void
}) {
  const t = useT()
  const businessAction = useBusinessAction()
  const trigger = useRef<HTMLButtonElement | null>(null)

  const [resetOpen, setResetOpen] = useState(false)
  const [confirmStatusOpen, setConfirmStatusOpen] = useState(false)
  const [statusPending, setStatusPending] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)
  const queryClient = useQueryClient()

  async function changeStatus() {
    setStatusPending(true)
    setStatusError(null)
    try {
      await businessAction(() =>
        patchUser(row.id, { is_active: !row.is_active })
      )
      void queryClient.invalidateQueries({ queryKey: keys.users })
      setConfirmStatusOpen(false)
      toast.success(
        row.is_active
          ? t("settings.team.actions.disabledToast")
          : t("settings.team.actions.enabledToast")
      )
    } catch (error) {
      setStatusError(errorMessage(error))
    } finally {
      setStatusPending(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={trigger}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("settings.team.actions.menuFor", {
                username: row.username,
              })}
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {row.is_active ? (
            <DropdownMenuItem onClick={() => onPermissions(trigger.current)}>
              <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
              {t("settings.team.menu.permissions")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => setResetOpen(true)}>
            <HugeiconsIcon icon={Key01Icon} aria-hidden="true" />
            {t("settings.team.actions.resetPassword")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant={row.is_active ? "destructive" : "default"}
            onClick={() => {
              setStatusError(null)
              setConfirmStatusOpen(true)
            }}
          >
            <HugeiconsIcon
              icon={row.is_active ? UserBlock01Icon : UserCheck01Icon}
              aria-hidden="true"
            />
            {row.is_active
              ? t("settings.team.actions.disable")
              : t("settings.team.actions.enable")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ResetPasswordSheet
        row={row}
        open={resetOpen}
        onOpenChange={setResetOpen}
      />
      <AlertDialog
        open={confirmStatusOpen}
        onOpenChange={(open) => !statusPending && setConfirmStatusOpen(open)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(
                row.is_active
                  ? "settings.team.actions.disableTitle"
                  : "settings.team.actions.enableTitle",
                { username: row.username }
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {row.is_active
                ? t("settings.team.actions.disableDescription")
                : t("settings.team.actions.enableDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {statusError ? (
            <p role="alert" className="text-sm text-destructive">
              {statusError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusPending}>
              {t("settings.team.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant={row.is_active ? "destructive" : "default"}
              disabled={statusPending}
              onClick={() => void changeStatus()}
            >
              {statusPending ? (
                <>
                  <Spinner data-icon="inline-start" />{" "}
                  {t("settings.team.actions.updating")}
                </>
              ) : row.is_active ? (
                t("settings.team.actions.disable")
              ) : (
                t("settings.team.actions.enable")
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function PasswordInput({
  id,
  value,
  onChange,
  inputRef,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  const t = useT()
  const [visible, setVisible] = useState(false)
  return (
    <InputGroup>
      <InputGroupInput
        ref={inputRef}
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="new-password"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-sm"
          aria-label={
            visible
              ? t("settings.team.password.hide")
              : t("settings.team.password.show")
          }
          onClick={() => setVisible((current) => !current)}
        >
          <HugeiconsIcon
            icon={visible ? ViewOffIcon : ViewIcon}
            aria-hidden="true"
          />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function ResetPasswordSheet({
  row,
  open,
  onOpenChange,
}: {
  row: UserRecord
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const businessAction = useBusinessAction()

  const [stage, setStage] = useState<EditorStage>("edit")
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null)
  const validationError = password ? passwordError(password) : undefined

  function resetDraft() {
    setStage("edit")
    setPassword("")
    setRequestError(null)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (next) resetDraft()
        onOpenChange(next)
      }}
      title={
        stage === "edit"
          ? t("settings.team.reset.title", { username: row.username })
          : stage === "review"
            ? t("settings.team.reset.reviewTitle", { username: row.username })
            : t("settings.team.reset.complete")
      }
      description={
        stage === "success"
          ? t("settings.team.reset.loggedOut")
          : t("settings.team.step", { step: stage === "edit" ? 1 : 2 })
      }
      dirty={stage !== "success" && password !== ""}
      pending={pending}
      onDiscard={resetDraft}
      initialFocusRef={stage === "review" ? reviewHeadingRef : inputRef}
      footer={
        stage === "edit" ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("settings.team.cancel")}
            </Button>
            <Button
              type="button"
              disabled={Boolean(passwordError(password))}
              onClick={() => {
                setStage("review")
                requestAnimationFrame(() => reviewHeadingRef.current?.focus())
              }}
            >
              {t("settings.team.reset.review")}
            </Button>
          </>
        ) : stage === "review" ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setStage("edit")
                requestAnimationFrame(() => inputRef.current?.focus())
              }}
            >
              {t("settings.team.back")}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={async () => {
                setPending(true)
                setRequestError(null)
                try {
                  await businessAction(() => patchUser(row.id, { password }))
                  setPassword("")
                  setStage("success")
                  toast.success(t("settings.team.reset.toast"))
                } catch (error) {
                  setRequestError(errorMessage(error))
                } finally {
                  setPending(false)
                }
              }}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" />{" "}
                  {t("settings.team.reset.resetting")}
                </>
              ) : (
                t("settings.team.actions.resetPassword")
              )}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t("settings.team.done")}
          </Button>
        )
      }
    >
      {stage === "edit" ? (
        <Field>
          <FieldLabel htmlFor={"reset-" + row.id}>
            {t("settings.team.reset.newPassword")}
          </FieldLabel>
          <PasswordInput
            id={"reset-" + row.id}
            value={password}
            onChange={(value) => {
              setPassword(value)
              setRequestError(null)
            }}
            inputRef={inputRef}
          />
          <FieldDescription>{t("settings.team.reset.help")}</FieldDescription>
          <FieldError>{validationError}</FieldError>
        </Field>
      ) : stage === "review" ? (
        <div className="flex flex-col gap-4">
          <SectionTitle
            ref={reviewHeadingRef}
            level={3}
            tabIndex={-1}
            className="outline-none"
          >
            {t("settings.team.reset.confirmHeading")}
          </SectionTitle>
          <RecordPanel
            render={<dl />}
            padding="default"
            spacing="compact"
            className="grid"
          >
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.reset.account")}
              </dt>
              <dd className="mt-1 font-medium" dir="auto">
                {row.username}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.reset.newPassword")}
              </dt>
              <dd className="mt-1 font-medium">
                {t("settings.team.hiddenPassword")}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.reset.sessions")}
              </dt>
              <dd className="mt-1 font-medium">
                {t("settings.team.reset.revoke")}
              </dd>
            </div>
          </RecordPanel>
          {requestError ? (
            <ErrorAlert
              error={new Error(requestError)}
              title={t("settings.team.reset.failed")}
            />
          ) : null}
        </div>
      ) : (
        <SuccessMessage
          title={t("settings.team.reset.complete")}
          description={t("settings.team.reset.successDescription", {
            username: row.username,
          })}
        />
      )}
    </FormSheet>
  )
}

export function CreateUserSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const businessAction = useBusinessAction()

  const [stage, setStage] = useState<EditorStage>("edit")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const features = useShop().features
  const [role, setRole] = useState<Job>("cashier")
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const usernameInputRef = useRef<HTMLInputElement>(null)
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null)
  const nameError = username ? usernameError(username) : undefined
  const passError = password ? passwordError(password) : undefined
  const valid = !usernameError(username) && !passwordError(password)
  const dirty = username.trim() !== "" || password !== ""

  function resetDraft() {
    setStage("edit")
    setUsername("")
    setPassword("")
    setRole("cashier")
    setRequestError(null)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (next) resetDraft()
        onOpenChange(next)
      }}
      title={
        stage === "edit"
          ? t("settings.team.members.add")
          : stage === "review"
            ? t("settings.team.create.reviewTitle")
            : t("settings.team.create.added")
      }
      description={
        stage === "success"
          ? t("settings.team.create.ready")
          : t("settings.team.create.stepDetail", {
              step: stage === "edit" ? 1 : 2,
              stage:
                stage === "edit"
                  ? t("settings.team.create.accountDetails")
                  : t("settings.team.create.confirmAccess"),
            })
      }
      dirty={stage !== "success" && dirty}
      pending={pending}
      onDiscard={resetDraft}
      initialFocusRef={stage === "review" ? reviewHeadingRef : usernameInputRef}
      footer={
        stage === "edit" ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("settings.team.cancel")}
            </Button>
            <Button
              type="button"
              disabled={!valid}
              onClick={() => {
                setStage("review")
                requestAnimationFrame(() => reviewHeadingRef.current?.focus())
              }}
            >
              {t("settings.team.create.reviewTitle")}
            </Button>
          </>
        ) : stage === "review" ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setStage("edit")
                requestAnimationFrame(() => usernameInputRef.current?.focus())
              }}
            >
              {t("settings.team.back")}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={async () => {
                setPending(true)
                setRequestError(null)
                try {
                  await businessAction(() =>
                    createUser({
                      username: username.trim(),
                      password,
                      role: jobRole(role),
                      job: role,
                    })
                  )
                  void queryClient.invalidateQueries({ queryKey: keys.users })
                  // Home's Setup checklist ticks off the first staff member.
                  void queryClient.invalidateQueries({
                    queryKey: keys.readiness,
                  })
                  setPassword("")
                  setStage("success")
                  toast.success(t("settings.team.create.added"))
                } catch (error) {
                  setRequestError(errorMessage(error))
                } finally {
                  setPending(false)
                }
              }}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" />{" "}
                  {t("settings.team.create.adding")}
                </>
              ) : (
                t("settings.team.members.add")
              )}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t("settings.team.done")}
          </Button>
        )
      }
    >
      {stage === "edit" ? (
        <FieldGroup density="comfortable">
          <Field>
            <FieldLabel htmlFor="new-user">
              {t("settings.team.members.username")}
            </FieldLabel>
            <Input
              ref={usernameInputRef}
              id="new-user"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value)
                setRequestError(null)
              }}
              autoComplete="off"
              maxLength={33}
              aria-invalid={Boolean(nameError)}
            />
            <FieldDescription>
              {t("settings.team.create.usernameHelp")}
            </FieldDescription>
            <FieldError>{nameError}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="new-pass">
              {t("settings.team.create.password")}
            </FieldLabel>
            <PasswordInput
              id="new-pass"
              value={password}
              onChange={(value) => {
                setPassword(value)
                setRequestError(null)
              }}
            />
            <FieldDescription>
              {t("settings.team.create.passwordHelp")}
            </FieldDescription>
            <FieldError>{passError}</FieldError>
          </Field>
          <RoleChoice
            id="new-role"
            value={role}
            options={jobChoices(features).filter((job) => job !== "owner")}
            onChange={setRole}
          />
        </FieldGroup>
      ) : stage === "review" ? (
        <div className="flex flex-col gap-4">
          <SectionTitle
            ref={reviewHeadingRef}
            level={3}
            tabIndex={-1}
            className="outline-none"
          >
            {t("settings.team.create.confirmHeading")}
          </SectionTitle>
          <RecordPanel
            render={<dl />}
            padding="default"
            spacing="compact"
            className="grid"
          >
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.members.username")}
              </dt>
              <dd className="mt-1 font-medium" dir="auto">
                {username.trim()}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.members.role")}
              </dt>
              <dd className="mt-1 font-medium">
                {t(jobLabel(role))}
                <span className="mt-1 block font-normal text-muted-foreground">
                  {t(jobDescription(role))}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {t("settings.team.create.password")}
              </dt>
              <dd className="mt-1 font-medium">
                {t("settings.team.hiddenPassword")}
              </dd>
            </div>
          </RecordPanel>
          <RoleDefaultsList role={role} />
          {requestError ? (
            <ErrorAlert
              error={new Error(requestError)}
              title={t("settings.team.create.failed")}
            />
          ) : null}
        </div>
      ) : (
        <SuccessMessage
          title={t("settings.team.create.added")}
          description={t("settings.team.create.successDescription", {
            username: username.trim(),
          })}
        />
      )}
    </FormSheet>
  )
}
