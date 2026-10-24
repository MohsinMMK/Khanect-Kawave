import type { MessageKey } from "@/lib/i18n/i18n"

/** The Console actions on one shop that ask why. */
export type ShopActionKind =
  | "approve"
  | "decline"
  | "askDetails"
  | "resendApprover"
  | "suspend"
  | "reactivate"
  | "markInternal"
  | "unmarkInternal"
  | "signOutAll"
  | "offerExport"
  | "close"

/** The words one reason-asking action shows. */
export type ConsoleActionWords = {
  title: MessageKey
  description: MessageKey
  reason: MessageKey
  reasonRequired: MessageKey
  submit: MessageKey
  pending: MessageKey
  failed: MessageKey
  destructive?: boolean
}

export const SHOP_ACTION_WORDS: Record<ShopActionKind, ConsoleActionWords> = {
  approve: {
    title: "console.approve.title",
    description: "console.approve.description",
    reason: "console.approve.reason",
    reasonRequired: "console.approve.reasonRequired",
    submit: "console.approveShop",
    pending: "console.approve.approving",
    failed: "console.approve.failed",
  },
  decline: {
    title: "console.decline.title",
    description: "console.decline.description",
    reason: "console.decline.reason",
    reasonRequired: "console.decline.reasonRequired",
    submit: "console.decline.submit",
    pending: "console.decline.pending",
    failed: "console.decline.failed",
    destructive: true,
  },
  askDetails: {
    title: "console.askDetails.title",
    description: "console.askDetails.description",
    reason: "console.askDetails.reason",
    reasonRequired: "console.askDetails.reasonRequired",
    submit: "console.askDetails.submit",
    pending: "console.sending",
    failed: "console.askDetails.failed",
  },
  resendApprover: {
    title: "console.resendApprover.title",
    description: "console.resendApprover.description",
    reason: "console.approve.reason",
    reasonRequired: "console.resendApprover.reasonRequired",
    submit: "console.resendApprover.submit",
    pending: "console.sending",
    failed: "console.resendApprover.failed",
  },
  suspend: {
    title: "console.suspend.title",
    description: "console.suspend.description",
    reason: "console.suspend.reason",
    reasonRequired: "console.suspend.reasonRequired",
    submit: "console.suspend.submit",
    pending: "console.suspend.pending",
    failed: "console.suspend.failed",
    destructive: true,
  },
  reactivate: {
    title: "console.reactivate.title",
    description: "console.reactivate.description",
    reason: "console.approve.reason",
    reasonRequired: "console.reactivate.reasonRequired",
    submit: "console.reactivate.submit",
    pending: "console.reactivate.pending",
    failed: "console.reactivate.failed",
  },
  markInternal: {
    title: "console.internal.markTitle",
    description: "console.internal.markDescription",
    reason: "console.approve.reason",
    reasonRequired: "console.internal.reasonRequired",
    submit: "console.internal.mark",
    pending: "console.saving",
    failed: "console.internal.failed",
  },
  unmarkInternal: {
    title: "console.internal.unmarkTitle",
    description: "console.internal.unmarkDescription",
    reason: "console.approve.reason",
    reasonRequired: "console.internal.reasonRequired",
    submit: "console.internal.unmark",
    pending: "console.saving",
    failed: "console.internal.failed",
  },
  signOutAll: {
    title: "console.signOutShop.title",
    description: "console.signOutShop.description",
    reason: "console.approve.reason",
    reasonRequired: "console.signOutShop.reasonRequired",
    submit: "console.signOutShop.submit",
    pending: "console.signOutShop.pending",
    failed: "console.signOutShop.failed",
    destructive: true,
  },
  offerExport: {
    title: "console.offerExport.title",
    description: "console.offerExport.description",
    reason: "console.offerExport.reason",
    reasonRequired: "console.offerExport.reasonRequired",
    submit: "console.offerExport.submit",
    pending: "console.sending",
    failed: "console.offerExport.failed",
  },
  close: {
    title: "console.close.title",
    description: "console.close.description",
    reason: "console.approve.reason",
    reasonRequired: "console.close.reasonRequired",
    submit: "console.close.submit",
    pending: "console.close.pending",
    failed: "console.close.failed",
    destructive: true,
  },
}
