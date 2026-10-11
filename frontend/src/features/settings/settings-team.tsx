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
  Add01Icon,
  Cancel01Icon,
  InformationCircleIcon,
  Key01Icon,
  MoreVerticalIcon,
  UserBlock01Icon,
  UserCheck01Icon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { useMemo, useRef, useState, type RefObject } from "react"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { StatusBadge } from "@/components/staff-status"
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
import { createUser, patchUser } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Role, UserRecord } from "@/lib/types"

import {
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import {
  errorMessage,
  passwordError,
  usernameError,
  type EditorStage,
  type RoleFilter,
  type StatusFilter,
} from "./settings-model"

export function TeamSection({
  canManage,
  currentRole,
  users,
}: {
  canManage: boolean
  currentRole?: Role
  users: UseQueryResult<UserRecord[], Error>
}) {
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [createUserSession, setCreateUserSession] = useState(0)
  const [accessUser, setAccessUser] = useState<UserRecord | null>(null)
  const filteredUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase()
    return (users.data ?? []).filter(
      (row) =>
        (!normalizedSearch ||
          row.username.toLocaleLowerCase().includes(normalizedSearch)) &&
        (roleFilter === "all" || row.role === roleFilter) &&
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

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="team-heading"
    >
      <SectionHeader
        id="team-heading"
        title="Team"
        description="Manage staff accounts and access."
        action={
          canManage ? (
            <Button
              type="button"
              onClick={() => {
                setCreateUserSession((session) => session + 1)
                setCreateOpen(true)
              }}
            >
              <HugeiconsIcon
                icon={Add01Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Add staff member
            </Button>
          ) : undefined
        }
      />
      {!canManage ? (
        <div className="flex flex-col gap-4">
          <SettingsPermissionNotice>
            Only the owner can list or manage staff accounts.
          </SettingsPermissionNotice>
          <AccessExplanation role={currentRole ?? "cashier"} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 @lg/settings:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @xl/settings:grid-cols-[minmax(0,1fr)_8.5rem_8.5rem_auto] @xl/settings:items-end">
            <Field className="col-span-2 @lg/settings:col-span-3 @xl/settings:col-span-1">
              <FieldLabel htmlFor="staff-search" className="sr-only">
                Search staff
              </FieldLabel>
              <SearchField
                id="staff-search"
                type="search"
                placeholder="Search staff…"
                value={search}
                onValueChange={setSearch}
                clearLabel="Clear staff search"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="staff-role" className="sr-only">
                Role
              </FieldLabel>
              <AppSelect
                id="staff-role"
                value={roleFilter}
                onChange={(value) => setRoleFilter(value as RoleFilter)}
                placeholder="Role"
                options={[
                  { value: "all", label: "All roles" },
                  { value: "owner", label: "Owner" },
                  { value: "accountant", label: "Accountant" },
                  { value: "cashier", label: "Cashier" },
                ]}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="staff-status" className="sr-only">
                Status
              </FieldLabel>
              <AppSelect
                id="staff-status"
                value={statusFilter}
                onChange={(value) => setStatusFilter(value as StatusFilter)}
                placeholder="Status"
                options={[
                  { value: "all", label: "All statuses" },
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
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
              Reset filters
            </Button>
          </div>
          <QueryGate
            isPending={users.isPending}
            error={users.error}
            errorTitle="Staff accounts are unavailable"
            recovery={errorMessage(users.error)}
            onRetry={() => void users.refetch()}
            isRetrying={users.isFetching}
          >
            <RecordPanel>
              <div className="flex items-center justify-between border-b px-3 py-2 text-sm text-muted-foreground">
                <p>
                  {filteredUsers.length} of {(users.data ?? []).length} staff
                  shown
                </p>
              </div>
              <RecordsTable
                density="compact-mobile"
                rows={filteredUsers}
                caption="Staff accounts"
                emptyTitle={
                  filtersActive ? "No matching staff" : "No staff members"
                }
                emptyDescription={
                  filtersActive
                    ? "Reset filters to show all staff accounts."
                    : "Create a cashier or accountant account."
                }
                emptyAction={
                  filtersActive ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={resetFilters}
                    >
                      Reset filters
                    </Button>
                  ) : (
                    <Button type="button" onClick={() => setCreateOpen(true)}>
                      Add staff member
                    </Button>
                  )
                }
                columns={[
                  {
                    id: "username",
                    header: "Username",
                    wrap: true,
                    cell: (row) => (
                      <div className="min-w-0">
                        <span
                          className="block font-medium break-all"
                          dir="auto"
                        >
                          {row.username}
                        </span>
                        <div className="mt-1 flex flex-wrap items-center gap-2 md:hidden">
                          <span className="text-xs text-muted-foreground capitalize">
                            {row.role}
                          </span>
                          <StatusBadge
                            value={row.is_active ? "active" : "inactive"}
                          />
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: "role",
                    header: "Role",
                    hideOnMobile: true,
                    cell: (row) =>
                      row.role.charAt(0).toUpperCase() + row.role.slice(1),
                  },
                  {
                    id: "status",
                    header: "Status",
                    kind: "status",
                    hideOnMobile: true,
                    cell: (row) => (
                      <StatusBadge
                        value={row.is_active ? "active" : "inactive"}
                      />
                    ),
                  },
                  {
                    id: "actions",
                    header: "Actions",
                    kind: "actions",
                    cell: (row) =>
                      row.role === "owner" ? (
                        <Badge variant="outline">Protected</Badge>
                      ) : (
                        <UserActions
                          row={row}
                          onViewAccess={() => setAccessUser(row)}
                        />
                      ),
                  },
                ]}
              />
            </RecordPanel>
          </QueryGate>
          <p
            dir="ltr"
            className="flex items-start gap-2 text-sm text-muted-foreground"
          >
            <HugeiconsIcon
              icon={InformationCircleIcon}
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            Owner account is protected. Resetting a password or disabling an
            account logs that staff member out everywhere.
          </p>
          {accessUser ? (
            <RecordPanel
              aria-label={"Access for " + accessUser.username}
              render={<section />}
              padding="default"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-heading text-lg font-semibold" dir="auto">
                    Access · {accessUser.username}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Current role: {accessUser.role}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close access details"
                  onClick={() => setAccessUser(null)}
                >
                  <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                </Button>
              </div>
              <div className="mt-4">
                <AccessExplanation role={accessUser.role} />
              </div>
            </RecordPanel>
          ) : null}
          <CreateUserSheet
            key={createUserSession}
            open={createOpen}
            onOpenChange={setCreateOpen}
          />
        </>
      )}
    </section>
  )
}

export function AccessExplanation({ role }: { role: Role }) {
  const lines =
    role === "owner"
      ? [
          "Can view every Settings section.",
          "Can edit Shop and Warranty terms.",
          "Can manage Invoices & quotes settings.",
          "Can create cashier/accountant accounts and manage non-owner staff.",
          "Cannot be disabled, and another owner cannot be created here.",
        ]
      : role === "accountant"
        ? [
            "Can manage invoice and quote settings, locations and warranty terms.",
            "Cannot change shop details, warranty defaults or manage the team.",
          ]
        : [
            "Can use Appearance and printer settings.",
            "Cannot change shop settings.",
          ]

  return (
    <ul className="grid gap-2 text-sm text-foreground/80">
      {lines.map((line) => (
        <li key={line} className="flex items-start gap-2">
          <span className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
          <span dir="ltr">{line}</span>
        </li>
      ))}
    </ul>
  )
}

export function UserActions({
  row,
  onViewAccess,
}: {
  row: UserRecord
  onViewAccess: () => void
}) {
  const businessAction = useBusinessAction()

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
        row.is_active ? "Staff member disabled" : "Staff member enabled"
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
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={"Actions for " + row.username}
            />
          }
        >
          <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onClick={onViewAccess}>
            <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
            View access
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setResetOpen(true)}>
            <HugeiconsIcon icon={Key01Icon} aria-hidden="true" />
            Reset password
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
            {row.is_active ? "Disable account" : "Enable account"}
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
              {row.is_active ? "Disable" : "Enable"} {row.username}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {row.is_active
                ? "This stops sign-in and logs them out now. You can enable the account later."
                : "This restores sign-in with the account’s current password."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {statusError ? (
            <p role="alert" className="text-sm text-destructive">
              {statusError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant={row.is_active ? "destructive" : "default"}
              disabled={statusPending}
              onClick={() => void changeStatus()}
            >
              {statusPending ? (
                <>
                  <Spinner data-icon="inline-start" /> Updating…
                </>
              ) : row.is_active ? (
                "Disable account"
              ) : (
                "Enable account"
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
          aria-label={visible ? "Hide password" : "Show password"}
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
          ? "Reset password · " + row.username
          : stage === "review"
            ? "Review password reset · " + row.username
            : "Password reset complete"
      }
      description={
        stage === "success"
          ? "They have been logged out."
          : "Step " + (stage === "edit" ? 1 : 2) + " of 2"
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
              Cancel
            </Button>
            <Button
              type="button"
              disabled={Boolean(passwordError(password))}
              onClick={() => {
                setStage("review")
                requestAnimationFrame(() => reviewHeadingRef.current?.focus())
              }}
            >
              Review reset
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
              Back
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
                  toast.success("Password reset. They have been logged out.")
                } catch (error) {
                  setRequestError(errorMessage(error))
                } finally {
                  setPending(false)
                }
              }}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Resetting…
                </>
              ) : (
                "Reset password"
              )}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        )
      }
    >
      {stage === "edit" ? (
        <Field>
          <FieldLabel htmlFor={"reset-" + row.id}>New password</FieldLabel>
          <PasswordInput
            id={"reset-" + row.id}
            value={password}
            onChange={(value) => {
              setPassword(value)
              setRequestError(null)
            }}
            inputRef={inputRef}
          />
          <FieldDescription>
            Use 12 to 200 characters. Resetting logs them out everywhere.
          </FieldDescription>
          <FieldError>{validationError}</FieldError>
        </Field>
      ) : stage === "review" ? (
        <div className="flex flex-col gap-4">
          <h3
            ref={reviewHeadingRef}
            tabIndex={-1}
            className="font-heading text-lg font-semibold outline-none"
          >
            Confirm password reset
          </h3>
          <RecordPanel
            render={<dl />}
            padding="default"
            spacing="compact"
            className="grid text-sm"
          >
            <div>
              <dt className="text-muted-foreground">Account</dt>
              <dd className="mt-1 font-medium" dir="auto">
                {row.username}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">New password</dt>
              <dd className="mt-1 font-medium">
                Hidden · meets the 12–200 character rule
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Sessions</dt>
              <dd className="mt-1 font-medium">Revoke after reset</dd>
            </div>
          </RecordPanel>
          {requestError ? (
            <ErrorAlert
              error={new Error(requestError)}
              title="Password was not reset"
            />
          ) : null}
        </div>
      ) : (
        <SuccessMessage
          title="Password reset complete"
          description={
            row.username + " must sign in again with the new password."
          }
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
  const businessAction = useBusinessAction()

  const [stage, setStage] = useState<EditorStage>("edit")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [role, setRole] = useState<"cashier" | "accountant">("cashier")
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
          ? "Add staff member"
          : stage === "review"
            ? "Review staff member"
            : "Staff member added"
      }
      description={
        stage === "success"
          ? "The account is active and ready for sign-in."
          : "Step " +
            (stage === "edit" ? 1 : 2) +
            " of 2 · " +
            (stage === "edit" ? "Account details" : "Confirm access")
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
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!valid}
              onClick={() => {
                setStage("review")
                requestAnimationFrame(() => reviewHeadingRef.current?.focus())
              }}
            >
              Review staff member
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
              Back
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
                      role,
                    })
                  )
                  void queryClient.invalidateQueries({ queryKey: keys.users })
                  setPassword("")
                  setStage("success")
                  toast.success("Staff member added")
                } catch (error) {
                  setRequestError(errorMessage(error))
                } finally {
                  setPending(false)
                }
              }}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Adding…
                </>
              ) : (
                "Add staff member"
              )}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        )
      }
    >
      {stage === "edit" ? (
        <FieldGroup density="comfortable">
          <Field>
            <FieldLabel htmlFor="new-user">Username</FieldLabel>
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
              3 to 32 letters, numbers, or underscores.
            </FieldDescription>
            <FieldError>{nameError}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="new-pass">Password</FieldLabel>
            <PasswordInput
              id="new-pass"
              value={password}
              onChange={(value) => {
                setPassword(value)
                setRequestError(null)
              }}
            />
            <FieldDescription>Use 12 to 200 characters.</FieldDescription>
            <FieldError>{passError}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="new-role">Role</FieldLabel>
            <AppSelect
              id="new-role"
              value={role}
              onChange={(value) => setRole(value as "cashier" | "accountant")}
              placeholder="Choose role"
              options={[
                { value: "cashier", label: "Cashier" },
                { value: "accountant", label: "Accountant" },
              ]}
            />
            <FieldDescription>
              Additional owner accounts cannot be created here.
            </FieldDescription>
          </Field>
        </FieldGroup>
      ) : stage === "review" ? (
        <div className="flex flex-col gap-4">
          <h3
            ref={reviewHeadingRef}
            tabIndex={-1}
            className="font-heading text-lg font-semibold outline-none"
          >
            Confirm the staff account
          </h3>
          <RecordPanel
            render={<dl />}
            padding="default"
            spacing="compact"
            className="grid text-sm"
          >
            <div>
              <dt className="text-muted-foreground">Username</dt>
              <dd className="mt-1 font-medium" dir="auto">
                {username.trim()}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Role</dt>
              <dd className="mt-1 font-medium capitalize">{role}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Password</dt>
              <dd className="mt-1 font-medium">
                Hidden · meets the 12–200 character rule
              </dd>
            </div>
          </RecordPanel>
          <AccessExplanation role={role} />
          {requestError ? (
            <ErrorAlert
              error={new Error(requestError)}
              title="Staff member was not added"
            />
          ) : null}
        </div>
      ) : (
        <SuccessMessage
          title="Staff member added"
          description={
            username.trim() +
            " can sign in with the new credentials. The password is not shown again."
          }
        />
      )}
    </FormSheet>
  )
}
