'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');

const engine = require('../lib/payGapEngine');
const { createServer } = require('../server');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('PASS:', name);
  } catch (err) {
    failed += 1;
    console.error('FAIL:', name);
    console.error(' ', err && err.stack ? err.stack : err);
  }
}

function request(port, method, reqPath, body, headers) {
  return new Promise(function (resolve, reject) {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: port,
        path: reqPath,
        method: method,
        headers: headers || {}
      },
      function (res) {
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  // 1. parsePayrollCsv tests
  await test('parsePayrollCsv handles quoted fields, trims whitespace, normalizes gender & FTE', function () {
    const csv = [
      'employee_id,department,role,level,gender,base_salary,variable_bonus,hours_per_week',
      'E-1,"Engineering, Core","Backend Engineer",L4, Male ,90000,9000,40',
      'E-2,Engineering,"Backend Engineer",L4,W,40000,4000,20',
      'E-3,Engineering,"Backend Engineer",L4,F,"80,000","€5,000",40',
      'E-4,Design,Designer,L2,Non-Binary,60000,,40'
    ].join('\n');

    const rows = engine.parsePayrollCsv(csv);
    assert.equal(rows.length, 4);
    assert.equal(rows[0].department, 'Engineering, Core');
    assert.equal(rows[0].gender, 'male');
    assert.equal(rows[0].fte_base_salary, 90000);

    // Part-time 20h/wk at 40,000 normalizes to 80,000 FTE
    assert.equal(rows[1].gender, 'female');
    assert.equal(rows[1].fte_base_salary, 80000);
    assert.equal(rows[1].fte_variable_bonus, 8000);

    assert.equal(rows[2].gender, 'female');
    assert.equal(rows[2].base_salary, 80000);
    assert.equal(rows[2].variable_bonus, 5000);

    assert.equal(rows[3].gender, 'other');
    assert.equal(rows[3].variable_bonus, 0);
  });

  // 2. analyzePayGap exact mean, median, quartiles, and >= 5% trigger math
  await test('analyzePayGap computes exact mean/median gaps, quartiles, and 5% Article 10 triggers', function () {
    const csv = [
      'employee_id,department,role,level,gender,base_salary,variable_bonus,hours_per_week',
      '1,Eng,Dev,L3,M,100000,10000,40',
      '2,Eng,Dev,L3,M,100000,0,40',
      '3,Eng,Dev,L3,F,90000,5000,40',
      '4,Eng,Dev,L3,F,90000,5000,40',
      '5,Ops,Analyst,L2,M,60000,0,40',
      '6,Ops,Analyst,L2,M,62000,0,40',
      '7,Ops,Analyst,L2,F,60000,0,40',
      '8,Ops,Analyst,L2,F,60000,0,40'
    ].join('\n');

    const rows = engine.parsePayrollCsv(csv);
    const res = engine.analyzePayGap(rows);

    assert.equal(res.headcount.total, 8);
    assert.equal(res.headcount.male, 4);
    assert.equal(res.headcount.female, 4);

    // Male mean base = (100k+100k+60k+62k)/4 = 80500
    // Female mean base = (90k+90k+60k+60k)/4 = 75000
    // Gap = (80500 - 75000)/80500 * 100 = 6.832... -> 6.8%
    assert.equal(res.overall.maleMeanBase, 80500);
    assert.equal(res.overall.femaleMeanBase, 75000);
    assert.equal(res.overall.meanBaseGapPct, 6.8);

    // Male median base = median([60k, 62k, 100k, 100k]) = 81000
    // Female median base = median([60k, 60k, 90k, 90k]) = 75000
    // Gap = (81000 - 75000)/81000 * 100 = 7.407... -> 7.4%
    assert.equal(res.overall.maleMedianBase, 81000);
    assert.equal(res.overall.femaleMedianBase, 75000);
    assert.equal(res.overall.medianBaseGapPct, 7.4);

    // Bonus participation: Male 1/4 = 25%, Female 2/4 = 50%
    assert.equal(res.overall.maleBonusPct, 25);
    assert.equal(res.overall.femaleBonusPct, 50);
    // Variable gap among bonus recipients: Male 10000 vs Female 5000 -> +50%
    assert.equal(res.overall.meanVariableGapPct, 50);

    // Quartiles: 4 quartiles of 2 people each
    assert.equal(res.quartiles.length, 4);
    assert.equal(res.quartiles[0].count, 2);
    assert.equal(res.quartiles[3].count, 2);
    assert.equal(res.quartiles[3].malePct, 100);

    // Categories: Dev (L3) has +10% gap (triggered); Analyst (L2) has +1.6% gap (not triggered)
    assert.equal(res.triggeredCount, 1);
    const devCat = res.categories.find(function (c) { return c.role === 'Dev'; });
    const opsCat = res.categories.find(function (c) { return c.role === 'Analyst'; });
    assert.equal(devCat.meanGapPct, 10);
    assert.equal(devCat.jointAssessmentTriggered, true);
    assert.equal(opsCat.meanGapPct, 1.6);
    assert.equal(opsCat.jointAssessmentTriggered, false);
  });

  // 3. SAMPLE_PAYROLL_CSV verification
  await test('SAMPLE_PAYROLL_CSV contains 36 employees and triggers exactly 2 categories >= 5%', function () {
    const rows = engine.parsePayrollCsv(engine.SAMPLE_PAYROLL_CSV);
    assert.equal(rows.length, 36);
    const res = engine.analyzePayGap(rows);
    assert.equal(res.headcount.total, 36);
    assert.equal(res.triggeredCount, 2);
    assert.ok(res.readinessScore >= 0 && res.readinessScore <= 100);
    assert.ok(res.actionPlan.length >= 2);
  });

  // 4. generateJobAdBand tests
  await test('generateJobAdBand creates Article 5 compliant copy and band spread advisory', function () {
    const out = engine.generateJobAdBand({
      roleTitle: 'Staff Engineer',
      country: 'France (EU)',
      minSalary: 80000,
      maxSalary: 96000,
      currency: 'EUR',
      payBasis: 'annual gross (FTE)',
      objectiveCriteria: 'architecture ownership and scope'
    });
    assert.equal(out.spreadPct, 20);
    assert.match(out.disclosureBlock, /Article 5/);
    assert.match(out.disclosureBlock, /€80,000/);
    assert.match(out.disclosureBlock, /€96,000/);
    assert.match(out.disclosureBlock, /salary history/i);
  });

  // 5. generateArticle7Letter tests
  await test('generateArticle7Letter creates Article 7 written reply with 5% flag detection', function () {
    const out = engine.generateArticle7Letter({
      companyName: 'EuroTech GmbH',
      employeeRole: 'Senior Backend Engineer (L4)',
      categoryMin: 80000,
      categoryMedian: 88000,
      categoryMax: 95000,
      currency: 'EUR',
      femaleAvg: 82000,
      maleAvg: 91000
    });
    assert.equal(out.gapPct, 9.9);
    assert.equal(out.jointAssessmentFlag, true);
    assert.equal(out.responseDeadlineDays, 60);
    assert.match(out.body, /Article 7/);
    assert.match(out.body, /EuroTech GmbH/);
    assert.match(out.body, /two-month/i);
  });

  // 6. HTTP route & SEO smoke tests on port 8091
  const TEST_PORT = 8091;
  const server = createServer();
  await new Promise(function (resolve) { server.listen(TEST_PORT, '127.0.0.1', resolve); });

  try {
    await test('GET / serves SSR homepage with OG/Twitter/canonical tags and all 3 micro-tool cards', async function () {
      const r = await request(TEST_PORT, 'GET', '/');
      assert.equal(r.status, 200);
      assert.match(r.body, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:8091\/">/);
      assert.match(r.body, /property="og:image" content="http:\/\/127\.0\.0\.1:8091\/og-card\.png"/);
      assert.match(r.body, /name="twitter:card" content="summary_large_image"/);
      assert.match(r.body, /\/tools\/eu-pay-gap-5-percent-calculator/);
      assert.match(r.body, /\/tools\/eu-job-ad-salary-band-generator/);
      assert.match(r.body, /\/tools\/eu-employee-pay-request-template/);
      // Confirm no tech-stack callouts leak in UI text
      assert.doesNotMatch(r.body, /\b(Firestore|Cloud Run|Node\.js|Google Cloud)\b/i);
    });

    await test('GET /tools/:slug serves all 3 micro-tools with @graph SoftwareApplication + FAQPage JSON-LD & EUR-Lex link', async function () {
      const slugs = [
        'eu-pay-gap-5-percent-calculator',
        'eu-job-ad-salary-band-generator',
        'eu-employee-pay-request-template'
      ];
      for (const slug of slugs) {
        const r = await request(TEST_PORT, 'GET', '/tools/' + slug);
        assert.equal(r.status, 200);
        assert.match(r.body, /"@type":"SoftwareApplication"/);
        assert.match(r.body, /"@type":"FAQPage"/);
        assert.match(r.body, /https:\/\/eur-lex\.europa\.eu\/eli\/dir\/2023\/970\/oj\/eng/);
        assert.match(r.body, new RegExp('canonical" href="http://127\\.0\\.0\\.1:8091/tools/' + slug));
      }
      const missing = await request(TEST_PORT, 'GET', '/tools/nonexistent-tool');
      assert.equal(missing.status, 404);
    });

    await test('GET /legal, /robots.txt, /sitemap.xml, /api/config, /firebase-applet-config.json work', async function () {
      const legal = await request(TEST_PORT, 'GET', '/legal');
      assert.equal(legal.status, 200);
      assert.match(legal.body, /GDPR/i);
      assert.match(legal.body, /rel="canonical"/);

      const robots = await request(TEST_PORT, 'GET', '/robots.txt');
      assert.equal(robots.status, 200);
      assert.match(robots.body, /Sitemap: http:\/\/127\.0\.0\.1:8091\/sitemap\.xml/);

      const sitemap = await request(TEST_PORT, 'GET', '/sitemap.xml');
      assert.equal(sitemap.status, 200);
      assert.match(sitemap.body, /\/tools\/eu-pay-gap-5-percent-calculator/);
      assert.match(sitemap.body, /\/legal/);

      const apiCfg = await request(TEST_PORT, 'GET', '/api/config');
      assert.equal(apiCfg.status, 200);
      const parsedCfg = JSON.parse(apiCfg.body);
      assert.ok(parsedCfg.stripe_audit_pass_url);
      assert.ok(parsedCfg.stripe_pro_url);

      const fbCfg = await request(TEST_PORT, 'GET', '/firebase-applet-config.json');
      assert.equal(fbCfg.status, 200);
      const parsedFb = JSON.parse(fbCfg.body);
      assert.equal(parsedFb.firestoreDatabaseId, 'paylens-eu-db');
    });

    await test('POST /api/analyze analyzes CSV payload server-side', async function () {
      const payload = JSON.stringify({ csv: engine.SAMPLE_PAYROLL_CSV });
      const r = await request(TEST_PORT, 'POST', '/api/analyze', payload, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      });
      assert.equal(r.status, 200);
      const data = JSON.parse(r.body);
      assert.equal(data.ok, true);
      assert.equal(data.rowCount, 36);
      assert.equal(data.analysis.triggeredCount, 2);
    });

    await test('GET /lib/payGapEngine.js and /css/styles.css serve static assets', async function () {
      const libRes = await request(TEST_PORT, 'GET', '/lib/payGapEngine.js');
      assert.equal(libRes.status, 200);
      assert.match(libRes.body, /PayLensEngine/);

      const cssRes = await request(TEST_PORT, 'GET', '/css/styles.css');
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.body, /--bg-paper: #F7F6F2/);
    });
  } finally {
    await new Promise(function (resolve) { server.close(resolve); });
  }

  console.log('\nSummary: ' + passed + ' passed, ' + failed + ' failed.');
  if (failed > 0) process.exit(1);
}

run().catch(function (err) {
  console.error(err);
  process.exit(1);
});
