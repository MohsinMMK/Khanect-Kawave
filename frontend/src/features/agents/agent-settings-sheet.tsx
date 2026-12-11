import { useId, useState } from "react"
import { Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"

import { FormSheet } from "@/components/form-sheet"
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
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  AgentAlwaysKnowField,
  AgentCanReadField,
  AgentColourField,
  AgentInstructionsField,
  AgentJobField,
  AgentModelSegments,
  AgentNameField,
  AgentToneField,
} from "./agent-fields"
import { AgentMark } from "./agent-mark"
import {
  archiveAgent,
  storeAgentsAnswer,
  updateAgent,
  type Agent,
  type AgentInput,
  type AgentsOverview,
} from "./agents-api"
import { agentInput, agentNameError } from "./agents-model"

/**
 * One agent's settings beside the Agents page: everything Create agent
 * asked, in one sheet, and Move to Trash. A save sends the version it was
 * opened at; if someone else saved first, their version is shown instead.
 */
export function AgentSettingsSheet({
  agent,
  onClose,
  agents,
}: {
  agent: Agent | null
  onClose: () => void
  agents: readonly Agent[]
}) {
  const t = useT()
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<AgentInput | null>(null)
  const [base, setBase] = useState<Agent | null>(null)
  const [checked, setChecked] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  // A newly opened agent starts the form again; closing keeps what was
  // shown, so the sheet does not empty while it slides away.
  const [opened, setOpened] = useState<Agent | null>(null)
  if (agent && agent !== opened) {
    setOpened(agent)
    setBase(agent)
    setDraft(agentInput(agent))
    setChecked(false)
  } else if (!agent && opened) {
    setOpened(null)
  }

  const save = useBusinessMutation({
    mutationFn: ({ from, input }: { from: Agent; input: AgentInput }) =>
      updateAgent(from, input),
    onSuccess: (saved) => {
      storeAgentsAnswer(queryClient, { agent: saved })
      toast.success(t("agents.sheet.saved", { name: saved.name }))
      onClose()
    },
    onError: async (error) => {
      if (!(error instanceof ApiRequestError) || error.status !== 409) return
      // Someone else saved first: show their version, keep the sheet open.
      await queryClient.refetchQueries({ queryKey: keys.agents, exact: true })
      const fresh = queryClient
        .getQueryData<AgentsOverview>(keys.agents)
        ?.agents.find((entry) => entry.id === base?.id)
      if (fresh) {
        setBase(fresh)
        setDraft(agentInput(fresh))
      }
      toast.info(t("agents.sheet.changed"))
    },
  })
  const archive = useBusinessMutation({
    mutationFn: (from: Agent) => archiveAgent(from),
    onSuccess: (_answer, from) => {
      void queryClient.invalidateQueries({ queryKey: keys.agents })
      toast.success(t("agents.sheet.archived", { name: from.name }))
      setConfirmArchive(false)
      onClose()
    },
    onError: () => toast.error(t("agents.sheet.failed")),
  })

  const nameError = draft ? agentNameError(draft.name, agents, base?.id) : null
  const readError =
    draft && draft.can_read.length === 0 ? "agents.create.readRequired" : null
  const dirty =
    Boolean(draft && base) &&
    JSON.stringify(draft) !== JSON.stringify(agentInput(base!))
  const pending = save.isPending || archive.isPending
  const change = (patch: Partial<AgentInput>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current))

  return (
    <>
      <FormSheet
        open={agent !== null}
        onOpenChange={(open) => (open ? null : onClose())}
        title={base?.name ?? ""}
        titleLeading={
          draft ? <AgentMark colour={draft.colour} size="drawer" /> : null
        }
        dirty={dirty}
        pending={pending}
        size="lg"
        form={{
          id: `${id}-form`,
          noValidate: true,
          onSubmit: (event) => {
            event.preventDefault()
            setChecked(true)
            if (!draft || !base || nameError || readError || pending) return
            save.mutate({
              from: base,
              input: {
                ...draft,
                name: draft.name.trim(),
                job: draft.job.trim(),
                instructions: draft.instructions.trim(),
                always_know: draft.always_know.trim(),
              },
            })
          },
        }}
        footer={(close) => (
          <>
            {base && !base.is_default ? (
              <Button
                type="button"
                variant="ghost"
                className="me-auto"
                disabled={pending}
                onClick={() => setConfirmArchive(true)}
              >
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                {t("agents.sheet.archive")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={close}
            >
              {t("agents.sheet.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !dirty}>
              {save.isPending
                ? t("agents.sheet.saving")
                : t("agents.sheet.save")}
            </Button>
          </>
        )}
      >
        {draft ? (
          <div className="flex flex-col gap-6">
            {save.isError &&
            !(
              save.error instanceof ApiRequestError && save.error.status === 409
            ) ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {t("agents.sheet.failed")}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={`${id}-on`}>{t("agents.field.on")}</Label>
              <Switch
                id={`${id}-on`}
                checked={draft.enabled}
                disabled={pending}
                onCheckedChange={(enabled) => change({ enabled })}
              />
            </div>
            <AgentNameField
              value={draft}
              onChange={change}
              disabled={pending}
              error={checked && nameError ? t(nameError) : null}
            />
            <AgentJobField value={draft} onChange={change} disabled={pending} />
            <AgentColourField
              value={draft}
              onChange={change}
              disabled={pending}
            />
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">
                {t("agents.field.model")}
              </span>
              <AgentModelSegments value={draft} onChange={change} />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">
                {t("agents.field.tone")}
              </span>
              <AgentToneField value={draft} onChange={change} />
            </div>
            <AgentInstructionsField
              value={draft}
              onChange={change}
              disabled={pending}
            />
            <AgentCanReadField
              value={draft}
              onChange={change}
              disabled={pending}
              error={checked && readError ? t(readError) : null}
            />
            <AgentAlwaysKnowField
              value={draft}
              onChange={change}
              disabled={pending}
            />
          </div>
        ) : null}
      </FormSheet>
      <AlertDialog
        open={confirmArchive}
        onOpenChange={(open) => {
          if (!archive.isPending) setConfirmArchive(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("agents.sheet.archiveTitle", { name: base?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.sheet.archiveText")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archive.isPending}>
              {t("agents.create.keep")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={archive.isPending}
              onClick={() => (base ? archive.mutate(base) : undefined)}
            >
              {t("agents.sheet.archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
