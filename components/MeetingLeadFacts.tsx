import React, { useLayoutEffect, useRef, useState } from 'react';
import type { FollowUp, Lead } from '../types';
import { getUserDisplayName } from '../utils/dataCleaning';

const STATUS_COLORS: Record<string, string> = {
  New: 'bg-blue-100 text-blue-800 border-blue-200',
  'In Pipeline': 'bg-amber-100 text-amber-800 border-amber-200',
  'ICP Qualified': 'bg-purple-100 text-purple-800 border-purple-200',
  'Portal Deactivated': 'bg-orange-100 text-orange-800 border-orange-200',
  Onboarded: 'bg-green-100 text-green-800 border-green-200',
  Lost: 'bg-red-100 text-red-800 border-red-200',
  'MOU Signature Pending': 'bg-yellow-100 text-yellow-800 border-yellow-200',
  'Agent Portal Created': 'bg-indigo-100 text-indigo-800 border-indigo-200',
  'Agent Portal Reactivated': 'bg-teal-100 text-teal-800 border-teal-200',
};

const TIER_COLORS: Record<string, string> = {
  Diamond: 'bg-sky-100 text-sky-800 border-sky-200',
  Gold: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  Silver: 'bg-slate-200 text-slate-800 border-slate-300',
  Bronze: 'bg-orange-200 text-orange-900 border-orange-300',
  Beginner: 'bg-gray-100 text-gray-800 border-gray-200',
};

function looksLikePhone(value: string): boolean {
  return /^[\d\s+\-()]{7,}$/.test(value.trim());
}

function primaryContact(lead: Lead) {
  const contacts = Array.isArray(lead.contacts) ? lead.contacts : [];
  const withName = contacts.find((contact) => {
    const name = String(contact.name || contact.pocName || '').trim();
    return Boolean(name) && !looksLikePhone(name);
  });
  if (withName) return withName;
  return (
    contacts.find((contact) =>
      String(contact.name || contact.pocName || contact.phone || contact.city || contact.state || '').trim()
    ) || null
  );
}

function cityAndState(lead: Lead): string {
  const contacts = Array.isArray(lead.contacts) ? lead.contacts : [];
  for (const contact of contacts) {
    const parts = [contact.city, contact.state].map((value) => String(value || '').trim()).filter(Boolean);
    if (parts.length) return parts.join(', ');
  }
  return '';
}

function safeFollowUps(lead: Lead): FollowUp[] {
  return Array.isArray(lead.followUps) ? lead.followUps : [];
}

function latestPastFollowUp(lead: Lead): FollowUp | null {
  const now = Date.now();
  let best: FollowUp | null = null;
  let bestTime = 0;
  for (const followUp of safeFollowUps(lead)) {
    const time = new Date(followUp.date || '').getTime();
    if (!Number.isFinite(time) || time > now) continue;
    if (time >= bestTime) {
      bestTime = time;
      best = followUp;
    }
  }
  return best;
}

function isEndNoteLine(line: string): boolean {
  return /^(remarks(\s*\d+)?|end\s*notes?|outcome\s*comments?)\b/i.test(line)
    || /^rescheduled\b/i.test(line)
    || /^outcome\s*:/i.test(line);
}

/** First block is the start note. Remarks / outcome / reschedule lines are the end note. */
export function splitStartAndEndNotes(text: string): { startNote: string; endNote: string } {
  const lines = String(text || '')
    .replace(/^Notes:\s*/i, '')
    .split(/\n+/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean);
  const start: string[] = [];
  const end: string[] = [];
  let inEnd = false;
  for (const line of lines) {
    if (!inEnd && isEndNoteLine(line)) inEnd = true;
    if (inEnd) end.push(line);
    else start.push(line);
  }
  return { startNote: start.join('\n').trim(), endNote: end.join('\n').trim() };
}

/** Split packed meeting notes into AM/Admin-facing highlight fields. */
/** Colour set for the meeting outcome box, keyed by outcome status. */
export function getOutcomeTone(outcome: string): {
  box: string;
  label: string;
  value: string;
} {
  const key = String(outcome || '').trim().toLowerCase();
  if (/cancel/.test(key)) {
    return { box: 'bg-rose-50', label: 'text-rose-700/80', value: 'text-rose-950' };
  }
  if (/resched/.test(key)) {
    return { box: 'bg-amber-50', label: 'text-amber-700/80', value: 'text-amber-950' };
  }
  if (/no.?show/.test(key)) {
    return { box: 'bg-orange-50', label: 'text-orange-700/80', value: 'text-orange-950' };
  }
  if (/online/.test(key)) {
    return { box: 'bg-indigo-50', label: 'text-indigo-700/80', value: 'text-indigo-950' };
  }
  if (/success|complete|done|won|closed/.test(key)) {
    return { box: 'bg-emerald-50', label: 'text-emerald-700/80', value: 'text-emerald-950' };
  }
  return { box: 'bg-slate-50', label: 'text-slate-500', value: 'text-slate-800' };
}

export function parseMeetingNotesMeta(notes: string, explicitEndNotes = ''): {
  durationLabel: string;
  rescheduleReason: string;
  outcomeLine: string;
  startNote: string;
  endNote: string;
} {
  let text = String(notes || '').trim();
  let durationLabel = '';
  let rescheduleReason = '';
  let outcomeLine = '';

  const durationMatch = text.match(/Duration:\s*(\d+)\s*min\.?/i);
  if (durationMatch) {
    durationLabel = `${durationMatch[1]} min`;
  }
  text = text.replace(/Duration:\s*\d+\s*min\.?/gi, ' ').trim();

  const rescheduleMatches = [...text.matchAll(/Rescheduled\s*\(([^)]+)\)\s*:\s*([^\n]+)/gi)];
  if (rescheduleMatches.length) {
    rescheduleReason = rescheduleMatches.map((match) => String(match[2] || '').trim()).filter(Boolean).join('\n');
    text = text.replace(/Rescheduled\s*\([^)]+\)\s*:\s*[^\n]+/gi, ' ').trim();
  }
  const outcomeMatch = text.match(/Outcome:\s*([^\n]+)/i);
  if (outcomeMatch) {
    outcomeLine = String(outcomeMatch[1] || '').trim();
    text = text.replace(outcomeMatch[0], ' ').trim();
  }

  const split = splitStartAndEndNotes(text);
  const extraEnd = String(explicitEndNotes || '').trim();
  const endParts = [split.endNote, extraEnd].filter(Boolean);
  return {
    durationLabel,
    rescheduleReason,
    outcomeLine,
    startNote: split.startNote,
    endNote: endParts.join('\n').trim(),
  };
}

function NoteClamp({ label, text }: { label: string; text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  const value = String(text || '').trim();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded || !value) return;
    setCanExpand(el.scrollHeight > el.clientHeight + 2);
  }, [value, expanded]);

  if (!value) return null;
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p
        ref={ref}
        className={`mt-0.5 text-sm font-medium text-slate-800 whitespace-pre-wrap break-words ${expanded ? '' : 'line-clamp-2'}`}
      >
        {value}
      </p>
      {(canExpand || expanded) ? (
        <button
          type="button"
          className="mt-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((open) => !open);
          }}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

function Badge({ value, tone }: { value: string; tone: string }) {
  if (!value) return null;
  return (
    <span className={`inline-flex max-w-full truncate rounded-md border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>
      {value}
    </span>
  );
}

function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 text-sm font-semibold text-slate-900 break-words leading-snug">{children}</div>
    </div>
  );
}

export function findLeadForMeeting(
  leads: Lead[] | undefined,
  leadId?: string,
  agencyName?: string
): Lead | null {
  const list = Array.isArray(leads) ? leads : [];
  const id = String(leadId || '').trim();
  if (id) {
    const byId = list.find((lead) => String(lead.id) === id);
    if (byId) return byId;
  }
  const name = String(agencyName || '').trim().toLowerCase();
  if (!name) return null;
  return list.find((lead) => String(lead.agencyName || '').trim().toLowerCase() === name) || null;
}

/** Lead facts highlighted for AM/Admin meeting cards. */
export const MeetingLeadFacts: React.FC<{
  lead?: Lead | null;
  meetingNotes?: string;
  /** End-of-meeting comments, kept separate from the start note. */
  endNotes?: string;
  /** Check-in / completion outcome shown beside Duration. */
  meetingOutcome?: string;
  onOpenFollowUps?: (lead: Lead) => void;
  /** Completed-meeting card and details: duration, outcome, and notes only. */
  meetingOnly?: boolean;
}> = ({ lead, meetingNotes, endNotes, meetingOutcome, onOpenFollowUps, meetingOnly = false }) => {
  if (!lead) return null;

  const followUps = safeFollowUps(lead);
  const followUpCount = followUps.length;
  const latest = latestPastFollowUp(lead);
  const lastFollowUpDate = latest?.date
    ? new Date(latest.date).toLocaleDateString([], { dateStyle: 'medium' })
    : '';
  const lastFollowUpType = String(latest?.type || '').trim();
  const tags = (Array.isArray(lead.tags) ? lead.tags : []).map((tag) => String(tag || '').trim()).filter(Boolean);
  const status = String(lead.status || '').trim();
  const tier = String(lead.agentCategory || '').trim();
  const am = String(lead.accountManager || '').trim();
  const sales = String(lead.salesPerson || '').trim();
  const location = cityAndState(lead);
  const contact = primaryContact(lead);
  const pocNameRaw = String(contact?.name || contact?.pocName || '').trim();
  const pocPhone = String(contact?.phone || '').trim();
  const pocName = pocNameRaw && !looksLikePhone(pocNameRaw) ? pocNameRaw : '';
  const phoneForCall = pocPhone || (looksLikePhone(pocNameRaw) ? pocNameRaw : '');
  const statusTone = STATUS_COLORS[status] || 'bg-gray-100 text-gray-800 border-gray-200';
  const tierTone = TIER_COLORS[tier] || 'bg-gray-100 text-gray-800 border-gray-200';
  const notesMeta = parseMeetingNotesMeta(meetingNotes || '', endNotes || '');
  const outcomeLabel = String(meetingOutcome || notesMeta.outcomeLine || '')
    .trim()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  const outcomeTone = getOutcomeTone(outcomeLabel);
  const hasNotesMeta = Boolean(
    notesMeta.durationLabel
    || notesMeta.rescheduleReason
    || outcomeLabel
    || notesMeta.startNote
    || notesMeta.endNote
  );
  const canOpenFollowUps = followUpCount > 0 && typeof onOpenFollowUps === 'function';

  if (meetingOnly) {
    if (!hasNotesMeta) return null;
    return (
      <div className="mt-2 w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-slate-100">
          {notesMeta.durationLabel ? (
            <div className="bg-violet-50 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700/80">Duration</p>
              <p className="mt-0.5 text-sm font-bold text-violet-950 tabular-nums">{notesMeta.durationLabel}</p>
            </div>
          ) : null}
          {notesMeta.rescheduleReason ? (
            <div className={`bg-sky-50 px-3 py-2.5 ${notesMeta.durationLabel ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
              <p className="text-[10px] font-bold uppercase tracking-wider text-sky-700/80">Reschedule reason</p>
              <p className="mt-0.5 text-sm font-semibold text-sky-950 break-words">{notesMeta.rescheduleReason}</p>
            </div>
          ) : outcomeLabel ? (
            <div className={`${outcomeTone.box} px-3 py-2.5 ${notesMeta.durationLabel ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider ${outcomeTone.label}`}>Meeting outcome</p>
              <p className={`mt-0.5 text-sm font-bold break-words ${outcomeTone.value}`}>{outcomeLabel}</p>
            </div>
          ) : null}
          {(notesMeta.startNote || notesMeta.endNote) ? (
            <div className="bg-white px-3 py-2.5 sm:col-span-3 space-y-2.5">
              <NoteClamp label="Start note" text={notesMeta.startNote} />
              <NoteClamp label="End note" text={notesMeta.endNote} />
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2 w-full rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-slate-50 border-b border-slate-100">
        <Badge value={status} tone={statusTone} />
        <Badge value={tier} tone={tierTone} />
        {tags.slice(0, 3).map((tag) => (
          <span
            key={tag}
            className="inline-flex rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600"
          >
            {tag}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-100">
        <div className="bg-indigo-50/60 px-3 py-2.5">
          <MetaItem label="Primary POC">
            {pocName || phoneForCall ? (
              <div className="space-y-0.5">
                {pocName ? <div>{pocName}</div> : null}
                {phoneForCall ? (
                  <a
                    href={`tel:${phoneForCall.replace(/[^\d+]/g, '')}`}
                    className="inline-flex text-indigo-700 hover:text-indigo-900 font-bold tracking-wide"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {phoneForCall}
                  </a>
                ) : null}
              </div>
            ) : (
              <span className="text-slate-400 font-medium">—</span>
            )}
          </MetaItem>
        </div>

        <button
          type="button"
          disabled={!canOpenFollowUps}
          onClick={(event) => {
            event.stopPropagation();
            if (canOpenFollowUps) onOpenFollowUps!(lead);
          }}
          title={canOpenFollowUps ? `Open ${followUpCount} follow-up${followUpCount === 1 ? '' : 's'} for ${lead.agencyName}` : 'No follow-ups'}
          className={`bg-emerald-50/70 px-3 py-2.5 text-left min-w-0 ${
            canOpenFollowUps ? 'hover:bg-emerald-100 cursor-pointer' : 'cursor-default'
          }`}
        >
          <MetaItem label="Follow-ups">
            <span className={`tabular-nums ${canOpenFollowUps ? 'text-emerald-800' : ''}`}>
              {followUpCount}
            </span>
            {canOpenFollowUps ? (
              <span className="ml-1 text-[11px] font-semibold text-emerald-700 underline underline-offset-2">
                view
              </span>
            ) : null}
          </MetaItem>
          <p className="mt-1 text-[11px] font-medium text-slate-600">
            {lastFollowUpDate
              ? `${lastFollowUpType ? `${lastFollowUpType} · ` : ''}last ${lastFollowUpDate}`
              : 'No past follow-ups'}
          </p>
        </button>

        <div className="bg-white px-3 py-2.5">
          <MetaItem label="City & State">
            {location || <span className="text-slate-400 font-medium">—</span>}
          </MetaItem>
        </div>

        <div className="bg-white px-3 py-2.5">
          <MetaItem label="Account manager">
            {am ? getUserDisplayName(am) : <span className="text-slate-400 font-medium">—</span>}
          </MetaItem>
          {sales ? (
            <p className="mt-1.5 text-[11px] font-medium text-slate-500">
              Sales: <span className="font-semibold text-slate-700">{getUserDisplayName(sales)}</span>
            </p>
          ) : null}
        </div>
      </div>

      {hasNotesMeta ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-slate-100 border-t border-slate-100">
          {notesMeta.durationLabel ? (
            <div className="bg-violet-50 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700/80">Duration</p>
              <p className="mt-0.5 text-sm font-bold text-violet-950 tabular-nums">{notesMeta.durationLabel}</p>
            </div>
          ) : null}
          {notesMeta.rescheduleReason ? (
            <div className={`bg-sky-50 px-3 py-2.5 ${notesMeta.durationLabel ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
              <p className="text-[10px] font-bold uppercase tracking-wider text-sky-700/80">Reschedule reason</p>
              <p className="mt-0.5 text-sm font-semibold text-sky-950 break-words">{notesMeta.rescheduleReason}</p>
            </div>
          ) : outcomeLabel ? (
            <div className={`${outcomeTone.box} px-3 py-2.5 ${notesMeta.durationLabel ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider ${outcomeTone.label}`}>Meeting outcome</p>
              <p className={`mt-0.5 text-sm font-bold break-words ${outcomeTone.value}`}>{outcomeLabel}</p>
            </div>
          ) : notesMeta.durationLabel ? (
            <div className="bg-slate-50 px-3 py-2.5 sm:col-span-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Meeting outcome</p>
              <p className="mt-0.5 text-sm font-medium text-slate-400">—</p>
            </div>
          ) : null}
          {(notesMeta.startNote || notesMeta.endNote) ? (
            <div className="bg-white px-3 py-2.5 sm:col-span-3 space-y-2.5">
              <NoteClamp label="Start note" text={notesMeta.startNote} />
              <NoteClamp label="End note" text={notesMeta.endNote} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
