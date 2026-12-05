/** The periods the Dashboard offers, in chip order. */
export const DASHBOARD_PERIODS = ["today", "last-7", "last-30"] as const
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number]
