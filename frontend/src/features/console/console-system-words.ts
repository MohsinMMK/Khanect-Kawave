import type { MessageKey } from "@/lib/i18n/i18n"

import type {
  ConsoleBackupState,
  ConsoleCredentialLevel,
  ConsoleMailMode,
} from "./console-api"

export const MAIL_MODE_KEYS = {
  resend: "console.mail.resend",
  local: "console.mail.local",
  off: "console.mail.off",
} as const satisfies Record<ConsoleMailMode, MessageKey>

export const BACKUP_STATE_KEYS = {
  not_set: "console.backup.not_set",
  missing: "console.backup.missing",
  unreadable: "console.backup.unreadable",
  failed: "console.backup.failed",
  late: "console.backup.late",
  ok: "console.backup.ok",
} as const satisfies Record<ConsoleBackupState, MessageKey>

export const CREDENTIAL_LEVEL_KEYS = {
  ok: "console.credential.ok",
  soon: "console.credential.soon",
  urgent: "console.credential.urgent",
  expired: "console.credential.expired",
} as const satisfies Record<ConsoleCredentialLevel, MessageKey>

/** The credentials the API lists; an unknown one shows its key. */
export const CREDENTIAL_KEYS: Record<string, MessageKey> = {
  deploy_token: "console.credential.deploy_token",
}

type Tone = "secondary" | "warning" | "destructive"

/** A missing setup is a warning; a broken or late backup is not. */
export const BACKUP_TONE = {
  not_set: "warning",
  missing: "destructive",
  unreadable: "destructive",
  failed: "destructive",
  late: "destructive",
  ok: "secondary",
} as const satisfies Record<ConsoleBackupState, Tone>

export const CREDENTIAL_TONE = {
  ok: "secondary",
  soon: "warning",
  urgent: "destructive",
  expired: "destructive",
} as const satisfies Record<ConsoleCredentialLevel, Tone>
