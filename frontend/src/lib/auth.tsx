import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  useState,
  type ReactNode,
} from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { login } from "@/lib/api"
import {
  apiRequest,
  ApiRequestError,
  SESSION_INVALIDATED_EVENT,
} from "@/lib/http"
import { BusinessScopeChangedError } from "./business-scope"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "./session-api"
import { listenForSessionChange, notifySessionChanged } from "./session-notice"
import { sessionRuntime } from "./session-runtime"
import type { AuthUser } from "@/lib/types"

type AuthState = {
  user: AuthUser | null
  isLoading: boolean
  isError: boolean
  /** `code` answers a `two_factor_required` refusal. */
  login: (
    username: string,
    password: string,
    code?: string
  ) => Promise<AuthUser>
  logout: () => Promise<void>
  switchBusiness: (businessId: string) => Promise<AuthUser>
  refreshSession: () => Promise<AuthUser | null>
  switchError: unknown
  /** Hides the last failed switch's notice; the next switch clears it too. */
  dismissSwitchError: () => void
}
const AuthContext = createContext<AuthState | undefined>(undefined)

function confirmsBusinessSwitch(
  user: AuthUser | null,
  previousUser: AuthUser,
  businessId: string
): user is AuthUser {
  if (!user || user.current_business?.business_id !== businessId) return false
  const nextContext = user.business_context
  const previousContext = previousUser.business_context
  if (nextContext && nextContext.business_id !== businessId) return false
  return (
    !previousContext ||
    (!!nextContext &&
      nextContext.identity_id === previousContext.identity_id &&
      nextContext.context_key !== previousContext.context_key)
  )
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [switchError, setSwitchError] = useState<unknown>(null)
  const snapshot = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
    sessionRuntime.getSnapshot
  )
  const me = useQuery({
    queryKey: keys.me,
    queryFn: readCurrentSession,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })
  const refreshSession = useCallback(async () => {
    sessionRuntime.beginCheck()
    await queryClient.cancelQueries({ queryKey: keys.me })
    return queryClient.fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
      retry: false,
    })
  }, [queryClient])
  useEffect(
    () =>
      listenForSessionChange(() => {
        void refreshSession().catch(() => undefined)
      }),
    [refreshSession]
  )
  useEffect(() => {
    const recheck = () => {
      void refreshSession().catch(() => undefined)
    }
    window.addEventListener(SESSION_INVALIDATED_EVENT, recheck)
    return () => window.removeEventListener(SESSION_INVALIDATED_EVENT, recheck)
  }, [refreshSession])
  const adopt = (user: AuthUser | null) => {
    // A new session starts without the last session's failed switch.
    setSwitchError(null)
    sessionRuntime.adopt(user, true)
    queryClient.setQueryData(keys.me, user)
  }
  const recover = async () => {
    await refreshSession().catch(() => undefined)
  }
  const loginMutation = useMutation({
    mutationFn: ({
      username,
      password,
      code,
    }: {
      username: string
      password: string
      code?: string
    }) => login(username, password, code),
    // Only a successful sign-in opens a new session generation. A refusal
    // (wrong password, `two_factor_required`, a bad code) re-reads the
    // session in place, so the sign-in form keeps its fields and code step;
    // a sign-in that did land despite the error still advances it there.
    onSuccess: adopt,
    onError: () =>
      queryClient
        .fetchQuery({
          queryKey: keys.me,
          queryFn: readCurrentSession,
          staleTime: 0,
          retry: false,
        })
        .catch(() => undefined),
    onSettled: notifySessionChanged,
  })
  const logoutMutation = useMutation({
    mutationFn: () => {
      const context =
        sessionRuntime.getSnapshot().user?.business_context?.context_key
      sessionRuntime.beginCheck()
      return apiRequest<void>("POST", "/api/auth/logout", {
        headers: context ? { "X-Kawave-Business-Context": context } : undefined,
      })
    },
    onSuccess: () => adopt(null),
    onError: recover,
    onSettled: notifySessionChanged,
  })
  const switchMutation = useMutation({
    mutationFn: async (businessId: string) => {
      setSwitchError(null)
      const previousSnapshot = sessionRuntime.getSnapshot()
      const previousUser = previousSnapshot.user
      if (!previousUser || previousSnapshot.phase !== "active")
        throw new BusinessScopeChangedError()
      const previous = previousUser.current_business?.business_id
      sessionRuntime.beginCheck()
      let user: AuthUser
      try {
        user = await apiRequest<AuthUser>("POST", "/api/auth/switch", {
          body: { business_id: businessId },
          headers: {
            ...(previous ? { "X-Kawave-Expected-Business": previous } : {}),
            ...(previousUser.business_context
              ? {
                  "X-Kawave-Business-Context":
                    previousUser.business_context.context_key,
                }
              : {}),
          },
        })
      } catch (error) {
        if (
          !(error instanceof BusinessScopeChangedError) ||
          error.responseStatus === undefined ||
          error.responseStatus < 200 ||
          error.responseStatus >= 300
        )
          throw error
        // A concurrent authority read may fence off the successful POST response.
        // Discard it; only a new server read can confirm this switch's outcome.
        const currentUser = await refreshSession()
        if (!confirmsBusinessSwitch(currentUser, previousUser, businessId))
          throw error
        return currentUser
      }
      // Not shown as written: `serverRefusalReason` treats this code as
      // generic, so every switch-error alert gives its own recovery text.
      if (!confirmsBusinessSwitch(user, previousUser, businessId))
        throw new ApiRequestError(
          "We couldn’t confirm the shop you chose.",
          409,
          "business_switch_not_confirmed"
        )
      return user
    },
    onSuccess: adopt,
    onError: async (error) => {
      setSwitchError(error)
      await recover()
    },
    onSettled: notifySessionChanged,
  })
  // useMutation returns a new object each render; its mutateAsync is stable,
  // so the context value changes only when the session or an error does.
  const loginAsync = loginMutation.mutateAsync
  const logoutAsync = logoutMutation.mutateAsync
  const switchAsync = switchMutation.mutateAsync
  const value = useMemo<AuthState>(
    () => ({
      user: snapshot.user,
      isLoading:
        snapshot.phase === "uninitialized" || snapshot.phase === "checking",
      isError: me.isError,
      login: (username, password, code) =>
        loginAsync({ username, password, code }),
      logout: () => logoutAsync(),
      switchBusiness: (businessId) => switchAsync(businessId),
      refreshSession,
      switchError,
      dismissSwitchError: () => setSwitchError(null),
    }),
    [
      snapshot,
      me.isError,
      loginAsync,
      logoutAsync,
      switchAsync,
      refreshSession,
      switchError,
    ]
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
/** The signed-in person when an AuthProvider is above; null otherwise. */
export function useOptionalAuthUser() {
  return useContext(AuthContext)?.user ?? null
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within AuthProvider")
  return context
}
