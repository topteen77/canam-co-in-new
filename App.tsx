import React, { useState, useMemo, useEffect, useCallback, lazy, Suspense } from 'react';
import { ItineraryForm as LeadsDashboard } from './components/ItineraryForm';
import { ItineraryDisplay as MeetingPlanner } from './components/ItineraryDisplay';
import { Reports } from './components/Reports';
import AttendanceTracker from './components/AttendanceTracker';

const FollowUps = lazy(() => import('./components/FollowUps').then(m => ({ default: m.FollowUps })));
// SQL Services
import { getAllLeads, getLeadById, addLead, updateLead, subscribeToLeads, deleteLead, appendFollowUp } from './services/leadsService';
import { getLeadTags, addLeadTag, subscribeToLeadTags } from './services/leadTagService';
import { 
  subscribeToAttendanceRecords, 
  subscribeToMeetingCheckInRecords,
  getAllMeetingCheckInRecords,
  addAttendanceRecord 
} from './services/attendanceService';
import apiClient from './services/apiClient';
import { restoreAuth, logout as authLogout, getStoredUser, consumePendingLastLogin, syncLoginGps, type ActiveSessionInfo } from './services/authService';
import { getUserDisplayName as utilGetUserDisplayName } from './utils/dataCleaning';
import { canMutateLead } from './utils/leadPermissions';
import { parseLeadFocus } from './utils/leadFocus';
import { appendLeadFollowUp, mergeLeadFields, sameLeadId } from './utils/leadState';
import { getAssignedLeads } from './utils/leadVisibility';
import {
  countActiveMeetings,
  describeActiveMeetingReason,
  getActiveMeetingForUser,
} from './utils/meetingActive';
import type { ScheduledMeetingStart } from './utils/scheduledMeeting';
import {
  findPersonalAgencyClash,
  findTeamMeetingClash,
  formatPersonalAgencyClashMessage,
  formatSlotClashMessage,
  isManagementMeetingType,
} from './utils/managementMeetingClash';
import { isTeamCalendarLead, TEAM_CALENDAR_NAME, TEAM_CALENDAR_TAG, teamMemberEmails } from './utils/teamCalendar';
import type { FollowUp, Lead, AttendanceRecord, MeetingCheckInRecord } from './types';
import { LEAD_STATUSES, AGENT_CATEGORIES, LEAD_SOURCES, COUNTRY_OPTIONS } from './types';

// Components
import { Login } from './components/Login';
import BrandLogo from './components/BrandLogo';
import { NotificationBell } from './components/NotificationBell';
import NotificationsCenter from './components/NotificationsCenter';
import AdminUsers from './components/AdminUsers';
import { DatabaseAdmin } from './components/DatabaseAdmin';
import { PendingApproval } from './components/PendingApproval';
import { UserProfile } from './components/UserProfile';
import { AddLeadModal } from './components/AddLeadModal';
import { Modal } from './components/Modal';
import { LeadDetailsModal } from './components/LeadDetailsModal';
import { CallLoggingModal } from './components/CallLoggingModal';
import { CallsReport } from './components/CallsReport';
import { UsageReport } from './components/UsageReport';
import { DataExport } from './components/DataExport';
import TravelClaims from './components/TravelClaims';
import BulkEmailMarketing from './components/BulkEmailMarketing';
import SimpleGoogleMaps from './components/SimpleGoogleMaps';
import { MeetingPhotosAdmin } from './components/MeetingPhotosAdmin';
import { SimpleMeetingCheckIn } from './components/SimpleMeetingCheckIn';
import { PlanMeetingModal } from './components/PlanMeetingModal';
import { ImportLeadsModal } from './components/ImportLeadsModal';
import { ImportResultsModal } from './components/ImportResultsModal';
import WebsiteControlPanel from './components/WebsiteControlPanel';
import Sidebar from './components/Sidebar';
import MobileCacheButton from './components/MobileCacheButton';
import {
  MobileInternetSpeedButton,
  MobileLowInternetAlert,
  useMobileNetworkStatus,
} from './components/MobileInternetSpeed';
import PWAInstallPrompt from './components/PWAInstallPrompt';
import UpdateService from './services/updateService';
import CompletedMeetings from './components/CompletedMeetings';
import WebsiteSignupLeads from './components/WebsiteSignupLeads';
import SuperAdminDashboard from './components/SuperAdminDashboard';
import NotificationSettings from './components/NotificationSettings';
import {
  buildNotifications,
  defaultNotificationPreferences,
  type NotificationPreferences
} from './utils/notifications';
import { pwaNotificationService } from './services/pwaNotificationService';
import SubdomainRouter from './components/SubdomainRouter';
import { useSessionTimeout } from './hooks/useSessionTimeout';
import { useSessionGuard } from './hooks/useSessionGuard';
import { useMeetingPresenceWatch } from './hooks/useMeetingPresenceWatch';
import { useAdminMeetingAlerts } from './hooks/useAdminMeetingAlerts';
import AdminMeetingAlertBanner from './components/AdminMeetingAlertBanner';
import LastLoginPopup from './components/LastLoginPopup';
import KommunoLiveCalls from './components/KommunoLiveCalls';
import LastLoginInfo from './components/LastLoginInfo';
import LocationMaster from './components/LocationMaster';
import LostReasonMaster from './components/LostReasonMaster';
import TrainingTargets from './components/TrainingTargets';
import UserAvatar from './components/UserAvatar';
import PageLoader from './components/PageLoader';
import { ErrorBoundary } from './components/ErrorBoundary';
import { parseViewFromHash, syncViewHash } from './utils/appView';
import { ensureLocationMasterLoaded } from './services/locationMasterService';

const CONFIGURED_SUPER_ADMINS = ['canamrakesh@gmail.com', 'manchandapranjal01@gmail.com'];
const CONFIGURED_ADMINS = ['qs.iapply@gmail.com', 'rtsolutiontesting@gmail.com'];
const CONFIGURED_SUB_ADMINS = ['qs.iapply@gmail.com'];
const ALL_ADMIN_EMAILS = Array.from(new Set([...CONFIGURED_SUPER_ADMINS, ...CONFIGURED_ADMINS]));

const App: React.FC = () => {
  const mobileNetwork = useMobileNetworkStatus();
  // --- STATE ---
  const [leads, setLeads] = useState<Lead[]>([]);
  const [view, setView] = useState<string>(() => parseViewFromHash());
  const [leadSearchRequest, setLeadSearchRequest] = useState(0);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [leadModalTab, setLeadModalTab] = useState<'details' | 'followups' | 'history' | 'recordings'>('details');
  const [highlightFollowUpId, setHighlightFollowUpId] = useState<string | undefined>(undefined);
  const [highlightLeadField, setHighlightLeadField] = useState<string | undefined>(undefined);
  
  // Modals
  const [isAddLeadModalOpen, setAddLeadModalOpen] = useState(false);
  const [isImportModalOpen, setImportModalOpen] = useState(false);
  const [isNotificationSettingsOpen, setIsNotificationSettingsOpen] = useState(false);
  const [isImportResultsModalOpen, setIsImportResultsModalOpen] = useState(false);
  const [importResults, setImportResults] = useState<{
    successCount: number;
    duplicateCount?: number;
    errorCount: number;
    allResults: Array<{ index: number; agencyName: string; success: boolean; error?: string; isDuplicate?: boolean }>;
    importDate: string;
    importedBy: string;
  } | null>(null);
  const [isPlanMeetingModalOpen, setPlanMeetingModalOpen] = useState(false);
  const [isLeadDetailsModalOpen, setIsLeadDetailsModalOpen] = useState(false);
  const [isUserProfileOpen, setUserProfileOpen] = useState(false); // ✅ Profile Modal State
  const [isCallLoggingModalOpen, setIsCallLoggingModalOpen] = useState(false);
  const [isMeetingCheckInModalOpen, setIsMeetingCheckInModalOpen] = useState(false);
  const [meetingsSelectedDate, setMeetingsSelectedDate] = useState<Date | null>(null);
  const [meetingsAgentFilter, setMeetingsAgentFilter] = useState('');
  const [scheduledMeetingStart, setScheduledMeetingStart] = useState<ScheduledMeetingStart | null>(null);
  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Data
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [meetingCheckIns, setMeetingCheckIns] = useState<MeetingCheckInRecord[]>([]);
  const [availableUsers, setAvailableUsers] = useState<Array<{id: string, name: string, email: string, role: string, status?: string}>>([]);
  const [leadTags, setLeadTags] = useState<string[]>([]);
  const [selectedLeads, setSelectedLeads] = useState<string[]>([]);
  
  // User & Auth
  const [currentUser, setCurrentUser] = useState<string | null>(() => {
    restoreAuth();
    const u = getStoredUser();
    return u?.email ?? null;
  });
  const [userRole, setUserRole] = useState<string>('User');
  const [isLoadingLeads, setIsLoadingLeads] = useState(false);

  // Notifications
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(defaultNotificationPreferences);
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('crm_read_notification_ids');
      if (raw) {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr) : new Set();
      }
    } catch (_) {}
    return new Set();
  });
  useEffect(() => {
    try {
      localStorage.setItem('crm_read_notification_ids', JSON.stringify([...readNotificationIds]));
    } catch (_) {}
  }, [readNotificationIds]);
  const [showSessionTimeoutModal, setShowSessionTimeoutModal] = useState(false);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [lastLoginInfo, setLastLoginInfo] = useState<ActiveSessionInfo | null>(null);
  const [dismissedNotificationIds, setDismissedNotificationIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('crm_dismissed_notification_ids');
      if (raw) {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr) : new Set();
      }
    } catch (_) {}
    return new Set();
  });
  const [dismissedMeetingAlertIds, setDismissedMeetingAlertIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('crm_dismissed_meeting_alert_ids');
      if (raw) {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr) : new Set();
      }
    } catch (_) {}
    return new Set();
  });
  useEffect(() => {
    try {
      localStorage.setItem('crm_dismissed_meeting_alert_ids', JSON.stringify([...dismissedMeetingAlertIds]));
    } catch (_) {}
  }, [dismissedMeetingAlertIds]);

  // --- 1. INITIAL DATA LOADING (SQL) ---
  useEffect(() => {
    syncViewHash(view);
  }, [view]);

  useEffect(() => {
    const onHashChange = () => setView(parseViewFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!currentUser) return;

    // Load Attendance
    const unsubAtt = subscribeToAttendanceRecords(setAttendanceRecords);
    
    // Load Meetings
    const unsubMeet = subscribeToMeetingCheckInRecords(setMeetingCheckIns);

    // Load Leads (always clear loading even if API fails)
    setIsLoadingLeads(true);
    const unsubLeads = subscribeToLeads((data) => {
        setLeads(data);
        setIsLoadingLeads(false);
        pwaNotificationService.setCurrentUser(currentUser);
        pwaNotificationService.updateScheduledNotifications(data, currentUser, ['Admin', 'SuperAdmin'].includes(userRole));
    });
    // Safety: clear loading after 15s in case subscription never fires
    const loadingTimeout = setTimeout(() => setIsLoadingLeads(false), 15000);

    // Load Users
    apiClient.get('/users').then(res => setAvailableUsers(res.data)).catch(console.error);

    // Load Tags
    getLeadTags().then(setLeadTags).catch(console.error);

    // City/State master maps for Partner Leads filters
    ensureLocationMasterLoaded().catch(console.error);

    return () => {
        clearTimeout(loadingTimeout);
        unsubAtt();
        unsubMeet();
        unsubLeads();
    };
  }, [currentUser]);

  // --- 2. ROLE CHECK ---
  useEffect(() => {
    if (!currentUser) return;
    const stored = getStoredUser();
    if (stored?.role) setUserRole(stored.role);
    if (CONFIGURED_SUPER_ADMINS.includes(currentUser)) {
        setUserRole('SuperAdmin');
    } else {
        apiClient.get(`/users/by-email/${encodeURIComponent(currentUser)}`)
            .then(res => setUserRole(res.data.role || 'User'))
            .catch(() => setUserRole(stored?.role || 'Pending'));
    }
  }, [currentUser]);

  // --- 3. DERIVED STATE ---
  const isAdmin = ['Admin', 'SuperAdmin', 'superadmin'].includes(userRole);
  const isSubAdmin = userRole === 'SubAdmin';
  /** Only an admin login can see every meeting. Everyone else stays on their own, even after a filter. */
  const canViewAllMeetings = isAdmin;
  const { alerts: meetingAlerts } = useAdminMeetingAlerts(isAdmin);
  
  const displayedLeads = useMemo(
    () => getAssignedLeads(
      leads.filter((lead) => !isTeamCalendarLead(lead)),
      { isAdmin, currentUser, users: availableUsers }
    ),
    [leads, isAdmin, currentUser, availableUsers]
  );
  const meetingPlannerLeads = useMemo(() => {
    const base = canViewAllMeetings ? leads : displayedLeads;
    const extras = leads.filter((lead) => isTeamCalendarLead(lead) && !base.some((row) => sameLeadId(row.id, lead.id)));
    return extras.length ? [...base, ...extras] : base;
  }, [leads, displayedLeads, canViewAllMeetings]);

  /** Pipeline = same layout as Leads but only leads with status "In Pipeline" */
  const pipelineLeads = useMemo(() =>
    displayedLeads.filter(l => l.status === 'In Pipeline'),
    [displayedLeads]
  );

  /** Full pipeline set used only when an AM searches with filters (e.g. city). */
  const allPipelineLeads = useMemo(() =>
    leads.filter(l => l.status === 'In Pipeline'),
    [leads]
  );

  const canViewAllDashboardData = isAdmin; 
  const leadsForReports = (canViewAllDashboardData ? leads : displayedLeads)
    .filter((lead) => !isTeamCalendarLead(lead));

  const activeNotifications = useMemo(() => {
      const base = buildNotifications({
          currentUser: currentUser,
          isAdmin,
          leads,
          meetingCheckInRecords: meetingCheckIns,
          preferences: notificationPreferences,
          users: availableUsers,
      });
      if (!isAdmin) return base;
      const cutoff = Date.now() - 12 * 60 * 60 * 1000;
      const desk = meetingAlerts
          .filter((alert) => {
              if (alert.alertType === 'returned_place') return false;
              const created = new Date(alert.createdAt).getTime();
              return !Number.isNaN(created) && created >= cutoff;
          })
          .map((alert) => {
              const left = alert.alertType === 'left_place';
              const who = alert.userName || alert.userEmail;
              const place = alert.leadName || 'a client meeting';
              const createdDate = alert.createdAt ? new Date(alert.createdAt) : new Date();
              const stamp = Number.isNaN(createdDate.getTime())
                ? new Date().toISOString()
                : createdDate.toISOString();
              return {
                  id: `meeting_alert_${alert.id}`,
                  category: 'meeting' as const,
                  title: left ? 'Left the meeting place' : 'Meeting ended',
                  description: left
                      ? `${who} has left ${place}${alert.distanceM ? ` (${Math.round(Number(alert.distanceM))}m away)` : ''}.`
                      : `${who} finished the meeting with ${place}.`,
                  timestamp: stamp,
                  scheduledAt: stamp,
                  leadId: alert.leadId,
                  leadName: alert.leadName,
                  status: left ? 'overdue' as const : 'today' as const,
                  followUpType: 'Meeting',
                  isMuted: false,
              };
          });
      return [...desk, ...base].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [leads, meetingCheckIns, currentUser, isAdmin, availableUsers, notificationPreferences, meetingAlerts]);

  const visibleNotifications = useMemo(
    () => activeNotifications.filter((n) => !dismissedNotificationIds.has(n.id)),
    [activeNotifications, dismissedNotificationIds]
  );

  // Derive current attendance state from latest record (same logic as AttendanceTracker)
  const attendanceHeaderState = useMemo(() => {
    if (!currentUser) return null;
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
    const localDate = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const todayRecords = attendanceRecords
      .filter(r => r.username === currentUser && (r.date === localDate || (r.checkInTime && String(r.checkInTime).startsWith(localDate))))
      .sort((a, b) => new Date(b.checkInTime).getTime() - new Date(a.checkInTime).getTime());
    if (todayRecords.length === 0) return null;
    const latest = todayRecords[0];
    const isEnded = latest.status === 'ended' || latest.action === 'end-day' || !!latest.checkOutTime;
    const isOnBreak = String(latest.status || '').toLowerCase() === 'on-break' || String(latest.action || '').toLowerCase() === 'on-break';
    const status = isEnded ? 'ended' as const : isOnBreak ? 'on-break' as const : 'started' as const;
    const startDayRecord = todayRecords.find(r => String(r.action || '').toLowerCase() === 'start-day');
    const startDayTime = startDayRecord?.checkInTime;
    const displayTime = latest.checkInTime ? new Date(latest.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
    const checkedInTime = startDayTime ? new Date(startDayTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : displayTime;
    return { status, displayTime, checkedInTime };
  }, [attendanceRecords, currentUser]);

  const userAttendanceToday = useMemo(() => {
      if (!currentUser) return null;
      const today = new Date().toISOString().split('T')[0];
      return attendanceRecords.find(r => r.username === currentUser && (r.date === today || (r.checkInTime && String(r.checkInTime).startsWith(today))));
  }, [attendanceRecords, currentUser]);

  // Personal "In Meeting" — only the signed-in user's active meeting (admin included).
  const activeMeetingForUser = useMemo(
    () => getActiveMeetingForUser(meetingCheckIns, currentUser),
    [meetingCheckIns, currentUser]
  );
  const hasActiveMeeting = Boolean(activeMeetingForUser);
  const meetingHeaderTitle = useMemo(() => {
    if (activeMeetingForUser) {
      return describeActiveMeetingReason(activeMeetingForUser, { userEmail: currentUser });
    }
    if (isAdmin) {
      const teamCount = countActiveMeetings(meetingCheckIns, { isAdmin: true });
      if (teamCount > 0) {
        return `${teamCount} team member${teamCount === 1 ? '' : 's'} in an active meeting today (you are not). Click to check in.`;
      }
    }
    return 'Meeting check-in — shown as In Meeting only when you have an active check-in today with no checkout.';
  }, [activeMeetingForUser, currentUser, isAdmin, meetingCheckIns]);

  const refreshMeetingCheckIns = useCallback(async () => {
    try {
      const records = await getAllMeetingCheckInRecords();
      setMeetingCheckIns(records);
    } catch (err) {
      console.error('Failed to refresh meeting check-ins:', err);
    }
  }, []);

  // Admin can see how many team members are currently in an active meeting.
  const teamActiveMeetingCount = useMemo(
    () => (isAdmin ? countActiveMeetings(meetingCheckIns, { isAdmin: true }) : 0),
    [meetingCheckIns, isAdmin]
  );

  useMeetingPresenceWatch(currentUser, hasActiveMeeting);

  const dismissMeetingAlert = useCallback((id: string) => {
    setDismissedMeetingAlertIds((prev) => new Set(prev).add(id));
    setDismissedNotificationIds((prev) => {
      const next = new Set(prev).add(`meeting_alert_${id}`);
      try { localStorage.setItem('crm_dismissed_notification_ids', JSON.stringify([...next])); } catch (_) {}
      return next;
    });
  }, []);

  // --- 4. HANDLERS ---
  const handleLogout = useCallback(async () => {
      await UpdateService.getInstance().handleLogout();
      authLogout();
      setCurrentUser(null);
  }, []);

    // --- SESSION TIMEOUT ---
  useSessionTimeout(currentUser, () => {
    handleLogout();
    setShowSessionTimeoutModal(true);
  });

  useSessionGuard(currentUser, useCallback((reason: string) => {
    handleLogout();
    setLogoutNotice(reason);
  }, [handleLogout]));

  useEffect(() => {
    if (!currentUser) return;
    // One background GPS attempt after the UI is up; syncLoginGps itself is once-per-session.
    const timer = window.setTimeout(() => syncLoginGps(), 2000);
    return () => window.clearTimeout(timer);
  }, [currentUser]);

  const handleLogin = (email: string) => {
      const u = getStoredUser();
      setCurrentUser(u?.email ?? email);
      setLastLoginInfo(consumePendingLastLogin());
      UpdateService.getInstance().checkForUpdatesOnLogin();
      return true;
  };

  const handleCreateLeadTag = useCallback(async (tagName: string) => {
      await addLeadTag(tagName);
      setLeadTags(prev => [...prev, tagName]);
      return tagName;
  }, []);

  const handleViewLead = (lead: Lead, focusToken?: string) => {
    setSelectedLead(lead);
    const focus = parseLeadFocus(focusToken);
    setLeadModalTab(focus.tab);
    setHighlightFollowUpId(focus.followUpId);
    setHighlightLeadField(focus.field);
    setIsLeadDetailsModalOpen(true);
  };

  const handleNavigateToLead = (leadId: string, followUpId?: string) => {
      const lead = leads.find(l => l.id === leadId);
      if(lead) handleViewLead(lead, followUpId);
  };

  const applyLeadUpdate = useCallback((id: string, updater: (lead: Lead) => Lead) => {
      setLeads(prev => prev.map(l => sameLeadId(l.id, id) ? updater(l) : l));
      setSelectedLead(prev => (prev && sameLeadId(prev.id, id) ? updater(prev) : prev));
  }, []);

  const refreshLeadInBackground = useCallback((id: string) => {
      void getLeadById(id).then((updated) => {
          if (updated) applyLeadUpdate(id, () => updated);
      });
  }, [applyLeadUpdate]);

  const findLeadById = useCallback((id: string) => {
      if (selectedLead && sameLeadId(selectedLead.id, id)) return selectedLead;
      return leads.find(l => sameLeadId(l.id, id));
  }, [selectedLead, leads]);

  /** Update lead locally after the write so the UI does not wait on GET /leads/all. */
  const handleUpdateLead = useCallback(async (id: string, data: Partial<Lead>) => {
      const existing = findLeadById(id);
      const teamFollowUpEdit = Boolean(
        existing
        && currentUser
        && isTeamCalendarLead(existing)
        && Object.keys(data).every((key) => key === 'followUps')
      );
      if (existing && !teamFollowUpEdit && !canMutateLead(existing, { currentUser, isAdmin, users: availableUsers })) {
          return;
      }
      await updateLead(id, { ...data, changedBy: currentUser || undefined } as Partial<Lead> & { changedBy?: string });
      applyLeadUpdate(id, (lead) => mergeLeadFields(lead, data));
      refreshLeadInBackground(id);
  }, [findLeadById, currentUser, isAdmin, availableUsers, applyLeadUpdate, refreshLeadInBackground]);

  const handleScheduledMeetingCompleted = useCallback(async (result: {
    followUpId: string;
    leadId: string;
    outcome: string;
    outcomeNotes: string;
    rescheduleDate?: string;
  }) => {
    const lead = findLeadById(result.leadId);
    if (!lead) return;
    const notesRequired = String(result.outcomeNotes || '').trim();
    if (!notesRequired) {
      throw new Error('Outcome comments are required before completing a meeting.');
    }
    const shouldRescheduleSame =
      result.outcome === 'rescheduled' || result.outcome === 'no_show';
    if (shouldRescheduleSame && !String(result.rescheduleDate || '').trim()) {
      throw new Error('Pick a new date and time to reschedule the same meeting.');
    }
    const followUps = (Array.isArray(lead.followUps) ? lead.followUps : []).map((followUp) => {
      if (followUp.id !== result.followUpId) return followUp;
      if (shouldRescheduleSame) {
        const nextDate = new Date(String(result.rescheduleDate)).toISOString();
        const rescheduleLine = `Rescheduled (${result.outcome}): ${notesRequired}`;
        return {
          ...followUp,
          status: 'Planned' as const,
          date: nextDate,
          notes: [followUp.notes, rescheduleLine].filter(Boolean).join('\n'),
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser || undefined,
        };
      }
      const outcomeLine = `Outcome: ${result.outcome} — ${notesRequired}`;
      return {
        ...followUp,
        status: 'Done' as const,
        notes: [followUp.notes, outcomeLine].filter(Boolean).join('\n'),
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser || undefined,
      };
    });
    await handleUpdateLead(result.leadId, { followUps });
  }, [findLeadById, handleUpdateLead, currentUser]);

  const openMeetingCheckIn = useCallback((scheduled?: ScheduledMeetingStart | null) => {
    setScheduledMeetingStart(scheduled || null);
    setIsMeetingCheckInModalOpen(true);
  }, []);

  const handleAddFollowUp = useCallback(async (id: string, f: Omit<FollowUp, 'id'> & { id?: string }) => {
      const existing = findLeadById(id);
      if (existing && !canMutateLead(existing, { currentUser, isAdmin, users: availableUsers })) {
          return;
      }
      const followUp = { ...f, id: f.id || Date.now().toString() };
      await appendFollowUp(id, followUp);
      applyLeadUpdate(id, (lead) => appendLeadFollowUp(lead, followUp));
      refreshLeadInBackground(id);
  }, [findLeadById, currentUser, isAdmin, availableUsers, applyLeadUpdate, refreshLeadInBackground]);

  const handleUpdateFollowUp = useCallback(async (leadId: string, followUpId: string, updates: Partial<FollowUp>) => {
      const existing = findLeadById(leadId);
      if (!existing) return;
      if (!canMutateLead(existing, { currentUser, isAdmin, users: availableUsers })) return;
      const followUps = (Array.isArray(existing.followUps) ? existing.followUps : []).map((followUp) => {
        if (followUp.id !== followUpId) return followUp;
        const next: FollowUp = {
          ...followUp,
          ...updates,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser || undefined,
        };
        // Admin manual correction of creator/assignee clears the script-backfill badge.
        if (isAdmin && (updates.createdBy !== undefined || updates.createdAt !== undefined || updates.assignedTo !== undefined)) {
          next.backfilledByScript = false;
          next.manuallyFixedAt = new Date().toISOString();
          next.manuallyFixedBy = currentUser || undefined;
        }
        return next;
      });
      await handleUpdateLead(leadId, { followUps });
  }, [findLeadById, currentUser, isAdmin, availableUsers, handleUpdateLead]);

  const ensureTeamCalendarLeadId = useCallback(async () => {
      const existing = leads.find((lead) => isTeamCalendarLead(lead));
      if (existing?.id) return String(existing.id);
      const created = await addLead({
        agencyName: TEAM_CALENDAR_NAME,
        status: 'New',
        agentCategory: 'Beginner',
        tags: [TEAM_CALENDAR_TAG],
        contacts: [],
        followUps: [],
        remarks: `Internal calendar for team meetings. Hidden from Partner Leads. ${TEAM_CALENDAR_TAG}`,
        createdBy: currentUser || 'System',
        leadSource: 'Other',
      });
      const rawId = String(created?.id || created?.firebase_id || '').trim();
      const loaded = rawId ? await getLeadById(rawId) : null;
      const leadId = String(loaded?.id || rawId).trim();
      if (!leadId) throw new Error('Could not create the team calendar.');
      if (loaded) {
        setLeads((prev) => (
          prev.some((row) => sameLeadId(row.id, loaded.id)) ? prev : [...prev, loaded]
        ));
      }
      return leadId;
  }, [leads, currentUser]);

  const handleAddMeeting = useCallback(async (leadId: string, meetingDetails: {
    date: string;
    notes?: string;
    durationMinutes?: number;
    meetingLink?: string;
    placeOfMeeting?: 'Online' | 'In Person' | string;
    meetingType?: string;
    createdBy?: string;
    createdAt?: string;
    assignedTo?: string;
    teamAudience?: 'all' | 'selected';
    teamMembers?: string[];
  }) => {
      const plannedType = String(meetingDetails.meetingType || '').trim();
      const teamMeeting = isManagementMeetingType(plannedType);
      const lead = teamMeeting ? null : findLeadById(leadId);
      if (!teamMeeting && !lead) return false;
      const durationNote = meetingDetails.durationMinutes ? `Duration: ${meetingDetails.durationMinutes} min.` : '';
      const link = String(meetingDetails.meetingLink || '').trim();
      const place = String(meetingDetails.placeOfMeeting || '').trim();
      const booker = String(meetingDetails.createdBy || meetingDetails.assignedTo || currentUser || '').trim();
      if (teamMeeting) {
        const audience = meetingDetails.teamAudience === 'selected' ? 'selected' : 'all';
        const members = (audience === 'selected'
          ? (meetingDetails.teamMembers || [])
          : teamMemberEmails(availableUsers)
        ).map((email) => String(email || '').trim()).filter(Boolean);
        if (!members.length) {
          alert(audience === 'selected' ? 'Select at least one team member.' : 'No active team members are available to invite.');
          return false;
        }
        const clash = findTeamMeetingClash(
          leads,
          { startIso: meetingDetails.date, durationMinutes: meetingDetails.durationMinutes },
          members,
          availableUsers
        );
        if (clash) {
          alert(formatSlotClashMessage(clash, utilGetUserDisplayName(clash.personEmail || clash.scheduledBy, availableUsers)));
          return false;
        }
        const calendarId = await ensureTeamCalendarLeadId();
        const audienceLine = audience === 'all'
          ? 'For: All team members'
          : `For: ${members.map((email) => utilGetUserDisplayName(email, availableUsers)).join(', ')}`;
        const followUp = {
          id: Date.now().toString(),
          type: 'Meeting' as const,
          status: 'Planned' as const,
          date: meetingDetails.date,
          notes: [durationNote, audienceLine, meetingDetails.notes || ''].filter(Boolean).join('\n'),
          meetingLink: link || undefined,
          placeOfMeeting: place === 'Online' || place === 'In Person' ? place : undefined,
          meetingType: plannedType,
          teamAudience: audience,
          teamMembers: members,
          createdBy: booker || undefined,
          assignedTo: booker || undefined,
          createdAt: new Date().toISOString(),
        };
        await appendFollowUp(calendarId, followUp);
        const updated = await getLeadById(calendarId);
        if (updated) {
          setLeads((prev) => (
            prev.some((row) => sameLeadId(row.id, updated.id))
              ? prev.map((row) => (sameLeadId(row.id, updated.id) ? updated : row))
              : [...prev, updated]
          ));
        }
        return true;
      }
      const scheduledBy = booker || String(lead?.accountManager || '').trim();
      if (scheduledBy) {
        const agencyClash = findPersonalAgencyClash(
          leads,
          {
            startIso: meetingDetails.date,
            durationMinutes: meetingDetails.durationMinutes,
          },
          scheduledBy,
          availableUsers
        );
        if (agencyClash) {
          alert(formatPersonalAgencyClashMessage(
            agencyClash,
            utilGetUserDisplayName(agencyClash.personEmail || agencyClash.scheduledBy || scheduledBy, availableUsers)
          ));
          return false;
        }
      }
      await handleAddFollowUp(leadId, {
          type: 'Meeting',
          status: 'Planned',
          date: meetingDetails.date,
          notes: [durationNote, meetingDetails.notes || ''].filter(Boolean).join('\n'),
          meetingLink: link || undefined,
          placeOfMeeting: place === 'Online' || place === 'In Person' ? place : undefined,
          meetingType: plannedType || undefined,
          createdBy: scheduledBy || undefined,
          assignedTo: scheduledBy || undefined,
          createdAt: new Date().toISOString(),
      });
      return true;
  }, [findLeadById, handleAddFollowUp, currentUser, leads, availableUsers, ensureTeamCalendarLeadId]);

  const handleBulkAddLeads = useCallback(async (newLeads: Array<Partial<Lead>>) => {
    const allResults: Array<{ index: number; agencyName: string; success: boolean; error?: string; isDuplicate?: boolean }> = [];
    let successCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;
    for (let i = 0; i < newLeads.length; i++) {
      const lead = newLeads[i];
      const agencyName = (lead?.agencyName as string) || `Row ${i + 1}`;
      try {
        await addLead(lead);
        allResults.push({ index: i, agencyName, success: true });
        successCount++;
      } catch (err: any) {
        const msg = err?.response?.data?.error ?? err?.message ?? String(err);
        const isDuplicate = /duplicate|already exists|unique/i.test(msg);
        if (isDuplicate) duplicateCount++;
        else errorCount++;
        allResults.push({ index: i, agencyName, success: false, error: msg, isDuplicate });
      }
    }
    const list = await getAllLeads();
    setLeads(list);
    setImportModalOpen(false);
    setImportResults({
      successCount,
      duplicateCount,
      errorCount,
      allResults,
      importDate: new Date().toLocaleString(),
      importedBy: currentUser || 'Unknown',
    });
    setIsImportResultsModalOpen(true);
  }, [currentUser]);

  // --- 5. RENDER ---
  const renderTimeoutModal = () => (showSessionTimeoutModal || logoutNotice) && (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-[9999]">
      <div className="bg-white rounded-lg p-6 max-w-sm w-full text-center shadow-xl">
        <div className="mx-auto w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mb-4">
          <svg className="h-6 w-6 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h3 className="text-xl font-bold text-gray-900 mb-2">{logoutNotice ? 'Signed out' : 'Session Expired'}</h3>
        <p className="text-gray-600 mb-6">{logoutNotice || 'You have been logged out due to 8 hours of inactivity. Please log in again to continue.'}</p>
        <button
          onClick={() => {
            setShowSessionTimeoutModal(false);
            setLogoutNotice(null);
          }}
          className="w-full bg-indigo-600 text-white font-semibold py-2 px-4 rounded-lg hover:bg-indigo-700 transition-colors"
        >
          Okay
        </button>
      </div>
    </div>
  );
  if (!currentUser) return (
    <>
      <Login onLogin={handleLogin} />
      <PWAInstallPrompt />
      {renderTimeoutModal()}
    </>
  );
  
  if (userRole === 'Pending' && !isAdmin) return (
    <>
      <PendingApproval userEmail={currentUser} onLogout={handleLogout} />
      {renderTimeoutModal()}
    </>
  );

  const handleCreateTag = async (tagName: string): Promise<string> => {
    await addLeadTag(tagName);
    const tags = await getLeadTags();
    setLeadTags(tags);
    return tagName;
  };

  if (false) {
  const _removedInlineAddLeadModal = ({ onClose, onAddLead }: { onClose: () => void; onAddLead: (data: Partial<Lead>) => Promise<void> }) => {
      const [formData, setFormData] = useState({
          agencyName: '', contactName: '', phone: '', email: '', address: '', city: '',
          status: 'New' as Lead['status'],
          agentCategory: 'Beginner' as Lead['agentCategory'],
          leadSource: 'Website' as Lead['leadSource'],
          accountManager: '', salesPerson: '', remarks: '', websiteLink: '',
          countryInterest: [] as string[],
          icpScore: 0 as number | undefined,
          tags: [] as string[]
      });
      const [submitting, setSubmitting] = useState(false);
      const [error, setError] = useState<string | null>(null);

      const handleSubmit = async (e: React.FormEvent) => {
          e.preventDefault();
          setError(null);
          setSubmitting(true);
          try {
              const contactId = `new-${Date.now()}`;
              await onAddLead({
                  agencyName: formData.agencyName.trim(),
                  status: formData.status,
                  agentCategory: formData.agentCategory,
                  leadSource: formData.leadSource,
                  tags: formData.tags || [],
                  followUps: [],
                  accountManager: formData.accountManager.trim() || undefined,
                  salesPerson: formData.salesPerson.trim() || undefined,
                  remarks: formData.remarks.trim() || undefined,
                  websiteLink: formData.websiteLink.trim() || undefined,
                  countryInterest: formData.countryInterest.length ? formData.countryInterest : undefined,
                  icpScore: formData.icpScore ?? undefined,
                  contacts: [{
                      id: contactId,
                      name: formData.contactName.trim() || formData.agencyName.trim(),
                      phone: formData.phone.trim(),
                      email: formData.email.trim() || undefined,
                      role: 'POC',
                      address: formData.address.trim() || undefined,
                      city: formData.city.trim() || undefined
                  }]
              });
              onClose();
          } catch (err: any) {
              setError(err?.message || 'Failed to add lead. Please try again.');
          } finally {
              setSubmitting(false);
          }
      };

      const toggleCountry = (country: string) => {
          setFormData(prev => ({
              ...prev,
              countryInterest: prev.countryInterest.includes(country)
                  ? prev.countryInterest.filter(c => c !== country)
                  : [...prev.countryInterest, country]
          }));
      };

      return (
          <Modal title="Add New Agency/Partner" onClose={onClose} maxWidth="max-w-5xl">
              <form onSubmit={handleSubmit} className="space-y-4 bg-gradient-to-br from-blue-50 to-indigo-50 p-4 sm:p-6 rounded-lg max-h-[85vh] overflow-y-auto">
                  {error && <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{error}</div>}
                  <div className="bg-white p-3 sm:p-4 rounded-lg shadow-sm border border-blue-200">
                      <label className="block text-sm font-bold text-slate-800 mb-1">Agency / Partner Name *</label>
                      <input value={formData.agencyName} onChange={e => setFormData({ ...formData, agencyName: e.target.value })}
                          className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg focus:border-indigo-500 bg-white" placeholder="Enter agency or partner name" required />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                      <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
                          <label className="block text-sm font-bold text-slate-800 mb-1">Account Manager</label>
                          <select value={formData.accountManager} onChange={e => setFormData({ ...formData, accountManager: e.target.value })}
                              className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white">
                              <option value="">Select (Optional)</option>
                              <option value={currentUser ?? ''}>Me</option>
                              {availableUsers.map(u => <option key={u.id} value={u.email}>{u.name || u.email}{u.role ? ` - ${u.role}` : ''} ({u.email})</option>)}
                          </select>
                      </div>
                      <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
                          <label className="block text-sm font-bold text-slate-800 mb-1">Sales Person</label>
                          <select value={formData.salesPerson} onChange={e => setFormData({ ...formData, salesPerson: e.target.value })}
                              className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white">
                              <option value="">Select (Optional)</option>
                              <option value={currentUser ?? ''}>Me</option>
                              {availableUsers.map(u => <option key={u.id} value={u.email}>{u.name || u.email}{u.role ? ` - ${u.role}` : ''} ({u.email})</option>)}
                          </select>
                      </div>
                      <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
                          <label className="block text-sm font-bold text-slate-800 mb-1">Status</label>
                          <select value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value as Lead['status'] })}
                              className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white">
                              {LEAD_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                      </div>
                  </div>
                  <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                      <h3 className="text-base font-bold text-slate-800 mb-3">Contact Information</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">Primary Contact Name</label>
                              <input value={formData.contactName} onChange={e => setFormData({ ...formData, contactName: e.target.value })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="Contact person" />
                          </div>
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">Primary Mobile *</label>
                              <input type="tel" value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="10 digits" required maxLength={10} />
                          </div>
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">Primary Email</label>
                              <input type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="email@example.com" />
                          </div>
                          <div className="sm:col-span-2">
                              <label className="block text-sm font-bold text-slate-800 mb-1">Address</label>
                              <input value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="Full address" />
                          </div>
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">City</label>
                              <input value={formData.city} onChange={e => setFormData({ ...formData, city: e.target.value })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="City" />
                          </div>
                      </div>
                  </div>
                  <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                      <h3 className="text-base font-bold text-slate-800 mb-3">Lead Classification</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">Agent Category</label>
                              <select value={formData.agentCategory} onChange={e => setFormData({ ...formData, agentCategory: e.target.value as Lead['agentCategory'] })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white">
                                  {AGENT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                          </div>
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">Lead Source</label>
                              <select value={formData.leadSource} onChange={e => setFormData({ ...formData, leadSource: e.target.value as Lead['leadSource'] })}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white">
                                  {LEAD_SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
                              </select>
                          </div>
                          <div>
                              <label className="block text-sm font-bold text-slate-800 mb-1">ICP Score (0-10)</label>
                              <input type="number" min={0} max={10} step={1} value={formData.icpScore ?? ''} onChange={e => {
                                  const raw = e.target.value;
                                  if (raw === '') {
                                    setFormData({ ...formData, icpScore: undefined });
                                    return;
                                  }
                                  const parsed = parseInt(raw, 10);
                                  if (Number.isNaN(parsed)) return;
                                  setFormData({ ...formData, icpScore: Math.max(0, Math.min(10, parsed)) });
                              }}
                                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="0-10" />
                          </div>
                      </div>
                  </div>
                  <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                      <label className="block text-sm font-bold text-slate-800 mb-1">Country Interest</label>
                      <div className="flex flex-wrap gap-2">
                          {COUNTRY_OPTIONS.map(c => (
                              <label key={c} className="inline-flex items-center gap-1 cursor-pointer text-sm">
                                  <input type="checkbox" checked={formData.countryInterest.includes(c)} onChange={() => toggleCountry(c)} className="rounded" />
                                  <span>{c}</span>
                              </label>
                          ))}
                      </div>
                  </div>
                  <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                      <label className="block text-sm font-bold text-slate-800 mb-1">Website / Link</label>
                      <input type="url" value={formData.websiteLink} onChange={e => setFormData({ ...formData, websiteLink: e.target.value })}
                          className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="https://..." />
                  </div>
                  <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                      <label className="block text-sm font-bold text-slate-800 mb-1">Remarks</label>
                      <textarea value={formData.remarks} onChange={e => setFormData({ ...formData, remarks: e.target.value })}
                          rows={3} className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg" placeholder="Additional notes..." />
                  </div>
                  <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 pt-4">
                      <button type="button" onClick={onClose} className="px-6 py-2.5 min-h-[44px] text-sm font-bold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 border-2 border-slate-300">
                          Cancel
                      </button>
                      <button type="submit" disabled={submitting} className={`px-6 py-2.5 min-h-[44px] text-sm font-bold text-white rounded-lg border-2 shadow-lg ${submitting ? 'bg-gray-400 border-gray-400 cursor-not-allowed' : 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 border-indigo-600'}`}>
                          {submitting ? 'Adding Lead...' : 'Add Lead'}
                      </button>
                  </div>
              </form>
          </Modal>
      );
  };
  }

  return (
    <SubdomainRouter>
      <div className="h-[100dvh] max-h-[100dvh] w-full bg-slate-100 text-slate-900 flex overflow-hidden">
        {/* Sidebar */}
        <div className="hidden md:flex md:flex-col flex-none">
          <Sidebar
            currentView={view}
            onViewChange={setView}
            isAdmin={isAdmin}
            isSubAdmin={isSubAdmin}
            currentUser={currentUser}
            onSignOut={handleLogout}
          />
        </div>

        {isMobileSidebarOpen && (
          <div className="md:hidden fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label="Main menu">
            <button
              type="button"
              className="absolute inset-0 bg-black/50 app-icon-btn"
              aria-label="Close menu"
              onClick={() => setIsMobileSidebarOpen(false)}
            />
            <div className="absolute top-0 left-0 h-full w-[min(18.5rem,88vw)] bg-slate-900 text-white shadow-2xl flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-700 flex-shrink-0">
                <div className="flex items-center min-w-0">
                  <BrandLogo heightClass="h-7" />
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(false)}
                  className="app-icon-btn p-2 min-h-[44px] min-w-[44px] hover:bg-slate-700 rounded-lg text-white"
                  aria-label="Close menu"
                >
                  ✕
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto">
                <Sidebar
                  currentView={view}
                  onViewChange={(v) => { setView(v); setIsMobileSidebarOpen(false); }}
                  isAdmin={isAdmin}
                  isSubAdmin={isSubAdmin}
                  currentUser={currentUser}
                  onSignOut={handleLogout}
                  forceExpanded
                  embedded
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0 app-shell main-content-wrap">
          <header className="app-header sticky top-0 z-[70] bg-white/95 backdrop-blur border-b border-slate-200 flex-shrink-0 pt-[env(safe-area-inset-top)]">
            <div className="px-1.5 sm:px-4 py-1.5 sm:py-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
                  <button
                    onClick={() => setIsMobileSidebarOpen(true)}
                    className="app-header-btn app-header-btn--ghost app-header-menu-btn"
                    title="Open Menu"
                    aria-label="Open menu"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
                  </button>
                  <h1 className="text-[15px] sm:text-lg font-semibold text-slate-900 truncate min-w-0 leading-none">
                    {view === 'leads' && <><span className="sm:hidden">Leads</span><span className="hidden sm:inline">Leads Dashboard</span></>}
                    {view === 'pipeline' && <><span className="sm:hidden">Pipeline</span><span className="hidden sm:inline">Pipeline View</span></>}
                    {view === 'meetings' && 'Meetings'}
                    {view === 'followups' && 'Follow-ups'}
                    {view === 'live-tracking' && (isAdmin || isSubAdmin ? (<> <span className="sm:hidden">GPS</span><span className="hidden sm:inline">Live GPS Tracking</span></>) : (<> <span className="sm:hidden">Location</span><span className="hidden sm:inline">My Location</span></>))}
                    {view === 'travel-claims' && (<> <span className="sm:hidden">Claims</span><span className="hidden sm:inline">Travel Claims</span></>)}
                    {view === 'reports' && 'Reports'}
                    {view === 'calls-report' && (<> <span className="sm:hidden">Calls</span><span className="hidden sm:inline">Calls Report</span></>)}
                    {view === 'bulk-email' && (<> <span className="sm:hidden">Email</span><span className="hidden sm:inline">Bulk Email</span></>)}
                    {view === 'notifications' && (<> <span className="sm:hidden">Alerts</span><span className="hidden sm:inline">Notifications</span></>)}
                    {view === 'admin-users' && (<> <span className="sm:hidden">Users</span><span className="hidden sm:inline">User Management</span></>)}
                    {view === 'training-targets' && (<> <span className="sm:hidden">Training</span><span className="hidden sm:inline">{isAdmin ? 'Training & Targets' : 'Training & Onboarding'}</span></>)}
                    {view === 'usage-report' && (<> <span className="sm:hidden">Usage</span><span className="hidden sm:inline">Usage Report</span></>)}
                    {view === 'database-admin' && (<> <span className="sm:hidden">DB</span><span className="hidden sm:inline">Database</span></>)}
                    {view === 'data-export' && (<> <span className="sm:hidden">Export</span><span className="hidden sm:inline">Data Export</span></>)}
                    {view === 'last-login-info' && (<> <span className="sm:hidden">Logins</span><span className="hidden sm:inline">Last Login Info</span></>)}
                    {view === 'state-master' && (<> <span className="sm:hidden">States</span><span className="hidden sm:inline">State Master</span></>)}
                    {view === 'city-master' && (<> <span className="sm:hidden">Cities</span><span className="hidden sm:inline">City Master</span></>)}
                    {view === 'lost-reason-master' && (<> <span className="sm:hidden">Lost</span><span className="hidden sm:inline">Lost Reason Master</span></>)}
                    {view === 'meeting-photos' && <><span className="sm:hidden">Photos</span><span className="hidden sm:inline">Meeting Photos Gallery</span></>}
                    {view === 'website-control' && (<> <span className="sm:hidden">Site</span><span className="hidden sm:inline">Website Control</span></>)}
                    {!['leads', 'pipeline', 'meetings', 'followups', 'live-tracking', 'travel-claims', 'reports', 'calls-report', 'bulk-email', 'notifications', 'admin-users', 'training-targets', 'usage-report', 'database-admin', 'data-export', 'last-login-info', 'state-master', 'city-master', 'lost-reason-master', 'meeting-photos', 'website-control'].includes(view) && view.replace(/-/g, ' ')}
                  </h1>
                </div>
                <div className="app-header-actions flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                  <button
                    onClick={() => {
                      if (view !== 'leads') setView('leads');
                      setLeadSearchRequest((n) => n + 1);
                    }}
                    className="app-header-btn app-header-btn--search"
                    title="Search leads"
                    aria-label="Search leads"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                    <span className="hidden md:inline">Search</span>
                  </button>
                  <button
                    onClick={() => setAddLeadModalOpen(true)}
                    className="app-header-btn app-header-btn--primary"
                    title="Add Lead"
                    aria-label="Add lead"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 4v16m8-8H4" /></svg>
                    <span className="hidden md:inline">Add Lead</span>
                  </button>
                  {attendanceHeaderState && attendanceHeaderState.status !== 'ended' ? (
                    attendanceHeaderState.status === 'on-break' ? (
                      <button onClick={() => setIsAttendanceModalOpen(true)} className="app-header-btn app-header-btn--warn" title={`On Break @ ${attendanceHeaderState.displayTime}`} aria-label="On break">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        <span className="hidden md:inline">On Break</span>
                      </button>
                    ) : (
                      <button onClick={() => setIsAttendanceModalOpen(true)} className="app-header-btn app-header-btn--success" title={`Checked In @ ${attendanceHeaderState.checkedInTime}`} aria-label="Checked in">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                        <span className="hidden md:inline">Checked In</span>
                      </button>
                    )
                  ) : (
                    <button onClick={() => setIsAttendanceModalOpen(true)} className="app-header-btn app-header-btn--ghost" title="Mark Attendance" aria-label="Mark attendance">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                      <span className="hidden md:inline">Attendance</span>
                    </button>
                  )}
                  <button
                    onClick={() => openMeetingCheckIn(null)}
                    className={`app-header-btn ${hasActiveMeeting ? 'app-header-btn--alert' : 'app-header-btn--ghost'}`}
                    title={meetingHeaderTitle}
                    aria-label={hasActiveMeeting ? 'Active meeting' : 'Meeting check-in'}
                  >
                    {hasActiveMeeting && (
                      <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-600" />
                      </span>
                    )}
                    {!hasActiveMeeting && isAdmin && teamActiveMeetingCount > 0 && (
                      <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-sky-500" />
                      </span>
                    )}
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                    <span className={`hidden md:inline ${hasActiveMeeting ? 'in-meeting-label' : ''}`}>
                      {hasActiveMeeting ? 'In Meeting' : 'Meeting'}
                    </span>
                  </button>
                  <MobileInternetSpeedButton network={mobileNetwork} />
                  <NotificationBell
                    notifications={visibleNotifications}
                    readNotificationIds={readNotificationIds}
                    onMarkAsRead={(id) => setReadNotificationIds(prev => new Set(prev).add(id))}
                    onMarkAllAsRead={() => setReadNotificationIds(prev => new Set([...prev, ...visibleNotifications.map((n) => n.id)]))}
                    onNavigateToLead={handleNavigateToLead}
                    onOpenNotificationsCenter={() => setView('notifications')}
                  />
                  <button onClick={() => setUserProfileOpen(true)} title="Profile" aria-label="Profile" className="app-header-btn app-header-btn--ghost !p-0 overflow-hidden">
                    <UserAvatar name={utilGetUserDisplayName(currentUser || '', availableUsers) || currentUser} size="sm" />
                  </button>
                </div>
              </div>
            </div>
          </header>

          <main className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 min-h-0">
            <MobileLowInternetAlert network={mobileNetwork} />
            {isAdmin && view === 'meetings' && (
              <AdminMeetingAlertBanner
                alerts={meetingAlerts}
                dismissedIds={dismissedMeetingAlertIds}
                onDismiss={dismissMeetingAlert}
              />
            )}
            <div className={`main-content-area px-1.5 sm:px-4 w-full max-w-full min-w-0 pb-24 md:pb-8 ${view === 'leads' ? 'pt-0' : 'py-2 sm:py-4'}`}>
              <ErrorBoundary
                key={view}
                label={`${view} view`}
                compact
                onBack={() => setView('leads')}
              >
              {isLoadingLeads && ['leads', 'pipeline'].includes(view) && (
                <PageLoader label="Loading leads…" />
              )}
              {(view !== 'leads' && view !== 'pipeline') || !isLoadingLeads ? (
                 <>
                    {view === 'leads' && !isLoadingLeads && (
                        <LeadsDashboard
                            key="leads"
                            leads={displayedLeads}
                            allLeads={leads}
                            onSelectLead={handleViewLead}
                            onAddLead={() => setAddLeadModalOpen(true)}
                            onImportLeads={() => setImportModalOpen(true)}
                            onMeetingCheckIn={() => openMeetingCheckIn(null)}
                            meetingCheckIns={meetingCheckIns}
                            currentUser={currentUser}
                            isAdmin={isAdmin}
                            userRole={userRole}
                            selectedLeads={selectedLeads}
                            onToggleLeadSelection={(id) => { if (id === '' || id == null) { setSelectedLeads([]); return; } setSelectedLeads(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]); }}
                            onSelectAllLeads={() => setSelectedLeads(displayedLeads.map(l => l.id))}
                            onSelectVisibleLeads={(ids) => setSelectedLeads(ids)}
                            onClearSelection={() => setSelectedLeads([])}
                            onBulkDeleteLeads={async (ids) => { for(const id of ids) await deleteLead(id); }}
                            onBulkAssignLeads={async (ids, am, sp) => { for(const id of ids) await handleUpdateLead(id, {accountManager: am, salesPerson: sp}); }}
                            availableUsers={availableUsers}
                            onAssignLead={(id, am, sp) => handleUpdateLead(id, {accountManager: am, salesPerson: sp})}
                            onUpdateLead={handleUpdateLead}
                            searchRequestId={leadSearchRequest}
                        />
                    )}

                    {view === 'reports' && (
                        <Reports 
                            attendanceRecords={attendanceRecords}
                            meetingCheckInRecords={meetingCheckIns}
                            currentUser={currentUser}
                            isAdmin={isAdmin}
                            availableUsers={availableUsers}
                            leads={leadsForReports}
                            canViewAllDashboardData={canViewAllDashboardData}
                        />
                    )}

                    {view === 'pipeline' && !isLoadingLeads && (
                        <div className="space-y-6">
                            <WebsiteSignupLeads onConvertToLead={() => setAddLeadModalOpen(true)} />
                            <div>
                                <LeadsDashboard
                                    key="pipeline"
                                    title="In Pipeline Leads"
                                    leads={pipelineLeads}
                                    allLeads={allPipelineLeads}
                                    onSelectLead={handleViewLead}
                                    onAddLead={() => setAddLeadModalOpen(true)}
                                    onImportLeads={() => setImportModalOpen(true)}
                                    onMeetingCheckIn={() => openMeetingCheckIn(null)}
                                    meetingCheckIns={meetingCheckIns}
                                    currentUser={currentUser}
                                    isAdmin={isAdmin}
                                    userRole={userRole}
                                    selectedLeads={selectedLeads}
                                    onToggleLeadSelection={(id) => { if (id === '' || id == null) { setSelectedLeads([]); return; } setSelectedLeads(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]); }}
                                    onSelectAllLeads={() => setSelectedLeads(displayedLeads.map(l => l.id))}
                                    onSelectVisibleLeads={(ids) => setSelectedLeads(ids)}
                                    onClearSelection={() => setSelectedLeads([])}
                                    onBulkDeleteLeads={async (ids) => { for(const id of ids) await deleteLead(id); setLeads(await getAllLeads()); }}
                                    onBulkAssignLeads={async (ids, am, sp) => { for(const id of ids) await handleUpdateLead(id, {accountManager: am, salesPerson: sp}); }}
                                    availableUsers={availableUsers}
                                    onAssignLead={(id, am, sp) => handleUpdateLead(id, {accountManager: am, salesPerson: sp})}
                                    onUpdateLead={handleUpdateLead}
                                    onAddFollowUp={handleAddFollowUp}
                                    searchRequestId={leadSearchRequest}
                                />
                            </div>
                        </div>
                    )}
                    {view === 'meetings' && (
                        <>
                            <MeetingPlanner
                              leads={meetingPlannerLeads}
                              catalogLeads={leads}
                              meetingCheckInRecords={meetingCheckIns}
                              availableUsers={availableUsers}
                              currentUser={currentUser}
                              isAdmin={isAdmin}
                              canViewAllMeetings={canViewAllMeetings}
                              selectedDate={meetingsSelectedDate}
                              onSelectedDateChange={setMeetingsSelectedDate}
                              agentFilter={meetingsAgentFilter}
                              onAgentFilterChange={setMeetingsAgentFilter}
                              onUpdateLead={(lead) => handleUpdateLead(lead.id, { followUps: lead.followUps })}
                              onPlanNewMeeting={() => setPlanMeetingModalOpen(true)}
                              onStartScheduledMeeting={(meeting) => openMeetingCheckIn(meeting)}
                              onSelectLead={handleViewLead}
                            />
                            <div className="mt-6 sm:mt-10">
                                <CompletedMeetings
                                  meetingCheckIns={meetingCheckIns}
                                  leads={canViewAllMeetings ? leads : displayedLeads}
                                  currentUser={currentUser}
                                  isAdmin={isAdmin}
                                  availableUsers={availableUsers}
                                  highlightDate={meetingsSelectedDate}
                                  agentNameFilter={meetingsAgentFilter}
                                  onSelectLead={handleViewLead}
                                />
                            </div>
                        </>
                    )}
                    {view === 'followups' && (
                        <Suspense fallback={<PageLoader label="Loading Follow-ups…" />}>
                            <FollowUps leads={displayedLeads} currentUser={currentUser} isAdmin={isAdmin} availableUsers={availableUsers} onUpdateLead={handleUpdateLead} onAddFollowUp={handleAddFollowUp} />
                        </Suspense>
                    )}
                    {view === 'notifications' && (
                        <NotificationsCenter
                            notifications={visibleNotifications}
                            readNotificationIds={readNotificationIds}
                            onMarkRead={(id) => setReadNotificationIds(prev => new Set(prev).add(id))}
                            onMarkUnread={(id) => setReadNotificationIds(prev => { const next = new Set(prev); next.delete(id); return next; })}
                            onMarkAllRead={() => setReadNotificationIds(prev => new Set([...prev, ...visibleNotifications.map((n) => n.id)]))}
                            onDismissNotification={(id) => {
                              setDismissedNotificationIds((prev) => {
                                const next = new Set(prev);
                                next.add(id);
                                try { localStorage.setItem('crm_dismissed_notification_ids', JSON.stringify([...next])); } catch (_) {}
                                return next;
                              });
                              if (id.startsWith('meeting_alert_')) {
                                setDismissedMeetingAlertIds((prev) => new Set(prev).add(id.slice('meeting_alert_'.length)));
                              }
                            }}
                            onNavigateToLead={handleNavigateToLead}
                            preferences={notificationPreferences}
                            onMuteCategory={() => {}}
                            onUnmuteCategory={() => {}}
                            onMuteNotification={() => {}}
                            onUnmuteNotification={() => {}}
                            onSnoozeNotification={() => {}}
                            onClearSnooze={() => {}}
                            onBack={() => setView('leads')}
                            onOpenSettings={() => setIsNotificationSettingsOpen(true)}
                        />
                    )}
                    {view === 'calls-report' && <CallsReport currentUser={currentUser!} isAdmin={isAdmin} availableUsers={availableUsers} />}
                    {view === 'travel-claims' && <TravelClaims currentUser={currentUser} isAdmin={isAdmin} />}
                    {view === 'bulk-email' && <BulkEmailMarketing currentUser={currentUser!} isAdmin={isAdmin} />}
                    {view === 'live-tracking' && <SimpleGoogleMaps isAdmin={isAdmin || isSubAdmin} />}
                    {view === 'admin-users' && isAdmin && <AdminUsers isAdmin={isAdmin} isSubAdmin={isSubAdmin} userRole={userRole} currentUser={currentUser} />}
                    {view === 'training-targets' && (
                      <TrainingTargets isAdmin={isAdmin} currentUser={currentUser} availableUsers={availableUsers} />
                    )}
                    {view === 'usage-report' && isAdmin && <UsageReport currentUser={currentUser} isAdmin={isAdmin} />}
                    {view === 'database-admin' && isAdmin && <DatabaseAdmin />}
                    {view === 'data-export' && isAdmin && <DataExport leads={leadsForReports} isAdmin={isAdmin} />}
                    {view === 'last-login-info' && isAdmin && <LastLoginInfo availableUsers={availableUsers} />}
                    {view === 'state-master' && isAdmin && <LocationMaster mode="states" />}
                    {view === 'city-master' && isAdmin && <LocationMaster mode="cities" />}
                    {view === 'lost-reason-master' && isAdmin && <LostReasonMaster />}
                    {view === 'meeting-photos' && <MeetingPhotosAdmin isOpen={true} onClose={() => setView('leads')} />}
                    {view === 'website-control' && isAdmin && (
                        <div className="bg-white p-4 rounded-xl shadow">
                            <WebsiteControlPanel isAdmin={isAdmin} />
                        </div>
                    )}
                    {!['leads', 'pipeline', 'reports', 'meetings', 'followups', 'notifications', 'calls-report', 'travel-claims', 'bulk-email', 'live-tracking', 'website-control', 'admin-users', 'training-targets', 'usage-report', 'database-admin', 'data-export', 'last-login-info', 'state-master', 'city-master', 'lost-reason-master', 'meeting-photos'].includes(view) && (
                        <div className="text-slate-600 text-center py-8">Select a section from the sidebar.</div>
                    )}
                </>
              ) : null}
              </ErrorBoundary>
            </div>
          </main>
        </div>

        {/* Modals */}
        {isAddLeadModalOpen && currentUser && (
            <AddLeadModal
                onClose={() => setAddLeadModalOpen(false)}
                onAddLead={async (data) => {
                    const saved = await addLead({ ...data, createdBy: currentUser ?? undefined });
                    const list = await getAllLeads();
                    setLeads(list);
                    return saved;
                }}
                currentUser={currentUser}
                isAdmin={isAdmin}
                availableUsers={availableUsers}
                availableTags={leadTags}
                onCreateTag={isAdmin ? handleCreateTag : undefined}
            />
        )}

        {isAttendanceModalOpen && (
            <AttendanceTracker 
                currentUser={currentUser} 
                isOpen={isAttendanceModalOpen} 
                onClose={() => setIsAttendanceModalOpen(false)} 
                onAttendanceUpdate={() => {}} 
                attendanceRecords={attendanceRecords}
            />
        )}

        {isMeetingCheckInModalOpen && (
            <SimpleMeetingCheckIn
                isOpen={isMeetingCheckInModalOpen}
                onClose={() => {
                  setIsMeetingCheckInModalOpen(false);
                  setScheduledMeetingStart(null);
                }}
                availableUsers={availableUsers}
                userLeads={canViewAllMeetings ? leads : displayedLeads}
                currentUser={currentUser!}
                isAdmin={isAdmin}
                onLogout={handleLogout}
                onMeetingsChange={refreshMeetingCheckIns}
                scheduledMeeting={scheduledMeetingStart}
                onScheduledMeetingCompleted={handleScheduledMeetingCompleted}
            />
        )}

        {isPlanMeetingModalOpen && (
            <PlanMeetingModal
                leads={canViewAllMeetings ? leads : displayedLeads}
                catalogLeads={leads}
                availableUsers={availableUsers}
                userRole={userRole}
                onClose={() => setPlanMeetingModalOpen(false)}
                currentUser={currentUser}
                onSchedule={handleAddMeeting}
            />
        )}

        {/* User Profile Modal */}
        {isUserProfileOpen && currentUser && (
            <UserProfile 
                userEmail={currentUser} 
                onClose={() => setUserProfileOpen(false)} 
                onLogout={handleLogout} 
                userRole={userRole} 
                leads={leads} 
                availableUsers={availableUsers} 
            />
        )}

        {isLeadDetailsModalOpen && selectedLead && (
            <LeadDetailsModal
                lead={selectedLead}
                isOpen={isLeadDetailsModalOpen}
                onClose={() => {
                  setIsLeadDetailsModalOpen(false);
                  setLeadModalTab('details');
                  setHighlightFollowUpId(undefined);
                  setHighlightLeadField(undefined);
                }}
                currentUser={currentUser}
                isAdmin={isAdmin}
                userRole={userRole || ''}
                onUpdateLead={handleUpdateLead}
                onAddFollowUp={handleAddFollowUp}
                onUpdateFollowUp={handleUpdateFollowUp}
                availableUsers={availableUsers}
                meetingCheckIns={meetingCheckIns}
                availableTags={leadTags}
                onCreateTag={handleCreateLeadTag}
                initialActiveTab={leadModalTab}
                highlightFollowUpId={highlightFollowUpId}
                highlightField={highlightLeadField}
            />
        )}

        {isImportModalOpen && (
          <ImportLeadsModal
            onClose={() => setImportModalOpen(false)}
            onImport={handleBulkAddLeads}
          />
        )}
        {isImportResultsModalOpen && importResults && (
          <ImportResultsModal
            isOpen={isImportResultsModalOpen}
            onClose={() => { setIsImportResultsModalOpen(false); setImportResults(null); }}
            results={importResults}
          />
        )}
        
        <MobileCacheButton />
        <PWAInstallPrompt />

        {lastLoginInfo && (
          <LastLoginPopup info={lastLoginInfo} onClose={() => setLastLoginInfo(null)} />
        )}
        <KommunoLiveCalls userEmail={currentUser} onOpenLead={handleNavigateToLead} />
        {renderTimeoutModal()}
      </div>
    </SubdomainRouter>
  );
};

export default App;