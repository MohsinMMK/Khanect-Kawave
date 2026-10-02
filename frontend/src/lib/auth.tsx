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
import { apiRequest, SESSION_INVALIDATED_EVENT } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { readCurrentSession } from "./session-api"
import { listenForSessionChange, notifySessionChanged } from "./session-notice"
import { sessionRuntime } from "./session-runtime"
import type { AuthUser } from "@/lib/types"

type AuthState = {
  user: AuthUser | null
  isLoading: boolean
  isError: boolean
  login: (username: string, password: string) => Promise<AuthUser>
  logout: () => Promise<void>
  switchBusiness: (businessId: string) => Promise<AuthUser>
  refreshSession: () => Promise<AuthUser | null>
  switchError: unknown
}
const AuthContext = createContext<AuthState | undefined>(undefined)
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
    }: {
      username: string
      password: string
    }) => {
      sessionRuntime.beginCheck()
      return login(username, password)
    },
    onSuccess: adopt,
    onError: recover,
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
    mutationFn: (businessId: string) => {
      setSwitchError(null)
      const previousUser = sessionRuntime.getSnapshot().user
      const previous = previousUser?.current_business?.business_id
      sessionRuntime.beginCheck()
      return apiRequest<AuthUser>("POST", "/api/auth/switch", {
        body: { business_id: businessId },
        headers: {
          ...(previous ? { "X-Kawave-Expected-Business": previous } : {}),
          ...(previousUser?.business_context
            ? {
                "X-Kawave-Business-Context":
                  previousUser.business_context.context_key,
              }
            : {}),
        },
      })
    },
    onSuccess: adopt,
    onError: async (error) => {
      setSwitchError(error)
      await recover()
    },
    onSettled: notifySessionChanged,
  })
  const value = useMemo<AuthState>(
    () => ({
      user: snapshot.user,
      isLoading:
        snapshot.phase === "uninitialized" || snapshot.phase === "checking",
      isError: me.isError,
      login: (username, password) =>
        loginMutation.mutateAsync({ username, password }),
      logout: () => logoutMutation.mutateAsync(),
      switchBusiness: (businessId) => switchMutation.mutateAsync(businessId),
      refreshSession,
      switchError,
    }),
    [
      snapshot,
      me.isError,
      loginMutation,
      logoutMutation,
      switchMutation,
      refreshSession,
      switchError,
    ]
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within AuthProvider")
  return context
}
