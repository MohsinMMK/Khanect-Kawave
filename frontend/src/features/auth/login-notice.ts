/** A note the sign-in page shows on arrival, named in its search. */
export type LoginNotice = "password_changed"

/** `notice` from the search, when it is one this page knows. */
export function parseLoginNotice(value: unknown): LoginNotice | undefined {
  return value === "password_changed" ? value : undefined
}
