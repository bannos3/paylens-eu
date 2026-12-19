(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PayLensEngine = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STANDARD_FTE_HOURS = 40;
  const WEEKS_PER_YEAR = 52;

  function round1(val) {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    return Math.round(val * 10) / 10;
  }

  function round2(val) {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    return Math.round(val * 100) / 100;
  }

  function mean(nums) {
    if (!nums || nums.length === 0) return null;
    let sum = 0;
    for (let i = 0; i < nums.length; i += 1) sum += nums[i];
    return sum / nums.length;
  }

  function median(nums) {
    if (!nums || nums.length === 0) return null;
    const sorted = nums.slice().sort(function (a, b) { return a - b; });
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
      return (sorted[mid - 1] + sorted[mid]) / 2;
    }
    return sorted[mid];
  }

  function calcGapPct(maleVal, femaleVal) {
    if (maleVal === null || femaleVal === null || maleVal <= 0) return null;
    return round1(((maleVal - femaleVal) / maleVal) * 100);
  }

  function normalizeGender(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'f' || val === 'female' || val === 'w' || val === 'woman' || val === 'frau' || val === 'femme') {
      return 'female';
    }
    if (val === 'm' || val === 'male' || val === 'man' || val === 'mann' || val === 'homme') {
      return 'male';
    }
    return 'other';
  }

  function parseNumber(raw, fallback) {
    if (raw === null || raw === undefined) return fallback;
    const cleaned = String(raw)
      .trim()
      .replace(/[€$£,\s]/g, '');
    if (!cleaned) return fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseCsvLines(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    const records = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i += 1;
        row.push(field.trim());
        if (row.some(function (c) { return c.length > 0; })) records.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some(function (c) { return c.length > 0; })) records.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }

    row.push(field.trim());
    if (row.some(function (c) { return c.length > 0; })) records.push(row);
    return records;
  }

  /**
   * Parses payroll CSV into normalized FTE rows.
   * Expected columns: employee_id,department,role,level,gender,base_salary,variable_bonus,hours_per_week
   */
  function parsePayrollCsv(csvText) {
    const records = parseCsvLines(csvText);
    if (records.length < 2) return [];

    const headerMap = {};
    const rawHeaders = records[0];
    for (let i = 0; i < rawHeaders.length; i += 1) {
      const key = rawHeaders[i].trim().toLowerCase().replace(/[\s-]+/g, '_');
      headerMap[key] = i;
    }

    function col(record, names, fallback) {
      for (let i = 0; i < names.length; i += 1) {
        const idx = headerMap[names[i]];
        if (idx !== undefined && record[idx] !== undefined) {
          return record[idx];
        }
      }
      return fallback;
    }

    const rows = [];
    for (let r = 1; r < records.length; r += 1) {
      const rec = records[r];
      const baseSalary = parseNumber(col(rec, ['base_salary', 'annual_base', 'salary', 'base'], ''), NaN);
      if (!Number.isFinite(baseSalary) || baseSalary <= 0) continue;

      const variableBonus = Math.max(0, parseNumber(col(rec, ['variable_bonus', 'bonus', 'variable_pay'], '0'), 0));
      const rawHours = parseNumber(col(rec, ['hours_per_week', 'weekly_hours', 'hours'], ''), STANDARD_FTE_HOURS);
      const hoursPerWeek = rawHours > 0 && rawHours <= 80 ? rawHours : STANDARD_FTE_HOURS;
      const fteFactor = STANDARD_FTE_HOURS / hoursPerWeek;

      const fteBaseSalary = round2(baseSalary * fteFactor);
      const fteVariableBonus = round2(variableBonus * fteFactor);
      const fteTotalPay = round2(fteBaseSalary + fteVariableBonus);
      const hourlyRate = round2(baseSalary / (hoursPerWeek * WEEKS_PER_YEAR));

      rows.push({
        employee_id: String(col(rec, ['employee_id', 'id', 'emp_id'], 'EMP-' + r)).trim() || ('EMP-' + r),
        department: String(col(rec, ['department', 'dept', 'team'], 'General')).trim() || 'General',
        role: String(col(rec, ['role', 'job_title', 'title'], '')).trim(),
        level: String(col(rec, ['level', 'grade', 'band'], '')).trim(),
        gender: normalizeGender(col(rec, ['gender', 'sex'], '')),
        base_salary: round2(baseSalary),
        variable_bonus: round2(variableBonus),
        hours_per_week: round2(hoursPerWeek),
        fte_base_salary: fteBaseSalary,
        fte_variable_bonus: fteVariableBonus,
        fte_total_pay: fteTotalPay,
        hourly_rate: hourlyRate
      });
    }

    return rows;
  }

  function normalizeRow(row, idx) {
    const baseSalary = Number(row.base_salary) || 0;
    const variableBonus = Math.max(0, Number(row.variable_bonus) || 0);
    const hoursPerWeek = Number(row.hours_per_week) > 0 ? Number(row.hours_per_week) : STANDARD_FTE_HOURS;
    const fteFactor = STANDARD_FTE_HOURS / hoursPerWeek;
    const fteBase = row.fte_base_salary !== undefined ? Number(row.fte_base_salary) : round2(baseSalary * fteFactor);
    const fteBonus = row.fte_variable_bonus !== undefined ? Number(row.fte_variable_bonus) : round2(variableBonus * fteFactor);

    return {
      employee_id: row.employee_id || ('EMP-' + (idx + 1)),
      department: String(row.department || 'General').trim() || 'General',
      role: String(row.role || '').trim(),
      level: String(row.level || '').trim(),
      gender: normalizeGender(row.gender),
      base_salary: round2(baseSalary),
      variable_bonus: round2(variableBonus),
      hours_per_week: round2(hoursPerWeek),
      fte_base_salary: round2(fteBase),
      fte_variable_bonus: round2(fteBonus),
      fte_total_pay: round2(fteBase + fteBonus),
      hourly_rate: row.hourly_rate !== undefined ? Number(row.hourly_rate) : round2(baseSalary / (hoursPerWeek * WEEKS_PER_YEAR))
    };
  }

  /**
   * Computes EU Pay Transparency Directive (2023/970) Article 9 & Article 10 metrics.
   */
  function analyzePayGap(inputRows) {
    const rows = (Array.isArray(inputRows) ? inputRows : [])
      .map(normalizeRow)
      .filter(function (r) { return r.fte_base_salary > 0; });

    const femaleRows = rows.filter(function (r) { return r.gender === 'female'; });
    const maleRows = rows.filter(function (r) { return r.gender === 'male'; });
    const otherRows = rows.filter(function (r) { return r.gender === 'other'; });

    const headcount = {
      total: rows.length,
      female: femaleRows.length,
      male: maleRows.length,
      other: otherRows.length
    };

    const femaleBases = femaleRows.map(function (r) { return r.fte_base_salary; });
    const maleBases = maleRows.map(function (r) { return r.fte_base_salary; });

    const femaleBonuses = femaleRows.filter(function (r) { return r.fte_variable_bonus > 0; }).map(function (r) { return r.fte_variable_bonus; });
    const maleBonuses = maleRows.filter(function (r) { return r.fte_variable_bonus > 0; }).map(function (r) { return r.fte_variable_bonus; });

    const femaleMeanBase = round2(mean(femaleBases));
    const maleMeanBase = round2(mean(maleBases));
    const femaleMedianBase = round2(median(femaleBases));
    const maleMedianBase = round2(median(maleBases));

    const femaleMeanVariable = round2(mean(femaleBonuses));
    const maleMeanVariable = round2(mean(maleBonuses));
    const femaleMedianVariable = round2(median(femaleBonuses));
    const maleMedianVariable = round2(median(maleBonuses));

    const overall = {
      meanBaseGapPct: calcGapPct(maleMeanBase, femaleMeanBase),
      medianBaseGapPct: calcGapPct(maleMedianBase, femaleMedianBase),
      meanVariableGapPct: calcGapPct(maleMeanVariable, femaleMeanVariable),
      medianVariableGapPct: calcGapPct(maleMedianVariable, femaleMedianVariable),
      femaleBonusPct: femaleRows.length > 0 ? round1((femaleBonuses.length / femaleRows.length) * 100) : 0,
      maleBonusPct: maleRows.length > 0 ? round1((maleBonuses.length / maleRows.length) * 100) : 0,
      femaleMeanBase: femaleMeanBase,
      maleMeanBase: maleMeanBase,
      femaleMedianBase: femaleMedianBase,
      maleMedianBase: maleMedianBase,
      femaleMeanVariable: femaleMeanVariable,
      maleMeanVariable: maleMeanVariable
    };

    // Quartiles Q1 (Lowest) to Q4 (Highest) sorted by FTE total compensation
    const sortedByPay = rows.slice().sort(function (a, b) {
      return a.fte_total_pay - b.fte_total_pay;
    });
    const quartileNames = [
      { id: 'Q1', label: 'Q1 — Lower Quartile' },
      { id: 'Q2', label: 'Q2 — Lower-Middle' },
      { id: 'Q3', label: 'Q3 — Upper-Middle' },
      { id: 'Q4', label: 'Q4 — Upper Quartile' }
    ];
    const quartiles = [];
    const total = sortedByPay.length;
    for (let q = 0; q < 4; q += 1) {
      const start = Math.floor((q * total) / 4);
      const end = Math.floor(((q + 1) * total) / 4);
      const slice = sortedByPay.slice(start, end);
      const fCount = slice.filter(function (r) { return r.gender === 'female'; }).length;
      const mCount = slice.filter(function (r) { return r.gender === 'male'; }).length;
      const oCount = slice.filter(function (r) { return r.gender === 'other'; }).length;
      const count = slice.length;
      quartiles.push({
        id: quartileNames[q].id,
        label: quartileNames[q].label,
        count: count,
        femaleCount: fCount,
        maleCount: mCount,
        otherCount: oCount,
        femalePct: count > 0 ? round1((fCount / count) * 100) : 0,
        malePct: count > 0 ? round1((mCount / count) * 100) : 0,
        otherPct: count > 0 ? round1((oCount / count) * 100) : 0,
        minPay: count > 0 ? round2(slice[0].fte_total_pay) : 0,
        maxPay: count > 0 ? round2(slice[count - 1].fte_total_pay) : 0
      });
    }

    // Categories grouped by Role + Level (or Department if Role is absent)
    const groups = new Map();
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const categoryLabel = r.role
        ? (r.level ? (r.role + ' (' + r.level + ')') : r.role)
        : r.department;
      const key = (r.department + '::' + categoryLabel).toLowerCase();
      if (!groups.has(key)) {
        groups.set(key, {
          key: key,
          category: categoryLabel,
          department: r.department,
          role: r.role || r.department,
          level: r.level || '—',
          rows: []
        });
      }
      groups.get(key).rows.push(r);
    }

    const categories = [];
    groups.forEach(function (group) {
      const fRows = group.rows.filter(function (r) { return r.gender === 'female'; });
      const mRows = group.rows.filter(function (r) { return r.gender === 'male'; });
      const oRows = group.rows.filter(function (r) { return r.gender === 'other'; });

      const fBases = fRows.map(function (r) { return r.fte_base_salary; });
      const mBases = mRows.map(function (r) { return r.fte_base_salary; });
      const fVars = fRows.filter(function (r) { return r.fte_variable_bonus > 0; }).map(function (r) { return r.fte_variable_bonus; });
      const mVars = mRows.filter(function (r) { return r.fte_variable_bonus > 0; }).map(function (r) { return r.fte_variable_bonus; });

      const fMean = round2(mean(fBases));
      const mMean = round2(mean(mBases));
      const fMed = round2(median(fBases));
      const mMed = round2(median(mBases));
      const meanGapPct = calcGapPct(mMean, fMean);
      const medianGapPct = calcGapPct(mMed, fMed);
      const meanVariableGapPct = calcGapPct(mean(mVars), mean(fVars));
      const jointAssessmentTriggered = meanGapPct !== null && Math.abs(meanGapPct) >= 5 && fRows.length > 0 && mRows.length > 0;

      const allBase = group.rows.map(function (r) { return r.fte_base_salary; });

      categories.push({
        key: group.key,
        category: group.category,
        department: group.department,
        role: group.role,
        level: group.level,
        count: group.rows.length,
        femaleCount: fRows.length,
        maleCount: mRows.length,
        otherCount: oRows.length,
        femaleMeanBase: fMean,
        maleMeanBase: mMean,
        femaleMedianBase: fMed,
        maleMedianBase: mMed,
        categoryMin: allBase.length > 0 ? round2(Math.min.apply(null, allBase)) : 0,
        categoryMedian: round2(median(allBase)),
        categoryMax: allBase.length > 0 ? round2(Math.max.apply(null, allBase)) : 0,
        meanGapPct: meanGapPct,
        medianGapPct: medianGapPct,
        meanVariableGapPct: meanVariableGapPct,
        jointAssessmentTriggered: jointAssessmentTriggered
      });
    });

    categories.sort(function (a, b) {
      if (a.jointAssessmentTriggered !== b.jointAssessmentTriggered) {
        return a.jointAssessmentTriggered ? -1 : 1;
      }
      const absA = a.meanGapPct === null ? -1 : Math.abs(a.meanGapPct);
      const absB = b.meanGapPct === null ? -1 : Math.abs(b.meanGapPct);
      return absB - absA;
    });

    const triggeredCount = categories.filter(function (c) { return c.jointAssessmentTriggered; }).length;

    // Readiness score calculation (0–100)
    let readiness = 100;
    if (rows.length === 0) {
      readiness = 0;
    } else {
      readiness -= Math.min(54, triggeredCount * 18);
      if (overall.meanBaseGapPct !== null) {
        if (Math.abs(overall.meanBaseGapPct) >= 5) readiness -= 15;
        else if (Math.abs(overall.meanBaseGapPct) >= 3) readiness -= 8;
      }
      if (overall.medianBaseGapPct !== null && Math.abs(overall.medianBaseGapPct) >= 5) {
        readiness -= 10;
      }
      const q4 = quartiles[3];
      if (q4 && q4.count > 0 && q4.femalePct < 30) {
        readiness -= 8;
      }
      if (Math.abs(overall.maleBonusPct - overall.femaleBonusPct) >= 10) {
        readiness -= 5;
      }
      readiness = Math.max(0, Math.min(100, Math.round(readiness)));
    }

    // Action plan
    const actionPlan = [];
    if (triggeredCount > 0) {
      const names = categories
        .filter(function (c) { return c.jointAssessmentTriggered; })
        .map(function (c) { return c.category + ' (' + (c.meanGapPct > 0 ? '+' : '') + c.meanGapPct + '%)'; })
        .join(', ');
      actionPlan.push({
        severity: 'critical',
        article: 'Article 10 — Joint Pay Assessment',
        title: triggeredCount + ' worker ' + (triggeredCount === 1 ? 'category exceeds' : 'categories exceed') + ' the 5% threshold',
        detail: 'Flagged categories: ' + names + '. Under Directive (EU) 2023/970 Art. 10, if a >=5% pay gap cannot be justified by objective, gender-neutral criteria and is not remedied within 6 months of reporting, a mandatory Joint Pay Assessment with worker representatives is triggered.'
      });
    } else if (rows.length > 0) {
      actionPlan.push({
        severity: 'ok',
        article: 'Article 10 — 5% Threshold Clear',
        title: 'No worker category triggers a mandatory Joint Pay Assessment',
        detail: 'All mixed-gender categories are currently below the 5% mean pay gap threshold. Document your gender-neutral job evaluation criteria ahead of the June 7, 2027 first report.'
      });
    }

    if (overall.meanBaseGapPct !== null && Math.abs(overall.meanBaseGapPct) >= 5) {
      actionPlan.push({
        severity: 'warning',
        article: 'Article 9 — Statutory Reporting',
        title: 'Organization-wide mean base pay gap is ' + overall.meanBaseGapPct + '%',
        detail: 'Review senior-level hiring bands and promotion velocity. EU Member States require employers with 150+ workers to submit their first Article 9 report by June 7, 2027 (covering 2026 payroll data).'
      });
    }

    if (quartiles[3] && quartiles[3].count > 0 && quartiles[3].femalePct < 35) {
      actionPlan.push({
        severity: 'warning',
        article: 'Article 9(1)(f) — Quartile Pay Bands',
        title: 'Upper pay quartile (Q4) female representation is ' + quartiles[3].femalePct + '%',
        detail: 'Upper-quartile gender imbalance is the primary driver of organization-wide mean pay gaps even when same-role pay is equal. Audit promotion rubrics for L4+ and leadership tracks.'
      });
    }

    actionPlan.push({
      severity: 'ok',
      article: 'Articles 5 & 7 — Proactive Transparency',
      title: 'Publish salary ranges in job postings & prepare Article 7 response templates',
      detail: 'EU employers must disclose initial pay or pay ranges before interviews (Art. 5), refrain from asking salary history, and answer employee pay-level requests in writing within 2 months (Art. 7).'
    });

    return {
      headcount: headcount,
      overall: overall,
      quartiles: quartiles,
      categories: categories,
      triggeredCount: triggeredCount,
      readinessScore: readiness,
      actionPlan: actionPlan
    };
  }

  /**
   * Generates EU Directive (2023/970) Article 5 compliant job-ad salary transparency text.
   */
  function generateJobAdBand(opts) {
    const o = opts || {};
    const roleTitle = String(o.roleTitle || 'Senior Software Engineer').trim();
    const country = String(o.country || 'Germany (EU)').trim();
    const currency = String(o.currency || 'EUR').trim().toUpperCase();
    const payBasis = String(o.payBasis || 'annual gross (FTE)').trim();
    const minSalary = Math.max(0, Number(o.minSalary) || 0);
    const maxSalary = Math.max(minSalary, Number(o.maxSalary) || minSalary);
    const criteria = String(
      o.objectiveCriteria || 'role scope, demonstrated technical complexity, relevant domain experience, and market benchmarks'
    ).trim();

    const symbol = currency === 'EUR' ? '€' : (currency === 'GBP' ? '£' : (currency === 'SEK' ? 'SEK ' : (currency + ' ')));
    const fmt = function (n) { return symbol + Math.round(n).toLocaleString('en-US'); };
    const spreadPct = minSalary > 0 ? round1(((maxSalary - minSalary) / minSalary) * 100) : 0;

    const headline = roleTitle + ' — ' + fmt(minSalary) + ' to ' + fmt(maxSalary) + ' ' + payBasis + ' (' + country + ')';
    const disclosureBlock =
      'Compensation & Pay Transparency (' + country + ')\n' +
      'For the ' + roleTitle + ' position, the planned base compensation range is ' + fmt(minSalary) + ' – ' + fmt(maxSalary) + ' ' + payBasis + '. ' +
      'Final placement within this band is determined solely by objective, gender-neutral criteria: ' + criteria + '. ' +
      'In accordance with EU Pay Transparency Directive (EU) 2023/970 (Article 5), we publish this range upfront and do not ask candidates about their current or prior salary history.';

    const recruiterGuidance = spreadPct > 35
      ? 'Advisory: Your band spread is ' + spreadPct + '% (>35%). Narrowing the range to 15%–25% strengthens defensibility under Article 5 transparency standards.'
      : 'Band spread is ' + spreadPct + '%, which aligns well with transparent, defensible EU Article 5 pay-band practice.';

    return {
      headline: headline,
      disclosureBlock: disclosureBlock,
      recruiterGuidance: recruiterGuidance,
      legalBasis: 'Directive (EU) 2023/970 — Article 5 (Pay transparency prior to employment)',
      spreadPct: spreadPct
    };
  }

  /**
   * Generates EU Directive (2023/970) Article 7 employee pay-information request response template.
   */
  function generateArticle7Letter(opts) {
    const o = opts || {};
    const companyName = String(o.companyName || 'Your Organization GmbH').trim();
    const employeeRole = String(o.employeeRole || 'Senior Backend Engineer (L4)').trim();
    const currency = String(o.currency || 'EUR').trim().toUpperCase();
    const reportingPeriod = String(o.reportingPeriod || 'FY 2026').trim();
    const categoryMin = Math.max(0, Number(o.categoryMin) || 0);
    const categoryMedian = Math.max(0, Number(o.categoryMedian) || 0);
    const categoryMax = Math.max(0, Number(o.categoryMax) || 0);
    const femaleAvg = Math.max(0, Number(o.femaleAvg) || 0);
    const maleAvg = Math.max(0, Number(o.maleAvg) || 0);

    const symbol = currency === 'EUR' ? '€' : (currency === 'GBP' ? '£' : (currency + ' '));
    const fmt = function (n) { return symbol + Math.round(n).toLocaleString('en-US'); };
    const gapPct = calcGapPct(maleAvg, femaleAvg);
    const jointAssessmentFlag = gapPct !== null && Math.abs(gapPct) >= 5;

    const subject = 'Response to Pay Information Request (Directive (EU) 2023/970, Article 7) — ' + employeeRole;
    const body =
      'Date: ' + new Date().toISOString().slice(0, 10) + '\n' +
      'From: People & Compensation Compliance, ' + companyName + '\n' +
      'Subject: ' + subject + '\n\n' +
      'Dear Colleague,\n\n' +
      'Thank you for your written request for pay information pursuant to Article 7 of Directive (EU) 2023/970 (EU Pay Transparency Directive). ' +
      'Please find below the anonymized, full-time equivalent (FTE) pay data for your worker category performing the same work or work of equal value (' + reportingPeriod + '):\n\n' +
      '• Worker Category: ' + employeeRole + '\n' +
      '• Category Pay Band (Annual FTE Base): ' + fmt(categoryMin) + ' (Min) | ' + fmt(categoryMedian) + ' (Median) | ' + fmt(categoryMax) + ' (Max)\n' +
      '• Average Pay — Female Workers in Category: ' + fmt(femaleAvg) + '\n' +
      '• Average Pay — Male Workers in Category: ' + fmt(maleAvg) + '\n' +
      '• Category Mean Gender Pay Gap: ' + (gapPct === null ? 'N/A' : ((gapPct > 0 ? '+' : '') + gapPct + '%')) + '\n\n' +
      'Objective Pay & Progression Criteria:\n' +
      companyName + ' determines pay levels and annual progression using documented, gender-neutral criteria covering role impact, technical/functional scope, skills, and sustained performance.\n\n' +
      (jointAssessmentFlag
        ? 'Remediation Note: Because the unadjusted mean gap in this category is at or above 5%, ' + companyName + ' is conducting an objective-criteria review and, where not justified by gender-neutral factors, will implement corrective adjustments within the statutory remediation timeline.\n\n'
        : 'Status Note: The category mean gap is below the 5% Joint Pay Assessment threshold.\n\n') +
      'If you would like clarification on how these criteria apply to your individual pay level, please reply to HR Compliance within 30 days. ' +
      'This written response is provided within the statutory two-month period under Article 7(4).\n\n' +
      'Kind regards,\n' +
      'Compensation & Compliance Team\n' +
      companyName;

    return {
      subject: subject,
      body: body,
      gapPct: gapPct,
      jointAssessmentFlag: jointAssessmentFlag,
      responseDeadlineDays: 60,
      legalBasis: 'Directive (EU) 2023/970 — Article 7 (Right to information)'
    };
  }

  // Realistic 36-employee European SaaS payroll dataset with clean categories + 2 intentional >=5% triggers
  const SAMPLE_PAYROLL_CSV = [
    'employee_id,department,role,level,gender,base_salary,variable_bonus,hours_per_week',
    'EMP-001,Engineering,Senior Backend Engineer,L4,M,92000,9000,40',
    'EMP-002,Engineering,Senior Backend Engineer,L4,M,90000,8500,40',
    'EMP-003,Engineering,Senior Backend Engineer,L4,M,88000,8000,40',
    'EMP-004,Engineering,Senior Backend Engineer,L4,M,94000,9500,40',
    'EMP-005,Engineering,Senior Backend Engineer,L4,F,82000,6000,40',
    'EMP-006,Engineering,Senior Backend Engineer,L4,F,81000,5500,40',
    'EMP-007,Engineering,Senior Backend Engineer,L4,F,66400,4400,32',
    'EMP-008,Engineering,Frontend Engineer,L2,M,66000,3000,40',
    'EMP-009,Engineering,Frontend Engineer,L2,M,65000,3000,40',
    'EMP-010,Engineering,Frontend Engineer,L2,M,67000,3200,40',
    'EMP-011,Engineering,Frontend Engineer,L2,F,65500,3000,40',
    'EMP-012,Engineering,Frontend Engineer,L2,F,64500,2800,40',
    'EMP-013,Engineering,Frontend Engineer,L2,F,65000,3100,40',
    'EMP-014,Sales,Account Executive,L3,M,74000,18000,40',
    'EMP-015,Sales,Account Executive,L3,M,76000,20000,40',
    'EMP-016,Sales,Account Executive,L3,M,72000,17500,40',
    'EMP-017,Sales,Account Executive,L3,F,67500,14000,40',
    'EMP-018,Sales,Account Executive,L3,F,68500,15000,40',
    'EMP-019,Sales,Account Executive,L3,F,69000,14500,40',
    'EMP-020,Product,Product Manager,L3,M,84000,7000,40',
    'EMP-021,Product,Product Manager,L3,M,83000,6500,40',
    'EMP-022,Product,Product Manager,L3,F,82500,6800,40',
    'EMP-023,Product,Product Manager,L3,F,81500,6400,40',
    'EMP-024,Product,Product Manager,L3,F,82000,6500,40',
    'EMP-025,Design,Product Designer,L2,M,62000,2500,40',
    'EMP-026,Design,Product Designer,L2,M,63000,2500,40',
    'EMP-027,Design,Product Designer,L2,F,63500,2600,40',
    'EMP-028,Design,Product Designer,L2,F,62500,2500,40',
    'EMP-029,Design,Product Designer,L2,Other,63000,2500,40',
    'EMP-030,Operations,Customer Success Specialist,L2,M,54000,2000,40',
    'EMP-031,Operations,Customer Success Specialist,L2,M,55000,2000,40',
    'EMP-032,Operations,Customer Success Specialist,L2,F,54000,2000,40',
    'EMP-033,Operations,Customer Success Specialist,L2,F,43200,1600,32',
    'EMP-034,Operations,Customer Success Specialist,L2,F,53500,1900,40',
    'EMP-035,Leadership,VP / Director,L5,M,128000,22000,40',
    'EMP-036,Leadership,VP / Director,L5,F,124000,20000,40'
  ].join('\n');

  return {
    STANDARD_FTE_HOURS: STANDARD_FTE_HOURS,
    parsePayrollCsv: parsePayrollCsv,
    analyzePayGap: analyzePayGap,
    generateJobAdBand: generateJobAdBand,
    generateArticle7Letter: generateArticle7Letter,
    SAMPLE_PAYROLL_CSV: SAMPLE_PAYROLL_CSV
  };
}));
