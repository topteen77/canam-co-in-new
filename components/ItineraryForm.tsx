import React, { useState, useEffect, useMemo } from 'react';
import type { Lead, LeadStatus, MeetingCheckInRecord, AgentCategory } from '../types';
import { COUNTRY_FLAGS, LEAD_STATUSES } from '../types';
import { PlusIcon } from './icons/SparklesIcon';
import { UploadIcon } from './icons/UploadIcon';
import { Squares2x2Icon } from './icons/ViewIcons';
import { PhoneIcon, WhatsAppIcon, MailIcon } from './icons/ActionIcons';
import { CompactLeadList } from './CompactLeadList';
import SimplePagination from './SimplePagination';
import ListPagination from './ListPagination';
import { MultiSelect } from './MultiSelect';
import { trackCallAction, trackWhatsAppAction, trackEmailAction } from '../services/ctaTrackingService';
import { placeCrmCall } from '../services/placeCall';
import { useShowCallIcon } from '../hooks/useShowCallIcon';
import { EmailTemplateSelector } from './EmailTemplateSelector';
import { createWhatsAppUrl } from '../utils/whatsappUtils';
import { IcpScoringModal, clampIcpScore, emptyIcpCategoryScores, parseIcpScoreInput } from './IcpScoringModal';
import { canMutateLead } from '../utils/leadPermissions';
import { CONTACT_COUNTRY_OPTIONS, DEFAULT_CONTACT_COUNTRY, contactMatchesSelectedCountries } from '../utils/countriesAndCities';
import { cityBelongsToSelectedStates, getCityOptionsForStates, getStateOptionsForCountries } from '../utils/locationSuggest';
import { resolveLeadSource, partitionLeadsByOwnership, getLeadRelation, getLeadRelationBadge, LEAD_RELATION_HEADERS } from '../utils/leadVisibility';
import { getActiveMeetingForLead, isActiveMeetingRecord, meetingBelongsToUser } from '../utils/meetingActive';

type ViewModeType = 'list' | 'board' | 'compact' | 'mobile-cards';

interface LeadsDashboardProps {
  leads: Lead[];
  /** Full lead catalog so AMs can search (e.g. by city) beyond their own assigned leads. */
  allLeads?: Lead[];
  onSelectLead: (lead: Lead, followUpId?: string) => void;
  onAddLead: () => void;
  onImportLeads: () => void;
  onMeetingCheckIn: (leadId: string) => void;
  meetingCheckIns: MeetingCheckInRecord[];
  currentUser: string | null;
  title?: string;
  isAdmin?: boolean;
  userRole?: string | null;
  selectedLeads?: string[];
  onToggleLeadSelection?: (leadId: string) => void;
  onSelectAllLeads?: () => void;
  onSelectVisibleLeads?: (leadIds: string[]) => void;
  onClearSelection?: () => void;
  onBulkDeleteLeads?: (leadIds: string[]) => void;
  onBulkAssignLeads?: (leadIds: string[], accountManager: string, salesPerson: string) => void;
  availableUsers?: Array<{id: string, name: string, email: string, role: string}>;
  onAssignLead?: (leadId: string, accountManager: string, salesPerson: string) => void;
  onUpdateLead?: (leadId: string, updates: Partial<Lead>) => void;
  /** When set (e.g. from sidebar), this view is used by default. Leads = compact list, Pipeline = board. */
  defaultViewMode?: ViewModeType;
  /** Increments when the header Search button is pressed. */
  searchRequestId?: number;
}

const categoryColors: Record<AgentCategory, string> = {
    Diamond: 'bg-sky-100 text-sky-800',
    Gold: 'bg-yellow-100 text-yellow-800',
    Silver: 'bg-slate-200 text-slate-800',
    Bronze: 'bg-orange-200 text-orange-800',
    Beginner: 'bg-gray-100 text-gray-800',
    Platinum: 'bg-indigo-100 text-indigo-800'
};

// Email Link Icon Component with Template Selector
const EmailLinkIcon: React.FC<{
  email: string;
  recipientName?: string;
  agencyName?: string;
  currentUser?: string | null;
  availableUsers?: Array<{id: string, name: string, email: string, role: string}>;
  leadId?: string;
  leadName?: string;
}> = ({ email, recipientName, agencyName, currentUser, availableUsers, leadId, leadName }) => {
  const [showEmailTemplateModal, setShowEmailTemplateModal] = useState(false);

  const handleEmailClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    
    if (currentUser) {
      trackEmailAction(
        currentUser,
        getUserDisplayName(currentUser, availableUsers || []),
        email,
        leadId || '',
        leadName || '',
        recipientName,
        leadName || ''
      );
      setShowEmailTemplateModal(true);
    } else {
      window.open(`mailto:${email}`, '_self');
    }
  };

  return (
    <>
      <a 
        href={`mailto:${email}`} 
        onClick={handleEmailClick}
        title="Email" 
        className="text-slate-400 hover:text-red-600"
      >
        <MailIcon className="h-4 w-4" />
      </a>
      {currentUser && (
        <EmailTemplateSelector
          isOpen={showEmailTemplateModal}
          onClose={() => setShowEmailTemplateModal(false)}
          recipientEmail={email}
          recipientName={recipientName}
          agencyName={agencyName}
          currentUser={currentUser}
        />
      )}
    </>
  );
};

const getUserDisplayName = (email: string | null | undefined, availableUsers: Array<{id: string, name: string, email: string, role: string}> = []): string => {
  if (!email) return 'Unassigned';
  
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

function formatNameWithEmail(
  stored: string | null | undefined,
  users: Array<{ id: string; name: string; email: string; role: string }> = []
): string {
  const raw = String(stored || '').trim();
  if (!raw) return 'N/A';
  const name = getUserDisplayName(raw, users);
  const matched = users.find((user) => user.email && user.email.toLowerCase() === raw.toLowerCase());
  const email = String(matched?.email || (raw.includes('@') ? raw : '')).trim();
  if (!email || email.toLowerCase() === name.toLowerCase()) return name;
  return `${name} (${email})`;
}

// Helper function to check if a follow-up is missed (planned with past date)
const isMissedFollowUp = (followUp: any): boolean => {
  if (followUp.status !== 'Planned') return false;
  const followUpDate = new Date(followUp.date);
  const now = new Date();
  return followUpDate < now;
};

// Card View Components
const LeadCard: React.FC<{ 
  lead: Lead; 
  onClick: () => void; 
  onOpenFollowUps?: () => void;
  onOpenRemarks?: () => void;
  isSelected?: boolean;
  onToggleSelection?: () => void;
  showSelection?: boolean;
  isAdmin?: boolean;
  availableUsers?: Array<{id: string, name: string, email: string, role: string}>;
  onAssignLead?: (leadId: string, accountManager: string, salesPerson: string) => void;
  currentUser?: string | null;
  onUpdateLead?: (leadId: string, updates: Partial<Lead>) => void;
}> = ({ lead, onClick, onOpenFollowUps, onOpenRemarks, isSelected, onToggleSelection, showSelection, isAdmin, availableUsers, onAssignLead, currentUser, onUpdateLead }) => {
  const showCallIcon = useShowCallIcon(Boolean(isAdmin));
  const [showEmailTemplateModal, setShowEmailTemplateModal] = useState(false);
  const [showIcpScoreModal, setShowIcpScoreModal] = useState(false);
  const [categoryScores, setCategoryScores] = useState(emptyIcpCategoryScores);

  // 🟢 SAFE FIX: Pre-calculate safe arrays
  const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
  const safeFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];
  const safeTags = Array.isArray(lead.tags) ? lead.tags : [];
  const firstContact = safeContacts[0] || { name: '', phone: '', email: '', city: '', country: '', role: '' };

  const meetingsDoneCount = safeFollowUps.filter(fu => fu.type === 'Meeting' && fu.status === 'Done').length;
  const pocContact = safeContacts.find(c => (c.role || '').toLowerCase().includes('poc')) || firstContact;
  const pocName = pocContact?.pocName || pocContact?.name || 'N/A';
  
  // Format onboarding date
  const formatOnboardingDate = (dateStr?: string) => {
    if (!dateStr) return null;
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return null;
    }
  };
  const onboardingDateStr = formatOnboardingDate(lead.onboardingDate);

  const relation = getLeadRelation(lead, { currentUser, isAdmin, users: availableUsers });
  const relationBadge = getLeadRelationBadge(lead, { currentUser, isAdmin, users: availableUsers });
  const contactName = (firstContact.name || '').trim();
  const upcomingFollowUps = safeFollowUps
    .filter((fu) => fu.status === 'Planned' || fu.status === 'Pending')
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const nextFollowUp = upcomingFollowUps[0] || null;
  const nextIsOverdue = nextFollowUp ? isMissedFollowUp(nextFollowUp) : false;
  const formatWhen = (iso: string) => {
    const date = new Date(iso);
    const datePart = date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const timePart = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    return `${datePart} · ${timePart}`;
  };
  const icpValue = lead.icpScore;
  const icpChipClass =
    icpValue === undefined || icpValue === null
      ? 'bg-slate-100 text-slate-500 border-slate-200'
      : icpValue <= 3
        ? 'bg-rose-50 text-rose-700 border-rose-200'
        : icpValue <= 6
          ? 'bg-amber-50 text-amber-800 border-amber-200'
          : 'bg-emerald-50 text-emerald-800 border-emerald-200';
  const nextActionTone = !nextFollowUp
    ? 'bg-slate-50 border-slate-200'
    : nextIsOverdue
      ? 'bg-rose-50 border-rose-200'
      : 'bg-indigo-50 border-indigo-100';

  return (
    <div className={`w-full rounded-xl shadow-sm p-3.5 sm:p-4 hover:shadow-md transition-all duration-200 box-border max-w-full overflow-hidden ${
      relation === 'createdByMe'
        ? 'bg-sky-50 border border-sky-200'
        : relation === 'unrelated'
          ? 'bg-amber-50 border border-amber-200'
          : 'bg-white border border-slate-200'
    }`}>
      {showSelection && (
        <div
          className="flex items-center gap-2 mb-2"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={isSelected || false}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation();
              onToggleSelection?.();
            }}
            className="lead-list-checkbox h-3 w-3 sm:h-3 sm:w-3 text-indigo-600 focus:ring-indigo-500 border-gray-300 rounded flex-shrink-0"
          />
          <span className="text-xs text-slate-500">Select</span>
          {/* Onboarding Data & POC Name */}
          <div className="flex-1 flex items-center gap-2 text-xs text-slate-600 ml-2">
            {onboardingDateStr && (
              <span className="bg-blue-50 px-2 py-0.5 rounded">Onboard: {onboardingDateStr}</span>
            )}
            <span className="text-slate-500">POC: {pocName}</span>
          </div>
        </div>
      )}
      <div
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        role="button"
        tabIndex={0}
        className="w-full text-left cursor-pointer"
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-[15px] sm:text-base text-slate-900 leading-snug break-words min-w-0">
            {lead.agencyName}
          </h3>
          {relationBadge && (
            <span className={`lead-chip whitespace-nowrap ${relationBadge.className}`}>
              {relationBadge.label}
            </span>
          )}
        </div>

        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          <span className={`lead-chip whitespace-nowrap ${categoryColors[lead.agentCategory] || 'bg-slate-100 text-slate-700'}`}>
            {lead.agentCategory}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowIcpScoreModal(true);
            }}
            className={`lead-chip whitespace-nowrap ${icpChipClass}`}
            title={icpValue == null ? 'Set ICP score' : 'View ICP score details'}
          >
            ICP {icpValue == null ? '—' : `${icpValue}/10`}
          </button>
          {meetingsDoneCount > 0 && (
            <span className="lead-chip bg-emerald-50 text-emerald-700 border-emerald-200">
              {meetingsDoneCount} meeting{meetingsDoneCount !== 1 ? 's' : ''} done
            </span>
          )}
        </div>

        <dl className="mt-3 space-y-1.5">
          {firstContact.phone && (
            <div className="flex items-baseline gap-2">
              <dt className="lead-fact-label">Phone</dt>
              <dd className="min-w-0 text-[13px] font-semibold text-slate-800 tabular-nums break-all">
                {firstContact.phone}
                {contactName && contactName !== 'No Contact' && (
                  <span className="ml-1.5 font-normal text-slate-500">· {contactName}</span>
                )}
              </dd>
            </div>
          )}
          {firstContact.city && (
            <div className="flex items-baseline gap-2">
              <dt className="lead-fact-label">City</dt>
              <dd className="min-w-0 text-[13px] text-slate-700 break-words">{firstContact.city}</dd>
            </div>
          )}
          {lead.accountManager && (
            <div className="flex items-baseline gap-2">
              <dt className="lead-fact-label">AM</dt>
              <dd className="min-w-0 text-[13px] text-slate-700 break-words">
                {formatNameWithEmail(lead.accountManager, availableUsers || [])}
              </dd>
            </div>
          )}
          {lead.salesPerson && (
            <div className="flex items-baseline gap-2">
              <dt className="lead-fact-label">Sales</dt>
              <dd className="min-w-0 text-[13px] text-slate-700 break-words">
                {getUserDisplayName(lead.salesPerson, availableUsers || [])}
              </dd>
            </div>
          )}
        </dl>

        {safeTags.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {safeTags.map((tag) => (
              <span key={tag} className="lead-chip bg-slate-100 text-slate-600 border-slate-200">
                {tag}
              </span>
            ))}
          </div>
        )}

        <div
          className={`lead-next-action mt-3 border ${nextActionTone}`}
          onClick={(e) => {
            e.stopPropagation();
            if (onOpenFollowUps) {
              onOpenFollowUps();
            } else {
              onClick();
            }
          }}
        >
          {!nextFollowUp ? (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Next action</div>
              <div className="mt-0.5 text-[13px] text-slate-500">No follow-up planned</div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-semibold uppercase tracking-wide ${nextIsOverdue ? 'text-rose-600' : 'text-indigo-600'}`}>
                  {nextIsOverdue ? 'Overdue' : 'Next action'}
                </span>
                <span className="text-[11px] text-slate-500">
                  {safeFollowUps.length} follow-up{safeFollowUps.length !== 1 ? 's' : ''}
                </span>
              </div>
              <div className="mt-1 text-[14px] font-semibold text-slate-900">{nextFollowUp.type}</div>
              <div className={`text-[12px] ${nextIsOverdue ? 'text-rose-600 font-medium' : 'text-slate-600'}`}>
                {formatWhen(nextFollowUp.date)}
              </div>
            </>
          )}
        </div>
      </div>
    
      {/* CTA Buttons for Mobile Cards - At Bottom */}
    {firstContact.phone && (
      <div className="mt-3 pt-3 border-t border-slate-100">
        <div className="flex gap-2">
        {firstContact.phone && showCallIcon && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              // Track call action
              if (currentUser) {
                trackCallAction(
                  currentUser,
                  getUserDisplayName(currentUser, availableUsers || []),
                  firstContact.phone || '',
                  lead.id,
                  lead.agencyName,
                  firstContact.name,
                  lead.agencyName
                );
              }
              void placeCrmCall({
                phone: firstContact.phone || '',
                leadId: lead.id,
                leadName: lead.agencyName,
                contactName: firstContact.name,
                contacts: lead.contacts,
                userEmail: currentUser,
              });
            }}
            className="lead-card-cta flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-2 text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
            title={`Call ${firstContact.phone}`}
          >
            <PhoneIcon className="w-4 h-4 flex-shrink-0" />
            <span>Call</span>
          </button>
        )}
        
        {firstContact.phone && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              // Track WhatsApp action
              if (currentUser) {
                trackWhatsAppAction(
                  currentUser,
                  getUserDisplayName(currentUser, availableUsers || []),
                  firstContact.phone || '',
                  lead.id,
                  lead.agencyName,
                  firstContact.name,
                  lead.agencyName
                );
              }
              const message = `Hi ${firstContact.name}, I hope you're doing well. I wanted to reach out regarding our business discussion.



Regards

Team 

Iapply.io`;
              try {
                const whatsappUrl = createWhatsAppUrl(firstContact.phone || '', message);
                window.open(whatsappUrl, '_blank');
              } catch (error) {
                console.error('Error creating WhatsApp URL:', error);
                alert('Invalid phone number. Please ensure the phone number has a valid format.');
              }
            }}
            className="lead-card-cta flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-2 text-white bg-green-500 rounded-lg hover:bg-green-600"
            title={`WhatsApp ${firstContact.phone}`}
          >
            <WhatsAppIcon className="w-4 h-4 flex-shrink-0" />
            <span>WhatsApp</span>
          </button>
        )}
        
        {firstContact.email && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                // Track email action
                if (currentUser) {
                  trackEmailAction(
                    currentUser,
                    getUserDisplayName(currentUser, availableUsers || []),
                    firstContact.email || '',
                    lead.id,
                    lead.agencyName,
                    firstContact.name,
                    lead.agencyName
                  );
                }
                setShowEmailTemplateModal(true);
              }}
              className="lead-card-cta flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-2 text-white bg-sky-600 rounded-lg hover:bg-sky-700"
              title={`Email ${firstContact.email}`}
            >
              <MailIcon className="w-4 h-4 flex-shrink-0" />
              <span>Email</span>
            </button>
            {currentUser && (
              <EmailTemplateSelector
                isOpen={showEmailTemplateModal}
                onClose={() => setShowEmailTemplateModal(false)}
                recipientEmail={firstContact.email || ''}
                recipientName={firstContact.name}
                agencyName={lead.agencyName}
                currentUser={currentUser}
              />
            )}
          </>
        )}
        </div>
      </div>
    )}
    
    {isAdmin && canMutateLead(lead, { currentUser, isAdmin, users: availableUsers }) && availableUsers && availableUsers.length > 0 && (
        <div className="mt-2 flex gap-2 items-center">
          <button 
            onClick={(e) => {
              e.stopPropagation();
              // Create assignment dialog
              const accountManagerOptions = availableUsers
                .filter(user => user.role === 'Account Manager' || user.role === 'Admin')
                .map(user => `<option value="${user.email}">${user.name} - ${user.role} (${user.email})</option>`)
                .join('');
              
              const salesPersonOptions = availableUsers
                .filter(user => user.role === 'Sales' || user.role === 'Admin')
                .map(user => `<option value="${user.email}">${user.name} - ${user.role} (${user.email})</option>`)
                .join('');
              
              const dialog = document.createElement('div');
              dialog.innerHTML = `
                <div style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); z-index: 1000; display: flex; align-items: center; justify-content: center;">
                  <div style="background: white; padding: 20px; border-radius: 8px; min-width: 400px;">
                    <h3 style="margin: 0 0 15px 0; font-size: 18px; font-weight: bold;">Assign Lead: ${lead.agencyName}</h3>
                    <div style="margin-bottom: 15px;">
                      <label style="display: block; margin-bottom: 5px; font-weight: 500;">Account Manager:</label>
                      <select id="accountManagerSelect" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;">
                        <option value="">Select Account Manager</option>
                        ${accountManagerOptions}
                      </select>
                    </div>
                    <div style="margin-bottom: 20px;">
                      <label style="display: block; margin-bottom: 5px; font-weight: 500;">Sales Person:</label>
                      <select id="salesPersonSelect" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;">
                        <option value="">Select Sales Person</option>
                        ${salesPersonOptions}
                      </select>
                    </div>
                    <div style="display: flex; gap: 10px; justify-content: flex-end;">
                      <button id="cancelBtn" style="padding: 8px 16px; border: 1px solid #ccc; background: white; border-radius: 4px; cursor: pointer;">Cancel</button>
                      <button id="assignBtn" style="padding: 8px 16px; background: #4f46e5; color: white; border: none; border-radius: 4px; cursor: pointer;">Assign Lead</button>
                    </div>
                  </div>
                </div>
              `;
              
              document.body.appendChild(dialog);
              
              // Set current values
              const accountManagerSelect = dialog.querySelector('#accountManagerSelect') as HTMLSelectElement;
              const salesPersonSelect = dialog.querySelector('#salesPersonSelect') as HTMLSelectElement;
              accountManagerSelect.value = lead.accountManager || '';
              salesPersonSelect.value = lead.salesPerson || '';
              
              // Handle events
              dialog.querySelector('#cancelBtn')?.addEventListener('click', () => {
                document.body.removeChild(dialog);
              });
              
              dialog.querySelector('#assignBtn')?.addEventListener('click', () => {
                const newAccountManager = accountManagerSelect.value;
                const newSalesPerson = salesPersonSelect.value;
                
                if (newAccountManager && newSalesPerson) {
                  onAssignLead?.(lead.id, newAccountManager, newSalesPerson);
                  document.body.removeChild(dialog);
                } else {
                  alert('Please select both Account Manager and Sales Person');
                }
              });
            }}
            className="lead-chip bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
            title="Assign Lead"
          >
            Assign
          </button>
          {lead.remarks && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (onOpenRemarks) {
                  onOpenRemarks();
                } else {
                  onClick();
                }
              }}
              className="lead-chip bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100 max-w-[220px] truncate"
              title={`Remarks: ${lead.remarks}`}
            >
              Remarks: {lead.remarks.length > 30 ? lead.remarks.substring(0, 30) + '...' : lead.remarks}
            </button>
          )}
        </div>
      )}
      
      {showIcpScoreModal && (
        <IcpScoringModal
          onClose={() => {
            setShowIcpScoreModal(false);
            setCategoryScores(emptyIcpCategoryScores());
          }}
          categoryScores={categoryScores}
          onCategoryScoreChange={(category, value) => {
            setCategoryScores((prev) => ({ ...prev, [category]: value }));
          }}
          applyDisabled={!canMutateLead(lead, { currentUser, isAdmin, users: availableUsers })}
          onApply={async (score) => {
            const nextScore = clampIcpScore(score);
            if (!canMutateLead(lead, { currentUser, isAdmin, users: availableUsers })) {
              alert('You can view this lead but only the current Account Manager can edit it.');
              return;
            }
            if (!onUpdateLead) {
              alert(`ICP Score would be updated to ${nextScore}/10. Please update the lead manually.`);
              setShowIcpScoreModal(false);
              return;
            }
            try {
              await onUpdateLead(lead.id, { icpScore: nextScore });
              alert(`ICP Score updated to ${nextScore}/10`);
              setShowIcpScoreModal(false);
              setCategoryScores(emptyIcpCategoryScores());
            } catch (error) {
              alert(`Failed to update ICP Score: ${error}`);
            }
          }}
          banner={(
            <div className="bg-indigo-600 text-white rounded-xl p-3 sm:p-4 mb-3">
              <p className="font-bold text-lg truncate">{lead.agencyName}</p>
              <div className="mt-2 flex flex-wrap gap-2 text-xs sm:text-sm">
                <span className="px-2 py-1 bg-white/20 rounded-full">{lead.status}</span>
                {lead.agentCategory && (
                  <span className="px-2 py-1 bg-white/20 rounded-full">{lead.agentCategory}</span>
                )}
                <span className="px-2 py-1 bg-white/20 rounded-full font-semibold">
                  Current: {lead.icpScore !== undefined && lead.icpScore !== null ? `${lead.icpScore}/10` : 'Not set'}
                </span>
              </div>
            </div>
          )}
        />
      )}
    </div>
  );
};

// Mobile Cards View Component
const MobileCardsView: React.FC<Pick<LeadsDashboardProps, 'leads' | 'onSelectLead' | 'onAddLead' | 'isAdmin' | 'selectedLeads' | 'onToggleLeadSelection' | 'availableUsers' | 'onAssignLead' | 'currentUser' | 'onUpdateLead'>> = ({ 
  leads, onSelectLead, onAddLead, isAdmin, selectedLeads, onToggleLeadSelection, availableUsers, onAssignLead, currentUser, onUpdateLead 
}) => {
  // Show empty state if no leads
  if (leads.length === 0) {
    return (
      <div className="bg-white shadow rounded-lg p-12 text-center">
        <div className="mx-auto w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-4">
          <PlusIcon className="h-12 w-12 text-slate-400" />
        </div>
        <h3 className="text-lg font-medium text-slate-900 mb-2">No leads yet</h3>
        <p className="text-slate-500 mb-6">Get started by adding your first lead to the CRM.</p>
        <button 
          onClick={onAddLead} 
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
        >
          <PlusIcon className="h-4 w-4" />
          Add Your First Lead
        </button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-full overflow-hidden box-border">
      {/* Vertical Grid Container */}
      <div className="grid grid-cols-1 gap-3 sm:gap-4 mobile-cards-container box-border">
        {leads.map((lead, index) => {
          const relation = getLeadRelation(lead, { currentUser, isAdmin, users: availableUsers });
          const prevRelation = index > 0 ? getLeadRelation(leads[index - 1], { currentUser, isAdmin, users: availableUsers }) : null;
          const relationsOnPage = new Set(leads.map(l => getLeadRelation(l, { currentUser, isAdmin, users: availableUsers })));
          const showGrouping = !isAdmin && !!currentUser && (relationsOnPage.has('createdByMe') || relationsOnPage.has('unrelated'));
          const showHeader = showGrouping && relation !== prevRelation;
          const headerClass =
            relation === 'mine'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : relation === 'createdByMe'
                ? 'bg-sky-100 border-sky-300 text-sky-900'
                : 'bg-amber-100 border-amber-300 text-amber-900';
          return (
          <React.Fragment key={lead.id}>
            {showHeader && (
              <div className={`px-3 py-2 rounded-lg border text-xs font-semibold uppercase tracking-wide ${headerClass}`}>
                {LEAD_RELATION_HEADERS[relation]}
              </div>
            )}
          <div className="mobile-card w-full max-w-full box-border">
            <LeadCard 
              lead={lead} 
              onClick={() => onSelectLead(lead)}
              onOpenFollowUps={() => onSelectLead(lead, 'FOLLOWUPS_TAB')}
              onOpenRemarks={() => onSelectLead(lead)}
              isSelected={selectedLeads?.includes(lead.id)}
              onUpdateLead={onUpdateLead}
              onToggleSelection={() => onToggleLeadSelection?.(lead.id)}
              showSelection={isAdmin}
              isAdmin={isAdmin}
              availableUsers={availableUsers}
              onAssignLead={onAssignLead}
              currentUser={currentUser}
            />
          </div>
          </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

const BoardView: React.FC<Pick<LeadsDashboardProps, 'leads' | 'onSelectLead' | 'onAddLead' | 'isAdmin' | 'selectedLeads' | 'onToggleLeadSelection' | 'availableUsers' | 'onAssignLead' | 'currentUser'>> = ({ 
  leads, onSelectLead, onAddLead, isAdmin, selectedLeads, onToggleLeadSelection, availableUsers, onAssignLead, currentUser 
}) => {
  // Show empty state if no leads
  if (leads.length === 0) {
    return (
      <div className="bg-white shadow rounded-lg p-12 text-center">
        <div className="mx-auto w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-4">
          <PlusIcon className="h-12 w-12 text-slate-400" />
        </div>
        <h3 className="text-lg font-medium text-slate-900 mb-2">No leads yet</h3>
        <p className="text-slate-500 mb-6">Get started by adding your first lead to the CRM.</p>
        <button 
          onClick={onAddLead} 
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
        >
          <PlusIcon className="h-4 w-4" />
          Add Your First Lead
        </button>
      </div>
    );
  }

  return (
  <div className="flex gap-6 overflow-x-auto pb-4 -mx-1.5 sm:-mx-4 lg:-mx-8 px-1.5 sm:px-4 lg:px-8">
    {LEAD_STATUSES.map(status => (
      <div key={status} className="flex-shrink-0 w-72 bg-slate-200 rounded-xl p-3">
        <div className="flex justify-between items-center mb-4">
          <h2 className="font-bold text-slate-700">{status}</h2>
        </div>
        <div className="space-y-3 h-full">
          {leads.filter(lead => lead.status === status).map(lead => (
            <LeadCard 
                key={lead.id} 
                lead={lead} 
                onClick={() => onSelectLead(lead)}
                onOpenFollowUps={() => onSelectLead(lead, 'FOLLOWUPS_TAB')}
                onOpenRemarks={() => onSelectLead(lead)}
                isSelected={selectedLeads?.includes(lead.id)}
                onToggleSelection={() => onToggleLeadSelection?.(lead.id)}
                showSelection={isAdmin}
                isAdmin={isAdmin}
                availableUsers={availableUsers}
                onAssignLead={onAssignLead}
                currentUser={currentUser}
            />
          ))}
        </div>
      </div>
    ))}
  </div>
);
};

// List View Component
const ListView: React.FC<Pick<LeadsDashboardProps, 'leads' | 'onSelectLead' | 'onMeetingCheckIn' | 'meetingCheckIns' | 'currentUser' | 'onAddLead' | 'isAdmin' | 'selectedLeads' | 'onToggleLeadSelection' | 'onSelectAllLeads' | 'onSelectVisibleLeads' | 'availableUsers' | 'onAssignLead'>> = ({ 
  leads, onSelectLead, onMeetingCheckIn, meetingCheckIns, currentUser, onAddLead, isAdmin, selectedLeads, onToggleLeadSelection, onSelectAllLeads, onSelectVisibleLeads, availableUsers, onAssignLead 
}) => {
    const showCallIcon = useShowCallIcon(Boolean(isAdmin));
    const getNextAction = (lead: Lead): { text: string; isMissed: boolean } => {
        // 🟢 SAFE FIX: Array check
        const safeFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];
        
        // Get all planned follow-ups (including missed ones)
        const plannedFollowUps = safeFollowUps
            .filter(f => f.status === 'Planned')
            .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        if (plannedFollowUps.length > 0) {
            const nextAction = plannedFollowUps[0];
            const isMissed = isMissedFollowUp(nextAction);
            return {
                text: `${new Date(nextAction.date).toLocaleDateString()} (${nextAction.type})`,
                isMissed
            };
        }
        return { text: 'N/A', isMissed: false };
    };

    const statusColors: Record<LeadStatus, string> = {
        New: 'bg-blue-100 text-blue-800',
        'In Pipeline': 'bg-amber-100 text-amber-800',
        'ICP Qualified': 'bg-purple-100 text-purple-800',
        'Portal Deactivated': 'bg-orange-100 text-orange-800',
        'Onboarded': 'bg-green-100 text-green-800',
        'Lost': 'bg-red-100 text-red-800',
        'MOU Signature Pending': 'bg-yellow-100 text-yellow-800',
        'Agent Portal Created': 'bg-indigo-100 text-indigo-800',
        'Agent Portal Reactivated': 'bg-teal-100 text-teal-800',
    };

    // Show empty state if no leads
    if (leads.length === 0) {
        return (
            <div className="bg-white shadow rounded-lg p-12 text-center">
                <div className="mx-auto w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                    <PlusIcon className="h-12 w-12 text-slate-400" />
                </div>
                <h3 className="text-lg font-medium text-slate-900 mb-2">No leads yet</h3>
                <p className="text-slate-500 mb-6">Get started by adding your first lead to the CRM.</p>
                <button 
                    onClick={onAddLead} 
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
                >
                    <PlusIcon className="h-4 w-4" />
                    Add Your First Lead
                </button>
            </div>
        );
    }

    return (
        <div className="bg-white shadow-lg rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                    <thead className="bg-slate-50 sticky top-0 z-10">
                        <tr>
                            {isAdmin && (
                                <th scope="col" className="px-2 sm:px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider w-8 sm:w-auto">
                                    <input
                                        type="checkbox"
                                        checked={leads.every(lead => selectedLeads?.includes(lead.id)) && leads.length > 0}
                                        onChange={() => {
                                            const leadIds = leads.map(lead => lead.id);
                                            const allSelected = leadIds.every(id => selectedLeads?.includes(id));
                                            if (allSelected) {
                                                const newSelection = selectedLeads?.filter(id => !leadIds.includes(id)) || [];
                                                onSelectVisibleLeads?.(newSelection);
                                            } else {
                                                const newSelection = [...new Set([...(selectedLeads || []), ...leadIds])];
                                                onSelectVisibleLeads?.(newSelection);
                                            }
                                        }}
                                        className="lead-list-checkbox h-4 w-4 sm:h-4 sm:w-4 text-indigo-600 focus:ring-indigo-500 border-gray-300 rounded flex-shrink-0"
                                    />
                                </th>
                            )}
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">🏢</span>
                                Agency / Partner
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">👤</span>
                                Contact
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">📍</span>
                                Location
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">📊</span>
                                Status
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">👨‍💼</span>
                                Account Manager
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">⏭️</span>
                                Next Action
                              </div>
                            </th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">📅</span>
                                Live Meeting
                              </div>
                            </th>
                            <th scope="col" className="relative px-6 py-3">
                              <div className="flex items-center gap-1">
                                <span className="text-xs">⚙️</span>
                                <span className="sr-only">View</span>
                              </div>
                            </th>
                        </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-slate-200">
                        {leads.map((lead) => {
                            // 🟢 SAFE FIX: Pre-calculate safe arrays for this row
                            const safeFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];
                            const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
                            const firstContact = safeContacts[0] || {};

                            const todayStr = new Date().toDateString();
                            const hasMeetingToday = safeFollowUps.some(f => f.type === 'Meeting' && new Date(f.date).toDateString() === todayStr);
                            const activeMeeting = getActiveMeetingForLead(meetingCheckIns, {
                              leadId: lead.id,
                              currentUser,
                              isAdmin,
                            });
                            const completedCheckInToday = meetingCheckIns.find((c) =>
                              c.leadId === lead.id &&
                              new Date(c.checkInTime).toDateString() === todayStr &&
                              (isAdmin || meetingBelongsToUser(c, currentUser)) &&
                              !isActiveMeetingRecord(c)
                            );

                            return (
                                <tr key={lead.id} className={`transition-colors border-l-4 ${
                                  getLeadRelation(lead, { currentUser, isAdmin, users: availableUsers }) === 'mine'
                                    ? 'hover:bg-slate-50 border-l-transparent'
                                    : getLeadRelation(lead, { currentUser, isAdmin, users: availableUsers }) === 'createdByMe'
                                      ? 'bg-sky-50 hover:bg-sky-100 border-l-sky-500'
                                      : 'bg-amber-50 hover:bg-amber-100 border-l-amber-500'
                                }`}>
                                    {isAdmin && (
                                        <td
                                          className="px-2 sm:px-6 py-4 whitespace-nowrap w-8 sm:w-auto"
                                          onClick={(e) => e.stopPropagation()}
                                          onMouseDown={(e) => e.stopPropagation()}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={selectedLeads?.includes(lead.id) || false}
                                                onClick={(e) => e.stopPropagation()}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onChange={(e) => {
                                                  e.stopPropagation();
                                                  onToggleLeadSelection?.(lead.id);
                                                }}
                                                className="lead-list-checkbox h-4 w-4 sm:h-4 sm:w-4 text-indigo-600 focus:ring-indigo-500 border-gray-300 rounded flex-shrink-0"
                                            />
                                        </td>
                                    )}
                                    <td className="px-6 py-4 max-w-[16rem]">
                                        <div className="text-sm font-medium text-slate-900 flex items-center gap-1 min-w-0">
                                            <span className="truncate min-w-0" title={lead.agencyName}>{lead.agencyName}</span>
                                            {(() => {
                                                const countryInterest = Array.isArray(lead.countryInterest) ? lead.countryInterest.filter(Boolean) : [];
                                                if (countryInterest.length === 0) return null;
                                                const shown = countryInterest.slice(0, 3);
                                                const extra = countryInterest.length - shown.length;
                                                return (
                                                    <span className="inline-flex items-center gap-px shrink-0 max-w-[4.25rem] overflow-hidden" title={countryInterest.join(' → ')}>
                                                        {shown.map((country, idx) => (
                                                            <span key={`${country}-${idx}`} className="text-xs leading-none">
                                                                {COUNTRY_FLAGS[country] || '🏳️'}
                                                            </span>
                                                        ))}
                                                        {extra > 0 && (
                                                            <span className="text-[9px] font-semibold text-slate-500">+{extra}</span>
                                                        )}
                                                    </span>
                                                );
                                            })()}
                                        </div>
                                        <div className="text-xs text-slate-500">Created by: {lead.createdBy || 'N/A'}</div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <div className="text-sm text-slate-900">{firstContact.name} ({firstContact.role})</div>
                                        <div className="flex items-center gap-4 mt-1">
                                            <div className="text-sm text-slate-500">{firstContact.phone}</div>
                                            <div className="flex items-center gap-2">
                                                {firstContact.phone && (
                                                  <>
                                                    {showCallIcon && <button type="button" title="Call" className="text-slate-400 hover:text-indigo-600" onClick={(e) => { e.stopPropagation(); void placeCrmCall({ phone: firstContact.phone || '', leadId: lead.id, leadName: lead.agencyName, contactName: firstContact.name, contacts: lead.contacts, userEmail: currentUser }); }}><PhoneIcon className="h-4 w-4" /></button>}
                                                    <a href={createWhatsAppUrl(firstContact.phone)} title="WhatsApp" target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-green-600"><WhatsAppIcon className="h-4 w-4" /></a>
                                                  </>
                                                )}
                                                {firstContact.email && (
                                                  <EmailLinkIcon 
                                                    email={firstContact.email}
                                                    recipientName={firstContact.name}
                                                    agencyName={lead.agencyName}
                                                    currentUser={currentUser}
                                                    availableUsers={availableUsers}
                                                    leadId={lead.id}
                                                    leadName={lead.agencyName}
                                                  />
                                                )}
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500">
                                        {firstContact.city}{firstContact.country && `, ${firstContact.country}`}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${statusColors[lead.status]}`}>
                                            {lead.status}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500">
                                        <div>
                                          <div className="break-all">AM: {lead.accountManager ? formatNameWithEmail(lead.accountManager, availableUsers || []) : 'N/A'}</div>
                                          {lead.salesPerson && <div className="text-xs text-slate-400">Sales: {getUserDisplayName(lead.salesPerson, availableUsers || [])}</div>}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                                      {(() => {
                                        const nextAction = getNextAction(lead);
                                        return (
                                          <span className={nextAction.isMissed ? 'text-red-600 font-semibold' : 'text-slate-500'}>
                                            {nextAction.text}
                                          </span>
                                        );
                                      })()}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500">
                                      {activeMeeting ? (
                                        <span className="live-meeting-active text-xs" title={activeMeeting.username || activeMeeting.salesPersonName || 'Active meeting'}>
                                          <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
                                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
                                            <span className="relative inline-flex h-2 w-2 rounded-full bg-orange-600" />
                                          </span>
                                          In Meeting
                                          {isAdmin && (activeMeeting.salesPersonName || activeMeeting.username) ? (
                                            <span className="font-medium text-[10px] opacity-80">
                                              · {activeMeeting.salesPersonName || getUserDisplayName(activeMeeting.username || '', availableUsers || [])}
                                            </span>
                                          ) : null}
                                        </span>
                                      ) : hasMeetingToday ? (
                                        completedCheckInToday ? (
                                           <span className="text-xs text-green-700 font-medium">
                                             Done @ {new Date(completedCheckInToday.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                           </span>
                                        ) : (
                                          <button onClick={() => onMeetingCheckIn(lead.id)} className="px-2 py-1 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700">
                                            Check In
                                          </button>
                                        )
                                      ) : 'N/A'}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                                        <div className="flex items-center gap-2">
                                        <button onClick={() => onSelectLead(lead)} className="text-indigo-600 hover:text-indigo-900">View</button>
                                            {isAdmin && canMutateLead(lead, { currentUser, isAdmin, users: availableUsers }) && availableUsers && availableUsers.length > 0 && (
                                                <button 
                                                    onClick={() => {
                                                        // Create a simple assignment dialog
                                                        const accountManagerOptions = availableUsers
                                                            .filter(user => user.role === 'Account Manager' || user.role === 'Admin' || user.role === 'SubAdmin')
                                                            .map(user => `<option value="${user.email}">${user.name} - ${user.role} (${user.email})</option>`)
                                                            .join('');
                                                        
                                                        const salesPersonOptions = availableUsers
                                                            .filter(user => user.role === 'Sales' || user.role === 'Admin' || user.role === 'SubAdmin')
                                                            .map(user => `<option value="${user.email}">${user.name} - ${user.role} (${user.email})</option>`)
                                                            .join('');
                                                        
                                                        const dialog = document.createElement('div');
                                                        dialog.innerHTML = `
                                                            <div style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); z-index: 1000; display: flex; align-items: center; justify-content: center;">
                                                                <div style="background: white; padding: 20px; border-radius: 8px; min-width: 400px;">
                                                                    <h3 style="margin: 0 0 15px 0; font-size: 18px; font-weight: bold;">Assign Lead: ${lead.agencyName}</h3>
                                                                    <div style="margin-bottom: 15px;">
                                                                        <label style="display: block; margin-bottom: 5px; font-weight: 500;">Account Manager:</label>
                                                                        <select id="accountManagerSelect" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;">
                                                                            <option value="">Select Account Manager</option>
                                                                            ${accountManagerOptions}
                                                                        </select>
                                                                    </div>
                                                                    <div style="margin-bottom: 20px;">
                                                                        <label style="display: block; margin-bottom: 5px; font-weight: 500;">Sales Person:</label>
                                                                        <select id="salesPersonSelect" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;">
                                                                            <option value="">Select Sales Person</option>
                                                                            ${salesPersonOptions}
                                                                        </select>
                                                                    </div>
                                                                    <div style="display: flex; gap: 10px; justify-content: flex-end;">
                                                                        <button id="cancelBtn" style="padding: 8px 16px; border: 1px solid #ccc; background: white; border-radius: 4px; cursor: pointer;">Cancel</button>
                                                                        <button id="assignBtn" style="padding: 8px 16px; background: #4f46e5; color: white; border: none; border-radius: 4px; cursor: pointer;">Assign Lead</button>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        `;
                                                        
                                                        document.body.appendChild(dialog);
                                                        
                                                        // Set current values
                                                        const accountManagerSelect = dialog.querySelector('#accountManagerSelect') as HTMLSelectElement;
                                                        const salesPersonSelect = dialog.querySelector('#salesPersonSelect') as HTMLSelectElement;
                                                        accountManagerSelect.value = lead.accountManager || '';
                                                        salesPersonSelect.value = lead.salesPerson || '';
                                                        
                                                        // Handle events
                                                        dialog.querySelector('#cancelBtn')?.addEventListener('click', () => {
                                                            document.body.removeChild(dialog);
                                                        });
                                                        
                                                        dialog.querySelector('#assignBtn')?.addEventListener('click', () => {
                                                            const newAccountManager = accountManagerSelect.value;
                                                            const newSalesPerson = salesPersonSelect.value;
                                                            
                                                            if (newAccountManager && newSalesPerson) {
                                                                onAssignLead?.(lead.id, newAccountManager, newSalesPerson);
                                                                document.body.removeChild(dialog);
                                                            } else {
                                                                alert('Please select both Account Manager and Sales Person');
                                                            }
                                                        });
                                                    }}
                                                    className="text-green-600 hover:text-green-900 text-xs"
                                                    title="Assign Lead"
                                                >
                                                    Assign
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

type ViewMode = 'list' | 'board' | 'compact' | 'mobile-cards';

export const ItineraryForm: React.FC<LeadsDashboardProps> = (props) => {
  const getDefaultViewMode = (): ViewMode => {
    if (props.defaultViewMode) return props.defaultViewMode;
    if (typeof window !== 'undefined') {
      const savedView = localStorage.getItem('leadViewMode');
      if (savedView === 'list') {
        localStorage.setItem('leadViewMode', 'compact');
        return 'compact';
      }
      // Mobile-first: use cards on tablet and phone (< 1024px) for better UX
      return window.innerWidth >= 1024 ? 'compact' : 'mobile-cards';
    }
    return 'compact';
  };

  const [viewMode, setViewMode] = useState<ViewMode>(getDefaultViewMode);
  
  useEffect(() => {
    if (viewMode === 'list') setViewMode('compact');
  }, []);
  const [showFilters, setShowFilters] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  useEffect(() => {
    if (props.searchRequestId) setShowSearchModal(true);
  }, [props.searchRequestId]);
  const [quickSearchTerm, setQuickSearchTerm] = useState('');
  const [filters, setFilters] = useState({
    status: [] as string[],
    category: [] as string[],
    leadSource: [] as string[],
    accountManager: [] as string[],
    salesPerson: [] as string[],
    createdBy: [] as string[],
    city: [] as string[],
    state: [] as string[],
    country: [DEFAULT_CONTACT_COUNTRY] as string[],
    countryInterest: [] as string[], // Country interest filter
    dateCreatedFrom: '',
    dateCreatedTo: '',
    searchTerm: '',
    tags: [] as string[],
    icpScore: {
      min: '',
      max: ''
    },
    followUpCount: {
      min: '',
      max: ''
    }
  });
  const [isSearchApplied, setIsSearchApplied] = useState(false);
  const [showMyLeadsOnly, setShowMyLeadsOnly] = useState(false);
  const [showFollowUpsOnly, setShowFollowUpsOnly] = useState(false);
  const [showMissedFollowUpsOnly, setShowMissedFollowUpsOnly] = useState(false);
  const [leadsPerPage, setLeadsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showBulkAssignModal, setShowBulkAssignModal] = useState(false);
  const [bulkAssignData, setBulkAssignData] = useState({
    accountManager: '',
    salesPerson: ''
  });
  const { title = "Partner Leads" } = props;

  const isUserFilteredView = !props.isAdmin && props.currentUser;
  const catalogLeads = props.allLeads && props.allLeads.length > 0 ? props.allLeads : props.leads;
  const { sourceLeads, isSearchingAllLeads } = resolveLeadSource({
    isAdmin: props.isAdmin || !props.currentUser,
    assignedLeads: props.leads,
    allLeads: props.allLeads,
    filters,
  });

  // Respect defaultViewMode from parent; else mobile-first: cards below 1024px
  useEffect(() => {
    if (props.defaultViewMode) {
      setViewMode(props.defaultViewMode);
    } else if (typeof window !== 'undefined') {
      const initialViewMode = window.innerWidth >= 1024 ? 'compact' : 'mobile-cards';
      setViewMode(initialViewMode);
    }
  }, [props.defaultViewMode]);

  // Filter leads based on current filters
  const matchedLeads = sourceLeads.filter(lead => {
    // 🟢 SAFE FIX: Pre-calculate safe arrays for filtering logic
    const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
    const safeFollowUps = Array.isArray(lead.followUps) ? lead.followUps : [];
    const safeTags = Array.isArray(lead.tags) ? lead.tags : [];

    // "My Leads" filter - show only leads assigned to current user (as accountManager or salesPerson)
    if (showMyLeadsOnly && props.currentUser) {
      const isAssignedToUser = 
        lead.accountManager?.toLowerCase() === props.currentUser.toLowerCase() ||
        lead.salesPerson?.toLowerCase() === props.currentUser.toLowerCase();
      if (!isAssignedToUser) return false;
    }
    
    // "Follow Ups" filter - show only leads with at least one follow-up
    if (showFollowUpsOnly && safeFollowUps.length === 0) return false;
    
    // "Missed Follow Ups" filter - show only leads with missed follow-ups (planned follow-ups with past dates)
    if (showMissedFollowUpsOnly) {
      const now = new Date();
      const hasMissedFollowUp = safeFollowUps.some(fu => {
        const followUpDate = new Date(fu.date);
        return fu.status === 'Planned' && followUpDate < now;
      });
      if (!hasMissedFollowUp) return false;
    }
    
    if (filters.status.length > 0 && !filters.status.includes(lead.status)) return false;
    if (filters.category.length > 0 && !filters.category.includes(lead.agentCategory)) return false;
    if (filters.leadSource.length > 0 && !filters.leadSource.includes(lead.leadSource || 'Website')) return false;
    if (filters.accountManager.length > 0 && !filters.accountManager.includes(lead.accountManager || '')) return false;
    if (filters.salesPerson.length > 0 && !filters.salesPerson.includes(lead.salesPerson || '')) return false;
    if (filters.createdBy.length > 0 && !filters.createdBy.includes(lead.createdBy || '')) return false;
    
    // Date created filtering
    if (filters.dateCreatedFrom || filters.dateCreatedTo) {
      const leadCreatedDate = new Date(lead.createdAt);
      const fromDate = filters.dateCreatedFrom ? new Date(filters.dateCreatedFrom) : null;
      const toDate = filters.dateCreatedTo ? new Date(filters.dateCreatedTo) : null;
      
      // Set time to end of day for toDate to include the entire day
      if (toDate) {
        toDate.setHours(23, 59, 59, 999);
      }
      
      if (fromDate && leadCreatedDate < fromDate) return false;
      if (toDate && leadCreatedDate > toDate) return false;
    }
    
    // Follow-up count filtering
    if (filters.followUpCount.min || filters.followUpCount.max) {
      const followUpCount = safeFollowUps.length;
      const minCount = filters.followUpCount.min ? parseInt(filters.followUpCount.min) : 0;
      const maxCount = filters.followUpCount.max ? parseInt(filters.followUpCount.max) : Infinity;
      
      if (followUpCount < minCount || followUpCount > maxCount) return false;
    }
    
    if (filters.city.length > 0 && !safeContacts.some(contact => 
      contact.city && filters.city.some(city => (contact.city || '').toLowerCase().includes((city || '').toLowerCase()))
    )) return false;
    if (filters.state.length > 0 && !safeContacts.some(contact =>
      cityBelongsToSelectedStates(contact.city, contact.state, filters.state)
    )) return false;
    if (filters.country.length > 0) {
      const contactCountries = safeContacts.length ? safeContacts.map(c => c.country) : [''];
      if (!contactCountries.some(country => contactMatchesSelectedCountries(country, filters.country))) {
        return false;
      }
    }
    
    // Country interest filter
    if (filters.countryInterest.length > 0) {
      const leadCountries = Array.isArray(lead.countryInterest) ? lead.countryInterest : ['Canada'];
      const hasMatchingCountry = filters.countryInterest.some(filterCountry => 
        leadCountries.some(leadCountry => leadCountry === filterCountry)
      );
      if (!hasMatchingCountry) return false;
    }
    
    // Special Tags Filter
    if (filters.tags.length > 0 && !filters.tags.some(tag => safeTags.includes(tag))) {
      return false;
    }
    
    // ICP Score Filter
    if (filters.icpScore.min || filters.icpScore.max) {
      const icpScore = lead.icpScore || 0;
      const minScore = filters.icpScore.min ? clampIcpScore(parseInt(filters.icpScore.min, 10)) : 0;
      const maxScore = filters.icpScore.max ? clampIcpScore(parseInt(filters.icpScore.max, 10)) : 10;

      if (icpScore < minScore || icpScore > maxScore) return false;
    }

    if (filters.searchTerm) {
      const searchTerm = filters.searchTerm.toLowerCase();
      
      const searchInAgency = (lead.agencyName || '').toLowerCase().includes(searchTerm);
      const searchInContactName = safeContacts.some(contact => (contact.name || '').toLowerCase().includes(searchTerm));
      const searchInContactPhone = safeContacts.some(contact => (contact.phone || '').toLowerCase().includes(searchTerm));
      const searchInContactEmail = safeContacts.some(contact => (contact.email || '').toLowerCase().includes(searchTerm));
      const searchInContactAddress = safeContacts.some(contact => (contact.address || '').toLowerCase().includes(searchTerm));
      const searchInContactState = safeContacts.some(contact => (contact.state || '').toLowerCase().includes(searchTerm));
      const searchInAccountManager = (lead.accountManager || '').toLowerCase().includes(searchTerm);
      const searchInSalesPerson = (lead.salesPerson || '').toLowerCase().includes(searchTerm);
      const searchInCreatedBy = (lead.createdBy || '').toLowerCase().includes(searchTerm);
      const searchInCity = safeContacts.some(contact => (contact.city || '').toLowerCase().includes(searchTerm));
      const searchInCountry = safeContacts.some(contact => (contact.country || '').toLowerCase().includes(searchTerm));
      const searchInTags = safeTags.some(tag => (tag || '').toLowerCase().includes(searchTerm));
      const searchInRemarks = (lead.remarks || '').toLowerCase().includes(searchTerm);
      const searchInWebsite = (lead.websiteLink || '').toLowerCase().includes(searchTerm);
      
      if (!searchInAgency && !searchInContactName && !searchInContactPhone && !searchInContactEmail && 
          !searchInAccountManager && !searchInSalesPerson && !searchInCreatedBy && 
          !searchInCity && !searchInCountry && !searchInTags && !searchInContactAddress && 
          !searchInContactState && !searchInRemarks && !searchInWebsite) {
        return false;
      }
    }
    return true;
  });

  const { ownLeads, createdByMeLeads, unrelatedLeads, grouped: groupedFilteredLeads } = partitionLeadsByOwnership(matchedLeads, {
    currentUser: props.currentUser,
    isAdmin: props.isAdmin,
    users: props.availableUsers,
  });
  const filteredLeads = groupedFilteredLeads;

  // Pagination logic
  const totalPages = Math.ceil(filteredLeads.length / leadsPerPage);
  const startIndex = (currentPage - 1) * leadsPerPage;
  const endIndex = startIndex + leadsPerPage;
  const paginatedLeads = filteredLeads.slice(startIndex, endIndex);

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [filters, leadsPerPage, showMyLeadsOnly, showFollowUpsOnly, showMissedFollowUpsOnly]);

  // Calculate selected leads that are currently filtered
  const selectedFilteredLeads = props.selectedLeads?.filter(leadId => 
    filteredLeads.some(lead => lead.id === leadId)
  ) || [];

  // Functions for selecting visible leads
  const handleSelectVisibleLeads = () => {
    const visibleLeadIds = paginatedLeads.map(lead => lead.id);
    const allVisibleSelected = visibleLeadIds.every(id => props.selectedLeads?.includes(id));
    
    if (allVisibleSelected) {
      // Deselect all visible leads
      const newSelection = props.selectedLeads?.filter(id => !visibleLeadIds.includes(id)) || [];
      props.onSelectVisibleLeads?.(newSelection);
    } else {
      // Select all visible leads (merge with existing selection)
      const newSelection = [...new Set([...(props.selectedLeads || []), ...visibleLeadIds])];
      props.onSelectVisibleLeads?.(newSelection);
    }
  };

  const handleSelectAllFilteredLeads = () => {
    const filteredLeadIds = filteredLeads.map(lead => lead.id);
    const allFilteredSelected = filteredLeadIds.every(id => props.selectedLeads?.includes(id));
    
    if (allFilteredSelected) {
      // Deselect all filtered leads
      const newSelection = props.selectedLeads?.filter(id => !filteredLeadIds.includes(id)) || [];
      props.onSelectVisibleLeads?.(newSelection);
    } else {
      // Select all filtered leads (replace existing selection with only filtered leads)
      props.onSelectVisibleLeads?.(filteredLeadIds);
    }
  };

  // Get unique values for filter dropdowns from the full catalog so AMs can search any city/AM
  // 🟢 SAFE FIX: Prevent crashes when contacts or lists are null/empty
  const uniqueStatuses = [...new Set(catalogLeads.map(lead => lead.status))];
  const uniqueCategories = [...new Set(catalogLeads.map(lead => lead.agentCategory))];
  const uniqueLeadSources = [...new Set(catalogLeads.map(lead => lead.leadSource || 'Website'))];

  // Country options: known countries plus any stored on contacts
  const uniqueCountries = [...new Set([
    ...CONTACT_COUNTRY_OPTIONS.filter((c) => c !== 'Other'),
    ...catalogLeads.flatMap(lead => {
      const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
      return safeContacts.map(c => c.country);
    }).filter(Boolean)
  ])];

  const contactLocations = catalogLeads.flatMap(lead => {
    const safeContacts = Array.isArray(lead.contacts) ? lead.contacts : [];
    return safeContacts.map(c => ({
      city: String(c.city || '').trim(),
      state: String(c.state || '').trim(),
      country: c.country
    }));
  });

  const uniqueStates = getStateOptionsForCountries(
    filters.country,
    contactLocations
      .filter(c => c.state && (!filters.country.length || contactMatchesSelectedCountries(c.country, filters.country)))
      .map(c => c.state)
  );

  const uniqueCities = useMemo(
    () => getCityOptionsForStates(filters.state, contactLocations, filters.country),
    [filters.state, filters.country, contactLocations]
  );

  const hasUnassignedLeads = catalogLeads.some(lead => !String(lead.accountManager || '').trim());
  const uniqueAccountManagers = [
    ...(props.isAdmin && hasUnassignedLeads ? [''] : []),
    ...new Set(catalogLeads.map(lead => lead.accountManager).filter(Boolean)),
  ];
  const uniqueSalesPersons = [...new Set(catalogLeads.map(lead => lead.salesPerson).filter(Boolean))];
  const uniqueCreatedBy = [...new Set(catalogLeads.map(lead => lead.createdBy).filter(Boolean))];
  
   const uniqueCountryInterests = [...new Set(catalogLeads.flatMap(lead => {
      return Array.isArray(lead.countryInterest) ? lead.countryInterest : ['Canada'];
   }).filter(Boolean))];

   const uniqueTags = [...new Set(catalogLeads.flatMap(lead => {
     return Array.isArray(lead.tags) ? lead.tags : [];
   }).filter(Boolean))];

  const clearFilters = () => {
    setFilters({
      status: [],
      category: [],
      leadSource: [],
      accountManager: [],
      salesPerson: [],
      createdBy: [],
      city: [],
      state: [],
      country: [DEFAULT_CONTACT_COUNTRY],
      countryInterest: [],
      dateCreatedFrom: '',
      dateCreatedTo: '',
      searchTerm: '',
      followUpCount: {
        min: '',
        max: ''
      },
      tags: [],
      icpScore: {
        min: '',
        max: ''
      }
    });
    setIsSearchApplied(false);
    setShowMyLeadsOnly(false);
    setShowFollowUpsOnly(false);
    setShowMissedFollowUpsOnly(false);
  };

  const applySearch = () => {
    setIsSearchApplied(true);
    // The filtering happens automatically through the filteredLeads computed value
  };

  const handleQuickSearch = () => {
    if (quickSearchTerm.trim()) {
      setFilters(prev => ({ ...prev, searchTerm: quickSearchTerm.trim() }));
      setIsSearchApplied(true);
      setShowSearchModal(false);
    }
  };

  const clearQuickSearch = () => {
    setQuickSearchTerm('');
    setFilters(prev => ({ ...prev, searchTerm: '' }));
    setIsSearchApplied(false);
    setShowSearchModal(false);
  };

  return (
    <div>
        <div className="sticky top-0 z-[60] bg-white/95 backdrop-blur -mx-1.5 sm:-mx-4 px-1.5 sm:px-4 pt-0 pb-2 mb-2 flex flex-col sm:flex-row justify-between sm:items-center gap-2 sm:gap-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-4 min-w-0">
                <h2 className="text-xl sm:text-2xl font-bold text-slate-800 truncate">{title}</h2>
                <div className="flex items-center gap-2 sm:gap-3 text-xs sm:text-sm flex-wrap">
                    <div className="flex items-center gap-1 px-3 py-1 bg-blue-100 text-blue-800 rounded-full">
                        <span className="font-semibold">Total:</span>
                        <span className="font-bold">{isSearchingAllLeads ? filteredLeads.length : props.leads.length}</span>
                    </div>
                           {selectedFilteredLeads.length > 0 && (
                               <div className="flex items-center gap-1 px-3 py-1 bg-green-100 text-green-800 rounded-full">
                                   <span className="font-semibold">Selected:</span>
                                   <span className="font-bold">{selectedFilteredLeads.length}</span>
                               </div>
                           )}
                    {filteredLeads.length !== sourceLeads.length && (
                        <div className="flex items-center gap-1 px-3 py-1 bg-orange-100 text-orange-800 rounded-full">
                            <span className="font-semibold">Filtered:</span>
                            <span className="font-bold">{filteredLeads.length}</span>
                        </div>
                    )}
                </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0 flex-wrap">
                <button 
                    onClick={() => setShowFilters(!showFilters)} 
                    className="app-icon-btn flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 min-h-[36px]"
                >
                    <svg className="h-3.5 w-3.5 sm:h-4 sm:w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.207A1 1 0 013 6.5V4z" />
                    </svg>
                    <span className="hidden sm:inline">Filters</span>
                </button>
                <div className="flex-grow sm:flex-grow-0 flex items-center p-0.5 sm:p-1 bg-slate-200 rounded-lg mobile-view-selector">
                    <button 
                        onClick={() => setViewMode('mobile-cards')} 
                        aria-label="Mobile cards view"
                        className={`app-icon-btn p-1.5 rounded-md transition-colors w-full sm:w-auto ${
                            viewMode === 'mobile-cards' 
                                ? 'bg-white shadow text-blue-600' 
                                : 'hover:bg-slate-100 text-slate-600'
                        }`}
                        title="Mobile Cards View"
                    >
                        <svg className="h-5 w-5 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                        </svg>
                    </button>
                    <button 
                        onClick={() => setViewMode('compact')} 
                        aria-label="Compact view"
                        className={`app-icon-btn p-1.5 rounded-md transition-colors w-full sm:w-auto ${
                            viewMode === 'compact' 
                                ? 'bg-white shadow text-blue-600' 
                                : 'hover:bg-slate-100 text-slate-600'
                        }`}
                        title="Compact Table View"
                    >
                        <svg className="h-5 w-5 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M3 14h18m-9-4v8m-7 0V4a1 1 0 011-1h16a1 1 0 011 1v16a1 1 0 01-1 1H4a1 1 0 01-1-1z" />
                        </svg>
                    </button>
                    <button 
                        onClick={() => setViewMode('board')} 
                        aria-label="Board view"
                        className={`app-icon-btn p-1.5 rounded-md transition-colors w-full sm:w-auto ${
                            viewMode === 'board' 
                                ? 'bg-white shadow text-blue-600' 
                                : 'hover:bg-slate-100 text-slate-600'
                        }`}
                        title="Board View"
                    >
                        <Squares2x2Icon className="h-5 w-5 mx-auto" />
                    </button>
                </div>
                <button onClick={props.onImportLeads} className="app-icon-btn flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 min-h-[36px]">
                    <UploadIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> <span className="hidden sm:inline">Import</span>
                </button>
            </div>
        </div>

        {/* Quick Category Filters — original desktop pills; wrap on mobile */}
        <div className="mb-4 sm:mb-6">
          <div className="flex flex-wrap gap-2 items-center">
            <span className="text-sm font-medium text-slate-600 mr-1 flex-shrink-0 hidden sm:inline">Quick Filters:</span>
            {/* My Leads Button */}
            {props.currentUser && (
              <button
                onClick={() => setShowMyLeadsOnly(!showMyLeadsOnly)}
                className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium rounded-full transition-colors flex-shrink-0 ${
                  showMyLeadsOnly
                    ? 'bg-indigo-100 text-indigo-800 border-2 border-indigo-300'
                    : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200'
                }`}
                title="Show only leads assigned to you"
              >
                My Leads
              </button>
            )}
            {/* Follow Ups Button - Yellow Highlight */}
            <button
              onClick={() => {
                setShowFollowUpsOnly(!showFollowUpsOnly);
                if (!showFollowUpsOnly) {
                  setShowMissedFollowUpsOnly(false); // Deselect missed follow-ups when selecting follow-ups
                }
              }}
              className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium rounded-full transition-colors flex-shrink-0 ${
                showFollowUpsOnly
                  ? 'bg-yellow-300 text-yellow-900 border-2 border-yellow-500 shadow-md font-semibold'
                  : 'bg-yellow-100 text-yellow-800 border border-yellow-300 hover:bg-yellow-200'
              }`}
              title="Show only leads with follow-ups"
            >
              Follow Ups
            </button>
            {/* Missed Follow Ups Button - Orange/Red Highlight */}
            <button
              onClick={() => {
                setShowMissedFollowUpsOnly(!showMissedFollowUpsOnly);
                if (!showMissedFollowUpsOnly) {
                  setShowFollowUpsOnly(false); // Deselect follow-ups when selecting missed follow-ups
                }
              }}
              className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium rounded-full transition-colors flex-shrink-0 ${
                showMissedFollowUpsOnly
                  ? 'bg-orange-300 text-orange-900 border-2 border-orange-500 shadow-md font-semibold'
                  : 'bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200'
              }`}
              title="Show only leads with missed follow-ups"
            >
              Missed Follow Ups
            </button>
            <button
              onClick={() => setFilters(prev => ({ ...prev, category: [] }))}
              className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium rounded-full transition-colors flex-shrink-0 ${
                filters.category.length === 0
                  ? 'bg-blue-100 text-blue-800 border-2 border-blue-300'
                  : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200'
              }`}
            >
              All Categories
            </button>
            {uniqueCategories.map((category: string) => (
              <button
                key={category}
                onClick={() => {
                  const isSelected = filters.category.includes(category);
                  if (isSelected) {
                    // Remove from selection
                    setFilters(prev => ({ 
                      ...prev, 
                      category: prev.category.filter(c => c !== category) 
                    }));
                  } else {
                    // Add to selection
                    setFilters(prev => ({ 
                      ...prev, 
                      category: [...prev.category, category] 
                    }));
                  }
                }}
                className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs sm:text-sm font-medium rounded-full transition-colors flex-shrink-0 ${
                  filters.category.includes(category)
                    ? `${categoryColors[category as AgentCategory]} border-2 border-current`
                    : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200'
                }`}
              >
                {category as string}
              </button>
            ))}
            {filters.category.length > 0 && (
              <button
                onClick={() => setFilters(prev => ({ ...prev, category: [] }))}
                className="px-2 py-1 text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded-full hover:bg-red-100 transition-colors"
                title="Clear category filters"
              >
                ✕ Clear
              </button>
            )}
          </div>
          {filters.category.length > 0 && (
            <div className="mt-2 text-sm text-slate-600">
              Showing leads with categories: <span className="font-medium">{filters.category.join(', ')}</span>
            </div>
          )}
        </div>

        {/* Your Assigned Leads — visible on desktop, mobile, and PWA */}
        {isUserFilteredView && (
          <div
            className={`lead-scope-banner mb-4 sm:mb-6 ${
              isSearchingAllLeads ? 'lead-scope-banner--amber' : 'lead-scope-banner--blue'
            }`}
            role="status"
            aria-live="polite"
            data-testid="assigned-leads-banner"
          >
            <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
              <div className="flex-shrink-0 mt-0.5" aria-hidden>
                <svg className={`h-5 w-5 ${isSearchingAllLeads ? 'text-amber-600' : 'text-blue-600'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className={`text-sm font-semibold ${isSearchingAllLeads ? 'text-amber-900' : 'text-blue-800'}`}>
                  {isSearchingAllLeads ? 'Search results include all matching leads' : 'Your Assigned Leads'}
                </h3>
                <p className={`text-xs sm:text-sm mt-1 leading-snug ${isSearchingAllLeads ? 'text-amber-800' : 'text-blue-700'}`}>
                  {isSearchingAllLeads ? (
                    <>
                      Results are grouped: <strong>your leads</strong>, then leads <strong>created by you</strong> (assigned to another AM), then <strong>not connected</strong> leads. You can only edit leads where you are the current Account Manager.
                    </>
                  ) : (
                    <>
                      You are seeing leads where you are assigned as <strong>Account Manager</strong>. Use Filters (for example City) to view all matching leads.
                    </>
                  )}
                </p>
                {isSearchingAllLeads && (
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                      Your leads: {ownLeads.length}
                    </span>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-200 text-sky-950">
                      Created by you: {createdByMeLeads.length}
                    </span>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-200 text-amber-900">
                      Not connected: {unrelatedLeads.length}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Filter Panel */}
        {showFilters && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 shadow-sm">
                <div className="mb-4">
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="text-lg font-semibold text-blue-800">Filter Leads</h3>
                            <p className="text-sm text-slate-600 mt-1">Apply multiple filters and search to find specific leads</p>
                        </div>
                        {(() => {
                            const activeFiltersCount = [
                                filters.status.length,
                                filters.category.length,
                                filters.leadSource.length,
                                filters.accountManager.length,
                                filters.salesPerson.length,
                                filters.createdBy.length,
                                filters.city.length,
                                filters.state.length,
                                filters.country.length,
                                filters.countryInterest.length,
                                filters.tags.length,
                                filters.icpScore.min ? 1 : 0,
                                filters.icpScore.max ? 1 : 0,
                                filters.dateCreatedFrom ? 1 : 0,
                                filters.dateCreatedTo ? 1 : 0,
                                filters.searchTerm ? 1 : 0,
                                filters.followUpCount.min ? 1 : 0,
                                filters.followUpCount.max ? 1 : 0
                            ].reduce((sum, count) => sum + count, 0);
                            
                            return activeFiltersCount > 0 ? (
                                <div className="flex items-center gap-2">
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-100 text-indigo-800">
                                        {activeFiltersCount} filter{activeFiltersCount !== 1 ? 's' : ''} active
                                    </span>
                                </div>
                            ) : null;
                        })()}
                    </div>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {/* Search */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Search</label>
                        <input
                            type="text"
                            placeholder="Search in agency, contact, phone, email, city, tags..."
                            value={filters.searchTerm}
                            onChange={(e) => {
                                setFilters(prev => ({ ...prev, searchTerm: e.target.value }));
                                setIsSearchApplied(false); // Reset search applied state when typing
                            }}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                        />
                    </div>

                    {/* Status */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
                        <MultiSelect
                            options={uniqueStatuses.map(status => ({ value: status, label: status }))}
                            selectedValues={filters.status}
                            onChange={(values) => setFilters(prev => ({ ...prev, status: values }))}
                            placeholder="All Statuses"
                        />
                    </div>

                    {/* Category */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Category</label>
                        <MultiSelect
                            options={uniqueCategories.map(category => ({ value: category, label: category }))}
                            selectedValues={filters.category}
                            onChange={(values) => setFilters(prev => ({ ...prev, category: values }))}
                            placeholder="All Categories"
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Lead Source</label>
                        <MultiSelect
                            options={uniqueLeadSources.map(source => ({ value: source, label: source }))}
                            selectedValues={filters.leadSource}
                            onChange={(values) => setFilters(prev => ({ ...prev, leadSource: values }))}
                            placeholder="All Sources"
                        />
                    </div>

                    {/* Account Manager */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Account Manager</label>
                        <MultiSelect
                            options={uniqueAccountManagers.map(manager => ({ 
                                value: manager, 
                                label: manager
                                  ? formatNameWithEmail(manager as string, props.availableUsers || [])
                                  : 'Unassigned'
                            }))}
                            selectedValues={filters.accountManager}
                            onChange={(values) => setFilters(prev => ({ ...prev, accountManager: values }))}
                            placeholder="All Account Managers"
                        />
                    </div>

                    {/* Sales Person */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Sales Person</label>
                        <MultiSelect
                            options={uniqueSalesPersons.map(sales => ({ 
                                value: sales, 
                                label: getUserDisplayName(sales as string, props.availableUsers || [])
                            }))}
                            selectedValues={filters.salesPerson}
                            onChange={(values) => setFilters(prev => ({ ...prev, salesPerson: values }))}
                            placeholder="All Sales Persons"
                        />
                    </div>

                    {/* Created By */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Created By</label>
                        <MultiSelect
                            options={uniqueCreatedBy.map(creator => ({ 
                                value: creator, 
                                label: getUserDisplayName(creator as string, props.availableUsers || [])
                            }))}
                            selectedValues={filters.createdBy}
                            onChange={(values) => setFilters(prev => ({ ...prev, createdBy: values }))}
                            placeholder="All Creators"
                        />
                    </div>

                    {/* Country first so State and City can be limited to that country */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Country</label>
                        <MultiSelect
                            options={uniqueCountries.map(country => ({ value: country, label: country }))}
                            selectedValues={filters.country}
                            onChange={(values) => {
                                const allowedStates = new Set(getStateOptionsForCountries(values).map((state) => state.toLowerCase()));
                                setFilters(prev => {
                                    const nextStates = prev.state.filter(state => allowedStates.has(state.toLowerCase()));
                                    const allowedCities = new Set(
                                      getCityOptionsForStates(nextStates, contactLocations, values).map((city) => city.toLowerCase())
                                    );
                                    return {
                                    ...prev,
                                    country: values,
                                    state: nextStates,
                                    city: prev.city.filter(city => allowedCities.has(city.toLowerCase()))
                                    };
                                });
                            }}
                            placeholder="All Countries"
                        />
                    </div>

                    {/* State — after Country */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">State</label>
                        <MultiSelect
                            options={uniqueStates.map(state => ({ value: state, label: state }))}
                            selectedValues={filters.state}
                            onChange={(values) => {
                                const allowedCities = new Set(
                                  getCityOptionsForStates(values, contactLocations, filters.country).map((city) => city.toLowerCase())
                                );
                                setFilters(prev => ({
                                    ...prev,
                                    state: values,
                                    city: prev.city.filter(city => allowedCities.has(city.toLowerCase()))
                                }));
                            }}
                            placeholder={filters.country.length ? `States in ${filters.country.join(', ')}` : 'All States'}
                        />
                    </div>

                    {/* City — options depend on selected Country / State */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">City</label>
                        <MultiSelect
                            key={`city-${filters.country.join('|')}-${filters.state.join('|')}`}
                            options={uniqueCities.map(city => ({ value: city, label: city }))}
                            selectedValues={filters.city}
                            onChange={(values) => setFilters(prev => ({ ...prev, city: values }))}
                            placeholder={
                              filters.state.length
                                ? `Cities in ${filters.state.join(', ')}`
                                : filters.country.length
                                  ? `Cities in ${filters.country.join(', ')}`
                                  : 'All Cities'
                            }
                        />
                    </div>

                    {/* Country Interest */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">🌍 Country Interested In</label>
                        <MultiSelect
                            options={uniqueCountryInterests.map((country: string) => {
                                const flagMap: Record<string, string> = {
                                    'Canada': '🇨🇦',
                                    'UK': '🇬🇧',
                                    'USA': '🇺🇸'
                                };
                                return { 
                                    value: country, 
                                    label: flagMap[country] || country 
                                };
                            })}
                            selectedValues={filters.countryInterest}
                            onChange={(values) => setFilters(prev => ({ ...prev, countryInterest: values }))}
                            placeholder="All Countries"
                        />
                    </div>

                    {/* Date Created From */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Created From</label>
                        <input
                            type="date"
                            value={filters.dateCreatedFrom}
                            onChange={(e) => setFilters(prev => ({ ...prev, dateCreatedFrom: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                        />
                    </div>

                    {/* Date Created To */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Created To</label>
                        <input
                            type="date"
                            value={filters.dateCreatedTo}
                            onChange={(e) => setFilters(prev => ({ ...prev, dateCreatedTo: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                        />
                    </div>

                    {/* Follow Up Count Filter */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Follow Up Count</label>
                        <div className="flex gap-2">
                            <input
                                type="number"
                                placeholder="Min"
                                value={filters.followUpCount.min}
                                onChange={(e) => setFilters(prev => ({ 
                                    ...prev, 
                                    followUpCount: { ...prev.followUpCount, min: e.target.value }
                                }))}
                                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                                min="0"
                            />
                            <span className="flex items-center text-slate-500">to</span>
                            <input
                                type="number"
                                placeholder="Max"
                                value={filters.followUpCount.max}
                                onChange={(e) => setFilters(prev => ({ 
                                    ...prev, 
                                    followUpCount: { ...prev.followUpCount, max: e.target.value }
                                }))}
                                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                                min="0"
                            />
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                            Filter by number of follow-ups
                        </div>
                    </div>

                    {/* Special Tags Filter */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Special Tags</label>
                        <MultiSelect
                            options={uniqueTags.map(tag => ({ value: tag, label: tag }))}
                            selectedValues={filters.tags}
                            onChange={(values) => setFilters(prev => ({ ...prev, tags: values }))}
                            placeholder="All Tags"
                        />
                    </div>

                    {/* ICP Score Filter */}
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">ICP Score</label>
                        <div className="flex gap-2">
                            <input
                                type="number"
                                inputMode="numeric"
                                placeholder="Min"
                                value={filters.icpScore.min}
                                onChange={(e) => {
                                    const parsed = parseIcpScoreInput(e.target.value);
                                    setFilters(prev => ({
                                        ...prev,
                                        icpScore: { ...prev.icpScore, min: parsed === '' ? '' : String(parsed) }
                                    }));
                                }}
                                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                                min={0}
                                max={10}
                                step={1}
                            />
                            <span className="flex items-center text-slate-500">to</span>
                            <input
                                type="number"
                                inputMode="numeric"
                                placeholder="Max"
                                value={filters.icpScore.max}
                                onChange={(e) => {
                                    const parsed = parseIcpScoreInput(e.target.value);
                                    setFilters(prev => ({
                                        ...prev,
                                        icpScore: { ...prev.icpScore, max: parsed === '' ? '' : String(parsed) }
                                    }));
                                }}
                                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                                min={0}
                                max={10}
                                step={1}
                            />
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                            Filter by ICP Score range (0-10)
                        </div>
                    </div>
                </div>

                {/* Search and Action Buttons */}
                <div className="mt-6 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
                    <div className="text-sm text-slate-600">
                        Showing {filteredLeads.length} of {sourceLeads.length} leads
                        {isSearchingAllLeads ? ' (all matching leads — edit only your own)' : ''}
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={applySearch}
                            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                                isSearchApplied 
                                    ? 'text-white bg-green-600 hover:bg-green-700' 
                                    : 'text-white bg-indigo-600 hover:bg-indigo-700'
                            }`}
                        >
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                            {isSearchApplied ? 'Search Applied' : 'Search Leads'}
                        </button>
                        <button
                            onClick={clearFilters}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors"
                        >
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            Clear All
                        </button>
                        
        {/* Bulk Action Buttons for Admins */}
        {props.isAdmin && selectedFilteredLeads.length > 0 && (
            <div className="flex flex-wrap gap-2">
                <button
                    onClick={() => setShowBulkAssignModal(true)}
                    className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
                >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                    <span className="hidden sm:inline">Assign Selected</span><span className="sm:hidden">Assign</span> ({selectedFilteredLeads.length})
                </button>
                
                {/* Bulk Status Change Button for SuperAdmin Only */}
                {props.isAdmin && props.userRole === 'SuperAdmin' && (
                    <button
                        onClick={() => {
                            // Create a simple status selection dialog
                            const statusOptions = LEAD_STATUSES.map(status => `<option value="${status}">${status}</option>`).join('');
                            
                            const dialog = document.createElement('div');
                            dialog.innerHTML = `
                                <div style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); z-index: 1000; display: flex; align-items: center; justify-content: center;">
                                    <div style="background: white; padding: 20px; border-radius: 8px; min-width: 400px;">
                                        <h3 style="margin: 0 0 15px 0; font-size: 18px; font-weight: bold;">Change Status for ${selectedFilteredLeads.length} Selected Leads</h3>
                                        <div style="margin-bottom: 20px;">
                                            <label style="display: block; margin-bottom: 5px; font-weight: 500;">Select New Status:</label>
                                            <select id="statusSelect" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;">
                                                <option value="">Select Status</option>
                                                ${statusOptions}
                                            </select>
                                        </div>
                                        <div style="display: flex; gap: 10px; justify-content: flex-end;">
                                            <button id="cancelBtn" style="padding: 8px 16px; border: 1px solid #ccc; background: white; border-radius: 4px; cursor: pointer;">Cancel</button>
                                            <button id="changeBtn" style="padding: 8px 16px; background: #4f46e5; color: white; border: none; border-radius: 4px; cursor: pointer;">Change Status</button>
                                        </div>
                                    </div>
                                </div>
                            `;
                            
                            document.body.appendChild(dialog);
                            
                            // Handle events
                            dialog.querySelector('#cancelBtn')?.addEventListener('click', () => {
                                document.body.removeChild(dialog);
                            });
                            
                            dialog.querySelector('#changeBtn')?.addEventListener('click', async () => {
                                const statusSelect = dialog.querySelector('#statusSelect') as HTMLSelectElement;
                                const newStatus = statusSelect.value;
                                
                                if (!newStatus) {
                                    alert('Please select a status first');
                                    return;
                                }
                                
                                const confirmMessage = `Are you sure you want to change the status of ${selectedFilteredLeads.length} selected leads to "${newStatus}"?\n\nThis action will update all selected leads.`;
                                
                                if (confirm(confirmMessage)) {
                                    try {
                                        const { updateLead } = await import('../services/leadsService');
                                        let successCount = 0;
                                        let errorCount = 0;
                                        
                                        console.log(`🔄 Starting bulk status change for ${selectedFilteredLeads.length} leads to ${newStatus}`);
                                        
                                        for (const leadId of selectedFilteredLeads) {
                                            try {
                                                await updateLead(leadId, {
                                                    status: newStatus as LeadStatus
                                                });
                                                successCount++;
                                            } catch (error) {
                                                errorCount++;
                                                console.error(`❌ Failed to update lead ${leadId}:`, error);
                                            }
                                        }
                                        
                                        console.log(`✅ Bulk status change complete: ${successCount} successful, ${errorCount} failed`);
                                        alert(`✅ Successfully changed status for ${successCount} leads to "${newStatus}"!\n\nPage will refresh to show changes.`);
                                        
                                        document.body.removeChild(dialog);
                                        
                                        setTimeout(() => {
                                            window.location.reload();
                                        }, 1000);
                                    } catch (error) {
                                        console.error('❌ Error in bulk status change:', error);
                                        alert(`❌ Error: ${error}`);
                                        document.body.removeChild(dialog);
                                    }
                                }
                            });
                        }}
                        className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white bg-purple-600 rounded-md hover:bg-purple-700 transition-colors"
                    >
                        <svg className="h-3.5 w-3.5 sm:h-4 sm:w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
                        </svg>
                        <span className="hidden sm:inline">Change Status</span><span className="sm:hidden">Status</span> ({selectedFilteredLeads.length})
                    </button>
                )}
                
                <button
                    onClick={() => {
                        const confirmMessage = `Are you sure you want to delete ${selectedFilteredLeads.length} selected leads?\n\nThis action cannot be undone!`;
                        if (confirm(confirmMessage)) {
                            props.onBulkDeleteLeads?.(selectedFilteredLeads);
                        }
                    }}
                    className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700 transition-colors"
                >
                    <svg className="h-3.5 w-3.5 sm:h-4 sm:w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                    <span className="hidden sm:inline">Delete Selected</span><span className="sm:hidden">Delete</span> ({selectedFilteredLeads.length})
                </button>
            </div>
        )}

        {/* Quick Assign Filtered Leads Button for Admins */}
        {props.isAdmin && (
            <div className="mt-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                <h3 className="text-sm font-semibold text-yellow-800 mb-2">🚀 Quick Assign Filtered Leads</h3>
                <p className="text-sm text-yellow-700 mb-3">Assign {filteredLeads.length} filtered leads to any user as Account Manager</p>
                <div className="flex gap-2 items-center">
                    <select
                        id="quickAssignUser"
                        className="px-3 py-2 border border-yellow-300 rounded-md focus:ring-yellow-500 focus:border-yellow-500"
                    >
                        <option value="">Select User</option>
                        {props.availableUsers?.map(user => (
                            <option key={user.id} value={user.email}>
                                {user.name} ({user.email})
                            </option>
                        ))}
                    </select>
                    <button
                        onClick={async () => {
                            const select = document.getElementById('quickAssignUser') as HTMLSelectElement;
                            const selectedUser = select.value;
                            
                            if (!selectedUser) {
                                alert('Please select a user first!');
                                return;
                            }
                            
                            const confirmMessage = `Are you sure you want to assign ${filteredLeads.length} filtered leads to ${selectedUser} as Account Manager?\n\nThis will overwrite existing assignments!`;
                            
                            if (confirm(confirmMessage)) {
                                try {
                                    const { updateLead } = await import('../services/leadsService');
                                    let successCount = 0;
                                    let errorCount = 0;
                                    
                                    console.log(`🚀 Starting bulk assignment of ${filteredLeads.length} filtered leads to ${selectedUser}`);
                                    
                                    for (const lead of filteredLeads) {
                                        try {
                                            await updateLead(lead.id, {
                                                accountManager: selectedUser
                                            });
                                            successCount++;
                                        } catch (error) {
                                            errorCount++;
                                            console.error(`❌ Failed to assign lead ${lead.id}:`, error);
                                        }
                                    }
                                    
                                    console.log(`🚀 Assignment complete: ${successCount} successful, ${errorCount} failed`);
                                    alert(`✅ Successfully assigned ${successCount} filtered leads to ${selectedUser}!\n\nPage will refresh to show changes.`);
                                    
                                    setTimeout(() => {
                                        window.location.reload();
                                    }, 1000);
                                    
                                } catch (error) {
                                    console.error('❌ Error in bulk assignment:', error);
                                    alert(`❌ Error: ${error}`);
                                }
                            }
                        }}
                        className="px-4 py-2 bg-yellow-600 text-white rounded-md hover:bg-yellow-700 transition-colors font-medium"
                    >
                        Assign {filteredLeads.length} Filtered Leads
                    </button>
                </div>
            </div>
        )}
                    </div>
                </div>
            </div>
        )}

        {/* Quick Search Modal */}
        {showSearchModal && (
            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[90]">
                <div className="bg-white rounded-lg p-6 w-full max-w-md mx-4">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-semibold text-gray-900">Search Leads</h3>
                        <button
                            onClick={() => setShowSearchModal(false)}
                            className="text-gray-400 hover:text-gray-600"
                        >
                            <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                    
                    <div className="space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                                Search by name, email, phone, or address
                            </label>
                            <input
                                type="text"
                                value={quickSearchTerm}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setQuickSearchTerm(val);
                                    // Live search update
                                    setFilters(prev => ({ ...prev, searchTerm: val }));
                                    if (val.trim()) setIsSearchApplied(true);
                                }}
                                placeholder="Enter agency name, contact name, phone, email, or address..."
                                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
                                autoFocus
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        handleQuickSearch();
                                    }
                                    if (e.key === 'Escape') {
                                        setShowSearchModal(false);
                                    }
                                }}
                            />
                            <p className="text-xs text-gray-500 mt-1">
                                Searches across agency name, contact details, phone numbers, emails, addresses, remarks, and website
                            </p>
                            {quickSearchTerm.trim().length >= 2 && (
                                <div className="mt-3 p-2 bg-blue-50 rounded-md border border-blue-100 animate-pulse">
                                    <p className="text-xs font-medium text-blue-700 flex items-center gap-2">
                                        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                        </svg>
                                        Live filtering active: {filteredLeads.length} matches found
                                    </p>
                                </div>
                            )}
                        </div>
                        
                        <div className="flex gap-2 justify-end">
                            <button
                                onClick={() => setShowSearchModal(false)}
                                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-md hover:bg-gray-200 transition-colors"
                            >
                                Cancel
                            </button>
                            {quickSearchTerm && (
                                <button
                                    onClick={clearQuickSearch}
                                    className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-md hover:bg-gray-200 transition-colors"
                                >
                                    Clear Search
                                </button>
                            )}
                            <button
                                onClick={handleQuickSearch}
                                disabled={!quickSearchTerm.trim()}
                                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors"
                            >
                                Search
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        )}

        {/* Pagination Controls moved to after each view */}
      
        {/* Render appropriate view based on viewMode */}
        {viewMode === 'mobile-cards' && (
          <>
            <MobileCardsView 
              leads={paginatedLeads}
              onSelectLead={props.onSelectLead}
              onAddLead={props.onAddLead}
              isAdmin={props.isAdmin}
              selectedLeads={props.selectedLeads || []}
              onToggleLeadSelection={props.onToggleLeadSelection || (() => {})}
              availableUsers={props.availableUsers || []}
              onAssignLead={props.onAssignLead}
              currentUser={props.currentUser}
            />
            
            {/* Pagination Controls for Mobile Cards View - Always show for all users */}
            {filteredLeads.length > 0 && totalPages > 1 && (
              <SimplePagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredLeads.length}
                itemsPerPage={leadsPerPage}
                onPageChange={setCurrentPage}
                onItemsPerPageChange={setLeadsPerPage}
                startIndex={startIndex}
                endIndex={endIndex}
              />
            )}
            {/* Show pagination info even when only one page */}
            {filteredLeads.length > 0 && totalPages === 1 && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 shadow-sm mt-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-slate-600">
                    Showing all {filteredLeads.length} leads
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-slate-600">Show</span>
                    <select
                      value={leadsPerPage}
                      onChange={(e) => setLeadsPerPage(parseInt(e.target.value))}
                      className="px-2 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                    <span className="text-sm text-slate-600">per page</span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        
        {viewMode === 'list' && (
          <>
            <ListView 
              leads={paginatedLeads}
              onSelectLead={props.onSelectLead}
              onMeetingCheckIn={props.onMeetingCheckIn}
              meetingCheckIns={props.meetingCheckIns}
              currentUser={props.currentUser}
              onAddLead={props.onAddLead}
              isAdmin={props.isAdmin}
              selectedLeads={props.selectedLeads || []}
              onToggleLeadSelection={props.onToggleLeadSelection || (() => {})}
              onSelectAllLeads={props.onSelectAllLeads || (() => {})}
              onSelectVisibleLeads={props.onSelectVisibleLeads || (() => {})}
              availableUsers={props.availableUsers || []}
              onAssignLead={props.onAssignLead}
            />
            
            {/* Pagination Controls for List View - Always show for all users */}
            {filteredLeads.length > 0 && totalPages > 1 && (
              <ListPagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredLeads.length}
                itemsPerPage={leadsPerPage}
                onPageChange={setCurrentPage}
                onItemsPerPageChange={setLeadsPerPage}
                startIndex={startIndex}
                endIndex={endIndex}
                paginatedLeads={paginatedLeads}
                selectedLeads={props.selectedLeads || []}
                filteredLeads={filteredLeads}
                onSelectVisibleLeads={handleSelectVisibleLeads}
                onSelectAllFilteredLeads={handleSelectAllFilteredLeads}
              />
            )}
            {/* Show pagination info even when only one page */}
            {filteredLeads.length > 0 && totalPages === 1 && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 shadow-sm mt-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-slate-600">
                    Showing all {filteredLeads.length} leads
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2">
                      <label className="text-sm font-medium text-slate-700">Show:</label>
                      <select
                        value={leadsPerPage}
                        onChange={(e) => setLeadsPerPage(Number(e.target.value))}
                        className="px-3 py-1 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 text-sm"
                      >
                        <option value={5}>5 per page</option>
                        <option value={10}>10 per page</option>
                        <option value={25}>25 per page</option>
                        <option value={50}>50 per page</option>
                        <option value={100}>100 per page</option>
                      </select>
                    </div>
                    {/* Selection Controls for single page */}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleSelectVisibleLeads}
                        className="px-3 py-1 text-sm font-medium text-indigo-600 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 transition-colors"
                      >
                        {paginatedLeads.every(lead => (props.selectedLeads || []).includes(lead.id)) 
                          ? 'Deselect Page' 
                          : 'Select Page'
                        }
                      </button>
                      <button
                        onClick={handleSelectAllFilteredLeads}
                        className="px-3 py-1 text-sm font-medium text-green-600 bg-green-50 border border-green-200 rounded-md hover:bg-green-100 transition-colors"
                      >
                        {filteredLeads.every(lead => (props.selectedLeads || []).includes(lead.id)) 
                          ? 'Deselect Filtered' 
                          : `Select All Filtered (${filteredLeads.length})`
                        }
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        
        {viewMode === 'board' && (
          <>
            <BoardView 
              leads={paginatedLeads}
              onSelectLead={props.onSelectLead}
              onAddLead={props.onAddLead}
              isAdmin={props.isAdmin}
              selectedLeads={props.selectedLeads || []}
              onToggleLeadSelection={props.onToggleLeadSelection || (() => {})}
              availableUsers={props.availableUsers || []}
              onAssignLead={props.onAssignLead}
              currentUser={props.currentUser}
            />
            
            {/* Pagination Controls for Board View - Always show for all users */}
            {filteredLeads.length > 0 && totalPages > 1 && (
              <SimplePagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredLeads.length}
                itemsPerPage={leadsPerPage}
                onPageChange={setCurrentPage}
                onItemsPerPageChange={setLeadsPerPage}
                startIndex={startIndex}
                endIndex={endIndex}
              />
            )}
            {/* Show pagination info even when only one page */}
            {filteredLeads.length > 0 && totalPages === 1 && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 shadow-sm mt-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-slate-600">
                    Showing all {filteredLeads.length} leads
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-slate-600">Show</span>
                    <select
                      value={leadsPerPage}
                      onChange={(e) => setLeadsPerPage(parseInt(e.target.value))}
                      className="px-2 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                    <span className="text-sm text-slate-600">per page</span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        
        {viewMode === 'compact' && (
          <>
            <CompactLeadList
              {...props}
              leads={paginatedLeads}
              onUpdateLead={props.onUpdateLead}
              onFilterByCity={(city) => {
                const value = String(city || '').trim();
                if (!value) return;
                setFilters((prev) => ({
                  ...prev,
                  city: prev.city.includes(value) ? prev.city : [...prev.city, value],
                }));
                setCurrentPage(1);
              }}
            />
            
            {/* Pagination Controls for Compact View - Always show for all users */}
            {filteredLeads.length > 0 && totalPages > 1 && (
              <SimplePagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredLeads.length}
                itemsPerPage={leadsPerPage}
                onPageChange={setCurrentPage}
                onItemsPerPageChange={setLeadsPerPage}
                startIndex={startIndex}
                endIndex={endIndex}
              />
            )}
            {/* Show pagination info even when only one page */}
            {filteredLeads.length > 0 && totalPages === 1 && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 shadow-sm mt-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-slate-600">
                    Showing all {filteredLeads.length} leads
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-slate-600">Show</span>
                    <select
                      value={leadsPerPage}
                      onChange={(e) => setLeadsPerPage(parseInt(e.target.value))}
                      className="px-2 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                    <span className="text-sm text-slate-600">per page</span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Bulk Assignment Modal */}
        {showBulkAssignModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-lg shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto">
              <div className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold text-slate-800">Bulk Assign Leads</h3>
                  <button
                    onClick={() => setShowBulkAssignModal(false)}
                    className="text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                
                <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                  <p className="text-sm text-blue-800">
                    <span className="font-semibold">{selectedFilteredLeads.length} leads</span> will be assigned
                    {filteredLeads.length !== props.leads.length && (
                      <span className="block mt-1 text-xs text-blue-600">
                        (Selected from {filteredLeads.length} filtered leads)
                      </span>
                    )}
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      Account Manager
                    </label>
                    <select
                      value={bulkAssignData.accountManager}
                      onChange={(e) => setBulkAssignData(prev => ({ ...prev, accountManager: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                    >
                      <option value="">Select Account Manager</option>
                      {props.availableUsers?.map(user => (
                        <option key={user.id} value={user.email}>
                          {user.name} ({user.email})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      Sales Person
                    </label>
                    <select
                      value={bulkAssignData.salesPerson}
                      onChange={(e) => setBulkAssignData(prev => ({ ...prev, salesPerson: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500"
                    >
                      <option value="">Select Sales Person</option>
                      {props.availableUsers?.map(user => (
                        <option key={user.id} value={user.email}>
                          {user.name} ({user.email})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex gap-3 mt-6">
                  <button
                    onClick={() => setShowBulkAssignModal(false)}
                    className="flex-1 px-4 py-2 text-sm font-medium text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      if (!bulkAssignData.accountManager && !bulkAssignData.salesPerson) {
                        alert('Please select at least one assignment (Account Manager or Sales Person)');
                        return;
                      }
                      
                      const confirmMessage = `Are you sure you want to assign ${selectedFilteredLeads.length} leads?\n\nAccount Manager: ${bulkAssignData.accountManager || 'Not assigned'}\nSales Person: ${bulkAssignData.salesPerson || 'Not assigned'}`;
                      
                      if (confirm(confirmMessage)) {
                        props.onBulkAssignLeads?.(selectedFilteredLeads, bulkAssignData.accountManager, bulkAssignData.salesPerson);
                        setShowBulkAssignModal(false);
                        setBulkAssignData({ accountManager: '', salesPerson: '' });
                      }
                    }}
                    className="flex-1 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
                  >
                    Assign Leads
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </div>
  );
};