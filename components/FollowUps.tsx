import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import type { Lead, FollowUp } from '../types';
import { AGENT_CATEGORIES } from '../types';
import { Modal } from './Modal';
import { getUserDisplayName as utilGetUserDisplayName, cleanCorruptedData } from '../utils/dataCleaning';
import { exportLeadsToCSV } from '../services/exportService';
import { DetailedFollowUpReport } from './DetailedFollowUpReport';
import { SimplePagination } from './SimplePagination';
import { CustomDateTimePicker } from './CustomDateTimePicker';
import { UserFilterOptions } from './UserFilterOptions';
import { isInactiveUser } from '../utils/userSelect';
import { followUpBelongsToUser } from '../utils/userDataScope';
import { parseMeetingNotesMeta } from './MeetingLeadFacts';
import { MultiSelect } from './MultiSelect';
import { followUpEditRemainingMs, formatFollowUpEditCountdown } from '../utils/dateTime';

const AGENT_TIER_OPTIONS = AGENT_CATEGORIES.map((tier) => ({
  value: tier,
  label: tier,
}));


function ClampedNote({ label, text }: { label?: string; text: string }) {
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
      {label ? (
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      ) : null}
      <p ref={ref} className={`fu-card-notes ${expanded ? '' : 'line-clamp-2'}`}>{value}</p>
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

interface FollowUpsProps {
  leads: Lead[];
  currentUser: string;
  isAdmin: boolean;
  availableUsers: Array<{ id: string, name: string, email: string, role: string, status?: string }>;
  onUpdateLead?: (leadId: string, updates: Partial<Lead>) => void;
  onAddFollowUp?: (leadId: string, followUp: any) => Promise<void>;
}

const FollowUpsInner: React.FC<FollowUpsProps> = ({
  leads,
  currentUser,
  isAdmin,
  availableUsers,
  onUpdateLead,
  onAddFollowUp
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'planned' | 'completed' | 'detailed-report'>('all');
  const [dateFilter, setDateFilter] = useState({
    startDate: new Date().toISOString().split('T')[0], // Today
    endDate: new Date().toISOString().split('T')[0]    // Today
  });

  // Filter states
  const [userFilter, setUserFilter] = useState<string>('all');
  const [agencyCategoryFilter, setAgencyCategoryFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>('all');

  // New filters
  const [agencyNameFilter, setAgencyNameFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [dateRangeFilter, setDateRangeFilter] = useState<{
    from: string;
    to: string;
  }>({ from: '', to: '' });

  const [lastUpdatedRangeFilter, setLastUpdatedRangeFilter] = useState<{
    from: string;
    to: string;
  }>({ from: '', to: '' });

  const [appliedFilters, setAppliedFilters] = useState<{
    user: string;
    category: string[];
    type: string;
    agency: string;
    search: string;
    dateFrom: string;
    dateTo: string;
    updatedFrom: string;
    updatedTo: string;
  }>({
    user: 'all',
    category: [],
    type: 'all',
    agency: '',
    search: '',
    dateFrom: '',
    dateTo: '',
    updatedFrom: '',
    updatedTo: '',
  });

  // Sort by filter
  const [sortBy, setSortBy] = useState<'date' | 'type' | 'status' | 'agency' | 'assignedTo' | 'lastUpdated' | 'agentTier'>('lastUpdated');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [editClock, setEditClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setEditClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Edit modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingFollowUp, setEditingFollowUp] = useState<(FollowUp & { leadId: string; agencyName: string; leadStatus: string }) | null>(null);
  const [editForm, setEditForm] = useState({
    type: 'Call',
    date: '',
    time: '',
    notes: '',
    status: 'Planned' as 'Planned' | 'Done',
    assignedTo: ''
  });

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [followUpsPerPage, setFollowUpsPerPage] = useState(10);


  // Lead edit modal state
  const [isLeadEditModalOpen, setIsLeadEditModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [leadEditForm, setLeadEditForm] = useState({
    agencyName: '',
    contactPerson: '',
    email: '',
    phone: '',
    address: '',
    status: 'New' as 'New' | 'Contacted' | 'Qualified' | 'Onboarded' | 'Rejected',
    assignedTo: '',
    notes: ''
  });

  // Apply dashboard navigation filters when navigating from dashboard
  useEffect(() => {
    const navFilters = localStorage.getItem('dashboardNavFilters');
    const navTimestamp = localStorage.getItem('dashboardNavTimestamp');

    if (navFilters && navTimestamp) {
      try {
        const parsedFilters = JSON.parse(navFilters);
        const timestamp = parseInt(navTimestamp);
        const now = Date.now();

        // Only apply if navigation happened recently (within 5 seconds)
        if (now - timestamp < 5000) {
          // Apply leadIds filter to show specific leads
          if (parsedFilters.leadIds && parsedFilters.leadIds.length > 0) {
            // Filter leads by leadIds - this will be handled in the rendering logic
            // Store for use in filtering
            (window as any).dashboardNavLeadIds = parsedFilters.leadIds;
          }

          // Apply follow-up type filter
          if (parsedFilters.followUpType) {
            setTypeFilter(parsedFilters.followUpType);
            setAppliedFilters((prev) => ({ ...prev, type: parsedFilters.followUpType }));
          }

          // Apply follow-up status filter
          if (parsedFilters.followUpStatus) {
            if (parsedFilters.followUpStatus === 'Planned') {
              setActiveTab('planned');
            } else if (parsedFilters.followUpStatus === 'Done') {
              setActiveTab('completed');
            }
          }

          // Clear the stored filters after applying
          localStorage.removeItem('dashboardNavFilters');
          localStorage.removeItem('dashboardNavTimestamp');
          setTimeout(() => {
            delete (window as any).dashboardNavLeadIds;
          }, 10000);
        }
      } catch (e) {
        console.error('Error applying dashboard navigation filters:', e);
      }
    }
  }, []);

  // New follow-up modal state
  const [isNewFollowUpModalOpen, setIsNewFollowUpModalOpen] = useState(false);
  const [isAddingNewFollowUp, setIsAddingNewFollowUp] = useState(false);
  const [newFollowUpForm, setNewFollowUpForm] = useState({
    type: 'Call',
    date: '',
    time: '',
    notes: '',
    assignedTo: ''
  });

  // History modal state
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [countDetailModal, setCountDetailModal] = useState<{
    leadId: string;
    agencyName: string;
    mode: 'followups' | 'meetings';
  } | null>(null);

  // Debug information visibility state
  const [showDebugInfo, setShowDebugInfo] = useState(false);

  // Reset pagination when filters or tab change
  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, appliedFilters, dateFilter, followUpsPerPage]);


  // Function to ensure follow-up has proper timestamps
  const ensureFollowUpTimestamps = (followUp: any) => {
    if (!followUp.createdAt) {
      followUp.createdAt = new Date().toISOString();
    }
    if (!followUp.updatedAt) {
      followUp.updatedAt = followUp.createdAt;
    }
    return followUp;
  };

  // Simple function to get user display name
  const getUserDisplayName = (email: string): string => {
    if (!email) return 'N/A';

    // Try to find user in availableUsers first
    if (availableUsers && availableUsers.length > 0) {
      const user = availableUsers.find(u => u.email && u.email.toLowerCase() === email.toLowerCase());
      if (user && user.name && user.name.trim()) {
        return user.name;
      }
    }

    // Simple mapping for common emails to names
    const emailToNameMap: { [key: string]: string } = {
      'iapplyam2b2b@gmail.com': 'Nakul Kathota',
      'canamrakesh@gmail.com': 'Rakesh',
      'amit.iapply@gmail.com': 'Amit Kumar',
      'admin@iapply.com': 'Admin',
      'support@iapply.com': 'Support Team'
    };

    // Check if we have a mapping for this email
    const mappedName = emailToNameMap[email.toLowerCase()];
    if (mappedName) {
      return mappedName;
    }

    // Fallback: Extract name from email (before @ symbol)
    const emailPrefix = email.split('@')[0];
    return emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1);
  };
  const formatPersonWithEmail = (stored?: string): string => {
    const raw = String(stored || '').trim();
    if (!raw) return 'N/A';
    const name = getUserDisplayName(raw);
    const matched = (availableUsers || []).find((u) => u.email && u.email.toLowerCase() === raw.toLowerCase());
    const email = String(matched?.email || (raw.includes('@') ? raw : '')).trim();
    if (!email || email.toLowerCase() === name.toLowerCase()) return name;
    return `${name} (${email})`;
  };

  const leadById = useMemo(() => {
    const map = new Map<string, Lead>();
    for (const lead of Array.isArray(leads) ? leads : []) {
      if (lead?.id != null && String(lead.id) !== '') map.set(String(lead.id), lead);
    }
    return map;
  }, [leads]);
  const leadFor = (id?: string) => (id ? leadById.get(String(id)) : undefined);

  // Sort function for follow-ups
  const sortFollowUps = (followUps: (FollowUp & { leadId: string; agencyName: string; leadStatus: string })[]) => {
    return [...followUps].sort((a, b) => {
      let comparison = 0;

      switch (sortBy) {
        case 'date':
          comparison = new Date(a.date).getTime() - new Date(b.date).getTime();
          break;
        case 'type':
          comparison = a.type.localeCompare(b.type);
          break;
        case 'status':
          comparison = a.status.localeCompare(b.status);
          break;
        case 'agency':
          comparison = a.agencyName.localeCompare(b.agencyName);
          break;
        case 'assignedTo':
          const aAssigned = a.assignedTo || '';
          const bAssigned = b.assignedTo || '';
          comparison = aAssigned.localeCompare(bAssigned);
          break;
        case 'lastUpdated':
          const aLastUpdate = a.updatedAt || a.createdAt || a.date;
          const bLastUpdate = b.updatedAt || b.createdAt || b.date;
          comparison = new Date(aLastUpdate).getTime() - new Date(bLastUpdate).getTime();
          break;
        case 'agentTier': {
          const rank = (leadId: string) => {
            const category = String(leadFor(leadId)?.agentCategory || '');
            const index = AGENT_CATEGORIES.indexOf(category as typeof AGENT_CATEGORIES[number]);
            return index === -1 ? AGENT_CATEGORIES.length : index;
          };
          comparison = rank(a.leadId) - rank(b.leadId);
          break;
        }
        default:
          comparison = 0;
      }

      return sortOrder === 'asc' ? comparison : -comparison;
    });
  };

  // Get all follow-ups from all leads
  const allFollowUps = useMemo(() => {
    const followUps: (FollowUp & { leadId: string; agencyName: string; leadStatus: string })[] = [];

    // 🟢 SAFE FIX: Ensure leads is an array
    const safeLeads = Array.isArray(leads) ? leads : [];

    safeLeads.forEach(lead => {
      // 🟢 SAFE FIX: Ensure followUps exists
      const safeLeadFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];

      safeLeadFollowUps.forEach(followUp => {
        followUps.push({
          ...followUp,
          leadId: lead.id,
          agencyName: lead.agencyName || 'Unknown',
          leadStatus: lead.status || 'Unknown'
        });
      });
    });

    return followUps.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [leads, currentUser, isAdmin]);

  // Filter follow-ups based on current user (if not admin)
  // Since displayedLeads already filters leads properly, we just need to show follow-ups from those leads
  const filteredFollowUps = useMemo(() => {
    if (isAdmin) {
      return allFollowUps;
    }

    // For non-admin users, show all follow-ups from leads they have access to
    // The displayedLeads filtering already handles this correctly
    return allFollowUps.filter(followUp => {
      const lead = leadFor(followUp.leadId);
      if (!lead) return false;
      return followUpBelongsToUser(followUp, lead, currentUser, availableUsers);
    });
  }, [allFollowUps, isAdmin, currentUser, leadById, availableUsers]);

  // All follow-ups with simple filtering
  const allFollowUpsFiltered = useMemo(() => {
    return filteredFollowUps.filter(followUp => {
      // User filter (admin can isolate unassigned leads / follow-ups)
      const leadForFilter = leadFor(followUp.leadId);
      const effectiveAssignee = followUp.assignedTo || leadForFilter?.accountManager || '';
      // Non-admins cannot switch the user filter onto someone else's rows.
      const userMatches = !isAdmin
        ? followUpBelongsToUser(followUp, leadForFilter, currentUser, availableUsers)
        : (
          appliedFilters.user === 'all' ||
          (appliedFilters.user === 'unassigned' && !String(effectiveAssignee).trim()) ||
          (appliedFilters.user !== 'unassigned' && (
            (followUp.assignedTo && followUp.assignedTo.toLowerCase().includes(appliedFilters.user.toLowerCase())) ||
            (leadForFilter?.createdBy?.toLowerCase().includes(appliedFilters.user.toLowerCase()))
          ))
        );

      // Agency Category filter
      const agencyCategoryMatches =
        appliedFilters.category.length === 0 ||
        (Boolean(leadForFilter?.agentCategory) &&
          appliedFilters.category.includes(leadForFilter!.agentCategory!));

      // Type filter
      const typeMatches = appliedFilters.type === 'all' || followUp.type.toLowerCase() === appliedFilters.type.toLowerCase();

      // Agency/Agent Name filter
      const agencyNameMatches = !appliedFilters.agency ||
        (followUp.agencyName || '').toLowerCase().includes(appliedFilters.agency.toLowerCase());

      // Free-text search across follow-up record fields
      const needle = appliedFilters.search.trim().toLowerCase();
      const searchMatches = !needle || (() => {
        const lead = leadForFilter;
        const haystack = [
          followUp.agencyName,
          followUp.type,
          followUp.notes,
          followUp.status,
          followUp.assignedTo,
          followUp.createdBy,
          lead?.accountManager,
          lead?.salesPerson,
          lead?.agentCategory,
          ...(Array.isArray(lead?.contacts) ? lead!.contacts!.flatMap((c) => [c.name, c.phone, c.email, c.city]) : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(needle);
      })();

      // Date Range filter
      const dateRangeMatches = (!appliedFilters.dateFrom && !appliedFilters.dateTo) ||
        (() => {
          const followUpDate = new Date(followUp.date);
          if (Number.isNaN(followUpDate.getTime())) {
            return false;
          }

          const fromDate = appliedFilters.dateFrom ? new Date(appliedFilters.dateFrom) : null;
          const toDate = appliedFilters.dateTo ? new Date(appliedFilters.dateTo) : null;

          if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime()))) {
            return false;
          }

          if (fromDate) fromDate.setHours(0, 0, 0, 0);
          if (toDate) toDate.setHours(23, 59, 59, 999);

          return (!fromDate || followUpDate >= fromDate) && (!toDate || followUpDate <= toDate);
        })();

      // Last Updated Range filter
      const lastUpdatedMatches = (!appliedFilters.updatedFrom && !appliedFilters.updatedTo) ||
        (() => {
          const lastUpdateDateStr = followUp.updatedAt || followUp.createdAt || followUp.date;
          const lastUpdateDate = new Date(lastUpdateDateStr);
          if (Number.isNaN(lastUpdateDate.getTime())) {
            return false;
          }

          const fromDate = appliedFilters.updatedFrom ? new Date(appliedFilters.updatedFrom) : null;
          const toDate = appliedFilters.updatedTo ? new Date(appliedFilters.updatedTo) : null;

          if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime()))) {
            return false;
          }

          if (fromDate) fromDate.setHours(0, 0, 0, 0);
          if (toDate) toDate.setHours(23, 59, 59, 999);

          return (!fromDate || lastUpdateDate >= fromDate) && (!toDate || lastUpdateDate <= toDate);
        })();

      return userMatches && agencyCategoryMatches && typeMatches && agencyNameMatches && searchMatches && dateRangeMatches && lastUpdatedMatches;
    });
  }, [filteredFollowUps, appliedFilters, leadById, isAdmin, currentUser, availableUsers]);

  // Planned follow-ups (simplified)
  const plannedFollowUps = useMemo(() => {
    return allFollowUpsFiltered.filter(followUp => followUp.status === 'Planned');
  }, [allFollowUpsFiltered]);

  // Completed follow-ups within date range (simplified)
  const completedFollowUps = useMemo(() => {
    return allFollowUpsFiltered.filter(followUp => {
      const followUpDate = new Date(followUp.date).toISOString().split('T')[0];
      const isInDateRange = followUpDate >= dateFilter.startDate && followUpDate <= dateFilter.endDate;
      return followUp.status === 'Done' && isInDateRange;
    });
  }, [allFollowUpsFiltered, dateFilter]);

  // Get the current tab's follow-ups
  const currentTabFollowUps = useMemo(() => {
    switch (activeTab) {
      case 'all':
        return sortFollowUps(allFollowUpsFiltered);
      case 'planned':
        return sortFollowUps(plannedFollowUps);
      case 'completed':
        return sortFollowUps(completedFollowUps);
      case 'detailed-report':
        return []; // No follow-ups needed for detailed report tab
      default:
        return sortFollowUps(allFollowUpsFiltered);
    }
  }, [activeTab, allFollowUpsFiltered, plannedFollowUps, completedFollowUps, sortBy, sortOrder]);

  // Paginated follow-ups
  const paginatedFollowUps = useMemo(() => {
    const startIndex = (currentPage - 1) * followUpsPerPage;
    return currentTabFollowUps.slice(startIndex, startIndex + followUpsPerPage);
  }, [currentTabFollowUps, currentPage, followUpsPerPage]);

  const totalPages = Math.ceil(currentTabFollowUps.length / followUpsPerPage);


  // Statistics
  const stats = useMemo(() => {
    const totalPlanned = plannedFollowUps.length;
    const totalCompleted = completedFollowUps.length;
    const totalAll = allFollowUpsFiltered.length;

    return {
      totalAll,
      totalPlanned,
      totalCompleted,
      totalOverdue: plannedFollowUps.filter(f => new Date(f.date) < new Date()).length
    };
  }, [allFollowUpsFiltered, plannedFollowUps, completedFollowUps]);

  // Handle follow-up status update
  const applySearch = () => {
    setAppliedFilters({
      user: userFilter,
      category: agencyCategoryFilter,
      type: typeFilter,
      agency: agencyNameFilter,
      search: searchTerm,
      dateFrom: dateRangeFilter.from,
      dateTo: dateRangeFilter.to,
      updatedFrom: lastUpdatedRangeFilter.from,
      updatedTo: lastUpdatedRangeFilter.to,
    });
    setCurrentPage(1);
  };

  const sortByAgentTier = () => {
    if (sortBy === 'agentTier') {
      setSortOrder((order) => (order === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortBy('agentTier');
    setSortOrder('asc');
  };

  const handleUpdateFollowUpStatus = async (leadId: string, followUpId: string, newStatus: 'Planned' | 'Done') => {
    if (!onUpdateLead) return;

    try {
      const lead = leadFor(leadId);
      if (!lead) return;

      // 🟢 SAFE FIX: Ensure followUps array exists
      const currentFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];

      const updatedFollowUps = currentFollowUps.map(fu =>
        fu.id === followUpId ? {
          ...fu,
          status: newStatus,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser
        } : fu
      );

      await onUpdateLead(leadId, { followUps: updatedFollowUps });
    } catch (error) {
      console.error('Error updating follow-up status:', error);
      alert('Failed to update follow-up status');
    }
  };

  // Handle marking follow-up as updated
  const handleMarkAsUpdated = async (leadId: string, followUpId: string) => {
    if (!onUpdateLead) return;

    try {
      const lead = leadFor(leadId);
      if (!lead) return;

      // 🟢 SAFE FIX: Ensure followUps array exists
      const currentFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];

      const updatedFollowUps = currentFollowUps.map(fu =>
        fu.id === followUpId ? {
          ...fu,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser
        } : fu
      );

      await onUpdateLead(leadId, { followUps: updatedFollowUps });
      alert('✅ Follow-up marked as updated!');
    } catch (error) {
      console.error('Error marking follow-up as updated:', error);
      alert('Failed to mark follow-up as updated');
    }
  };

  // Handle lead name click - open lead edit modal
  const handleLeadNameClick = (lead: Lead) => {
    try {
      console.log('🔧 Opening lead edit modal for:', lead);
      setEditingLead(lead);
      // 🟢 SAFE FIX: Safe contact access
      const firstContact = Array.isArray(lead.contacts) ? lead.contacts[0] : null;

      setLeadEditForm({
        agencyName: lead.agencyName || '',
        contactPerson: firstContact?.name || '',
        email: firstContact?.email || '',
        phone: firstContact?.phone || '',
        address: firstContact?.address || '',
        status: lead.status || 'New',
        assignedTo: lead.accountManager || lead.salesPerson || '',
        notes: ''
      });
      setIsLeadEditModalOpen(true);
      console.log('✅ Lead edit modal opened successfully');
    } catch (error) {
      console.error('❌ Error opening lead edit modal:', error);
      alert('Error opening lead edit modal. Please try again.');
    }
  };

  // Download function for Excel export
  const handleDownloadExcel = () => {
    try {
      exportLeadsToCSV(leads);
    } catch (error) {
      console.error('Error exporting data:', error);
      alert('Error exporting data. Please try again.');
    }
  };

  // Handle edit follow-up click
  const handleEditFollowUp = (followUp: FollowUp & { leadId: string; agencyName: string; leadStatus: string }) => {
    if (followUpEditRemainingMs(followUp.createdAt) <= 0) {
      alert('The 2-minute edit window for this follow-up has ended.');
      return;
    }
    try {
      console.log('🔧 Opening edit modal for follow-up:', followUp);
      const followUpDate = new Date(followUp.date);
      setEditingFollowUp(followUp);
      setEditForm({
        type: followUp.type,
        date: followUpDate.toISOString().split('T')[0],
        time: followUpDate.toTimeString().slice(0, 5),
        notes: followUp.notes || '',
        status: followUp.status,
        assignedTo: (followUp as any).assignedTo || ''
      });
      setIsEditModalOpen(true);
      console.log('✅ Edit modal opened successfully');
    } catch (error) {
      console.error('❌ Error opening edit modal:', error);
      alert('Error opening edit modal. Please try again.');
    }
  };

  // Handle save edited lead
  const handleSaveLead = async () => {
    if (!editingLead || !onUpdateLead) return;

    try {
      const existingContacts = Array.isArray(editingLead.contacts) ? editingLead.contacts : [];

      const updatedLead = {
        ...editingLead,
        agencyName: leadEditForm.agencyName,
        status: leadEditForm.status as any,
        accountManager: leadEditForm.assignedTo,
        contacts: [{
          id: existingContacts[0]?.id || `contact_${Date.now()}`,
          name: leadEditForm.contactPerson,
          role: existingContacts[0]?.role || 'Primary Contact',
          phone: leadEditForm.phone,
          email: leadEditForm.email,
          address: leadEditForm.address
        }, ...existingContacts.slice(1)]
      };

      await onUpdateLead(editingLead.id, updatedLead);
      setIsLeadEditModalOpen(false);
      setEditingLead(null);
      alert('Lead updated successfully!');
    } catch (error) {
      console.error('Error updating lead:', error);
      alert('Failed to update lead');
    }
  };

  // Handle save edited follow-up
  const handleSaveFollowUp = async () => {
    if (!editingFollowUp || !onUpdateLead) return;

    try {
      const lead = leadFor(editingFollowUp.leadId);
      if (!lead) return;

      // Combine date and time
      const newDateTime = new Date(`${editForm.date}T${editForm.time}`);

      // 🟢 SAFE FIX: Ensure followUps array exists
      const currentFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];

      const updatedFollowUps = currentFollowUps.map(fu =>
        fu.id === editingFollowUp.id ? {
          ...fu,
          type: editForm.type,
          date: newDateTime.toISOString(),
          notes: editForm.notes,
          status: editForm.status,
          assignedTo: editForm.assignedTo
        } : fu
      );

      await onUpdateLead(editingFollowUp.leadId, { followUps: updatedFollowUps });
      setIsEditModalOpen(false);
      setEditingFollowUp(null);
    } catch (error) {
      console.error('Error updating follow-up:', error);
      alert('Failed to update follow-up');
    }
  };

  // Handle create new follow-up
  const handleCreateNewFollowUp = async () => {
    if (!editingLead || !onUpdateLead) return;

    setIsAddingNewFollowUp(true);

    try {
      const newDateTime = new Date(`${newFollowUpForm.date}T${newFollowUpForm.time}`);

      const newFollowUp: FollowUp = {
        id: `followup_${Date.now()}`,
        type: newFollowUpForm.type as any,
        date: newDateTime.toISOString(),
        notes: newFollowUpForm.notes,
        status: 'Planned',
        createdAt: new Date().toISOString(),
        createdBy: currentUser,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser
      };

      // 🟢 ATOMIC FIX: Use onAddFollowUp if available (server-side atomic append)
      if (onAddFollowUp) {
        await onAddFollowUp(editingLead.id, newFollowUp);
      } else if (onUpdateLead) {
        const currentFollowUps = Array.isArray(editingLead.followUps) ? editingLead.followUps : [];
        const updatedFollowUps = [...currentFollowUps, newFollowUp];
        await onUpdateLead(editingLead.id, { followUps: updatedFollowUps });
      } else {
        throw new Error('No update method available');
      }

      setIsNewFollowUpModalOpen(false);
      setNewFollowUpForm({
        type: 'Call',
        date: '',
        time: '',
        notes: '',
        assignedTo: ''
      });
      alert('New follow-up created successfully!');
    } catch (error) {
      console.error('Error creating follow-up:', error);
      alert('Failed to create follow-up');
    } finally {
      setIsAddingNewFollowUp(false);
    }
  };

  // Handle delete follow-up
  const handleDeleteFollowUp = async (leadId: string, followUpId: string) => {
    if (!onUpdateLead) return;

    if (!confirm('Are you sure you want to delete this follow-up?')) return;

    try {
      const lead = leadFor(leadId);
      if (!lead) return;

      // 🟢 SAFE FIX: Ensure followUps array exists
      const currentFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];

      const updatedFollowUps = currentFollowUps.filter(fu => fu.id !== followUpId);
      await onUpdateLead(leadId, { followUps: updatedFollowUps });
    } catch (error) {
      console.error('Error deleting follow-up:', error);
      alert('Failed to delete follow-up');
    }
  };

  // Format date for display
  const formatDate = (dateString: string) => {
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) {
        console.warn('Invalid date string:', dateString);
        return 'Invalid Date';
      }
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (error) {
      console.error('Error formatting date:', dateString, error);
      return 'Invalid Date';
    }
  };

  // Get status color
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'Done': return 'bg-green-100 text-green-800';
      case 'Planned': return 'bg-blue-100 text-blue-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  // Get type icon
  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'Call': return '📞';
      case 'Email': return '📧';
      case 'Meeting': return '🤝';
      default: return '📋';
    }
  };

  // Soft category chips (readable on mobile; avoid heavy gradients)
  const getAgentCategoryColor = (category: string) => {
    switch (category) {
      case 'Platinum': return 'bg-slate-100 text-slate-700 border-slate-200';
      case 'Diamond': return 'bg-cyan-50 text-cyan-800 border-cyan-200';
      case 'Gold': return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'Silver': return 'bg-slate-100 text-slate-600 border-slate-200';
      case 'Bronze': return 'bg-orange-50 text-orange-800 border-orange-200';
      case 'Beginner': return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      default: return 'bg-sky-50 text-sky-800 border-sky-200';
    }
  };

  return (
    <div className="page-shell px-0 py-1 sm:p-6 bg-gradient-to-br from-blue-50 to-indigo-100 min-h-full pb-24 overflow-x-hidden">
      <div className="max-w-7xl mx-auto min-w-0 w-full">
        <div className="mb-3 sm:mb-8 px-0.5">
          <h1 className="text-xl sm:text-3xl font-bold text-slate-800 mb-1 sm:mb-2">
            Follow-ups
          </h1>
          <p className="text-sm sm:text-base text-slate-600">Track and manage follow-ups in one place</p>

          <div className="mt-3 hidden md:flex justify-end">
            <button
              onClick={() => setShowDebugInfo(!showDebugInfo)}
              className="px-3 py-1 bg-blue-600 text-white text-xs rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2"
              title="Toggle Debug Information"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              Debug Info
            </button>
          </div>

          {/* Debug Information - Hidden by default */}
          {showDebugInfo && (
            <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
              <h3 className="text-sm font-semibold text-blue-800 mb-2">🔍 Debug Information</h3>
              <div className="text-xs text-blue-700 space-y-1">
                <p><strong>Current User:</strong> {currentUser}</p>
                <p><strong>Is Admin:</strong> {isAdmin ? 'Yes' : 'No'}</p>
                <p><strong>Total Follow-ups in System:</strong> {allFollowUps.length}</p>
                <p><strong>Visible to You:</strong> {filteredFollowUps.length}</p>
                <p><strong>Your Assigned Follow-ups:</strong> {allFollowUps.filter(f => f.assignedTo === currentUser || f.createdBy === currentUser).length}</p>
                <p><strong>Leads with Your Follow-ups:</strong> {Array.from(new Set(allFollowUps.filter(f => f.assignedTo === currentUser || f.createdBy === currentUser).map(f => f.leadId))).length}</p>

                {/* Show sample follow-ups for debugging */}
                {allFollowUps.filter(f => f.assignedTo === currentUser || f.createdBy === currentUser).length > 0 && (
                  <div className="mt-2 p-2 bg-white rounded border">
                    <p className="font-semibold">Your Follow-ups Sample:</p>
                    {allFollowUps.filter(f => f.assignedTo === currentUser || f.createdBy === currentUser).slice(0, 3).map(f => (
                      <div key={f.id} className="text-xs">
                        • {f.agencyName} - {f.type} ({f.status}) - Assigned: {f.assignedTo}
                      </div>
                    ))}
                  </div>
                )}

                {/* Show all follow-ups for debugging */}
                <div className="mt-2 p-2 bg-white rounded border">
                  <p className="font-semibold">All Follow-ups in System:</p>
                  {allFollowUps.length === 0 ? (
                    <div className="text-xs text-gray-500">No follow-ups found in the system</div>
                  ) : (
                    <>
                      {allFollowUps.slice(0, 5).map(f => (
                        <div key={f.id} className="text-xs">
                          • {f.agencyName} - {f.type} ({f.status}) - Assigned: {f.assignedTo || 'None'} - Created: {f.createdBy || 'None'}
                        </div>
                      ))}
                      {allFollowUps.length > 5 && <div className="text-xs text-gray-500">... and {allFollowUps.length - 5} more</div>}
                    </>
                  )}
                </div>

                {/* Quick Test Button */}
                <div className="mt-2 p-2 bg-green-50 rounded border border-green-200">
                  <p className="font-semibold text-green-800 mb-2">Quick Test:</p>
                  <button
                    onClick={() => {
                      console.log('🧪 Test button clicked - Current state:', {
                        currentUser,
                        isAdmin,
                        totalLeads: leads.length,
                        totalFollowUps: allFollowUps.length,
                        visibleFollowUps: filteredFollowUps.length
                      });
                      alert(`Debug Info:\nCurrent User: ${currentUser}\nIs Admin: ${isAdmin}\nTotal Leads: ${leads.length}\nTotal Follow-ups: ${allFollowUps.length}\nVisible Follow-ups: ${filteredFollowUps.length}`);
                    }}
                    className="px-3 py-1 bg-green-600 text-white text-xs rounded hover:bg-green-700"
                  >
                    🧪 Test Debug Info
                  </button>
                </div>

                {allFollowUps.filter(f => f.assignedTo === currentUser || f.createdBy === currentUser).length > filteredFollowUps.length && (
                  <p className="text-red-600 font-semibold">⚠️ Some of your follow-ups may not be visible due to lead permissions</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Statistics Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-6 mb-4 sm:mb-8 min-w-0">
          <div
            className="bg-white rounded-xl shadow-sm sm:shadow-lg p-3 sm:p-6 border border-blue-200 cursor-pointer hover:shadow-xl hover:border-blue-300 transition-all duration-200 min-w-0"
            onClick={() => setActiveTab('all')}
          >
            <div className="flex items-center justify-between gap-1 min-w-0">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-slate-600 truncate">All Follow-ups</p>
                <p className="text-xl sm:text-2xl font-bold text-blue-600">{stats.totalAll}</p>
              </div>
              <div className="hidden sm:block text-3xl" aria-hidden>📋</div>
            </div>
          </div>

          <div
            className="bg-white rounded-xl shadow-sm sm:shadow-lg p-3 sm:p-6 border border-orange-200 cursor-pointer hover:shadow-xl hover:border-orange-300 transition-all duration-200 min-w-0"
            onClick={() => setActiveTab('planned')}
          >
            <div className="flex items-center justify-between gap-1 min-w-0">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-slate-600 truncate">Planned</p>
                <p className="text-xl sm:text-2xl font-bold text-orange-600">{stats.totalPlanned}</p>
              </div>
              <div className="hidden sm:block text-3xl" aria-hidden>⏰</div>
            </div>
          </div>

          <div
            className="bg-white rounded-xl shadow-sm sm:shadow-lg p-3 sm:p-6 border border-red-200 cursor-pointer hover:shadow-xl hover:border-red-300 transition-all duration-200 min-w-0"
            onClick={() => setActiveTab('planned')}
          >
            <div className="flex items-center justify-between gap-1 min-w-0">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-slate-600 truncate">Overdue</p>
                <p className="text-xl sm:text-2xl font-bold text-red-600">{stats.totalOverdue}</p>
              </div>
              <div className="hidden sm:block text-3xl" aria-hidden>⚠️</div>
            </div>
          </div>

          <div
            className="bg-white rounded-xl shadow-sm sm:shadow-lg p-3 sm:p-6 border border-green-200 cursor-pointer hover:shadow-xl hover:border-green-300 transition-all duration-200 min-w-0"
            onClick={() => setActiveTab('completed')}
          >
            <div className="flex items-center justify-between gap-1 min-w-0">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-slate-600 truncate">Completed</p>
                <p className="text-xl sm:text-2xl font-bold text-green-600">{stats.totalCompleted}</p>
              </div>
              <div className="hidden sm:block text-3xl" aria-hidden>✅</div>
            </div>
          </div>
        </div>

        {/* Tab Navigation: pills on mobile, original underline tabs on desktop */}
        <div className="bg-white rounded-xl shadow-sm sm:shadow-lg border border-blue-200 mb-6 min-w-0 overflow-hidden">
          <div className="app-chip-row flex p-3 border-b border-slate-200 sm:hidden" role="tablist" aria-label="Follow-up views">
            <button type="button" role="tab" aria-selected={activeTab === 'all'} onClick={() => setActiveTab('all')} className={`app-chip ${activeTab === 'all' ? 'app-chip--active' : ''}`}>All ({stats.totalAll})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'planned'} onClick={() => setActiveTab('planned')} className={`app-chip app-chip--yellow ${activeTab === 'planned' ? 'app-chip--active' : ''}`}>Planned ({stats.totalPlanned})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'completed'} onClick={() => setActiveTab('completed')} className={`app-chip app-chip--green ${activeTab === 'completed' ? 'app-chip--active' : ''}`}>Done ({stats.totalCompleted})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'detailed-report'} onClick={() => setActiveTab('detailed-report')} className={`app-chip app-chip--indigo ${activeTab === 'detailed-report' ? 'app-chip--active' : ''}`}>Report</button>
          </div>
          <div className="hidden sm:flex border-b border-slate-200" role="tablist" aria-label="Follow-up views">
            <button type="button" role="tab" aria-selected={activeTab === 'all'} onClick={() => setActiveTab('all')} className={`px-6 py-4 font-semibold text-sm whitespace-nowrap transition-colors ${activeTab === 'all' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-slate-600 hover:text-blue-600'}`}>All ({stats.totalAll})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'planned'} onClick={() => setActiveTab('planned')} className={`px-6 py-4 font-semibold text-sm whitespace-nowrap transition-colors ${activeTab === 'planned' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-slate-600 hover:text-blue-600'}`}>Planned ({stats.totalPlanned})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'completed'} onClick={() => setActiveTab('completed')} className={`px-6 py-4 font-semibold text-sm whitespace-nowrap transition-colors ${activeTab === 'completed' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-slate-600 hover:text-blue-600'}`}>Done ({stats.totalCompleted})</button>
            <button type="button" role="tab" aria-selected={activeTab === 'detailed-report'} onClick={() => setActiveTab('detailed-report')} className={`px-6 py-4 font-semibold text-sm whitespace-nowrap transition-colors ${activeTab === 'detailed-report' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-slate-600 hover:text-blue-600'}`}>Report</button>
          </div>

          <div className="p-2 sm:p-6 min-w-0">
            {activeTab === 'detailed-report' ? (
              <DetailedFollowUpReport
                currentUser={currentUser}
                isAdmin={isAdmin}
                availableUsers={availableUsers}
              />
            ) : (
              /* Unified Follow-ups Display */
              <div>
                <div className="flex flex-col gap-4 mb-6">
                  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
                    <div>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-800">
                        {activeTab === 'all' && 'All Follow-ups'}
                        {activeTab === 'planned' && 'Planned Follow-ups'}
                        {activeTab === 'completed' && 'Completed Follow-ups'}
                        {activeTab === 'detailed-report' && 'Detailed Report'}
                      </h2>
                      <p className="text-sm text-slate-500 mt-0.5">
                        {currentTabFollowUps.length} follow-up{currentTabFollowUps.length !== 1 ? 's' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {appliedFilters.user !== 'all' && (
                        <span className="lead-chip bg-sky-50 text-sky-800 border-sky-200">
                          User: {appliedFilters.user === 'unassigned' ? 'Unassigned' : getUserDisplayName(appliedFilters.user)}
                        </span>
                      )}
                      {appliedFilters.category.length > 0 && (
                        <span className="lead-chip bg-amber-50 text-amber-800 border-amber-200">
                          Agent tier: {appliedFilters.category.join(', ')}
                        </span>
                      )}
                      {appliedFilters.type !== 'all' && (
                        <span className="lead-chip bg-emerald-50 text-emerald-800 border-emerald-200">Type: {appliedFilters.type}</span>
                      )}
                      {sortBy === 'agentTier' && (
                        <span className="lead-chip bg-indigo-50 text-indigo-800 border-indigo-200">
                          Sorted by agent tier
                        </span>
                      )}
                      {activeTab === 'completed' && (
                        <span className="lead-chip bg-violet-50 text-violet-800 border-violet-200">
                          {dateFilter.startDate} → {dateFilter.endDate}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="fu-filter-panel">
                    <div className="fu-filter-grid">
                      <div className="fu-filter-field">
                        <label htmlFor="fu-search-filter">Search follow-ups</label>
                        <input
                          id="fu-search-filter"
                          type="text"
                          placeholder="Search notes, agency, type, assignee…"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }}
                        />
                      </div>

                      <div className="fu-filter-field">
                        <label htmlFor="fu-user-filter">User</label>
                        {isAdmin ? (
                          <select
                            id="fu-user-filter"
                            value={userFilter}
                            onChange={(e) => setUserFilter(e.target.value)}
                            className={
                              userFilter !== 'all' && isInactiveUser(availableUsers.find(u => u.email === userFilter))
                                ? 'is-inactive-user'
                                : undefined
                            }
                          >
                            <option value="all">All Users</option>
                            <option value="unassigned">Unassigned</option>
                            <UserFilterOptions users={availableUsers} />
                          </select>
                        ) : (
                          <input
                            id="fu-user-filter"
                            value={getUserDisplayName(currentUser)}
                            readOnly
                            aria-readonly="true"
                          />
                        )}
                      </div>

                      <div className="fu-filter-field">
                        <label htmlFor="fu-category-filter">Agency Category</label>
                        <MultiSelect
                          options={AGENT_TIER_OPTIONS}
                          selectedValues={agencyCategoryFilter}
                          onChange={setAgencyCategoryFilter}
                          placeholder="All Categories"
                          showSelectedTags={false}
                        />
                      </div>

                      <div className="fu-filter-field">
                        <label htmlFor="fu-type-filter">Type</label>
                        <select
                          id="fu-type-filter"
                          value={typeFilter}
                          onChange={(e) => setTypeFilter(e.target.value)}
                        >
                          <option value="all">All Types</option>
                          <option value="call">Call</option>
                          <option value="meeting">Meeting</option>
                          <option value="email">Email</option>
                          <option value="new assessment">New Assessment</option>
                          <option value="assessment follow-up">Assessment Follow-up</option>
                          <option value="whatsapp">WhatsApp</option>
                          <option value="follow-up">Follow-up</option>
                        </select>
                      </div>

                      <div className="fu-filter-field">
                        <label htmlFor="fu-agency-filter">Agency / Agent</label>
                        <input
                          id="fu-agency-filter"
                          type="text"
                          placeholder="Search name..."
                          value={agencyNameFilter}
                          onChange={(e) => setAgencyNameFilter(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }}
                        />
                      </div>

                      <div className="fu-filter-field">
                        <label>Date Range</label>
                        <div className="fu-filter-range">
                          <div className="fu-filter-date">
                            <span className="fu-filter-date-label">From</span>
                            <input
                              type="date"
                              aria-label="Date from"
                              value={dateRangeFilter.from}
                              onChange={(e) => setDateRangeFilter(prev => ({ ...prev, from: e.target.value }))}
                            />
                          </div>
                          <span className="fu-filter-to">to</span>
                          <div className="fu-filter-date">
                            <span className="fu-filter-date-label">To</span>
                            <input
                              type="date"
                              aria-label="Date to"
                              value={dateRangeFilter.to}
                              onChange={(e) => setDateRangeFilter(prev => ({ ...prev, to: e.target.value }))}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="fu-filter-field">
                        <label>Last Updated</label>
                        <div className="fu-filter-range">
                          <div className="fu-filter-date">
                            <span className="fu-filter-date-label">From</span>
                            <input
                              type="date"
                              aria-label="Last updated from"
                              value={lastUpdatedRangeFilter.from}
                              onChange={(e) => setLastUpdatedRangeFilter(prev => ({ ...prev, from: e.target.value }))}
                            />
                          </div>
                          <span className="fu-filter-to">to</span>
                          <div className="fu-filter-date">
                            <span className="fu-filter-date-label">To</span>
                            <input
                              type="date"
                              aria-label="Last updated to"
                              value={lastUpdatedRangeFilter.to}
                              onChange={(e) => setLastUpdatedRangeFilter(prev => ({ ...prev, to: e.target.value }))}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="fu-filter-field">
                        <label htmlFor="fu-sort-filter">Sort</label>
                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                          <select
                            id="fu-sort-filter"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value as 'date' | 'type' | 'status' | 'agency' | 'assignedTo' | 'lastUpdated' | 'agentTier')}
                            className="flex-1 min-w-[120px] h-[40px]"
                          >
                            <option value="date">Date</option>
                            <option value="type">Type</option>
                            <option value="status">Status</option>
                            <option value="agency">Agency</option>
                            <option value="assignedTo">Assigned To</option>
                            <option value="lastUpdated">Last Updated Date</option>
                            <option value="agentTier">Agent tier</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                            className="app-icon-btn h-[40px] px-3 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 text-slate-700"
                            title={`Sort ${sortOrder === 'asc' ? 'Descending' : 'Ascending'}`}
                            aria-label={`Sort ${sortOrder === 'asc' ? 'descending' : 'ascending'}`}
                          >
                            {sortOrder === 'asc' ? '↑' : '↓'}
                          </button>
                          <div className="min-w-[140px]">
                            <MultiSelect
                              options={AGENT_TIER_OPTIONS}
                              selectedValues={agencyCategoryFilter}
                              onChange={setAgencyCategoryFilter}
                              placeholder="Agent tier"
                              showSelectedTags={false}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={applySearch}
                            className="app-icon-btn h-[40px] px-3 whitespace-nowrap rounded-lg border border-indigo-500 bg-white text-indigo-700 hover:bg-indigo-50"
                          >
                            Search Now
                          </button>
                        </div>
                      </div>

                      {activeTab === 'completed' && (
                        <div className="fu-filter-field">
                          <label>Completed Window</label>
                          <div className="fu-filter-range">
                            <div className="fu-filter-date">
                              <span className="fu-filter-date-label">From</span>
                              <input
                                type="date"
                                aria-label="Completed from"
                                value={dateFilter.startDate}
                                onChange={(e) => setDateFilter(prev => ({ ...prev, startDate: e.target.value }))}
                              />
                            </div>
                            <span className="fu-filter-to">to</span>
                            <div className="fu-filter-date">
                              <span className="fu-filter-date-label">To</span>
                              <input
                                type="date"
                                aria-label="Completed to"
                                value={dateFilter.endDate}
                                onChange={(e) => setDateFilter(prev => ({ ...prev, endDate: e.target.value }))}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="fu-filter-actions">
                      <button
                        type="button"
                        onClick={() => {
                          setUserFilter('all');
                          setAgencyCategoryFilter([]);
                          setTypeFilter('all');
                          setAgencyNameFilter('');
                          setSearchTerm('');
                          setDateRangeFilter({ from: '', to: '' });
                          setLastUpdatedRangeFilter({ from: '', to: '' });
                          setAppliedFilters({
                            user: 'all',
                            category: [],
                            type: 'all',
                            agency: '',
                            search: '',
                            dateFrom: '',
                            dateTo: '',
                            updatedFrom: '',
                            updatedTo: '',
                          });
                        }}
                        className="bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200"
                        title="Clear all filters"
                      >
                        Clear Filters
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={handleDownloadExcel}
                          className="bg-emerald-600 text-white hover:bg-emerald-700"
                        >
                          Download Excel
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {currentTabFollowUps.length === 0 ? (
                  <div className="text-center py-12">
                    <div className="text-6xl mb-4">
                      {activeTab === 'all' && '📋'}
                      {activeTab === 'planned' && '⏰'}
                      {activeTab === 'completed' && '✅'}
                    </div>
                    <h3 className="text-lg font-semibold text-slate-600 mb-2">
                      {activeTab === 'all' && 'No follow-ups found'}
                      {activeTab === 'planned' && 'No planned follow-ups'}
                      {activeTab === 'completed' && 'No completed follow-ups in this date range'}
                    </h3>
                    <p className="text-slate-500">
                      {activeTab === 'all' && 'Try adjusting your filters or check if follow-ups exist.'}
                      {activeTab === 'planned' && 'All your follow-ups are completed or you have none planned.'}
                      {activeTab === 'completed' && 'Try adjusting the date filter to see completed follow-ups.'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2.5 mb-8">
                      {paginatedFollowUps.map((followUp, index) => {
                        const lead = leadFor(followUp.leadId);
                        const leadFollowUps = Array.isArray(lead?.followUps) ? lead.followUps : [];
                        const totalFollowUpsCount = leadFollowUps.length;
                        const leadMeetings = leadFollowUps.filter(
                          (fu) => String(fu.type || '').toLowerCase() === 'meeting'
                        );
                        const meetingsPlannedCount = leadMeetings.filter((fu) => fu.status !== 'Done').length;
                        const meetingsDoneCount = leadMeetings.filter((fu) => fu.status === 'Done').length;
                        const assignedUser = lead?.accountManager || followUp.assignedTo;
                        const assignedName = assignedUser ? formatPersonWithEmail(assignedUser) : null;
                        const isOverdue = new Date(followUp.date) < new Date() && followUp.status === 'Planned';
                        const isMeetingNote = String(followUp.type || '').toLowerCase() === 'meeting';
                        const notesMeta = isMeetingNote ? parseMeetingNotesMeta(followUp.notes || '') : null;
                        const updatedAt = formatDate(ensureFollowUpTimestamps({ ...followUp }).updatedAt);

                        return (
                        <article
                          key={`${followUp.leadId}-${followUp.id}-${index}`}
                          className={`fu-card ${isOverdue ? 'fu-card--overdue' : ''}`}
                        >
                          <div
                            className="cursor-pointer"
                            onClick={() => {
                              if (lead) handleLeadNameClick(lead);
                            }}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start gap-2">
                                  <span className="text-[17px] leading-none mt-0.5 shrink-0" aria-hidden>
                                    {getTypeIcon(followUp.type)}
                                  </span>
                                  <div className="min-w-0">
                                    <h3 className="fu-card-title break-words">{followUp.agencyName}</h3>
                                    <p className={`mt-0.5 text-[12px] ${isOverdue ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                                      {followUp.type} · {formatDate(followUp.date)}
                                    </p>
                                  </div>
                                </div>
                              </div>
                              <span className={`lead-chip whitespace-nowrap shrink-0 ${getStatusColor(followUp.status)}`}>
                                {followUp.status}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {isOverdue && (
                                <span className="lead-chip bg-rose-50 text-rose-700 border-rose-200">Overdue</span>
                              )}
                              {assignedName && (
                                <span className="lead-chip bg-violet-50 text-violet-800 border-violet-200">
                                  {assignedName}
                                </span>
                              )}
                              {lead?.agentCategory && (
                                <span className={`lead-chip ${getAgentCategoryColor(lead.agentCategory)}`}>
                                  {lead.agentCategory}
                                </span>
                              )}
                            </div>

                            {notesMeta && (notesMeta.startNote || notesMeta.endNote) ? (
                              <div className="mt-2 space-y-1.5">
                                <ClampedNote label="Start note" text={notesMeta.startNote} />
                                <ClampedNote label="End note" text={notesMeta.endNote} />
                              </div>
                            ) : followUp.notes ? (
                              <ClampedNote text={followUp.notes} />
                            ) : (
                              <p className="fu-card-notes text-slate-400 italic">No notes</p>
                            )}

                            <div className="fu-card-meta">
                              <span className="fu-card-meta-item">
                                <strong>Status</strong> {followUp.leadStatus || 'Unknown'}
                              </span>
                              {lead?.onboardingDate && (
                                <span className="fu-card-meta-item">
                                  <strong>Onboarded</strong> {formatDate(lead.onboardingDate)}
                                </span>
                              )}
                              <span className="fu-card-meta-item">
                                <strong>Updated</strong> {updatedAt}
                              </span>
                            </div>
                          </div>

                          <div className="fu-card-actions">
                            {followUp.status === 'Planned' && onUpdateLead && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUpdateFollowUpStatus(followUp.leadId, followUp.id, 'Done');
                                }}
                                className="fu-btn-success"
                              >
                                Mark Done
                              </button>
                            )}
                            {onUpdateLead && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMarkAsUpdated(followUp.leadId, followUp.id);
                                }}
                                className="fu-btn-primary"
                                title="Mark this follow-up as updated"
                              >
                                Mark Updated
                              </button>
                            )}
                            {followUp.status === 'Done' && onUpdateLead && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUpdateFollowUpStatus(followUp.leadId, followUp.id, 'Planned');
                                }}
                                className="fu-btn-warn"
                              >
                                Reopen
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setIsHistoryModalOpen(true);
                                setEditingFollowUp(followUp);
                              }}
                              className="fu-btn-violet"
                              title="View Follow-up History"
                            >
                              History
                            </button>
                            {followUpEditRemainingMs(followUp.createdAt, editClock) > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleEditFollowUp(followUp);
                              }}
                              className="fu-btn-ghost"
                              title="Edit is available for 2 minutes after this follow-up is saved"
                            >
                              Edit {formatFollowUpEditCountdown(followUpEditRemainingMs(followUp.createdAt, editClock))}
                            </button>
                            )}
                            {onUpdateLead && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFollowUp(followUp.leadId, followUp.id);
                                }}
                                className="fu-btn-danger"
                                title="Delete follow-up"
                              >
                                Delete
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCountDetailModal({
                                  leadId: followUp.leadId,
                                  agencyName: followUp.agencyName,
                                  mode: 'followups',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:border-slate-300 cursor-pointer transition-colors"
                              title="Click to view all follow-ups for this lead"
                            >
                              Total Follow-ups: <strong className="font-semibold text-slate-900">{totalFollowUpsCount}</strong>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCountDetailModal({
                                  leadId: followUp.leadId,
                                  agencyName: followUp.agencyName,
                                  mode: 'meetings',
                                });
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100 hover:border-indigo-300 cursor-pointer transition-colors"
                              title="Click to view planned and completed meetings for this lead"
                            >
                              Meetings: <strong className="font-semibold">{meetingsPlannedCount}</strong> Planned ·{' '}
                              <strong className="font-semibold">{meetingsDoneCount}</strong> Done
                            </button>
                          </div>
                        </article>
                        );
                      })}
                    </div>

                    {/* Pagination */}
                    {currentTabFollowUps.length > 0 && (
                      <div className="mt-6 mb-12 border-t border-slate-100 pt-6">
                        <SimplePagination
                          currentPage={currentPage}
                          totalPages={totalPages}
                          totalItems={currentTabFollowUps.length}
                          itemsPerPage={followUpsPerPage}
                          onPageChange={setCurrentPage}
                          onItemsPerPageChange={setFollowUpsPerPage}
                          startIndex={(currentPage - 1) * followUpsPerPage}
                          endIndex={Math.min(currentPage * followUpsPerPage, currentTabFollowUps.length)}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Edit Follow-up Modal */}
      {isEditModalOpen && (
        <Modal
          onClose={() => setIsEditModalOpen(false)}
          title="Edit Follow-up"
          maxWidth="max-w-4xl"
        >
          {editingFollowUp && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Follow-up Type
                  </label>
                  <select
                    value={editForm.type}
                    onChange={(e) => setEditForm(prev => ({ ...prev, type: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="Call">📞 Call</option>
                    <option value="Email">📧 Email</option>
                    <option value="Meeting">🤝 Meeting</option>
                    <option value="WhatsApp">💬 WhatsApp</option>
                    <option value="Visit">🏢 Visit</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Status
                  </label>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm(prev => ({ ...prev, status: e.target.value as 'Planned' | 'Done' }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="Planned">🔵 Planned</option>
                    {/* <option value="Done">✅ Done</option> */}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Scheduled Date & Time
                </label>
                <CustomDateTimePicker
                  value={editForm.date && editForm.time ? `${editForm.date}T${editForm.time}` : ''}
                  onChange={(val) => {
                    const [d, t] = val.split('T');
                    setEditForm(prev => ({ ...prev, date: d, time: t }));
                  }}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Assigned To
                </label>
                <select
                  value={editForm.assignedTo}
                  onChange={(e) => setEditForm(prev => ({ ...prev, assignedTo: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="">Select User</option>
                  <UserFilterOptions
                    users={availableUsers}
                    getLabel={(user) => `${getUserDisplayName(user.email)} (${cleanCorruptedData(user.email)})`}
                  />
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Notes
                </label>
                <textarea
                  value={editForm.notes}
                  onChange={(e) => setEditForm(prev => ({ ...prev, notes: e.target.value }))}
                  rows={4}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Add notes about this follow-up..."
                />
              </div>

              <div className="bg-slate-50 p-4 rounded-lg">
                <h4 className="font-medium text-slate-800 mb-2">Follow-up Details</h4>
                <div className="text-sm text-slate-600 space-y-1">
                  <p><strong>Agency:</strong> {editingFollowUp.agencyName}</p>
                  <p><strong>Lead Status:</strong> {editingFollowUp.leadStatus}</p>
                  <p><strong>Created:</strong> {new Date(ensureFollowUpTimestamps({ ...editingFollowUp }).createdAt).toLocaleString()}</p>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveFollowUp}
                  className="px-4 py-2 bg-blue-600 text-white hover:bg-blue-700 rounded-lg transition-colors"
                >
                  Save Changes
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Lead Edit Modal */}
      {isLeadEditModalOpen && (
        <Modal
          onClose={() => setIsLeadEditModalOpen(false)}
          title="Edit Lead"
          maxWidth="max-w-4xl"
        >
          {editingLead && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Agency Name
                  </label>
                  <input
                    type="text"
                    value={leadEditForm.agencyName}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, agencyName: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="Enter agency name"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={leadEditForm.contactPerson}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, contactPerson: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="Enter contact person name"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Email
                  </label>
                  <input
                    type="email"
                    value={leadEditForm.email}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, email: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="Enter email address"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={leadEditForm.phone}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, phone: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="Enter phone number"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Address
                </label>
                <textarea
                  value={leadEditForm.address}
                  onChange={(e) => setLeadEditForm(prev => ({ ...prev, address: e.target.value }))}
                  rows={3}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Enter address"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Status
                  </label>
                  <select
                    value={leadEditForm.status}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, status: e.target.value as any }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="New">🆕 New</option>
                    <option value="Contacted">📞 Contacted</option>
                    <option value="Qualified">✅ Qualified</option>
                    <option value="Onboarded">🚀 Onboarded</option>
                    <option value="Rejected">❌ Rejected</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Assigned To
                  </label>
                  <select
                    value={leadEditForm.assignedTo}
                    onChange={(e) => setLeadEditForm(prev => ({ ...prev, assignedTo: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="">Select User</option>
                    <UserFilterOptions
                      users={availableUsers}
                      getLabel={(user) => `${getUserDisplayName(user.email)} (${cleanCorruptedData(user.email)})`}
                    />
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Notes
                </label>
                <textarea
                  value={leadEditForm.notes}
                  onChange={(e) => setLeadEditForm(prev => ({ ...prev, notes: e.target.value }))}
                  rows={4}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Add notes about this lead..."
                />
              </div>

              <div className="flex justify-between pt-4 border-t border-slate-200">
                <button
                  onClick={() => {
                    setIsLeadEditModalOpen(false);
                    setIsNewFollowUpModalOpen(true);
                  }}
                  className="px-4 py-2 bg-green-600 text-white hover:bg-green-700 rounded-lg transition-colors"
                >
                  ➕ Add New Follow-up
                </button>

                <div className="flex gap-3">
                  <button
                    onClick={() => setIsLeadEditModalOpen(false)}
                    className="px-4 py-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveLead}
                    className="px-4 py-2 bg-blue-600 text-white hover:bg-blue-700 rounded-lg transition-colors"
                  >
                    Save Lead
                  </button>
                </div>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* New Follow-up Modal */}
      {isNewFollowUpModalOpen && (
        <Modal
          onClose={() => setIsNewFollowUpModalOpen(false)}
          title="Add New Follow-up"
          maxWidth="max-w-2xl"
        >
          {editingLead && (
            <div className="space-y-6">
              <div className="bg-blue-50 p-4 rounded-lg">
                <h4 className="font-medium text-blue-800 mb-2">Adding follow-up for:</h4>
                <p className="text-blue-700">{editingLead.agencyName}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Follow-up Type
                  </label>
                  <select
                    value={newFollowUpForm.type}
                    onChange={(e) => setNewFollowUpForm(prev => ({ ...prev, type: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="Call">📞 Call</option>
                    <option value="Email">📧 Email</option>
                    <option value="Meeting">🤝 Meeting</option>
                    <option value="New Assessment">📋 New Assessment</option>
                    <option value="Assessment Follow-up">🔄 Assessment Follow-up</option>
                    <option value="WhatsApp">💬 WhatsApp</option>
                    <option value="Visit">🏢 Visit</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Assigned To
                  </label>
                  <select
                    value={newFollowUpForm.assignedTo}
                    onChange={(e) => setNewFollowUpForm(prev => ({ ...prev, assignedTo: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  >
                    <option value="">Select User</option>
                    <UserFilterOptions
                      users={availableUsers}
                      getLabel={(user) => `${getUserDisplayName(user.email)} (${cleanCorruptedData(user.email)})`}
                    />
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Scheduled Date & Time
                </label>
                <CustomDateTimePicker
                  value={newFollowUpForm.date && newFollowUpForm.time ? `${newFollowUpForm.date}T${newFollowUpForm.time}` : ''}
                  onChange={(val) => {
                    const [d, t] = val.split('T');
                    setNewFollowUpForm(prev => ({ ...prev, date: d, time: t }));
                  }}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Notes
                </label>
                <textarea
                  value={newFollowUpForm.notes}
                  onChange={(e) => setNewFollowUpForm(prev => ({ ...prev, notes: e.target.value }))}
                  rows={4}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="Add notes about this follow-up..."
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  onClick={() => setIsNewFollowUpModalOpen(false)}
                  className="px-4 py-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateNewFollowUp}
                  disabled={isAddingNewFollowUp}
                  className={`px-4 py-2 text-white rounded-lg transition-colors flex items-center justify-center min-w-[150px] ${
                    isAddingNewFollowUp
                      ? 'bg-green-400 cursor-not-allowed opacity-70'
                      : 'bg-green-600 hover:bg-green-700'
                  }`}
                >
                  {isAddingNewFollowUp ? (
                    <>
                      <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      Creating...
                    </>
                  ) : (
                    'Create Follow-up'
                  )}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Count Detail Modal (All Follow-ups / Meetings for Lead) */}
      {countDetailModal && (() => {
        const modalLead = leadFor(countDetailModal.leadId);
        const allItems = Array.isArray(modalLead?.followUps) ? modalLead!.followUps : [];
        const items = (
          countDetailModal.mode === 'meetings'
            ? allItems.filter((fu) => String(fu.type || '').toLowerCase() === 'meeting')
            : allItems
        )
          .slice()
          .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

        const plannedCount = items.filter((fu) => fu.status !== 'Done').length;
        const doneCount = items.filter((fu) => fu.status === 'Done').length;

        return (
          <Modal
            onClose={() => setCountDetailModal(null)}
            title={`${countDetailModal.mode === 'meetings' ? 'Meetings' : 'All Follow-ups'} - ${countDetailModal.agencyName}`}
            maxWidth="max-w-3xl"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">
                    Total: {items.length}
                  </span>
                  <span className="rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-800 font-medium">
                    Planned: {plannedCount}
                  </span>
                  <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800 font-medium">
                    Done: {doneCount}
                  </span>
                </div>
                {modalLead && (
                  <button
                    type="button"
                    onClick={() => {
                      setCountDetailModal(null);
                      handleLeadNameClick(modalLead);
                    }}
                    className="text-indigo-600 hover:text-indigo-800 font-semibold"
                  >
                    Open Lead Details →
                  </button>
                )}
              </div>

              {items.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  No {countDetailModal.mode === 'meetings' ? 'meetings' : 'follow-ups'} recorded for this lead.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
                  {items.map((item, idx) => {
                    const assignee = item.assignedTo || modalLead?.accountManager || '';
                    return (
                      <div
                        key={item.id || `item-${idx}`}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none" aria-hidden>
                              {getTypeIcon(item.type)}
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900">
                                {item.type}
                              </div>
                              <div className="text-xs text-slate-500">
                                {formatDate(item.date)}
                                {assignee ? ` · ${formatPersonWithEmail(assignee)}` : ''}
                              </div>
                            </div>
                          </div>
                          <span className={`lead-chip whitespace-nowrap shrink-0 ${getStatusColor(item.status)}`}>
                            {item.status}
                          </span>
                        </div>
                        {item.notes && (
                          <p className="mt-2 text-xs text-slate-700 whitespace-pre-wrap break-words bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100">
                            {item.notes}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {/* Follow-up History Modal */}
      {isHistoryModalOpen && editingFollowUp && (
        <Modal
          onClose={() => {
            setIsHistoryModalOpen(false);
            setEditingFollowUp(null);
          }}
          title={`Follow-up History - ${editingFollowUp.agencyName}`}
          maxWidth="max-w-4xl"
        >
          <div className="space-y-6">
            {/* Current Follow-up Details */}
            <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
              <h3 className="text-lg font-semibold text-blue-800 mb-3">Current Follow-up Details</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="font-medium text-blue-700">Type:</span>
                  <span className="ml-2 text-blue-800">{editingFollowUp.type}</span>
                </div>
                <div>
                  <span className="font-medium text-blue-700">Status:</span>
                  <span className="ml-2 text-blue-800">{editingFollowUp.status}</span>
                </div>
                <div>
                  <span className="font-medium text-blue-700">Scheduled Date:</span>
                  <span className="ml-2 text-blue-800">{formatDate(editingFollowUp.date)}</span>
                </div>
                <div>
                  <span className="font-medium text-blue-700">Assigned To:</span>
                  <span className="ml-2 text-blue-800">{formatPersonWithEmail(editingFollowUp.assignedTo)}</span>
                </div>
                <div className="md:col-span-2">
                  <span className="font-medium text-blue-700">Notes:</span>
                  <p className="ml-2 text-blue-800 mt-1">{editingFollowUp.notes}</p>
                </div>
              </div>
            </div>

            {/* History Timeline */}
            <div className="bg-white p-4 rounded-lg border border-slate-200">
              <h3 className="text-lg font-semibold text-slate-800 mb-4">Follow-up History Timeline</h3>

              {/* Find the lead to get all its follow-ups */}
              {(() => {
                const lead = leadFor(editingFollowUp.leadId);
                // 🟢 SAFE FIX: Robust history check
                if (!lead || !Array.isArray(lead.followUps) || lead.followUps.length === 0) {
                  return (
                    <div className="text-center py-8 text-slate-500">
                      <p>No follow-up history found for this lead.</p>
                    </div>
                  );
                }

                // Sort follow-ups by date (most recent first)
                const sortedFollowUps = [...lead.followUps].sort((a, b) => {
                  const aDate = a.updatedAt || a.createdAt || '1900-01-01T00:00:00.000Z';
                  const bDate = b.updatedAt || b.createdAt || '1900-01-01T00:00:00.000Z';
                  return new Date(bDate).getTime() - new Date(aDate).getTime();
                });

                return (
                  <div className="space-y-4">
                    {sortedFollowUps.map((followUp, index) => (
                      <div key={followUp.id} className="border-l-4 border-purple-400 pl-4 py-3 bg-purple-50 rounded-r-lg">
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-3 mb-2">
                              <span className="font-semibold text-purple-800">{followUp.type}</span>
                              <span className={`px-2 py-1 rounded-full text-xs font-medium ${followUp.status === 'Done' ? 'bg-green-100 text-green-800' :
                                followUp.status === 'Planned' ? 'bg-blue-100 text-blue-800' :
                                  'bg-gray-100 text-gray-800'
                                }`}>
                                {followUp.status}
                              </span>
                              {followUp.id === editingFollowUp.id && (
                                <span className="px-2 py-1 bg-yellow-100 text-yellow-800 text-xs font-medium rounded-full">
                                  Current
                                </span>
                              )}
                            </div>

                            <div className="text-sm text-slate-600 space-y-1">
                              <p><span className="font-medium">Scheduled:</span> <span className={new Date(followUp.date) < new Date() && followUp.status === 'Planned' ? 'text-red-600 font-semibold' : ''}>{formatDate(followUp.date)}</span></p>
                              <p><span className="font-medium">Created:</span> {formatDate(ensureFollowUpTimestamps({ ...followUp }).createdAt)}</p>
                              {followUp.updatedAt && followUp.updatedAt !== followUp.createdAt && (
                                <p><span className="font-medium">Last Updated:</span> {formatDate(followUp.updatedAt)}</p>
                              )}
                              <p><span className="font-medium">Assigned To:</span> {formatPersonWithEmail(followUp.assignedTo)}</p>
                              {followUp.createdBy && (
                                <p><span className="font-medium">Created By:</span> {getUserDisplayName(followUp.createdBy)}</p>
                              )}
                            </div>

                            {followUp.notes && (
                              <div className="mt-3 p-3 bg-white rounded border">
                                <p className="text-sm font-medium text-slate-700 mb-1">Remarks:</p>
                                <p className="text-sm text-slate-600">{followUp.notes}</p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Close Button */}
            <div className="flex justify-end">
              <button
                onClick={() => {
                  setIsHistoryModalOpen(false);
                  setEditingFollowUp(null);
                }}
                className="px-6 py-2 bg-slate-600 text-white rounded-lg hover:bg-slate-700 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export const FollowUps = React.memo(FollowUpsInner);