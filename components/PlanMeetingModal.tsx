import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import type { Lead, FollowUp } from '../types';
import { identityMatchesUser, isLeadAccountManager, resolveAccountManagerEmail } from '../utils/leadPermissions';
import { formatUserWithEmail, getUserDisplayName } from '../utils/dataCleaning';
import {
  MEETING_PLACE_OPTIONS,
  MEETING_TYPE_OPTIONS,
  type MeetingPlace,
} from '../utils/meetingPlanOptions';
import {
  findPersonalAgencyClash,
  findTeamMeetingClash,
  formatPersonalAgencyClashMessage,
  formatSlotClashMessage,
  isManagementMeetingType,
} from '../utils/managementMeetingClash';
import { CustomDateTimePicker } from './CustomDateTimePicker';
import { activeTeamMembers, isTeamCalendarLead, teamMemberEmails } from '../utils/teamCalendar';

/** Only an admin login can search every agency. Other roles stay on their own partners. */
function canBrowseAllPartners(role?: string | null): boolean {
  const value = String(role || '').trim();
  return ['Admin', 'SuperAdmin', 'superadmin'].includes(value);
}

/** Direct partner only: logged-in user must be the lead's Account Manager. */
function isMyPartnerLead(
  lead: Lead,
  currentUser?: string | null,
  users: Array<{ email?: string; name?: string; role?: string; status?: string }> = []
): boolean {
  return isLeadAccountManager(lead, currentUser, users);
}

function sortLeadsByAgency(a: Lead, b: Lead): number {
  return String(a.agencyName || '').localeCompare(String(b.agencyName || ''), undefined, { sensitivity: 'base' });
}

interface PlanMeetingModalProps {
  leads: Lead[];
  /** Full lead list used to keep Meeting with management free of overlapping slots. */
  catalogLeads?: Lead[];
  availableUsers?: Array<{ id: string; name: string; email: string; role: string; status?: string }>;
  currentUser?: string | null;
  userRole?: string | null;
  onClose: () => void;
  onSchedule: (
    leadId: string,
    meetingDetails: Omit<FollowUp, 'id' | 'type' | 'status'> & {
      durationMinutes?: number;
      meetingLink?: string;
      placeOfMeeting?: MeetingPlace;
      meetingType?: string;
      createdBy?: string;
      createdAt?: string;
      assignedTo?: string;
      teamAudience?: 'all' | 'selected';
      teamMembers?: string[];
    }
  ) => void | boolean | Promise<void | boolean>;
}

function getLeadContacts(lead: Lead): Record<string, unknown>[] {
  const raw: unknown = lead.contacts as unknown;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') return [parsed];
    } catch {
      return [];
    }
  }
  if (raw && typeof raw === 'object') return [raw as Record<string, unknown>];
  return [];
}

function collectText(value: unknown, out: string[] = []): string[] {
  if (value == null) return out;
  if (typeof value === 'string' || typeof value === 'number') {
    out.push(String(value));
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((v) => collectText(v, out));
    return out;
  }
  if (typeof value === 'object') {
    Object.values(value).forEach((v) => collectText(v, out));
  }
  return out;
}

function leadCityLabel(lead: Lead, term = ''): string {
  const cities = getLeadContacts(lead)
    .map((c) => c?.city || c?.City)
    .filter((c) => c != null && String(c).trim())
    .map((c) => String(c).trim());
  const t = term.toLowerCase().trim();
  return (t && cities.find((c) => c.toLowerCase().includes(t))) || cities[0] || '';
}

export const PlanMeetingModal: React.FC<PlanMeetingModalProps> = ({
  leads,
  catalogLeads,
  availableUsers = [],
  currentUser,
  userRole,
  onClose,
  onSchedule,
}) => {
  const clashLeads = (Array.isArray(catalogLeads) ? catalogLeads : Array.isArray(leads) ? leads : [])
    .filter((lead) => !isTeamCalendarLead(lead));
  const managementView = canBrowseAllPartners(userRole);
  const safeUsers = Array.isArray(availableUsers) ? availableUsers : [];
  // Admin/SubAdmin: full catalog. AM and others: only agencies where current user is the AM.
  const partnerSource = useMemo(() => {
    const pool = managementView
      ? clashLeads
      : (Array.isArray(leads) ? leads : []).filter((lead) => !isTeamCalendarLead(lead));
    if (managementView) return pool;
    return pool.filter((lead) => isMyPartnerLead(lead, currentUser, safeUsers));
  }, [managementView, clashLeads, leads, currentUser, safeUsers]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [scheduledBy, setScheduledBy] = useState('');
  const [date, setDate] = useState(() => {
    const now = new Date();
    // Manual IST offset logic (original)
    now.setHours(now.getHours() + 5);
    now.setMinutes(now.getMinutes() + 30);
    return now.toISOString().slice(0, 16);
  });
  const [placeOfMeeting, setPlaceOfMeeting] = useState<MeetingPlace | ''>('');
  const [meetingType, setMeetingType] = useState('');
  const [teamAudience, setTeamAudience] = useState<'all' | 'selected'>('all');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [meetingLink, setMeetingLink] = useState('');
  const [notes, setNotes] = useState('');
  const [justScheduled, setJustScheduled] = useState(false);

  const filteredLeads = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    const matches = (l: Lead) => {
      if (!String(l.agencyName || '').trim()) return false;
      if (!term) return true;
      const nameMatch = (l.agencyName || '').toLowerCase().includes(term);
      const countryMatch = (l.country || '').toLowerCase().includes(term);
      const remarksMatch = (l.remarks || '').toLowerCase().includes(term);
      const cityMatch = getLeadContacts(l).some((c) => collectText(c).join(' ').toLowerCase().includes(term));
      return nameMatch || countryMatch || remarksMatch || cityMatch;
    };
    const mine: Lead[] = [];
    const others: Lead[] = [];
    for (const lead of partnerSource) {
      if (!matches(lead)) continue;
      if (isMyPartnerLead(lead, currentUser, safeUsers)) mine.push(lead);
      else if (managementView) others.push(lead);
    }
    mine.sort(sortLeadsByAgency);
    others.sort(sortLeadsByAgency);
    return managementView ? [...mine, ...others] : mine;
  }, [partnerSource, searchTerm, currentUser, safeUsers, managementView]);

  const selectedLead = partnerSource.find((l) => l.id === selectedLeadId)
    || clashLeads.find((l) => l.id === selectedLeadId);
  const inputDisplayValue = selectedLeadId && selectedLead ? selectedLead.agencyName || '' : searchTerm;
  const showSuggestions = !selectedLeadId && (dropdownOpen || Boolean(searchTerm.trim()));

  const accountManagerOptions = useMemo(() => {
    const byEmail = new Map<string, { email: string; name: string; role: string }>();
    for (const u of safeUsers) {
      const email = String(u.email || '').trim();
      if (!email) continue;
      byEmail.set(email.toLowerCase(), {
        email,
        name: u.name || getUserDisplayName(email, safeUsers),
        role: u.role || '',
      });
    }
    // Ensure current lead AM appears even if not in users list
    if (selectedLead?.accountManager) {
      const resolved = resolveAccountManagerEmail(selectedLead.accountManager, safeUsers);
      const key = resolved.toLowerCase();
      if (resolved && !byEmail.has(key)) {
        byEmail.set(key, {
          email: resolved,
          name: getUserDisplayName(resolved, safeUsers),
          role: 'Account Manager',
        });
      }
    }
    return Array.from(byEmail.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [safeUsers, selectedLead?.accountManager]);

  const applyLeadAccountManager = (lead: Lead | undefined | null) => {
    if (!lead) {
      setScheduledBy('');
      return;
    }
    const amEmail = resolveAccountManagerEmail(lead.accountManager, safeUsers);
    setScheduledBy(amEmail || '');
  };

  useEffect(() => {
    applyLeadAccountManager(selectedLead);
    // Re-resolve when users list loads after lead selection
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLeadId, selectedLead?.accountManager, safeUsers]);

  const isTeamMeeting = isManagementMeetingType(meetingType);
  const teamOptions = useMemo(() => activeTeamMembers(safeUsers), [safeUsers]);
  const invitedEmails = isTeamMeeting
    ? (teamAudience === 'all' ? teamMemberEmails(safeUsers) : selectedMembers)
    : [];

  const { myScheduledDateKeys, myScheduledDateLabels } = useMemo(() => {
    const me = String(currentUser || '').trim();
    if (!me) return { myScheduledDateKeys: [] as string[], myScheduledDateLabels: {} as Record<string, string> };
    const keys = new Set<string>();
    const namesByDay = new Map<string, string[]>();
    for (const lead of clashLeads) {
      const followUps = Array.isArray(lead.followUps) ? lead.followUps : [];
      for (const row of followUps) {
        if (String(row.type || '').trim().toLowerCase() !== 'meeting') continue;
        if (String(row.status || 'Planned').trim().toLowerCase() !== 'planned') continue;
        const mine = (
          identityMatchesUser(row.createdBy, me, safeUsers)
          || identityMatchesUser(row.assignedTo, me, safeUsers)
          || identityMatchesUser(lead.accountManager, me, safeUsers)
          || identityMatchesUser(lead.salesPerson, me, safeUsers)
        );
        if (!mine) continue;
        const when = new Date(String(row.date || ''));
        if (Number.isNaN(when.getTime())) continue;
        const month = String(when.getMonth() + 1).padStart(2, '0');
        const day = String(when.getDate()).padStart(2, '0');
        const key = `${when.getFullYear()}-${month}-${day}`;
        keys.add(key);
        const agency = String(lead.agencyName || '').trim();
        if (!agency) continue;
        const list = namesByDay.get(key) || [];
        if (!list.some((name) => name.toLowerCase() === agency.toLowerCase())) {
          list.push(agency);
          namesByDay.set(key, list);
        }
      }
    }
    const labels: Record<string, string> = {};
    for (const [key, names] of namesByDay) labels[key] = names.join(', ');
    return { myScheduledDateKeys: Array.from(keys), myScheduledDateLabels: labels };
  }, [clashLeads, currentUser, safeUsers]);

  const slotClash = useMemo(() => {
    if (!date) return null;
    const startIso = new Date(date).toISOString();
    if (isTeamMeeting) {
      if (!invitedEmails.length) return null;
      return findTeamMeetingClash(
        clashLeads,
        { startIso, durationMinutes },
        invitedEmails,
        safeUsers
      );
    }
    const booker = String(scheduledBy || currentUser || '').trim();
    if (!booker) return null;
    return findPersonalAgencyClash(
      clashLeads,
      { startIso, durationMinutes },
      booker,
      safeUsers
    );
  }, [clashLeads, isTeamMeeting, date, durationMinutes, invitedEmails, safeUsers, scheduledBy, currentUser]);

  const slotClashMessage = slotClash
    ? (
      isTeamMeeting
        ? formatSlotClashMessage(
          slotClash,
          getUserDisplayName(slotClash.personEmail || slotClash.scheduledBy, safeUsers)
        )
        : formatPersonalAgencyClashMessage(
          slotClash,
          getUserDisplayName(slotClash.personEmail || slotClash.scheduledBy || scheduledBy, safeUsers)
        )
    )
    : '';

  const toggleMember = (email: string) => {
    setSelectedMembers((prev) => (
      prev.some((item) => item.toLowerCase() === email.toLowerCase())
        ? prev.filter((item) => item.toLowerCase() !== email.toLowerCase())
        : [...prev, email]
    ));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (justScheduled) return;
    if (!meetingType.trim()) {
      alert('Please select Meeting type.');
      return;
    }
    if (!selectedLeadId) {
      alert('Please select an agency / agent.');
      return;
    }
    if (!scheduledBy.trim()) {
      alert('Please select the Account Manager (Scheduled by).');
      return;
    }
    if (isTeamMeeting) {
      if (!String(currentUser || '').trim()) {
        alert('Sign in before scheduling a team meeting.');
        return;
      }
      if (!invitedEmails.length) {
        alert(teamAudience === 'selected'
          ? 'Select at least one team member.'
          : 'No active team members are available to invite.');
        return;
      }
    }
    if (!placeOfMeeting) {
      alert('Please select Place of meeting (Online / In Person).');
      return;
    }
    if (slotClashMessage) {
      alert(slotClashMessage);
      return;
    }
    if (placeOfMeeting === 'Online' && !meetingLink.trim()) {
      alert('Please add a meeting URL for Online meetings.');
      return;
    }
    const createdAt = new Date().toISOString();
    try {
      const booker = scheduledBy.trim() || String(currentUser || '').trim();
      const saved = await onSchedule(selectedLeadId, {
        date: new Date(date).toISOString(),
        notes,
        durationMinutes,
        meetingLink: placeOfMeeting === 'Online' ? meetingLink.trim() : '',
        placeOfMeeting,
        meetingType: meetingType.trim(),
        createdBy: booker,
        assignedTo: booker,
        createdAt,
        teamAudience: isTeamMeeting ? teamAudience : undefined,
        teamMembers: isTeamMeeting ? invitedEmails : undefined,
      });
      if (saved === false) return;
      setJustScheduled(true);
      window.setTimeout(() => onClose(), 1600);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not schedule this meeting.';
      alert(message);
    }
  };

  const scheduleDisabled = justScheduled
    || Boolean(slotClashMessage)
    || !selectedLeadId
    || !scheduledBy.trim()
    || (isTeamMeeting && teamAudience === 'selected' && selectedMembers.length === 0);

  return (
    <Modal
      title="Plan a New Meeting"
      onClose={onClose}
      fullScreenOnMobile
      closeOnBackdrop={false}
      maxWidth="max-w-lg"
      footer={justScheduled ? null : (
        <div className="flex flex-col-reverse sm:flex-row gap-2 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="plan-meeting-form"
            disabled={scheduleDisabled}
            className="w-full flex-1 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            Schedule Meeting
          </button>
        </div>
      )}
    >
      {justScheduled ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm font-medium text-emerald-800">
          Meeting scheduled. This window will close automatically…
        </div>
      ) : null}
      <form id="plan-meeting-form" onSubmit={handleSubmit} className={`space-y-4 ${justScheduled ? 'pointer-events-none opacity-60' : ''}`}>
        <div className="meeting-field">
          <label htmlFor="planned-meeting-type">
            Meeting type <span className="text-rose-500 normal-case tracking-normal">*</span>
          </label>
          <select
            id="planned-meeting-type"
            value={meetingType}
            onChange={(e) => setMeetingType(e.target.value)}
            required
          >
            <option value="">Select meeting type…</option>
            {MEETING_TYPE_OPTIONS.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
          {isTeamMeeting ? (
            <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
              Team meeting. The time must be free of client meetings for the people who attend, and management can join only one meeting at a time.
            </p>
          ) : null}
        </div>

        <div className="space-y-4">
        <div className="meeting-field">
          <label htmlFor="lead-search">
            Agency / Agent <span className="text-rose-500 normal-case tracking-normal">*</span>
          </label>
          <div className="relative overflow-visible">
            <div className="relative">
              <input
                id="lead-search"
                type="text"
                placeholder="Search by name or city..."
                value={inputDisplayValue}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setSelectedLeadId('');
                  setDropdownOpen(true);
                }}
                onFocus={() => setDropdownOpen(true)}
                autoComplete="off"
              />
              <div className="absolute right-3 top-1/2 transform -translate-y-1/2 pointer-events-none text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </div>
            </div>
            {showSuggestions && (
              <ul
                className="mt-1 w-full max-h-56 overflow-y-auto overflow-x-hidden rounded-lg border border-slate-200 bg-white shadow-lg py-1 z-20 relative"
                role="listbox"
              >
                {filteredLeads.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-slate-500">No agency found</li>
                ) : (
                  filteredLeads.map((lead) => {
                    const city = leadCityLabel(lead, searchTerm);
                    const amLabel = lead.accountManager
                      ? formatUserWithEmail(lead.accountManager, safeUsers)
                      : '';
                    return (
                      <li
                        key={lead.id}
                        role="option"
                        aria-selected={selectedLeadId === lead.id}
                        className={`px-3 py-2 text-sm cursor-pointer ${
                          selectedLeadId === lead.id ? 'bg-indigo-50' : 'hover:bg-slate-50'
                        }`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setSelectedLeadId(lead.id);
                          setSearchTerm('');
                          setDropdownOpen(false);
                          applyLeadAccountManager(lead);
                        }}
                      >
                        <div className="font-medium text-slate-900 break-words leading-snug">
                          {lead.agencyName}
                        </div>
                        {(amLabel || city) ? (
                          <div className="mt-0.5 text-xs text-slate-600 leading-snug">
                            {amLabel ? <span className="font-medium text-slate-600">AM: {amLabel}</span> : null}
                            {amLabel && city ? ' · ' : null}
                            {city || null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })
                )}
              </ul>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
            {isTeamMeeting
              ? 'Required for Meeting with management. Pick the agency this meeting is about.'
              : managementView
                ? 'Your agencies are listed first, then others.'
                : 'Only agencies where you are the Account Manager.'}
          </p>
        </div>

        <div className="meeting-field">
          <label htmlFor="scheduled-by">
            Account Manager / Scheduled by <span className="text-rose-500 normal-case tracking-normal">*</span>
          </label>
          <select
            id="scheduled-by"
            value={(() => {
              if (!scheduledBy) return '';
              const match = accountManagerOptions.find(
                (u) =>
                  u.email.toLowerCase() === scheduledBy.toLowerCase()
                  || u.name.toLowerCase() === scheduledBy.toLowerCase()
              );
              return match?.email || scheduledBy;
            })()}
            onChange={(e) => setScheduledBy(e.target.value)}
            required
            disabled={!selectedLeadId}
          >
            <option value="">
              {selectedLeadId ? 'Select account manager…' : 'Select an agency first…'}
            </option>
            {accountManagerOptions.map((u) => (
              <option key={u.email} value={u.email}>
                {u.name}{u.role ? ` — ${u.role}` : ''} ({u.email})
              </option>
            ))}
          </select>
          {selectedLead?.accountManager ? (
            <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
              Auto-selected from lead AM:{' '}
              <span className="font-semibold text-slate-700">
                {formatUserWithEmail(scheduledBy || selectedLead.accountManager, safeUsers)}
              </span>
            </p>
          ) : selectedLeadId ? (
            <p className="mt-1 text-xs text-amber-700 normal-case tracking-normal font-normal">
              This lead has no Account Manager set — choose one before scheduling.
            </p>
          ) : null}
        </div>

        {isTeamMeeting ? (
          <div className="meeting-field">
            <span className="block">
              Who should attend <span className="text-rose-500 normal-case tracking-normal">*</span>
            </span>
            <div className="mt-2 space-y-2">
              <label className="team-choice">
                <input
                  type="radio"
                  name="team-audience"
                  checked={teamAudience === 'all'}
                  onChange={() => setTeamAudience('all')}
                />
                <span>All team members ({teamOptions.length})</span>
              </label>
              <label className="team-choice">
                <input
                  type="radio"
                  name="team-audience"
                  checked={teamAudience === 'selected'}
                  onChange={() => setTeamAudience('selected')}
                />
                <span>Selected team members</span>
              </label>
            </div>
            {teamAudience === 'selected' ? (
              <div className="team-member-list mt-2">
                {teamOptions.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-slate-500 normal-case tracking-normal font-normal">No active team members found.</p>
                ) : teamOptions.map((user) => {
                  const email = String(user.email || '').trim();
                  const checked = selectedMembers.some((item) => item.toLowerCase() === email.toLowerCase());
                  return (
                    <label key={email} className="team-choice px-3 py-2 border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        onChange={() => toggleMember(email)}
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {user.name || getUserDisplayName(email, safeUsers)}
                        {user.role ? ` — ${user.role}` : ''} ({email})
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : null}
            <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
              Booked by {currentUser ? formatUserWithEmail(currentUser, safeUsers) : 'you'}.
            </p>
          </div>
        ) : null}
        </div>

        <div className="meeting-field">
          <label htmlFor="meeting-date">Date & Time</label>
          <CustomDateTimePicker
            id="meeting-date"
            value={date}
            onChange={setDate}
            commitOnApply
            closeOnOutsideClick={false}
            inlinePanel
            markedDates={myScheduledDateKeys}
            markedDateLabels={myScheduledDateLabels}
            required
          />
        </div>

        <div className="meeting-field">
          <label htmlFor="place-of-meeting">
            Place of meeting <span className="text-rose-500 normal-case tracking-normal">*</span>
          </label>
          <select
            id="place-of-meeting"
            value={placeOfMeeting}
            onChange={(e) => {
              const next = e.target.value as MeetingPlace | '';
              setPlaceOfMeeting(next);
              if (next === 'In Person') setMeetingLink('');
            }}
            required
          >
            <option value="">Select Online or In Person…</option>
            {MEETING_PLACE_OPTIONS.map((place) => (
              <option key={place} value={place}>{place}</option>
            ))}
          </select>
        </div>

        <div className="meeting-field">
          <label htmlFor="meeting-duration">Duration (minutes)</label>
          <input
            id="meeting-duration"
            type="number"
            min={15}
            max={480}
            step={15}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)}
          />
          {!slotClashMessage && date ? (
            <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
              {isTeamMeeting
                ? (invitedEmails.length > 0 ? 'This time is free for the people attending.' : '')
                : (scheduledBy ? 'This time is free of other agency meetings for the scheduled person.' : '')}
            </p>
          ) : null}
          {isTeamMeeting && teamAudience === 'selected' && selectedMembers.length === 0 ? (
            <p className="mt-1 text-xs text-amber-700 normal-case tracking-normal font-normal">
              Select the team members who should attend.
            </p>
          ) : null}
          {slotClashMessage ? (
            <p className="mt-2 whitespace-pre-line rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 normal-case tracking-normal">
              {slotClashMessage}
            </p>
          ) : null}
        </div>

        {placeOfMeeting === 'Online' ? (
          <div className="meeting-field">
            <label htmlFor="meeting-link">
              Meeting URL <span className="text-rose-500 normal-case tracking-normal">*</span>
            </label>
            <input
              id="meeting-link"
              type="url"
              value={meetingLink}
              onChange={(e) => setMeetingLink(e.target.value)}
              placeholder="https://zoom.us/j/… or meet.google.com/…"
              inputMode="url"
              autoComplete="url"
              required
            />
            <p className="mt-1 text-xs text-slate-500 normal-case tracking-normal font-normal">
              Required for Online meetings. Zoom, Google Meet, Teams, etc.
            </p>
          </div>
        ) : placeOfMeeting === 'In Person' ? (
          <p className="text-xs text-slate-500 normal-case tracking-normal font-normal rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            In Person meeting — no meeting URL needed.
          </p>
        ) : null}

        <div className="meeting-field">
          <label htmlFor="meeting-notes">Notes / Agenda</label>
          <textarea
            id="meeting-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="e.g., Discuss partnership agreement..."
          />
        </div>
      </form>
    </Modal>
  );
};
