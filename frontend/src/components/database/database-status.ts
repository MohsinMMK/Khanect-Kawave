import {
  statusTone,
  type StatusKind,
  type StatusTone,
} from "@/lib/status-tones"

import type { DatabaseOption, DatabaseTone } from "./database-model"

/** A status dot's tone as a database chip's colour. */
const CHIP_TONE: Record<StatusTone, DatabaseTone> = {
  success: "success",
  warning: "warning",
  destructive: "destructive",
  primary: "info",
  muted: "secondary",
}

export function databaseTone(tone: StatusTone): DatabaseTone {
  return CHIP_TONE[tone]
}

/**
 * A record kind's statuses as database choices, coloured as their status
 * dots are, so a status reads the same in a cell, a filter and a board.
 */
export function statusOptions(
  kind: StatusKind,
  statuses: readonly string[],
  label: (status: string) => string
): DatabaseOption[] {
  return statuses.map((status) => ({
    value: status,
    label: label(status),
    tone: databaseTone(statusTone(kind, status)),
  }))
}
