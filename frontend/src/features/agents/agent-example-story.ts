import type {
  AgentFile,
  AgentPart,
  AgentPlanStep,
  AgentRecord,
  AgentTraceStep,
} from "./agent-message-parts"
import type { ExampleWords } from "./agent-example-words"

/**
 * The example chat's story as plain data (development only): what each moment
 * shows, and the timed frames between them. `agent-example-chat.tsx` plays it.
 */

export type ExampleTurn = {
  id: string
  from: "person" | "agent"
  parts: readonly AgentPart[]
  sentAt?: string
  /** The person's message did not go. */
  failed?: boolean
  /** The whole job is done: copy, ask again and rating show. */
  finished?: boolean
}

export type ExampleChat = {
  turns: readonly ExampleTurn[]
  /** An answer is being written, so Stop shows and messages wait. */
  answering: boolean
  queued: string | null
  files: readonly AgentFile[]
  /** What the agent looks at. */
  context: string | null
  offline: boolean
}

/** The agent's message after `wait` milliseconds; it replaces the one before. */
export type ExampleFrame = {
  wait: number
  parts: readonly AgentPart[]
  finished?: boolean
}

export const EXAMPLE_MOMENTS = [
  { id: "live", label: "stateLive" },
  { id: "list", label: "stateList" },
  { id: "question", label: "stateQuestion" },
  { id: "ok", label: "stateOk" },
  { id: "mentions", label: "stateMentions" },
  { id: "files", label: "stateFiles" },
  { id: "fails", label: "stateFails" },
  { id: "done", label: "stateDone" },
] as const satisfies readonly { id: string; label: keyof ExampleWords }[]

export type ExampleMoment = (typeof EXAMPLE_MOMENTS)[number]["id"]

export const REMINDERS_PART = "reminders"
export const SEND_PART = "send"
export const BILL_PART = "bill"
export const EMAIL_ERROR_PART = "email"

const text = (words: string, streaming = false): AgentPart => ({
  type: "text",
  text: words,
  streaming,
})
const trace = (...steps: AgentTraceStep[]): AgentPart => ({
  type: "trace",
  steps,
})

function plan(
  w: ExampleWords,
  done: number,
  running: boolean,
  open: boolean
): AgentPart {
  const titles = [w.planFind, w.planCheck, w.planWrite, w.planWait]
  return {
    type: "plan",
    title: w.plan,
    open,
    steps: titles.map((title, index): AgentPlanStep => ({
      id: title,
      title,
      state:
        index < done
          ? "done"
          : running && index === done
            ? "running"
            : "waiting",
    })),
  }
}

const thought = (w: ExampleWords): AgentTraceStep => ({
  id: "thought",
  title: w.thought,
  icon: "thinking",
  text: w.thoughtText,
})
const readCustomers = (w: ExampleWords): AgentTraceStep => ({
  id: "customers",
  title: w.read,
  icon: "customers",
  text: w.readText,
})
const checkedInvoices = (w: ExampleWords): AgentTraceStep => ({
  id: "invoices",
  title: w.checked,
  note: w.checkedNote,
  icon: "invoice",
  table: {
    columns: [w.columnCustomer, w.columnOwed],
    rows: [
      [w.arjun, w.owedArjun],
      [w.amber, w.owedAmber],
      [w.adil, w.owedAdil],
    ],
  },
})
const lastPayments = (w: ExampleWords): AgentTraceStep => ({
  id: "payments",
  title: w.payments,
  icon: "payments",
  open: true,
  table: {
    columns: [w.columnCustomer, w.columnPaid, w.columnOwed],
    rows: [
      [w.adil, w.never, w.owedAdil],
      [w.arjun, w.paidArjun, w.owedArjun],
      [w.amber, w.paidAmber, w.owedAmber],
    ],
  },
})
const running = (id: string, title: string): AgentTraceStep => ({
  id,
  title,
  state: "running",
})

const question = (w: ExampleWords): AgentPart => ({
  type: "question",
  id: "tone",
  questions: [
    {
      name: "tone",
      title: w.toneTitle,
      description: w.toneText,
      ownAnswer: true,
      choices: [
        {
          value: w.toneFriendly,
          label: w.toneFriendly,
          description: w.toneFriendlyText,
        },
        { value: w.toneFirm, label: w.toneFirm, description: w.toneFirmText },
        {
          value: w.toneFinal,
          label: w.toneFinal,
          description: w.toneFinalText,
        },
      ],
    },
    {
      name: "amount",
      title: w.whenTitle,
      choices: [
        { value: w.whenAll, label: w.whenAll },
        { value: w.whenOldest, label: w.whenOldest },
      ],
    },
  ],
})

const reminders = (w: ExampleWords): readonly AgentRecord[] => [
  {
    id: "arjun",
    title: w.arjun,
    description: w.invoiceArjun,
    amount: w.owedArjun,
    icon: "email",
    draft: w.draftArjun,
  },
  {
    id: "amber",
    title: w.amber,
    description: w.invoiceAmber,
    amount: w.owedAmber,
    icon: "email",
    draft: w.draftAmber,
  },
  {
    id: "adil",
    title: w.adil,
    description: w.invoiceAdil,
    amount: w.owedAdil,
    icon: "email",
    draft: w.draftAdil,
  },
]

const readyParts = (w: ExampleWords): AgentPart[] => [
  plan(w, 3, false, false),
  text(w.ready),
  {
    type: "records",
    id: REMINDERS_PART,
    label: w.reminders,
    records: reminders(w),
  },
  {
    type: "confirmation",
    id: SEND_PART,
    title: w.sendTitle,
    text: w.sendText,
    icon: "email",
    confirm: w.sendYes,
    decline: w.sendNo,
  },
  {
    type: "sources",
    title: w.used,
    sources: ["KW-SI-00000016", "KW-SI-00000023", "KW-SI-00000024"].map(
      (number) => ({
        id: number,
        label: number,
        icon: "invoice",
        // The shop's own invoice list, searched for that number.
        link: { to: "/invoices", search: { q: number } },
      })
    ),
  },
]

const doneParts = (w: ExampleWords): AgentPart[] => [
  plan(w, 4, false, false),
  trace({ id: "sent", title: w.sent, icon: "email", text: w.sentText }),
  text(w.done),
  {
    type: "suggestions",
    suggestions: [
      { id: "sunday", text: w.nextSunday, icon: "time" },
      { id: "invoices", text: w.nextInvoices, icon: "invoice" },
      { id: "suppliers", text: w.nextSuppliers, icon: "payments" },
    ],
  },
]

const billParts = (w: ExampleWords): AgentPart[] => [
  trace({
    id: "read-bill",
    title: w.fileRead,
    icon: "file",
    text: w.fileReadText,
  }),
  text(w.fileAnswer),
  {
    type: "confirmation",
    id: BILL_PART,
    title: w.billTitle,
    icon: "supplier",
    details: [
      { label: w.billSupplier, value: w.billSupplierValue },
      { label: w.billDate, value: w.billDateValue },
      { label: w.billItems, value: "3" },
      { label: w.billTotal, value: w.billTotalValue, total: true },
    ],
    confirm: w.billYes,
    decline: w.billNo,
  },
]

const emailError = (w: ExampleWords): AgentPart => ({
  type: "error",
  id: EMAIL_ERROR_PART,
  title: w.failTitle,
  detail: w.failText,
  actions: [
    { id: "add", label: w.failAdd },
    { id: "again", label: w.failAgain },
  ],
})

/** A few words at a time; all at once for people who asked for less motion. */
function streamed(
  before: readonly AgentPart[],
  words: string,
  calm: boolean
): ExampleFrame[] {
  if (calm) return [{ wait: 400, parts: [...before, text(words)] }]
  const pieces = words.split(/(?<=\s)/)
  const frames: ExampleFrame[] = []
  for (let count = 2; count < pieces.length; count += 2)
    frames.push({
      wait: 90,
      parts: [...before, text(pieces.slice(0, count).join(""), true)],
    })
  return [...frames, { wait: 90, parts: [...before, text(words)] }]
}

/** The first answer: what it read, what it found, its list, two questions. */
export function chaseFrames(w: ExampleWords, calm: boolean): ExampleFrame[] {
  const read = trace(thought(w), readCustomers(w), checkedInvoices(w))
  const found = [read, text(w.found)]
  return [
    { wait: 300, parts: [trace(running("thought", w.thinking))] },
    {
      wait: 1600,
      parts: [trace(thought(w), running("customers", w.reading))],
    },
    {
      wait: 1000,
      parts: [
        trace(thought(w), readCustomers(w), running("invoices", w.checking)),
      ],
    },
    { wait: 1000, parts: [read] },
    ...streamed([read], w.found, calm),
    { wait: 500, parts: [...found, plan(w, 1, true, true)] },
    {
      wait: 1400,
      parts: [...found, plan(w, 2, false, true), trace(lastPayments(w))],
    },
    {
      wait: 1000,
      parts: [
        ...found,
        plan(w, 2, false, true),
        trace(lastPayments(w)),
        text(w.beforeQuestions),
        question(w),
      ],
    },
  ]
}

/** After the questions: the three drafts, one by one, then the OK. */
export function draftFrames(w: ExampleWords): ExampleFrame[] {
  const writing = (title: string): AgentPart[] => [
    plan(w, 2, true, false),
    trace(running("writing", title)),
  ]
  return [
    { wait: 300, parts: writing(w.writingArjun) },
    { wait: 1100, parts: writing(w.writingAmber) },
    { wait: 1100, parts: writing(w.writingAdil) },
    { wait: 1100, parts: readyParts(w) },
  ]
}

/** After the OK: the emails go, then what could come next. */
export function sendFrames(w: ExampleWords): ExampleFrame[] {
  return [
    {
      wait: 300,
      parts: [plan(w, 3, true, false), trace(running("sent", w.sending))],
    },
    { wait: 1600, parts: doneParts(w), finished: true },
  ]
}

/** Words the story does not know get one honest answer. */
export function plainFrames(w: ExampleWords, words: string): ExampleFrame[] {
  return [
    { wait: 300, parts: [trace(running("thought", w.thinking))] },
    { wait: 900, parts: [text(words)] },
  ]
}

/** Trying the email again fails the same way: the address is still missing. */
export function emailFrames(w: ExampleWords): ExampleFrame[] {
  return [
    { wait: 200, parts: [trace(running("email", w.failTrying))] },
    { wait: 1200, parts: [emailError(w)] },
  ]
}

/** The answer as it stands when the person stops it. */
export function stoppedParts(
  w: ExampleWords,
  parts: readonly AgentPart[]
): readonly AgentPart[] {
  const kept = parts.flatMap((part): AgentPart[] => {
    if (part.type === "text") return [{ ...part, streaming: false }]
    if (part.type === "plan")
      return [
        {
          ...part,
          steps: part.steps.map((step) =>
            step.state === "running" ? { ...step, state: "waiting" } : step
          ),
        },
      ]
    if (part.type !== "trace") return [part]
    const steps = part.steps.filter((step) => step.state !== "running")
    return steps.length > 0 ? [{ ...part, steps }] : []
  })
  return [...kept, text(w.stopped)]
}

export const EMPTY_EXAMPLE: ExampleChat = {
  turns: [],
  answering: false,
  queued: null,
  files: [],
  context: null,
  offline: false,
}

/** One moment of the story, exactly as it is drawn in the approved pictures. */
export function exampleMoment(
  moment: ExampleMoment,
  w: ExampleWords,
  now: string
): ExampleChat {
  const person = (
    id: string,
    parts: readonly AgentPart[],
    failed = false
  ): ExampleTurn => ({
    id,
    from: "person",
    parts,
    failed,
    ...(failed ? {} : { sentAt: now }),
  })
  const agent = (
    parts: readonly AgentPart[],
    finished = false,
    id = "answer"
  ): ExampleTurn => ({
    id,
    from: "agent",
    parts,
    finished,
    ...(finished ? { sentAt: now } : {}),
  })
  const chat: ExampleChat = { ...EMPTY_EXAMPLE, context: w.customers }
  switch (moment) {
    case "live":
      return {
        ...chat,
        answering: true,
        queued: w.queued,
        turns: [
          person("ask", [text(w.ask)]),
          agent([
            trace(thought(w), readCustomers(w), checkedInvoices(w)),
            text(w.foundPart, true),
          ]),
        ],
      }
    case "list":
      return {
        ...chat,
        answering: true,
        context: w.adil,
        turns: [
          person("ask", [text(w.ask)]),
          agent([
            text(w.foundShort),
            plan(w, 2, true, true),
            trace(lastPayments(w), running("writing", w.writingArjun)),
          ]),
        ],
      }
    case "question":
      return {
        ...chat,
        turns: [
          person("ask", [text(w.ask)]),
          agent([text(w.beforeQuestions), question(w)]),
        ],
      }
    case "ok":
      return {
        ...chat,
        turns: [person("tone", [text(w.answered)]), agent(readyParts(w))],
      }
    case "mentions":
      return {
        ...chat,
        turns: [
          person("ask", [text(w.mentionAsk)]),
          agent([
            trace({
              id: "sale",
              title: w.mentionRead,
              icon: "invoice",
              text: w.mentionReadText,
            }),
            text(w.mentionAnswer),
          ]),
        ],
      }
    case "files":
      return {
        ...chat,
        turns: [
          person("ask", [
            {
              type: "attachments",
              files: [
                {
                  id: "bill",
                  name: w.fileBill,
                  detail: w.fileBillText,
                  kind: "photo",
                },
              ],
            },
            text(w.fileAsk),
          ]),
          agent(billParts(w)),
        ],
        files: [
          {
            id: "list",
            name: w.fileList,
            detail: w.fileListText,
            kind: "file",
          },
          {
            id: "shelf",
            name: w.fileShelf,
            detail: w.fileAdding.replace("{percent}", "64"),
            kind: "photo",
            progress: 64,
          },
        ],
      }
    case "fails":
      return {
        ...chat,
        context: w.yousef,
        offline: true,
        turns: [
          person("ask", [text(w.failAsk)]),
          agent([emailError(w)]),
          person("next", [text(w.failNext)], true),
        ],
      }
    case "done":
      return {
        ...chat,
        turns: [person("yes", [text(w.saidYes)]), agent(doneParts(w), true)],
      }
  }
}
