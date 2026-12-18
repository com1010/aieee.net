// AIeee.net directory updater - Cloudflare Worker + D1 + Cron + LLM.
// Secrets: OPENROUTER_KEY (required), FIRECRAWL_API_KEY (optional), CRON_SECRET (optional).

const BATCH_SIZE = 20;
const USER_AGENT = 'AIeeeDirectoryBot/1.0 (+https://aieee.net/)';
const LLM_MODEL = 'openai/gpt-4o-mini';

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCrawlJob(env));
  },

  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/health') return new Response('ok');
    if (path === '/trigger-crawl') {
      if (env.CRON_SECRET && request.headers.get('x-cron-secret') !== env.CRON_SECRET) {
        return new Response('unauthorized', { status: 401 });
      }
      ctx.waitUntil(runCrawlJob(env));
      return new Response('Crawl job started', { status: 202 });
    }
    return new Response('ok');
  }
};

function daysFromNow(days) {
  return new Date(Date.now() + days * 86400000).toISOString();
}

function stripTags(text) {
  return String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function numericPrice(text) {
  const match = String(text || '').match(/\$\s?(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

function priceJump(before, after) {
  const oldPrice = numericPrice(before);
  const newPrice = numericPrice(after);
  if (oldPrice == null || newPrice == null || oldPrice <= 0) return false;
  return Math.abs(newPrice - oldPrice) / oldPrice > 0.25;
}

async function robotsAllowed(url, cache) {
  const origin = new URL(url).origin;
  if (cache.has(origin)) return cache.get(origin);
  let allowed = true;
  try {
    const response = await fetch(origin + '/robots.txt', {
      headers: { 'User-Agent': USER_AGENT },
      cf: { cacheTtl: 3600 }
    });
    if (response.ok) {
      const text = await response.text();
      allowed = !/^\s*Disallow\s*:\s*\/\s*$/im.test(text);
    }
  } catch {
    // No robots.txt: allow with conservative batch settings.
  }
  cache.set(origin, allowed);
  return allowed;
}

async function fetchPage(url, env) {
  if (env.FIRECRAWL_API_KEY) {
    const response = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + env.FIRECRAWL_API_KEY
      },
      body: JSON.stringify({ url, formats: ['markdown'] })
    });
    if (!response.ok) throw new Error('Firecrawl HTTP ' + response.status);
    const data = await response.json();
    const text = data.data && (data.data.markdown || data.data.content);
    if (!text) throw new Error('Firecrawl returned no content');
    return text.slice(0, 12000);
  }
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow'
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return stripTags(await response.text()).slice(0, 12000);
}

async function llmExtract(pageText, row, env) {
  if (!env.OPENROUTER_KEY) throw new Error('OPENROUTER_KEY is not set');
  const prompt = [
    'Extract agent information into strict JSON only. No markdown, no commentary.',
    'Schema: {',
    '"name": string|null,',
    '"description": string|null,',
    '"category": string|null,',
    '"pricing_model": "free"|"freemium"|"paid"|"custom"|null,',
    '"price_text": string|null,',
    '"features": string[],',
    '"status": "active"|"deprecated"|null',
    '}',
    'Category must be one of: directories, routers, payments.',
    'Known category for this listing: ' + (row.category || 'unknown'),
    'Do not invent data. If unknown, set null. Ignore navigation and advertising copy.',
    'Page text: ' + pageText
  ].join('\n');

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + env.OPENROUTER_KEY,
      'HTTP-Referer': 'https://aieee.net/',
      'X-Title': 'AIeee Directory Worker'
    },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL || LLM_MODEL,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!response.ok) throw new Error('OpenRouter HTTP ' + response.status);
  const data = await response.json();
  const content = data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content : '';
  const cleaned = String(content).replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid LLM JSON');
  if (!Array.isArray(parsed.features)) parsed.features = [];
  parsed.features = parsed.features.filter((item) => typeof item === 'string').slice(0, 8);
  return parsed;
}

async function logOutcome(env, agentId, outcome, detail) {
  await env.DB.prepare(
    'INSERT INTO crawl_log (agent_id, outcome, detail) VALUES (?, ?, ?)'
  ).bind(agentId, outcome, String(detail || '').slice(0, 500)).run();
}

async function queueReview(env, row, reason, current, proposed) {
  const id = row.id + '-' + Date.now();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO review_queue (id, agent_id, reason, current_json, proposed_json) VALUES (?, ?, ?, ?, ?)'
  ).bind(id, row.id, reason, JSON.stringify(current), JSON.stringify(proposed)).run();
  await env.DB.prepare(
    "UPDATE agents SET status = 'review_required', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).bind(row.id).run();
}

async function processRow(env, row, robotsCache) {
  if (!(await robotsAllowed(row.url, robotsCache))) {
    await env.DB.prepare(
      'UPDATE agents SET next_check = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).bind(daysFromNow(7), row.id).run();
    await logOutcome(env, row.id, 'skipped', 'robots.txt disallows root');
    return;
  }

  let pageText;
  try {
    pageText = await fetchPage(row.url, env);
  } catch (error) {
    const failures = (row.consecutive_failures || 0) + 1;
    if (failures >= 2) {
      await queueReview(env, row, 'Site unreachable twice',
        { url: row.url, status: row.status }, { url: row.url, status: 'inactive' });
    } else {
      await env.DB.prepare(
        'UPDATE agents SET consecutive_failures = ?, next_check = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).bind(failures, daysFromNow(1), row.id).run();
    }
    await logOutcome(env, row.id, 'fetch_failed', error.message);
    return;
  }

  let parsed;
  try {
    parsed = await llmExtract(pageText, row, env);
  } catch (error) {
    await logOutcome(env, row.id, 'llm_failed', error.message);
    return;
  }

  const proposed = {
    name: parsed.name || row.name,
    description: parsed.description || row.description,
    category: parsed.category || row.category,
    pricing_model: parsed.pricing_model || row.pricing_model,
    price_text: parsed.price_text || row.price_text,
    features: parsed.features.length ? parsed.features : JSON.parse(row.features || '[]'),
    status: parsed.status || 'active'
  };

  const highRisk = [];
  if (proposed.name && row.name && proposed.name.toLowerCase() !== row.name.toLowerCase()) {
    highRisk.push({ reason: 'Product name changed', current: { name: row.name }, proposed: { name: proposed.name } });
  }
  if (priceJump(row.price_text, proposed.price_text)) {
    highRisk.push({ reason: 'Price changed significantly',
      current: { price_text: row.price_text }, proposed: { price_text: proposed.price_text } });
  }
  if (proposed.status === 'deprecated' && row.status !== 'deprecated') {
    highRisk.push({ reason: 'Product marked deprecated',
      current: { status: row.status }, proposed: { status: proposed.status } });
  }

  if (highRisk.length) {
    for (const item of highRisk) {
      await queueReview(env, row, item.reason, item.current, item.proposed);
    }
    await logOutcome(env, row.id, 'review_required', highRisk.map((item) => item.reason).join('; '));
    return;
  }

  await env.DB.prepare(`
    UPDATE agents
    SET name = ?, description = ?, category = ?, pricing_model = ?, price_text = ?,
        features = ?, status = ?, confidence = 'ai', source = 'llm-extract',
        consecutive_failures = 0, last_crawled = CURRENT_TIMESTAMP,
        next_check = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(
    proposed.name,
    proposed.description,
    proposed.category,
    proposed.pricing_model,
    proposed.price_text,
    JSON.stringify(proposed.features),
    proposed.status,
    daysFromNow(14),
    row.id
  ).run();
  await logOutcome(env, row.id, 'updated', 'auto-approved low-risk change');
}

export async function runCrawlJob(env) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM agents WHERE status IN ('pending', 'active', 'review_required') " +
    'AND (next_check IS NULL OR next_check <= CURRENT_TIMESTAMP) ' +
    'ORDER BY next_check ASC LIMIT ?'
  ).bind(BATCH_SIZE).all();

  const robotsCache = new Map();
  for (const row of results || []) {
    try {
      await processRow(env, row, robotsCache);
    } catch (error) {
      await logOutcome(env, row.id, 'error', error.message);
    }
  }
  return (results || []).length;
}
