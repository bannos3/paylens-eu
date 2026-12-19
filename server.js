'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const engine = require('./lib/payGapEngine');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const LIB_DIR = path.join(ROOT_DIR, 'lib');
const REGISTRY_PATH = path.join(PUBLIC_DIR, 'data', 'tools-registry.json');
const FIREBASE_CONFIG_PATH = path.join(ROOT_DIR, 'firebase-applet-config.json');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB CSV upload limit

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8'
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadToolsRegistry() {
  const raw = fs.readFileSync(REGISTRY_PATH, 'utf8');
  return JSON.parse(raw);
}

function getBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || 'http';
  const host = req.headers.host || ('localhost:' + PORT);
  return proto + '://' + host;
}

function buildMetaTags({ title, description, canonicalUrl, ogImageUrl, type }) {
  const t = escapeHtml(title);
  const d = escapeHtml(description);
  const c = escapeHtml(canonicalUrl);
  const img = escapeHtml(ogImageUrl);
  const ogType = escapeHtml(type || 'website');

  return [
    '<title>' + t + '</title>',
    '<meta name="description" content="' + d + '">',
    '<link rel="canonical" href="' + c + '">',
    '<meta property="og:type" content="' + ogType + '">',
    '<meta property="og:site_name" content="PayLens EU">',
    '<meta property="og:title" content="' + t + '">',
    '<meta property="og:description" content="' + d + '">',
    '<meta property="og:url" content="' + c + '">',
    '<meta property="og:image" content="' + img + '">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + t + '">',
    '<meta name="twitter:description" content="' + d + '">',
    '<meta name="twitter:image" content="' + img + '">'
  ].join('\n  ');
}

function renderSsrToolCards(tools) {
  return tools.map(function (tool) {
    return (
      '<article class="tool-seo-card">' +
        '<span class="eyebrow-pill">' + escapeHtml(tool.badge) + '</span>' +
        '<h3><a href="/tools/' + escapeHtml(tool.slug) + '">' + escapeHtml(tool.shortTitle) + '</a></h3>' +
        '<p>' + escapeHtml(tool.metaDescription) + '</p>' +
        '<a class="text-link" href="/tools/' + escapeHtml(tool.slug) + '">Open free tool &rarr;</a>' +
      '</article>'
    );
  }).join('\n');
}

function renderHomePage(req) {
  const template = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const tools = loadToolsRegistry();
  const baseUrl = getBaseUrl(req);
  const canonicalUrl = baseUrl + '/';
  const ogImageUrl = baseUrl + '/og-card.png';

  const metaTags = buildMetaTags({
    title: 'PayLens EU — EU Pay Transparency Directive (2023/970) Gender Pay Gap Audit & Salary Band Studio',
    description: 'Audit 2026 payroll data for the June 7, 2027 EU Pay Transparency Directive (2023/970) deadline. Detect 5% Article 10 Joint Pay Assessment triggers, calculate pay quartiles, and generate Article 5 & Article 7 compliance documents.',
    canonicalUrl: canonicalUrl,
    ogImageUrl: ogImageUrl,
    type: 'website'
  });

  const homeJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'PayLens EU',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    url: canonicalUrl,
    description: 'EU Pay Transparency Directive (2023/970) gender pay gap audit studio, 5% Article 10 trigger detector, and Article 5/7 template builder for EU employers.',
    offers: [
      { '@type': 'Offer', name: 'Free Preview', price: '0', priceCurrency: 'EUR' },
      { '@type': 'Offer', name: '2027 Audit Pass', price: '199', priceCurrency: 'EUR' },
      { '@type': 'Offer', name: 'HR Compliance Pro', price: '79', priceCurrency: 'EUR' }
    ]
  }).replace(/</g, '\\u003c');

  return template
    .replace('<!--SSR_META-->', metaTags + '\n  <script type="application/ld+json">' + homeJsonLd + '</script>')
    .replace('<!--SSR_TOOLS_CARDS-->', renderSsrToolCards(tools));
}

function renderToolPage(req, slug) {
  const tools = loadToolsRegistry();
  const tool = tools.find(function (t) { return t.slug === slug; });
  if (!tool) return null;

  const template = fs.readFileSync(path.join(PUBLIC_DIR, 'tools.html'), 'utf8');
  const baseUrl = getBaseUrl(req);
  const canonicalUrl = baseUrl + '/tools/' + tool.slug;
  const ogImageUrl = baseUrl + '/og-card.png';

  const metaTags = buildMetaTags({
    title: tool.title,
    description: tool.metaDescription,
    canonicalUrl: canonicalUrl,
    ogImageUrl: ogImageUrl,
    type: 'website'
  });

  const graphLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        name: tool.shortTitle + ' — PayLens EU',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        url: canonicalUrl,
        description: tool.metaDescription,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'EUR'
        }
      },
      {
        '@type': 'FAQPage',
        mainEntity: (tool.faqs || []).map(function (f) {
          return {
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: f.a
            }
          };
        })
      }
    ]
  }).replace(/</g, '\\u003c');

  const faqHtml = (tool.faqs || []).map(function (f) {
    return (
      '<details class="faq-item" open>' +
        '<summary>' + escapeHtml(f.q) + '</summary>' +
        '<p>' + escapeHtml(f.a) + '</p>' +
      '</details>'
    );
  }).join('\n');

  const otherToolsHtml = tools
    .filter(function (t) { return t.slug !== tool.slug; })
    .map(function (t) {
      return (
        '<a class="related-tool-link" href="/tools/' + escapeHtml(t.slug) + '">' +
          '<span class="eyebrow-pill">' + escapeHtml(t.badge) + '</span>' +
          '<strong>' + escapeHtml(t.shortTitle) + '</strong>' +
        '</a>'
      );
    }).join('\n');

  const toolBootstrapJson = JSON.stringify({
    slug: tool.slug,
    toolType: tool.toolType,
    shortTitle: tool.shortTitle
  }).replace(/</g, '\\u003c');

  return template
    .replace('<!--SSR_META-->', metaTags + '\n  <script type="application/ld+json">' + graphLd + '</script>')
    .replaceAll('{{TOOL_BADGE}}', escapeHtml(tool.badge))
    .replaceAll('{{TOOL_H1}}', escapeHtml(tool.h1))
    .replaceAll('{{TOOL_SUBTITLE}}', escapeHtml(tool.subtitle))
    .replaceAll('{{EUR_LEX_URL}}', escapeHtml(tool.eurLexUrl))
    .replaceAll('{{EUR_LEX_LABEL}}', escapeHtml(tool.eurLexLabel))
    .replace('<!--SSR_FAQS-->', faqHtml)
    .replace('<!--SSR_OTHER_TOOLS-->', otherToolsHtml)
    .replace('/*SSR_TOOL_BOOTSTRAP*/', toolBootstrapJson);
}

function renderLegalPage(req) {
  const template = fs.readFileSync(path.join(PUBLIC_DIR, 'legal.html'), 'utf8');
  const baseUrl = getBaseUrl(req);
  const canonicalUrl = baseUrl + '/legal';
  const ogImageUrl = baseUrl + '/og-card.png';

  const metaTags = buildMetaTags({
    title: 'Legal Terms, GDPR Privacy Policy & Compliance Disclaimer — PayLens EU',
    description: 'PayLens EU terms of service, GDPR data minimization practices, browser-local payroll analysis notice, and non-legal-advice disclaimer for Directive (EU) 2023/970.',
    canonicalUrl: canonicalUrl,
    ogImageUrl: ogImageUrl,
    type: 'article'
  });

  return template.replace('<!--SSR_META-->', metaTags);
}

function sendResponse(res, statusCode, contentType, body, extraHeaders) {
  const headers = Object.assign({
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  }, extraHeaders || {});
  res.writeHead(statusCode, headers);
  res.end(body);
}

function readRequestBody(req) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, relPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
    sendResponse(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    return true;
  }
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    return false;
  }
  const ext = path.extname(resolvedTarget).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const data = fs.readFileSync(resolvedTarget);
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
  sendResponse(res, 200, mime, data, { 'Cache-Control': cacheControl });
  return true;
}

function createServer() {
  return http.createServer(async function (req, res) {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
      const pathname = decodeURIComponent(parsedUrl.pathname);
      const method = req.method || 'GET';

      // GET /
      if (method === 'GET' && pathname === '/') {
        const html = renderHomePage(req);
        sendResponse(res, 200, 'text/html; charset=utf-8', html, { 'Cache-Control': 'no-cache' });
        return;
      }

      // GET /tools/:slug
      if (method === 'GET' && pathname.startsWith('/tools/')) {
        const slug = pathname.slice('/tools/'.length).replace(/\/+$/, '');
        if (!slug || slug.includes('/')) {
          sendResponse(res, 404, 'text/html; charset=utf-8', '<h1>404 — Tool Not Found</h1><p><a href="/">Return to PayLens EU</a></p>');
          return;
        }
        const html = renderToolPage(req, slug);
        if (!html) {
          sendResponse(res, 404, 'text/html; charset=utf-8', '<h1>404 — Tool Not Found</h1><p><a href="/">Return to PayLens EU</a></p>');
          return;
        }
        sendResponse(res, 200, 'text/html; charset=utf-8', html, { 'Cache-Control': 'no-cache' });
        return;
      }

      // GET /legal
      if (method === 'GET' && (pathname === '/legal' || pathname === '/legal/')) {
        const html = renderLegalPage(req);
        sendResponse(res, 200, 'text/html; charset=utf-8', html, { 'Cache-Control': 'no-cache' });
        return;
      }

      // GET /robots.txt
      if (method === 'GET' && pathname === '/robots.txt') {
        const baseUrl = getBaseUrl(req);
        const robots = [
          'User-agent: *',
          'Allow: /',
          'Disallow: /api/',
          '',
          'Sitemap: ' + baseUrl + '/sitemap.xml'
        ].join('\n');
        sendResponse(res, 200, 'text/plain; charset=utf-8', robots);
        return;
      }

      // GET /sitemap.xml
      if (method === 'GET' && pathname === '/sitemap.xml') {
        const baseUrl = getBaseUrl(req);
        const tools = loadToolsRegistry();
        const today = new Date().toISOString().slice(0, 10);
        const urls = [
          { loc: baseUrl + '/', priority: '1.0' },
          { loc: baseUrl + '/legal', priority: '0.4' }
        ].concat(tools.map(function (t) {
          return { loc: baseUrl + '/tools/' + t.slug, priority: '0.9' };
        }));

        const xml =
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          urls.map(function (u) {
            return (
              '  <url>\n' +
              '    <loc>' + escapeHtml(u.loc) + '</loc>\n' +
              '    <lastmod>' + today + '</lastmod>\n' +
              '    <priority>' + u.priority + '</priority>\n' +
              '  </url>'
            );
          }).join('\n') +
          '\n</urlset>\n';
        sendResponse(res, 200, 'application/xml; charset=utf-8', xml);
        return;
      }

      // GET /firebase-applet-config.json
      if (method === 'GET' && pathname === '/firebase-applet-config.json') {
        if (fs.existsSync(FIREBASE_CONFIG_PATH)) {
          const cfg = fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8');
          sendResponse(res, 200, 'application/json; charset=utf-8', cfg, { 'Cache-Control': 'no-store' });
        } else {
          sendResponse(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'Config not found' }));
        }
        return;
      }

      // GET /api/config
      if (method === 'GET' && pathname === '/api/config') {
        const payload = {
          stripe_audit_pass_url: process.env.STRIPE_AUDIT_PASS_URL || 'https://paylens.eu/checkout/2027-audit-pass',
          stripe_pro_url: process.env.STRIPE_PRO_URL || 'https://paylens.eu/checkout/hr-compliance-pro'
        };
        sendResponse(res, 200, 'application/json; charset=utf-8', JSON.stringify(payload), { 'Cache-Control': 'no-store' });
        return;
      }

      // POST /api/analyze
      if (method === 'POST' && pathname === '/api/analyze') {
        const rawBody = await readRequestBody(req);
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let csvText = rawBody;
        if (contentType.includes('application/json')) {
          try {
            const parsed = JSON.parse(rawBody || '{}');
            csvText = typeof parsed.csv === 'string' ? parsed.csv : '';
          } catch (_err) {
            sendResponse(res, 400, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
            return;
          }
        }
        const rows = engine.parsePayrollCsv(csvText);
        if (rows.length === 0) {
          sendResponse(res, 400, 'application/json; charset=utf-8', JSON.stringify({
            ok: false,
            error: 'No valid payroll rows found. Verify CSV headers include gender and base_salary.'
          }));
          return;
        }
        const analysis = engine.analyzePayGap(rows);
        sendResponse(res, 200, 'application/json; charset=utf-8', JSON.stringify({
          ok: true,
          rowCount: rows.length,
          analysis: analysis
        }));
        return;
      }

      // GET /lib/payGapEngine.js
      if (method === 'GET' && pathname === '/lib/payGapEngine.js') {
        if (serveStaticFile(res, LIB_DIR, 'payGapEngine.js')) return;
      }

      // Static files under public/
      if (method === 'GET') {
        const cleanRel = pathname.replace(/^\/+/, '');
        if (cleanRel && serveStaticFile(res, PUBLIC_DIR, cleanRel)) {
          return;
        }
      }

      sendResponse(res, 404, 'text/plain; charset=utf-8', 'Not Found');
    } catch (err) {
      if (err && err.message === 'PAYLOAD_TOO_LARGE') {
        sendResponse(res, 413, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'CSV payload exceeds 2 MB limit.' }));
        return;
      }
      console.error('Request error:', err);
      sendResponse(res, 500, 'text/plain; charset=utf-8', 'Internal Server Error');
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, function () {
    console.log('PayLens EU listening on http://localhost:' + PORT);
  });
}

module.exports = { createServer: createServer };
