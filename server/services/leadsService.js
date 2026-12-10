/**
 * Leads service — schema aligned with dump.sql (database: iapply_crm).
 * Table: Leads (PascalCase in dump). Identifier: firebase_id or id (both text).
 * dump.sql columns are camelCase (agencyName, leadSource, contacts, followUps, etc.).
 * resolveColumnName maps camelCase → actual DB column names for writes.
 */
import crypto from 'node:crypto';
import db from '../db.js';

const toJson = (data) => JSON.stringify(data || []);

function newOwnerHistoryId() {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `loh-${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
}

let ownerHistoryReady = false;
async function ensureOwnerHistoryTable() {
  if (ownerHistoryReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS crm_lead_owner_history (
      id VARCHAR(64) PRIMARY KEY,
      lead_id VARCHAR(128) NOT NULL,
      field_name VARCHAR(64) NOT NULL,
      from_value VARCHAR(255) DEFAULT '',
      to_value VARCHAR(255) DEFAULT '',
      changed_by VARCHAR(255) DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_crm_lead_owner_history_lead (lead_id),
      INDEX idx_crm_lead_owner_history_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  ownerHistoryReady = true;
}

async function recordOwnerChange({ leadId, fieldName, fromValue, toValue, changedBy }) {
  const from = String(fromValue || '').trim();
  const to = String(toValue || '').trim();
  if (from.toLowerCase() === to.toLowerCase()) return;
  await ensureOwnerHistoryTable();
  await db.execute(
    `INSERT INTO crm_lead_owner_history
      (id, lead_id, field_name, from_value, to_value, changed_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())`,
    [newOwnerHistoryId(), String(leadId || ''), fieldName, from, to, String(changedBy || '').trim()]
  );
}

export async function getLeadOwnerHistory(leadId) {
  await ensureOwnerHistoryTable();
  const id = String(leadId || '').trim();
  if (!id) return [];
  const [rows] = await db.query(
    `SELECT id, lead_id AS leadId, field_name AS fieldName, from_value AS fromValue,
            to_value AS toValue, changed_by AS changedBy, created_at AS createdAt
     FROM crm_lead_owner_history
     WHERE lead_id = ?
     ORDER BY created_at DESC
     LIMIT 200`,
    [id]
  );
  return rows || [];
}

// Convert snake_case key to camelCase (e.g. agency_name → agencyName)
function snakeToCamel(s) {
  if (!s || typeof s !== 'string') return s;
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}
// Normalize row keys to camelCase for frontend (dump.sql uses camelCase; support both)
function normalizeRowToCamel(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    const key = /_/.test(k) ? snakeToCamel(k) : k;
    out[key] = v;
  }
  return out;
}

// Resolve actual table name — dump.sql uses Leads (case-insensitive)
let _leadsTableName = null;
async function getLeadsTable() {
    if (_leadsTableName) return _leadsTableName;
    const [rows] = await db.query(
        "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'leads' LIMIT 1"
    );
    if (rows && rows[0]) {
        _leadsTableName = '`' + rows[0].TABLE_NAME + '`';
        return _leadsTableName;
    }
    throw new Error("Leads table not found. Use database from dump.sql (iapply_crm).");
}

// Get actual column names from the table (supports both camelCase and snake_case schemas)
let _leadsColumns = null;
async function getLeadsColumns() {
    if (_leadsColumns) return _leadsColumns;
    const table = await getLeadsTable();
    const [rows] = await db.query(`SHOW COLUMNS FROM ${table}`);
    _leadsColumns = new Set((rows || []).map((r) => r.Field));
    return _leadsColumns;
}

function invalidateLeadsColumnsCache() {
    _leadsColumns = null;
}

const LEAD_LOOKUP_INDEXES = [
    { name: 'idx_leads_firebase_id', column: 'firebase_id' },
    { name: 'idx_leads_id', column: 'id' },
];

/** Point lookups for follow-up writes. id and firebase_id are TEXT and were unindexed, so each call scanned the whole leads table. */
export async function ensureLeadLookupIndexes() {
    const table = await getLeadsTable();
    const tableName = String(table).replace(/`/g, '');
    const cols = await getLeadsColumns();
    const [existing] = await db.query(
        `SELECT INDEX_NAME AS name
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [tableName]
    );
    const have = new Set((existing || []).map((row) => row.name));
    const created = [];
    for (const index of LEAD_LOOKUP_INDEXES) {
        if (have.has(index.name)) continue;
        const column = [...cols].find((c) => String(c).toLowerCase() === index.column);
        if (!column) continue;
        await db.query(`ALTER TABLE ${table} ADD INDEX \`${index.name}\` (\`${column}\`(64))`);
        created.push(index.name);
    }
    return { created };
}

function leadKeyColumns(cols) {
    const list = [...cols];
    const idCol = list.find((c) => String(c).toLowerCase() === 'id') || null;
    const firebaseIdCol = list.find((c) => String(c).toLowerCase() === 'firebase_id') || null;
    const pkCol = list.find((c) => String(c).toLowerCase() === 'master_id') || null;
    // The app id is firebase_id for almost every lead. The id column is blank on those rows.
    const lookupCols = [];
    if (firebaseIdCol) lookupCols.push(firebaseIdCol);
    if (idCol && idCol !== firebaseIdCol) lookupCols.push(idCol);
    return { idCol, firebaseIdCol, pkCol, lookupCols };
}

async function findLeadRow(rawId, { selectSql = '*', lock = false, connection = null } = {}) {
    const table = await getLeadsTable();
    const cols = await getLeadsColumns();
    const keys = leadKeyColumns(cols);
    const runner = connection || db;
    const lockSql = lock ? ' FOR UPDATE' : '';
    for (const col of keys.lookupCols) {
        const [rows] = await runner.query(
            `SELECT ${selectSql} FROM ${table} WHERE \`${col}\` = ? LIMIT 1${lockSql}`,
            [rawId]
        );
        if (rows && rows[0]) return { ...keys, row: rows[0], matchedCol: col };
    }
    return { ...keys, row: null, matchedCol: null };
}

/** Ensure leads table has a column to store why a lead was marked Lost. */
export async function ensureLostReasonColumn() {
    const table = await getLeadsTable();
    const tableName = String(table).replace(/`/g, '');
    const [rows] = await db.query(
        `SELECT COLUMN_NAME AS name
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
           AND LOWER(COLUMN_NAME) IN ('lostreason', 'lost_reason')`,
        [tableName]
    );
    if ((rows || []).length) return { created: false };
    await db.query(`ALTER TABLE ${table} ADD COLUMN lostReason VARCHAR(255) NULL`);
    invalidateLeadsColumnsCache();
    return { created: true };
}

// camelCase -> snake_case (e.g. agencyName -> agency_name)
function camelToSnake(str) {
    return str.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
}

// Resolve DB column name: use key if it exists, else try snake_case, else case-insensitive match
async function resolveColumnName(key) {
    const columns = await getLeadsColumns();
    if (columns.has(key)) return key;
    const snake = camelToSnake(key);
    if (columns.has(snake)) return snake;
    const keyLower = key.toLowerCase();
    for (const c of columns) {
        if (c && String(c).toLowerCase() === keyLower) return c;
    }
    return null;
}

// Get value from row by column name (case-insensitive) — MySQL drivers can return different key casing
function getRowVal(row, colName) {
    if (row[colName] !== undefined && row[colName] !== null) return row[colName];
    const key = Object.keys(row || {}).find((k) => k.toLowerCase() === colName.toLowerCase());
    return key ? row[key] : undefined;
}

// Parse JSON columns so frontend gets arrays/objects (MySQL TEXT columns come as strings)
function parseJsonField(val, fallback) {
    if (val == null || val === '') return fallback;
    if (typeof val === 'object' && !Array.isArray(val)) return val;
    if (Array.isArray(val)) return val;
    try {
        const parsed = JSON.parse(val);
        return parsed != null ? parsed : fallback;
    } catch (e) {
        return fallback;
    }
}

function mapLeadRow(r, idCol, firebaseIdCol) {
    const idVal = getRowVal(r, idCol);
    const firebaseVal = getRowVal(r, firebaseIdCol);
    const rawId = idVal ?? firebaseVal ?? '';
    const idStr = (rawId !== '' && rawId != null && String(rawId).trim() !== '' && String(rawId) !== 'null')
        ? String(rawId).trim()
        : (firebaseVal != null && String(firebaseVal).trim() !== '')
            ? String(firebaseVal).trim()
            : String(rawId ?? '').trim();
    const normalized = normalizeRowToCamel(r);
    const out = { ...normalized, id: idStr || null, firebase_id: firebaseVal };
    let followUpsRaw = parseJsonField(out.followUps, []);
    out.followUps = Array.isArray(followUpsRaw) ? followUpsRaw.map((f) => {
        if (!f || typeof f !== 'object') return f;
        const type = (f.type === 'Meeting' || String(f.type || '').toLowerCase() === 'meeting') ? 'Meeting' : (f.type || 'Call');
        const status = (f.status === 'Done' || String(f.status || '').toLowerCase() === 'done') ? 'Done' : (f.status === 'Planned' || String(f.status || '').toLowerCase() === 'planned') ? 'Planned' : (f.status || 'Planned');
        return { ...f, type, status };
    }) : [];
    out.contacts = parseJsonField(out.contacts, []);
    out.tags = parseJsonField(out.tags, []);
    out.countryInterest = parseJsonField(out.countryInterest, []);
    if (out.agencyDocuments != null) out.agencyDocuments = parseJsonField(out.agencyDocuments, undefined);
    return hydrateTrainingFields(out);
}

export const getAllLeads = async () => {
    const table = await getLeadsTable();
    const cols = await getLeadsColumns();
    const colList = [...cols];
    const idCol = colList.find((c) => c.toLowerCase() === 'id') || 'id';
    const firebaseIdCol = colList.find((c) => c.toLowerCase() === 'firebase_id') || 'firebase_id';
    const orderCol = (await resolveColumnName('createdAt')) || 'createdAt';
    const [rows] = await db.query(`SELECT * FROM ${table} ORDER BY \`${orderCol}\` DESC`);
    return rows.map((r) => mapLeadRow(r, idCol, firebaseIdCol));
};

export const getLeadById = async (id) => {
    const rawId = id == null ? '' : String(id).trim();
    if (!rawId || rawId === 'undefined' || rawId === 'null') return null;

    const found = await findLeadRow(rawId);
    if (!found.row) return null;
    return mapLeadRow(found.row, found.idCol || 'id', found.firebaseIdCol || 'firebase_id');
};

function parsePortalTrainingRemarks(remarks) {
    if (!remarks) return null;
    if (typeof remarks === 'object' && !Array.isArray(remarks)) return remarks;
    if (typeof remarks !== 'string') return null;
    try {
        const parsed = JSON.parse(remarks);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (e) {
        return null;
    }
}

function toNumberOrUndefined(value) {
    if (value === undefined || value === null || value === '') return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}

function hydrateTrainingFields(lead) {
    const parsed = parsePortalTrainingRemarks(lead.portalTrainingRemarks);
    if (!lead.trainingDate) {
        lead.trainingDate = lead.portalTrainingDate || parsed?.trainingDoneDate || null;
    }
    const fromColumn = toNumberOrUndefined(lead.trainingScore);
    const fromRemarks = toNumberOrUndefined(parsed?.ratingOfTraining);
    lead.trainingScore = fromColumn !== undefined ? fromColumn : fromRemarks;
    return lead;
}

const ADD_LEAD_KEYS = [
    'agencyName', 'status', 'agentCategory', 'leadSource', 'tags', 'accountManager', 'salesPerson',
    'contacts', 'followUps', 'countryInterest', 'agencyDocuments', 'remarks', 'lostReason', 'websiteLink', 'icpScore', 'createdBy',
    'onboardingDate', 'applicants', 'trainingDate', 'trainingScore'
];

export const addLead = async (lead) => {
    const table = await getLeadsTable();
    const cols = await getLeadsColumns();
    const firebaseIdCol = cols && [...cols].find((c) => String(c).toLowerCase() === 'firebase_id');
    // Generate a stable id for new leads (table has no auto_increment; id/firebase_id are TEXT and often NULL)
    const generatedId = lead.firebase_id || lead.id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

    const insertCols = [];
    const placeholders = [];
    const values = [];
    if (firebaseIdCol) {
        insertCols.push(firebaseIdCol);
        placeholders.push('?');
        values.push(generatedId);
    }
    for (const key of ADD_LEAD_KEYS) {
        const col = await resolveColumnName(key);
        if (!col) continue;
        insertCols.push(col);
        placeholders.push('?');
        if (key === 'agencyName') values.push(lead.agencyName || '');
        else if (key === 'status') values.push(lead.status || 'New');
        else if (key === 'agentCategory') values.push(lead.agentCategory || 'Beginner');
        else if (key === 'leadSource') values.push(lead.leadSource || 'Website');
        else if (key === 'tags') values.push(toJson(lead.tags));
        else if (key === 'accountManager') values.push(lead.accountManager || null);
        else if (key === 'salesPerson') values.push(lead.salesPerson || null);
        else if (key === 'contacts') values.push(toJson(lead.contacts));
        else if (key === 'followUps') values.push(toJson(lead.followUps));
        else if (key === 'countryInterest') values.push(toJson(lead.countryInterest));
        else if (key === 'agencyDocuments') values.push(toJson(lead.agencyDocuments));
        else if (key === 'remarks') values.push(lead.remarks || '');
        else if (key === 'lostReason') values.push(lead.lostReason || null);
        else if (key === 'websiteLink') values.push(lead.websiteLink || '');
        else if (key === 'icpScore') values.push(lead.icpScore ?? 0);
        else if (key === 'createdBy') values.push(lead.createdBy || 'System');
        else if (key === 'onboardingDate') values.push(lead.onboardingDate || null);
        else if (key === 'applicants') values.push(lead.applicants || null);
        else if (key === 'trainingDate') values.push(lead.trainingDate || null);
        else if (key === 'trainingScore') values.push(lead.trainingScore ?? null);
        else values.push(null);
    }
    const createdAtCol = await resolveColumnName('createdAt');
    const updatedAtCol = await resolveColumnName('updatedAt');
    if (createdAtCol) { insertCols.push(createdAtCol); placeholders.push('NOW()'); }
    if (updatedAtCol) { insertCols.push(updatedAtCol); placeholders.push('NOW()'); }
    const query = `INSERT INTO ${table} (${insertCols.map((c) => '`' + c + '`').join(', ')}) VALUES (${placeholders.join(', ')})`;
    const [result] = await db.execute(query, values);
    // Return stable id for frontend (insertId is 0 when table has no auto_increment)
    const returnedId = result.insertId && result.insertId > 0 ? String(result.insertId) : generatedId;
    return { success: true, id: returnedId, firebase_id: generatedId };
};

export const updateLead = async (id, updates) => {
    const rawId = id == null ? '' : String(id).trim();
    if (!rawId || rawId === 'undefined' || rawId === 'null') {
        throw new Error('Lead id is missing or invalid. Cannot update.');
    }

    const payload = { ...(updates || {}) };
    const changedBy = String(payload.changedBy || payload._changedBy || '').trim();
    delete payload.changedBy;
    delete payload._changedBy;

    const tracksOwner =
      Object.prototype.hasOwnProperty.call(payload, 'accountManager') ||
      Object.prototype.hasOwnProperty.call(payload, 'salesPerson');
    const previous = tracksOwner ? await getLeadById(rawId) : null;

    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(payload)) {
        if (key === 'id' || key === 'firebase_id') continue;
        const col = await resolveColumnName(key);
        if (!col) continue;
        fields.push(`\`${col}\` = ?`);
        values.push(value === undefined || value === null ? null : (typeof value === 'object' ? JSON.stringify(value) : value));
    }
    if (fields.length === 0) return { success: true };
    const updatedAtCol = (await resolveColumnName('updatedAt')) || (await resolveColumnName('updated_at')) || 'updatedAt';
    fields.push(`\`${updatedAtCol}\` = NOW()`);
    const found = await findLeadRow(rawId, { selectSql: '`master_id` AS masterId' });
    if (!found.row) {
        throw new Error('No lead found with this id or row was not changed. Check that the lead exists and the id is correct.');
    }
    const table = await getLeadsTable();
    const whereCol = found.pkCol || found.matchedCol;
    const whereVal = found.pkCol ? found.row.masterId : rawId;
    const q = `UPDATE ${table} SET ${fields.join(', ')} WHERE \`${whereCol}\` = ?`;
    const [result] = await db.execute(q, [...values, whereVal]);
    if (!result || result.affectedRows === 0) {
        throw new Error('No lead found with this id or row was not changed. Check that the lead exists and the id is correct.');
    }

    if (previous) {
      try {
        if (Object.prototype.hasOwnProperty.call(payload, 'accountManager')) {
          await recordOwnerChange({
            leadId: previous.id || previous.firebase_id || rawId,
            fieldName: 'accountManager',
            fromValue: previous.accountManager,
            toValue: payload.accountManager,
            changedBy,
          });
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'salesPerson')) {
          await recordOwnerChange({
            leadId: previous.id || previous.firebase_id || rawId,
            fieldName: 'salesPerson',
            fromValue: previous.salesPerson,
            toValue: payload.salesPerson,
            changedBy,
          });
        }
      } catch (err) {
        console.warn('Owner history log skipped:', err.message);
      }
    }
    return { success: true };
};


export const appendFollowUp = async (id, newFollowUp) => {
    const rawId = id == null ? '' : String(id).trim();
    if (!rawId || rawId === 'undefined' || rawId === 'null') {
        throw new Error('Lead id is missing or invalid. Cannot add follow-up.');
    }

    const table = await getLeadsTable();
    const followUpsCol = (await resolveColumnName('followUps')) || 'followUps';
    const updatedAtCol = (await resolveColumnName('updatedAt')) || 'updatedAt';
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const found = await findLeadRow(rawId, {
            selectSql: `\`master_id\` AS masterId, \`${followUpsCol}\` AS followUps`,
            lock: true,
            connection,
        });
        if (!found.row) throw new Error('Lead not found');

        let currentFollowUps = parseJsonField(found.row.followUps, []);
        if (!Array.isArray(currentFollowUps)) currentFollowUps = [];
        const updatedFollowUps = [...currentFollowUps, newFollowUp];
        const whereCol = found.pkCol || found.matchedCol;
        const whereVal = found.pkCol ? found.row.masterId : rawId;
        await connection.execute(
            `UPDATE ${table} SET \`${followUpsCol}\` = ?, \`${updatedAtCol}\` = NOW() WHERE \`${whereCol}\` = ?`,
            [JSON.stringify(updatedFollowUps), whereVal]
        );
        await connection.commit();
        return { success: true };
    } catch (error) {
        try { await connection.rollback(); } catch (_) { /* already closed */ }
        throw error;
    } finally {
        connection.release();
    }
};

export const deleteLead = async (id) => {
    const rawId = id == null ? '' : String(id).trim();
    if (!rawId) return { success: true };
    const found = await findLeadRow(rawId, { selectSql: '`master_id` AS masterId' });
    if (!found.row) return { success: true };
    const table = await getLeadsTable();
    const whereCol = found.pkCol || found.matchedCol;
    const whereVal = found.pkCol ? found.row.masterId : rawId;
    await db.execute(`DELETE FROM ${table} WHERE \`${whereCol}\` = ?`, [whereVal]);
    return { success: true };
};