import { identityMatchesUser, type UserLike } from './leadPermissions';

type OwnedLead = {
  accountManager?: string;
  salesPerson?: string;
  createdBy?: string;
};

type OwnedFollowUp = {
  assignedTo?: string;
  createdBy?: string;
};

/** Follow-up rows a non-admin may see. Filters must run after this, never instead of it. */
export function followUpBelongsToUser(
  followUp: OwnedFollowUp | null | undefined,
  lead: OwnedLead | null | undefined,
  currentUser?: string | null,
  users: UserLike[] = []
): boolean {
  if (!currentUser || !followUp) return false;
  return (
    identityMatchesUser(followUp.assignedTo, currentUser, users) ||
    identityMatchesUser(followUp.createdBy, currentUser, users) ||
    identityMatchesUser(lead?.accountManager, currentUser, users) ||
    identityMatchesUser(lead?.salesPerson, currentUser, users) ||
    identityMatchesUser(lead?.createdBy, currentUser, users)
  );
}

type OwnedCheckIn = {
  username?: string;
  salesPersonEmail?: string;
  salesPersonName?: string;
  createdBy?: string;
};

/** Completed meeting check-ins a non-admin may see, before date/lead/search filters. */
export function meetingCheckInBelongsToUser(
  meeting: OwnedCheckIn | null | undefined,
  currentUser?: string | null,
  users: UserLike[] = []
): boolean {
  if (!currentUser || !meeting) return false;
  return (
    identityMatchesUser(meeting.username, currentUser, users) ||
    identityMatchesUser(meeting.salesPersonEmail, currentUser, users) ||
    identityMatchesUser(meeting.salesPersonName, currentUser, users) ||
    identityMatchesUser(meeting.createdBy, currentUser, users)
  );
}

type OwnedScheduledMeeting = OwnedLead & {
  assignedTo?: string;
  teamMembers?: string[] | null;
};

/**
 * Upcoming meetings a non-admin may see.
 * Includes a management meeting only when this user is on the invite list.
 */
export function scheduledMeetingBelongsToUser(
  meeting: OwnedScheduledMeeting | null | undefined,
  currentUser?: string | null,
  users: UserLike[] = []
): boolean {
  if (!currentUser || !meeting) return false;
  const members = Array.isArray(meeting.teamMembers) ? meeting.teamMembers : [];
  return (
    identityMatchesUser(meeting.accountManager, currentUser, users) ||
    identityMatchesUser(meeting.salesPerson, currentUser, users) ||
    identityMatchesUser(meeting.createdBy, currentUser, users) ||
    identityMatchesUser(meeting.assignedTo, currentUser, users) ||
    members.some((email) => identityMatchesUser(email, currentUser, users))
  );
}
