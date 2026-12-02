/**
 * ============================================================================
 *  LIGHTWEIGHT ZERO-DEPENDENCY MARKDOWN & YAML FRONTMATTER PARSER
 *  Supports:
 *  - YAML Frontmatter (strings, dates, inline arrays [a, b], bullet arrays)
 *  - Headings (#, ##, ###) with automatic anchor IDs for floating TOC
 *  - Fenced code blocks (```lang) with one-click copy headers
 *  - Blockquotes (> text, optional attribution line starting with — or --)
 *  - Unordered & ordered lists, horizontal rules, images, links, tables
 *  - Inline formatting: **bold**, *italic*, `code`, ~~del~~, ||spoiler||, <kbd>
 * ============================================================================
 */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function slugifyHeading(text, usedIds) {
    const base = text
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/[^\w\u4e00-\u9fa5\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
    let id = base;
    let n = 2;
    while (usedIds.has(id)) {
      id = `${base}-${n++}`;
    }
    usedIds.add(id);
    return id;
  }

  function parseYamlScalar(raw) {
    const val = raw.trim();
    if (!val) return '';
    // Inline array: [WebGL2, Bloom, GLSL]
    if (val.startsWith('[') && val.endsWith(']')) {
      const inner = val.slice(1, -1).trim();
      if (!inner) return [];
      return inner
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }
    // Strip surrounding quotes
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      return val.slice(1, -1);
    }
    return val;
  }

  function parseFrontmatter(mdText) {
    const text = String(mdText || '').replace(/\r\n/g, '\n');
    const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!match) {
      return { meta: {}, body: text.trim() };
    }

    const yamlBlock = match[1];
    const body = match[2].trim();
    const meta = {};
    let currentArrayKey = null;

    yamlBlock.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;

      // Bullet item under previous key
      if (currentArrayKey && /^\-\s+/.test(trimmed)) {
        const item = trimmed.replace(/^\-\s+/, '').replace(/^["']|["']$/g, '');
        meta[currentArrayKey].push(item);
        return;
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
    });

    return { meta, body };
  }

  function formatInline(rawText) {
    // Protect inline code spans first
    const codeSpans = [];
    let str = rawText.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    // Protect allowed safe <kbd>...</kbd> tags
    const kbdSpans = [];
    str = str.replace(/<kbd>(.*?)<\/kbd>/gi, (_, key) => {
      const idx = kbdSpans.length;
      kbdSpans.push(`<kbd>${escapeHtml(key)}</kbd>`);
      return `\u0000KBD${idx}\u0000`;
    });

    // Escape remaining HTML safely
    str = escapeHtml(str);

    // Images: ![alt](src)
    str = str.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
      const safeUrl = /^(https?:\/\/|\/|\.\/|\.\.\/|content\/|assets\/|images\/)/i.test(url) ? url : '';
      return safeUrl ? `<img class="prose-img" src="${safeUrl}" alt="${alt}" loading="lazy" />` : '';
    });

    // Links: [label](url)
    str = str.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const isExternal = /^https?:\/\//i.test(url);
      const safeUrl = /^(https?:\/\/|mailto:|#\/|\/|\.\/)/i.test(url) ? url : '#/';
      const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a class="prose-link" href="${safeUrl}"${attrs}>${label}</a>`;
    });

    // Spoilers: ||hidden text||
    str = str.replace(/\|\|([^|]+)\|\|/g, '<span class="spoiler" tabindex="0">$1</span>');

    // Bold, italic, strikethrough
    str = str.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    str = str.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    str = str.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Restore protected tokens
    str = str.replace(/\u0000KBD(\d+)\u0000/g, (_, i) => kbdSpans[Number(i)] || '');
    str = str.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || '');
    return str;
  }

  function renderMarkdown(mdBody) {
    const lines = String(mdBody || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    const usedIds = new Set();
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Skip blank lines
      if (!trimmed) {
        i++;
        continue;
      }

      // Fenced Code Block
      const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)$/);
      if (fenceMatch) {
        const lang = fenceMatch[1] || 'code';
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing ```
        out.push(
          `<div class="code-block">` +
            `<div class="code-header">` +
              `<span class="code-lang">${escapeHtml(lang)}</span>` +
              `<button type="button" class="code-copy-btn">复制</button>` +
            `</div>` +
            `<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Headings (# / ## / ###)
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(Math.max(headingMatch[1].length, 2), 4);
        const text = headingMatch[2].trim();
        const id = slugifyHeading(text, usedIds);
        out.push(`<h${level} id="${escapeHtml(id)}">${formatInline(text)}</h${level}>`);
        i++;
        continue;
      }

      // Horizontal Rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        out.push('<hr class="prose-hr" />');
        i++;
        continue;
      }

      // Blockquote (supports attribution line starting with — or --)
      if (trimmed.startsWith('>')) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        let author = '';
        if (qLines.length > 1 && /^(—|--)\s*/.test(qLines[qLines.length - 1])) {
          author = qLines.pop().replace(/^(—|--)\s*/, '').trim();
        }
        const quoteText = qLines.filter(Boolean).map((l) => `<p>${formatInline(l)}</p>`).join('');
        out.push(
          `<blockquote class="${author ? 'has-author' : ''}">` +
            quoteText +
            (author ? `<footer>— ${escapeHtml(author)}</footer>` : '') +
          `</blockquote>`
        );
        continue;
      }

      // Unordered List (- or *)
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i++;
        }
        out.push(`<ul>${items.map((it) => `<li>${formatInline(it)}</li>`).join('')}</ul>`);
        continue;
      }

      // Ordered List (1. ...)
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        out.push(`<ol>${items.map((it) => `<li>${formatInline(it)}</li>`).join('')}</ol>`);
        continue;
      }

      // Standalone Image line -> wrapped in clean figure
      const imgOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgOnly) {
        const alt = escapeHtml(imgOnly[1]);
        const url = imgOnly[2];
        if (/^(https?:\/\/|\/|\.\/|\.\.\/|content\/|assets\/|images\/)/i.test(url)) {
          out.push(
            `<figure class="prose-figure">` +
              `<img class="prose-img" src="${escapeHtml(url)}" alt="${alt}" loading="lazy" />` +
              (alt ? `<figcaption>${alt}</figcaption>` : '') +
            `</figure>`
          );
        }
        i++;
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|```|>|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())
      ) {
        pLines.push(lines[i].trim());
        i++;
      }
      if (pLines.length) {
        out.push(`<p>${formatInline(pLines.join(' '))}</p>`);
      }
    }

    return out.join('\n');
  }

  function estimateReadingTime(mdBody) {
    const text = String(mdBody || '').replace(/```[\s\S]*?```/g, '');
    const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latin = (text.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
    const mins = Math.max(1, Math.round(cjk / 320 + latin / 200));
    return `${mins} 分钟`;
  }

  global.MarkdownEngine = {
    parseFrontmatter,
    renderMarkdown,
    estimateReadingTime
  };
})(window);
