import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { SegmentedChoice } from "@/components/segmented-choice"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleIndicator,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Field, FieldError, FieldTitle } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import {
  AgentCanReadField,
  AgentInstructionsField,
  AgentModelSegments,
  AgentToneField,
} from "@/features/agents/agent-fields"
import { AgentMark } from "@/features/agents/agent-mark"
import {
  agentsQueryOptions,
  agentsUnavailable,
  clearAgentChats,
  agentChatsKey,
  saveAgentSettings,
  storeAgentsAnswer,
  updateAgent,
  type Agent,
  type AgentInput,
  type AgentSettings,
} from "@/features/agents/agents-api"
import {
  agentInput,
  listedAgents,
  MODEL_DETAILS,
  ROLE_PRESETS,
  rolePresetOf,
} from "@/features/agents/agents-model"
import { CreateAgentDialog } from "@/features/agents/create-agent-dialog"
import { useAgentsMessages } from "@/features/agents/use-agents-messages"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { useReportSettingsDirty } from "./settings-dirty"
import { SettingsNotAvailable, SettingsPageSkeleton } from "./settings-states"

/**
 * Settings › Agents (owner approval, 12 Dec 2026): each agent as a row with
 * its on/off switch and, opened, its model, tone, instructions and what it
 * reads; then Memory: how long chats stay, who may use agents, and Clear
 * chat history. People who cannot manage agents see the rows read-only.
 */
export function SettingsAgentsSection() {
  const ready = useAgentsMessages()
  const t = useT()
  const agents = useQuery(agentsQueryOptions())
  const [creating, setCreating] = useState(false)

  const header = (
    <SectionHeader
      section="agents"
      id="agents-heading"
      title={t("settings.section.agents")}
      primaryAction={
        agents.data?.can_manage
          ? {
              label: t("agents.settings.newAgent"),
              onClick: () => setCreating(true),
            }
          : null
      }
    />
  )
  if (!ready || agents.isPending) return <SettingsPageSkeleton />
  const unavailable = agentsUnavailable(agents.error)
  if (unavailable) {
    return (
      <section
        className="flex min-w-0 flex-col gap-6"
        aria-labelledby="agents-heading"
      >
        {header}
        {unavailable === "missing" ? (
          <SettingsNotAvailable
            title={t("agents.missing.title")}
            description={t("agents.missing.text")}
          />
        ) : (
          <SettingsPermissionNotice>
            {t("agents.denied.text")}
          </SettingsPermissionNotice>
        )}
      </section>
    )
  }
  if (agents.isError) {
    return (
      <section
        className="flex min-w-0 flex-col gap-6"
        aria-labelledby="agents-heading"
      >
        {header}
        <ErrorAlert
          error={agents.error}
          recovery={t("agents.failed")}
          onRetry={() => void agents.refetch()}
          isRetrying={agents.isFetching}
          retryLabel={t("agents.retry")}
        />
      </section>
    )
  }

  const overview = agents.data
  const canManage = overview.can_manage
  const list = listedAgents(overview)
  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="agents-heading"
    >
      {header}
      <SettingsGroup
        title={t("settings.agents.listTitle")}
        description={t("agents.settings.description")}
        note={canManage ? undefined : t("agents.settings.readOnly")}
      >
        <SettingsList>
          {list.map((agent) => (
            <AgentRow key={agent.id} agent={agent} canManage={canManage} />
          ))}
        </SettingsList>
      </SettingsGroup>
      <MemoryGroup settings={overview.settings} canManage={canManage} />
      {canManage ? (
        <CreateAgentDialog
          open={creating}
          onOpenChange={setCreating}
          agents={overview.agents}
          onCreated={() => undefined}
        />
      ) : null}
    </section>
  )
}

function AgentRow({ agent, canManage }: { agent: Agent; canManage: boolean }) {
  const t = useT()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // Unsaved edits live on the row, not in the details, so closing the row
  // or turning the agent on or off keeps them; only Save or Cancel ends them.
  const [edits, setEdits] = useState<Partial<AgentInput>>({})
  const stored = agentInput(agent)
  const draft: AgentInput = { ...stored, ...edits, enabled: agent.enabled }
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored)
  useReportSettingsDirty(`agent-${agent.id}`, canManage && dirty)
  const save = useBusinessMutation({
    mutationFn: (input: AgentInput) => updateAgent(agent, input),
    onSuccess: (next) => {
      storeAgentsAnswer(queryClient, { agent: next })
      setEdits({})
      toast.success(t("agents.settings.saved"))
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: keys.agents })
    },
  })
  const toggle = useBusinessMutation({
    mutationFn: (enabled: boolean) =>
      updateAgent(agent, { ...agentInput(agent), enabled }),
    onSuccess: (saved) => storeAgentsAnswer(queryClient, { agent: saved }),
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: keys.agents })
      toast.error(t("agents.settings.failed"))
    },
  })
  const summary = t(
    agent.is_default ? "agents.summaryDefault" : "agents.summary",
    {
      model: t(MODEL_DETAILS[agent.model].label),
      count: agent.can_read.length,
    }
  )
  return (
    // The list item is the collapsible itself, so the list's hairlines still
    // divide the rows; its own slot name wins over the collapsible's.
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={
        <SettingsListItem
          data-slot="settings-list-item"
          // A closed row opens from anywhere; an open one closes from its
          // chevron only, so a click among the fields never drops a draft.
          onActivate={open ? undefined : () => setOpen(true)}
          media={<AgentMark colour={agent.colour} size="drawer" />}
          title={
            <span className="flex items-center gap-2">
              {agent.name}
              {agent.enabled ? null : (
                <Badge variant="outline" size="sm">
                  {t("agents.off")}
                </Badge>
              )}
            </span>
          }
          description={summary}
          actions={
            <>
              <Switch
                aria-label={t("agents.settings.switch", { name: agent.name })}
                checked={agent.enabled}
                disabled={!canManage || toggle.isPending || save.isPending}
                onCheckedChange={(enabled) => toggle.mutate(enabled)}
              />
              <CollapsibleTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("agents.settings.details", {
                      name: agent.name,
                    })}
                  />
                }
              >
                <CollapsibleIndicator />
              </CollapsibleTrigger>
            </>
          }
          details={
            // Mounted only while open, so a closed row leaves no empty line.
            open ? (
              <CollapsiblePanel>
                <div className="pt-3">
                  <AgentDetails
                    draft={draft}
                    canManage={canManage}
                    dirty={dirty}
                    saving={save.isPending || toggle.isPending}
                    failed={save.isError}
                    onChange={(patch) =>
                      setEdits((current) => ({ ...current, ...patch }))
                    }
                    onCancel={() => {
                      setEdits({})
                      save.reset()
                    }}
                    onSave={() => save.mutate(draft)}
                  />
                </div>
              </CollapsiblePanel>
            ) : null
          }
        />
      }
    />
  )
}

/** Model, tone, instructions and what it reads, saved together. */
function AgentDetails({
  draft,
  canManage,
  dirty,
  saving,
  failed,
  onChange: change,
  onCancel,
  onSave,
}: {
  /** The saved agent with this row's unsaved edits over it. */
  draft: AgentInput
  canManage: boolean
  dirty: boolean
  saving: boolean
  failed: boolean
  onChange: (patch: Partial<AgentInput>) => void
  onCancel: () => void
  onSave: () => void
}) {
  const t = useT()
  const disabled = !canManage || saving
  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldTitle>{t("agents.field.model")}</FieldTitle>
        {canManage ? (
          <AgentModelSegments value={draft} onChange={change} />
        ) : (
          <span className="text-sm text-muted-foreground">
            {t(MODEL_DETAILS[draft.model].label)}
          </span>
        )}
      </Field>
      {canManage ? (
        <Field>
          <FieldTitle>{t("agents.field.tone")}</FieldTitle>
          <AgentToneField value={draft} onChange={change} />
        </Field>
      ) : null}
      <AgentInstructionsField
        value={draft}
        onChange={change}
        disabled={disabled}
      />
      <AgentCanReadField
        value={draft}
        onChange={change}
        disabled={disabled}
        error={
          draft.can_read.length === 0 ? t("agents.create.readRequired") : null
        }
      />
      {failed ? (
        <FieldError role="alert">{t("agents.settings.failed")}</FieldError>
      ) : null}
      {canManage ? (
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || saving}
            onClick={onCancel}
          >
            {t("agents.sheet.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!dirty || saving || draft.can_read.length === 0}
            onClick={onSave}
          >
            {t("agents.settings.save")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

const KEEP_OPTIONS = [
  { value: "30", key: "agents.settings.keep30" },
  { value: "90", key: "agents.settings.keep90" },
  { value: "forever", key: "agents.settings.keepForever" },
] as const

function MemoryGroup({
  settings,
  canManage,
}: {
  settings: AgentSettings
  canManage: boolean
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [confirmClear, setConfirmClear] = useState(false)
  const save = useBusinessMutation({
    mutationFn: (next: Omit<AgentSettings, "version">) =>
      saveAgentSettings(next, settings.version),
    onSuccess: (saved) => {
      storeAgentsAnswer(queryClient, { settings: saved })
      toast.success(t("agents.settings.saved"))
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: keys.agents })
      toast.error(t("agents.settings.failed"))
    },
  })
  const clear = useBusinessMutation({
    mutationFn: clearAgentChats,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentChatsKey() })
      toast.success(t("agents.settings.cleared"))
      setConfirmClear(false)
    },
    onError: () => toast.error(t("agents.settings.failed")),
  })
  const keepValue =
    settings.keep_days === null ? "forever" : String(settings.keep_days)
  const preset = rolePresetOf(settings.allowed_roles)
  const presetOptions = ROLE_PRESETS.map((entry) => ({
    value: entry.id,
    label: t(entry.label),
  }))
  if (preset === "custom") {
    presetOptions.push({
      value: "custom",
      label: t("agents.settings.whoCustom"),
    })
  }
  const disabled = !canManage || save.isPending
  return (
    <SettingsGroup
      title={t("agents.settings.memory")}
      description={t("agents.settings.memoryText")}
    >
      <SettingsRow label={t("agents.settings.keep")}>
        {canManage ? (
          <div className="flex @md/field-group:justify-end">
            <SegmentedChoice
              label={t("agents.settings.keep")}
              value={keepValue}
              options={KEEP_OPTIONS.map((option) => ({
                value: option.value,
                text: t(option.key),
              }))}
              onValueChange={(value) =>
                save.mutate({
                  keep_days:
                    value === "forever" ? null : (Number(value) as 30 | 90),
                  allowed_roles: settings.allowed_roles,
                })
              }
            />
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">
            {t(KEEP_OPTIONS.find((option) => option.value === keepValue)!.key)}
          </span>
        )}
      </SettingsRow>
      <SettingsRow
        label={t("agents.settings.who")}
        htmlFor="agent-settings-who"
        control="compact"
      >
        <AppSelect
          id="agent-settings-who"
          value={preset}
          disabled={disabled}
          placeholder={t("agents.settings.whoCustom")}
          options={presetOptions}
          onChange={(value) => {
            const chosen = ROLE_PRESETS.find((entry) => entry.id === value)
            if (!chosen) return
            save.mutate({
              keep_days: settings.keep_days,
              allowed_roles: [...chosen.roles],
            })
          }}
        />
      </SettingsRow>
      {canManage ? (
        <SettingsRow
          label={t("agents.settings.clear")}
          description={t("agents.settings.clearText")}
          inline
        >
          <Button
            type="button"
            variant="destructive-outline"
            onClick={() => setConfirmClear(true)}
          >
            {t("agents.settings.clearButton")}
          </Button>
        </SettingsRow>
      ) : null}
      <AlertDialog
        open={confirmClear}
        onOpenChange={(open) => {
          if (!clear.isPending) setConfirmClear(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("agents.settings.clearTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.settings.clearConfirmText")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clear.isPending}>
              {t("agents.sheet.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={clear.isPending}
              onClick={() => clear.mutate()}
            >
              {t("agents.settings.clearConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsGroup>
  )
}
