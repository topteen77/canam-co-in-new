import React, { useState, useEffect, useRef } from 'react';
import type { Lead, FollowUp, FollowUpType, FollowUpStatus, LeadStatus, Contact, MeetingCheckInRecord } from '../types';
import { LEAD_STATUSES, FOLLOW_UP_TYPES, COUNTRY_OPTIONS } from '../types';
import { CountryFlag } from './CountryFlag';
import { Modal } from './Modal';
import { ContactEditModal } from './ContactEditModal';
import { SimpleDocUpload } from './SimpleDocUpload';
import { SimpleDocViewer } from './SimpleDocViewer';
import { getDocumentsByType } from '../services/documentService';
import { canPreviewDocument, downloadStoredDocument } from '../utils/documentPreview';
import MeetingRemarksIntegration from './MeetingRemarksIntegration';
import { MultiSelect } from './MultiSelect';
import { CustomDateTimePicker } from './CustomDateTimePicker';
import { SimplePagination } from './SimplePagination';
import { canMutateLead, identityMatchesUser, resolveAccountManagerEmail } from '../utils/leadPermissions';
import { leadFocusLabel, type LeadFocusField } from '../utils/leadFocus';
import apiClient from '../services/apiClient';
import { callStatusLabel } from '../utils/callStatusLabel';
import { compareFollowUpsNewestFirst, followUpEditRemainingMs, formatFollowUpEditCountdown } from '../utils/dateTime';
import { CallRecordingPlay } from './CallRecordingPlay';
import { IcpScoringModal, TRAINING_SCORE_ROWS, clampIcpScore, emptyTrainingCategoryScores } from './IcpScoringModal';
import { getLeadOwnerHistory, type LeadOwnerHistoryRow } from '../services/leadsService';
import { LostReasonPicker } from './LostReasonPicker';
import { ensureCustomLostReason, isLostLeadStatus } from '../services/lostReasonMasterService';

interface LeadDetailsModalProps {
  lead: Lead | null;
  isOpen: boolean;
  onClose: () => void;
  currentUser: string;
  isAdmin: boolean;
  userRole?: string;
  onUpdateLead?: (leadId: string, updates: Partial<Lead>) => void;
  onAddFollowUp?: (leadId: string, followUp: Omit<FollowUp, 'id'>) => void;
  onUpdateFollowUp?: (leadId: string, followUpId: string, updates: Partial<FollowUp>) => void;
  availableUsers?: Array<{ id: string, name: string, email: string, role: string }>;
  meetingCheckIns?: MeetingCheckInRecord[];
  initialActiveTab?: 'details' | 'followups' | 'history' | 'recordings';
  highlightFollowUpId?: string;
  highlightField?: string;
  availableTags?: string[];
  onCreateTag?: (tagName: string) => Promise<string>;
}

const FOLLOW_UP_STATUSES: FollowUpStatus[] = ['Planned'];

function userSelectLabel(user: { name?: string; email?: string; role?: string }): string {
  const name = String(user.name || user.email || 'User').trim();
  const role = String(user.role || '').trim();
  const email = String(user.email || '').trim();
  const base = role ? `${name} - ${role}` : name;
  if (!email || email.toLowerCase() === name.toLowerCase()) return base;
  return `${base} (${email})`;
}

// Country Interest Selector Component
export const CountryInterestSelector: React.FC<{ value: string[], onChange: (countries: string[]) => void }> = ({ value, onChange }) => {
  // 🟢 SAFE FIX: Ensure value is always an array
  const safeValue = Array.isArray(value) ? value : ['Canada'];
  const [selectedCountries, setSelectedCountries] = useState<string[]>(safeValue);

  useEffect(() => {
    setSelectedCountries(Array.isArray(value) ? value : ['Canada']);
  }, [value]);

  const handleCountryToggle = (country: string) => {
    const newSelection = selectedCountries.includes(country)
      ? selectedCountries.filter(c => c !== country)
      : [...selectedCountries, country];
    setSelectedCountries(newSelection);
    onChange(newSelection);
  };

  const handleMoveUp = (index: number) => {
    if (index === 0) return;
    const newSelection = [...selectedCountries];
    [newSelection[index - 1], newSelection[index]] = [newSelection[index], newSelection[index - 1]];
    setSelectedCountries(newSelection);
    onChange(newSelection);
  };

  const handleMoveDown = (index: number) => {
    if (index === selectedCountries.length - 1) return;
    const newSelection = [...selectedCountries];
    [newSelection[index], newSelection[index + 1]] = [newSelection[index + 1], newSelection[index]];
    setSelectedCountries(newSelection);
    onChange(newSelection);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 mb-2">
        {COUNTRY_OPTIONS.map(country => (
          <button
            key={country}
            type="button"
            onClick={() => handleCountryToggle(country)}
            className={`flex items-center gap-2 px-3 py-1 text-sm rounded-lg border-2 transition-all ${selectedCountries.includes(country)
                ? 'bg-indigo-100 border-indigo-500 text-indigo-800 font-semibold'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
          >
            <CountryFlag country={country} /> <span>{country}</span>
          </button>
        ))}
      </div>
      {selectedCountries.length > 0 && (
        <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
          <p className="text-xs font-semibold text-slate-700 mb-2">Priority Order (Highest to Lowest):</p>
          <div className="space-y-1">
            {selectedCountries.map((country, index) => (
              <div key={country} className="flex items-center gap-2 bg-white p-2 rounded border border-slate-200">
                <span className="text-sm font-semibold text-slate-600 w-6">{index + 1}.</span>
                <CountryFlag country={country} size="md" />
                <span className="flex-1 text-sm text-slate-800">{country}</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => handleMoveUp(index)}
                    disabled={index === 0}
                    className="px-2 py-1 text-xs bg-indigo-100 text-indigo-700 rounded hover:bg-indigo-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Move up (higher priority)"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveDown(index)}
                    disabled={index === selectedCountries.length - 1}
                    className="px-2 py-1 text-xs bg-indigo-100 text-indigo-700 rounded hover:bg-indigo-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Move down (lower priority)"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const newSelection = selectedCountries.filter(c => c !== country);
                      setSelectedCountries(newSelection);
                      onChange(newSelection);
                    }}
                    className="px-2 py-1 text-xs bg-red-100 text-red-700 rounded hover:bg-red-200"
                    title="Remove"
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const LeadDetailsModal: React.FC<LeadDetailsModalProps> = ({
  lead,
  isOpen,
  onClose,
  currentUser,
  isAdmin,
  userRole,
  onUpdateLead,
  onAddFollowUp,
  onUpdateFollowUp,
  availableUsers = [],
  meetingCheckIns = [],
  initialActiveTab = 'details',
  highlightFollowUpId,
  highlightField,
  availableTags = [],
  onCreateTag
}) => {
  const activeHighlightField = (highlightField || '') as LeadFocusField | '';
  const wrapField = (field: LeadFocusField, children: React.ReactNode) => (
    <div
      data-lead-field={field}
      className={
        activeHighlightField === field
          ? 'rounded-lg ring-2 ring-indigo-500 ring-offset-2 bg-indigo-50/80 p-1 -m-1 transition-shadow'
          : undefined
      }
    >
      {children}
      {activeHighlightField === field && (
        <p className="mt-1 text-[11px] font-semibold text-indigo-700">
          Showing {leadFocusLabel(field)} from Partner Leads
        </p>
      )}
    </div>
  );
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
  const [activeTab, setActiveTab] = useState<'details' | 'followups' | 'history' | 'recordings'>(initialActiveTab || 'details');
  const [ownerHistory, setOwnerHistory] = useState<LeadOwnerHistoryRow[]>([]);
  const [callRecordings, setCallRecordings] = useState<Array<{ id: string; phone_number?: string; timestamp?: string; duration?: number; outcome?: string; user_name?: string; direction?: string; recording_url?: string | null; recording_saved?: boolean; notes?: string }>>([]);
  const [recordingsLoading, setRecordingsLoading] = useState(false);
  const [isEditing, setIsEditing] = useState(true);
  const [editData, setEditData] = useState<Partial<Lead>>({});
  const [editingFollowUpId, setEditingFollowUpId] = useState<string | null>(null);
  const [editClock, setEditClock] = useState(() => Date.now());
  const [editFollowUpData, setEditFollowUpData] = useState<Partial<FollowUp>>({});
  
  // Follow-up Pagination
  const [followUpPage, setFollowUpPage] = useState(1);
  const [followUpsPerPage, setFollowUpsPerPage] = useState(5);
  
  const highlightedFollowUpRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAdmin || !isOpen || !lead?.id) return undefined;
    let cancelled = false;
    setRecordingsLoading(true);
    apiClient.get(`/call-logs/lead/${encodeURIComponent(lead.id)}`)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : [];
        setCallRecordings(rows);
      })
      .catch(() => {
        if (!cancelled) setCallRecordings([]);
      })
      .finally(() => {
        if (!cancelled) setRecordingsLoading(false);
      });
    return () => { cancelled = true; };
  }, [isAdmin, isOpen, lead?.id]);
  const [showIcpScoreModal, setShowIcpScoreModal] = useState(false);
  const [showTrainingScoreModal, setShowTrainingScoreModal] = useState(false);
  const [trainingCategoryScores, setTrainingCategoryScores] = useState(emptyTrainingCategoryScores);
  const [categoryScores, setCategoryScores] = useState<{ [key: string]: number | '' }>({
    'Business Profile': '',
    'Services Portfolio': '',
    'Online Presence': '',
    'Operational Scale': '',
    'Applicant Volume': '',
    'Team Strength': '',
    'Network Strength': '',
    'Applicant Quality': '',
    'Physical Presence': ''
  });
  const [newFollowUp, setNewFollowUp] = useState({
    type: 'Call' as FollowUpType,
    status: 'Planned' as FollowUpStatus,
    scheduledDate: (() => {
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      return `${year}-${month}-${day}T${hours}:${minutes}`;
    })(),
    notes: '',
    assignedTo: currentUser
  });
  const [newTagName, setNewTagName] = useState('');
  const [tagError, setTagError] = useState('');
  const [isCreatingTag, setIsCreatingTag] = useState(false);
  const [isAddingFollowUp, setIsAddingFollowUp] = useState(false);

  // Auto-scroll to highlighted follow-up when modal opens or highlight changes
  useEffect(() => {
    if (highlightFollowUpId && activeTab === 'followups' && highlightedFollowUpRef.current) {
      setTimeout(() => {
        highlightedFollowUpRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center'
        });
      }, 300);
    }
  }, [highlightFollowUpId, activeTab]);

  // Honor initial tab / highlighted follow-up when opening from Partner Leads links
  useEffect(() => {
    if (initialActiveTab) setActiveTab(initialActiveTab);
  }, [initialActiveTab, lead?.id]);

  useEffect(() => {
    if (highlightFollowUpId) setActiveTab('followups');
  }, [highlightFollowUpId]);

  useEffect(() => {
    if (activeHighlightField) setActiveTab('details');
  }, [activeHighlightField, lead?.id]);

  useEffect(() => {
    if (!isOpen || !activeHighlightField || activeTab !== 'details') return undefined;
    const timer = window.setTimeout(() => {
      const node = document.querySelector(`[data-lead-field="${activeHighlightField}"]`) as HTMLElement | null;
      node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [isOpen, activeHighlightField, activeTab, lead?.id]);

  useEffect(() => {
    if (!isOpen || !lead?.id) {
      setOwnerHistory([]);
      return undefined;
    }
    let cancelled = false;
    getLeadOwnerHistory(lead.id).then((rows) => {
      if (!cancelled) setOwnerHistory(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, lead?.id, lead?.accountManager, lead?.salesPerson]);

  // Default Assigned To / Scheduled by to lead Account Manager when opening a lead
  useEffect(() => {
    if (!isOpen || !lead) return;
    const amEmail = resolveAccountManagerEmail(lead.accountManager, availableUsers);
    if (!amEmail) return;
    const assignedTo = identityMatchesUser(amEmail, currentUser, availableUsers) ? currentUser : amEmail;
    setNewFollowUp((prev) => ({
      ...prev,
      assignedTo,
    }));
  }, [isOpen, lead?.id, lead?.accountManager, availableUsers, currentUser]);

  // Contact editing state
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [contactModalMode, setContactModalMode] = useState<'add' | 'edit'>('add');
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);

  // Document viewing state
  const [isDocumentViewerOpen, setIsDocumentViewerOpen] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<any>(null);
  const [selectedDocumentLabel, setSelectedDocumentLabel] = useState<string>('');

  // Document state
  const [documents, setDocuments] = useState<{ [key: string]: any }>({});
  const [loadingDocuments, setLoadingDocuments] = useState(false);

  // Update active tab when initialActiveTab prop changes
  useEffect(() => {
    setActiveTab(initialActiveTab || 'details');
  }, [initialActiveTab]);

  useEffect(() => {
    if (lead) {
      // 🟢 SAFE FIX: Ensure arrays exist before setting state
      const safeCountryInterest = Array.isArray(lead.countryInterest) ? lead.countryInterest : ['Canada'];

      setEditData({
        agencyName: lead.agencyName,
        status: lead.status,
        agentCategory: lead.agentCategory,
        accountManager: lead.accountManager,
        salesPerson: lead.salesPerson,
        tags: lead.tags || [],
        // New fields
        onboardingDate: lead.onboardingDate,
        applicants: lead.applicants,
        remarks: lead.remarks,
        lostReason: lead.lostReason || '',
        websiteLink: lead.websiteLink,
        agencyDocuments: lead.agencyDocuments,
        countryInterest: safeCountryInterest,
        icpScore: lead.icpScore,
        trainingDate: lead.trainingDate,
        trainingScore: lead.trainingScore
      });

      // Reset contact modal state when lead changes
      setIsContactModalOpen(false);
      setSelectedContact(null);

      // Load documents for this lead
      loadDocuments();
    }
  }, [lead]);

  // Load documents for the current lead
  const loadDocuments = async () => {
    if (!lead) return;

    setLoadingDocuments(true);
    try {
      const documentTypes = ['companyRegistration', 'panCard', 'gstNumber', 'mou'];
      const docs: { [key: string]: any } = {};

      // First, check if documents are in the Lead's agencyDocuments field
      if (lead.agencyDocuments) {
        documentTypes.forEach(docType => {
          const doc = (lead.agencyDocuments as any)?.[docType];
          if (doc) {
            // Convert AgencyDocument format to Document format
            docs[docType] = {
              ...doc,
              fileData: doc.url, // Use url as fileData
              uploadedAt: doc.uploadedAt || new Date().toISOString()
            };
          }
        });
      }

      // Then load from Documents collection (this will override if exists)
      const lid = effectiveLeadId();
      for (const docType of documentTypes) {
        const doc = lid ? await getDocumentsByType(lid, docType) : null;
        if (doc) {
          docs[docType] = doc;
        }
      }

      setDocuments(docs);
    } catch (error) {
      console.error('❌ Error loading documents:', error);
    } finally {
      setLoadingDocuments(false);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setEditClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!editingFollowUpId) return;
    const current = (Array.isArray(lead?.followUps) ? lead.followUps : []).find((item) => item.id === editingFollowUpId);
    if (followUpEditRemainingMs(current?.createdAt, editClock) <= 0) {
      setEditingFollowUpId(null);
      setEditFollowUpData({});
    }
  }, [editClock, editingFollowUpId, lead]);

  // Reset page when lead changes; only AM / admin open in edit mode
  useEffect(() => {
    setFollowUpPage(1);
    setIsEditing(canMutateLead(lead, { currentUser, isAdmin, users: availableUsers }));
  }, [lead, currentUser, isAdmin, availableUsers]);

  // Reset contact modal when editing mode changes
  useEffect(() => {
    if (!isEditing) {
      setIsContactModalOpen(false);
      setSelectedContact(null);
    }
  }, [isEditing]);

  if (!lead) return null;

  // 🟢 SAFE FIX: Robust Array checks for lead data
  const leadTags = Array.isArray(lead.tags) ? lead.tags : [];
  const leadFollowUps = (Array.isArray(lead.followUps) ? [...lead.followUps] : []).sort(compareFollowUpsNewestFirst);
  // Ensure country interest is always an array
  const displayCountryInterest = Array.isArray(lead.countryInterest) ? lead.countryInterest : ['Canada'];

  // Admin can always edit/assign. Others only if they are this lead's current account manager.
  const canEdit = canMutateLead(lead, { currentUser, isAdmin, users: availableUsers });

  // Stable id for API calls: prefer id, fallback firebase_id; never use literal "null" or empty
  const effectiveLeadId = (): string => {
    if (!lead) return '';
    const a = lead.id != null ? String(lead.id).trim() : '';
    const b = (lead as any).firebase_id != null ? String((lead as any).firebase_id).trim() : '';
    if (a && a !== 'null') return a;
    if (b) return b;
    return '';
  };

  const handleSaveEditedFollowUp = async () => {
    if (!canEdit || !editingFollowUpId || !onUpdateFollowUp) return;
    const savedAt = editFollowUpData.createdAt || lead?.followUps?.find((item) => item.id === editingFollowUpId)?.createdAt;
    if (followUpEditRemainingMs(savedAt) <= 0) {
      setEditingFollowUpId(null);
      setEditFollowUpData({});
      alert('The 2-minute edit window for this follow-up has ended.');
      return;
    }
    
    try {
      await onUpdateFollowUp(lead.id, editingFollowUpId, editFollowUpData);
      setEditingFollowUpId(null);
      setEditFollowUpData({});
    } catch (error) {
      console.error('Error updating follow-up:', error);
      alert('Failed to update follow-up');
    }
  };

  const handleStatusChange = (status: 'Planned' | 'Done') => {
    setEditFollowUpData(prev => ({ ...prev, status }));
  };

  const handleTypeChange = (type: FollowUp['type']) => {
    setEditFollowUpData(prev => ({ ...prev, type }));
  };

  const handleSave = async () => {
    if (!canEdit) return;
    const id = effectiveLeadId();
    if (!id) {
      alert('Lead id is missing or invalid. Cannot update.');
      return;
    }
    const nextStatus = String(editData.status || lead.status || '');
    const nextReason = String(editData.lostReason || '').trim();
    if (isLostLeadStatus(nextStatus) && !nextReason) {
      alert('Please select or enter a Lost reason.');
      return;
    }
    try {
      if (onUpdateLead) {
        const payload: Partial<Lead> = { ...editData };
        if (isLostLeadStatus(nextStatus)) {
          payload.lostReason = nextReason;
          // Persist custom Other reasons into master for next time
          const known = await ensureCustomLostReason(nextReason).catch(() => null);
          void known;
        } else if (Object.prototype.hasOwnProperty.call(editData, 'lostReason')) {
          payload.lostReason = '';
        }
        await onUpdateLead(id, payload);
        setIsEditing(false);
      } else {
        console.error('❌ onUpdateLead function not provided');
        alert('Error: Update function not available');
      }
    } catch (error: any) {
      console.error('❌ Error saving lead:', error);
      const msg = (error instanceof Error ? error.message : error?.response?.data?.error) || 'Unknown error';
      alert(`Failed to update lead: ${msg}`);
    }
  };

  const handleAddFollowUp = async () => {
    if (!canEdit) return;
    // Validate required fields
    if (!newFollowUp.scheduledDate) {
      alert('Please select a scheduled date');
      return;
    }

    if (!newFollowUp.notes.trim()) {
      alert('Please enter follow-up notes');
      return;
    }

    const id = effectiveLeadId();
    if (!id) {
      alert('Lead id is missing. Cannot add follow-up.');
      return;
    }

    setIsAddingFollowUp(true);

    if (onAddFollowUp) {
      try {
        const isMeetingType = String(newFollowUp.type || '').toLowerCase().includes('meeting');
        const amEmail = resolveAccountManagerEmail(lead?.accountManager, availableUsers);
        const scheduledBy = isMeetingType
          ? (newFollowUp.assignedTo || amEmail || currentUser)
          : (newFollowUp.assignedTo || currentUser);
        await onAddFollowUp(id, {
          type: newFollowUp.type,
          status: newFollowUp.status,
          date: newFollowUp.scheduledDate, // Map scheduledDate to date
          notes: newFollowUp.notes.trim(),
          assignedTo: scheduledBy,
          createdAt: new Date().toISOString(),
          createdBy: isMeetingType ? scheduledBy : currentUser,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser
        });

        // Reset form after successful submission
        setNewFollowUp({
          type: 'Call',
          status: 'Planned',
          scheduledDate: '',
          notes: '',
          assignedTo: resolveAccountManagerEmail(lead?.accountManager, availableUsers) || currentUser
        });

        alert('Follow-up added successfully!');
      } catch (error) {
        console.error('Error adding follow-up:', error);
        alert('Failed to add follow-up. Please try again.');
      } finally {
        setIsAddingFollowUp(false);
      }
    } else {
      setIsAddingFollowUp(false);
    }
  };

  const handleAddContact = () => {
    // Only allow adding contacts when in edit mode
    if (!isEditing) {
      return;
    }
    setContactModalMode('add');
    setSelectedContact(null);
    setIsContactModalOpen(true);
  };

  const handleEditContact = (contact: Contact) => {
    // Only allow editing contacts when in edit mode
    if (!isEditing) {
      return;
    }
    setContactModalMode('edit');
    setSelectedContact(contact);
    setIsContactModalOpen(true);
  };

  const handleSaveContact = async (contact: Contact) => {
    if (!lead || !canEdit) return;
    const id = effectiveLeadId();
    if (!id) {
      alert('Lead id is missing. Cannot update contacts.');
      return;
    }

    // 🟢 SAFE FIX: Ensure lead.contacts is an array
    const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];

    const updatedContacts = contactModalMode === 'add'
      ? [...safeContacts, contact]
      : safeContacts.map(c => c.id === contact.id ? contact : c);

    if (!onUpdateLead) return;
    try {
      await onUpdateLead(id, { contacts: updatedContacts });
      setIsContactModalOpen(false);
    } catch (err: any) {
      console.error('Failed to update contacts:', err);
      const msg = err?.message || err?.response?.data?.error || 'Failed to update contact info.';
      alert(msg);
    }
  };

  const handleTagsChange = (tags: string[]) => {
    setEditData(prev => ({
      ...prev,
      tags
    }));
  };

  const handleAddNewTag = async () => {
    if (!onCreateTag) return;
    const trimmed = newTagName.trim();
    if (!trimmed) {
      setTagError('Enter a tag name');
      return;
    }

    setIsCreatingTag(true);
    setTagError('');
    try {
      const created = await onCreateTag(trimmed);
      setEditData(prev => ({
        ...prev,
        tags: Array.from(new Set([...(prev.tags || []), created]))
      }));
      setNewTagName('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to add tag';
      setTagError(message);
    } finally {
      setIsCreatingTag(false);
    }
  };

  // Document handlers
  const handleDocumentUpload = (documentType: 'companyRegistration' | 'panCard' | 'gstNumber' | 'mou', document: any) => {
    // Update local documents state
    setDocuments(prev => ({
      ...prev,
      [documentType]: document
    }));

    // Reload documents to ensure consistency
    loadDocuments();
  };

  const handleViewDocument = (document: any, label: string) => {
    setSelectedDocument(document);
    setSelectedDocumentLabel(label);
    setIsDocumentViewerOpen(true);
  };

  const docActionBtnClass =
    'inline-flex items-center justify-center h-7 min-w-[5.5rem] px-3 text-xs font-semibold leading-none rounded border box-border transition-colors';

  const renderDocumentActions = (doc: any, label: string) => (
    <div className="flex items-center gap-2 flex-shrink-0">
      <button
        type="button"
        onClick={() => handleViewDocument(doc, label)}
        className={`${docActionBtnClass} bg-green-600 text-white border-green-600 hover:bg-green-700`}
      >
        View
      </button>
      {!canPreviewDocument(doc?.fileType, doc?.fileName) && (
        <button
          type="button"
          onClick={() => downloadStoredDocument(doc)}
          className={`${docActionBtnClass} bg-white text-green-700 border-green-600 hover:bg-green-100`}
        >
          Download
        </button>
      )}
    </div>
  );

  const formatDate = (dateString: string) => {
    try {
      if (!dateString) return 'Not set';
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return 'Invalid Date';
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (error) {
      return 'Invalid Date';
    }
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      'New': 'bg-blue-100 text-blue-800',
      'In Pipeline': 'bg-amber-100 text-amber-800',
      'ICP Qualified': 'bg-purple-100 text-purple-800',
      'Portal Deactivated': 'bg-orange-100 text-orange-800',
      'Onboarded': 'bg-green-100 text-green-800',
      'Lost': 'bg-red-100 text-red-800',
      'MOU Signature Pending': 'bg-yellow-100 text-yellow-800',
      'Agent Portal Created': 'bg-indigo-100 text-indigo-800',
      'Agent Portal Reactivated': 'bg-teal-100 text-teal-800',
      'Not qualified': 'bg-slate-100 text-slate-800',
      'Inquiry by mistake': 'bg-gray-100 text-gray-800',
      'Training schedule': 'bg-cyan-100 text-cyan-800',
      'Lost post onboarding': 'bg-rose-100 text-rose-800',
      'Mismatched expectations': 'bg-fuchsia-100 text-fuchsia-800'
    };
    return colors[status] || 'bg-gray-100 text-gray-800';
  };

  const getFollowUpStatusColor = (status: FollowUpStatus) => {
    const colors: Record<string, string> = {
      'Planned': 'bg-blue-100 text-blue-800',
      'Done': 'bg-green-100 text-green-800'
    };
    return colors[status] || 'bg-gray-100 text-gray-800';
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Lead Details: ${lead.agencyName}`} maxWidth="max-w-6xl" noPadding>
      <div className="sticky top-0 z-20 bg-white border-b border-slate-200 shadow-[0_8px_16px_-8px_rgba(15,23,42,0.18)]">
        <div className="app-chip-row flex px-3 pt-0 pb-2 sm:hidden">
          {[
            { id: 'details', label: 'Lead Details', tone: '' },
            { id: 'followups', label: 'Follow-ups', tone: 'app-chip--yellow' },
            { id: 'history', label: 'History', tone: 'app-chip--indigo' },
            ...(isAdmin ? [{ id: 'recordings', label: 'Calls', tone: 'app-chip--indigo' }] : []),
          ].map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id as any)} className={`app-chip ${tab.tone} ${activeTab === tab.id ? 'app-chip--active' : ''}`}>{tab.label}</button>
          ))}
        </div>
        <div className="hidden sm:flex overflow-x-auto px-4 pt-0 gap-1">
          {[
            { id: 'details', label: '📋 Lead Details' },
            { id: 'followups', label: '📞 Follow-ups' },
            { id: 'history', label: '📊 History' },
            ...(isAdmin ? [{ id: 'recordings', label: '🎧 Calls' }] : []),
          ].map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id as any)} className={`px-4 py-2 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${activeTab === tab.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'}`}>{tab.label}</button>
          ))}
        </div>

        {activeTab === 'details' && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-3 sm:px-5 py-3 bg-slate-50 border-t border-slate-100">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-800 truncate">
                🏢 {lead.agencyName}
              </h2>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span className={`px-2 py-0.5 rounded-md text-xs font-bold ${getStatusColor(lead.status)}`}>
                  {lead.status}
                </span>
                <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-purple-100 text-purple-800">
                  ⭐ {lead.agentCategory}
                </span>
                {!canEdit && (
                  <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-amber-100 text-amber-800">
                    View only
                  </span>
                )}
              </div>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2 flex-shrink-0">
                {isEditing && (
                  <button
                    onClick={handleSave}
                    className="inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shadow-sm transition-colors"
                  >
                    Save Changes
                  </button>
                )}
                <button
                  onClick={() => setIsEditing(!isEditing)}
                  className={`inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white rounded-lg shadow-sm transition-colors ${
                    isEditing
                      ? 'bg-slate-600 hover:bg-slate-700'
                      : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {isEditing ? 'Cancel Edit' : 'Edit Lead'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="w-full bg-gradient-to-br from-blue-50 to-indigo-50 px-3 sm:px-4 pt-2 pb-3 sm:pb-4">
        {/* Lead Details Tab */}
        {activeTab === 'details' && (
          <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div className="space-y-4">
{/* Basic Information */}
              <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                  📋 Basic Information
                </h3>
                <div className="space-y-3">
                  {wrapField('agencyName', (
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">🏢 Agency Name</label>
                    {isEditing ? (
                      <input
                        type="text"
                        value={editData.agencyName || ''}
                        onChange={(e) => setEditData(prev => ({ ...prev, agencyName: e.target.value }))}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      />
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.agencyName}</p>
                    )}
                  </div>
                  ))}

                  {wrapField('status', (
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">📊 Status</label>
                    {isEditing ? (
                      <select
                        value={editData.status || lead.status}
                        onChange={(e) => {
                          const status = e.target.value as LeadStatus;
                          setEditData((prev) => ({
                            ...prev,
                            status,
                            lostReason: isLostLeadStatus(status) ? (prev.lostReason || lead.lostReason || '') : '',
                          }));
                        }}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      >
                        {LEAD_STATUSES.map(status => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.status}</p>
                    )}
                  </div>
                  ))}

                  {isLostLeadStatus(isEditing ? (editData.status || lead.status) : lead.status) && (
                    isEditing ? (
                      <LostReasonPicker
                        value={editData.lostReason || ''}
                        onChange={(lostReason) => setEditData((prev) => ({ ...prev, lostReason }))}
                      />
                    ) : (
                      <div>
                        <label className="block text-sm font-bold text-slate-800 mb-1">❗ Lost reason</label>
                        <p className="text-sm text-slate-900 bg-rose-50 p-2 rounded-lg border border-rose-200">
                          {lead.lostReason?.trim() || 'No reason recorded'}
                        </p>
                      </div>
                    )
                  )}
                </div>
              </div>

<div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">⭐ Agent Category</label>
                    {isEditing ? (
                      <select
                        value={editData.agentCategory || lead.agentCategory}
                        onChange={(e) => setEditData(prev => ({ ...prev, agentCategory: e.target.value as any }))}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      >
                        <option value="Beginner">Beginner</option>
                        <option value="Bronze">Bronze</option>
                        <option value="Silver">Silver</option>
                        <option value="Gold">Gold</option>
                        <option value="Diamond">Diamond</option>
                        <option value="Platinum">Platinum</option>
                      </select>
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.agentCategory}</p>
                    )}
                  </div>
                </div>
              </div>


{/* Contact Information */}
            {wrapField(
              activeHighlightField === 'phone'
                ? 'phone'
                : activeHighlightField === 'city'
                  ? 'city'
                  : 'contact',
              (
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                📞 Contact Information
              </h3>
              <div className="grid grid-cols-1 gap-3">
                {/* 🟢 SAFE FIX: Ensure lead.contacts is an array */}
                {(Array.isArray(lead.contacts) ? lead.contacts : []).map((contact, index) => (
                  <div key={index} className="bg-gradient-to-br from-blue-50 to-indigo-50 p-3 rounded-lg border border-blue-200">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <p className={`inline-flex mb-1 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide rounded-full ${
                          index === 0
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}>
                          {index === 0 ? 'Primary contact' : index === 1 ? 'Secondary contact' : `Contact ${index + 1}`}
                        </p>
                        <h4 className="text-sm font-bold text-slate-800">{contact.name}</h4>
                        {contact.role && contact.role !== 'POC' && (
                          <p className="text-xs font-medium text-indigo-700">{contact.role}</p>
                        )}
                      </div>
                      {isEditing && (
                        <button
                          onClick={() => handleEditContact(contact)}
                          className="inline-flex items-center justify-center h-7 px-2.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm transition-colors"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    <div className="space-y-2 text-sm text-slate-700">
                      <p
                        data-lead-field={index === 0 ? 'phone' : undefined}
                        className={`flex items-center gap-2 ${activeHighlightField === 'phone' && index === 0 ? 'font-semibold text-indigo-800' : ''}`}
                      >
                        📞 {contact.phone || '—'}
                      </p>
                      <p className="flex items-center gap-2">📧 {contact.email}</p>
                      <p
                        data-lead-field={index === 0 ? 'city' : undefined}
                        className={`flex items-center gap-2 ${activeHighlightField === 'city' && index === 0 ? 'font-semibold text-indigo-800' : ''}`}
                      >
                        📍 {[contact.address, contact.city, contact.state, contact.country].map((part) => String(part || '').trim()).filter(Boolean).join(', ') || '—'}
                      </p>

                      {/* Alternate Contact Details - Always show section */}
                      <div className="mt-3 pt-2 border-t border-blue-200">
                        <h5 className="text-xs font-bold text-slate-600 mb-2">🔄 Alternate Contact Details</h5>
                        <div className="space-y-1">
                          {contact.alternateMobile && contact.alternateMobile.trim() ? (
                            <p className="flex items-center gap-2 text-xs">📱 Alt Mobile: {contact.alternateMobile}</p>
                          ) : (
                            <p className="flex items-center gap-2 text-xs text-slate-500">📱 Alt Mobile: Not provided</p>
                          )}
                          {contact.pocName && contact.pocName.trim() ? (
                            <p className="flex items-center gap-2 text-xs">👤 POC Name: {contact.pocName}</p>
                          ) : (
                            <p className="flex items-center gap-2 text-xs text-slate-500">👤 POC Name: Not provided</p>
                          )}
                          {contact.pocDesignation && contact.pocDesignation.trim() ? (
                            <p className="flex items-center gap-2 text-xs">💼 POC Designation: {contact.pocDesignation}</p>
                          ) : (
                            <p className="flex items-center gap-2 text-xs text-slate-500">💼 POC Designation: Not provided</p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add/Edit Contact Button */}
              {isEditing && (
                <div className="mt-4 flex justify-end">
                  <button
                    onClick={handleAddContact}
                    className="inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shadow-sm transition-colors"
                  >
                    Add Contact
                  </button>
                </div>
              )}
            </div>
            ))}

{/* Assignment Information */}
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                👥 Assignment
              </h3>
              <div className="space-y-3">
                {wrapField('accountManager', (
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">👤 Account Manager</label>
                  {isEditing ? (
                    <select
                      value={editData.accountManager || lead.accountManager}
                      onChange={(e) => setEditData(prev => ({ ...prev, accountManager: e.target.value }))}
                      className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                    >
                      <option value="">Select Account Manager</option>
                      <option value={currentUser}>
                        Me ({getUserDisplayName(currentUser)}) - Current User ({currentUser})
                      </option>
                      {availableUsers.filter(user => user.role === 'Account Manager' || user.role === 'Admin' || user.role === 'SubAdmin').map((user, idx) => (
                        <option key={user.id ?? user.email ?? `am-${idx}`} value={user.email}>{userSelectLabel(user)}</option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.accountManager ? formatPersonWithEmail(lead.accountManager) : 'Not assigned'}</p>
                  )}
                </div>
                ))}

                {wrapField('salesPerson', (
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">💼 Sales Person</label>
                  {isEditing ? (
                    <select
                      value={editData.salesPerson || lead.salesPerson}
                      onChange={(e) => setEditData(prev => ({ ...prev, salesPerson: e.target.value }))}
                      className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                    >
                      <option value="">Select Sales Person</option>
                      <option value={currentUser}>
                        Me ({getUserDisplayName(currentUser)}) - Current User ({currentUser})
                      </option>
                      {availableUsers.filter(user => user.role === 'Sales' || user.role === 'Admin' || user.role === 'SubAdmin').map((user, idx) => (
                        <option key={user.id ?? user.email ?? `sp-${idx}`} value={user.email}>{userSelectLabel(user)}</option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.salesPerson ? getUserDisplayName(lead.salesPerson) : 'Not assigned'}</p>
                  )}
                </div>
                ))}

                {wrapField('createdBy', (
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">✍️ Created By</label>
                  <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{getUserDisplayName(lead.createdBy)}</p>
                </div>
                ))}

                {wrapField('createdAt', (
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">📅 Created At</label>
                  <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{formatDate(lead.createdAt)}</p>
                </div>
                ))}
              </div>
            </div>
            </div>
            <div className="lg:col-span-2 space-y-4">
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                🏷️ Tags
              </h3>
              {isEditing ? (
                <>
                  <MultiSelect
                    options={(availableTags || []).map(tag => ({ value: tag, label: tag }))}
                    selectedValues={(editData.tags as string[]) || []}
                    onChange={handleTagsChange}
                    placeholder="Select tags"
                    className="text-sm"
                  />
                  {isAdmin && onCreateTag && (
                    <div className="mt-2 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={newTagName}
                        onChange={(e) => {
                          setNewTagName(e.target.value);
                          if (tagError) setTagError('');
                        }}
                        placeholder="Add new tag"
                        className="flex-1 px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={handleAddNewTag}
                        disabled={isCreatingTag}
                        className={`inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white rounded-lg shadow-sm transition-colors ${isCreatingTag
                            ? 'bg-slate-400 cursor-not-allowed'
                            : 'bg-indigo-600 hover:bg-indigo-700'
                          }`}
                      >
                        {isCreatingTag ? 'Adding…' : 'Add Tag'}
                      </button>
                    </div>
                  )}
                  {tagError && (
                    <p className="mt-1 text-xs font-medium text-red-600 bg-red-50 p-1 rounded">
                      ⚠️ {tagError}
                    </p>
                  )}
                  {((editData.tags as string[]) || []).length > 0 ? (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {(editData.tags as string[]).map(tag => (
                        <span
                          key={tag}
                          className="px-2 py-1 text-xs font-medium bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-full"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">No tags selected yet.</p>
                  )}
                </>
              ) : (
                <>
                  {leadTags.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {leadTags.map(tag => (
                        <span key={tag} className="px-3 py-1 bg-gradient-to-r from-indigo-100 to-blue-100 text-indigo-800 rounded-lg text-sm font-medium border border-indigo-200">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No tags assigned.</p>
                  )}
                </>
              )}
            </div>

            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                🌍 Country Interest (Highest to Lowest)
              </h3>
                  <div>
                    {isEditing ? (
                      <CountryInterestSelector
                        value={editData.countryInterest || displayCountryInterest}
                        onChange={(countries) => setEditData(prev => ({ ...prev, countryInterest: countries }))}
                      />
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {displayCountryInterest.map((country, idx) => {
                          return (
                            <span key={idx} className="flex items-center gap-1 px-2 py-1 bg-indigo-50 border border-indigo-100 rounded text-sm" title={country}>
                              <CountryFlag country={country} />
                              <span className="text-xs font-medium text-indigo-700">{country}</span>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
            </div>

{/* Additional Information */}
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                📈 Additional Information
              </h3>
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {wrapField('onboardingDate', (
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">📅 Date of Onboarding</label>
                    {isEditing ? (
                      <input
                        type="date"
                        value={editData.onboardingDate || lead.onboardingDate || ''}
                        onChange={(e) => setEditData(prev => ({ ...prev, onboardingDate: e.target.value }))}
                        className="block w-full h-9 px-3 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      />
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">
                        {formatDate(lead.onboardingDate)}
                      </p>
                    )}
                  </div>
                  ))}

                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">👥 Potential Students Count (One Month)</label>
                    {isEditing ? (
                      <input
                        type="number"
                        value={editData.applicants || lead.applicants || ''}
                        onChange={(e) => setEditData(prev => ({ ...prev, applicants: e.target.value }))}
                        className="block w-full h-9 px-3 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800 placeholder-slate-400"
                        placeholder="25"
                        min="0"
                      />
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">{lead.applicants || 'Not set'}</p>
                    )}
                  </div>
                  {wrapField('icpScore', (
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1 flex items-center gap-2">
                      <span>🎯</span> ICP Score (0-10)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={isEditing 
                          ? (editData.icpScore !== undefined ? editData.icpScore : (lead.icpScore !== undefined ? lead.icpScore : ''))
                          : (lead.icpScore !== undefined ? lead.icpScore : '')
                        }
                        readOnly
                        placeholder="0-10"
                        className="block w-24 sm:w-28 h-9 px-3 text-sm border-2 border-slate-300 rounded-lg bg-slate-50 font-semibold text-slate-700 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowIcpScoreModal(true)}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm transition-colors"
                      >
                        <span aria-hidden="true">📊</span>
                        <span>View Scoring</span>
                      </button>
                    </div>
                  </div>
                  ))}
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">Training Date</label>
                    {isEditing ? (
                      <input
                        type="date"
                        value={editData.trainingDate || lead.trainingDate || ''}
                        onChange={(e) => setEditData(prev => ({ ...prev, trainingDate: e.target.value }))}
                        className="block w-full h-9 px-3 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      />
                    ) : (
                      <p className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">
                        {formatDate(lead.trainingDate)}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1 flex items-center gap-2">
                      <span>🎓</span> Training Score (0-10)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={isEditing
                          ? (editData.trainingScore !== undefined ? editData.trainingScore : (lead.trainingScore !== undefined ? lead.trainingScore : ''))
                          : (lead.trainingScore !== undefined ? lead.trainingScore : '')
                        }
                        readOnly
                        placeholder="0-10"
                        className="block w-24 sm:w-28 h-9 px-3 text-sm border-2 border-slate-300 rounded-lg bg-slate-50 font-semibold text-slate-700 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTrainingScoreModal(true)}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm transition-colors"
                      >
                        <span aria-hidden="true">📊</span>
                        <span>View Scoring</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">🌐 Website / Social Media Page Link</label>
                  {isEditing ? (
                    <input
                      type="url"
                      value={editData.websiteLink || lead.websiteLink || ''}
                      onChange={(e) => setEditData(prev => ({ ...prev, websiteLink: e.target.value }))}
                      className="block w-full h-9 px-3 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800 placeholder-slate-400"
                      placeholder="https://www.example.com or social media profile URL"
                    />
                  ) : (
                    <div className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border">
                      {lead.websiteLink && lead.websiteLink.trim() ? (
                        <a
                          href={lead.websiteLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 hover:text-indigo-800 hover:underline"
                        >
                          {lead.websiteLink}
                        </a>
                      ) : (
                        <span className="text-slate-500 italic">No website/social media link provided</span>
                      )}
                    </div>
                  )}
                </div>

                {wrapField('remarks', (
                <div>
                  <label className="block text-sm font-bold text-slate-800 mb-1">📝 Remarks</label>
                  {isEditing ? (
                    <textarea
                      value={editData.remarks || lead.remarks || ''}
                      onChange={(e) => setEditData(prev => ({ ...prev, remarks: e.target.value }))}
                      rows={3}
                      className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800 placeholder-slate-400"
                      placeholder="Additional notes, comments, or special requirements..."
                    />
                  ) : (
                    <div className="text-sm text-slate-900 bg-slate-50 p-2 rounded-lg border min-h-[60px]">
                      {lead.remarks && lead.remarks.trim() ? (
                        <div className="whitespace-pre-wrap">{lead.remarks}</div>
                      ) : (
                        <span className="text-slate-500 italic">No remarks available</span>
                      )}
                    </div>
                  )}
                </div>
                ))}
              </div>
            </div>

{/* Agency Documents & MOU */}
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <h3 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">
                📄 Agency Documents & MOU
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Company Registration */}
                <div>
                  {isEditing ? (
                    <SimpleDocUpload
                      leadId={effectiveLeadId()}
                      documentType="companyRegistration"
                      documentLabel="Company Registration Proof"
                      currentDocument={documents.companyRegistration}
                      onUploadComplete={(doc) => handleDocumentUpload('companyRegistration', doc)}
                      currentUser={currentUser}
                    />
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700">Company Registration Proof</label>
                      {loadingDocuments ? (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          Loading documents...
                        </div>
                      ) : documents.companyRegistration ? (
                        <div className="flex items-center justify-between gap-2 p-3 bg-green-50 border border-green-200 rounded-lg text-sm">
                          <div className="flex items-center gap-2">
                            <span className="text-green-700">📄</span>
                            <span className="text-green-800 font-medium truncate">{documents.companyRegistration.fileName}</span>
                          </div>
                          {renderDocumentActions(documents.companyRegistration, 'Company Registration Proof')}
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          No document uploaded
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* PAN Card */}
                <div>
                  {isEditing ? (
                    <SimpleDocUpload
                      leadId={effectiveLeadId()}
                      documentType="panCard"
                      documentLabel="PAN CARD"
                      currentDocument={documents.panCard}
                      onUploadComplete={(doc) => handleDocumentUpload('panCard', doc)}
                      currentUser={currentUser}
                    />
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700">PAN CARD</label>
                      {loadingDocuments ? (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          Loading documents...
                        </div>
                      ) : documents.panCard ? (
                        <div className="flex items-center justify-between gap-2 p-3 bg-green-50 border border-green-200 rounded-lg text-sm">
                          <div className="flex items-center gap-2">
                            <span className="text-green-700">📄</span>
                            <span className="text-green-800 font-medium truncate">{documents.panCard.fileName}</span>
                          </div>
                          {renderDocumentActions(documents.panCard, 'PAN CARD')}
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          No document uploaded
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* GST Number */}
                <div>
                  {isEditing ? (
                    <SimpleDocUpload
                      leadId={effectiveLeadId()}
                      documentType="gstNumber"
                      documentLabel="GST NUMBER"
                      currentDocument={documents.gstNumber}
                      onUploadComplete={(doc) => handleDocumentUpload('gstNumber', doc)}
                      currentUser={currentUser}
                    />
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700">GST NUMBER</label>
                      {loadingDocuments ? (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          Loading documents...
                        </div>
                      ) : documents.gstNumber ? (
                        <div className="flex items-center justify-between gap-2 p-3 bg-green-50 border border-green-200 rounded-lg text-sm">
                          <div className="flex items-center gap-2">
                            <span className="text-green-700">📄</span>
                            <span className="text-green-800 font-medium truncate">{documents.gstNumber.fileName}</span>
                          </div>
                          {renderDocumentActions(documents.gstNumber, 'GST NUMBER')}
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          No document uploaded
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* MOU */}
                <div>
                  {isEditing ? (
                    <SimpleDocUpload
                      leadId={effectiveLeadId()}
                      documentType="mou"
                      documentLabel="MOU"
                      currentDocument={documents.mou}
                      onUploadComplete={(doc) => handleDocumentUpload('mou', doc)}
                      currentUser={currentUser}
                    />
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700">MOU</label>
                      {loadingDocuments ? (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          Loading documents...
                        </div>
                      ) : documents.mou ? (
                        <div className="flex items-center justify-between gap-2 p-3 bg-green-50 border border-green-200 rounded-lg text-sm">
                          <div className="flex items-center gap-2">
                            <span className="text-green-700">📄</span>
                            <span className="text-green-800 font-medium truncate">{documents.mou.fileName}</span>
                          </div>
                          {renderDocumentActions(documents.mou, 'MOU')}
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500 italic">
                          No document uploaded
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
            </div>
          </div>
{/* Save Button */}
            {isEditing && (
              <div className="flex justify-end pt-4">
                <button
                  onClick={handleSave}
                  className="inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shadow-sm transition-colors"
                >
                  Save Changes
                </button>
              </div>
            )}
          </>
        )}

        {/* Follow-ups Tab */}
        {activeTab === 'followups' && (
          <div className="space-y-4">
            <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">📞 Follow-ups</h3>
                {canEdit && (
                  <button
                    onClick={() => setActiveTab('followups')}
                    className="inline-flex items-center justify-center h-9 px-4 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm transition-colors"
                  >
                    Add Follow-up
                  </button>
                )}
              </div>
            </div>

            {/* Add New Follow-up Form */}
            {canEdit && (
              <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
                <h4 className="text-lg font-bold text-slate-800 mb-3 flex items-center gap-2">➕ Add New Follow-up</h4>
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">📋 Type</label>
                      <select
                        value={newFollowUp.type}
                        onChange={(e) => {
                          const nextType = e.target.value as FollowUpType;
                          const isMeetingType = String(nextType || '').toLowerCase().includes('meeting');
                          const amEmail = resolveAccountManagerEmail(lead?.accountManager, availableUsers);
                          setNewFollowUp((prev) => ({
                            ...prev,
                            type: nextType,
                            assignedTo: isMeetingType
                              ? (amEmail || prev.assignedTo || currentUser)
                              : prev.assignedTo,
                          }));
                        }}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      >
                        {FOLLOW_UP_TYPES.map(type => (
                          <option key={type} value={type}>{type}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">📊 Status</label>
                      <select
                        value={newFollowUp.status}
                        onChange={(e) => setNewFollowUp(prev => ({ ...prev, status: e.target.value as FollowUpStatus }))}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      >
                        {FOLLOW_UP_STATUSES.map(status => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-1 gap-1">
                      <CustomDateTimePicker
                        label="Scheduled Date & Time"
                        value={newFollowUp.scheduledDate}
                        onChange={(val) => setNewFollowUp(prev => ({ ...prev, scheduledDate: val }))}
                        min={(() => {
                          const now = new Date();
                          const year = now.getFullYear();
                          const month = String(now.getMonth() + 1).padStart(2, '0');
                          const day = String(now.getDate()).padStart(2, '0');
                          const hours = String(now.getHours()).padStart(2, '0');
                          const minutes = String(now.getMinutes()).padStart(2, '0');
                          return `${year}-${month}-${day}T${hours}:${minutes}`;
                        })()}
                        required
                      />
                      <p className="text-[10px] text-slate-500 mt-1 italic">
                        * Firefox Friendly Picker
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">
                        {String(newFollowUp.type || '').toLowerCase().includes('meeting')
                          ? '👤 Account Manager / Scheduled by'
                          : '👤 Assigned To'}
                      </label>
                      <select
                        value={newFollowUp.assignedTo}
                        onChange={(e) => setNewFollowUp(prev => ({ ...prev, assignedTo: e.target.value }))}
                        className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800"
                      >
                        {availableUsers.map((user, idx) => (
                          <option key={user.id ?? user.email ?? `user-${idx}`} value={user.email}>{userSelectLabel(user)}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-slate-800 mb-1">📝 Notes</label>
                    <textarea
                      value={newFollowUp.notes}
                      onChange={(e) => setNewFollowUp(prev => ({ ...prev, notes: e.target.value }))}
                      rows={3}
                      className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg shadow-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 bg-white text-slate-800 placeholder-slate-400"
                      placeholder="Enter follow-up notes..."
                    />
                  </div>

                  <div className="flex justify-end pt-3">
                    <button
                      onClick={handleAddFollowUp}
                      disabled={isAddingFollowUp}
                      className={`px-6 py-2 text-sm font-bold text-white rounded-lg border-2 shadow-lg transition-all transform hover:scale-105 flex items-center justify-center min-w-[150px] ${
                        isAddingFollowUp 
                          ? 'bg-indigo-400 border-indigo-400 cursor-not-allowed opacity-70' 
                          : 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 border-indigo-600'
                      }`}
                    >
                      {isAddingFollowUp ? (
                        <>
                          <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                          </svg>
                          Adding...
                        </>
                      ) : (
                        '✅ Add Follow-up'
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Follow-ups List */}
            <div className="space-y-4">
              {leadFollowUps.length > 0 ? (
                <>
                  {/* Pagination Controls - TOP (Removed, using bottom SimplePagination) */}

                  {leadFollowUps
                    .slice((followUpPage - 1) * followUpsPerPage, followUpPage * followUpsPerPage)
                    .map((followUp, index) => {
                  const isHighlighted = highlightFollowUpId && followUp.id === highlightFollowUpId;
                  const isEditingThis = editingFollowUpId === followUp.id;
                  const editRemainingMs = followUpEditRemainingMs(followUp.createdAt, editClock);
                  const canEditThisFollowUp = canEdit && editRemainingMs > 0;
                  return (
                    <div
                      key={followUp.id || index}
                      ref={isHighlighted ? highlightedFollowUpRef : null}
                      className={`border rounded-lg p-4 transition-all duration-300 ${isHighlighted
                          ? 'bg-yellow-50 border-yellow-400 shadow-lg ring-2 ring-yellow-300'
                          : 'bg-white border-slate-200'
                        }`}
                    >
                      <div className="flex justify-between items-start">
                        <div className="flex-1">
                          <div className="flex items-center gap-3 mb-2">
                            <span className="font-medium text-slate-800">{followUp.type}</span>
                            <span className={`px-2 py-1 rounded-full text-xs font-medium ${getFollowUpStatusColor(followUp.status)}`}>
                              {followUp.status}
                            </span>
                            {isHighlighted && (
                              <span className="px-2 py-1 rounded-full text-xs font-medium bg-yellow-200 text-yellow-800 border border-yellow-300">
                                📍 Selected
                              </span>
                            )}
                          </div>
                          {isEditingThis ? (
                            <div className="space-y-4 mt-3 bg-slate-50 p-4 rounded-lg border border-indigo-100 shadow-inner">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Follow-up Type</label>
                                  <select
                                    value={editFollowUpData.type || 'Call'}
                                    onChange={(e) => handleTypeChange(e.target.value as FollowUp['type'])}
                                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                                  >
                                    <option value="Call">📞 Call</option>
                                    <option value="Email">📧 Email</option>
                                    <option value="Meeting">🤝 Meeting</option>
                                    <option value="WhatsApp">💬 WhatsApp</option>
                                    <option value="Other">📝 Other</option>
                                  </select>
                                </div>
                                <div className="space-y-2">
                                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Status</label>
                                  <select
                                    value={editFollowUpData.status || 'Planned'}
                                    onChange={(e) => handleStatusChange(e.target.value as 'Planned' | 'Done')}
                                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                                  >
                                    <option value="Planned">⏳ Planned</option>
                                    <option value="Done">✅ Done</option>
                                  </select>
                                </div>
                              </div>

                              <div className="space-y-2">
                                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Scheduled Date & Time</label>
                                <CustomDateTimePicker
                                  value={editFollowUpData.date || ''}
                                  onChange={(date) => setEditFollowUpData({ ...editFollowUpData, date })}
                                />
                              </div>

                              <div className="space-y-2">
                                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Notes</label>
                                <textarea
                                  value={editFollowUpData.notes || ''}
                                  onChange={(e) => setEditFollowUpData({ ...editFollowUpData, notes: e.target.value })}
                                  placeholder="What was discussed or what's planned?"
                                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none min-h-[80px]"
                                />
                              </div>

                              {(isAdmin || canEdit) && (
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                  <div className="space-y-2">
                                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Assigned to</label>
                                    <select
                                      value={editFollowUpData.assignedTo || ''}
                                      onChange={(e) => setEditFollowUpData({ ...editFollowUpData, assignedTo: e.target.value || undefined })}
                                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                                    >
                                      <option value="">Select user</option>
                                      {(Array.isArray(availableUsers) ? availableUsers : []).map((user) => (
                                        <option key={user.email || user.id} value={user.email}>{userSelectLabel(user)}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="space-y-2">
                                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Created by</label>
                                    <select
                                      value={editFollowUpData.createdBy || ''}
                                      onChange={(e) => setEditFollowUpData({ ...editFollowUpData, createdBy: e.target.value || undefined })}
                                      disabled={!isAdmin}
                                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none disabled:bg-slate-100"
                                    >
                                      <option value="">Select user</option>
                                      <option value="System">System</option>
                                      {(Array.isArray(availableUsers) ? availableUsers : []).map((user) => (
                                        <option key={`created-${user.email || user.id}`} value={user.email}>{user.name || user.email}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="space-y-2">
                                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">Created date & time</label>
                                    <CustomDateTimePicker
                                      value={editFollowUpData.createdAt || ''}
                                      onChange={(date) => setEditFollowUpData({ ...editFollowUpData, createdAt: date })}
                                      disabled={!isAdmin}
                                    />
                                  </div>
                                </div>
                              )}

                              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                                <button
                                  onClick={() => {
                                    setEditingFollowUpId(null);
                                    setEditFollowUpData({});
                                  }}
                                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={handleSaveEditedFollowUp}
                                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-md transition-all active:scale-95"
                                >
                                  Update Follow-up
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className="text-sm text-slate-600 mb-2">{followUp.notes}</p>
                              <div className="text-xs text-slate-500 space-y-1">
                                <p>
                                  📅 Scheduled: <span className={new Date(followUp.date) < new Date() && followUp.status === 'Planned' ? 'text-red-600 font-semibold' : ''}>{formatDate(followUp.date)}</span>
                                </p>
                                <p>👤 Assigned to: {formatPersonWithEmail(followUp.assignedTo || lead.accountManager)}</p>
                                <p>📝 Created by: {followUp.createdBy ? getUserDisplayName(followUp.createdBy) : '—'}</p>
                                <p>
                                  🕒 Created: {followUp.createdAt ? formatDate(followUp.createdAt) : '—'}
                                </p>
                                {followUp.backfilledByScript && (
                                  <p className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                    Backfilled by system script
                                    {Array.isArray(followUp.backfilledFields) && followUp.backfilledFields.length > 0
                                      ? ` (${followUp.backfilledFields.join(', ')})`
                                      : ''}
                                  </p>
                                )}
                                {followUp.manuallyFixedBy && (
                                  <p className="text-[11px] text-emerald-700">
                                    Manually fixed by {getUserDisplayName(followUp.manuallyFixedBy)}
                                    {followUp.manuallyFixedAt ? ` · ${formatDate(followUp.manuallyFixedAt)}` : ''}
                                  </p>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        {canEditThisFollowUp && !isEditingThis && (
                          <div className="flex flex-col items-end gap-1 ml-4">
                            <button
                              onClick={() => {
                                setEditingFollowUpId(followUp.id);
                                setEditFollowUpData({
                                  ...followUp,
                                  assignedTo: followUp.assignedTo || lead.accountManager || '',
                                });
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-indigo-600 bg-indigo-50 rounded-lg hover:bg-indigo-100 border border-indigo-200"
                              title="Edit is available for 2 minutes after this follow-up is saved"
                            >
                              ✏️ Edit {formatFollowUpEditCountdown(editRemainingMs)}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    );
                  })}

                  {/* Pagination Controls - BOTTOM */}
                  {leadFollowUps.length > 0 && (
                    <div className="mt-4">
                      <SimplePagination
                        currentPage={followUpPage}
                        totalPages={Math.ceil(leadFollowUps.length / followUpsPerPage)}
                        totalItems={leadFollowUps.length}
                        itemsPerPage={followUpsPerPage}
                        onPageChange={setFollowUpPage}
                        onItemsPerPageChange={setFollowUpsPerPage}
                        pageSizeOptions={[5, 10, 25, 50, 100]}
                        startIndex={(followUpPage - 1) * followUpsPerPage}
                        endIndex={Math.min(followUpPage * followUpsPerPage, leadFollowUps.length)}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="text-center py-8 text-slate-500">
                  <p>No follow-ups yet. Add one above to get started.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'recordings' && isAdmin && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-800">Calls and recordings</h3>
            <p className="text-sm text-slate-500">Admin only. Each call shows whether the agent or the customer did not pick up. A recording plays when Kommuno saved one.</p>
            {recordingsLoading ? (
              <p className="text-sm text-slate-500">Loading calls…</p>
            ) : callRecordings.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-slate-500">
                No calls for this lead yet.
              </div>
            ) : (
              <div className="space-y-3">
                {callRecordings.map((call) => (
                  <div key={call.id} className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{callStatusLabel(call.outcome)}</p>
                        <p className="text-sm text-slate-700">{call.phone_number || 'Unknown number'}</p>
                        <p className="text-xs text-slate-500">
                          {[call.direction, call.user_name, call.timestamp ? new Date(call.timestamp).toLocaleString() : ''].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      {(call.recording_url || call.recording_saved) && (
                        <CallRecordingPlay id={call.id} available={Boolean(call.recording_saved)} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* History Tab */}
        {activeTab === 'history' && (
          <div className="space-y-6">
            <h3 className="text-lg font-semibold text-blue-800">Activity History</h3>
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                  <div>
                    <p className="font-medium text-slate-800">Lead Created</p>
                    <p className="text-sm text-slate-600">Created by {getUserDisplayName(lead.createdBy)}</p>
                    <p className="text-xs text-slate-500">{formatDate(lead.createdAt)}</p>
                  </div>
                </div>
              </div>

              {ownerHistory.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-slate-700">Owner change history</h4>
                  {ownerHistory.map((row) => {
                    const label = row.fieldName === 'salesPerson' ? 'Sales Person' : 'Account Manager';
                    const fromLabel = row.fromValue ? getUserDisplayName(row.fromValue) : 'Unassigned';
                    const toLabel = row.toValue ? getUserDisplayName(row.toValue) : 'Unassigned';
                    return (
                      <div key={row.id} className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                        <div className="flex items-center gap-3">
                          <div className="w-2 h-2 bg-amber-500 rounded-full"></div>
                          <div>
                            <p className="font-medium text-slate-800">{label} changed</p>
                            <p className="text-sm text-slate-700">
                              {fromLabel} → {toLabel}
                            </p>
                            <p className="text-xs text-slate-500">
                              By {getUserDisplayName(row.changedBy)} · {formatDate(row.createdAt)}
                              {row.createdAt ? ` · ${new Date(row.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {leadFollowUps.map((followUp, index) => {
                const followUpOverdue =
                  new Date(followUp.date) < new Date() && followUp.status === 'Planned';
                return (
                <div key={index} className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="flex items-start gap-3">
                    <div className="w-2 h-2 mt-2 bg-blue-500 rounded-full shrink-0"></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-3">
                        <p className="font-medium text-slate-800">{followUp.type} Follow-up</p>
                        <p
                          className={`text-sm font-semibold whitespace-nowrap sm:text-right ${
                            followUpOverdue ? 'text-red-600' : 'text-slate-800'
                          }`}
                          title="Follow-up date & time"
                        >
                          {formatDate(followUp.date)}
                        </p>
                      </div>
                      {followUp.notes ? (
                        <p className="text-sm text-slate-600 mt-1">{followUp.notes}</p>
                      ) : null}
                      <p className="text-xs text-slate-500 mt-1">
                        {followUp.status}
                        {followUp.createdBy
                          ? ` • Created by ${getUserDisplayName(followUp.createdBy)}`
                          : ''}
                        {followUp.meetingLink?.trim() ? (
                          <>
                            {' • '}
                            <a
                              href={
                                /^[a-z][a-z0-9+.-]*:/i.test(followUp.meetingLink.trim())
                                  ? followUp.meetingLink.trim()
                                  : `https://${followUp.meetingLink.trim()}`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-indigo-600 hover:underline"
                            >
                              Meeting link
                            </a>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>

            {/* Meeting Remarks Integration */}
            <MeetingRemarksIntegration
              lead={lead}
              meetingCheckIns={meetingCheckIns}
              onAddFollowUp={onAddFollowUp}
              availableUsers={availableUsers}
            />
          </div>
        )}
      </div>

      {/* Contact Edit Modal - Only render when in edit mode and modal should be open */}
      {isEditing && isContactModalOpen && (
        <ContactEditModal
          isOpen={isContactModalOpen}
          onClose={() => {
            console.log('❌ Closing Contact Edit Modal');
            setIsContactModalOpen(false);
            setSelectedContact(null);
          }}
          contact={selectedContact}
          onSave={handleSaveContact}
          mode={contactModalMode}
        />
      )}

      {/* Document Viewer Modal */}
      {selectedDocument && (
        <SimpleDocViewer
          document={selectedDocument}
          isOpen={isDocumentViewerOpen}
          onClose={() => setIsDocumentViewerOpen(false)}
          documentLabel={selectedDocumentLabel}
        />
      )}

      {showIcpScoreModal && (
        <IcpScoringModal
          onClose={() => setShowIcpScoreModal(false)}
          categoryScores={categoryScores}
          onCategoryScoreChange={(category, value) => {
            setCategoryScores((prev) => ({ ...prev, [category]: value }));
          }}
          onApply={(score) => {
            setEditData((prev) => ({ ...prev, icpScore: clampIcpScore(score) }));
            setShowIcpScoreModal(false);
          }}
        />
      )}
      {showTrainingScoreModal && (
        <IcpScoringModal
          title="Training Scoring System"
          icon="🎓"
          rows={TRAINING_SCORE_ROWS}
          applyNoun="Training Score"
          onClose={() => setShowTrainingScoreModal(false)}
          categoryScores={trainingCategoryScores}
          onCategoryScoreChange={(category, value) => {
            setTrainingCategoryScores((prev) => ({ ...prev, [category]: value }));
          }}
          onApply={(score) => {
            setEditData((prev) => ({ ...prev, trainingScore: clampIcpScore(score) }));
            setShowTrainingScoreModal(false);
          }}
        />
      )}
    </Modal>
  );
};