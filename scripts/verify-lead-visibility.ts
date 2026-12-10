import { canMutateLead } from '../utils/leadPermissions';
import { contactMatchesSelectedCountries } from '../utils/countriesAndCities';
import {
  DEFAULT_LEAD_SEARCH_FILTERS,
  getAssignedLeads,
  getLeadRelation,
  hasCrossUserSearch,
  partitionLeadsByOwnership,
  resolveLeadSource,
  type LeadSearchFilters,
} from '../utils/leadVisibility';
import {
  followUpBelongsToUser,
  meetingCheckInBelongsToUser,
  scheduledMeetingBelongsToUser,
} from '../utils/userDataScope';

type TestLead = {
  id: string;
  accountManager?: string;
  salesPerson?: string;
  createdBy?: string;
  status?: string;
  contacts?: Array<{ city?: string; country?: string }>;
};

const AM = 'am.moga@canam.test';
const OTHER_AM = 'other.am@canam.test';

const leads: TestLead[] = [
  { id: 'own-moga', accountManager: AM, createdBy: AM, contacts: [{ city: 'Moga', country: 'India' }] },
  { id: 'own-jalandhar', accountManager: AM, contacts: [{ city: 'Jalandhar', country: 'India' }] },
  { id: 'other-moga', accountManager: OTHER_AM, createdBy: AM, contacts: [{ city: 'moga', country: 'India' }] },
  { id: 'other-amritsar', accountManager: OTHER_AM, contacts: [{ city: 'Amritsar', country: 'India' }] },
  { id: 'other-moga-blank-country', accountManager: OTHER_AM, contacts: [{ city: 'Moga', country: '' }] },
  { id: 'other-toronto', accountManager: OTHER_AM, contacts: [{ city: 'Toronto', country: 'Canada' }] },
  { id: 'sales-own', salesPerson: AM, contacts: [{ city: 'Ludhiana', country: 'India' }] },
];

let passed = 0;
let failed = 0;

function assert(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error('      expected:', expected);
    console.error('      actual:  ', actual);
  }
}

function assertTrue(name: string, value: unknown) {
  assert(name, Boolean(value), true);
}

function withFilters(overrides: Partial<LeadSearchFilters> = {}): LeadSearchFilters {
  return {
    ...DEFAULT_LEAD_SEARCH_FILTERS,
    icpScore: { ...DEFAULT_LEAD_SEARCH_FILTERS.icpScore },
    followUpCount: { ...DEFAULT_LEAD_SEARCH_FILTERS.followUpCount },
    ...overrides,
  };
}

/** Mirrors Partner Leads city + country matching in ItineraryForm. */
function matchesCityAndCountry(lead: TestLead, filters: LeadSearchFilters): boolean {
  const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
  if (filters.city.length > 0 && !safeContacts.some(contact =>
    contact.city && filters.city.some(city => (contact.city || '').toLowerCase().includes((city || '').toLowerCase()))
  )) return false;
  if (filters.country.length > 0) {
    const contactCountries = safeContacts.length ? safeContacts.map(c => c.country) : [''];
    if (!contactCountries.some(country => contactMatchesSelectedCountries(country, filters.country))) {
      return false;
    }
  }
  return true;
}

function visibleLeads(opts: {
  isAdmin?: boolean;
  currentUser: string;
  filters?: LeadSearchFilters;
}) {
  const assignedLeads = getAssignedLeads(leads, { isAdmin: opts.isAdmin, currentUser: opts.currentUser });
  const filters = opts.filters ?? withFilters();
  const { sourceLeads, isSearchingAllLeads } = resolveLeadSource({
    isAdmin: opts.isAdmin,
    assignedLeads,
    allLeads: leads,
    filters,
  });
  return {
    assignedIds: assignedLeads.map(l => l.id).sort(),
    visibleIds: sourceLeads.filter(l => matchesCityAndCountry(l, filters)).map(l => l.id).sort(),
    isSearchingAllLeads,
    sourceCount: sourceLeads.length,
  };
}

function canEdit(leadId: string, currentUser: string, isAdmin = false) {
  const lead = leads.find(l => l.id === leadId);
  return canMutateLead(lead, { currentUser, isAdmin });
}

// --- Default view ---
assert('default AM view does not treat India-only as a search', hasCrossUserSearch(withFilters()), false);
assert('city filter is an active search', hasCrossUserSearch(withFilters({ city: ['Moga'] })), true);
assert('text search is an active search', hasCrossUserSearch(withFilters({ searchTerm: 'agency' })), true);
assert('Gold category alone is NOT a cross-user search', hasCrossUserSearch(withFilters({ category: ['Gold'] })), false);
assert('custom country is a cross-user search', hasCrossUserSearch(withFilters({ country: ['Canada'] })), true);

const defaultView = visibleLeads({ currentUser: AM });
assert('default AM sees own, sales, and created-by-me leads', defaultView.visibleIds, ['other-moga', 'own-jalandhar', 'own-moga', 'sales-own']);
assert('default AM is not in all-leads search mode', defaultView.isSearchingAllLeads, false);
assertTrue('default AM does not see unrelated other-AM leads', !defaultView.visibleIds.includes('other-amritsar'));

// --- City = Moga stays inside the logged-in user's leads ---
const mogaView = visibleLeads({ currentUser: AM, filters: withFilters({ city: ['Moga'] }) });
assert('Moga search stays on the user\'s own and created-by-me leads', mogaView.visibleIds, ['other-moga', 'own-moga']);
assert('Moga search does not switch to all-leads mode', mogaView.isSearchingAllLeads, false);
const searchView = visibleLeads({ currentUser: AM, filters: withFilters({ searchTerm: 'agency' }) });
assert('text search does not open unrelated leads', searchView.visibleIds, defaultView.visibleIds);
assert('text search is not all-leads mode', searchView.isSearchingAllLeads, false);
assertTrue('Moga search hides other cities and unrelated account managers', !mogaView.visibleIds.includes('other-amritsar') && !mogaView.visibleIds.includes('own-jalandhar') && !mogaView.visibleIds.includes('other-moga-blank-country'));

// --- Case-insensitive city ---
const mogaLower = visibleLeads({ currentUser: AM, filters: withFilters({ city: ['moga'] }) });
assert('city match is case-insensitive', mogaLower.visibleIds, mogaView.visibleIds);

// --- Clear filters ---
const cleared = visibleLeads({ currentUser: AM, filters: withFilters() });
assert('clearing filters returns to own leads', cleared.visibleIds, defaultView.visibleIds);

// --- Edit / assign rights ---
assert('AM can edit own Moga lead', canEdit('own-moga', AM), true);
assert('AM cannot edit other AM Moga lead', canEdit('other-moga', AM), false);
assert('AM cannot edit sales-only lead they do not manage', canEdit('sales-own', AM), false);
assert('other AM can edit their Moga lead', canEdit('other-moga', OTHER_AM), true);
assert('admin can edit other AM lead', canEdit('other-moga', AM, true), true);

const simulatedUpdate = (leadId: string, currentUser: string, isAdmin = false) => {
  const existing = leads.find(l => l.id === leadId);
  if (existing && !canMutateLead(existing, { currentUser, isAdmin })) return 'blocked';
  return 'updated';
};
assert('update handler blocks non-AM edit', simulatedUpdate('other-moga', AM), 'blocked');
assert('update handler allows own edit', simulatedUpdate('own-moga', AM), 'updated');
assert('update handler allows admin edit', simulatedUpdate('other-moga', AM, true), 'updated');

// --- Admin ---
const adminView = visibleLeads({ currentUser: AM, isAdmin: true });
assert('admin default still applies India country filter', adminView.visibleIds, [
  'other-amritsar',
  'other-moga',
  'other-moga-blank-country',
  'own-jalandhar',
  'own-moga',
  'sales-own',
]);
assertTrue('admin default does not include Canada until country is changed', !adminView.visibleIds.includes('other-toronto'));
assert('admin city filter still sees matching others', visibleLeads({
  currentUser: AM,
  isAdmin: true,
  filters: withFilters({ city: ['Moga'] }),
}).visibleIds, ['other-moga', 'other-moga-blank-country', 'own-moga']);

// --- Pipeline-style city search stays on assigned leads ---
const pipelineCatalog = [
  ...leads.filter(l => ['own-moga', 'other-moga', 'own-jalandhar'].includes(l.id)),
  { id: 'pipeline-other', accountManager: OTHER_AM, contacts: [{ city: 'Moga', country: 'India' }] },
];
const assignedPipeline = getAssignedLeads(pipelineCatalog, { currentUser: AM });
const pipelineSearch = resolveLeadSource({
  assignedLeads: assignedPipeline,
  allLeads: pipelineCatalog,
  filters: withFilters({ city: ['Moga'] }),
});
assert('pipeline city search does not add another account manager\'s lead', pipelineSearch.sourceLeads.map(l => l.id).sort(), ['other-moga', 'own-jalandhar', 'own-moga']);
assert('pipeline city search is not an all-leads search', pipelineSearch.isSearchingAllLeads, false);

const groupedMoga = partitionLeadsByOwnership(
  mogaView.visibleIds.map(id => leads.find(l => l.id === id)!),
  { currentUser: AM, isAdmin: false }
);
assert('grouped list puts own, then created-by-me', groupedMoga.grouped.map(l => l.id), ['own-moga', 'other-moga']);
assert('own group count for Moga search', groupedMoga.ownLeads.length, 1);
assert('created-by-me group for Moga search', groupedMoga.createdByMeLeads.map(l => l.id), ['other-moga']);
assert('unrelated group for Moga search stays empty', groupedMoga.unrelatedLeads.map(l => l.id), []);
assert('created-by-me relation', getLeadRelation(leads.find(l => l.id === 'other-moga'), { currentUser: AM }), 'createdByMe');
assert('unrelated relation', getLeadRelation(leads.find(l => l.id === 'other-moga-blank-country'), { currentUser: AM }), 'unrelated');

const NAKUL_LOGIN = 'iapplyam2b2b@gmail.com';
const NAKUL_UNUSED = 'nakul.kathota@gmail.com';
const nakulUsers = [
  { email: NAKUL_LOGIN, name: 'Nakul Kathota', role: 'Account Manager', status: 'Active' },
  { email: NAKUL_UNUSED, name: 'Nakul Kathota', role: 'Account Manager', status: 'Active' },
  { email: 'pranjal.design123@gmail.com', name: 'Pranjal', role: 'Account Manager', status: 'Active' },
  { email: 'manchandapranjal01@gmail.com', name: 'Pranjal', role: 'Admin', status: 'Inactive' },
];
const sahjanand = { id: 'sahjanand', accountManager: NAKUL_UNUSED, followUps: [{ assignedTo: NAKUL_UNUSED }] };
assert('Nakul login can edit a lead assigned to his other active account', canMutateLead(sahjanand, { currentUser: NAKUL_LOGIN, users: nakulUsers }), true);
assert('without the user list the other Nakul email still cannot edit', canMutateLead(sahjanand, { currentUser: NAKUL_LOGIN }), false);
assert('same name with a different role cannot edit', canMutateLead({ accountManager: 'manchandapranjal01@gmail.com' }, { currentUser: 'pranjal.design123@gmail.com', users: nakulUsers }), false);
assert('duplicate login is included in assigned leads', getAssignedLeads([sahjanand], { currentUser: NAKUL_LOGIN, users: nakulUsers }).map(l => l.id), ['sahjanand']);

// --- Follow-ups: search and "all users" stay on the logged-in user ---
const followUpRows = [
  { id: 'mine-call', assignedTo: AM, notes: 'moga visit', lead: { accountManager: AM, agencyName: 'Own Agency' } },
  { id: 'other-call', assignedTo: OTHER_AM, notes: 'moga visit', lead: { accountManager: OTHER_AM, agencyName: 'Other Agency' } },
];
function visibleFollowUpIds(opts: { isAdmin?: boolean; userFilter?: string; search?: string } = {}) {
  const owned = opts.isAdmin
    ? followUpRows
    : followUpRows.filter((row) => followUpBelongsToUser({ assignedTo: row.assignedTo }, row.lead, AM));
  return owned.filter((row) => {
    if (opts.search && !`${row.notes} ${row.lead.agencyName}`.toLowerCase().includes(opts.search.toLowerCase())) return false;
    if (opts.isAdmin && opts.userFilter && opts.userFilter !== 'all' && row.assignedTo !== opts.userFilter) return false;
    return true;
  }).map((row) => row.id);
}
assert('follow-up search stays on the logged-in user', visibleFollowUpIds({ search: 'moga' }), ['mine-call']);
assert('follow-up user filter all does not include other users', visibleFollowUpIds({ userFilter: 'all', search: 'visit' }), ['mine-call']);
assert('admin follow-up search includes every matching user', visibleFollowUpIds({ isAdmin: true, search: 'moga' }), ['mine-call', 'other-call']);

// --- Meetings: date and city filters stay on the logged-in user ---
const checkIns = [
  { id: 'mine-checkin', username: AM, date: '2026-12-01' },
  { id: 'other-checkin', username: OTHER_AM, date: '2026-12-01' },
];
function visibleCheckInIds(opts: { isAdmin?: boolean; date?: string } = {}) {
  const scoped = opts.isAdmin ? checkIns : checkIns.filter((row) => meetingCheckInBelongsToUser(row, AM));
  return scoped.filter((row) => !opts.date || row.date === opts.date).map((row) => row.id);
}
assert('completed meeting date filter stays on the logged-in user', visibleCheckInIds({ date: '2026-12-01' }), ['mine-checkin']);
assert('admin completed meeting date filter includes everyone', visibleCheckInIds({ isAdmin: true, date: '2026-12-01' }), ['mine-checkin', 'other-checkin']);

const scheduled = [
  { id: 'mine', accountManager: AM, city: 'Moga' },
  { id: 'other', accountManager: OTHER_AM, city: 'Moga' },
  { id: 'invited', accountManager: OTHER_AM, city: 'Moga', teamMembers: [AM] },
];
function visibleScheduledIds(opts: { isAdmin?: boolean; city?: string } = {}) {
  const scoped = opts.isAdmin ? scheduled : scheduled.filter((row) => scheduledMeetingBelongsToUser(row, AM));
  return scoped.filter((row) => !opts.city || row.city === opts.city).map((row) => row.id).sort();
}
assert('upcoming meeting city filter stays on the user and invited team meetings', visibleScheduledIds({ city: 'Moga' }), ['invited', 'mine']);
assert('admin upcoming meeting city filter includes other account managers', visibleScheduledIds({ isAdmin: true, city: 'Moga' }), ['invited', 'mine', 'other']);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
