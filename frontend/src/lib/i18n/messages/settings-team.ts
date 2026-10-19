/** Settings › Team. */
export const settingsTeamEn = {
  // Shared controls
  "settings.team.cancel": "Cancel",
  "settings.team.back": "Back",
  "settings.team.done": "Done",
  "settings.team.step": "Step {step} of 2",
  "settings.team.hiddenPassword": "Hidden · meets the 12–200 character rule",

  // TeamSection (staff accounts)
  "settings.team.members.description": "Manage staff accounts and access.",
  "settings.team.members.add": "Add staff member",
  "settings.team.members.addShort": "Add",
  "settings.team.members.ownerOnly":
    "Only the owner can list or manage staff accounts.",
  "settings.team.members.searchLabel": "Search staff",
  "settings.team.members.searchPlaceholder": "Search staff…",
  "settings.team.members.clearSearch": "Clear staff search",
  "settings.team.members.role": "Role",
  "settings.team.members.allRoles": "All roles",
  "settings.team.members.status": "Status",
  "settings.team.members.allStatuses": "All statuses",
  "settings.team.members.active": "Active",
  "settings.team.members.resetFilters": "Reset filters",
  "settings.team.members.unavailable": "Staff accounts are unavailable",
  "settings.team.members.shown": "{shown} of {total} staff shown",
  "settings.team.members.caption": "Staff accounts",
  "settings.team.members.emptyFiltered": "No matching staff",
  "settings.team.members.empty": "No staff members",
  "settings.team.members.emptyFilteredDescription":
    "Reset filters to show all staff accounts.",
  "settings.team.members.emptyDescription":
    "Create a cashier or accountant account.",
  "settings.team.members.username": "Username",
  "settings.team.members.protected": "Protected",
  "settings.team.members.protectedNote":
    "Owner account is protected. Resetting a password or disabling an account logs that staff member out everywhere.",

  // UserActions
  "settings.team.actions.menuFor": "Actions for {username}",
  "settings.team.actions.resetPassword": "Reset password",
  "settings.team.actions.disable": "Disable account",
  "settings.team.actions.enable": "Enable account",
  "settings.team.actions.disabledToast": "Staff member disabled",
  "settings.team.actions.enabledToast": "Staff member enabled",
  "settings.team.actions.disableTitle": "Disable {username}?",
  "settings.team.actions.enableTitle": "Enable {username}?",
  "settings.team.actions.disableDescription":
    "This stops sign-in and logs them out now. You can enable the account later.",
  "settings.team.actions.enableDescription":
    "This restores sign-in with the account’s current password.",
  "settings.team.actions.updating": "Updating…",

  // PasswordInput
  "settings.team.password.hide": "Hide password",
  "settings.team.password.show": "Show password",

  // ResetPasswordSheet
  "settings.team.reset.title": "Reset password · {username}",
  "settings.team.reset.reviewTitle": "Review password reset · {username}",
  "settings.team.reset.complete": "Password reset complete",
  "settings.team.reset.loggedOut": "They have been logged out.",
  "settings.team.reset.review": "Review reset",
  "settings.team.reset.toast": "Password reset. They have been logged out.",
  "settings.team.reset.resetting": "Resetting…",
  "settings.team.reset.newPassword": "New password",
  "settings.team.reset.help":
    "Use 12 to 200 characters. Resetting logs them out everywhere.",
  "settings.team.reset.confirmHeading": "Confirm password reset",
  "settings.team.reset.account": "Account",
  "settings.team.reset.sessions": "Signed-in devices",
  "settings.team.reset.revoke": "Revoke after reset",
  "settings.team.reset.failed": "Password was not reset",
  "settings.team.reset.successDescription":
    "{username} must sign in again with the new password.",

  // CreateUserSheet
  "settings.team.create.reviewTitle": "Review staff member",
  "settings.team.create.added": "Staff member added",
  "settings.team.create.ready": "The account is active and ready for sign-in.",
  "settings.team.create.stepDetail": "Step {step} of 2 · {stage}",
  "settings.team.create.accountDetails": "Account details",
  "settings.team.create.confirmAccess": "Confirm access",
  "settings.team.create.adding": "Adding…",
  "settings.team.create.usernameHelp":
    "3 to 32 letters, numbers, or underscores.",
  "settings.team.create.password": "Password",
  "settings.team.create.passwordHelp": "Use 12 to 200 characters.",
  "settings.team.create.noOwner":
    "Additional owner accounts cannot be created here.",
  "settings.team.create.confirmHeading": "Confirm the staff account",
  "settings.team.create.failed": "Staff member was not added",
  "settings.team.create.successDescription":
    "{username} can sign in with the new credentials. The password is not shown again.",

  // TeamDiscardDialog
  "settings.team.discard.title": "Discard team changes?",
  "settings.team.discard.description":
    "Your proposed team changes have not been saved.",
  "settings.team.discard.keep": "Keep editing",
  "settings.team.discard.confirm": "Discard changes",

  // BusinessTeamSection
  "settings.team.business.description": "Staff and invitations for this shop.",
  "settings.team.business.reload": "Reload team",
  "settings.team.business.invite": "Invite teammate",
  "settings.team.business.inviteShort": "Invite",
  "settings.team.business.ownerOnly":
    "Only an owner can view and manage this team.",
  "settings.team.business.loadFailed":
    "The current team could not be loaded. Reload and try again.",
  "settings.team.business.savedInvitation":
    "Invitation saved. The email is sent separately.",
  "settings.team.business.savedLeave":
    "You left this shop. Sign in again to continue.",
  "settings.team.business.savedAccess":
    "Access updated. That person is logged out everywhere.",
  "settings.team.business.unavailable": "Team is unavailable",
  "settings.team.business.membersList": "Staff",
  "settings.team.business.noStaff": "No staff were returned.",
  "settings.team.business.leave": "Leave shop",
  "settings.team.business.resendTo": "Resend invitation to {email}",
  "settings.team.business.cancelTo": "Cancel invitation to {email}",
  "settings.team.business.unknown": "Unknown",
  "settings.team.business.member.active": "Active",
  "settings.team.business.member.suspended": "Suspended",
  "settings.team.business.member.revoked": "Access removed",

  // TeamChangeForm
  "settings.team.change.badTeam":
    "The team could not be loaded properly. Reload and try again.",
  "settings.team.change.memberUnavailable":
    "This staff member is unavailable for this change. Reload and try again, or close this review.",
  "settings.team.change.invitationUnavailable":
    "This invitation is missing or is no longer pending. Reload and try again, or close this review.",
  "settings.team.change.loaded":
    "Current access loaded. Check your change and confirm it; nothing has been sent yet.",
  "settings.team.change.hint.invite":
    "The recipient must accept before joining with the selected role.",
  "settings.team.change.hint.resend":
    "Resending invalidates the previous link. The recipient must accept the new invitation before joining.",
  "settings.team.change.hint.revoke": "The invitation link will stop working.",
  "settings.team.change.hint.member":
    "Changing the role logs that person out. The shop must keep at least one active owner.",
  "settings.team.change.email": "Email address",
  "settings.team.change.roleHelp":
    "Owners have equal rights and can manage shop settings and team access.",
  "settings.team.change.errorTitle": "We couldn’t confirm the team change",
  "settings.team.change.reload": "Reload",
  "settings.team.change.conflict":
    "Someone else changed the team. Reload to see the latest, then check your change.",
  "settings.team.change.retryNote":
    "Trying again sends the same change once. Enter your password to confirm.",
  "settings.team.change.reloading": "Reloading team",
  "settings.team.change.reloadReview": "Reload and review",
  "settings.team.change.reviewRequired": "Review required",
  "settings.team.change.saving": "Saving",
  "settings.team.change.tryAgain": "Try again",
  "settings.team.change.send": "Send invitation",
  "settings.team.change.close": "Close review",
  // Team lists and row menus
  "settings.team.list.staff": "Staff",
  "settings.team.list.waiting": "Waiting to join",
  "settings.team.list.waitingDescription":
    "Invitations that haven’t been accepted yet.",
  "settings.team.list.you": "You",
  "settings.team.list.invited": "Invited · expires {date}",
  "settings.team.list.disabled": "Disabled",
  "settings.team.menu.permissions": "Permissions…",
  "settings.team.menu.changeRole": "Change role…",
  "settings.team.menu.suspend": "Suspend…",
  "settings.team.menu.reactivate": "Reactivate…",
  "settings.team.menu.remove": "Remove…",
  "settings.team.menu.leave": "Leave shop…",
  "settings.team.menu.resend": "Resend invitation…",
  "settings.team.menu.cancelInvitation": "Cancel invitation…",

  // Team task sheets
  "settings.team.sheet.roleTitle": "Change role",
  "settings.team.sheet.suspendTitle": "Suspend staff member",
  "settings.team.sheet.reactivateTitle": "Reactivate staff member",
  "settings.team.sheet.removeTitle": "Remove from team",
  "settings.team.sheet.resendTitle": "Resend invitation",
  "settings.team.sheet.revokeTitle": "Cancel invitation",
  "settings.team.sheet.roleFor": "Change role for {email}",
  "settings.team.sheet.suspendFor": "Suspend {email}",
  "settings.team.sheet.reactivateFor": "Reactivate {email}",
  "settings.team.sheet.removeFor": "Remove {email} from the team",
  "settings.team.change.hint.roleReset":
    "Changing the role also resets any permissions you changed for this person.",
  "settings.team.change.hint.suspend":
    "Suspending stops them signing in and logs them out now. You can reactivate them later.",
  "settings.team.change.hint.reactivate":
    "They can sign in again with their current password and keep their role.",
  "settings.team.change.hint.remove":
    "Removing takes away their access to this shop and logs them out now. The shop must keep at least one active owner.",
  "settings.team.change.hint.leave":
    "You lose access to this shop and are signed out. The shop must keep at least one active owner.",
  "settings.team.change.sameRole": "Choose a different role.",
  "settings.team.change.sameStatus":
    "This staff member already has that access. Close this and reload the team.",
  "settings.team.change.submit.role": "Change role",
  "settings.team.change.submit.suspend": "Suspend",
  "settings.team.change.submit.reactivate": "Reactivate",
  "settings.team.change.submit.remove": "Remove",

  // Roles
  "settings.team.role.owner.description":
    "Everything, including the team, settings and price overrides.",
  "settings.team.role.accountant.description":
    "Sales, purchases, supplier payments, corrections and reports. Can’t change settings or the team.",
  "settings.team.role.cashier.description":
    "Sells, takes payments, makes quotes and sends documents. Can’t see costs, purchases or the books.",
  "settings.team.roles.title": "Roles",
  "settings.team.roles.description":
    "What each role can do before you change anything for one person. You can turn some of these off for an accountant or cashier, and turn on price changes and earlier dates for a cashier.",
  "settings.team.roles.matrixCaption": "What each role can do",
  "settings.team.roles.permission": "Permission",
  "settings.team.roles.yes": "Allowed",
  "settings.team.roles.no": "Not allowed",
  "settings.team.roles.seeDefaults": "See what this role can do",
  "settings.team.roles.defaultsFor": "What a {role} can do",

  // StaffPermissionsSheet
  "settings.team.permissions.title": "Permissions",
  "settings.team.permissions.formLabel": "Permissions for {name}",
  "settings.team.permissions.description":
    "{role}. Changes apply on their next action; they stay signed in.",
  "settings.team.permissions.newSaleNote":
    "If they have an unsaved New sale open on their device, it starts over when you save.",
  "settings.team.permissions.ownerTitle": "Owners can do everything",
  "settings.team.permissions.ownerDescription":
    "Owners have every permission, including the team, settings and price changes. This can’t be changed for one person.",
  "settings.team.permissions.unavailableTitle": "Showing the role’s defaults",
  "settings.team.permissions.unavailable":
    "Changing permissions for one person isn’t available yet. This is what a {role} can do.",
  "settings.team.permissions.cashierNever": "Cashiers can’t be given this.",
  "settings.team.permissions.notForRole": "Not available for this role.",
  "settings.team.permissions.alwaysOn": "Always on for this role.",
  "settings.team.permissions.defaultOn": "Default for {role}: on.",
  "settings.team.permissions.defaultOff": "Default for {role}: off.",
  "settings.team.permissions.changed": "Changed",
  "settings.team.permissions.reset": "Reset to role defaults",
  "settings.team.permissions.unsavedOne": "1 change not saved",
  "settings.team.permissions.unsaved": "{count} changes not saved",
  "settings.team.permissions.passwordHelp":
    "Enter your password to save these permissions.",
  "settings.team.permissions.save": "Save permissions",
  "settings.team.permissions.saving": "Saving…",
  "settings.team.permissions.close": "Close",
  "settings.team.permissions.errorTitle": "We couldn’t save the permissions",
  "settings.team.uncertainOutcome":
    "We couldn't confirm this was saved. Try again — it won't be saved twice.",
  "settings.team.permissions.noChanges": "Change a permission first.",
  "settings.team.permissions.conflictTitle":
    "Someone else changed these permissions",
  "settings.team.permissions.conflict":
    "Your changes are kept. Check them and save again.",
  "settings.team.permissions.conflictItemOn": "{label}: now on",
  "settings.team.permissions.conflictItemOff": "{label}: now off",
  "settings.team.permissions.roleChanged":
    "Their role is now {role}, so their permissions went back to that role’s defaults. Check them and save again.",
  "settings.team.permissions.loadFailed":
    "The latest permissions could not be loaded. Reload and try again.",
  "settings.team.permissions.reload": "Reload",
  "settings.team.permissions.fieldNotAdjustable":
    "This can’t be changed for this role.",
  "settings.team.permissions.fieldInvalid":
    "This permission can’t be saved. Reload and try again.",
  "settings.team.permissions.personUnavailable":
    "This staff member is no longer active in this shop. Close this and reload the team.",
  "settings.team.permissions.saved":
    "Permissions saved for {name}. They apply on their next action.",
} satisfies Record<string, string>
