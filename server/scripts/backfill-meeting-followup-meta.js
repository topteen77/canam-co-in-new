/**
 * Backfill missing Meeting follow-up createdBy / createdAt / assignedTo.
 *
 * Uses sibling follow-ups on the same lead (and lead.accountManager) when possible.
 * Marks filled rows with backfilledByScript=true so the UI can show
 * "Backfilled by system script".
 *
 * Usage (from /server):
 *   node scripts/backfill-meeting-followup-meta.js            # dry-run
 *   node scripts/backfill-meeting-followup-meta.js --apply    # write changes
 *   node scripts/backfill-meeting-followup-meta.js --count    # counts only
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env') });

const APPLY = process.argv.includes('--apply');
const COUNT_ONLY = process.argv.includes('--count');

function parseFollowUps(raw) {
  if (raw == null) return [];
  if (Buffer.isBuffer(raw)) {
    try { return parseFollowUps(raw.toString('utf8')); } catch { return []; }
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw : [];
}

function isMeeting(f) {
  const type = String(f?.type || '');
  return type === 'Meeting' || type.toLowerCase() === 'meeting';
}

function blank(v) {
  return !String(v || '').trim();
}

function pickCreatorFromSiblings(followUps, excludeId) {
  const withCreator = followUps
    .filter((f) => f && f.id !== excludeId && !blank(f.createdBy))
    .sort((a, b) => {
      const ta = new Date(a.createdAt || a.date || 0).getTime();
      const tb = new Date(b.createdAt || b.date || 0).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });
  return withCreator[0] || null;
}

function pickCreatedAt(followUp, sibling, leadCreatedAt) {
  if (!blank(followUp.createdAt)) return String(followUp.createdAt).trim();
  if (sibling && !blank(sibling.createdAt)) return String(sibling.createdAt).trim();
  if (!blank(followUp.updatedAt)) return String(followUp.updatedAt).trim();
  if (!blank(followUp.date)) return String(followUp.date).trim();
  if (!blank(leadCreatedAt)) return String(leadCreatedAt).trim();
  return new Date().toISOString();
}

function backfillMeeting(followUp, allFollowUps, lead) {
  const fields = [];
  const next = { ...followUp };
  const sibling = pickCreatorFromSiblings(allFollowUps, followUp.id);

  if (blank(next.createdBy)) {
    const candidate =
      (sibling && sibling.createdBy)
      || lead.accountManager
      || lead.createdBy
      || 'System';
    next.createdBy = String(candidate).trim();
    fields.push('createdBy');
  }

  if (blank(next.createdAt)) {
    next.createdAt = pickCreatedAt(followUp, sibling, lead.createdAt);
    fields.push('createdAt');
  }

  if (blank(next.assignedTo)) {
    const candidate =
      (sibling && sibling.assignedTo)
      || lead.accountManager
      || next.createdBy
      || 'System';
    next.assignedTo = String(candidate).trim();
    fields.push('assignedTo');
  }

  if (!fields.length) return null;

  next.backfilledByScript = true;
  next.backfilledAt = new Date().toISOString();
  next.backfilledFields = Array.from(new Set([...(followUp.backfilledFields || []), ...fields]));
  next.updatedAt = new Date().toISOString();
  next.updatedBy = 'system_backfill_script';
  return { next, fields };
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || process.env.DB_PASS || '',
    database: process.env.DB_NAME,
  });

  const [tables] = await conn.query('SHOW TABLES');
  const tableNames = tables.map((r) => Object.values(r)[0]);
  const leadTable = tableNames.find((t) => /^leads$/i.test(t))
    || tableNames.find((t) => /lead/i.test(t) && !/history|tag|signup|website/i.test(t));
  if (!leadTable) throw new Error('Leads table not found');

  const [cols] = await conn.query(`SHOW COLUMNS FROM \`${leadTable}\``);
  const colNames = cols.map((c) => c.Field);
  const followCol = colNames.find((c) => ['followups', 'follow_ups'].includes(c.toLowerCase()));
  const nameCol = colNames.find((c) => ['agencyname', 'agency_name'].includes(c.toLowerCase()));
  const amCol = colNames.find((c) => ['accountmanager', 'account_manager'].includes(c.toLowerCase()));
  const createdByCol = colNames.find((c) => ['createdby', 'created_by'].includes(c.toLowerCase()));
  const createdAtCol = colNames.find((c) => ['createdat', 'created_at'].includes(c.toLowerCase()));
  const idCol = colNames.find((c) => c.toLowerCase() === 'id') || 'id';
  if (!followCol) throw new Error('followUps column not found');

  const selectCols = [
    `\`${idCol}\` AS id`,
    nameCol ? `\`${nameCol}\` AS agencyName` : `'' AS agencyName`,
    amCol ? `\`${amCol}\` AS accountManager` : `'' AS accountManager`,
    createdByCol ? `\`${createdByCol}\` AS leadCreatedBy` : `'' AS leadCreatedBy`,
    createdAtCol ? `\`${createdAtCol}\` AS leadCreatedAt` : `'' AS leadCreatedAt`,
    `\`${followCol}\` AS followUps`,
  ].join(', ');

  const [rows] = await conn.query(`SELECT ${selectCols} FROM \`${leadTable}\``);

  let totalMeetings = 0;
  let missingEither = 0;
  let plannedMissing = 0;
  let wouldUpdate = 0;
  let updatedLeads = 0;
  const samples = [];

  for (const row of rows) {
    const followUps = parseFollowUps(row.followUps);
    if (!followUps.length) continue;

    let changed = false;
    const nextFollowUps = followUps.map((f) => {
      if (!isMeeting(f)) return f;
      totalMeetings += 1;
      const needs =
        blank(f.createdBy) || blank(f.createdAt) || blank(f.assignedTo);
      if (!needs) return f;
      missingEither += 1;
      if (String(f.status || '').toLowerCase() === 'planned') plannedMissing += 1;

      if (COUNT_ONLY) return f;

      const result = backfillMeeting(f, followUps, {
        accountManager: row.accountManager,
        createdBy: row.leadCreatedBy,
        createdAt: row.leadCreatedAt,
      });
      if (!result) return f;
      wouldUpdate += 1;
      changed = true;
      if (samples.length < 12) {
        samples.push({
          agency: row.agencyName,
          leadId: row.id,
          followUpId: f.id,
          meetingDate: f.date,
          status: f.status || null,
          before: {
            createdBy: f.createdBy || null,
            createdAt: f.createdAt || null,
            assignedTo: f.assignedTo || null,
          },
          after: {
            createdBy: result.next.createdBy,
            createdAt: result.next.createdAt,
            assignedTo: result.next.assignedTo,
            backfilledByScript: true,
            backfilledFields: result.fields,
          },
        });
      }
      return result.next;
    });

    if (changed && APPLY) {
      await conn.execute(
        `UPDATE \`${leadTable}\` SET \`${followCol}\` = ? WHERE \`${idCol}\` = ?`,
        [JSON.stringify(nextFollowUps), row.id]
      );
      updatedLeads += 1;
    } else if (changed) {
      updatedLeads += 1; // leads that would be touched
    }
  }

  console.log(JSON.stringify({
    mode: COUNT_ONLY ? 'count' : (APPLY ? 'apply' : 'dry-run'),
    totalMeetings,
    missingCreatedByOrCreatedAtOrAssignedTo: missingEither,
    plannedMissing,
    leadsTouched: updatedLeads,
    meetingsBackfilled: wouldUpdate,
    samples,
  }, null, 2));

  if (!APPLY && !COUNT_ONLY) {
    console.log('\nDry-run only. Re-run with --apply to write changes.');
  }

  await conn.end();
}

main().catch((err) => {
  console.error('ERROR:', err.message);
  process.exit(1);
});
