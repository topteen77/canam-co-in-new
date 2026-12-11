import db from '../db.js';
import { resolveTableNameOrFallback, getColumns } from '../utils/tableResolver.js';

const safeJsonParse = (val, fallback) => {
  if (val == null || val === '') return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch (e) {
    return fallback;
  }
};

function meetingDayKey(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'object') {
    const seconds = Number(value._seconds ?? value.seconds);
    if (Number.isFinite(seconds) && seconds > 0) {
      return meetingDayKey(new Date(seconds * 1000).toISOString());
    }
  }
  const raw = String(value).trim();
  if (raw.startsWith('{')) {
    try {
      return meetingDayKey(JSON.parse(raw));
    } catch {
      return '';
    }
  }
  const ymd = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return ymd ? ymd[1] : '';
}

function todayKeyLocal(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Stale rows often stay meetingStatus=active with no checkout for months — only today counts. */
function normalizeActiveStatus(row) {
  const status = String(row.meetingStatus ?? row.meeting_status ?? '').trim().toLowerCase();
  const checkedOut = row.checkOutTime ?? row.check_out_time;
  if (checkedOut) {
    return status === 'active' ? 'completed' : (row.meetingStatus ?? row.meeting_status ?? 'completed');
  }
  if (status !== 'active') return row.meetingStatus ?? row.meeting_status ?? status;
  const day = meetingDayKey(row.date) || meetingDayKey(row.checkInTime ?? row.check_in_time);
  if (!day || day !== todayKeyLocal()) return 'completed';
  return 'active';
}

/** Count photos without parsing multi-megabyte data URLs into objects. */
function countPhotoField(raw) {
  if (raw == null || raw === '' || raw === '[]' || raw === 'null') return 0;
  if (Array.isArray(raw)) return raw.filter(Boolean).length;
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '[]') return 0;
  if (trimmed.includes('data:image')) return trimmed.split('data:image').length - 1;
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed.filter(Boolean).length : 0;
  } catch {
    return 0;
  }
}

const mapMeetingSummary = (row) => {
  const checkInPhotoCount = countPhotoField(row.checkInPhotos ?? row.check_in_photos);
  const completionPhotoCount = countPhotoField(row.completionPhotos ?? row.completion_photos);
  const light = { ...row };
  delete light.checkInPhotos;
  delete light.check_in_photos;
  delete light.completionPhotos;
  delete light.completion_photos;
  delete light.checkInPhotoMetadata;
  delete light.check_in_photo_metadata;
  delete light.completionPhotoMetadata;
  delete light.completion_photo_metadata;
  return {
    ...mapMeetingRow({ ...light, checkInPhotos: [], completionPhotos: [] }),
    checkInPhotoCount,
    completionPhotoCount,
    photosLoaded: false,
  };
};

const mapMeetingRow = (row) => {
  const id = row.id ?? row.firebase_id;
  // Support both camelCase and snake_case column names from DB
  const checkInPhotos = safeJsonParse(row.checkInPhotos ?? row.check_in_photos, []);
  const completionPhotos = safeJsonParse(row.completionPhotos ?? row.completion_photos, []);
  const checkInPhotoMetadata = safeJsonParse(row.checkInPhotoMetadata ?? row.check_in_photo_metadata, {});
  const completionPhotoMetadata = safeJsonParse(row.completionPhotoMetadata ?? row.completion_photo_metadata, {});
  const location = safeJsonParse(row.location ?? row.location, {});
  const photoUploadCount = row.photoUploadCount ?? row.photo_upload_count;
  const meetingStatus = normalizeActiveStatus(row);
  return {
    ...row,
    id,
    firebase_id: row.firebase_id,
    meetingStatus,
    checkInPhotos: Array.isArray(checkInPhotos) ? checkInPhotos : (checkInPhotos ? [checkInPhotos] : []),
    completionPhotos: Array.isArray(completionPhotos) ? completionPhotos : (completionPhotos ? [completionPhotos] : []),
    checkInPhotoMetadata,
    completionPhotoMetadata,
    location,
    photoUploadCount: typeof photoUploadCount === 'object' ? photoUploadCount : (photoUploadCount != null ? { checkIn: 0, completion: Number(photoUploadCount) } : undefined),
  };
};

export const getAllMeetings = async (options = {}) => {
  try {
    const includePhotos = options.includePhotos !== false;
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const orderCol = cols.has('createdAt') ? 'createdAt' : (cols.has('created_at') ? 'created_at' : 'checkInTime');
    const [rows] = await db.query(`SELECT * FROM ${table} ORDER BY \`${orderCol}\` DESC`);
    return (rows || []).map(includePhotos ? mapMeetingRow : mapMeetingSummary);
  } catch (error) {
    console.error('❌ Service Error (getAllMeetings):', error.message);
    return [];
  }
};

export const getMeetingById = async (id) => {
  try {
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const clauses = [];
    const params = [];
    if (cols.has('id')) {
      clauses.push('`id` = ?');
      params.push(id);
    }
    if (cols.has('firebase_id')) {
      clauses.push('`firebase_id` = ?');
      params.push(id);
    }
    if (!clauses.length) return null;
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE ${clauses.join(' OR ')} LIMIT 1`, params);
    return rows && rows[0] ? mapMeetingRow(rows[0]) : null;
  } catch (error) {
    console.error('❌ Service Error (getMeetingById):', error.message);
    return null;
  }
};

export const getMeetingsByUser = async (userId) => {
  try {
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const userCol = cols.has('username') ? 'username' : 'username';
    const orderCol = cols.has('checkInTime') ? 'checkInTime' : 'createdAt';
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE \`${userCol}\` = ? ORDER BY \`${orderCol}\` DESC`, [userId]);
    return (rows || []).map(mapMeetingRow);
  } catch (error) {
    console.error('❌ Service Error (getMeetingsByUser):', error.message);
    return [];
  }
};

export const checkInMeeting = async (data) => {
  try {
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const uniqueId = data.id || Date.now().toString();
    const photoCount = typeof data.photoUploadCount === 'object'
      ? ((data.photoUploadCount?.checkIn || 0) + (data.photoUploadCount?.completion || 0))
      : (data.photoUploadCount || 0);

    const username = data.username ?? '';
    const createdBy = data.createdBy ?? username;
    const hasCreatedBy = cols.has('createdBy') || cols.has('created_by');
    const createdByCol = cols.has('createdBy') ? 'createdBy' : (cols.has('created_by') ? 'created_by' : null);

    if (cols.has('firebase_id') && cols.has('salesPersonEmail')) {
      const columns = [
        'firebase_id', 'username', 'salesPersonName', 'salesPersonEmail', 'meetingType', 'notes',
        'leadId', 'leadName', 'date', 'checkInTime', 'meetingStatus', 'location',
        'checkInPhotos', 'checkInPhotoMetadata', 'photoUploadCount', 'createdAt',
      ];
      const values = [
        uniqueId,
        username,
        data.salesPersonName ?? '',
        data.salesPersonEmail ?? '',
        data.meetingType ?? 'In-Person',
        data.notes ?? '',
        data.leadId ?? '',
        data.leadName ?? '',
        data.date ?? '',
        data.checkInTime ?? new Date().toISOString(),
        'active',
        typeof data.location === 'object' ? JSON.stringify(data.location || {}) : (data.location || '{}'),
        typeof data.checkInPhotos === 'string' ? data.checkInPhotos : JSON.stringify(data.checkInPhotos || []),
        data.checkInPhotoMetadata ? JSON.stringify(data.checkInPhotoMetadata) : '{}',
        typeof photoCount === 'object' ? JSON.stringify(photoCount) : photoCount,
        // createdAt uses NOW() below
      ];
      if (hasCreatedBy && createdByCol) {
        columns.splice(columns.length - 1, 0, createdByCol);
        values.push(createdBy);
      }
      const placeholders = columns.map((c) => (c === 'createdAt' ? 'NOW()' : '?')).join(', ');
      const bind = values; // createdAt is NOW(), not bound
      await db.execute(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
        bind
      );
    } else {
      const columns = [
        'id', 'username', 'salesPersonName', 'salesPersonEmail', 'meetingType', 'notes',
        'leadId', 'leadName', 'date', 'checkInTime', 'meetingStatus', 'location',
        'checkInPhotos', 'checkInPhotoMetadata', 'photoUploadCount', 'createdAt',
      ];
      const values = [
        uniqueId,
        username,
        data.salesPersonName ?? '',
        data.salesPersonEmail ?? '',
        data.meetingType ?? 'In-Person',
        data.notes ?? '',
        data.leadId ?? '',
        data.leadName ?? '',
        data.date ?? '',
        data.checkInTime ?? '',
        'active',
        JSON.stringify(data.location || {}),
        JSON.stringify(data.checkInPhotos || []),
        JSON.stringify(data.checkInPhotoMetadata || {}),
        photoCount,
      ];
      if (hasCreatedBy && createdByCol) {
        columns.splice(columns.length - 1, 0, createdByCol);
        values.push(createdBy);
      }
      const placeholders = columns.map((c) => (c === 'createdAt' ? 'NOW()' : '?')).join(', ');
      await db.execute(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
        values
      );
    }
    return { success: true, id: uniqueId, username, createdBy };
  } catch (error) {
    console.error('❌ Service Error (checkInMeeting):', error.message);
    throw error;
  }
};

export const completeMeeting = async (id, data) => {
  try {
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const idCol = cols.has('id') ? 'id' : 'firebase_id';
    
    // Build dynamic UPDATE query based on what the frontend sends and what columns exist
    const updates = [
      'checkOutTime = ?',
      'meetingDuration = ?',
      'meetingStatus = ?'
    ];
    const values = [
      data.checkOutTime || new Date().toISOString(),
      data.meetingDuration || 0,
      'completed'
    ];

    if (data.meetingOutcome !== undefined) {
      if (cols.has('meetingOutcome')) updates.push('meetingOutcome = ?');
      else if (cols.has('meeting_outcome')) updates.push('meeting_outcome = ?');
      values.push(data.meetingOutcome);
    }
    
    if (data.completionNotes !== undefined) {
      if (cols.has('completionNotes')) updates.push('completionNotes = ?');
      else if (cols.has('completion_notes')) updates.push('completion_notes = ?');
      values.push(data.completionNotes);
    }

    if (data.completionPhotos !== undefined) {
      if (cols.has('completionPhotos')) updates.push('completionPhotos = ?');
      else if (cols.has('completion_photos')) updates.push('completion_photos = ?');
      values.push(typeof data.completionPhotos === 'string' ? data.completionPhotos : JSON.stringify(data.completionPhotos || []));
    }

    if (data.completionPhotoMetadata !== undefined) {
      if (cols.has('completionPhotoMetadata')) updates.push('completionPhotoMetadata = ?');
      else if (cols.has('completion_photo_metadata')) updates.push('completion_photo_metadata = ?');
      values.push(typeof data.completionPhotoMetadata === 'string' ? data.completionPhotoMetadata : JSON.stringify(data.completionPhotoMetadata || []));
    }
    
    if (data.photoUploadCount !== undefined) {
      if (cols.has('photoUploadCount')) updates.push('photoUploadCount = ?');
      else if (cols.has('photo_upload_count')) updates.push('photo_upload_count = ?');
      values.push(typeof data.photoUploadCount === 'object' ? JSON.stringify(data.photoUploadCount) : data.photoUploadCount);
    }

    const query = `
      UPDATE ${table}
      SET ${updates.join(', ')}
      WHERE \`${idCol}\` = ?
    `;
    values.push(id);
    
    await db.execute(query, values);
    try {
      const [rows] = await db.query(`SELECT * FROM ${table} WHERE \`${idCol}\` = ? LIMIT 1`, [id]);
      if (rows[0]) {
        const { recordMeetingEnded } = await import('./meetingAlertsService.js');
        await recordMeetingEnded(mapMeetingRow(rows[0]));
      }
    } catch (alertError) {
      console.warn('Meeting-ended alert skipped:', alertError.message);
    }
    return { success: true };
  } catch (error) {
    console.error('❌ Service Error (completeMeeting):', error.message);
    throw error;
  }
};

export const addMeetingCheckIn = checkInMeeting;
export const addMeetingCheckInRecord = checkInMeeting;
export const addMeeting = checkInMeeting;

export const updateMeeting = async (id, data) => {
  if (data.meetingStatus === 'completed' || data.checkOutTime) {
    return completeMeeting(id, data);
  }
  try {
    const table = await resolveTableNameOrFallback(['meetings', 'MeetingCheckInRecords'], 'meetings');
    const cols = await getColumns(table);
    const idCol = cols.has('id') ? 'id' : 'firebase_id';
    const completionNotesCol = cols.has('completionNotes') ? 'completionNotes' : (cols.has('completion_notes') ? 'completion_notes' : null);
    const completionPhotosCol = cols.has('completionPhotos') ? 'completionPhotos' : (cols.has('completion_photos') ? 'completion_photos' : null);
    const updates = [];
    const values = [];
    if (data.completionNotes != null && completionNotesCol) {
      updates.push(`\`${completionNotesCol}\` = ?`);
      values.push(data.completionNotes);
    }
    if (data.completionPhotos != null && completionPhotosCol) {
      updates.push(`\`${completionPhotosCol}\` = ?`);
      values.push(typeof data.completionPhotos === 'string' ? data.completionPhotos : JSON.stringify(data.completionPhotos));
    }
    if (updates.length === 0) return { success: true };
    values.push(id);
    await db.execute(`UPDATE ${table} SET ${updates.join(', ')} WHERE \`${idCol}\` = ?`, values);
    return { success: true };
  } catch (error) {
    console.error('❌ Service Error (updateMeeting):', error.message);
    throw error;
  }
};
