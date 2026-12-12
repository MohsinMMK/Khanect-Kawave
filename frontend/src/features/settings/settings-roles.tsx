import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { SettingsGroup } from "@/components/settings-rows"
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
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
 * app's defaults. Each tick saves at once with the version read, and a
 * change made elsewhere meanwhile reloads the matrix and says so.
 */
export function RolesSection() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const words = useCapabilityWords()
  const [confirmReset, setConfirmReset] = useState(false)
  const canEdit =
    user?.role === "owner" ||
    Boolean(user?.capabilities?.includes("member_manage"))
  const matrix = useQuery({
    queryKey: SETTINGS_DATA_KEYS.jobPermissions,
    queryFn: fetchJobPermissions,
    retry: settingsDataRetry,
  })

  function settle(next: JobPermissions) {
    queryClient.setQueryData(SETTINGS_DATA_KEYS.jobPermissions, next)
  }

  async function onWriteError(error: unknown) {
    if (error instanceof ApiRequestError && error.status === 409) {
      toast.error(t("settings.states.changedElsewhere"))
      await matrix.refetch()
      return
    }
    toast.error(errorMessage(error))
  }

  const reset = useMutation({
    mutationFn: () =>
      resetJobPermissions({ expected_version: matrix.data!.version }),
    onSuccess: (next) => {
      settle(next)
      setConfirmReset(false)
      toast.success(t("settings.roles.resetDone"))
    },
    onError: async (error) => {
      setConfirmReset(false)
      await onWriteError(error)
    },
  })
  // Ticks save at once, one after another: each reads the latest version, so
  // a quick second tick never overwrites the first. Only the ticked cell
  // waits; it shows the value being saved meanwhile.
  const [savingCells, setSavingCells] = useState<ReadonlyMap<string, boolean>>(
    () => new Map()
  )
  const queue = useRef<Promise<void>>(Promise.resolve())
  const busy = savingCells.size > 0 || reset.isPending

  function toggle(job: string, capability: string, allowed: boolean) {
    const cell = cellKey(job, capability)
    setSavingCells((current) => new Map(current).set(cell, allowed))
    // A failed step never stops the queue, so no later tick waits forever.
    queue.current = queue.current
      .catch(() => undefined)
      .then(async () => {
        const latest = queryClient.getQueryData<JobPermissions>(
          SETTINGS_DATA_KEYS.jobPermissions
        )
        try {
          if (!latest) return
          const next = await saveJobPermissions({
            grants: {
              ...latest.grants,
              [job]: { ...latest.grants[job], [capability]: allowed },
            },
            expected_version: latest.version,
          })
          settle(next)
          toast.success(t("settings.states.saved"))
        } catch (error) {
          await onWriteError(error)
        } finally {
          setSavingCells((current) => {
            const rest = new Map(current)
            rest.delete(cell)
            return rest
          })
        }
      })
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
                            const saving = savingCells.get(
                              cellKey(job.job, capability)
                            )
                            return (
                              <TableCell key={job.job} className="text-center">
                                <Checkbox
                                  className="mx-auto"
                                  checked={
                                    owner ||
                                    (saving ??
                                      Boolean(
                                        data.grants[job.job]?.[capability]
                                      ))
                                  }
                                  disabled={
                                    !canEdit ||
                                    owner ||
                                    saving !== undefined ||
                                    reset.isPending
                                  }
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
      </SettingsDataGate>
      <AlertDialog
        open={confirmReset}
        onOpenChange={(open) => {
          if (!open && !reset.isPending) setConfirmReset(false)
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
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reset.isPending}>
              {t("settings.roles.keep")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={reset.isPending}
              onClick={() => reset.mutate()}
            >
              {t("settings.roles.reset")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
