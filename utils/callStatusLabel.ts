export type CallStatusKey =
  | 'answered'
  | 'not-connected'
  | 'agent-no-answer'
  | 'customer-no-answer'
  | 'busy'
  | 'voicemail'
  | 'failed'
  | 'cancelled'
  | 'no-ring';

const STATUS_LABEL: Record<CallStatusKey, string> = {
  answered: 'Connected',
  'not-connected': 'Not connected',
  'agent-no-answer': "CRM User didn't pick up",
  'customer-no-answer': 'Customer did not pick up',
  busy: 'Customer phone Busy',
  voicemail: 'Customer phone on Voicemail',
  failed: 'Call failed',
  cancelled: 'Call Cancelled',
  'no-ring': '',
};

function textHas(value: string, pattern: RegExp): boolean {
  return pattern.test(value);
}

/** Pull the raw Kommuno result out of a note such as "Kommuno OUTGOING | notpatched | session …". */
function kommunoReasonToken(notes?: string | null): string {
  const parts = String(notes || '').split('|').map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    if (/^kommuno\b/i.test(part)) continue;
    if (/^session\b/i.test(part)) continue;
    if (/^recording\b/i.test(part)) continue;
    if (/^ended by\b/i.test(part)) continue;
    if (/^reason:/i.test(part)) continue;
    return part.toLowerCase().replace(/[\s_-]+/g, '');
  }
  return '';
}

function notConnected(why: string): { key: CallStatusKey; label: string } {
  const reason = why.trim();
  if (!reason) return { key: 'not-connected', label: STATUS_LABEL['not-connected'] };
  return {
    key: 'not-connected',
    label: reason.charAt(0).toUpperCase() + reason.slice(1),
  };
}

/** Map a stored outcome, or the Kommuno text kept in notes, to a real call result. */
export function resolveCallStatus(outcome?: string | null, notes?: string | null): { key: CallStatusKey; label: string } {
  const code = String(outcome || '').trim().toLowerCase();
  const text = `${code} ${String(notes || '')}`.toLowerCase();
  const token = kommunoReasonToken(notes);
  const connected = textHas(text, /\b(answered|patched|connected|completed)\b/) && !textHas(text, /not\s?patch|unpatch|not\s?answer|not\s?connect|abandon/);
  if (code === 'answered' || connected || /reason:\s*answered|reason:\s*connected/.test(text)) {
    return { key: 'answered', label: STATUS_LABEL.answered };
  }
  if (code === 'agent-no-answer' || /crm user didn.?t pick|agent did not pick|agent.{0,20}not answer/.test(text)) {
    return { key: 'agent-no-answer', label: STATUS_LABEL['agent-no-answer'] };
  }
  if (code === 'customer-no-answer' || /customer did not pick|customer.{0,20}not answer/.test(text)) {
    return { key: 'customer-no-answer', label: STATUS_LABEL['customer-no-answer'] };
  }
  if (code === 'busy' || token === 'busy' || /\bbusy\b/.test(text)) return { key: 'busy', label: STATUS_LABEL.busy };
  if (code === 'voicemail' || /voicemail|voice mail/.test(text)) return { key: 'voicemail', label: STATUS_LABEL.voicemail };
  if (code === 'cancelled' || token === 'cancelled' || token === 'canceled' || /\bcancel/.test(text)) {
    return { key: 'cancelled', label: STATUS_LABEL.cancelled };
  }
  if (code === 'failed' || token === 'failed' || /\bfail|\berror\b/.test(text)) {
    return { key: 'failed', label: STATUS_LABEL.failed };
  }
  if (code === 'no-ring' || token === 'noring' || /no ring|not ringing/.test(text)) {
    return { key: 'no-ring', label: STATUS_LABEL['no-ring'] };
  }
  // Short label — "Not connected — not patched" wraps in the report badge.
  if (token === 'notpatched' || /not\s?patch|unpatch/.test(text)) {
    return { key: 'not-connected', label: 'Not patched' };
  }
  if (token === 'abandoned' || /abandon/.test(text)) return notConnected('abandoned');
  if (token === 'notanswered' || token === 'noanswer' || /not\s?answer|no\s?answer/.test(text)) return notConnected('not answered');
  if (code === 'not-connected' || code === 'no-answer' || code === 'other' || !code) return notConnected('');
  return notConnected(String(token || code).replace(/([a-z])([A-Z])/g, '$1 $2'));
}

export function callStatusLabel(outcome?: string | null, notes?: string | null): string {
  return resolveCallStatus(outcome, notes).label;
}
