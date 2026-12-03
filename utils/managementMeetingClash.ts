import { readMeetingTypeMark } from './scheduledMeeting';
import { MANAGEMENT_MEETING_TYPE } from './meetingPlanOptions';
import { identityMatchesUser, type UserLike } from './leadPermissions';
import { isTeamCalendarLead } from './teamCalendar';

export type ManagementMeetingRow = {
  id?: string;
  type?: string;
  status?: string;
  date?: string;
  notes?: string;
  meetingType?: string;
  createdBy?: string;
  assignedTo?: string;
};

export type ManagementClashLead = {
  id: string;
  agencyName?: string;
  accountManager?: string;
  salesPerson?: string;
  tags?: string[];
  followUps?: ManagementMeetingRow[];
};

export type ManagementSlotClash = {
  leadId: string;
  followUpId: string;
  agencyName: string;
  scheduledBy: string;
  personEmail?: string;
  start: Date;
  end: Date;
  kind: 'management' | 'client';
};

const TYPE_KEY = MANAGEMENT_MEETING_TYPE.toLowerCase();

export function isManagementMeetingType(value?: string | null): boolean {
  return String(value || '').trim().toLowerCase() === TYPE_KEY;
}

export function meetingDurationMinutes(notes?: string | null, explicit?: number): number {
  if (explicit && explicit > 0) return explicit;
  const match = String(notes || '').match(/Duration:\s*(\d+)\s*min/i);
  const parsed = match ? Number(match[1]) : 60;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
}

function resolvedMeetingType(row: ManagementMeetingRow): string {
  return String(row.meetingType || readMeetingTypeMark(row.notes) || '').trim();
}

function isPlannedManagementMeeting(row: ManagementMeetingRow): boolean {
  if (String(row.type || 'Meeting').trim().toLowerCase() !== 'meeting') return false;
  if (String(row.status || 'Planned').trim().toLowerCase() !== 'planned') return false;
  return isManagementMeetingType(resolvedMeetingType(row));
}

function slotWindow(startIso: string, durationMinutes: number): { start: number; end: number } | null {
  const start = new Date(startIso).getTime();
  if (!Number.isFinite(start)) return null;
  const minutes = durationMinutes > 0 ? durationMinutes : 60;
  return { start, end: start + minutes * 60_000 };
}

export function findManagementMeetingClash(
  leads: ManagementClashLead[] | null | undefined,
  slot: {
    startIso: string;
    durationMinutes?: number;
    notes?: string;
    ignore?: { leadId?: string; followUpId?: string };
  }
): ManagementSlotClash | null {
  const requested = slotWindow(slot.startIso, meetingDurationMinutes(slot.notes, slot.durationMinutes));
  if (!requested) return null;
  const ignoreLead = String(slot.ignore?.leadId || '');
  const ignoreId = String(slot.ignore?.followUpId || '');
  let clash: ManagementSlotClash | null = null;

  for (const lead of Array.isArray(leads) ? leads : []) {
    const followUps = Array.isArray(lead.followUps) ? lead.followUps : [];
    for (const row of followUps) {
      if (!isPlannedManagementMeeting(row)) continue;
      const followUpId = String(row.id || '');
      if (ignoreId && followUpId === ignoreId && String(lead.id) === ignoreLead) continue;
      const existing = slotWindow(String(row.date || ''), meetingDurationMinutes(row.notes));
      if (!existing) continue;
      const overlaps = requested.start < existing.end && existing.start < requested.end;
      if (!overlaps) continue;
      const next: ManagementSlotClash = {
        leadId: String(lead.id),
        followUpId,
        agencyName: String(lead.agencyName || 'Another agency').trim() || 'Another agency',
        scheduledBy: String(row.createdBy || row.assignedTo || '').trim(),
        start: new Date(existing.start),
        end: new Date(existing.end),
        kind: 'management',
      };
      if (!clash || next.start.getTime() < clash.start.getTime()) clash = next;
    }
  }
  return clash;
}

export function formatManagementClashMessage(
  clash: ManagementSlotClash,
  scheduledByLabel?: string
): string {
  const start = clash.start.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const end = clash.end.toLocaleTimeString([], { timeStyle: 'short' });
  const label = String(scheduledByLabel || '').trim();
  const who = label && label !== 'N/A' ? label : (clash.scheduledBy || 'Another teammate');
  return [
    'This time is already booked for Meeting with management.',
    `${who} has ${clash.agencyName} from ${start} to ${end}.`,
    'Choose another time. Management can join only one meeting at a time.',
  ].join('\n');
}

function isPlannedClientMeeting(row: ManagementMeetingRow, lead: ManagementClashLead): boolean {
  if (isTeamCalendarLead(lead)) return false;
  if (String(row.type || 'Meeting').trim().toLowerCase() !== 'meeting') return false;
  if (String(row.status || 'Planned').trim().toLowerCase() !== 'planned') return false;
  return !isManagementMeetingType(resolvedMeetingType(row));
}

function personIsOnClientMeeting(
  email: string,
  row: ManagementMeetingRow,
  lead: ManagementClashLead,
  users: UserLike[]
): boolean {
  return [row.createdBy, row.assignedTo, lead.accountManager, lead.salesPerson].some((value) =>
    identityMatchesUser(value, email, users)
  );
}

/** Planned client meeting that overlaps this slot for someone on the invite list. */
export function findClientMeetingClash(
  leads: ManagementClashLead[] | null | undefined,
  slot: {
    startIso: string;
    durationMinutes?: number;
    notes?: string;
    ignore?: { leadId?: string; followUpId?: string };
  },
  participantEmails: string[],
  users: UserLike[] = []
): ManagementSlotClash | null {
  const requested = slotWindow(slot.startIso, meetingDurationMinutes(slot.notes, slot.durationMinutes));
  if (!requested) return null;
  const people = participantEmails.map((email) => String(email || '').trim()).filter(Boolean);
  if (!people.length) return null;
  const ignoreLead = String(slot.ignore?.leadId || '');
  const ignoreId = String(slot.ignore?.followUpId || '');
  let clash: ManagementSlotClash | null = null;

  for (const lead of Array.isArray(leads) ? leads : []) {
    const followUps = Array.isArray(lead.followUps) ? lead.followUps : [];
    for (const row of followUps) {
      if (!isPlannedClientMeeting(row, lead)) continue;
      const followUpId = String(row.id || '');
      if (ignoreId && followUpId === ignoreId && String(lead.id) === ignoreLead) continue;
      const busyPerson = people.find((email) => personIsOnClientMeeting(email, row, lead, users));
      if (!busyPerson) continue;
      const existing = slotWindow(String(row.date || ''), meetingDurationMinutes(row.notes));
      if (!existing) continue;
      const overlaps = requested.start < existing.end && existing.start < requested.end;
      if (!overlaps) continue;
      const next: ManagementSlotClash = {
        leadId: String(lead.id),
        followUpId,
        agencyName: String(lead.agencyName || 'A client').trim() || 'A client',
        scheduledBy: String(row.createdBy || row.assignedTo || '').trim(),
        personEmail: busyPerson,
        start: new Date(existing.start),
        end: new Date(existing.end),
        kind: 'client',
      };
      if (!clash || next.start.getTime() < clash.start.getTime()) clash = next;
    }
  }
  return clash;
}

export function formatClientClashMessage(
  clash: ManagementSlotClash,
  personLabel?: string
): string {
  const start = clash.start.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const end = clash.end.toLocaleTimeString([], { timeStyle: 'short' });
  const label = String(personLabel || '').trim();
  const who = label && label !== 'N/A' ? label : (clash.personEmail || clash.scheduledBy || 'A team member');
  return [
    'This time clashes with a client meeting.',
    `${who} already has ${clash.agencyName} from ${start} to ${end}.`,
    'Choose another time so the team is free.',
  ].join('\n');
}

export function findTeamMeetingClash(
  leads: ManagementClashLead[] | null | undefined,
  slot: {
    startIso: string;
    durationMinutes?: number;
    notes?: string;
    ignore?: { leadId?: string; followUpId?: string };
  },
  participantEmails: string[],
  users: UserLike[] = []
): ManagementSlotClash | null {
  return findClientMeetingClash(leads, slot, participantEmails, users)
    || findManagementMeetingClash(leads, slot);
}

/**
 * Same person already has a planned agency/client meeting overlapping this slot.
 * Used when booking a normal client meeting (not Meeting with management).
 */
export function findPersonalAgencyClash(
  leads: ManagementClashLead[] | null | undefined,
  slot: {
    startIso: string;
    durationMinutes?: number;
    notes?: string;
    ignore?: { leadId?: string; followUpId?: string };
  },
  personEmail: string,
  users: UserLike[] = []
): ManagementSlotClash | null {
  const email = String(personEmail || '').trim();
  if (!email) return null;
  return findClientMeetingClash(leads, slot, [email], users);
}

export function formatPersonalAgencyClashMessage(
  clash: ManagementSlotClash,
  personLabel?: string
): string {
  const start = clash.start.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const end = clash.end.toLocaleTimeString([], { timeStyle: 'short' });
  const label = String(personLabel || '').trim();
  const who = label && label !== 'N/A' ? label : (clash.personEmail || clash.scheduledBy || 'You');
  return [
    'This time conflicts with another agency meeting.',
    `${who} already has ${clash.agencyName} from ${start} to ${end}.`,
    'Choose another time so there is no overlap.',
  ].join('\n');
}

export function formatSlotClashMessage(
  clash: ManagementSlotClash,
  personLabel?: string
): string {
  return clash.kind === 'client'
    ? formatClientClashMessage(clash, personLabel)
    : formatManagementClashMessage(clash, personLabel);
}
