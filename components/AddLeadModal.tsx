import React, { useCallback, useRef, useState } from 'react';
import { Modal } from './Modal';
import { ImageUploadOCR } from './ImageUploadOCR';
import { SuggestInput } from './SuggestInput';
import { ExtractAssignProvider, DroppableField, InputWithClear, LabelWithOcr, OcrInputRow, StickyExtractTool } from './ExtractAssign';
import { MultiSelect } from './MultiSelect';
import { getUserDisplayName } from '../utils/dataCleaning';
import {
  inferLocationFromCity,
  suggestAddresses,
  suggestCities,
  suggestCountries,
  suggestDesignations,
  suggestStates,
  type LocationSuggestion
} from '../utils/locationSuggest';
import { DEFAULT_CONTACT_COUNTRY } from '../utils/countriesAndCities';
import { IcpScoringModal, TRAINING_SCORE_ROWS, clampIcpScore, emptyTrainingCategoryScores } from './IcpScoringModal';
import type { Lead } from '../types';
import type { ExtractedLeadData } from '../services/ocrService';
import { LEAD_STATUSES, AGENT_CATEGORIES, LEAD_SOURCES } from '../types';
import { CountryInterestSelector } from './LeadDetailsModal';
import { LostReasonPicker } from './LostReasonPicker';
import { ensureCustomLostReason, isLostLeadStatus } from '../services/lostReasonMasterService';

const PHONE_RE = /^\d{10}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ExtraContact {
  id: string;
  name: string;
  phone: string;
  designation: string;
  email: string;
}

function createExtraContact(): ExtraContact {
  return {
    id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    phone: '',
    designation: '',
    email: '',
  };
}

function FieldMessage({
  message,
  tone = 'error',
}: {
  message?: string;
  tone?: 'error' | 'ok' | 'hint';
}) {
  if (!message) return null;
  const styles = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    hint: 'border-slate-200 bg-slate-50 text-slate-600',
  };
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`mt-2 rounded-lg border px-3 py-2 text-xs font-medium leading-5 ${styles[tone]}`}>
      {message}
    </p>
  );
}

interface AddLeadModalProps {
  onClose: () => void;
  onAddLead: (data: Partial<Lead>) => Promise<void | unknown>;
  currentUser: string | null;
  isAdmin: boolean;
  availableUsers: Array<{ id: string; name: string; email: string; role: string }>;
  availableTags: string[];
  onCreateTag?: (tagName: string) => Promise<string>;
}

export const AddLeadModal: React.FC<AddLeadModalProps> = ({
  onClose,
  onAddLead,
  currentUser,
  isAdmin,
  availableUsers,
  availableTags,
  onCreateTag
}) => {
  const [ocrError, setOcrError] = useState('');
  const [formData, setFormData] = useState({
    agencyName: '',
    contactName: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    state: '',
    country: DEFAULT_CONTACT_COUNTRY,
    alternateMobile: '',
    pocDesignation: '',
    status: 'New' as Lead['status'],
    agentCategory: 'Beginner' as Lead['agentCategory'],
    countryInterest: ['Canada'] as string[],
    leadSource: 'Website' as Lead['leadSource'],
    tags: [] as string[],
    accountManager: currentUser || '',
    salesPerson: currentUser || '',
    onboardingDate: '',
    potentialStudentsCount: '',
    remarks: '',
    lostReason: '',
    websiteLink: '',
    icpScore: undefined as number | undefined,
    trainingDate: '',
    trainingScore: undefined as number | undefined
  });
  const [extraContacts, setExtraContacts] = useState<ExtraContact[]>(() => [createExtraContact()]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formAlert, setFormAlert] = useState<string | null>(null);
  const formTopRef = useRef<HTMLFormElement>(null);
  const isPrimaryMobileValid = PHONE_RE.test(formData.phone.trim());
  const [newTagName, setNewTagName] = useState('');
  const [tagError, setTagError] = useState('');
  const [isCreatingTag, setIsCreatingTag] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ICP Score Modal States
  const [showIcpScoreModal, setShowIcpScoreModal] = useState(false);
  const [showTrainingScoreModal, setShowTrainingScoreModal] = useState(false);
  const [trainingCategoryScores, setTrainingCategoryScores] = useState(emptyTrainingCategoryScores);
  const [categoryScores, setCategoryScores] = useState<Record<string, number | ''>>({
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

  const handleInputChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field]) setFormErrors((prev) => ({ ...prev, [field]: '' }));
    if (formAlert) setFormAlert(null);
  };

  const handlePhoneChange = (field: string, value: string) => {
    const clean = value.replace(/\D/g, '').slice(0, 10);
    handleInputChange(field, clean);
    if (field === 'phone' && PHONE_RE.test(clean) && formErrors.email?.includes('required')) {
      setFormErrors((prev) => ({ ...prev, email: '' }));
    }
  };

  const handleEmailChange = (field: string, value: string) => {
    handleInputChange(field, value.trim().toLowerCase());
  };

  const scrollToFormAlert = () => {
    formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const scroller = formTopRef.current?.closest('.overflow-y-auto');
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  };

  const validateForm = () => {
    const errors: Record<string, string> = {};
    const phone = formData.phone.trim();
    const email = formData.email.trim();
    const phoneValid = PHONE_RE.test(phone);

    if (!formData.agencyName.trim()) errors.agencyName = 'Agency name is required.';
    if (!formData.accountManager.trim()) errors.accountManager = 'Account manager is required.';
    const studentsRaw = formData.potentialStudentsCount.trim();
    if (!studentsRaw) {
      errors.potentialStudentsCount = 'Potential students count is required.';
    } else if (!/^\d+$/.test(studentsRaw)) {
      errors.potentialStudentsCount = 'Enter numbers only.';
    }

    if (!phone) {
      errors.phone = 'Enter a 10-digit primary mobile number.';
    } else if (!phoneValid) {
      errors.phone = 'Primary mobile must be exactly 10 digits.';
    }

    if (!phoneValid && !email) {
      errors.email = 'Email is required until the primary mobile is a valid 10-digit number.';
    } else if (email && !EMAIL_RE.test(email)) {
      errors.email = 'Enter a valid email address.';
    }

    if (formData.alternateMobile.trim() && !PHONE_RE.test(formData.alternateMobile.trim())) {
      errors.alternateMobile = 'Alternate mobile must be exactly 10 digits.';
    }

    extraContacts.forEach((contact, index) => {
      const name = contact.name.trim();
      const phone = contact.phone.trim();
      const email = contact.email.trim();
      const designation = contact.designation.trim();
      if (!name && !phone && !email && !designation) return;
      const label = index === 0 ? 'Secondary contact' : `Contact ${index + 2}`;
      if (!name) errors[`extra_${contact.id}_name`] = `${label}: contact person name is required.`;
      if (!phone) errors[`extra_${contact.id}_phone`] = `${label}: enter a 10-digit contact number.`;
      else if (!PHONE_RE.test(phone)) errors[`extra_${contact.id}_phone`] = `${label}: contact number must be exactly 10 digits.`;
      if (email && !EMAIL_RE.test(email)) errors[`extra_${contact.id}_email`] = `${label}: enter a valid email address.`;
    });

    setFormErrors(errors);
    return errors;
  };

  const handleTagsChange = (values: string[]) => {
    setFormData((prev) => ({ ...prev, tags: values }));
  };

  const handleCreateNewTag = async () => {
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
      setFormData((prev) => ({ ...prev, tags: Array.from(new Set([...(prev.tags || []), created])) }));
      setNewTagName('');
    } catch (e) {
      setTagError(e instanceof Error ? e.message : 'Failed to add tag');
    } finally {
      setIsCreatingTag(false);
    }
  };

  const applyLocationSuggestion = (item: LocationSuggestion) => {
    setFormData((prev) => ({
      ...prev,
      address: item.address || prev.address,
      city: item.city || prev.city,
      state: item.state || prev.state,
      country: item.country || prev.country
    }));
    setFormErrors((prev) => ({ ...prev, address: '', city: '', state: '', country: '' }));
  };

  const handleOCRComplete = (extractedData: any) => {
    setFormData((prev) => {
      const next = { ...prev };
      if (extractedData.agencyName) next.agencyName = extractedData.agencyName;
      if (extractedData.contactName) next.contactName = extractedData.contactName;
      if (extractedData.phone) next.phone = extractedData.phone.replace(/\D/g, '').slice(-10);
      if (extractedData.email) next.email = extractedData.email;
      if (extractedData.address) next.address = extractedData.address;
      if (extractedData.city) next.city = extractedData.city;
      if (extractedData.state) next.state = extractedData.state;
      if (extractedData.country) next.country = extractedData.country;
      if (extractedData.alternateMobile) next.alternateMobile = extractedData.alternateMobile.replace(/\D/g, '').slice(-10);
      if (extractedData.pocDesignation) next.pocDesignation = extractedData.pocDesignation;
      if (extractedData.websiteLink) next.websiteLink = extractedData.websiteLink;
      if (extractedData.remarks) next.remarks = extractedData.remarks;
      if (next.city && (!next.state || !next.country)) {
        const inferred = inferLocationFromCity(next.city);
        if (!next.country && inferred.country) next.country = inferred.country;
        if (!next.state && inferred.state) next.state = inferred.state;
      }
      return next;
    });
    setOcrError('');
  };

  const handleAssignSnippet = useCallback((field: keyof ExtractedLeadData, value: string) => {
    if (field === 'phone' || field === 'alternateMobile') {
      const digits = value.replace(/\D/g, '').slice(-10);
      setFormData((prev) => ({ ...prev, [field]: digits }));
      if (formErrors[field]) setFormErrors((prev) => ({ ...prev, [field]: '' }));
      return;
    }
    if (field === 'email') {
      const email = value.trim().toLowerCase();
      setFormData((prev) => ({ ...prev, email }));
      if (formErrors.email) setFormErrors((prev) => ({ ...prev, email: '' }));
      return;
    }
    if (field === 'city') {
      const inferred = inferLocationFromCity(value);
      setFormData((prev) => ({
        ...prev,
        city: value,
        state: inferred.state || prev.state,
        country: inferred.country || prev.country
      }));
      return;
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field as string]) setFormErrors((prev) => ({ ...prev, [field]: '' }));
  }, [formErrors]);

  const citySuggestions = useCallback(
    (query: string) => suggestCities(query, formData.country),
    [formData.country]
  );
  const stateSuggestions = useCallback(
    (query: string) => suggestStates(query, formData.country),
    [formData.country]
  );
  const countrySuggestions = useCallback((query: string) => suggestCountries(query), []);
  const designationSuggestions = useCallback((query: string) => suggestDesignations(query), []);
  const addressSuggestions = useCallback((query: string) => suggestAddresses(query), []);

  const addExtraContact = () => {
    setExtraContacts((prev) => [...prev, createExtraContact()]);
  };

  const updateExtraContact = (id: string, field: keyof Omit<ExtraContact, 'id'>, value: string) => {
    const nextValue = field === 'phone'
      ? value.replace(/\D/g, '').slice(0, 10)
      : field === 'email'
        ? value.trim().toLowerCase()
        : value;
    setExtraContacts((prev) => prev.map((contact) => (
      contact.id === id ? { ...contact, [field]: nextValue } : contact
    )));
    const errorKey = `extra_${id}_${field}`;
    if (formErrors[errorKey]) setFormErrors((prev) => ({ ...prev, [errorKey]: '' }));
    if (formAlert) setFormAlert(null);
  };

  const removeExtraContact = (id: string) => {
    setExtraContacts((prev) => prev.filter((contact) => contact.id !== id));
    setFormErrors((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((key) => {
        if (key.startsWith(`extra_${id}_`)) delete next[key];
      });
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      const first = Object.values(errors)[0];
      setFormAlert(first);
      scrollToFormAlert();
      return;
    }
    if (isLostLeadStatus(formData.status) && !formData.lostReason.trim()) {
      setFormAlert('Please select or enter a Lost reason.');
      scrollToFormAlert();
      return;
    }
    setFormAlert(null);
    setIsSubmitting(true);
    try {
      if (isLostLeadStatus(formData.status) && formData.lostReason.trim()) {
        await ensureCustomLostReason(formData.lostReason.trim()).catch(() => null);
      }
      const contactId = `contact_${Date.now()}`;
      const additionalContacts = extraContacts
        .filter((contact) => contact.name.trim() || contact.phone.trim() || contact.designation.trim() || contact.email.trim())
        .map((contact, index) => ({
          id: `contact_${Date.now()}_${index + 1}`,
          name: contact.name.trim(),
          role: contact.designation.trim() || 'Contact',
          phone: contact.phone.trim(),
          email: contact.email.trim() || undefined,
          pocName: contact.name.trim() || undefined,
          pocDesignation: contact.designation.trim() || undefined,
        }));
      await onAddLead({
        agencyName: formData.agencyName.trim(),
        status: formData.status,
        agentCategory: formData.agentCategory,
        countryInterest: formData.countryInterest,
        leadSource: formData.leadSource,
        tags: formData.tags || [],
        accountManager: (isAdmin ? formData.accountManager.trim() : String(currentUser || '').trim()) || formData.accountManager.trim(),
        salesPerson: (isAdmin ? formData.salesPerson.trim() : String(currentUser || '').trim()) || undefined,
        remarks: formData.remarks.trim() || undefined,
        lostReason: isLostLeadStatus(formData.status) ? formData.lostReason.trim() || undefined : undefined,
        websiteLink: formData.websiteLink.trim() || undefined,
        icpScore: formData.icpScore ?? undefined,
        onboardingDate: formData.onboardingDate.trim() || undefined,
        applicants: formData.potentialStudentsCount.trim() || undefined,
        trainingDate: formData.trainingDate.trim() || undefined,
        trainingScore: formData.trainingScore ?? undefined,
        contacts: [{
          id: contactId,
          name: formData.contactName.trim() || formData.agencyName.trim(),
          role: 'POC',
          phone: formData.phone.trim(),
          email: formData.email.trim() || undefined,
          address: formData.address.trim() || undefined,
          city: formData.city.trim() || undefined,
          state: formData.state.trim() || undefined,
          country: formData.country.trim() || undefined,
          alternateMobile: formData.alternateMobile.trim() || undefined,
          pocName: formData.contactName.trim() || undefined,
          pocDesignation: formData.pocDesignation.trim() || undefined
        }, ...additionalContacts],
        followUps: []
      });
      onClose();
    } catch (err: any) {
      setFormAlert(err?.message || 'Failed to add lead. Please try again.');
      scrollToFormAlert();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ExtractAssignProvider onAssign={handleAssignSnippet}>
    <>
    <Modal
      title="Add New Agency/Partner"
      onClose={onClose}
      maxWidth="max-w-5xl"
      noPadding
      fullScreenOnMobile
      footer={(
        <div>
          <StickyExtractTool />
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 p-3 bg-white">
            <button type="button" onClick={onClose} className="px-6 py-2.5 min-h-[44px] text-sm font-bold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 border-2 border-slate-300">
              ❌ Cancel
            </button>
            <button type="submit" form="add-lead-form" disabled={isSubmitting} className={`px-6 py-2.5 min-h-[44px] text-sm font-bold text-white rounded-lg border-2 shadow-lg ${isSubmitting ? 'bg-gray-400 cursor-not-allowed' : 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 border-indigo-600'}`}>
              {isSubmitting ? '⏳ Adding Lead...' : '✅ Add Lead'}
            </button>
          </div>
        </div>
      )}
    >
      <form id="add-lead-form" ref={formTopRef} onSubmit={handleSubmit} noValidate className="space-y-4 bg-gradient-to-br from-blue-50 to-indigo-50 p-3 sm:p-4">
        {formAlert && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 shadow-sm" role="alert">
            <p className="text-sm font-semibold text-rose-900">Please fix these details</p>
            <ul className="mt-1.5 space-y-1 text-sm text-rose-800">
              {Object.values(formErrors).filter(Boolean).length > 0
                ? Object.values(formErrors).filter(Boolean).map((message) => (
                    <li key={message}>• {message}</li>
                  ))
                : <li>• {formAlert}</li>}
            </ul>
          </div>
        )}
        {/* OCR */}
        <ImageUploadOCR onExtractComplete={handleOCRComplete} onError={setOcrError} />
        {ocrError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-sm font-medium text-amber-900">{ocrError}</p>
            <p className="text-xs text-amber-700 mt-1">You can still fill the form manually.</p>
          </div>
        )}

        {/* Agency Name */}
        <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
          <DroppableField field="agencyName">
            <LabelWithOcr field="agencyName" htmlFor="agencyName">🏢 Agency / Partner Name *</LabelWithOcr>
            <OcrInputRow field="agencyName">
              <InputWithClear value={formData.agencyName} onClear={() => handleInputChange('agencyName', '')}>
                <input
                  type="text"
                  id="agencyName"
                  value={formData.agencyName}
                  onChange={(e) => handleInputChange('agencyName', e.target.value)}
                  className={`block w-full px-3 py-2 text-sm border-2 rounded-lg focus:border-indigo-500 bg-white min-h-[44px] ${formData.agencyName ? 'pr-10' : ''} ${formErrors.agencyName ? 'border-red-500' : 'border-slate-300'}`}
                  placeholder="Enter agency or partner name"
                />
              </InputWithClear>
            </OcrInputRow>
            <FieldMessage message={formErrors.agencyName} />
          </DroppableField>
        </div>

        {/* Contact Information */}
        <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
          <h3 className="text-lg font-bold text-slate-800 mb-3">📞 Contact Information</h3>
          <div className="space-y-3">
            <DroppableField field="contactName">
              <LabelWithOcr field="contactName">👤 Primary Contact Name</LabelWithOcr>
              <OcrInputRow field="contactName">
                <InputWithClear value={formData.contactName} onClear={() => handleInputChange('contactName', '')}>
                  <input
                    type="text"
                    value={formData.contactName}
                    onChange={(e) => handleInputChange('contactName', e.target.value)}
                    className={`block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg min-h-[44px] ${formData.contactName ? 'pr-10' : ''}`}
                    placeholder="Primary contact person"
                  />
                </InputWithClear>
              </OcrInputRow>
            </DroppableField>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <DroppableField field="phone">
                <LabelWithOcr field="phone">📱 Primary Mobile *</LabelWithOcr>
                <OcrInputRow field="phone">
                  <InputWithClear value={formData.phone} onClear={() => handleInputChange('phone', '')}>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => handlePhoneChange('phone', e.target.value)}
                      className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] ${formData.phone ? 'pr-10' : ''} ${formErrors.phone ? 'border-red-500' : 'border-slate-300'}`}
                      placeholder="9876543210"
                      maxLength={10}
                      inputMode="numeric"
                    />
                  </InputWithClear>
                </OcrInputRow>
                <FieldMessage message={formErrors.phone} />
                {isPrimaryMobileValid && !formErrors.phone && (
                  <FieldMessage message="Primary mobile is valid. Email is optional." tone="ok" />
                )}
              </DroppableField>
              <DroppableField field="email">
                <LabelWithOcr field="email">📧 Primary Email{isPrimaryMobileValid ? '' : ' *'}</LabelWithOcr>
                <OcrInputRow field="email">
                  <InputWithClear value={formData.email} onClear={() => handleInputChange('email', '')}>
                    <input
                      type="text"
                      inputMode="email"
                      autoComplete="email"
                      value={formData.email}
                      onChange={(e) => handleEmailChange('email', e.target.value)}
                      className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] ${formData.email ? 'pr-10' : ''} ${formErrors.email ? 'border-red-500' : 'border-slate-300'}`}
                      placeholder="contact@agency.com"
                    />
                  </InputWithClear>
                </OcrInputRow>
                <FieldMessage message={formErrors.email} />
                {!formErrors.email && !isPrimaryMobileValid && (
                  <FieldMessage message="Required unless primary mobile is a valid 10-digit number." tone="hint" />
                )}
              </DroppableField>
              <DroppableField field="alternateMobile">
                <LabelWithOcr field="alternateMobile">📱 Alternate Mobile</LabelWithOcr>
                <OcrInputRow field="alternateMobile">
                  <InputWithClear value={formData.alternateMobile} onClear={() => handleInputChange('alternateMobile', '')}>
                    <input
                      type="tel"
                      value={formData.alternateMobile}
                      onChange={(e) => handlePhoneChange('alternateMobile', e.target.value)}
                      className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] ${formData.alternateMobile ? 'pr-10' : ''} ${formErrors.alternateMobile ? 'border-red-500' : 'border-slate-300'}`}
                      placeholder="9876543210"
                      maxLength={10}
                    />
                  </InputWithClear>
                </OcrInputRow>
                <FieldMessage message={formErrors.alternateMobile} />
              </DroppableField>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Additional contacts</h4>
                  <p className="text-xs text-slate-500">Optional. Add more people with name, contact number, and designation.</p>
                </div>
                <button
                  type="button"
                  onClick={addExtraContact}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[44px] text-sm font-bold text-indigo-700 bg-indigo-50 border-2 border-indigo-200 rounded-lg hover:bg-indigo-100"
                >
                  + Add contact
                </button>
              </div>
              {extraContacts.map((contact, index) => (
                <div key={contact.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {index === 0 ? 'Secondary contact' : `Contact ${index + 2}`}
                    </p>
                    <button
                      type="button"
                      onClick={() => removeExtraContact(contact.id)}
                      className="px-2 min-h-[44px] text-xs font-bold text-rose-700 hover:text-rose-900"
                    >
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">Contact person name</label>
                      <input
                        type="text"
                        value={contact.name}
                        onChange={(e) => updateExtraContact(contact.id, 'name', e.target.value)}
                        className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] bg-white ${formErrors[`extra_${contact.id}_name`] ? 'border-red-500' : 'border-slate-300'}`}
                        placeholder="Secondary contact person name"
                      />
                      <FieldMessage message={formErrors[`extra_${contact.id}_name`]} />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">Contact number</label>
                      <input
                        type="tel"
                        value={contact.phone}
                        onChange={(e) => updateExtraContact(contact.id, 'phone', e.target.value)}
                        className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] bg-white ${formErrors[`extra_${contact.id}_phone`] ? 'border-red-500' : 'border-slate-300'}`}
                        placeholder="9876543210"
                        maxLength={10}
                        inputMode="numeric"
                      />
                      <FieldMessage message={formErrors[`extra_${contact.id}_phone`]} />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">Designation</label>
                      <SuggestInput
                        value={contact.designation}
                        onChange={(value) => updateExtraContact(contact.id, 'designation', value)}
                        getSuggestions={designationSuggestions}
                        placeholder="Director, Manager"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-800 mb-1">Email</label>
                      <input
                        type="text"
                        inputMode="email"
                        autoComplete="email"
                        value={contact.email}
                        onChange={(e) => updateExtraContact(contact.id, 'email', e.target.value)}
                        className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] bg-white ${formErrors[`extra_${contact.id}_email`] ? 'border-red-500' : 'border-slate-300'}`}
                        placeholder="name@agency.com"
                      />
                      <FieldMessage message={formErrors[`extra_${contact.id}_email`]} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Additional Details */}
        <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
          <h3 className="text-lg font-bold text-slate-800 mb-3">📋 Additional Details</h3>
          <div className="space-y-3">
            <DroppableField field="pocDesignation">
              <LabelWithOcr field="pocDesignation">💼 POC Designation</LabelWithOcr>
              <OcrInputRow field="pocDesignation">
                <SuggestInput
                  value={formData.pocDesignation}
                  onChange={(value) => handleInputChange('pocDesignation', value)}
                  getSuggestions={designationSuggestions}
                  placeholder="Director, Manager — start typing for suggestions"
                />
              </OcrInputRow>
            </DroppableField>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-3">
                <DroppableField field="address">
                  <LabelWithOcr field="address">🏠 Address</LabelWithOcr>
                  <OcrInputRow field="address">
                    <SuggestInput
                      multiline
                      minChars={3}
                      value={formData.address}
                      onChange={(value) => handleInputChange('address', value)}
                      onSelect={applyLocationSuggestion}
                      getSuggestions={addressSuggestions}
                      placeholder="Start typing for address suggestions"
                    />
                  </OcrInputRow>
                  <p className="mt-1 text-xs text-slate-500">Suggestions fill city, state, and country when you pick one.</p>
                </DroppableField>
              </div>
              <DroppableField field="city">
                <LabelWithOcr field="city">🏙️ City</LabelWithOcr>
                <OcrInputRow field="city">
                  <SuggestInput
                    value={formData.city}
                    onChange={(value) => {
                      const inferred = inferLocationFromCity(value);
                      setFormData((prev) => ({
                        ...prev,
                        city: value,
                        state: inferred.state || prev.state,
                        country: inferred.country || prev.country
                      }));
                    }}
                    onSelect={(item) => {
                      setFormData((prev) => ({
                        ...prev,
                        city: item.city || item.label,
                        state: item.state || prev.state,
                        country: item.country || prev.country
                      }));
                    }}
                    getSuggestions={citySuggestions}
                    placeholder="Start typing a city"
                  />
                </OcrInputRow>
              </DroppableField>
              <DroppableField field="state">
                <LabelWithOcr field="state">🏛️ State</LabelWithOcr>
                <OcrInputRow field="state">
                  <SuggestInput
                    value={formData.state}
                    onChange={(value) => handleInputChange('state', value)}
                    onSelect={(item) => {
                      handleInputChange('state', item.state || item.label);
                      if (item.country) handleInputChange('country', item.country);
                    }}
                    getSuggestions={stateSuggestions}
                    placeholder="Start typing a state"
                  />
                </OcrInputRow>
              </DroppableField>
              <DroppableField field="country">
                <LabelWithOcr field="country">🌍 Country</LabelWithOcr>
                <OcrInputRow field="country">
                  <SuggestInput
                    value={formData.country}
                    onChange={(value) => handleInputChange('country', value)}
                    onSelect={(item) => handleInputChange('country', item.country || item.label)}
                    getSuggestions={countrySuggestions}
                    placeholder="Start typing a country"
                  />
                </OcrInputRow>
              </DroppableField>
            </div>
          </div>
        </div>

        {/* Lead Classification */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
            <h3 className="text-lg font-bold text-slate-800 mb-3">🏷️ Lead Classification</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">📊 Status</label>
                <select
                  value={formData.status}
                  onChange={(e) => {
                    const status = e.target.value as Lead['status'];
                    handleInputChange('status', status);
                    if (!isLostLeadStatus(status)) handleInputChange('lostReason', '');
                  }}
                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white min-h-[44px]"
                >
                  {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              {isLostLeadStatus(formData.status) && (
                <LostReasonPicker
                  value={formData.lostReason}
                  onChange={(lostReason) => handleInputChange('lostReason', lostReason)}
                />
              )}
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">🔍 Lead Source</label>
                <select
                  value={formData.leadSource}
                  onChange={(e) => handleInputChange('leadSource', e.target.value)}
                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white min-h-[44px]"
                >
                  {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>
          </div>
          <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200 lg:col-span-2">
            <h3 className="text-lg font-bold text-slate-800 mb-3">⭐ Agent Category</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">⭐ Agent Category</label>
                <select
                  value={formData.agentCategory}
                  onChange={(e) => handleInputChange('agentCategory', e.target.value)}
                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-white min-h-[44px]"
                >
                  {AGENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">🌍 Country Interest (Highest to Lowest)</label>
                <CountryInterestSelector
                  value={formData.countryInterest}
                  onChange={(countries) => setFormData((prev) => ({ ...prev, countryInterest: countries }))}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Additional Information */}
        <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-200">
          <h3 className="text-lg font-bold text-slate-800 mb-3">📈 Additional Information</h3>
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">📅 Date of Onboarding</label>
                <input
                  type="date"
                  value={formData.onboardingDate}
                  onChange={(e) => handleInputChange('onboardingDate', e.target.value)}
                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">
                  👥 Potential Students Count (per month) <span className="text-red-600">*</span>
                </label>
                <div className="flex items-stretch gap-2">
                  <button
                    type="button"
                    aria-label="Decrease potential students count"
                    onClick={() => {
                      const current = Number.parseInt(formData.potentialStudentsCount || '0', 10);
                      const next = Number.isFinite(current) ? Math.max(0, current - 1) : 0;
                      handleInputChange('potentialStudentsCount', String(next));
                    }}
                    className="min-h-[44px] min-w-[44px] rounded-lg border-2 border-slate-300 bg-white text-lg font-bold text-slate-700 hover:bg-slate-50"
                  >
                    −
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={formData.potentialStudentsCount}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '');
                      handleInputChange('potentialStudentsCount', digits);
                    }}
                    className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] text-center font-semibold ${formErrors.potentialStudentsCount ? 'border-red-500' : 'border-slate-300'}`}
                    placeholder="25"
                    required
                  />
                  <button
                    type="button"
                    aria-label="Increase potential students count"
                    onClick={() => {
                      const current = Number.parseInt(formData.potentialStudentsCount || '0', 10);
                      const next = Number.isFinite(current) ? current + 1 : 1;
                      handleInputChange('potentialStudentsCount', String(next));
                    }}
                    className="min-h-[44px] min-w-[44px] rounded-lg border-2 border-slate-300 bg-white text-lg font-bold text-slate-700 hover:bg-slate-50"
                  >
                    +
                  </button>
                </div>
                <FieldMessage message={formErrors.potentialStudentsCount} />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1 flex items-center gap-2">
                  <span>🎯</span> ICP Score (0-10)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="relative w-32">
                    <input
                      type="text"
                      value={formData.icpScore !== undefined ? formData.icpScore : ''}
                      readOnly
                      placeholder="0-10"
                      className="block w-full px-4 py-2 text-sm border-2 border-slate-200 rounded-lg bg-white font-semibold text-slate-700 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowIcpScoreModal(true)}
                    className="flex items-center justify-center gap-2 w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-lg shadow-indigo-200 transition-all active:scale-95"
                  >
                    <span>📊</span>
                    <span>View Scoring</span>
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1">Training Date</label>
                <input
                  type="date"
                  value={formData.trainingDate}
                  onChange={(e) => handleInputChange('trainingDate', e.target.value)}
                  className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-800 mb-1 flex items-center gap-2">
                  <span>🎓</span> Training Score (0-10)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="relative w-32">
                    <input
                      type="text"
                      value={formData.trainingScore !== undefined ? formData.trainingScore : ''}
                      readOnly
                      placeholder="0-10"
                      className="block w-full px-4 py-2 text-sm border-2 border-slate-200 rounded-lg bg-white font-semibold text-slate-700 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTrainingScoreModal(true)}
                    className="flex items-center justify-center gap-2 w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-lg shadow-indigo-200 transition-all active:scale-95"
                  >
                    <span>📊</span>
                    <span>View Scoring</span>
                  </button>
                </div>
              </div>
            </div>
            <div>
              <label className="block text-sm font-bold text-slate-800 mb-1">🏷️ Special Tags</label>
              <MultiSelect
                options={(availableTags || []).map((tag) => ({ value: tag, label: tag }))}
                selectedValues={formData.tags}
                onChange={handleTagsChange}
                placeholder="Select tags"
                className="text-sm"
              />
              {isAdmin && onCreateTag && (
                <div className="mt-2 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newTagName}
                    onChange={(e) => { setNewTagName(e.target.value); if (tagError) setTagError(''); }}
                    placeholder="Add new tag"
                    className="flex-1 px-3 py-2 text-sm border-2 border-slate-300 rounded-lg min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={handleCreateNewTag}
                    disabled={isCreatingTag}
                    className="px-4 py-2 text-sm font-semibold text-white rounded-lg bg-indigo-600 hover:bg-indigo-700 min-h-[44px] disabled:opacity-50"
                  >
                    {isCreatingTag ? 'Adding…' : '➕ Add Tag'}
                  </button>
                </div>
              )}
              {tagError && <p className="mt-1 text-xs text-red-600">⚠️ {tagError}</p>}
            </div>
            <DroppableField field="websiteLink">
              <LabelWithOcr field="websiteLink">🌐 Website / Social Media Link</LabelWithOcr>
              <OcrInputRow field="websiteLink">
                <InputWithClear value={formData.websiteLink} onClear={() => handleInputChange('websiteLink', '')}>
                  <input
                    type="url"
                    value={formData.websiteLink}
                    onChange={(e) => handleInputChange('websiteLink', e.target.value)}
                    className={`block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg min-h-[44px] ${formData.websiteLink ? 'pr-10' : ''}`}
                    placeholder="https://..."
                  />
                </InputWithClear>
              </OcrInputRow>
            </DroppableField>
            <DroppableField field="remarks">
              <LabelWithOcr field="remarks">📝 Remarks</LabelWithOcr>
              <OcrInputRow field="remarks">
                <InputWithClear value={formData.remarks} onClear={() => handleInputChange('remarks', '')} multiline>
                  <textarea
                    value={formData.remarks}
                    onChange={(e) => handleInputChange('remarks', e.target.value)}
                    rows={3}
                    className={`block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg ${formData.remarks ? 'pr-10' : ''}`}
                    placeholder="Additional notes..."
                  />
                </InputWithClear>
              </OcrInputRow>
            </DroppableField>
          </div>
        </div>

        {/* Account Manager, Sales Person, Lead Created By */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
            <label className="block text-sm font-bold text-slate-800 mb-1">👤 Account Manager <span className="text-red-600">*</span></label>
            <select
              value={formData.accountManager}
              onChange={(e) => handleInputChange('accountManager', e.target.value)}
              required
              disabled={!isAdmin}
              className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] ${isAdmin ? 'bg-white' : 'bg-slate-100'} ${formErrors.accountManager ? 'border-red-500' : 'border-slate-300'}`}
            >
              {isAdmin ? <option value="">Select account manager</option> : null}
              {currentUser && <option value={currentUser}>Me ({getUserDisplayName(currentUser, availableUsers)}) ({currentUser})</option>}
              {isAdmin && availableUsers.map((u) => <option key={u.id} value={u.email}>{u.name} - {u.role} ({u.email})</option>)}
            </select>
            {!isAdmin ? (
              <p className="mt-1 text-xs text-slate-500">Set to you. Only admin can change this.</p>
            ) : null}
            <FieldMessage message={formErrors.accountManager} />
          </div>
          <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
            <label className="block text-sm font-bold text-slate-800 mb-1">💼 Sales Person</label>
            <select
              value={formData.salesPerson}
              onChange={(e) => handleInputChange('salesPerson', e.target.value)}
              disabled={!isAdmin}
              className={`block w-full px-3 py-2 text-sm border-2 rounded-lg min-h-[44px] ${isAdmin ? 'bg-white border-slate-300' : 'bg-slate-100 border-slate-300'}`}
            >
              {isAdmin ? <option value="">Select (Optional)</option> : null}
              {currentUser && <option value={currentUser}>Me ({getUserDisplayName(currentUser, availableUsers)}) ({currentUser})</option>}
              {isAdmin && availableUsers.map((u) => <option key={u.id} value={u.email}>{u.name} - {u.role} ({u.email})</option>)}
            </select>
            {!isAdmin ? (
              <p className="mt-1 text-xs text-slate-500">Set to you. Only admin can change this.</p>
            ) : null}
          </div>
          <div className="bg-white p-3 rounded-lg shadow-sm border border-blue-200">
            <label className="block text-sm font-bold text-slate-800 mb-1">✍️ Lead Created By</label>
            <input
              type="text"
              value={currentUser ? `Me (${getUserDisplayName(currentUser, availableUsers)})` : ''}
              disabled
              className="block w-full px-3 py-2 text-sm border-2 border-slate-300 rounded-lg bg-slate-100 min-h-[44px]"
            />
          </div>
        </div>

      </form>
    </Modal>
    
    {showIcpScoreModal && (
      <IcpScoringModal
        onClose={() => setShowIcpScoreModal(false)}
        categoryScores={categoryScores}
        onCategoryScoreChange={(category, value) => {
          setCategoryScores((prev) => ({ ...prev, [category]: value }));
        }}
        onApply={(score) => {
          setFormData((prev) => ({ ...prev, icpScore: clampIcpScore(score) }));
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
          setFormData((prev) => ({ ...prev, trainingScore: clampIcpScore(score) }));
          setShowTrainingScoreModal(false);
        }}
      />
    )}
    </>
    </ExtractAssignProvider>
  );
};
