import React, { useState, useEffect } from 'react';
import type { CallLog, Lead } from '../types';
import apiClient from '../services/apiClient';
import { resolveCallStatus } from '../utils/callStatusLabel';
import { CallRecordingPlay } from './CallRecordingPlay';
import { RecordingStorage } from './RecordingStorage';
import { CallLogCleanup } from './CallLogCleanup';
import { UserFilterOptions } from './UserFilterOptions';

function phoneDigits(value?: string | null): string {
  return String(value || '').replace(/\D/g, '');
}

function samePhone(a?: string | null, b?: string | null): boolean {
  const left = phoneDigits(a);
  const right = phoneDigits(b);
  if (left.length < 8 || right.length < 8) return false;
  return left === right || left.endsWith(right.slice(-10)) || right.endsWith(left.slice(-10));
}

function contactDesignation(contact?: { designation?: string; pocDesignation?: string; role?: string } | null): string {
  const explicit = String(contact?.pocDesignation || contact?.designation || '').trim();
  if (explicit) return explicit;
  const role = String(contact?.role || '').trim();
  if (!role || /^(contact|poc|primary|alternate|n\/a|na|-)$/i.test(role)) return '';
  return role;
}

function callContactFacts(call: { leadId?: string | null; leadName?: string; contactName?: string; phoneNumber?: string }, leads: Lead[]) {
  const lead = leads.find((item) =>
    (call.leadId && String(item.id) === String(call.leadId))
    || (call.leadName && String(item.agencyName || '').trim().toLowerCase() === String(call.leadName).trim().toLowerCase())
  );
  const contacts = Array.isArray(lead?.contacts) ? lead.contacts : [];
  for (const contact of contacts) {
    if (samePhone(contact.phone, call.phoneNumber)) {
      return { designation: contactDesignation(contact), phoneRole: 'Primary' };
    }
    const alternate = contact.alternateMobile || (contact as { alternatePhone?: string }).alternatePhone;
    if (samePhone(alternate, call.phoneNumber)) {
      return { designation: contactDesignation(contact), phoneRole: 'Alternate' };
    }
  }
  const named = contacts.find((contact) =>
    call.contactName && String(contact.name || '').trim().toLowerCase() === String(call.contactName).trim().toLowerCase()
  );
  return { designation: contactDesignation(named), phoneRole: '' };
}

interface CallsReportProps {
  currentUser: string;
  isAdmin: boolean;
  availableUsers?: Array<{id: string, name: string, email: string, role: string, status?: string}>;
}

export const CallsReport: React.FC<CallsReportProps> = ({
  currentUser,
  isAdmin,
  availableUsers = []
}) => {
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]); // Kept for potential future use
  const [isLoading, setIsLoading] = useState(true);
  
  // Filters
  const [filterCallType, setFilterCallType] = useState<'all' | 'lead' | 'non-lead'>('all');
  const [filterLeadName, setFilterLeadName] = useState<string>('');
  const [filterUser, setFilterUser] = useState<string>(isAdmin ? 'all' : currentUser);
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [filterOutcome, setFilterOutcome] = useState<string>('all');
  const [kommunoStatus, setKommunoStatus] = useState<{ configured?: boolean; apiOk?: boolean; testMessage?: string; testLog?: string; missing?: string[]; webhookUrl?: string; pilotNumbers?: string[]; lastWebhookAt?: string | null; lastWebhookEvent?: string } | null>(null);

  useEffect(() => {
    loadData();
  }, [currentUser, filterUser]);

  const mapCallRow = (row: any): CallLog => ({
    id: row.id ?? '',
    phoneNumber: row.phone_number ?? row.phoneNumber ?? '',
    leadId: row.lead_id ?? row.leadId ?? null,
    leadName: row.lead_name ?? row.leadName ?? '',
    contactName: row.contact_name ?? row.contactName ?? '',
    callType: row.call_type ?? row.callType ?? 'non-lead',
    timestamp: row.timestamp ?? row.created_at ?? new Date().toISOString(),
    duration: typeof row.duration === 'number' ? row.duration : Number(row.duration) || 0,
    connectedDuration: typeof row.connected_duration === 'number'
      ? row.connected_duration
      : typeof row.connectedDuration === 'number'
        ? row.connectedDuration
        : Number(row.connected_duration ?? row.connectedDuration) || 0,
    notes: row.notes ?? '',
    outcome: row.outcome ?? 'other',
    userId: row.user_id ?? row.userId ?? '',
    userEmail: row.user_email ?? row.userEmail ?? '',
    userName: row.user_name ?? row.userName ?? '',
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
    direction: row.direction || (String(row.notes || '').includes('Kommuno INCOMING') ? 'INCOMING' : String(row.notes || '').includes('Kommuno OUTGOING') ? 'OUTGOING' : null),
    recordingUrl: row.recording_url ?? row.recordingUrl ?? null,
    recordingSaved: Boolean(row.recording_saved ?? row.recordingSaved),
    sessionId: row.session_id ?? row.sessionId ?? null,
  });

  const loadData = async () => {
    setIsLoading(true);
    try {
      try {
        const { data: status } = await apiClient.get('/kommuno/status');
        setKommunoStatus(status);
      } catch {
        setKommunoStatus(null);
      }
      const { data: callsRows } = await apiClient.get('/call-logs');
      let callsData: CallLog[] = (Array.isArray(callsRows) ? callsRows : []).map(mapCallRow);
      if (isAdmin && filterUser !== 'all') {
        callsData = callsData.filter(c => c.userEmail === filterUser);
      } else if (!isAdmin) {
        callsData = callsData.filter(c => c.userEmail === currentUser);
      }
      callsData.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      setCallLogs(callsData);

      try {
        const { data: leadsRows } = await apiClient.get('/leads/all');
        setLeads(Array.isArray(leadsRows) ? leadsRows : []);
      } catch (leadError) {
        console.warn('Could not load leads for reference (non-critical):', leadError);
      }
    } catch (error) {
      console.error('Error loading call logs:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredCalls = callLogs.filter(call => {
    // Filter by call type
    if (filterCallType !== 'all' && call.callType !== filterCallType) return false;
    
    // 🟢 SAFE FIX: Handle undefined/null leadName
    if (filterLeadName) {
      const safeName = (call.leadName || '').toLowerCase();
      if (!safeName.includes(filterLeadName.toLowerCase())) return false;
    }
    
    // 🟢 SAFE FIX: Validate date before comparison
    const callDate = new Date(call.timestamp);
    if (isNaN(callDate.getTime())) return false; // Skip invalid dates

    // Filter by date from
    if (filterDateFrom) {
       const fromDate = new Date(filterDateFrom);
       if (callDate < fromDate) return false;
    }
    
    // Filter by date to
    if (filterDateTo) {
       const toDate = new Date(filterDateTo + 'T23:59:59');
       if (callDate > toDate) return false;
    }
    
    // Filter by the status shown in the table, including Kommuno text stored in notes.
    if (filterOutcome !== 'all' && resolveCallStatus(call.outcome, call.notes).key !== filterOutcome) return false;
    
    return true;
  });

  // Calculate statistics
  const stats = {
    totalCalls: filteredCalls.length,
    leadCalls: filteredCalls.filter(c => c.callType === 'lead').length,
    nonLeadCalls: filteredCalls.filter(c => c.callType === 'non-lead').length,
    totalDuration: filteredCalls.reduce((sum, c) => sum + c.duration, 0),
    totalConnectedDuration: filteredCalls.reduce((sum, c) => sum + (Number(c.connectedDuration) || 0), 0),
    answeredCalls: filteredCalls.filter(c => resolveCallStatus(c.outcome, c.notes).key === 'answered').length,
  };

  const formatDuration = (seconds: number) => {
    // 🟢 SAFE FIX: Handle NaN or infinite
    if (!Number.isFinite(seconds)) return '0s';
    
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    
    if (hours > 0) {
      return `${hours}h ${minutes}m ${secs}s`;
    } else if (minutes > 0) {
      return `${minutes}m ${secs}s`;
    } else {
      return `${secs}s`;
    }
  };

  const formatDateTime = (isoString: string) => {
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) return 'Invalid Date';
      
      return date.toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return 'Invalid Date';
    }
  };

  const getOutcomeIcon = (key: string) => {
    switch (key) {
      case 'answered': return '✅';
      case 'not-connected': return '📵';
      case 'no-ring': return '🚫';
      case 'agent-no-answer': return '👤';
      case 'customer-no-answer': return '📵';
      case 'busy': return '🔴';
      case 'voicemail': return '📧';
      case 'cancelled': return '🚫';
      case 'failed': return '⚠️';
      default: return '📵';
    }
  };

  const getOutcomeColor = (key: string) => {
    switch (key) {
      case 'answered': return 'bg-green-100 text-green-800 border-green-300';
      case 'not-connected': return 'bg-orange-100 text-orange-800 border-orange-300';
      case 'no-ring': return 'bg-rose-100 text-rose-800 border-rose-300';
      case 'agent-no-answer': return 'bg-amber-100 text-amber-900 border-amber-300';
      case 'customer-no-answer': return 'bg-orange-100 text-orange-800 border-orange-300';
      case 'busy': return 'bg-red-100 text-red-800 border-red-300';
      case 'voicemail': return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'cancelled': return 'bg-slate-100 text-slate-700 border-slate-300';
      case 'failed': return 'bg-red-100 text-red-800 border-red-300';
      default: return 'bg-orange-100 text-orange-800 border-orange-300';
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading call logs...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">📞 Calls Report</h1>
          <p className="text-slate-600 mt-1">Incoming and outgoing Kommuno calls, plus calls logged in the CRM</p>
        </div>
        <button
          onClick={loadData}
          className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-sm"
        >
          🔄 Refresh
        </button>
      </div>

      {isAdmin && <RecordingStorage />}
      {isAdmin && <CallLogCleanup onChanged={loadData} />}

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-gradient-to-br from-blue-500 to-blue-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Total Calls</div>
          <div className="text-3xl font-bold mt-1">{stats.totalCalls}</div>
        </div>
        
        <div className="bg-gradient-to-br from-green-500 to-green-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Lead Calls</div>
          <div className="text-3xl font-bold mt-1">{stats.leadCalls}</div>
        </div>
        
        <div className="bg-gradient-to-br from-orange-500 to-orange-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Non-Lead Calls</div>
          <div className="text-3xl font-bold mt-1">{stats.nonLeadCalls}</div>
        </div>
        
        <div className="bg-gradient-to-br from-purple-500 to-purple-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Call Duration</div>
          <div className="text-3xl font-bold mt-1">{formatDuration(stats.totalDuration)}</div>
        </div>
        
        <div className="bg-gradient-to-br from-indigo-500 to-indigo-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Connected Duration</div>
          <div className="text-3xl font-bold mt-1">{formatDuration(stats.totalConnectedDuration)}</div>
        </div>
        
        <div className="bg-gradient-to-br from-teal-500 to-teal-600 text-white p-4 rounded-lg shadow-lg">
          <div className="text-sm font-semibold opacity-90">Connected Calls</div>
          <div className="text-3xl font-bold mt-1">{stats.answeredCalls}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-300">
        <h2 className="text-lg font-bold text-slate-800 mb-4">🔍 Filters</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Call Type Filter */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Call Type</label>
            <select
              value={filterCallType}
              onChange={(e) => setFilterCallType(e.target.value as any)}
              className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
            >
              <option value="all">All Calls</option>
              <option value="lead">Lead Calls Only</option>
              <option value="non-lead">Non-Lead Calls Only</option>
            </select>
          </div>

          {/* Lead Name Filter */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Lead Name</label>
            <input
              type="text"
              value={filterLeadName}
              onChange={(e) => setFilterLeadName(e.target.value)}
              placeholder="Search by lead name..."
              className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
            />
          </div>

          {/* User Filter (Admin only) */}
          {isAdmin && (
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">User</label>
              <select
                value={filterUser}
                onChange={(e) => setFilterUser(e.target.value)}
                className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
              >
                <option value="all">All Users</option>
                <UserFilterOptions users={availableUsers} getLabel={(user) => user.name || user.email || ''} />
              </select>
            </div>
          )}

          {/* Date From */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">From Date</label>
            <input
              type="date"
              value={filterDateFrom}
              onChange={(e) => setFilterDateFrom(e.target.value)}
              className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
            />
          </div>

          {/* Date To */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">To Date</label>
            <input
              type="date"
              value={filterDateTo}
              onChange={(e) => setFilterDateTo(e.target.value)}
              className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
            />
          </div>

          {/* Outcome Filter */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">Status</label>
            <select
              value={filterOutcome}
              onChange={(e) => setFilterOutcome(e.target.value)}
              className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg focus:border-indigo-500"
            >
              <option value="all">All statuses</option>
              <option value="answered">Connected</option>
              <option value="not-connected">Not connected</option>
              <option value="agent-no-answer">CRM User didn't pick up</option>
              <option value="customer-no-answer">Customer did not pick up</option>
              <option value="busy">Customer phone Busy</option>
              <option value="voicemail">Customer phone on Voicemail</option>
              <option value="failed">Call failed</option>
              <option value="cancelled">Call Cancelled</option>
            </select>
          </div>
        </div>

        {/* Clear Filters */}
        <div className="mt-4">
          <button
            onClick={() => {
              setFilterCallType('all');
              setFilterLeadName('');
              setFilterUser(isAdmin ? 'all' : currentUser);
              setFilterDateFrom('');
              setFilterDateTo('');
              setFilterOutcome('all');
            }}
            className="px-4 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
          >
            ✖️ Clear All Filters
          </button>
        </div>
      </div>

      {kommunoStatus && !kommunoStatus.apiOk && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold" title={kommunoStatus.testLog || 'API error'}>API error</p>
        </div>
      )}
      {kommunoStatus?.apiOk && kommunoStatus.testMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
          <p className="font-semibold" title={kommunoStatus.testLog || kommunoStatus.testMessage}>{kommunoStatus.testMessage}</p>
        </div>
      )}

      {/* Call Logs Table */}
      <div className="bg-white rounded-lg shadow-sm border border-slate-300 overflow-hidden">
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm">
          <div>
            <span className="font-semibold text-slate-600">Total call duration: </span>
            <span className="font-bold text-slate-900">{formatDuration(stats.totalDuration)}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-600">Total connected duration: </span>
            <span className="font-bold text-slate-900">{formatDuration(stats.totalConnectedDuration)}</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gradient-to-r from-indigo-600 to-blue-600 text-white">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-bold">Date & Time</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Phone Number</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Type</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Lead/Contact</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Call Duration</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Connected Duration</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Status</th>
                <th className="px-4 py-3 text-left text-sm font-bold">User</th>
                <th className="px-4 py-3 text-left text-sm font-bold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredCalls.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    No call logs found. Calls will appear here after you make them through the app.
                  </td>
                </tr>
              ) : (
                filteredCalls.map(call => {
                  const status = resolveCallStatus(call.outcome, call.notes);
                  const contactFacts = callContactFacts(call, leads);
                  return (
                  <tr key={call.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-sm text-slate-900">
                      {formatDateTime(call.timestamp)}
                    </td>
                    <td className="px-4 py-3 text-sm font-mono font-semibold text-indigo-600">
                      <div>{call.phoneNumber}</div>
                      {contactFacts.phoneRole && (
                        <div className="mt-0.5 font-sans text-xs font-medium text-slate-500">{contactFacts.phoneRole}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <div className="flex flex-col gap-1">
                      {call.direction && (
                        <span className={`px-2 py-1 rounded-full text-xs font-semibold ${call.direction === 'INCOMING' ? 'bg-sky-100 text-sky-800' : 'bg-violet-100 text-violet-800'}`}>
                          {call.direction === 'INCOMING' ? 'Incoming' : 'Outgoing'}
                        </span>
                      )}
                      <span className={`px-2 py-1 rounded-full text-xs font-semibold ${
                        call.callType === 'lead' 
                          ? 'bg-green-100 text-green-800' 
                          : 'bg-orange-100 text-orange-800'
                      }`}>
                        {call.callType === 'lead' ? '📋 Lead' : '📞 Non-Lead'}
                      </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-900">
                      {call.leadName && <div className="font-semibold">{call.leadName}</div>}
                      {(call.contactName || contactFacts.designation) && (
                        <div className="text-slate-600">
                          {[call.contactName, contactFacts.designation].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {!call.leadName && !call.contactName && !contactFacts.designation && <span className="text-slate-400 italic">N/A</span>}
                    </td>
                    <td className="px-4 py-3 text-sm font-semibold text-slate-900">
                      {formatDuration(call.duration)}
                    </td>
                    <td className="px-4 py-3 text-sm font-semibold text-slate-900">
                      {formatDuration(Number(call.connectedDuration) || 0)}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {status.key === 'no-ring' && kommunoStatus && !kommunoStatus.apiOk ? (
                        <span className="px-2 py-1 rounded-full text-xs font-semibold border bg-amber-100 text-amber-950 border-amber-300" title={kommunoStatus.testLog || 'API error'}>API error</span>
                      ) : status.label ? (
                        <span className={`px-2 py-1 rounded-full text-xs font-semibold border ${getOutcomeColor(status.key)}`}>
                          {getOutcomeIcon(status.key)} {status.label}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-900">
                      {call.userName}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600 max-w-xs">
                      {call.outcome === 'no-ring' ? null : (
                        <div className="truncate">{call.notes || <span className="text-slate-400 italic">No notes</span>}</div>
                      )}
                      {(call.recordingUrl || call.recordingSaved) && (
                        <div className="mt-2">
                          <CallRecordingPlay id={call.id} available={Boolean(call.recordingSaved)} />
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};