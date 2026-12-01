import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import type { Lead, FollowUp } from '../types';
import { resolveAccountManagerEmail } from '../utils/leadPermissions';
import { formatUserWithEmail, getUserDisplayName } from '../utils/dataCleaning';
import {
  MEETING_PLACE_OPTIONS,
  MEETING_TYPE_OPTIONS,
  type MeetingPlace,
} from '../utils/meetingPlanOptions';

interface PlanMeetingModalProps {
  leads: Lead[];
  availableUsers?: Array<{ id: string; name: string; email: string; role: string }>;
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
    }
  ) => void;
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
  availableUsers = [],
  onClose,
  onSchedule,
}) => {
  const safeLeads = Array.isArray(leads) ? leads : [];
  const safeUsers = Array.isArray(availableUsers) ? availableUsers : [];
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
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [meetingLink, setMeetingLink] = useState('');
  const [notes, setNotes] = useState('');
  const [justScheduled, setJustScheduled] = useState(false);

  const filteredLeads = useMemo(() => {
    if (!searchTerm.trim()) return safeLeads;
    const term = searchTerm.toLowerCase().trim();
    return safeLeads.filter((l) => {
      const nameMatch = (l.agencyName || '').toLowerCase().includes(term);
      const countryMatch = (l.country || '').toLowerCase().includes(term);
      const remarksMatch = (l.remarks || '').toLowerCase().includes(term);
      const cityMatch = getLeadContacts(l).some((c) => collectText(c).join(' ').toLowerCase().includes(term));
      return nameMatch || countryMatch || remarksMatch || cityMatch;
    });
  }, [safeLeads, searchTerm]);

  const selectedLead = safeLeads.find((l) => l.id === selectedLeadId);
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (justScheduled) return;
    if (!selectedLeadId) {
      alert('Please select an agency.');
      return;
    }
    if (!scheduledBy.trim()) {
      alert('Please select the Account Manager (Scheduled by).');
      return;
    }
    if (!placeOfMeeting) {
      alert('Please select Place of meeting (Online / In Person).');
      return;
    }
    if (!meetingType.trim()) {
      alert('Please select Meeting type.');
      return;
    }
    if (placeOfMeeting === 'Online' && !meetingLink.trim()) {
      alert('Please add a meeting URL for Online meetings.');
      return;
    }
    const createdAt = new Date().toISOString();
    onSchedule(selectedLeadId, {
      date: new Date(date).toISOString(),
      notes,
      durationMinutes,
      meetingLink: placeOfMeeting === 'Online' ? meetingLink.trim() : '',
      placeOfMeeting,
      meetingType: meetingType.trim(),
      createdBy: scheduledBy.trim(),
      assignedTo: scheduledBy.trim(),
      createdAt,
    });
    setJustScheduled(true);
    window.setTimeout(() => onClose(), 1600);
  };

  return (
    <Modal title="Plan a New Meeting" onClose={onClose} fullScreenOnMobile maxWidth="max-w-lg">
      {justScheduled ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm font-medium text-emerald-800">
          Meeting scheduled. This window will close automatically…
        </div>
      ) : null}
      <form onSubmit={handleSubmit} className={`space-y-4 ${justScheduled ? 'pointer-events-none opacity-60' : ''}`}>
        <div className="meeting-field">
          <label htmlFor="lead-search">
            Agency / Partner <span className="text-rose-500 normal-case tracking-normal">*</span>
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
                className="mt-1 w-full max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg py-1 z-20 relative"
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
                      className={`px-3 py-2.5 text-sm cursor-pointer ${
                        selectedLeadId === lead.id ? 'bg-indigo-50' : 'hover:bg-slate-50'
                      }`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSelectedLeadId(lead.id);
                        setSearchTerm('');
                        setDropdownOpen(false);
                        // Admin/any planner: picking a client immediately selects that lead's AM
                        applyLeadAccountManager(lead);
                      }}
                    >
                      <div className="font-medium text-slate-900 break-words">{lead.agencyName}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {amLabel ? <span className="text-rose-700 font-medium">AM: {amLabel}</span> : null}
                        {amLabel && city ? ' · ' : null}
                        {city || null}
                      </div>
                    </li>
                    );
                  })
                )}
              </ul>
            )}
          </div>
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

        <div className="meeting-field">
          <label htmlFor="meeting-date">Date & Time</label>
          <input
            id="meeting-date"
            type="datetime-local"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            min={new Date().toISOString().slice(0, 16)}
            required
          />
        </div>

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
            rows={3}
            placeholder="e.g., Discuss partnership agreement..."
          />
        </div>

        <div className="flex flex-col-reverse sm:flex-row gap-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={justScheduled}
            className="w-full flex-1 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            {justScheduled ? 'Scheduled…' : 'Schedule Meeting'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
