// Call API integration (Kommuno). Posts to /kommuno/click-to-call.
// Until the saved API test succeeds, the server returns fallback "tel" and the button opens the phone dialer.
import apiClient from './apiClient';

export type CallContactLike = {
  name?: string;
  pocName?: string;
  phone?: string;
  alternateMobile?: string;
  alternatePhone?: string;
  designation?: string;
  role?: string;
  pocDesignation?: string;
  city?: string;
};

type PhoneChoice = {
  phone: string;
  contactName: string;
  label: string;
  designation: string;
  city: string;
};

function contactDesignation(contact?: CallContactLike | null): string {
  if (!contact) return '';
  const explicit = String(contact.pocDesignation || contact.designation || '').trim();
  if (explicit) return explicit;
  const role = String(contact.role || '').trim();
  if (!role || /^(contact|poc|primary|alternate|n\/a|na|-)$/i.test(role)) return '';
  return role;
}

function splitPhoneCandidates(raw?: string | null): string[] {
  return String(raw || '')
    .split(/[,;/\n]+/)
    .map((part) => part.trim())
    .filter((part) => /\d{5,}/.test(part));
}

function contactCity(contact?: CallContactLike | null): string {
  return String(contact?.city || '').trim();
}

function collectPhoneChoices(input: {
  phone?: string;
  contactName?: string;
  contacts?: CallContactLike[];
  city?: string;
}): PhoneChoice[] {
  const seen = new Set<string>();
  const choices: PhoneChoice[] = [];
  const fallbackCity = String(input.city || '').trim();

  const add = (rawPhone: string | undefined, contactName: string, label: string, designation: string, city: string) => {
    for (const num of splitPhoneCandidates(rawPhone)) {
      const key = num.replace(/\D/g, '') || num.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push({ phone: num, contactName, label, designation, city: city || fallbackCity });
    }
  };

  if (Array.isArray(input.contacts)) {
    for (const c of input.contacts) {
      const name = String(c?.name || c?.pocName || '').trim();
      const designation = contactDesignation(c);
      const city = contactCity(c);
      add(c?.phone, name, 'Primary', designation, city);
      add(c?.alternateMobile || c?.alternatePhone, name, 'Alternate', designation, city);
    }
  }

  add(input.phone, String(input.contactName || '').trim(), 'Primary', '', fallbackCity);
  return choices;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const OTHER_TEAM_CALL_NOTICE = 'You are calling another team member\'s lead.';

function otherTeamNoticeHtml(): string {
  return `<div style="margin:0 18px 0;padding:10px 12px;border-radius:10px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:13px;font-weight:600;line-height:1.4;">${escapeHtml(OTHER_TEAM_CALL_NOTICE)}</div>`;
}

function pickPhoneNumberDialog(choices: PhoneChoice[], leadName?: string, otherTeamLead = false): Promise<PhoneChoice | null> {
  if (typeof document === 'undefined') return Promise.resolve(choices[0] || null);

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.style.cssText =
      'background:#fff;border-radius:14px;width:100%;max-width:400px;box-shadow:0 20px 50px rgba(15,23,42,0.28);overflow:hidden;font-family:inherit;';

    const agency = String(leadName || '').trim();
    const cities = [...new Set(choices.map((choice) => choice.city).filter(Boolean))];
    const headerCity = cities.length === 1 ? cities[0] : '';
    const itemsHtml = choices
      .map((choice, idx) => {
        const name = String(choice.contactName || '').trim();
        const designation = String(choice.designation || '').trim();
        const rowCity = headerCity ? '' : String(choice.city || '').trim();
        const phoneRole = String(choice.label || '').trim();
        const isPrimary = /^primary$/i.test(phoneRole);
        const roleColor = isPrimary ? '#16a34a' : '#ca8a04';
        return `
          <button type="button" data-pick="${idx}" style="width:100%;text-align:left;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;border:1px solid #e2e8f0;background:#fff;border-radius:10px;cursor:pointer;transition:background .15s,border-color .15s;">
            <div style="min-width:0;flex:1;">
              <div style="font-size:14px;font-weight:600;color:#0f172a;word-break:break-all;">
                ${escapeHtml(choice.phone)}${phoneRole ? `<span style="font-size:12px;font-weight:700;color:${roleColor};margin-left:8px;">${escapeHtml(phoneRole)}</span>` : ''}
              </div>
              ${name ? `<div style="font-size:12px;color:#334155;margin-top:2px;line-height:1.35;">${escapeHtml(name)}</div>` : ''}
              ${designation ? `<div style="font-size:12px;color:#64748b;margin-top:1px;line-height:1.35;">${escapeHtml(designation)}</div>` : ''}
              ${rowCity ? `<div style="font-size:11px;color:#64748b;margin-top:1px;">${escapeHtml(rowCity)}</div>` : ''}
            </div>
            <span style="padding:5px 10px;border-radius:8px;background:#16a34a;color:#fff;font-size:12px;font-weight:600;flex-shrink:0;">Call</span>
          </button>
        `;
      })
      .join('');

    const headerFacts = [agency, headerCity].filter(Boolean);
    dialog.innerHTML = `
      <div style="padding:16px 18px 12px;border-bottom:1px solid #f1f5f9;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
        <div style="min-width:0;">
          <div style="font-size:15px;font-weight:700;color:#0f172a;">Select contact to call</div>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">Select a contact number to start calling</div>
        </div>
        ${headerFacts.length ? `<div style="text-align:right;max-width:48%;line-height:1.35;">
          ${agency ? `<div style="font-size:13px;font-weight:700;color:#1e293b;">${escapeHtml(agency)}</div>` : ''}
          ${headerCity ? `<div style="font-size:12px;font-weight:600;color:#475569;margin-top:2px;">${escapeHtml(headerCity)}</div>` : ''}
        </div>` : ''}
      </div>
      ${otherTeamLead ? `<div style="padding-top:12px;">${otherTeamNoticeHtml()}</div>` : ''}
      <div style="padding:14px 18px;display:flex;flex-direction:column;gap:8px;max-height:55vh;overflow-y:auto;">
        ${itemsHtml}
      </div>
      <div style="padding:12px 18px;border-top:1px solid #f1f5f9;display:flex;justify-content:flex-end;background:#f8fafc;">
        <button type="button" data-cancel style="padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:13px;font-weight:600;cursor:pointer;">Cancel</button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const cleanup = (result: PhoneChoice | null) => {
      window.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cleanup(null);
    };

    window.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) cleanup(null);
    });
    dialog.querySelector('[data-cancel]')?.addEventListener('click', () => cleanup(null));
    dialog.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        btn.style.borderColor = '#16a34a';
        btn.style.background = '#f0fdf4';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.borderColor = '#e2e8f0';
        btn.style.background = '#fff';
      });
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.pick);
        cleanup(choices[idx] || null);
      });
    });
  });
}

function openActiveCallPopup(opts: {
  who: string;
  phone: string;
  agencyName?: string;
  city?: string;
  designation?: string;
  otherTeamLead?: boolean;
  onStop: () => void;
}) {
  const overlay = document.createElement('div');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';

  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.style.cssText =
    'background:#fff;border-radius:14px;width:100%;max-width:360px;box-shadow:0 20px 50px rgba(15,23,42,0.28);overflow:hidden;font-family:inherit;text-align:center;';

  const agency = String(opts.agencyName || '').trim();
  const city = String(opts.city || '').trim();
  const designation = String(opts.designation || '').trim();
  const showWho = opts.who && opts.who !== agency;
  dialog.innerHTML = `
    <div style="padding:22px 20px 16px;">
      <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:999px;background:#dcfce7;color:#15803d;display:flex;align-items:center;justify-content:center;font-size:22px;">📞</div>
      ${agency ? `<div style="font-size:13px;font-weight:700;color:#1e293b;">${escapeHtml(agency)}</div>` : ''}
      ${city ? `<div style="font-size:12px;font-weight:600;color:#475569;margin-top:2px;">${escapeHtml(city)}</div>` : ''}
      ${showWho ? `<div style="font-size:16px;font-weight:700;color:#0f172a;margin-top:2px;">${escapeHtml(opts.who)}</div>` : ''}
      ${designation ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(designation)}</div>` : ''}
      <div style="font-size:13px;color:#475569;margin-top:2px;">${escapeHtml(opts.phone)}</div>
      ${opts.otherTeamLead ? `<div style="margin-top:12px;padding:8px 10px;border-radius:10px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:12px;font-weight:600;line-height:1.4;text-align:left;">${escapeHtml(OTHER_TEAM_CALL_NOTICE)}</div>` : ''}
      <div data-status style="font-size:13px;color:#15803d;font-weight:600;margin-top:12px;">Starting call…</div>
    </div>
    <div style="padding:12px 18px;border-top:1px solid #f1f5f9;display:flex;justify-content:center;gap:8px;background:#f8fafc;">
      <button type="button" data-stop style="padding:9px 18px;border-radius:8px;border:none;background:#dc2626;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Stop / Cancel Call</button>
    </div>
  `;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  const statusEl = dialog.querySelector('[data-status]') as HTMLElement | null;
  const stopBtn = dialog.querySelector('[data-stop]') as HTMLButtonElement | null;

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };

  const handleStop = () => {
    opts.onStop();
    close();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') handleStop();
  };

  window.addEventListener('keydown', onKey);
  stopBtn?.addEventListener('click', handleStop);

  return {
    setStatus(text: string, isError = false) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.style.color = isError ? '#dc2626' : '#15803d';
    },
    setStopLabel(label: string) {
      if (stopBtn) stopBtn.textContent = label;
    },
    close,
  };
}

export async function placeCrmCall(input: {
  phone: string;
  leadId?: string;
  leadName?: string;
  contactName?: string;
  contacts?: CallContactLike[];
  city?: string;
  userEmail?: string | null;
  otherTeamLead?: boolean;
}) {
  const choices = collectPhoneChoices(input);
  if (choices.length === 0) return;

  const picked = await pickPhoneNumberDialog(choices, input.leadName, Boolean(input.otherTeamLead));
  if (!picked) return;

  const phone = picked.phone;
  const contactName = picked.contactName || input.contactName || '';
  const who = contactName || input.leadName || phone;

  let cancelled = false;
  let activeSessionId = '';
  const controller = new AbortController();
  let startTimer: number | undefined;

  const popup = openActiveCallPopup({
    who,
    phone,
    agencyName: input.leadName,
    city: picked.city,
    designation: picked.designation,
    otherTeamLead: Boolean(input.otherTeamLead),
    onStop: () => {
      cancelled = true;
      if (startTimer !== undefined) window.clearTimeout(startTimer);
      controller.abort();
      void apiClient.post('/kommuno/cancel', {
        sessionId: activeSessionId || undefined,
        userEmail: input.userEmail || '',
        customerNumber: phone,
      }).catch(() => {});
    },
  });

  // Brief window so clicking Stop / Cancel aborts before dialing starts.
  await new Promise<void>((resolve) => {
    startTimer = window.setTimeout(resolve, 900);
  });
  if (cancelled) return;

  try {
    popup.setStatus('Connecting call…');
    const { data } = await apiClient.post(
      '/kommuno/click-to-call',
      {
        customerNumber: phone,
        leadId: input.leadId || null,
        leadName: input.leadName || '',
        contactName,
        userEmail: input.userEmail || '',
      },
      { signal: controller.signal }
    );
    activeSessionId = String(data?.sessionId || data?.session_id || '').trim();
    if (cancelled) {
      void apiClient.post('/kommuno/cancel', {
        sessionId: activeSessionId || undefined,
        userEmail: input.userEmail || '',
        customerNumber: phone,
      }).catch(() => {});
      return;
    }
    if (data?.fallback === 'tel' || data?.configured === false) {
      popup.close();
      window.open(`tel:${phone}`, '_self');
      return;
    }
    popup.setStatus('Call started — your Kommuno phone will ring first, then the customer.');
    popup.setStopLabel('End / Close');
  } catch (error: any) {
    if (cancelled || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') return;
    const message = error?.response?.data?.error || error?.response?.data?.message;
    if (error?.response?.data?.fallback === 'tel') {
      popup.close();
      window.open(`tel:${phone}`, '_self');
      return;
    }
    popup.setStatus(message || 'Could not start the Kommuno call.', true);
    popup.setStopLabel('Close');
  }
}
