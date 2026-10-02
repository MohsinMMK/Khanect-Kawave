/** Client isolation helper. Only server-authorized membership responses may establish a scope. */
export type BusinessScope = Readonly<{
  businessId: string
  membershipId: string
}>

export class BusinessScopeChangedError extends Error {
  readonly responseStatus: number | undefined

  constructor(responseStatus?: number) {
    super("The business changed. Reopen this task in the current business.")
    this.name = "BusinessScopeChangedError"
    this.responseStatus = responseStatus
  }
}

/** One instance per authenticated application session, never a shared server singleton. */
export class BusinessScopeController {
  private generation = 0
  private scope: BusinessScope | null = null
  private available = true

  setAvailable(available: boolean) {
    this.available = available
  }

  activate(scope: BusinessScope | null) {
    this.generation += 1
    this.scope = scope ? Object.freeze({ ...scope }) : null
  }

  capture() {
    const generation = this.generation
    const scope = this.scope
    return {
      scope,
      queryKey: (key: readonly unknown[]) =>
        scope
          ? ["business", scope.businessId, scope.membershipId, ...key]
          : ["business", "unselected", ...key],
      assertCurrent: () => {
        if (!this.available || generation !== this.generation)
          throw new BusinessScopeChangedError()
      },
    }
  }
}
