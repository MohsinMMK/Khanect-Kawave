import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useState, type FormEvent } from "react"

import { AccountPasswordInput } from "@/components/account-fields"

import { SettingsGroup } from "@/components/settings-rows"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { SectionTitle } from "@/components/workspace-heading"
import { useAuth } from "@/lib/auth"
import { stepUpBody } from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import {
  isPermissionKey,
  PERMISSION_GROUP_LABELS,
  PERMISSIONS,
} from "@/lib/permissions"
import { toast } from "@/lib/toast"

import { SectionHeader } from "./settings-chrome"
import {
  fetchJobPermissions,
  resetJobPermissions,
  saveJobPermissions,
  SETTINGS_DATA_KEYS,
  type JobPermissions,
} from "./settings-data-api"
import { errorMessage } from "./settings-model"
import { SettingsDataGate } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"
import { stepUpFailure } from "./step-up"

/** A capability's words: the app's own for a known one, else its key. */
function useCapabilityWords() {
  const t = useT()
  return (capability: string) => {
    if (isPermissionKey(capability)) {
      const known = PERMISSIONS.find((one) => one.key === capability)
      if (known)
        return {
          label: t(known.label),
          group: t(PERMISSION_GROUP_LABELS[known.group]),
        }
    }
    const words = capability.replaceAll("_", " ")
    return {
      label: words.charAt(0).toLocaleUpperCase() + words.slice(1),
      group: null,
    }
  }
}

function cellKey(job: string, capability: string) {
  return `${job}:${capability}`
}

/**
 * Granted to one person at a time on Team, never to a whole job
 * (docs/policies.md); the server leaves them out too.
 */
const PER_PERSON_ONLY: ReadonlySet<string> = new Set([
  "price_override",
  "backdate",
])

/**
 * Settings › Roles & permissions: what each job may do, as one matrix the
 * owner ticks, read from and saved to the server (BE-B job permissions).
 * The owner's own column never changes; Reset puts every job back to the
 * app's defaults. A job default changes what everyone in that job may do,
 * so, like a change for one person, it needs the owner's current password:
 * ticks gather as a draft that is saved together with the password, and
 * Reset asks for it too. A change made elsewhere meanwhile reloads the
 * matrix and keeps the draft on top of it.
 */
export function RolesSection() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const words = useCapabilityWords()
  const [confirmReset, setConfirmReset] = useState(false)
  const formId = useId()
  // The server lets only the owner change job defaults.
  const canEdit = user?.role === "owner"
  // Ticked cells not saved yet, by `cellKey`.
  const [draft, setDraft] = useState<ReadonlyMap<string, boolean>>(
    () => new Map()
  )
  const [password, setPassword] = useState("")
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [resetPassword, setResetPassword] = useState("")
  const [resetFailure, setResetFailure] = useState<string | null>(null)
  const [resetVisible, setResetVisible] = useState(false)
  const matrix = useQuery({
    queryKey: SETTINGS_DATA_KEYS.jobPermissions,
    queryFn: fetchJobPermissions,
    retry: settingsDataRetry,
  })

  function settle(next: JobPermissions) {
    queryClient.setQueryData(SETTINGS_DATA_KEYS.jobPermissions, next)
  }

  /** A refusal in plain words; a change made elsewhere reloads the matrix. */
  async function writeFailure(error: unknown): Promise<string> {
    if (error instanceof ApiRequestError && error.status === 409) {
      await matrix.refetch()
      return t("settings.states.changedElsewhere")
    }
    return errorMessage(stepUpFailure(error, false, t))
  }

  const save = useMutation({
    mutationFn: (proof: string) => {
      const latest = matrix.data!
      const grants: Record<string, Record<string, boolean>> = {}
      for (const [job, values] of Object.entries(latest.grants))
        grants[job] = { ...values }
      for (const [cell, allowed] of draft) {
        const [job, capability] = cell.split(":")
        grants[job] = { ...grants[job], [capability]: allowed }
      }
      return saveJobPermissions({
        grants,
        expected_version: latest.version,
        ...stepUpBody(proof),
      })
    },
    onSuccess: (next) => {
      settle(next)
      setDraft(new Map())
      setFailure(null)
      toast.success(t("settings.states.saved"))
    },
    onError: async (error) => setFailure(await writeFailure(error)),
    onSettled: () => {
      setPassword("")
      setPasswordVisible(false)
    },
  })

  const reset = useMutation({
    mutationFn: (proof: string) =>
      resetJobPermissions({
        expected_version: matrix.data!.version,
        ...stepUpBody(proof),
      }),
    onSuccess: (next) => {
      settle(next)
      setDraft(new Map())
      setConfirmReset(false)
      setResetFailure(null)
      toast.success(t("settings.roles.resetDone"))
    },
    onError: async (error) => setResetFailure(await writeFailure(error)),
    onSettled: () => {
      setResetPassword("")
      setResetVisible(false)
    },
  })
  const busy = save.isPending || reset.isPending

  function toggle(job: string, capability: string, allowed: boolean) {
    const cell = cellKey(job, capability)
    const saved = Boolean(matrix.data?.grants[job]?.[capability])
    setFailure(null)
    setDraft((current) => {
      const next = new Map(current)
      if (allowed === saved) next.delete(cell)
      else next.set(cell, allowed)
      return next
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || draft.size === 0 || password === "") return
    save.mutate(password)
  }

  const data = matrix.data
  // Capabilities grouped as the app groups them, unknown ones last.
  const groups = new Map<string, string[]>()
  for (const capability of data?.capabilities ?? []) {
    if (PER_PERSON_ONLY.has(capability)) continue
    const group = words(capability).group ?? t("settings.roles.otherGroup")
    groups.set(group, [...(groups.get(group) ?? []), capability])
  }

  return (
    <>
      <SectionHeader
        section="roles"
        title={t("settings.section.roles")}
        actions={
          canEdit && data ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmReset(true)}
            >
              {t("settings.roles.reset")}
            </Button>
          ) : null
        }
      />
      <SettingsDataGate
        isPending={matrix.isPending}
        error={matrix.error}
        onRetry={() => void matrix.refetch()}
        isRetrying={matrix.isFetching}
        rows={8}
      >
        {data ? (
          <SettingsGroup title={t("settings.roles.matrix")}>
            {/* The first column lines up with the rows of other groups. */}
            <div
              className="overflow-x-auto [&_tr>:first-child]:ps-4"
              data-flush
            >
              <Table aria-busy={busy || undefined}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-48">
                      {t("settings.roles.capability")}
                    </TableHead>
                    {data.jobs.map((job) => (
                      <TableHead key={job.job} className="text-center">
                        <span className="flex flex-col items-center">
                          <span dir="auto">{job.label}</span>
                          <span className="text-xs font-normal text-muted-foreground">
                            {job.member_count === 1
                              ? t("settings.roles.onePerson")
                              : t("settings.roles.people", {
                                  count: String(job.member_count),
                                })}
                          </span>
                        </span>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...groups.entries()].flatMap(([group, capabilities]) => [
                    <TableRow key={`group:${group}`}>
                      <TableCell colSpan={data.jobs.length + 1}>
                        <SectionTitle level={3} size="sm">
                          {group}
                        </SectionTitle>
                      </TableCell>
                    </TableRow>,
                    ...capabilities.map((capability) => {
                      const label = words(capability).label
                      return (
                        <TableRow key={capability}>
                          <TableCell className="whitespace-normal">
                            <span className="text-pretty">{label}</span>
                          </TableCell>
                          {data.jobs.map((job) => {
                            const owner = job.base_role === "owner"
                            const drafted = draft.get(
                              cellKey(job.job, capability)
                            )
                            return (
                              <TableCell key={job.job} className="text-center">
                                <Checkbox
                                  className="mx-auto"
                                  checked={
                                    owner ||
                                    (drafted ??
                                      Boolean(
                                        data.grants[job.job]?.[capability]
                                      ))
                                  }
                                  disabled={!canEdit || owner || busy}
                                  aria-label={t("settings.roles.cell", {
                                    job: job.label,
                                    capability: label,
                                  })}
                                  onCheckedChange={(checked) =>
                                    toggle(job.job, capability, checked)
                                  }
                                />
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      )
                    }),
                  ])}
                </TableBody>
              </Table>
            </div>
          </SettingsGroup>
        ) : null}
        {canEdit && draft.size > 0 ? (
          <form
            id={formId}
            onSubmit={submit}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            aria-label={t("settings.roles.saveTitle")}
          >
            <Field className="sm:max-w-80">
              <FieldLabel htmlFor={`${formId}-password`}>
                {t("settings.team.change.currentPassword")}
              </FieldLabel>
              <AccountPasswordInput
                id={`${formId}-password`}
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                disabled={busy}
                visible={passwordVisible}
                onVisibilityChange={setPasswordVisible}
                onChange={(event) => setPassword(event.target.value)}
              />
              {failure ? <FieldError>{failure}</FieldError> : null}
            </Field>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(new Map())
                  setFailure(null)
                  setPassword("")
                }}
              >
                {t("settings.roles.discard")}
              </Button>
              <Button
                type="submit"
                disabled={busy || password === ""}
                aria-busy={save.isPending || undefined}
              >
                {draft.size === 1
                  ? t("settings.roles.saveOne")
                  : t("settings.roles.saveMany", {
                      count: String(draft.size),
                    })}
              </Button>
            </div>
          </form>
        ) : null}
      </SettingsDataGate>
      <AlertDialog
        open={confirmReset}
        onOpenChange={(open) => {
          if (open || reset.isPending) return
          setConfirmReset(false)
          setResetPassword("")
          setResetFailure(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.roles.resetTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.roles.resetDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <form
            id={`${formId}-reset`}
            onSubmit={(event) => {
              event.preventDefault()
              if (!reset.isPending && resetPassword !== "")
                reset.mutate(resetPassword)
            }}
          >
            <Field>
              <FieldLabel htmlFor={`${formId}-reset-password`}>
                {t("settings.team.change.currentPassword")}
              </FieldLabel>
              <AccountPasswordInput
                id={`${formId}-reset-password`}
                autoComplete="current-password"
                required
                maxLength={256}
                value={resetPassword}
                disabled={reset.isPending}
                visible={resetVisible}
                onVisibilityChange={setResetVisible}
                onChange={(event) => setResetPassword(event.target.value)}
              />
              {resetFailure ? <FieldError>{resetFailure}</FieldError> : null}
            </Field>
          </form>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reset.isPending}>
              {t("settings.roles.keep")}
            </AlertDialogCancel>
            <Button
              type="submit"
              form={`${formId}-reset`}
              disabled={reset.isPending || resetPassword === ""}
              aria-busy={reset.isPending || undefined}
            >
              {t("settings.roles.reset")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
