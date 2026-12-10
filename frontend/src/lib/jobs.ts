import type { MessageKey } from "@/lib/i18n/i18n"
import type { BusinessRole } from "@/lib/business-access"
import type { Job, Role } from "@/lib/types"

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

/**
 * The jobs a shop can give: Waiter and Kitchen need table service, unless
 * the person already has one.
 */
export function jobChoices(tableService: boolean, current?: Job): Job[] {
  return JOBS.filter(
    (job) =>
      tableService || (job !== "waiter" && job !== "kitchen") || job === current
  )
}

/** Whether this person works only in the kitchen, with no other screen. */
export function kitchenOnly(
  person: { role: Role; job?: unknown } | null | undefined
): boolean {
  return Boolean(person) && person?.job === "kitchen"
}

/** The pages a kitchen person may open besides the ones without a shell. */
export function kitchenMayOpen(pathname: string): boolean {
  return /^\/(kitchen|settings)(\/|$)/.test(pathname)
}
