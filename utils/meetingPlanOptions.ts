export const MEETING_PLACE_OPTIONS = ['Online', 'In Person'] as const;
export type MeetingPlace = (typeof MEETING_PLACE_OPTIONS)[number];

export const MEETING_TYPE_OPTIONS = [
  'Portal Training meeting',
  'Portal demo meeting',
  'Fresh walking - 1st meeting',
  'Agent Review meeting',
  'Follow-up Meeting',
  'Demo',
  'Product training & Ielts ,University',
  'Meeting with management',
] as const;

/** One management slot at a time, shared by the whole sales team. */
export const MANAGEMENT_MEETING_TYPE = 'Meeting with management';

export type PlannedMeetingType = (typeof MEETING_TYPE_OPTIONS)[number];

export function isMeetingPlace(value: unknown): value is MeetingPlace {
  return MEETING_PLACE_OPTIONS.includes(String(value || '').trim() as MeetingPlace);
}
