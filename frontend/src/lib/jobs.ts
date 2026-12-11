import type { MessageKey } from "@/lib/i18n/i18n"
import type { BusinessRole } from "@/lib/business-access"
import type { Job, RetailCapabilities, Role } from "@/lib/types"

/**
 * A person's job (owner decision, 11 Dec 2026): what they start with on top
 * of their role, and where they land. Screens call it their role. A role's
 * own job has the role's name, so a role is also a job.
 */
const JOB_FACTS: Readonly<
  Record<Job, { role: Role; label: MessageKey; description: MessageKey }>
> = {
  owner: {
    role: "owner",
    label: "shell.role.owner",
    description: "settings.team.role.owner.description",
  },
  manager: {
    role: "accountant",
    label: "shell.role.manager",
    description: "settings.team.role.manager.description",
  },
  accountant: {
    role: "accountant",
    label: "shell.role.accountant",
    description: "settings.team.role.accountant.description",
  },
  cashier: {
    role: "cashier",
    label: "shell.role.cashier",
    description: "settings.team.role.cashier.description",
  },
  waiter: {
    role: "cashier",
    label: "shell.role.waiter",
    description: "settings.team.role.waiter.description",
  },
  kitchen: {
    role: "cashier",
    label: "shell.role.kitchen",
    description: "settings.team.role.kitchen.description",
  },
  housekeeping: {
    role: "cashier",
    label: "shell.role.housekeeping",
    description: "settings.team.role.housekeeping.description",
  },
}

/** Every job, highest access first. */
export const JOBS = Object.keys(JOB_FACTS) as readonly Job[]

export function isJob(value: unknown): value is Job {
  return typeof value === "string" && Object.hasOwn(JOB_FACTS, value)
}

/** The role that holds this job's access. */
export function jobRole(job: Job): Role {
  return JOB_FACTS[job].role
}

/** The shop membership role that holds this job's access. */
export function jobBusinessRole(job: Job): BusinessRole {
  const role = jobRole(job)
  return role === "owner" ? "admin" : role
}

export function jobLabel(job: Job): MessageKey {
  return JOB_FACTS[job].label
}

export function jobDescription(job: Job): MessageKey {
  return JOB_FACTS[job].description
}

/**
 * A person's job. Older servers send only a role, whose own job it then is;
 * a managed admin is the Owner.
 */
export function jobOf(person: {
  role: Role | BusinessRole
  job?: unknown
}): Job {
  if (isJob(person.job)) return person.job
  return person.role === "admin" ? "owner" : person.role
}

/** The shop feature a job is for; the other jobs suit every shop. */
const JOB_FEATURES: Partial<Record<Job, keyof RetailCapabilities>> = {
  waiter: "table_service",
  kitchen: "table_service",
  housekeeping: "rooms",
}

/**
 * The jobs a shop can give: a job for a feature needs it on, unless the
 * person already has that job.
 */
export function jobChoices(features: RetailCapabilities, current?: Job): Job[] {
  return JOBS.filter((job) => {
    const feature = JOB_FEATURES[job]
    return !feature || features[feature] || job === current
  })
}

/** The one page each of these jobs works on, besides Settings. */
const ONLY_PAGES = {
  kitchen: "/kitchen",
  housekeeping: "/housekeeping",
} as const satisfies Partial<Record<Job, string>>

type OnlyPage = (typeof ONLY_PAGES)[keyof typeof ONLY_PAGES]

/** The page a job keeps to, or undefined for a job with the whole shop. */
export function onlyPage(job: unknown): OnlyPage | undefined {
  return typeof job === "string" && Object.hasOwn(ONLY_PAGES, job)
    ? ONLY_PAGES[job as keyof typeof ONLY_PAGES]
    : undefined
}

/** The pages a job with one page may open besides the ones without a shell. */
export function onlyPageAllows(page: OnlyPage, pathname: string): boolean {
  return [page, "/settings"].some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  )
}
