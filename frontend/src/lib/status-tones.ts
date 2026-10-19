/** The tone of a status dot: the colour states the meaning, the word names it. */
export type StatusTone =
  | "success"
  | "warning"
  | "destructive"
  | "primary"
  | "muted"

/**
 * Each record kind's status colours, so one status reads the same on its
 * register, drawer, full page and badge. A status not listed is muted.
 */
const STATUS_TONES = {
  device: {
    available: "success",
    return_hold: "warning",
    in_transit: "primary",
    written_off: "destructive",
  },
  bill: {
    posted: "success",
    reversed: "destructive",
    voided: "destructive",
    void: "destructive",
  },
  order: { draft: "muted", confirmed: "primary", cancelled: "destructive" },
  receiving: {
    not_received: "muted",
    partially_received: "warning",
    fully_received: "success",
  },
  transfer: {
    draft: "muted",
    dispatched: "primary",
    partially_received: "warning",
    received: "success",
    closed: "success",
    cancelled: "muted",
  },
  claim: { open: "warning", noted: "primary", closed: "muted" },
} satisfies Record<string, Record<string, StatusTone>>

export type StatusKind = keyof typeof STATUS_TONES

/** The tone of one status of a record kind. */
export function statusTone(kind: StatusKind, status: string): StatusTone {
  const tones: Record<string, StatusTone> = STATUS_TONES[kind]
  return Object.hasOwn(tones, status) ? tones[status] : "muted"
}
