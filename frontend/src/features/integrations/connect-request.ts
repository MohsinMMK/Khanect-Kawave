/** What an app puts in the address of `/connect` (OAuth 2 names). */
export const CONNECT_PARAMS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
] as const

export type ConnectRequest = Partial<
  Record<(typeof CONNECT_PARAMS)[number], string>
>
