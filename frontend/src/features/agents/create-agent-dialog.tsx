import { useState, type FormEvent } from "react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"

import { DiscardChangesDialog } from "@/components/leave-guard-dialog"
import { StepSegments } from "@/components/step-segments"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldLegend, FieldSet } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  AgentAlwaysKnowField,
  AgentCanReadField,
  AgentColourField,
  AgentInstructionsField,
  AgentJobField,
  AgentModelChoices,
  AgentNameField,
  AgentToneField,
} from "./agent-fields"
import { AgentMark } from "./agent-mark"
import {
  createAgent,
  storeAgentsAnswer,
  type Agent,
  type AgentInput,
} from "./agents-api"
import { agentNameError, EMPTY_AGENT, TONE_LABELS } from "./agents-model"

/**
 * Create agent's five steps (owner approval, 12 Dec 2026; the one stepped
 * dialog besides the checkout, DESIGN.md): 1 name, job and colour; 2 what it
 * does (instructions); 3 model; 4 what it reads and always knows; 5 tone.
 */
const STEPS = [1, 2, 3, 4, 5] as const
type Step = (typeof STEPS)[number]

const STEP_TEXT: Record<
  Step,
  { title: MessageKey; text: MessageKey; short: MessageKey }
> = {
  1: {
    title: "agents.create.step1.title",
    text: "agents.create.step1.text",
    short: "agents.create.step1.short",
  },
  2: {
    title: "agents.create.step2.title",
    text: "agents.create.step2.text",
    short: "agents.create.step2.short",
  },
  3: {
    title: "agents.create.step3.title",
    text: "agents.create.step3.text",
    short: "agents.create.step3.short",
  },
  4: {
    title: "agents.create.step4.title",
    text: "agents.create.step4.text",
    short: "agents.create.step4.short",
  },
  5: {
    title: "agents.create.step5.title",
    text: "agents.create.step5.text",
    short: "agents.create.step5.short",
  },
}

export function CreateAgentDialog({
  open,
  onOpenChange,
  agents,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Every agent, archived too, so a name is never reused. */
  agents: readonly Agent[]
  onCreated: (agent: Agent) => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [step, setStep] = useState<Step>(1)
  const [draft, setDraft] = useState<AgentInput>(EMPTY_AGENT)
  const [checked, setChecked] = useState<ReadonlySet<Step>>(new Set())
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const create = useBusinessMutation({
    mutationFn: (input: AgentInput) => createAgent(input),
    onSuccess: (agent) => {
      storeAgentsAnswer(queryClient, { agent })
      toast.success(t("agents.create.created", { name: agent.name }))
      onOpenChange(false)
      onCreated(agent)
    },
  })

  const nameError = agentNameError(draft.name, agents)
  const readError =
    draft.can_read.length === 0 ? "agents.create.readRequired" : null
  const stepError = (at: Step): MessageKey | null =>
    at === 1 ? nameError : at === 4 ? readError : null
  const shown = (at: Step, error: MessageKey | null) =>
    checked.has(at) && error ? t(error) : null

  const dirty =
    draft.name.trim() !== "" ||
    draft.job.trim() !== "" ||
    draft.instructions.trim() !== "" ||
    draft.always_know.trim() !== ""
  const change = (patch: Partial<AgentInput>) =>
    setDraft((current) => ({ ...current, ...patch }))
  const requestClose = () => {
    if (create.isPending) return
    if (dirty) setConfirmDiscard(true)
    else onOpenChange(false)
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (create.isPending) return
    setChecked((current) => new Set(current).add(step))
    if (stepError(step)) return
    if (step < 5) {
      setStep((step + 1) as Step)
      return
    }
    const firstWrong = STEPS.find((at) => stepError(at))
    if (firstWrong) {
      setStep(firstWrong)
      return
    }
    create.mutate({
      ...draft,
      name: draft.name.trim(),
      job: draft.job.trim(),
      instructions: draft.instructions.trim(),
      always_know: draft.always_know.trim(),
    })
  }

  const nextLabel =
    step < 5
      ? t("agents.create.next", {
          step: t(STEP_TEXT[(step + 1) as Step].short),
        })
      : t("agents.create.finish")

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}
        onOpenChangeComplete={(isOpen) => {
          if (isOpen) return
          setStep(1)
          setDraft(EMPTY_AGENT)
          setChecked(new Set())
          create.reset()
        }}
      >
        <DialogContent
          variant="workspace"
          showCloseButton={false}
          className="sm:h-[min(36rem,calc(100dvh-2rem))] sm:max-w-[min(56rem,calc(100vw-3rem))]"
        >
          <div className="flex min-h-0 flex-1">
            <form
              noValidate
              onSubmit={submit}
              className="flex min-w-0 flex-1 flex-col"
            >
              <DialogHeader variant="workspace">
                <div className="flex items-center gap-3">
                  {/* The step's own heading below is what people read; the
                      dialog's name stays for screen readers. */}
                  <DialogTitle variant="workspace" className="sr-only">
                    {t("agents.create.title")}
                  </DialogTitle>
                  <StepSegments
                    className="min-w-0 flex-1"
                    label={t("agents.create.steps")}
                    count={STEPS.length}
                    current={step}
                    text={t("agents.create.stepOf", {
                      step,
                      count: STEPS.length,
                    })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("agents.create.close")}
                    onClick={requestClose}
                  >
                    <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                  </Button>
                </div>
              </DialogHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6">
                <div className="flex flex-col gap-1">
                  <SectionTitle level={3}>
                    {t(STEP_TEXT[step].title)}
                  </SectionTitle>
                  <p className="text-sm text-muted-foreground">
                    {t(STEP_TEXT[step].text)}
                  </p>
                </div>
                <StepFields
                  step={step}
                  draft={draft}
                  change={change}
                  disabled={create.isPending}
                  nameError={shown(1, nameError)}
                  readError={shown(4, readError)}
                />
                {create.isError ? (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {t("agents.create.failed")}
                    </AlertDescription>
                  </Alert>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2 border-t px-4 py-3 sm:px-6">
                {step > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={create.isPending}
                    onClick={() => setStep((step - 1) as Step)}
                  >
                    {t("agents.create.back")}
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  className="ms-auto"
                  disabled={create.isPending}
                >
                  {create.isPending ? (
                    <>
                      <Spinner aria-hidden="true" />
                      {t("agents.create.saving")}
                    </>
                  ) : (
                    nextLabel
                  )}
                </Button>
              </div>
            </form>
            <AgentPreview draft={draft} />
          </div>
        </DialogContent>
      </Dialog>
      <DiscardChangesDialog
        open={confirmDiscard}
        description={t("agents.create.discardText")}
        onKeepEditing={() => setConfirmDiscard(false)}
        onDiscard={() => {
          setConfirmDiscard(false)
          onOpenChange(false)
        }}
      />
    </>
  )
}

function StepFields({
  step,
  draft,
  change,
  disabled,
  nameError,
  readError,
}: {
  step: Step
  draft: AgentInput
  change: (patch: Partial<AgentInput>) => void
  disabled: boolean
  nameError: string | null
  readError: string | null
}) {
  const t = useT()
  const props = { value: draft, onChange: change, disabled }
  switch (step) {
    case 1:
      return (
        <div className="flex flex-col gap-4">
          <AgentNameField {...props} error={nameError} autoFocus />
          <AgentJobField {...props} />
          <AgentColourField {...props} />
        </div>
      )
    case 2:
      return <AgentInstructionsField {...props} autoFocus />
    case 3:
      return <AgentModelChoices {...props} />
    case 4:
      return (
        <div className="flex flex-col gap-4">
          <AgentCanReadField {...props} error={readError} />
          <AgentAlwaysKnowField {...props} />
        </div>
      )
    case 5:
      return (
        <FieldSet density="compact">
          <FieldLegend variant="label">{t("agents.field.tone")}</FieldLegend>
          <AgentToneField {...props} />
        </FieldSet>
      )
  }
}

/** The agent as its tab and greeting will show it; hidden on phones. */
function AgentPreview({ draft }: { draft: AgentInput }) {
  const t = useT()
  const name = draft.name.trim()
  return (
    <aside
      aria-label={t("agents.create.preview")}
      className="hidden w-80 shrink-0 flex-col items-center justify-center gap-3 border-s bg-muted p-6 text-center md:flex"
    >
      <AgentMark colour={draft.colour} size="hero" />
      <SectionTitle level={3} className="break-words">
        {name || t("agents.create.previewName")}
      </SectionTitle>
      {draft.job.trim() ? (
        <p className="text-sm break-words text-muted-foreground">
          {draft.job.trim()}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {draft.can_read.length === 0
          ? t("agents.create.previewReadsNone")
          : draft.can_read.length === 1
            ? t("agents.create.previewReadsOne")
            : t("agents.create.previewReads", { count: draft.can_read.length })}
        {" · "}
        {t("agents.create.previewTone", { tone: t(TONE_LABELS[draft.tone]) })}
      </p>
    </aside>
  )
}
