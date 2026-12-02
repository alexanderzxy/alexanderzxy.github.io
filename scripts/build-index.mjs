#!/usr/bin/env node
/**
 * Zero-dependency content indexer:
 * Scans content/notes/*.md and content/projects/*.md and generates:
 *   - content/index.json  (lightweight metadata manifest for instant startup + lazy .md fetch)
 *   - rss.xml             (RSS 2.0 feed)
 *   - sitemap.xml         (XML sitemap)
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SITE_URL = 'https://alexanderzxy.github.io';

function parseYamlScalar(raw) {
  const val = raw.trim();
  if (!val) return '';
  if (val.startsWith('[') && val.endsWith(']')) {
    const inner = val.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  }
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    return val.slice(1, -1);
  }
  return val;
}

function parseFrontmatter(mdText) {
  const text = String(mdText || '').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };

  const meta = {};
  let currentArrayKey = null;
  for (const line of match[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (currentArrayKey && /^\-\s+/.test(trimmed)) {
      meta[currentArrayKey].push(trimmed.replace(/^\-\s+/, '').replace(/^["']|["']$/g, ''));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) {
      const key = kv[1].trim();
      const rawVal = kv[2].trim();
      if (!rawVal) {
        meta[key] = [];
        currentArrayKey = key;
      } else {
        meta[key] = parseYamlScalar(rawVal);
        currentArrayKey = null;
      }
    }
  }
  return { meta, body: match[2].trim() };
}

function estimateReadingTime(mdBody) {
  const text = String(mdBody || '').replace(/```[\s\S]*?```/g, '');
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latin = (text.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const mins = Math.max(1, Math.round(cjk / 320 + latin / 200));
  return `${mins} 分钟`;
}

function ensureArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function scanDir(relDir, mapper) {
  const fullDir = path.join(ROOT, relDir);
  if (!fs.existsSync(fullDir)) return [];
  const files = fs.readdirSync(fullDir).filter((f) => f.endsWith('.md')).sort();
  return files
    .map((file) => {
      const relPath = `${relDir}/${file}`;
      const raw = fs.readFileSync(path.join(fullDir, file), 'utf8');
      const { meta, body } = parseFrontmatter(raw);
      const slug = meta.slug || file.replace(/\.md$/i, '');
      return mapper({ slug, path: relPath, meta, body });
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

const profilePath = path.join(ROOT, 'content/profile.json');
const profile = fs.existsSync(profilePath)
  ? JSON.parse(fs.readFileSync(profilePath, 'utf8'))
  : { name: 'Vesper', tagline: '' };

const notes = scanDir('content/notes', ({ slug, path: relPath, meta, body }) => ({
  slug,
  path: relPath,
  title: meta.title || slug,
  category: meta.category || 'Notes',
  date: meta.date || '2026-01-01',
  updated: meta.updated || meta.date || '',
  readingTime: meta.readingTime || estimateReadingTime(body),
  tags: ensureArray(meta.tags),
  summary: meta.summary || ''
}));

const projects = scanDir('content/projects', ({ slug, path: relPath, meta }) => ({
  slug,
  path: relPath,
  title: meta.title || slug,
  category: meta.category || 'Projects',
  date: meta.date || '2026-01',
  status: meta.status || 'Active',
  stack: ensureArray(meta.stack),
  demoUrl: meta.demoUrl || '',
  repoUrl: meta.repoUrl || '',
  summary: meta.summary || ''
}));

// 1. Write content/index.json
const manifest = {
  generatedAt: new Date().toISOString(),
  notes,
  projects
};
fs.writeFileSync(path.join(ROOT, 'content/index.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// 2. Write rss.xml
const rssItems = notes
  .map((n) => {
    const link = `${SITE_URL}/#/notes/${n.slug}`;
    const pubDate = new Date(`${n.date}T00:00:00Z`).toUTCString();
    return `    <item>
      <title>${escapeXml(n.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <category>${escapeXml(n.category)}</category>
      <description>${escapeXml(n.summary)}</description>
    </item>`;
  })
  .join('\n');

const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(profile.name)} — Astrolabe</title>
    <link>${SITE_URL}/</link>
    <description>${escapeXml(profile.tagline || profile.bio || '')}</description>
    <language>zh-CN</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${rssItems}
  </channel>
</rss>
`;
fs.writeFileSync(path.join(ROOT, 'rss.xml'), rssXml, 'utf8');

// 3. Write sitemap.xml
const urls = [
  `${SITE_URL}/`,
  `${SITE_URL}/#/notes`,
  `${SITE_URL}/#/projects`,
  `${SITE_URL}/#/about`,
  ...notes.map((n) => `${SITE_URL}/#/notes/${n.slug}`),
  ...projects.map((p) => `${SITE_URL}/#/projects/${p.slug}`)
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`).join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemapXml, 'utf8');

console.log(`Indexed ${notes.length} notes and ${projects.length} projects -> content/index.json, rss.xml, sitemap.xml`);
