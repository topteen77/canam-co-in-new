const FOLLOW_UP_MARK = /(?:^|\n)__followUpId:(\S+)/;
const PLACE_MARK = /(?:^|\n)__placeOfMeeting:([^\n]+)/;
const TYPE_MARK = /(?:^|\n)__meetingType:([^\n]+)/;

export interface ScheduledMeetingStart {
  followUpId: string;
  leadId: string;
  leadName: string;
  notes?: string;
  meetingLink?: string;
  scheduledBy?: string;
  accountManagerName: string;
  placeOfMeeting?: 'Online' | 'In Person' | string;
  meetingType?: string;
}

export function withScheduledFollowUpId(notes: string, followUpId: string): string {
  const clean = stripScheduledFollowUpId(notes);
  const id = String(followUpId || '').trim();
  if (!id) return clean;
  return [clean, `__followUpId:${id}`].filter(Boolean).join('\n');
}

export function readScheduledFollowUpId(notes?: string | null): string {
  const match = String(notes || '').match(FOLLOW_UP_MARK);
  return match?.[1] || '';
}

export function stripScheduledFollowUpId(notes?: string | null): string {
  return String(notes || '')
    .replace(FOLLOW_UP_MARK, '')
    .replace(PLACE_MARK, '')
    .replace(TYPE_MARK, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function readPlaceOfMeeting(notes?: string | null): string {
  const match = String(notes || '').match(PLACE_MARK);
  return String(match?.[1] || '').trim();
}

export function readMeetingTypeMark(notes?: string | null): string {
  const match = String(notes || '').match(TYPE_MARK);
  return String(match?.[1] || '').trim();
}

/** Persist place/type on check-in notes so Completed Meetings can show them without a schema change. */
export function withMeetingPlanMarks(
  notes: string,
  opts: { followUpId?: string; placeOfMeeting?: string; meetingType?: string }
): string {
  let next = stripScheduledFollowUpId(notes);
  const place = String(opts.placeOfMeeting || '').trim();
  const type = String(opts.meetingType || '').trim();
  const followUpId = String(opts.followUpId || '').trim();
  if (place) next = [next, `__placeOfMeeting:${place}`].filter(Boolean).join('\n');
  if (type) next = [next, `__meetingType:${type}`].filter(Boolean).join('\n');
  if (followUpId) next = [next, `__followUpId:${followUpId}`].filter(Boolean).join('\n');
  return next;
}
