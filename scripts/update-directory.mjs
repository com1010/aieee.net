#!/usr/bin/env node
// AIeee.net directory updater: fetch -> extract -> compare -> publish / review.
// Optional: set OPENROUTER_API_KEY (and OPENROUTER_MODEL) to enable LLM extraction.
// Without a key the script still checks availability and extracts basic page metadata.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const INDEX_FILE = path.join(ROOT, 'index.html');
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const USER_AGENT = 'AIeeeDirectoryBot/1.0 (+https://aieee.net/)';
const TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || 15000);
const DELAY_MS = Number(process.env.FETCH_DELAY_MS || 1200);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function writeJson(file, value) {
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html, key) {
  const re = new RegExp('<meta[^>]+(?:name|property)=["\']' + key + '["\'][^>]*>', 'i');
  const tag = html.match(re);
  if (!tag) return null;
  const content = tag[0].match(/content=["']([^"']*)["']/i);
  return content ? stripTags(content[1]).slice(0, 600) : null;
}

function priceHints(text) {
  const re = /(?:pricing|price|per month|\/mo|monthly|free trial|\$\s?\d+(?:\.\d+)?)/gi;
  const hits = [];
  let match;
  while ((match = re.exec(text)) !== null && hits.length < 3) {
    const start = Math.max(0, match.index - 70);
    hits.push(text.slice(start, match.index + 90).trim());
  }
  return hits;
}

function numericPrice(text) {
  if (!text) return null;
  const match = String(text).match(/\$\s?(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

function priceJump(oldText, newText) {
  const before = numericPrice(oldText);
  const after = numericPrice(newText);
  if (before == null || after == null || before <= 0) return false;
  return Math.abs(after - before) / before > 0.25;
}

function similarity(a, b) {
  const x = new Set(String(a || '').toLowerCase().split(/\W+/).filter(Boolean));
  const y = new Set(String(b || '').toLowerCase().split(/\W+/).filter(Boolean));
  if (!x.size || !y.size) return 1;
  let shared = 0;
  x.forEach((word) => { if (y.has(word)) shared += 1; });
  return shared / Math.max(x.size, y.size);
}

async function robotsAllowed(url, cache) {
  const origin = new URL(url).origin;
  if (cache.has(origin)) return cache.get(origin);
  let allowed = true;
  try {
    const response = await fetch(origin + '/robots.txt', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (response.ok) {
      const text = await response.text();
      allowed = !/^\s*Disallow\s*:\s*\/\s*$/im.test(text);
    }
  } catch {
    // No robots.txt or unavailable: allow with conservative rate limiting.
  }
  cache.set(origin, allowed);
  return allowed;
}

async function fetchPage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const body = response.ok ? await response.text() : '';
  return { status: response.status, html: body, finalUrl: response.url };
}

async function llmExtract(agent, pageText, pageTitle) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return null;
  const model = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
  const prompt = [
    'Extract structured data about this AI tool from the page text below.',
    'Return ONLY a JSON object, no markdown and no commentary.',
    'Schema: {"name":string|null,"url":string|null,"category":string|null,',
    '"pricing_model":"free"|"freemium"|"paid"|"custom"|null,',
    '"price_text":string|null,"features":string[],"status":"active"|"deprecated"|null,',
    '"short_description":string|null}.',
    'Use null when information is missing. Never invent prices or features.',
    'Ignore advertising copy and navigation menus. Keep the description to 1-2 sentences.',
    'Category must be one of: directories, routers, payments.',
    'Known category for this listing: ' + agent.category + '.',
    'Current URL: ' + agent.url,
    'Page title: ' + (pageTitle || ''),
    'Page text (truncated): ' + pageText.slice(0, 12000)
  ].join('\n');
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://aieee.net/',
        'X-Title': 'AIeee Directory Updater'
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }]
      }),
      signal: AbortSignal.timeout(45000)
    });
    if (!response.ok) return null;
    const result = await response.json();
    let content = result.choices && result.choices[0] && result.choices[0].message
      ? result.choices[0].message.content : '';
    content = String(content).replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.name && typeof parsed.name !== 'string') return null;
    if (parsed.category && !['directories', 'routers', 'payments'].includes(parsed.category)) {
      parsed.category = agent.category;
    }
    if (!Array.isArray(parsed.features)) parsed.features = [];
    parsed.features = parsed.features.filter((item) => typeof item === 'string').slice(0, 8);
    return parsed;
  } catch (error) {
    console.log('LLM extraction skipped for ' + agent.id + ': ' + error.message);
    return null;
  }
}

function heuristicExtract(html, text) {
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleTag ? stripTags(titleTag[1]) : null;
  const description = metaContent(html, 'description') || metaContent(html, 'og:description');
  const hints = priceHints(text);
  return {
    name: null,
    url: null,
    category: null,
    pricing_model: null,
    price_text: null,
    price_hint: hints.length ? hints[0].slice(0, 180) : null,
    features: [],
    status: 'active',
    short_description: description,
    page_title: title
  };
}

function queueItem(agent, reason, current, proposed) {
  return {
    id: agent.id + '-' + TODAY,
    date: TODAY,
    agent_id: agent.id,
    name: agent.name,
    url: agent.url,
    reason,
    current,
    proposed,
    status: 'pending'
  };
}

function staticCards(agents, category) {
  return agents
    .filter((agent) => agent.category === category)
    .sort((a, b) => (a.rank || 99) - (b.rank || 99))
    .map((agent) => {
      const tags = (agent.features || []).map((feature) => '<span class="tag">' + escapeHtml(feature) + '</span>').join('');
      const price = agent.price_text ? '<span class="meta-item">Pricing: ' + escapeHtml(agent.price_text) + '</span>' : '';
      const statusClass = 'status-' + escapeHtml(agent.status || 'active');
      const review = agent.review_state === 'pending' ? '<span class="meta-item need-review">Review pending</span>' : '';
      return '      <div class="rank-card">\n' +
        '        <div class="rank-badge">#' + escapeHtml(agent.rank) + '</div>\n' +
        '        <div class="rank-body">\n' +
        '          <h4><a href="' + escapeHtml(agent.url) + '" target="_blank" rel="noopener">' + escapeHtml(agent.name) + '</a></h4>\n' +
        '          <p>' + escapeHtml(agent.short_description) + '</p>\n' +
        '          <div class="meta-line">' +
        '<span class="meta-item ' + statusClass + '">' + escapeHtml(agent.status || 'active') + '</span>' +
        '<span class="meta-item">Confidence: ' + escapeHtml(agent.confidence || 'manual') + '</span>' +
        '<span class="meta-item">Checked ' + escapeHtml(agent.last_checked || '-') + '</span>' + price + review +
        '</div>\n' +
        '          <div class="tags">' + tags + '</div>\n' +
        '        </div>\n' +
        '      </div>\n';
    }).join('');
}

async function refreshStaticHtml(agents) {
  let html = await fs.readFile(INDEX_FILE, 'utf8');
  for (const category of ['directories', 'routers', 'payments']) {
    const start = '<!-- DATA-LIST:' + category + ':START -->';
    const end = '<!-- DATA-LIST:' + category + ':END -->';
    const from = html.indexOf(start);
    const to = html.indexOf(end, from);
    if (from < 0 || to < 0) continue;
    const replacement = start + '\n    <div class="rank-list" data-list="' + category + '">\n' +
      staticCards(agents, category) + '    ';
    html = html.slice(0, from) + replacement + html.slice(to);
  }
  await fs.writeFile(INDEX_FILE, html, 'utf8');
}

async function main() {
  const dataset = await readJson(path.join(DATA_DIR, 'agents.json'));
  const changelog = await readJson(path.join(DATA_DIR, 'changelog.json'));
  const review = await readJson(path.join(DATA_DIR, 'review-queue.json'));
  const robotsCache = new Map();
  const events = [];
  const highRisk = [];

  for (const agent of dataset.agents) {
    if ((agent.status || 'active') === 'inactive' || agent.review_state === 'rejected') {
      console.log('Skipping ' + agent.id + ': status=' + (agent.status || 'active'));
      continue;
    }
    if (!(await robotsAllowed(agent.url, robotsCache))) {
      console.log('Skipping ' + agent.id + ': robots.txt disallows root');
      continue;
    }
    let page;
    try {
      page = await fetchPage(agent.url);
    } catch (error) {
      agent.consecutive_failures = (agent.consecutive_failures || 0) + 1;
      if (agent.consecutive_failures >= 2) {
        agent.review_state = 'pending';
        highRisk.push(queueItem(agent, 'Site unreachable twice',
          { status: agent.status, url: agent.url },
          { status: 'inactive', url: agent.url }));
      }
      events.push({ date: TODAY, id: agent.id, summary: 'Fetch failed (' + agent.consecutive_failures + ')', changes: [] });
      await sleep(DELAY_MS);
      continue;
    }

    agent.consecutive_failures = 0;
    agent.last_checked = TODAY;

    if (page.status === 403 || page.status === 429) {
      events.push({ date: TODAY, id: agent.id, summary: 'Fetch blocked by site (' + page.status + ')', changes: [] });
      await sleep(DELAY_MS);
      continue;
    }
    if (page.status === 404 || page.status === 410 || (page.status >= 500 && page.status < 600)) {
      const proposedStatus = page.status === 404 || page.status === 410 ? 'deprecated' : agent.status;
      if (proposedStatus !== agent.status) {
        agent.review_state = 'pending';
        highRisk.push(queueItem(agent, 'Site returned HTTP ' + page.status,
          { status: agent.status }, { status: proposedStatus }));
      }
      events.push({ date: TODAY, id: agent.id, summary: 'HTTP ' + page.status + ' from ' + agent.url, changes: [] });
      await sleep(DELAY_MS);
      continue;
    }
    if (page.status >= 400) {
      events.push({ date: TODAY, id: agent.id, summary: 'HTTP ' + page.status + ' from ' + agent.url, changes: [] });
      await sleep(DELAY_MS);
      continue;
    }

    const text = stripTags(page.html);
    const heuristic = heuristicExtract(page.html, text);
    const llm = await llmExtract(agent, text, heuristic.page_title);
    // Without an LLM key, do not overwrite curated descriptions with marketing meta tags.
    const proposal = llm ? llm : {
      ...heuristic,
      name: agent.name,
      url: agent.url,
      status: 'active',
      features: agent.features,
      short_description: agent.short_description
    };
    const proposed = {
      name: proposal.name || agent.name,
      url: proposal.url || agent.url,
      pricing_model: proposal.pricing_model != null ? proposal.pricing_model : agent.pricing_model,
      price_text: proposal.price_text || agent.price_text,
      features: proposal.features && proposal.features.length ? proposal.features.slice(0, 6) : agent.features,
      short_description: proposal.short_description || agent.short_description,
      status: proposal.status || 'active'
    };
    const changes = [];

    if (proposed.name.replace(/\s+/g, ' ').trim().toLowerCase() !== agent.name.replace(/\s+/g, ' ').trim().toLowerCase()) {
      highRisk.push(queueItem(agent, 'Product name changed',
        { name: agent.name }, { name: proposed.name }));
      agent.review_state = 'pending';
      changes.push('Name: ' + agent.name + ' -> ' + proposed.name);
    }
    if (new URL(proposed.url).host !== new URL(agent.url).host) {
      highRisk.push(queueItem(agent, 'Domain changed',
        { url: agent.url }, { url: proposed.url }));
      agent.review_state = 'pending';
      changes.push('URL: ' + agent.url + ' -> ' + proposed.url);
    }
    if (priceJump(agent.price_text, proposed.price_text)) {
      highRisk.push(queueItem(agent, 'Price changed significantly',
        { price_text: agent.price_text }, { price_text: proposed.price_text }));
      agent.review_state = 'pending';
      changes.push('Price: ' + agent.price_text + ' -> ' + proposed.price_text);
    }
    if (proposed.status !== agent.status && proposed.status !== 'active') {
      highRisk.push(queueItem(agent, 'Product status changed',
        { status: agent.status }, { status: proposed.status }));
      agent.review_state = 'pending';
      changes.push('Status: ' + agent.status + ' -> ' + proposed.status);
    }
    if (similarity(agent.short_description, proposed.short_description) < 0.45) {
      highRisk.push(queueItem(agent, 'Description changed substantially',
        { short_description: agent.short_description },
        { short_description: proposed.short_description }));
      agent.review_state = 'pending';
      changes.push('Description changed substantially');
    }

    const pendingForAgent = highRisk.some((item) => item.agent_id === agent.id);
    if (!pendingForAgent) {
      if (proposed.short_description !== agent.short_description) changes.push('Description refreshed');
      if (JSON.stringify(proposed.features) !== JSON.stringify(agent.features)) changes.push('Features refreshed');
      if (proposed.price_text !== agent.price_text) changes.push('Pricing note refreshed');
      agent.short_description = proposed.short_description;
      agent.features = proposed.features;
      agent.pricing_model = proposed.pricing_model;
      agent.price_text = proposed.price_text;
      if (llm) {
        agent.confidence = 'ai';
        agent.source = 'llm-extract';
      }
      if (agent.review_state === 'pending') agent.review_state = 'approved';
    } else if (llm) {
      agent.confidence = 'ai-review';
      agent.source = 'llm-extract';
    }
    if (changes.length) {
      events.push({ date: TODAY, id: agent.id, summary: pendingForAgent ? 'Queued for review' : 'Auto-updated', changes });
    }
    await sleep(DELAY_MS);
  }

  review.items = review.items.filter((item) => item.status !== 'pending' || !highRisk.some((fresh) => fresh.agent_id === item.agent_id));
  review.items = highRisk.concat(review.items);
  dataset.updated_at = TODAY;

  await writeJson(path.join(DATA_DIR, 'agents.json'), dataset);
  await writeJson(path.join(DATA_DIR, 'review-queue.json'), review);
  if (events.length) {
    changelog.events = events.concat(changelog.events || []).slice(0, 100);
    await writeJson(path.join(DATA_DIR, 'changelog.json'), changelog);
  }
  await refreshStaticHtml(dataset.agents);

  console.log('Checked: ' + dataset.agents.length + ' | Auto-updates: ' +
    events.filter((event) => event.summary === 'Auto-updated').length +
    ' | Review items: ' + highRisk.length + ' | LLM: ' + (process.env.OPENROUTER_API_KEY ? 'on' : 'off'));
}

main().catch((error) => {
  console.error('Directory update failed:', error);
  process.exitCode = 1;
});
