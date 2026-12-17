export const TEAM_CALENDAR_TAG = 'internal-team-calendar';
export const TEAM_CALENDAR_NAME = 'Meeting with management';

export function isTeamCalendarLead(lead?: { tags?: string[] | null; remarks?: string | null } | null): boolean {
  const tags = Array.isArray(lead?.tags) ? lead.tags : [];
  if (tags.some((tag) => String(tag || '').trim() === TEAM_CALENDAR_TAG)) return true;
  return String(lead?.remarks || '').includes(TEAM_CALENDAR_TAG);
}

export type TeamUser = { email?: string; name?: string; role?: string; status?: string };

export function activeTeamMembers(users: TeamUser[] | null | undefined): TeamUser[] {
  return (Array.isArray(users) ? users : []).filter((user) => {
    const email = String(user.email || '').trim();
    if (!email) return false;
    const status = String(user.status || '').trim().toLowerCase();
    if (status && status !== 'active' && status !== 'approved') return false;
    if (/\binactive\b/i.test(String(user.name || ''))) return false;
    if (/pending/i.test(String(user.role || ''))) return false;
    return true;
  });
}

export function invitedTeamEmails(
  meeting: { teamAudience?: string; teamMembers?: string[] | null } | null | undefined,
  users: TeamUser[] | null | undefined
): string[] {
  const stored = (Array.isArray(meeting?.teamMembers) ? meeting.teamMembers : [])
    .map((email) => String(email || '').trim())
    .filter(Boolean);
  if (meeting?.teamAudience === 'selected') return stored;
  return teamMemberEmails(users);
}

export function teamMemberEmails(users: TeamUser[] | null | undefined): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  activeTeamMembers(users).forEach((user) => {
    const email = String(user.email || '').trim();
    const key = email.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    emails.push(email);
  });
  return emails;
}
