import type { Lead } from '../types';

export function emailsMatch(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

export type UserLike = { email?: string; name?: string; role?: string; status?: string };

function normIdentity(value?: string | null): string {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Stored owner fields are sometimes a JSON user blob instead of a plain email. */
function unwrapStoredIdentity(value?: string | null): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('{') && raw.includes('"email"')) {
    try {
      const parsed = JSON.parse(raw);
      const email = String(parsed?.email || '').trim();
      if (email) return email;
      const name = String(parsed?.name || '').trim();
      if (name) return name;
    } catch {
      const emailMatch = raw.match(/"email"\s*:\s*"([^"]+)"/);
      if (emailMatch) return emailMatch[1];
    }
  }
  return raw;
}

function isActiveUser(user?: UserLike | null): boolean {
  const status = normIdentity(user?.status || 'active');
  return status === 'active' || status === 'approved' || status === '';
}

/**
 * Same person can have two active logins (same display name and role).
 * Example: Nakul Kathota is both iapplyam2b2b@gmail.com and nakul.kathota@gmail.com.
 */
function isSameActivePerson(a?: UserLike | null, b?: UserLike | null): boolean {
  if (!a || !b) return false;
  if (!isActiveUser(a) || !isActiveUser(b)) return false;
  const nameA = normIdentity(a.name);
  const nameB = normIdentity(b.name);
  const roleA = normIdentity(a.role);
  const roleB = normIdentity(b.role);
  return !!nameA && nameA === nameB && !!roleA && roleA === roleB;
}

/** Resolve lead.accountManager (email or display name) to a user email for dropdowns. */
export function resolveAccountManagerEmail(
  accountManager?: string | null,
  users: UserLike[] = []
): string {
  const raw = String(accountManager || '').trim();
  if (!raw) return '';
  const norm = raw.toLowerCase().replace(/\s+/g, ' ');
  const list = Array.isArray(users) ? users : [];

  const byEmail = list.find((u) => String(u?.email || '').trim().toLowerCase() === norm);
  if (byEmail?.email) return String(byEmail.email).trim();

  const byExactName = list.find((u) => String(u?.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === norm);
  if (byExactName?.email) return String(byExactName.email).trim();

  // Partial / first-last match (e.g. "Nakul" → "Nakul Kathota")
  const byPartialName = list.find((u) => {
    const name = String(u?.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!name) return false;
    return name === norm || name.startsWith(`${norm} `) || name.includes(` ${norm}`) || norm.includes(name);
  });
  if (byPartialName?.email) return String(byPartialName.email).trim();

  return raw.includes('@') ? raw : raw;
}

/**
 * True when a stored email, display name, or duplicate login belongs to this user.
 * Duplicate logins match only when both accounts are active and share name + role.
 */
export function identityMatchesUser(
  stored: string | null | undefined,
  userEmail?: string | null,
  users: UserLike[] = []
): boolean {
  const value = unwrapStoredIdentity(stored);
  const email = String(userEmail || '').trim();
  if (!value || !email) return false;
  if (emailsMatch(value, email)) return true;

  const list = Array.isArray(users) ? users : [];
  if (!list.length) return false;

  const resolved = resolveAccountManagerEmail(value, list);
  if (emailsMatch(resolved, email)) return true;

  const me = list.find((user) => emailsMatch(user.email, email));
  const them = list.find((user) => emailsMatch(user.email, value) || emailsMatch(user.email, resolved));
  return isSameActivePerson(me, them);
}

export function isLeadAccountManager(
  lead: Pick<Lead, 'accountManager'> | null | undefined,
  userEmail?: string | null,
  users: UserLike[] = []
): boolean {
  if (!lead || !userEmail) return false;
  return identityMatchesUser(lead.accountManager, userEmail, users);
}

/** Account managers can call their own leads. Admin and SuperAdmin can call any lead. */
export function canCallLead(
  lead: Pick<Lead, 'accountManager'> | null | undefined,
  opts: { currentUser?: string | null; isAdmin?: boolean; users?: UserLike[] }
): boolean {
  if (opts.isAdmin) return true;
  return isLeadAccountManager(lead, opts.currentUser, opts.users);
}

/** Admin is about to call a lead owned by someone else. */
export function isOtherTeamMemberLead(
  lead: Pick<Lead, 'accountManager'> | null | undefined,
  opts: { currentUser?: string | null; isAdmin?: boolean; users?: UserLike[] }
): boolean {
  if (!opts.isAdmin || !lead) return false;
  const owner = String(lead.accountManager || '').trim();
  if (!owner) return false;
  return !isLeadAccountManager(lead, opts.currentUser, opts.users);
}

/** Admin can always edit/assign. Everyone else only if they are the current account manager. */
export function canMutateLead(
  lead: Pick<Lead, 'accountManager'> | null | undefined,
  opts: { currentUser?: string | null; isAdmin?: boolean; users?: UserLike[] }
): boolean {
  if (opts.isAdmin) return true;
  return isLeadAccountManager(lead, opts.currentUser, opts.users);
}

export function isLeadCreator(
  lead: Pick<Lead, 'createdBy'> | null | undefined,
  userEmail?: string | null
): boolean {
  if (!lead || !userEmail) return false;
  return emailsMatch(lead.createdBy, userEmail);
}

/** True when a meeting/follow-up has no usable created timestamp. */
export function isBlankCreatedAt(value?: string | null): boolean {
  const raw = String(value || '').trim();
  if (!raw || raw === '—' || raw === '-') return true;
  const time = new Date(raw).getTime();
  return Number.isNaN(time);
}

/**
 * Lead creator or admin may fill blank Meeting created / Scheduled by.
 * Only allowed while createdAt is still empty.
 */
export function canFixBlankMeetingMeta(
  lead: Pick<Lead, 'createdBy'> | null | undefined,
  opts: { currentUser?: string | null; isAdmin?: boolean; createdAt?: string | null }
): boolean {
  if (!isBlankCreatedAt(opts.createdAt)) return false;
  if (opts.isAdmin) return true;
  return isLeadCreator(lead, opts.currentUser);
}
