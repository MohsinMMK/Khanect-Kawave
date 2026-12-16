import { useState, type ReactNode } from "react"
import {
  Alert02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Clock01Icon,
  File01Icon,
  Image01Icon,
  LinkSquare02Icon,
  Route01Icon,
  Search01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { ChatMessageText } from "@/components/chat/chat-message-text"
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Frame, FramePanel } from "@/components/ui/frame"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceLink,
  TraceTitle,
} from "@/components/ui/trace"
import { useT } from "@/lib/i18n/i18n"

import { PART_ICONS } from "./agent-part-icons"
import type {
  AgentAnswers,
  AgentAttachmentsPart,
  AgentConfirmationPart,
  AgentErrorPart,
  AgentPart,
  AgentPartHandlers,
  AgentPartIcon,
  AgentPlanPart,
  AgentPlanStep,
  AgentQuestion,
  AgentQuestionPart,
  AgentRecord,
  AgentRecordsPart,
  AgentSource,
  AgentSourcesPart,
  AgentSuggestion,
  AgentTable,
  AgentTracePart,
  AgentTraceStep,
} from "./agent-message-parts"
import { useAgentLink } from "./use-agent-move"

/**
 * Draws the parts of one message, in order, with shadcn's and coss's own chat
 * parts. It never draws HTML from a message, and a button shows only when its
 * handler is passed.
 */
export function AgentMessageParts({
  parts,
  mentions,
  ...handlers
}: {
  parts: readonly AgentPart[]
  /** The names this chat mentioned, shown as chips in text. */
  mentions?: readonly string[]
} & AgentPartHandlers) {
  return (
    <div
      data-slot="agent-message-parts"
      className="flex w-full min-w-0 flex-col gap-3"
    >
      {parts.map((part, index) => (
        // A message's parts only ever grow at the end or change in place.
        // oxlint-disable-next-line react/no-array-index-key -- see above.
        <PartView key={index} part={part} mentions={mentions} {...handlers} />
      ))}
    </div>
  )
}

function PartView({
  part,
  mentions,
  onAnswer,
  onConfirm,
  onErrorAction,
  onSuggestion,
  onDraftChange,
  onOpenPage,
}: {
  part: AgentPart
  mentions?: readonly string[]
} & AgentPartHandlers): ReactNode {
  switch (part.type) {
    case "text":
      return (
        <ChatMessageText
          text={part.text}
          mentions={mentions}
          streaming={part.streaming}
        />
      )
    case "trace":
      return <TracePart part={part} />
    case "plan":
      return <PlanPart part={part} />
    case "records":
      return (
        <RecordsPart
          part={part}
          onDraftChange={
            onDraftChange &&
            ((recordId, draft) => onDraftChange(part.id, recordId, draft))
          }
        />
      )
    case "question":
      return onAnswer ? (
        <QuestionPart
          key={part.id}
          part={part}
          onAnswer={(answers) => onAnswer(part.id, answers)}
        />
      ) : null
    case "confirmation":
      return (
        <ConfirmationPart
          part={part}
          onConfirm={
            onConfirm && ((confirmed) => onConfirm(part.id, confirmed))
          }
        />
      )
    case "attachments":
      return <AttachmentsPart part={part} />
    case "sources":
      return <SourcesPart part={part} onOpenPage={onOpenPage} />
    case "error":
      return (
        <ErrorPart
          part={part}
          onAction={
            onErrorAction && ((actionId) => onErrorAction(part.id, actionId))
          }
        />
      )
    case "suggestions":
      return onSuggestion ? (
        <SuggestionsPart
          suggestions={part.suggestions}
          onSuggestion={onSuggestion}
        />
      ) : null
  }
}

function TracePart({ part }: { part: AgentTracePart }) {
  const steps = part.steps.map((step) => (
    <TraceStep key={step.id} step={step} />
  ))
  if (!part.summary) return <Trace>{steps}</Trace>
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
            </TraceIcon>
            <TraceTitle>{part.summary}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <div className="flex flex-col gap-2">{steps}</div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function PartIcon({ name }: { name: AgentPartIcon }) {
  return <HugeiconsIcon icon={PART_ICONS[name]} aria-hidden="true" />
}

function TraceStep({ step }: { step: AgentTraceStep }) {
  const line = (
    <TraceLine status={step.state}>
      {step.state === "running" ? (
        <TraceIcon>
          <Spinner />
        </TraceIcon>
      ) : step.icon ? (
        <TraceIcon>
          <PartIcon name={step.icon} />
        </TraceIcon>
      ) : null}
      <TraceTitle>{step.title}</TraceTitle>
      {step.note ? <TraceDescription>{step.note}</TraceDescription> : null}
    </TraceLine>
  )
  if (!step.text && !step.table) return line
  return (
    <TraceCollapsible defaultOpen={step.open}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        {step.text ? <ChatMessageText text={step.text} /> : null}
        {step.table ? (
          <DetailTable label={step.title} table={step.table} />
        ) : null}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function DetailTable({ label, table }: { label: string; table: AgentTable }) {
  const last = table.columns.length - 1
  return (
    <Frame>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            {table.columns.map((column, index) => (
              <TableHead
                key={column}
                variant="records"
                numeric={index === last && index > 0}
                className="whitespace-normal"
              >
                {/* Its own line height, for a heading on two lines. */}
                <span className="text-sm">{column}</span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((row) => (
            <TableRow key={row.join("|")}>
              {table.columns.map((column, index) => (
                <TableCell
                  key={column}
                  variant={index === last && index > 0 ? "numeric" : "default"}
                  // An amount may break after its currency, never out of sight.
                  wrap
                >
                  <span className="text-foreground">{row[index]}</span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Frame>
  )
}

const PLAN_STATE_LABELS = {
  done: "agents.part.stepDone",
  running: "agents.part.stepRunning",
  waiting: "agents.part.stepWaiting",
} as const

function PlanStepIcon({ state }: { state: AgentPlanStep["state"] }) {
  if (state === "running") return <Spinner />
  return (
    <HugeiconsIcon
      icon={state === "done" ? CheckmarkCircle02Icon : CircleIcon}
      aria-hidden="true"
    />
  )
}

function PlanPart({ part }: { part: AgentPlanPart }) {
  const t = useT()
  const done = part.steps.filter((step) => step.state === "done").length
  const total = part.steps.length
  return (
    <Trace>
      <TraceCollapsible defaultOpen={part.open}>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <HugeiconsIcon
                icon={done === total ? CheckmarkCircle02Icon : Route01Icon}
                aria-hidden="true"
              />
            </TraceIcon>
            <TraceTitle>{part.title}</TraceTitle>
            <TraceDescription>
              {t("agents.part.planProgress", { done, total })}
            </TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <ol className="flex flex-col gap-2">
            {part.steps.map((step) => (
              <li key={step.id} data-state={step.state}>
                <TraceLine
                  status={
                    step.state === "waiting"
                      ? "pending"
                      : step.state === "running"
                        ? "running"
                        : undefined
                  }
                >
                  <TraceIcon>
                    <PlanStepIcon state={step.state} />
                  </TraceIcon>
                  <TraceTitle>{step.title}</TraceTitle>
                  <span className="sr-only">
                    {t(PLAN_STATE_LABELS[step.state])}
                  </span>
                </TraceLine>
              </li>
            ))}
          </ol>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function RecordsPart({
  part,
  onDraftChange,
}: {
  part: AgentRecordsPart
  onDraftChange?: (recordId: string, draft: string) => void
}) {
  return (
    <FramePanel variant="flush">
      <ul aria-label={part.label} className="divide-y">
        {part.records.map((record) => (
          <li key={record.id}>
            <RecordRow
              record={record}
              onDraftChange={
                onDraftChange && ((draft) => onDraftChange(record.id, draft))
              }
            />
          </li>
        ))}
      </ul>
    </FramePanel>
  )
}

function RecordRow({
  record,
  onDraftChange,
}: {
  record: AgentRecord
  onDraftChange?: (draft: string) => void
}) {
  const t = useT()
  const opens = record.draft !== undefined
  const inside = (
    <>
      {record.icon ? (
        <ItemMedia variant="icon">
          <PartIcon name={record.icon} />
        </ItemMedia>
      ) : null}
      {/* The amount goes under the words only when both do not fit. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <ItemContent className="min-w-40">
          <ItemTitle>{record.title}</ItemTitle>
          {record.description ? (
            <ItemDescription variant="multiline">
              {record.description}
            </ItemDescription>
          ) : null}
        </ItemContent>
        {record.amount ? (
          <span className="shrink-0 font-medium tabular-nums">
            {record.amount}
          </span>
        ) : null}
      </div>
      {opens ? (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-quick) ease-(--ease-standard) group-aria-expanded/item:rotate-90 rtl:rotate-180 rtl:group-aria-expanded/item:rotate-90"
        />
      ) : null}
    </>
  )
  if (!opens)
    return (
      <Item variant="list-row" size="row">
        {inside}
      </Item>
    )
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Item
            variant="list-row"
            size="row"
            interactive="button"
            render={<button type="button" />}
          />
        }
      >
        {inside}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-4 pb-4">
          {onDraftChange ? (
            <Textarea
              dir="auto"
              rows={4}
              value={record.draft}
              onChange={(event) => onDraftChange(event.target.value)}
              aria-label={t("agents.part.messageTo", { name: record.title })}
            />
          ) : (
            <ChatMessageText text={record.draft ?? ""} />
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The answer to a question is a choice's value or the person's own words. */
function readAnswers(
  form: HTMLFormElement,
  questions: readonly AgentQuestion[]
): AgentAnswers {
  const data = new FormData(form)
  return Object.fromEntries(
    questions.flatMap((question) => {
      const answer = data
        .getAll(question.name)
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .find(Boolean)
      return answer ? [[question.name, answer]] : []
    })
  )
}

function QuestionPart({
  part,
  onAnswer,
}: {
  part: AgentQuestionPart
  onAnswer: (answers: AgentAnswers) => void
}) {
  const t = useT()
  const [current, setCurrent] = useState(part.questions[0]?.name ?? "")
  const total = part.questions.length
  const position = part.questions.findIndex((item) => item.name === current) + 1
  const progress = t("agents.part.question", { current: position, total })
  return (
    <Questionnaire
      aria-label={t("agents.part.questions")}
      items={part.questions.map(({ name, required, choices }) => ({
        name,
        required,
        choices: choices.map(({ value }) => ({ value })),
      }))}
      item={current}
      onItemChange={setCurrent}
      shortcuts="letters"
      onSubmit={(event) => {
        event.preventDefault()
        onAnswer(readAnswers(event.currentTarget, part.questions))
      }}
    >
      <QuestionnaireProgress
        aria-label={t("agents.part.questions")}
        aria-valuetext={progress}
      >
        {progress}
      </QuestionnaireProgress>
      {part.questions.map((question) => (
        <QuestionnaireItem
          key={question.name}
          name={question.name}
          required={question.required}
        >
          <QuestionnaireTitle>{question.title}</QuestionnaireTitle>
          {question.description ? (
            <QuestionnaireDescription>
              {question.description}
            </QuestionnaireDescription>
          ) : null}
          <QuestionnaireChoices>
            {question.choices.map((choice) => (
              <QuestionnaireChoice key={choice.value} value={choice.value}>
                <span className="font-medium">{choice.label}</span>
                {choice.description ? (
                  <QuestionnaireChoiceDescription>
                    {choice.description}
                  </QuestionnaireChoiceDescription>
                ) : null}
              </QuestionnaireChoice>
            ))}
            {question.ownAnswer ? <OwnAnswerInput /> : null}
          </QuestionnaireChoices>
          <QuestionnaireError>
            {t("agents.part.answerNeeded")}
          </QuestionnaireError>
        </QuestionnaireItem>
      ))}
      <QuestionnaireActions>
        <QuestionnairePrevious variant="ghost">
          {t("agents.part.back")}
        </QuestionnairePrevious>
        <QuestionnaireSkip variant="ghost">
          {t("agents.part.skip")}
        </QuestionnaireSkip>
        <QuestionnaireNext>{t("agents.part.next")}</QuestionnaireNext>
        <QuestionnaireSubmit>{t("agents.part.answer")}</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  )
}

/**
 * An answer in the person's own words. While it is empty it follows the page,
 * so the hint starts on the right side in Arabic; typed words then set their
 * own direction.
 */
function OwnAnswerInput() {
  const t = useT()
  const [hasText, setHasText] = useState(false)
  return (
    <QuestionnaireInput
      aria-label={t("agents.part.ownAnswer")}
      placeholder={t("agents.part.ownAnswerHint")}
      dir={hasText ? "auto" : undefined}
      onChange={(event) => setHasText(event.target.value !== "")}
    />
  )
}

function ConfirmationPart({
  part,
  onConfirm,
}: {
  part: AgentConfirmationPart
  onConfirm?: (confirmed: boolean) => void
}) {
  return (
    <FramePanel variant="flush">
      <div role="group" aria-label={part.title} className="flex gap-3 p-4">
        {part.icon ? (
          <ItemMedia variant="icon" className="self-start">
            <PartIcon name={part.icon} />
          </ItemMedia>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <p dir="auto" className="text-sm font-medium">
              {part.title}
            </p>
            {part.text ? (
              <p dir="auto" className="text-sm text-muted-foreground">
                {part.text}
              </p>
            ) : null}
          </div>
          {part.details ? (
            <dl className="flex flex-col gap-1 text-sm">
              {part.details.map((detail) => (
                <div key={detail.label} className="flex gap-4">
                  <dt className="w-20 shrink-0 text-muted-foreground">
                    {detail.label}
                  </dt>
                  <dd
                    className={cn(
                      "min-w-0 flex-1 tabular-nums",
                      detail.total && "font-medium"
                    )}
                  >
                    <bdi>{detail.value}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {onConfirm ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onConfirm(false)}
              >
                {part.decline}
              </Button>
              <Button type="button" onClick={() => onConfirm(true)}>
                {part.confirm}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </FramePanel>
  )
}

function AttachmentsPart({ part }: { part: AgentAttachmentsPart }) {
  return (
    <AttachmentGroup>
      {part.files.map((file) => (
        <Attachment key={file.id}>
          <AttachmentMedia>
            <HugeiconsIcon
              icon={file.kind === "photo" ? Image01Icon : File01Icon}
              aria-hidden="true"
            />
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle>{file.name}</AttachmentTitle>
            <AttachmentDescription>{file.detail}</AttachmentDescription>
          </AttachmentContent>
        </Attachment>
      ))}
    </AttachmentGroup>
  )
}

function SourcesPart({
  part,
  onOpenPage,
}: {
  part: AgentSourcesPart
  onOpenPage?: () => void
}) {
  return (
    <Trace>
      <TraceCollapsible defaultOpen={part.open}>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <HugeiconsIcon icon={LinkSquare02Icon} aria-hidden="true" />
            </TraceIcon>
            <TraceTitle>{part.title}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <ul className="flex flex-col gap-2">
            {part.sources.map((source) => (
              <li key={source.id}>
                {source.link ? (
                  <SourceLink
                    source={source}
                    link={source.link}
                    onOpenPage={onOpenPage}
                  />
                ) : (
                  <SourceLine source={source} />
                )}
              </li>
            ))}
          </ul>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function SourceLink({
  source,
  link,
  onOpenPage,
}: {
  source: AgentSource
  link: NonNullable<AgentSource["link"]>
  onOpenPage?: () => void
}) {
  const follow = useAgentLink(onOpenPage)
  return (
    <TraceLink render={<Link {...link} onClick={follow} />}>
      <SourceLine source={source}>
        <TraceIcon>
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </TraceIcon>
      </SourceLine>
    </TraceLink>
  )
}

function SourceLine({
  source,
  children,
}: {
  source: AgentSource
  children?: ReactNode
}) {
  return (
    <TraceLine>
      {source.icon ? (
        <TraceIcon>
          <PartIcon name={source.icon} />
        </TraceIcon>
      ) : null}
      <TraceTitle>{source.label}</TraceTitle>
      {children}
    </TraceLine>
  )
}

const ERROR_ICONS = {
  stopped: Alert02Icon,
  waiting: Clock01Icon,
  off: SparklesIcon,
  unavailable: Alert02Icon,
} as const satisfies Record<NonNullable<AgentErrorPart["look"]>, unknown>

/** What stopped and what to do next, on a quiet grey block. */
function ErrorPart({
  part,
  onAction,
}: {
  part: AgentErrorPart
  onAction?: (actionId: string) => void
}) {
  const look = part.look ?? "stopped"
  return (
    <Item variant="muted" size="sm" data-slot="agent-error" data-look={look}>
      <ItemMedia variant="icon" className="self-start">
        <span
          // As tall as the title's line, so the icon sits beside it.
          className={cn(
            "flex h-5 items-center",
            look === "stopped" ? "text-destructive" : "text-muted-foreground"
          )}
        >
          <HugeiconsIcon icon={ERROR_ICONS[look]} aria-hidden="true" />
        </span>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <p dir="auto" className="text-sm font-medium">
          {part.title}
        </p>
        {part.detail ? (
          <p dir="auto" className="text-xs text-muted-foreground">
            {part.detail}
          </p>
        ) : null}
        {onAction && part.actions?.length ? (
          <div className="flex flex-wrap gap-2 pt-2">
            {part.actions.map((action, index) => (
              <Button
                key={action.id}
                type="button"
                variant={index === 0 ? "default" : "outline"}
                size="sm"
                onClick={() => onAction(action.id)}
              >
                {action.label}
              </Button>
            ))}
          </div>
        ) : null}
      </ItemContent>
    </Item>
  )
}

function SuggestionsPart({
  suggestions,
  onSuggestion,
}: {
  suggestions: readonly AgentSuggestion[]
  onSuggestion: (suggestion: AgentSuggestion) => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-2 pt-2">
      <p className="text-xs text-muted-foreground">
        {t("agents.part.whatNext")}
      </p>
      <AgentSuggestionList
        label={t("agents.part.whatNext")}
        suggestions={suggestions}
        onSuggestion={onSuggestion}
      />
    </div>
  )
}

/** Suggested messages as full rows: outlined after an answer, grey on the welcome. */
export function AgentSuggestionList({
  label,
  suggestions,
  onSuggestion,
  tone = "outline",
}: {
  label: string
  suggestions: readonly AgentSuggestion[]
  onSuggestion: (suggestion: AgentSuggestion) => void
  tone?: "outline" | "secondary"
}) {
  return (
    <ul aria-label={label} className="flex w-full flex-col gap-2">
      {suggestions.map((suggestion) => (
        <li key={suggestion.id}>
          <Button
            type="button"
            variant={tone}
            size="lg"
            className="h-auto min-h-10 w-full whitespace-normal md:min-h-9"
            onClick={() => onSuggestion(suggestion)}
          >
            {suggestion.icon ? <PartIcon name={suggestion.icon} /> : null}
            <span className="min-w-0 flex-1 py-2 text-start text-pretty">
              {suggestion.text}
            </span>
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              aria-hidden="true"
              className="rtl:rotate-180"
            />
          </Button>
        </li>
      ))}
    </ul>
  )
}
