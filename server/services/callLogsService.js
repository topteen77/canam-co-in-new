import db from '../db.js';
import { resolveTableNameOrFallback, getColumns } from '../utils/tableResolver.js';

function normalizeCallLogRow(row) {
  if (!row) return null;
  return {
    id: row.id ?? row.firebase_id,
    phone_number: row.phone_number ?? row.phoneNumber,
    lead_id: row.lead_id ?? row.leadId,
    lead_name: row.lead_name ?? row.leadName,
    contact_name: row.contact_name ?? row.contactName,
    call_type: row.call_type ?? row.callType,
    timestamp: row.timestamp,
    duration: row.duration,
    connected_duration: row.connected_duration ?? row.connectedDuration ?? 0,
    notes: row.notes,
    outcome: row.outcome,
    user_id: row.user_id ?? row.userId,
    user_email: row.user_email ?? row.userEmail,
    user_name: row.user_name ?? row.userName,
    created_at: row.created_at ?? row.createdAt,
    direction: row.direction ?? null,
    recording_url: row.recording_url ?? row.recordingUrl ?? null,
    session_id: row.session_id ?? row.sessionId ?? null,
  };
}

export const getAllCallLogs = async (opts = {}) => {
  try {
    const table = await resolveTableNameOrFallback(['call_logs', 'CallLogs'], 'call_logs');
    const cols = await getColumns(table);
    const orderCol = cols.has('created_at') ? 'created_at' : (cols.has('createdAt') ? 'createdAt' : 'created_at');
    const hasConnected = cols.has('connected_duration');
    const params = [];
    // Prefer stored connected_duration; fall back to Kommuno session values for older rows.
    let sql = hasConnected
      ? `SELECT c.*, COALESCE(NULLIF(c.connected_duration, 0), k.connected_duration, 0) AS connected_duration
         FROM ${table} c
         LEFT JOIN kommuno_calls k ON k.call_log_id = c.id
         ORDER BY c.\`${orderCol}\` DESC`
      : `SELECT c.*, COALESCE(k.connected_duration, 0) AS connected_duration
         FROM ${table} c
         LEFT JOIN kommuno_calls k ON k.call_log_id = c.id
         ORDER BY c.\`${orderCol}\` DESC`;
    if (opts.limit) {
      sql += ' LIMIT ?';
      params.push(opts.limit);
    }
    try {
      const [rows] = params.length ? await db.query(sql, params) : await db.query(sql);
      return (rows || []).map(normalizeCallLogRow);
    } catch (joinError) {
      // Older DBs without kommuno_calls still return call logs.
      let fallback = `SELECT * FROM ${table} ORDER BY \`${orderCol}\` DESC`;
      const fallbackParams = [];
      if (opts.limit) {
        fallback += ' LIMIT ?';
        fallbackParams.push(opts.limit);
      }
      const [rows] = fallbackParams.length
        ? await db.query(fallback, fallbackParams)
        : await db.query(fallback);
      return (rows || []).map(normalizeCallLogRow);
    }
  } catch (error) {
    console.error('❌ Error getting call logs:', error.message);
    return [];
  }
};

export const getCallLogsByLead = async (leadId) => {
  try {
    const table = await resolveTableNameOrFallback(['call_logs', 'CallLogs'], 'call_logs');
    const cols = await getColumns(table);
    const leadCol = cols.has('lead_id') ? 'lead_id' : 'leadId';
    const orderCol = cols.has('created_at') ? 'created_at' : 'createdAt';
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE \`${leadCol}\` = ? ORDER BY \`${orderCol}\` DESC`, [leadId]);
    return (rows || []).map(normalizeCallLogRow);
  } catch (error) {
    console.error('❌ Error getting call logs by lead:', error.message);
    return [];
  }
};

export const getCallLogsByUser = async (userEmail) => {
  try {
    const table = await resolveTableNameOrFallback(['call_logs', 'CallLogs'], 'call_logs');
    const cols = await getColumns(table);
    const emailCol = cols.has('user_email') ? 'user_email' : 'userEmail';
    const orderCol = cols.has('created_at') ? 'created_at' : 'createdAt';
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE \`${emailCol}\` = ? ORDER BY \`${orderCol}\` DESC`, [userEmail]);
    return (rows || []).map(normalizeCallLogRow);
  } catch (error) {
    console.error('❌ Error getting call logs by user:', error.message);
    return [];
  }
};

export const addCallLog = async (data) => {
  try {
    const table = await resolveTableNameOrFallback(['call_logs', 'CallLogs'], 'call_logs');
    const cols = await getColumns(table);
    const id = `call_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const pick = (a, b) => (cols.has(a) ? a : (cols.has(b) ? b : null));
    const pairs = [
      [pick('id', 'firebase_id'), id],
      [pick('phone_number', 'phoneNumber'), data.phoneNumber ?? ''],
      [pick('lead_id', 'leadId'), data.leadId ?? null],
      [pick('lead_name', 'leadName'), data.leadName ?? ''],
      [pick('contact_name', 'contactName'), data.contactName ?? ''],
      [pick('call_type', 'callType'), data.callType ?? 'lead'],
      [pick('timestamp', 'createdAt'), data.timestamp ?? null],
      [pick('duration', 'duration'), data.duration ?? 0],
      [cols.has('connected_duration') ? 'connected_duration' : null, data.connectedDuration ?? 0],
      [pick('notes', 'notes'), data.notes ?? ''],
      [pick('outcome', 'outcome'), data.outcome ?? 'answered'],
      [pick('user_id', 'userId'), data.userId ?? data.userEmail ?? null],
      [pick('user_email', 'userEmail'), data.userEmail ?? data.userId ?? null],
      [pick('user_name', 'userName'), data.userName ?? null],
      [cols.has('direction') ? 'direction' : null, data.direction ?? null],
      [cols.has('recording_url') ? 'recording_url' : null, data.recordingUrl ?? null],
      [cols.has('session_id') ? 'session_id' : null, data.sessionId ?? null],
    ].filter(([c]) => c);
    const colList = pairs.map(([c]) => c);
    const values = pairs.map(([, v]) => v);
    await db.execute(
      `INSERT INTO ${table} (\`${colList.join('`, `')}\`) VALUES (${colList.map(() => '?').join(', ')})`,
      values
    );
    return { success: true, id };
  } catch (error) {
    console.error('❌ Error adding call log:', error.message);
    throw error;
  }
};

export const updateCallLog = async (id, data) => {
  if (!id) return { success: false };
  try {
    const table = await resolveTableNameOrFallback(['call_logs', 'CallLogs'], 'call_logs');
    const cols = await getColumns(table);
    const idCol = cols.has('id') ? 'id' : 'firebase_id';
    const sets = [];
    const values = [];
    const add = (col, value) => {
      if (!col || !cols.has(col) || value === undefined) return;
      sets.push(`\`${col}\` = ?`);
      values.push(value);
    };
    add('duration', data.duration);
    add('connected_duration', data.connectedDuration);
    add('outcome', data.outcome);
    add('notes', data.notes);
    add('recording_url', data.recordingUrl);
    add('direction', data.direction);
    if (!sets.length) return { success: false };
    values.push(id);
    await db.execute(`UPDATE ${table} SET ${sets.join(', ')} WHERE \`${idCol}\` = ?`, values);
    return { success: true, id };
  } catch (error) {
    console.error('❌ Error updating call log:', error.message);
    throw error;
  }
};
