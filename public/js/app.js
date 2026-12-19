import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDocs
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

// Guard: redirect 127.0.0.1 to localhost so Google OAuth popups match authorized domains
if (window.location.hostname === '127.0.0.1') {
  const target = new URL(window.location.href);
  target.hostname = 'localhost';
  window.location.replace(target.toString());
}

const FREE_SAVED_AUDIT_CAP = 2;
const engine = window.PayLensEngine;

const state = {
  auth: null,
  db: null,
  currentUser: null,
  unsubscribeAudits: null,
  savedAudits: [],
  currentAnalysis: null,
  currentRows: [],
  checkoutUrls: {
    stripe_audit_pass_url: 'https://paylens.eu/checkout/2027-audit-pass',
    stripe_pro_url: 'https://paylens.eu/checkout/hr-compliance-pro'
  }
};

// DOM references
const els = {
  tabs: Array.from(document.querySelectorAll('.nav-tab[data-view]')),
  panels: {
    overview: document.getElementById('view-overview'),
    studio: document.getElementById('view-studio'),
    builder: document.getElementById('view-builder'),
    saved: document.getElementById('view-saved')
  },
  btnSignIn: document.getElementById('btn-sign-in'),
  btnSavedSignIn: document.getElementById('btn-saved-sign-in'),
  btnSignOut: document.getElementById('btn-sign-out'),
  userBadge: document.getElementById('user-badge'),
  userAvatar: document.getElementById('user-avatar'),
  userName: document.getElementById('user-name'),
  savedCountPill: document.getElementById('saved-count-pill'),
  authFallbackBanner: document.getElementById('auth-fallback-banner'),
  authFallbackText: document.getElementById('auth-fallback-text'),
  authFallbackLink: document.getElementById('auth-fallback-link'),

  heroLoadSample: document.getElementById('hero-load-sample'),
  heroOpenUpload: document.getElementById('hero-open-upload'),
  heroOpenPricing: document.getElementById('hero-open-pricing'),
  overviewLaunchStudio: document.getElementById('overview-launch-studio'),

  csvDropzone: document.getElementById('csv-dropzone'),
  csvFileInput: document.getElementById('csv-file-input'),
  csvInput: document.getElementById('csv-input'),
  csvParseStatus: document.getElementById('csv-parse-status'),
  btnLoadSample: document.getElementById('btn-load-sample'),
  btnDownloadSample: document.getElementById('btn-download-sample'),
  btnAnalyzeCsv: document.getElementById('btn-analyze-csv'),
  btnSaveAudit: document.getElementById('btn-save-audit'),
  btnPrintReport: document.getElementById('btn-print-report'),

  auditCompany: document.getElementById('audit-company'),
  auditYear: document.getElementById('audit-year'),
  auditNotes: document.getElementById('audit-notes'),
  studioFeedback: document.getElementById('studio-feedback'),
  printMetaLine: document.getElementById('print-meta-line'),

  resultsBanner: document.getElementById('results-banner'),
  kpiMeanGap: document.getElementById('kpi-mean-gap'),
  kpiMeanSub: document.getElementById('kpi-mean-sub'),
  kpiMedianGap: document.getElementById('kpi-median-gap'),
  kpiMedianSub: document.getElementById('kpi-median-sub'),
  kpiTriggers: document.getElementById('kpi-triggers'),
  kpiTriggersSub: document.getElementById('kpi-triggers-sub'),
  kpiReadiness: document.getElementById('kpi-readiness'),
  kpiReadinessSub: document.getElementById('kpi-readiness-sub'),
  kpiVarGap: document.getElementById('kpi-var-gap'),
  kpiVarSub: document.getElementById('kpi-var-sub'),
  kpiHeadcount: document.getElementById('kpi-headcount'),
  kpiHeadcountSub: document.getElementById('kpi-headcount-sub'),
  quartilesContainer: document.getElementById('quartiles-container'),
  categoryTableBody: document.getElementById('category-table-body'),
  actionPlanList: document.getElementById('action-plan-list'),

  savedSignedOut: document.getElementById('saved-signed-out'),
  savedSignedIn: document.getElementById('saved-signed-in'),
  savedAuditsList: document.getElementById('saved-audits-list'),
  savedQuotaLabel: document.getElementById('saved-quota-label'),
  savedFeedback: document.getElementById('saved-feedback'),

  upgradeDialog: document.getElementById('upgrade-dialog'),
  upgradeDialogReason: document.getElementById('upgrade-dialog-reason'),
  upgradePassLink: document.getElementById('upgrade-pass-link'),
  upgradeProLink: document.getElementById('upgrade-pro-link')
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEur(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return '€' + Math.round(val).toLocaleString('en-US');
}

function formatPct(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return 'N/A';
  const sign = val > 0 ? '+' : '';
  return sign + Number(val).toFixed(1) + '%';
}

function showNotice(targetEl, message, kind = '') {
  if (!targetEl) return;
  targetEl.textContent = message;
  targetEl.className = 'inline-notice' + (kind ? ' ' + kind : '');
  targetEl.hidden = false;
}

function hideNotice(targetEl) {
  if (targetEl) targetEl.hidden = true;
}

/**
 * Structured JSON Firestore error handler (per project architecture standard).
 */
function handleFirestoreError(error, operationType, path) {
  const user = state.auth ? state.auth.currentUser : null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: user?.uid || null,
      email: user?.email || null,
      emailVerified: Boolean(user?.emailVerified),
      isAnonymous: Boolean(user?.isAnonymous),
      providerInfo: (user?.providerData || []).map((p) => ({
        providerId: p.providerId,
        displayName: p.displayName,
        email: p.email
      }))
    }
  };
  console.error('Data Error:', JSON.stringify(errInfo));
  return errInfo;
}

// Navigation between the 4 views
function switchView(viewName) {
  Object.keys(els.panels).forEach((key) => {
    const isActive = key === viewName;
    if (els.panels[key]) els.panels[key].hidden = !isActive;
  });
  els.tabs.forEach((tab) => {
    const isActive = tab.dataset.view === viewName;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  });
}

// Upgrade native <dialog> helper (Modern Web Guidance)
function openUpgradeModal(reasonText) {
  if (reasonText && els.upgradeDialogReason) {
    els.upgradeDialogReason.textContent = reasonText;
  }
  if (els.upgradePassLink) els.upgradePassLink.href = state.checkoutUrls.stripe_audit_pass_url;
  if (els.upgradeProLink) els.upgradeProLink.href = state.checkoutUrls.stripe_pro_url;
  if (els.upgradeDialog && !els.upgradeDialog.open) {
    els.upgradeDialog.showModal();
  }
}

function initDialogFallbacks() {
  if (!els.upgradeDialog) return;
  els.upgradeDialog.addEventListener('close', () => {
    els.upgradeDialog.returnValue = '';
  });
  // Progressive fallback for browsers without native closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialogEl) => {
      const r = dialogEl.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    els.upgradeDialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, els.upgradeDialog);
    });
    els.upgradeDialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, els.upgradeDialog)) {
        els.upgradeDialog.close();
      }
    });
  }
}

// Render Pay Gap Analysis Results
function renderAnalysis(analysis, rowCount) {
  state.currentAnalysis = analysis;
  const company = (els.auditCompany.value || 'Organization').trim();
  const year = Number(els.auditYear.value) || 2026;

  if (els.printMetaLine) {
    els.printMetaLine.textContent =
      company + ' · Payroll Year ' + year + ' · Generated ' + new Date().toISOString().slice(0, 10) +
      ' · Directive (EU) 2023/970 (Articles 9 & 10)';
  }

  // Banner
  if (analysis.headcount.total === 0) {
    els.resultsBanner.className = 'status-banner';
    els.resultsBanner.innerHTML = '<span>Load the sample dataset or upload a valid payroll CSV to generate your Directive 2023/970 report.</span>';
  } else if (analysis.triggeredCount > 0) {
    els.resultsBanner.className = 'status-banner is-alert';
    els.resultsBanner.innerHTML =
      '<div>' +
        '<strong>&#9888; Article 10 Joint Pay Assessment Risk Detected: ' +
        analysis.triggeredCount + ' ' + (analysis.triggeredCount === 1 ? 'category' : 'categories') + ' &ge; 5.0% gap</strong>' +
        '<div style="font-size:0.84rem; margin-top:0.2rem;">Remediate or document objective gender-neutral pay factors before the June 7, 2027 filing deadline.</div>' +
      '</div>' +
      '<span class="badge badge-alert">&#9888; &ge;5% Joint Assessment Trigger</span>';
  } else {
    els.resultsBanner.className = 'status-banner is-clear';
    els.resultsBanner.innerHTML =
      '<div>' +
        '<strong>All mixed-gender worker categories are below the 5.0% EU Article 10 threshold</strong>' +
        '<div style="font-size:0.84rem; margin-top:0.2rem;">Continue maintaining gender-neutral pay bands and Article 5 / Article 7 documentation.</div>' +
      '</div>' +
      '<span class="badge badge-ok">Below 5% Threshold</span>';
  }

  // KPI cards
  const meanGap = analysis.overall.meanBaseGapPct;
  const medGap = analysis.overall.medianBaseGapPct;
  const varGap = analysis.overall.meanVariableGapPct;

  els.kpiMeanGap.textContent = formatPct(meanGap);
  els.kpiMeanGap.className = 'kpi-value ' + (meanGap !== null && Math.abs(meanGap) >= 5 ? 'is-alert' : 'is-ok');
  els.kpiMeanSub.textContent = 'F ' + formatEur(analysis.overall.femaleMeanBase) + ' vs M ' + formatEur(analysis.overall.maleMeanBase);

  els.kpiMedianGap.textContent = formatPct(medGap);
  els.kpiMedianGap.className = 'kpi-value ' + (medGap !== null && Math.abs(medGap) >= 5 ? 'is-alert' : 'is-ok');
  els.kpiMedianSub.textContent = 'F ' + formatEur(analysis.overall.femaleMedianBase) + ' vs M ' + formatEur(analysis.overall.maleMedianBase);

  els.kpiTriggers.textContent = String(analysis.triggeredCount);
  els.kpiTriggers.className = 'kpi-value ' + (analysis.triggeredCount > 0 ? 'is-alert' : 'is-ok');
  els.kpiTriggersSub.textContent = 'Of ' + analysis.categories.length + ' analyzed categories';

  els.kpiReadiness.textContent = analysis.readinessScore + '/100';
  els.kpiReadiness.className = 'kpi-value ' + (analysis.readinessScore < 65 ? 'is-alert' : 'is-ok');
  els.kpiReadinessSub.textContent = analysis.readinessScore >= 80 ? 'Strong 2027 readiness' : 'Action items identified';

  els.kpiVarGap.textContent = formatPct(varGap);
  els.kpiVarGap.className = 'kpi-value';
  els.kpiVarSub.textContent = 'Bonus share: F ' + analysis.overall.femaleBonusPct + '% · M ' + analysis.overall.maleBonusPct + '%';

  els.kpiHeadcount.textContent = String(analysis.headcount.total);
  els.kpiHeadcount.className = 'kpi-value';
  els.kpiHeadcountSub.textContent =
    analysis.headcount.female + ' F · ' + analysis.headcount.male + ' M' +
    (analysis.headcount.other > 0 ? (' · ' + analysis.headcount.other + ' Other') : '');

  // Quartiles
  els.quartilesContainer.innerHTML = analysis.quartiles.map((q) => {
    return (
      '<div class="quartile-item">' +
        '<div class="quartile-head">' +
          '<span class="quartile-title">' + escapeHtml(q.label) + '</span>' +
          '<span class="quartile-range">' + formatEur(q.minPay) + '–' + formatEur(q.maxPay) + '</span>' +
        '</div>' +
        '<div class="quartile-bar" role="img" aria-label="' + escapeHtml(q.id) + ': ' + q.femalePct + '% female, ' + q.malePct + '% male">' +
          '<div class="q-seg-female" style="width:' + q.femalePct + '%;"></div>' +
          '<div class="q-seg-male" style="width:' + q.malePct + '%;"></div>' +
          '<div class="q-seg-other" style="width:' + q.otherPct + '%;"></div>' +
        '</div>' +
        '<div class="quartile-legend">' +
          '<span>F ' + q.femalePct.toFixed(1) + '% (' + q.femaleCount + ')</span>' +
          '<span>M ' + q.malePct.toFixed(1) + '% (' + q.maleCount + ')</span>' +
        '</div>' +
      '</div>'
    );
  }).join('');

  // Categories table
  els.categoryTableBody.innerHTML = analysis.categories.map((cat, idx) => {
    const statusBadge = cat.jointAssessmentTriggered
      ? '<span class="badge badge-alert">&#9888; &ge;5% Joint Assessment Trigger</span>'
      : (cat.femaleCount === 0 || cat.maleCount === 0
        ? '<span class="badge badge-neutral">Single-Gender Group</span>'
        : '<span class="badge badge-ok">Within &lt;5% Band</span>');

    return (
      '<tr class="' + (cat.jointAssessmentTriggered ? 'is-triggered' : '') + '">' +
        '<th scope="row">' +
          '<div>' + escapeHtml(cat.category) + '</div>' +
          '<button type="button" class="btn btn-ghost btn-sm no-print" data-prefill-art7="' + idx + '" style="padding:0.15rem 0.35rem; margin-top:0.2rem; font-size:0.74rem;">Draft Art. 7 Reply &rarr;</button>' +
        '</th>' +
        '<td>' + escapeHtml(cat.department) + '</td>' +
        '<td class="mono">' + cat.count + ' (' + cat.femaleCount + 'F / ' + cat.maleCount + 'M)</td>' +
        '<td class="mono">' + formatEur(cat.femaleMeanBase) + '</td>' +
        '<td class="mono">' + formatEur(cat.maleMeanBase) + '</td>' +
        '<td class="mono" style="font-weight:700; color:' + (cat.jointAssessmentTriggered ? 'var(--alert-red)' : 'inherit') + ';">' + formatPct(cat.meanGapPct) + '</td>' +
        '<td class="mono">' + formatPct(cat.medianGapPct) + '</td>' +
        '<td>' + statusBadge + '</td>' +
      '</tr>'
    );
  }).join('');

  // Wire per-row Art. 7 prefill buttons
  els.categoryTableBody.querySelectorAll('[data-prefill-art7]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cat = analysis.categories[Number(btn.dataset.prefillArt7)];
      if (!cat) return;
      document.getElementById('art7-company').value = (els.auditCompany.value || 'Your Organization').trim();
      document.getElementById('art7-role').value = cat.category;
      document.getElementById('art7-min').value = Math.round(cat.categoryMin || 0);
      document.getElementById('art7-median').value = Math.round(cat.categoryMedian || 0);
      document.getElementById('art7-max').value = Math.round(cat.categoryMax || 0);
      document.getElementById('art7-female').value = Math.round(cat.femaleMeanBase || 0);
      document.getElementById('art7-male').value = Math.round(cat.maleMeanBase || 0);
      updateArticle7Builder();
      switchView('builder');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  // Action plan
  els.actionPlanList.innerHTML = analysis.actionPlan.map((item) => {
    return (
      '<article class="action-item severity-' + escapeHtml(item.severity) + '">' +
        '<div class="action-article">' + escapeHtml(item.article) + '</div>' +
        '<h4>' + escapeHtml(item.title) + '</h4>' +
        '<p>' + escapeHtml(item.detail) + '</p>' +
      '</article>'
    );
  }).join('');

  els.csvParseStatus.textContent = 'Analyzed ' + rowCount + ' FTE-normalized payroll rows across ' + analysis.categories.length + ' worker categories.';
}

function runCsvAnalysis(csvText) {
  hideNotice(els.studioFeedback);
  const rows = engine.parsePayrollCsv(csvText);
  state.currentRows = rows;
  if (rows.length === 0) {
    els.csvParseStatus.textContent = 'No valid payroll rows found. Include gender and base_salary columns.';
    showNotice(els.studioFeedback, 'Could not parse valid payroll rows. Ensure headers include gender and base_salary.', 'is-error');
    return;
  }
  const analysis = engine.analyzePayGap(rows);
  renderAnalysis(analysis, rows.length);
}

function loadSamplePayroll() {
  els.csvInput.value = engine.SAMPLE_PAYROLL_CSV;
  els.auditCompany.value = 'NordicPulse Cloud GmbH';
  els.auditYear.value = '2026';
  runCsvAnalysis(engine.SAMPLE_PAYROLL_CSV);
}

// Article 5 & Article 7 Builders
function updateJobAdBuilder() {
  const res = engine.generateJobAdBand({
    roleTitle: document.getElementById('art5-role').value,
    country: document.getElementById('art5-country').value,
    minSalary: Number(document.getElementById('art5-min').value),
    maxSalary: Number(document.getElementById('art5-max').value),
    currency: document.getElementById('art5-currency').value,
    payBasis: document.getElementById('art5-basis').value,
    objectiveCriteria: document.getElementById('art5-criteria').value
  });
  document.getElementById('art5-guidance').textContent = res.recruiterGuidance;
  document.getElementById('art5-output').textContent = res.disclosureBlock;
}

function updateArticle7Builder() {
  const res = engine.generateArticle7Letter({
    companyName: document.getElementById('art7-company').value,
    employeeRole: document.getElementById('art7-role').value,
    categoryMin: Number(document.getElementById('art7-min').value),
    categoryMedian: Number(document.getElementById('art7-median').value),
    categoryMax: Number(document.getElementById('art7-max').value),
    currency: document.getElementById('art7-currency').value,
    femaleAvg: Number(document.getElementById('art7-female').value),
    maleAvg: Number(document.getElementById('art7-male').value)
  });
  const badge = document.getElementById('art7-status');
  badge.className = 'badge ' + (res.jointAssessmentFlag ? 'badge-alert' : 'badge-ok');
  badge.textContent = res.jointAssessmentFlag
    ? ('⚠ Gap ' + formatPct(res.gapPct) + ' (>=5% Trigger)')
    : ('Gap ' + formatPct(res.gapPct) + ' · 60-Day SLA');
  document.getElementById('art7-output').textContent = res.body;
}

function copyOutput(text, buttonEl) {
  if (!navigator.clipboard || !navigator.clipboard.writeText) return;
  navigator.clipboard.writeText(text).then(() => {
    const prev = buttonEl.textContent;
    buttonEl.textContent = 'Copied to Clipboard';
    setTimeout(() => { buttonEl.textContent = prev; }, 1600);
  });
}

// Saved Audits UI rendering
function renderSavedAudits() {
  const count = state.savedAudits.length;
  els.savedQuotaLabel.textContent = 'Free tier: ' + count + ' / ' + FREE_SAVED_AUDIT_CAP + ' saved';
  els.savedCountPill.textContent = String(count);
  els.savedCountPill.hidden = !state.currentUser;

  if (!state.currentUser) {
    els.savedSignedOut.hidden = false;
    els.savedSignedIn.hidden = true;
    return;
  }

  els.savedSignedOut.hidden = true;
  els.savedSignedIn.hidden = false;

  if (count === 0) {
    els.savedAuditsList.innerHTML =
      '<div class="card" style="text-align:center; padding:1.75rem;">' +
        '<p style="margin:0 0 0.85rem; color:var(--ink-secondary);">No saved audit snapshots yet. Run an analysis in the Studio and click <strong>Save Audit to Account</strong>.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" id="btn-empty-go-studio">Go to Audit Studio</button>' +
      '</div>';
    const goBtn = document.getElementById('btn-empty-go-studio');
    if (goBtn) goBtn.addEventListener('click', () => switchView('studio'));
    return;
  }

  els.savedAuditsList.innerHTML = state.savedAudits.map((item) => {
    const badge = item.triggeredCount > 0
      ? '<span class="badge badge-alert">&#9888; ' + item.triggeredCount + ' Trigger' + (item.triggeredCount === 1 ? '' : 's') + '</span>'
      : '<span class="badge badge-ok">0 Triggers</span>';
    return (
      '<article class="audit-card">' +
        '<div>' +
          '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.55rem;">' +
            '<strong>' + escapeHtml(item.companyName) + '</strong>' +
            '<span class="badge badge-neutral">FY ' + escapeHtml(item.reportingYear) + '</span>' +
            badge +
          '</div>' +
          '<div class="audit-meta">' +
            '<span>Headcount: ' + escapeHtml(item.headcount) + '</span>' +
            '<span>Mean Gap: ' + formatPct(item.meanBaseGapPct) + '</span>' +
            '<span>Median Gap: ' + formatPct(item.medianBaseGapPct) + '</span>' +
            '<span>Readiness: ' + escapeHtml(item.readinessScore) + '/100</span>' +
            '<span>Updated: ' + escapeHtml((item.updatedAt || '').slice(0, 10)) + '</span>' +
          '</div>' +
          (item.notes
            ? '<p style="margin:0.45rem 0 0; font-size:0.84rem; color:var(--ink-secondary);">' + escapeHtml(item.notes) + '</p>'
            : '') +
        '</div>' +
        '<div style="display:flex; gap:0.45rem; align-items:center;">' +
          '<button type="button" class="btn btn-sm" data-edit-note="' + escapeHtml(item.id) + '">Edit Memo</button>' +
          '<button type="button" class="btn btn-sm btn-danger-outline" data-delete-audit="' + escapeHtml(item.id) + '">Delete</button>' +
        '</div>' +
      '</article>'
    );
  }).join('');

  els.savedAuditsList.querySelectorAll('[data-edit-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.editNote;
      const existing = state.savedAudits.find((a) => a.id === id);
      if (!existing || !state.db || !state.currentUser) return;
      const updated = window.prompt('Update audit compliance memo:', existing.notes || '');
      if (updated === null) return;
      const cleanNotes = updated.trim().slice(0, 2000);
      try {
        await updateDoc(doc(state.db, 'audits', id), {
          ownerId: existing.ownerId,
          companyName: existing.companyName,
          reportingYear: existing.reportingYear,
          headcount: existing.headcount,
          meanBaseGapPct: existing.meanBaseGapPct,
          medianBaseGapPct: existing.medianBaseGapPct,
          triggeredCount: existing.triggeredCount,
          readinessScore: existing.readinessScore,
          notes: cleanNotes,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        });
        showNotice(els.savedFeedback, 'Audit memo updated.', 'is-success');
      } catch (err) {
        handleFirestoreError(err, 'update', 'audits/' + id);
        showNotice(els.savedFeedback, 'Could not update audit memo. Please try again.', 'is-error');
      }
    });
  });

  els.savedAuditsList.querySelectorAll('[data-delete-audit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteAudit;
      if (!state.db || !state.currentUser) return;
      if (!window.confirm('Delete this saved audit snapshot? This cannot be undone.')) return;
      try {
        await deleteDoc(doc(state.db, 'audits', id));
        showNotice(els.savedFeedback, 'Audit snapshot deleted.', 'is-success');
      } catch (err) {
        handleFirestoreError(err, 'delete', 'audits/' + id);
        showNotice(els.savedFeedback, 'Could not delete audit snapshot. Please try again.', 'is-error');
      }
    });
  });
}

// Auth UI + Popup Sign-In
function showAuthFallback(reason) {
  els.authFallbackText.textContent = reason;
  els.authFallbackLink.href = window.location.href;
  els.authFallbackBanner.hidden = false;
}

async function triggerGoogleSignIn() {
  if (!state.auth) {
    showNotice(els.studioFeedback, 'Account sign-in is still initializing. Please wait a moment and try again.', 'is-error');
    return null;
  }
  els.authFallbackBanner.hidden = true;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(state.auth, provider);
    return cred.user;
  } catch (err) {
    const code = err && err.code ? err.code : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      window.self !== window.top
    ) {
      showAuthFallback('Sign-in popup could not open inside this view. Open PayLens EU in a full browser tab to sign in with Google.');
    } else if (code !== 'auth/popup-closed-by-user') {
      showNotice(els.studioFeedback, 'Sign-in could not be completed (' + (code || 'error') + ').', 'is-error');
    }
    return null;
  }
}

function updateAuthHeader(user) {
  if (user) {
    els.btnSignIn.hidden = true;
    els.userBadge.hidden = false;
    const label = user.displayName || user.email || 'Signed in';
    els.userName.textContent = label.split(' ')[0];
    if (user.photoURL) {
      els.userAvatar.innerHTML = '<img src="' + escapeHtml(user.photoURL) + '" alt="">';
    } else {
      els.userAvatar.textContent = label.charAt(0).toUpperCase();
    }
  } else {
    els.btnSignIn.hidden = false;
    els.userBadge.hidden = true;
  }
}

// Deferred Sign-In on Save Audit
async function handleSaveAudit() {
  hideNotice(els.studioFeedback);
  if (!state.currentAnalysis || state.currentAnalysis.headcount.total === 0) {
    showNotice(els.studioFeedback, 'Run a payroll CSV analysis first before saving an audit snapshot.', 'is-error');
    return;
  }
  if (!state.auth || !state.db) {
    showNotice(els.studioFeedback, 'Account service is initializing. Please try again in a moment.', 'is-error');
    return;
  }

  let user = state.auth.currentUser;
  if (!user) {
    user = await triggerGoogleSignIn();
    if (!user) return;
  }

  // Verify live owner count against free tier cap (2 saved audits)
  let currentCount = state.savedAudits.length;
  try {
    const q = query(collection(state.db, 'audits'), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    currentCount = snap.size;
  } catch (err) {
    handleFirestoreError(err, 'list', 'audits');
    showNotice(els.studioFeedback, 'Unable to verify your saved audit quota right now.', 'is-error');
    return;
  }

  if (currentCount >= FREE_SAVED_AUDIT_CAP) {
    openUpgradeModal(
      'You have reached the Free Preview limit of 2 saved audits. Upgrade to the €199 Audit Pass (one-time) or €79/mo HR Compliance Pro for unlimited saved audits and full 2027 compliance exports.'
    );
    return;
  }

  const companyName = (els.auditCompany.value || 'Untitled Organization').trim().slice(0, 140) || 'Untitled Organization';
  const rawYear = Math.round(Number(els.auditYear.value) || 2026);
  const reportingYear = Math.max(2020, Math.min(2040, rawYear));
  const headcount = Math.max(1, Math.min(500000, Math.round(state.currentAnalysis.headcount.total)));
  const clampGap = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-100, Math.min(100, Math.round(n * 10) / 10));
  };
  const meanBaseGapPct = clampGap(state.currentAnalysis.overall.meanBaseGapPct ?? 0);
  const medianBaseGapPct = clampGap(state.currentAnalysis.overall.medianBaseGapPct ?? 0);
  const triggeredCount = Math.max(0, Math.min(10000, Math.round(state.currentAnalysis.triggeredCount)));
  const readinessScore = Math.max(0, Math.min(100, Math.round(state.currentAnalysis.readinessScore)));
  const notes = (els.auditNotes.value || '').trim().slice(0, 2000);
  const nowIso = new Date().toISOString();

  const payload = {
    ownerId: user.uid,
    companyName,
    reportingYear,
    headcount,
    meanBaseGapPct,
    medianBaseGapPct,
    triggeredCount,
    readinessScore,
    notes,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  els.btnSaveAudit.disabled = true;
  try {
    await addDoc(collection(state.db, 'audits'), payload);
    showNotice(els.studioFeedback, 'Audit summary saved privately to your account (' + (currentCount + 1) + ' / ' + FREE_SAVED_AUDIT_CAP + ' free slots used).', 'is-success');
  } catch (err) {
    handleFirestoreError(err, 'create', 'audits');
    showNotice(els.studioFeedback, 'Could not save audit snapshot. Please verify your inputs and try again.', 'is-error');
  } finally {
    els.btnSaveAudit.disabled = false;
  }
}

// Initialize Firebase Auth & Firestore (with strict query alignment inside onAuthStateChanged)
async function initAccountServices() {
  try {
    const [fbResp, cfgResp] = await Promise.all([
      fetch('/firebase-applet-config.json', { cache: 'no-store' }),
      fetch('/api/config', { cache: 'no-store' })
    ]);

    if (cfgResp.ok) {
      const apiCfg = await cfgResp.json();
      state.checkoutUrls = Object.assign(state.checkoutUrls, apiCfg);
      if (els.upgradePassLink) els.upgradePassLink.href = state.checkoutUrls.stripe_audit_pass_url;
      if (els.upgradeProLink) els.upgradeProLink.href = state.checkoutUrls.stripe_pro_url;
    }

    if (!fbResp.ok) return;
    const cfg = await fbResp.json();
    const app = initializeApp(cfg);
    state.auth = getAuth(app);
    state.db = cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app);

    onAuthStateChanged(state.auth, (user) => {
      // Clean up any previous listener immediately
      if (state.unsubscribeAudits) {
        state.unsubscribeAudits();
        state.unsubscribeAudits = null;
      }

      state.currentUser = user || null;
      updateAuthHeader(state.currentUser);

      if (!user) {
        state.savedAudits = [];
        renderSavedAudits();
        return;
      }

      // Attach listener strictly scoped to authenticated ownerId
      const auditsQuery = query(collection(state.db, 'audits'), where('ownerId', '==', user.uid));
      state.unsubscribeAudits = onSnapshot(
        auditsQuery,
        (snapshot) => {
          const list = [];
          snapshot.forEach((docSnap) => {
            list.push(Object.assign({ id: docSnap.id }, docSnap.data()));
          });
          list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          state.savedAudits = list;
          renderSavedAudits();
        },
        (error) => {
          handleFirestoreError(error, 'list', 'audits');
          showNotice(els.savedFeedback, 'Could not load saved audits right now.', 'is-error');
        }
      );
    });
  } catch (err) {
    console.error('Initialization error:', err);
  }
}

// Wire Event Listeners
function wireEvents() {
  els.tabs.forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });

  document.querySelectorAll('[data-jump-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.jumpView);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll('[data-open-upgrade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openUpgradeModal(
        'Choose the 2027 Audit Pass (€199 one-time) or HR Compliance Pro (€79/mo) for unlimited saved audits, full board PDF packs, and multi-entity pay-band tracking.'
      );
    });
  });

  els.heroLoadSample.addEventListener('click', () => {
    switchView('studio');
    loadSamplePayroll();
  });

  els.heroOpenUpload.addEventListener('click', () => {
    switchView('studio');
    els.csvFileInput.click();
  });

  els.heroOpenPricing.addEventListener('click', () => {
    switchView('overview');
  });

  els.overviewLaunchStudio.addEventListener('click', () => {
    switchView('studio');
  });

  els.btnLoadSample.addEventListener('click', loadSamplePayroll);

  els.btnDownloadSample.addEventListener('click', () => {
    const blob = new Blob([engine.SAMPLE_PAYROLL_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'paylens-eu-sample-payroll-2026.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  els.btnAnalyzeCsv.addEventListener('click', () => runCsvAnalysis(els.csvInput.value));

  els.csvFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      els.csvInput.value = text;
      runCsvAnalysis(text);
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Drag & Drop CSV
  ['dragenter', 'dragover'].forEach((evt) => {
    els.csvDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.csvDropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    els.csvDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.csvDropzone.classList.remove('is-dragover');
    });
  });
  els.csvDropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      els.csvInput.value = text;
      runCsvAnalysis(text);
    };
    reader.readAsText(file);
  });

  els.btnSaveAudit.addEventListener('click', handleSaveAudit);
  els.btnPrintReport.addEventListener('click', () => {
    if (state.currentAnalysis) {
      const company = (els.auditCompany.value || 'Organization').trim();
      const year = Number(els.auditYear.value) || 2026;
      els.printMetaLine.textContent =
        company + ' · Payroll Year ' + year + ' · Generated ' + new Date().toISOString().slice(0, 10) +
        ' · Directive (EU) 2023/970 (Articles 9 & 10)';
    }
    window.print();
  });

  els.btnSignIn.addEventListener('click', triggerGoogleSignIn);
  els.btnSavedSignIn.addEventListener('click', triggerGoogleSignIn);
  els.btnSignOut.addEventListener('click', async () => {
    if (state.auth) {
      await signOut(state.auth);
    }
  });

  // Art 5 & Art 7 inputs
  ['art5-role', 'art5-country', 'art5-min', 'art5-max', 'art5-currency', 'art5-basis', 'art5-criteria'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateJobAdBuilder);
  });
  document.getElementById('btn-copy-art5').addEventListener('click', (e) => {
    copyOutput(document.getElementById('art5-output').textContent, e.currentTarget);
  });

  ['art7-company', 'art7-role', 'art7-min', 'art7-median', 'art7-max', 'art7-currency', 'art7-female', 'art7-male'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateArticle7Builder);
  });
  document.getElementById('btn-copy-art7').addEventListener('click', (e) => {
    copyOutput(document.getElementById('art7-output').textContent, e.currentTarget);
  });
}

// Bootstrap
initDialogFallbacks();
wireEvents();
loadSamplePayroll();
updateJobAdBuilder();
updateArticle7Builder();
renderSavedAudits();
initAccountServices();
