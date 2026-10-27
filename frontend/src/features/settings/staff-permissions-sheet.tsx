import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react"
import {
  ArrowDown01Icon,
  MinusSignIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AccountPasswordInput } from "@/components/account-fields"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsPanel,
  SettingsRow,
} from "@/components/settings-rows"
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  stepUpBody,
  type StepUpBody,
  type StepUpProof,
} from "@/lib/google-sign-in"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { useT, type Translate } from "@/lib/i18n/i18n"
import {
  PERMISSION_GROUP_LABELS,
  PERMISSION_GROUPS,
  PERMISSIONS,
  isPermissionKey,
  roleDefault,
  type PermissionKey,
} from "@/lib/permissions"
import { sessionRuntime } from "@/lib/session-runtime"
import type { Role } from "@/lib/types"
import { isRecord } from "@/lib/utils"
import { SectionTitle } from "@/components/workspace-heading"
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  personInitials,
  permissionOverrides,
  readStaffPermissions,
  roleDefaults,
  type PermissionEntry,
  type PermissionSnapshot,
  type PermissionTarget,
  type PermissionsCommand,
  type TeamTaskState,
} from "./team-access"
import { stepUpFailure, stepUpProof, useConfirmsWithGoogle } from "./step-up"
import { GoogleStepUpNote } from "./google-step-up-note"
import { PersonAvatar as MemberPhotoAvatar } from "./profile-photo"

/**
 * Team access pieces shared by legacy and managed Team (owner decision,
 * 12 Oct 2026): the task sheet with its discard guard, role choice with
 * plain descriptions, the read-only Roles overview and the per-person
 * permissions sheet. The server enforces every permission; these screens
 * only propose changes.
 */

const ROLE_ORDER: readonly Role[] = ["owner", "accountant", "cashier"]

/** A person's initials, or their photo when `userId` names a shop member. */
export function PersonAvatar({
  name,
  userId,
}: {
  name: string
  userId?: string
}) {
  if (userId) return <MemberPhotoAvatar userId={userId} name={name} />
  return (
    <Avatar aria-hidden="true">
      <AvatarFallback>{personInitials(name)}</AvatarFallback>
    </Avatar>
  )
}

/** Who a sheet is about: avatar, name and email (left to right). */
export function PersonSummary({
  name,
  email,
  role,
}: {
  name: string
  email?: string
  role?: Role
}) {
  const t = useT()
  return (
    <div className="flex min-w-0 items-center gap-3">
      <PersonAvatar name={name} />
      <div className="min-w-0 text-sm">
        <p className="font-medium break-words" dir="auto">
          {name}
        </p>
        {email && email !== name ? (
          <p className="break-all text-muted-foreground">
            <bdi dir="ltr">{email}</bdi>
          </p>
        ) : null}
      </div>
      {role ? (
        <Badge variant="outline" className="ms-auto shrink-0">
          {t(ROLE_LABELS[role])}
        </Badge>
      ) : null}
    </div>
  )
}

/**
 * A titled list on the Team page (staff, waiting to join). The staff list
 * keeps its title for screen readers only (`hideTitle`); the page header
 * holds its primary action (Add staff member or Invite teammate).
 */
export function TeamListSection({
  id,
  title,
  hideTitle = false,
  children,
}: {
  id: string
  title: string
  hideTitle?: boolean
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <SectionTitle
        id={id}
        level={2}
        size="sm"
        className={hideTitle ? "sr-only" : undefined}
      >
        {title}
      </SectionTitle>
      {children}
    </section>
  )
}

export function TeamDiscardDialog({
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
  const t = useT()
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("settings.team.discard.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("settings.team.discard.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {t("settings.team.discard.keep")}
          </AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            {t("settings.team.discard.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * A Team task in a Sheet (desktop) or Drawer (phone). Every dismissal —
 * Escape, the outside click, the close button — goes through
 * `onRequestClose`, which owns the dirty and pending rules; while `locked`
 * the sheet cannot be dismissed at all.
 */
export function TeamTaskSheet({
  open,
  title,
  description,
  locked,
  onRequestClose,
  footer,
  children,
  returnFocusRef,
  size = "md",
}: {
  open: boolean
  title: string
  description?: string
  locked: boolean
  onRequestClose: () => void
  footer: ReactNode
  children: ReactNode
  returnFocusRef?: RefObject<HTMLElement | null>
  size?: "md" | "lg"
}) {
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onRequestClose()
      }}
      title={title}
      description={description}
      pending={locked}
      showMobileClose={false}
      footer={footer}
      footerDensity="compact"
      returnFocusRef={returnFocusRef}
      size={size}
    >
      {children}
    </FormSheet>
  )
}

/** One option of `RoleChoice`. */
export type RoleOption<T extends string> = { value: T; role: Role }

/**
 * Role as a RadioGroup: each option says in one line what the role does,
 * and a disclosure lists the selected role's default permissions.
 */
export function RoleChoice<T extends string>({
  id,
  value,
  options,
  onChange,
  disabled = false,
  description,
}: {
  id: string
  value: T
  options: readonly RoleOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  description?: ReactNode
}) {
  const t = useT()
  const labelId = `${id}-label`
  const selected = options.find((option) => option.value === value)
  return (
    <Field>
      <FieldTitle id={labelId}>{t("settings.team.members.role")}</FieldTitle>
      <RadioGroup
        aria-labelledby={labelId}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          const match = options.find((option) => option.value === next)
          if (match) onChange(match.value)
        }}
      >
        {options.map((option) => {
          const optionId = `${id}-${option.value}`
          return (
            <Field key={option.value} orientation="horizontal">
              <RadioGroupItem
                id={optionId}
                value={option.value}
                aria-describedby={`${optionId}-description`}
              />
              <FieldContent>
                <FieldLabel htmlFor={optionId}>
                  {t(ROLE_LABELS[option.role])}
                </FieldLabel>
                <FieldDescription id={`${optionId}-description`}>
                  {t(ROLE_DESCRIPTIONS[option.role])}
                </FieldDescription>
              </FieldContent>
            </Field>
          )
        })}
      </RadioGroup>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
      {selected ? <RoleDefaultsDisclosure role={selected.role} /> : null}
    </Field>
  )
}

/** “See what this role can do”: the role's defaults, read-only. */
export function RoleDefaultsDisclosure({ role }: { role: Role }) {
  const t = useT()
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="group/role-defaults"
          />
        }
      >
        {t("settings.team.roles.seeDefaults")}
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          data-icon="inline-end"
          aria-hidden="true"
          className="transition-transform group-data-[panel-open]/role-defaults:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-2">
          <RoleDefaultsList role={role} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The listed permissions with what `role` allows before any change. */
export function RoleDefaultsList({ role }: { role: Role }) {
  const t = useT()
  return (
    <ul
      className="flex flex-col gap-2 text-sm"
      aria-label={t("settings.team.roles.defaultsFor", {
        role: t(ROLE_LABELS[role]),
      })}
    >
      {PERMISSIONS.map((definition) => {
        const allowed = roleDefault(role, definition.key)
        return (
          <li key={definition.key} className="flex items-start gap-2">
            <AllowedMark allowed={allowed} />
            <span className={allowed ? undefined : "text-muted-foreground"}>
              {t(definition.label)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function AllowedMark({ allowed }: { allowed: boolean }) {
  const t = useT()
  return (
    <>
      <HugeiconsIcon
        icon={allowed ? Tick02Icon : MinusSignIcon}
        aria-hidden="true"
        className={
          allowed
            ? "mt-0.5 size-4 shrink-0 text-success"
            : "mt-0.5 size-4 shrink-0 text-muted-foreground"
        }
      />
      <span className="sr-only">
        {allowed ? t("settings.team.roles.yes") : t("settings.team.roles.no")}
      </span>
    </>
  )
}

/**
 * What each role can do, read-only: the three role summaries and the
 * permission table. Opened from Team › More › Compare roles.
 */
export function RolesSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("settings.team.roles.title")}
      description={t("settings.team.roles.description")}
      size="lg"
      showMobileClose={false}
      footerDensity="compact"
      footer={(requestClose) => (
        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={requestClose}>
            {t("settings.team.roles.close")}
          </Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-6">
        <SettingsList aria-label={t("settings.team.roles.list")}>
          {ROLE_ORDER.map((role) => (
            <SettingsListItem
              key={role}
              title={t(ROLE_LABELS[role])}
              description={t(ROLE_DESCRIPTIONS[role])}
            />
          ))}
        </SettingsList>
        <SettingsPanel>
          <Table grid>
            <caption className="sr-only">
              {t("settings.team.roles.title")}
            </caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("settings.team.roles.permission")}
                </TableHead>
                {ROLE_ORDER.map((role) => (
                  <TableHead key={role} scope="col" className="text-center">
                    {t(ROLE_LABELS[role])}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {PERMISSIONS.map((definition) => (
                <TableRow key={definition.key}>
                  <TableCell wrap className="min-w-40">
                    {t(definition.label)}
                  </TableCell>
                  {ROLE_ORDER.map((role) => (
                    <TableCell key={role} className="text-center">
                      <span className="inline-flex justify-center">
                        <AllowedMark
                          allowed={roleDefault(role, definition.key)}
                        />
                      </span>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SettingsPanel>
      </div>
    </FormSheet>
  )
}

// ---------------------------------------------------------------------------
// Per-person permissions
// ---------------------------------------------------------------------------

function allowedOf(
  snapshot: PermissionSnapshot
): Record<PermissionKey, boolean> {
  const values = {} as Record<PermissionKey, boolean>
  for (const definition of PERMISSIONS)
    values[definition.key] = snapshot.entries[definition.key].allowed
  return values
}

/** A success body confirms the change only when it matches the request. */
function confirmedSnapshot(
  value: unknown,
  target: PermissionTarget,
  role: Role,
  command: PermissionsCommand
): PermissionSnapshot | null {
  if (!isRecord(value) || value.user_id !== target.id) return null
  const snapshot = readStaffPermissions(
    role,
    value.permissions,
    value.permissions_version
  )
  if (!snapshot) return null
  for (const definition of PERMISSIONS) {
    const entry = snapshot.entries[definition.key]
    if (!entry.adjustable) continue
    const expected = command.overrides[definition.key] ?? entry.default
    if (entry.allowed !== expected) return null
  }
  return snapshot
}

/** Maps `validation_failed` field names onto permission keys. */
function permissionFieldErrors(
  t: Translate,
  error: unknown
): {
  rows: Partial<Record<PermissionKey, string>>
  other: string[]
} {
  const rows: Partial<Record<PermissionKey, string>> = {}
  const other: string[] = []
  if (!(error instanceof ApiRequestError)) return { rows, other }
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    const key = field
      .split(/[.[\]]/)
      .filter(Boolean)
      .at(-1)
    // The server sends a short code ("not_adjustable") rather than a sentence.
    const text =
      message === "not_adjustable"
        ? t("settings.team.permissions.fieldNotAdjustable")
        : /^[a-z_]+$/.test(message)
          ? t("settings.team.permissions.fieldInvalid")
          : message
    if (key && isPermissionKey(key)) rows[key] = text
    else other.push(text)
  }
  return { rows, other }
}

function reasonFor(
  t: Translate,
  role: Role,
  entry: PermissionEntry
): string | null {
  if (entry.adjustable) return null
  if (entry.default) return t("settings.team.permissions.alwaysOn")
  return role === "cashier"
    ? t("settings.team.permissions.cashierNever")
    : t("settings.team.permissions.notForRole")
}

type ConflictReport = {
  roleChanged: boolean
  changed: { key: PermissionKey; allowed: boolean }[]
}

export type StaffPermissionsSheetProps = {
  open: boolean
  target: PermissionTarget
  /** Sends one PUT; the password or Google confirmation is added per attempt. */
  save: (body: PermissionsCommand & StepUpBody) => Promise<unknown>
  /** Re-reads the team and returns this person, or null when they are gone. */
  reload: () => Promise<PermissionTarget | null>
  onSaved: (snapshot: PermissionSnapshot) => void
  onClose: () => void
  onTaskStateChange?: (state: TeamTaskState) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

/**
 * Per-person permissions: one Switch per listed permission, grouped; rows
 * the owner may not change are disabled with the reason. Save sends one
 * PUT with every difference from the role default, the expected version and
 * the owner's password. A conflict re-reads the person and keeps the draft;
 * an unconfirmed save keeps the identical request for Try again.
 */
export function StaffPermissionsSheet({
  open,
  target,
  save,
  reload,
  onSaved,
  onClose,
  onTaskStateChange,
  returnFocusRef,
}: StaffPermissionsSheetProps) {
  const t = useT()
  const formId = useId()
  const [mountedEpoch] = useState(() => sessionRuntime.getSnapshot().epoch)
  const active = useRef(true)
  const isCurrent = useCallback(
    () => active.current && sessionRuntime.getSnapshot().epoch === mountedEpoch,
    [mountedEpoch]
  )
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const initial = useMemo(
    () =>
      readStaffPermissions(
        target.role,
        target.permissions,
        target.permissions_version
      ),
    [target]
  )
  const [base, setBase] = useState<PermissionSnapshot | null>(initial)
  const [draft, setDraft] = useState<Record<PermissionKey, boolean>>(() =>
    allowedOf(
      initial ?? {
        role: target.role,
        version: 1,
        entries: roleDefaults(target.role),
      }
    )
  )
  const withGoogle = useConfirmsWithGoogle()
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [blocked, setBlocked] = useState<"reload" | "gone" | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [rowErrors, setRowErrors] = useState<
    Partial<Record<PermissionKey, string>>
  >({})
  const [conflict, setConflict] = useState<ConflictReport | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [attempt, setAttempt] = useState<PermissionsCommand | null>(null)
  const attemptRef = useRef<PermissionsCommand | null>(null)
  const uncertain = useRef(false)
  const lock = useRef(false)

  const role = base?.role ?? target.role
  const editable = Boolean(base) && role !== "owner"
  const changes = base
    ? PERMISSIONS.filter(
        (definition) =>
          draft[definition.key] !== base.entries[definition.key].allowed
      ).length
    : 0
  const dirty = editable && (changes > 0 || password !== "")
  const locked = pending || refreshing || Boolean(attempt)
  const atDefaults = base
    ? PERMISSIONS.every((definition) => {
        const entry = base.entries[definition.key]
        return !entry.adjustable || draft[definition.key] === entry.default
      })
    : true

  const report = useCallback(
    (next: TeamTaskState) => {
      if (isCurrent()) onTaskStateChange?.(next)
    },
    [isCurrent, onTaskStateChange]
  )
  useEffect(() => {
    report({ dirty, locked: lock.current || uncertain.current })
  }, [dirty, locked, report])

  const loadLatest = useCallback(
    async (afterConflict: boolean) => {
      if (!isCurrent() || lock.current || !base) return
      lock.current = true
      setRefreshing(true)
      try {
        const fresh = await reload()
        if (!isCurrent()) return
        if (!fresh) {
          setBlocked("gone")
          setError(new Error(t("settings.team.permissions.personUnavailable")))
          return
        }
        const snapshot = readStaffPermissions(
          fresh.role,
          fresh.permissions,
          fresh.permissions_version
        )
        if (!snapshot)
          throw new Error(t("settings.team.permissions.loadFailed"))
        const roleChanged = snapshot.role !== base.role
        const changed = PERMISSIONS.filter(
          (definition) =>
            !roleChanged &&
            base.entries[definition.key].allowed !==
              snapshot.entries[definition.key].allowed
        ).map((definition) => ({
          key: definition.key,
          allowed: snapshot.entries[definition.key].allowed,
        }))
        setDraft((current) => {
          if (roleChanged) return allowedOf(snapshot)
          // Keep the owner's own edits; every row they did not touch, and
          // every row they cannot change, follows the server.
          const next = { ...current }
          for (const definition of PERMISSIONS) {
            const latest = snapshot.entries[definition.key]
            const edited =
              current[definition.key] !== base.entries[definition.key].allowed
            if (!latest.adjustable || !edited)
              next[definition.key] = latest.allowed
          }
          return next
        })
        setBase(snapshot)
        setBlocked(null)
        setError(null)
        setRowErrors({})
        setConflict(
          afterConflict || roleChanged ? { roleChanged, changed } : null
        )
      } catch (failure) {
        if (isCurrent()) {
          setBlocked("reload")
          setError(failure)
        }
      } finally {
        lock.current = false
        if (isCurrent()) setRefreshing(false)
      }
    },
    [base, isCurrent, reload, t]
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!isCurrent() || lock.current || blocked || !base || !editable) return
    let command = attemptRef.current
    if (!command) {
      if (changes === 0) {
        setError(new Error(t("settings.team.permissions.noChanges")))
        return
      }
      command = Object.freeze({
        overrides: Object.freeze(permissionOverrides(base, draft)),
        expected_permissions_version: base.version,
      })
    }
    lock.current = true
    setPending(true)
    setError(null)
    // Opens the Google window inside this submit when there is no password.
    let proof: StepUpProof
    try {
      proof = await stepUpProof(withGoogle, password)
    } catch (failure) {
      lock.current = false
      if (isCurrent()) {
        setPending(false)
        setError(stepUpFailure(failure, withGoogle, t))
      }
      return
    }
    if (!isCurrent()) {
      lock.current = false
      return
    }
    attemptRef.current = command
    setAttempt(command)
    setRowErrors({})
    setConflict(null)
    const sent = command
    let conflicted = false
    try {
      const result: unknown = await save({
        overrides: sent.overrides,
        expected_permissions_version: sent.expected_permissions_version,
        ...stepUpBody(proof),
      })
      if (!isCurrent()) return
      const confirmed = confirmedSnapshot(result, target, base.role, sent)
      if (!confirmed) throw new Error(t("settings.team.uncertainOutcome"))
      uncertain.current = false
      attemptRef.current = null
      setAttempt(null)
      setBase(confirmed)
      setDraft(allowedOf(confirmed))
      onSaved(confirmed)
    } catch (failure) {
      if (!isCurrent()) return
      if (
        failure instanceof ApiRequestError &&
        failure.status === 409 &&
        failure.code === "version_conflict"
      ) {
        // The server answers 200 when the stored set already equals this
        // request, so a conflict proves the stored set differs: read the
        // latest, even after an earlier unconfirmed attempt.
        uncertain.current = false
        attemptRef.current = null
        setAttempt(null)
        conflicted = true
      } else if (!uncertain.current && isDefiniteRejection(failure)) {
        attemptRef.current = null
        setAttempt(null)
        const fields = permissionFieldErrors(t, failure)
        setRowErrors(fields.rows)
        setError(
          fields.other.length > 0 || Object.keys(fields.rows).length === 0
            ? withGoogle
              ? stepUpFailure(failure, withGoogle, t)
              : failure
            : null
        )
        if (failure instanceof ApiRequestError && failure.status === 404)
          setBlocked("gone")
      } else {
        uncertain.current = true
        setError(failure)
      }
    } finally {
      lock.current = false
      if (isCurrent()) {
        setPending(false)
        setPassword("")
        setVisible(false)
      }
    }
    if (conflicted && isCurrent()) await loadLatest(true)
  }

  function requestClose() {
    if (!isCurrent() || lock.current || uncertain.current) return
    if (dirty) setDiscardOpen(true)
    else onClose()
  }

  const name = target.name
  const roleLabel = t(ROLE_LABELS[role])
  const title = t("settings.team.permissions.title")
  const formLabel = t("settings.team.permissions.formLabel", { name })

  return (
    <>
      <TeamTaskSheet
        open={open}
        title={title}
        description={t("settings.team.permissions.description")}
        locked={locked}
        onRequestClose={requestClose}
        returnFocusRef={returnFocusRef}
        size="lg"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={requestClose}
            >
              {t("settings.team.permissions.close")}
            </Button>
            {editable ? (
              <Button
                type="submit"
                form={formId}
                disabled={
                  pending ||
                  refreshing ||
                  Boolean(blocked) ||
                  (changes === 0 && !attempt)
                }
                aria-busy={pending || undefined}
              >
                {pending ? (
                  <>
                    <Spinner data-icon="inline-start" aria-hidden="true" />
                    {t("settings.team.permissions.saving")}
                  </>
                ) : attempt && error ? (
                  t("settings.team.change.tryAgain")
                ) : (
                  t("settings.team.permissions.save")
                )}
              </Button>
            ) : null}
          </div>
        }
      >
        <form
          id={formId}
          aria-label={formLabel}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-6"
        >
          <PersonSummary name={name} email={target.email} role={role} />
          {role === "owner" ? (
            <Alert>
              <AlertTitle>
                {t("settings.team.permissions.ownerTitle")}
              </AlertTitle>
              <AlertDescription>
                {t("settings.team.permissions.ownerDescription")}
              </AlertDescription>
            </Alert>
          ) : !base ? (
            <Alert>
              <AlertTitle>
                {t("settings.team.permissions.unavailableTitle")}
              </AlertTitle>
              <AlertDescription>
                {t("settings.team.permissions.unavailable", {
                  role: roleLabel,
                })}
              </AlertDescription>
            </Alert>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("settings.team.permissions.newSaleNote")}
            </p>
          )}
          {conflict ? (
            <Alert variant="warning" role="status">
              <AlertTitle>
                {t("settings.team.permissions.conflictTitle")}
              </AlertTitle>
              <AlertDescription>
                <p>
                  {conflict.roleChanged
                    ? t("settings.team.permissions.roleChanged", {
                        role: roleLabel,
                      })
                    : t("settings.team.permissions.conflict")}
                </p>
                {conflict.changed.length > 0 ? (
                  <ul className="mt-1 list-disc ps-4">
                    {conflict.changed.map((change) => (
                      <li key={change.key}>
                        {t(
                          change.allowed
                            ? "settings.team.permissions.conflictItemOn"
                            : "settings.team.permissions.conflictItemOff",
                          {
                            label: t(
                              PERMISSIONS.find(
                                (definition) => definition.key === change.key
                              )?.label ?? "settings.team.business.unknown"
                            ),
                          }
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {role === "owner" ? null : (
            <div className="flex flex-col gap-6">
              {PERMISSION_GROUPS.map((group) => (
                <SettingsGroup
                  key={group}
                  title={t(PERMISSION_GROUP_LABELS[group])}
                >
                  {PERMISSIONS.filter(
                    (definition) => definition.group === group
                  ).map((definition) => {
                    const entry =
                      base?.entries[definition.key] ??
                      roleDefaults(role)[definition.key]
                    const value = draft[definition.key]
                    const differs = editable && value !== entry.default
                    const reason = reasonFor(t, role, entry)
                    const rowDisabled = !editable || !entry.adjustable || locked
                    return (
                      <SettingsRow
                        key={definition.key}
                        inline
                        disabled={rowDisabled}
                        error={rowErrors[definition.key]}
                        label={
                          <span className="flex flex-wrap items-center gap-2">
                            {t(definition.label)}
                            {differs ? (
                              <Badge variant="outline" aria-hidden="true">
                                {t("settings.team.permissions.changed")}
                              </Badge>
                            ) : null}
                          </span>
                        }
                        description={t(definition.description)}
                        note={
                          reason || differs ? (
                            <>
                              {reason ? (
                                <span className="block">{reason}</span>
                              ) : null}
                              {differs ? (
                                <span className="block">
                                  {t(
                                    entry.default
                                      ? "settings.team.permissions.defaultOn"
                                      : "settings.team.permissions.defaultOff",
                                    { role: roleLabel }
                                  )}
                                </span>
                              ) : null}
                            </>
                          ) : undefined
                        }
                      >
                        {(control) => (
                          <Switch
                            {...control}
                            checked={value}
                            disabled={rowDisabled}
                            onCheckedChange={(checked) => {
                              if (
                                !isCurrent() ||
                                lock.current ||
                                attemptRef.current
                              )
                                return
                              setDraft((current) => ({
                                ...current,
                                [definition.key]: checked,
                              }))
                              setRowErrors((current) => {
                                if (!current[definition.key]) return current
                                const next = { ...current }
                                delete next[definition.key]
                                return next
                              })
                            }}
                          />
                        )}
                      </SettingsRow>
                    )
                  })}
                </SettingsGroup>
              ))}
            </div>
          )}
          {editable ? (
            <FieldGroup density="form-compact">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-sm text-muted-foreground">
                  {changes > 0
                    ? t(
                        changes === 1
                          ? "settings.team.permissions.unsavedOne"
                          : "settings.team.permissions.unsaved",
                        { count: changes }
                      )
                    : ""}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={locked || atDefaults}
                  onClick={() => {
                    if (
                      !isCurrent() ||
                      lock.current ||
                      attemptRef.current ||
                      !base
                    )
                      return
                    const next = allowedOf(base)
                    for (const definition of PERMISSIONS) {
                      const entry = base.entries[definition.key]
                      if (entry.adjustable) next[definition.key] = entry.default
                    }
                    setDraft(next)
                    setRowErrors({})
                  }}
                >
                  {t("settings.team.permissions.reset")}
                </Button>
              </div>
              {withGoogle ? (
                <GoogleStepUpNote />
              ) : (
                <Field>
                  <FieldLabel htmlFor={`${formId}-password`}>
                    {t("settings.team.change.currentPassword")}
                  </FieldLabel>
                  <AccountPasswordInput
                    id={`${formId}-password`}
                    autoComplete="current-password"
                    required
                    maxLength={256}
                    value={password}
                    disabled={pending || refreshing || Boolean(blocked)}
                    visible={visible}
                    onVisibilityChange={(next) => {
                      if (isCurrent() && !lock.current) setVisible(next)
                    }}
                    onChange={(event) => {
                      if (!isCurrent() || lock.current) return
                      setPassword(event.target.value)
                    }}
                  />
                </Field>
              )}
            </FieldGroup>
          ) : null}
          {error ? (
            <ErrorAlert
              error={error}
              title={t("settings.team.permissions.errorTitle")}
              onRetry={
                blocked === "reload" ? () => void loadLatest(false) : undefined
              }
              isRetrying={refreshing}
              retryLabel={t("settings.team.permissions.reload")}
            />
          ) : null}
          {attempt && error ? (
            <p role="status" className="text-sm">
              {t("settings.team.change.retryNote")}
            </p>
          ) : null}
        </form>
      </TeamTaskSheet>
      <TeamDiscardDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        onDiscard={() => {
          if (!isCurrent() || lock.current || uncertain.current) return
          setDiscardOpen(false)
          onClose()
        }}
      />
    </>
  )
}
