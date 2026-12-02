/**
 * ============================================================================
 *  LIGHTWEIGHT ZERO-DEPENDENCY MARKDOWN & YAML FRONTMATTER PARSER (v2)
 *  - YAML Frontmatter parser (strings, dates, inline & bullet arrays)
 *  - 90/10 Harmony Syntax Highlighter (GLSL, JS/TS, Rust, Python, C/C++, Bash, CSS, JSON)
 *  - On-demand KaTeX Math protection ($$...$$ and $...$)
 *  - Headings with auto anchor IDs, tables, blockquotes, lists, images, spoilers, <kbd>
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
    if (val.startsWith('[') && val.endsWith(']')) {
      const inner = val.slice(1, -1).trim();
      if (!inner) return [];
      return inner
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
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

    const yamlBlock = match[1];
    const body = match[2].trim();
    const meta = {};
    let currentArrayKey = null;

    yamlBlock.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      if (currentArrayKey && /^\-\s+/.test(trimmed)) {
        meta[currentArrayKey].push(trimmed.replace(/^\-\s+/, '').replace(/^["']|["']$/g, ''));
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

  // ---- Single-Pass XSS-Safe 90/10 Syntax Highlighter ----
  const KEYWORDS = new Set([
    // JS / TS
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case',
    'break', 'continue', 'async', 'await', 'try', 'catch', 'finally', 'new', 'class', 'extends',
    'import', 'export', 'from', 'default', 'typeof', 'instanceof', 'true', 'false', 'null', 'undefined',
    // GLSL / C / C++
    'void', 'float', 'int', 'uint', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
    'mat2', 'mat3', 'mat4', 'sampler2D', 'uniform', 'in', 'out', 'inout', 'layout', 'location',
    'precision', 'highp', 'mediump', 'lowp', 'struct', 'discard', 'auto', 'namespace', 'template',
    'typename', 'public', 'private', 'static', 'inline', 'nullptr', 'sizeof', 'std',
    // Rust / Python / Shell
    'fn', 'pub', 'mod', 'use', 'impl', 'trait', 'enum', 'match', 'mut', 'ref', 'self', 'Self',
    'def', 'elif', 'pass', 'lambda', 'with', 'as', 'None', 'True', 'False', 'and', 'or', 'not',
    'echo', 'fi', 'then', 'done', 'do'
  ]);

  function highlightCode(rawCode, lang) {
    const l = String(lang || '').toLowerCase();
    if (l === 'text' || l === 'plain' || l === 'markdown' || l === 'md') {
      return escapeHtml(rawCode);
    }

    const tokenRe =
      /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFuU]?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*\())|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

    let result = '';
    let lastIndex = 0;
    let m;

    while ((m = tokenRe.exec(rawCode)) !== null) {
      if (m.index > lastIndex) {
        result += escapeHtml(rawCode.slice(lastIndex, m.index));
      }

      const [full, comment, strLit, numLit, fnCall, ident] = m;
      if (comment) {
        // Only treat # as comment in Python/Bash/YAML/GLSL preprocessor
        if (comment.startsWith('#') && !['python', 'py', 'bash', 'sh', 'zsh', 'yaml', 'yml', 'glsl', 'c', 'cpp', 'c++'].includes(l)) {
          result += escapeHtml(full);
        } else if (comment.startsWith('#') && ['glsl', 'c', 'cpp', 'c++'].includes(l)) {
          result += `<span class="tok-kw">${escapeHtml(full)}</span>`;
        } else {
          result += `<span class="tok-comment">${escapeHtml(full)}</span>`;
        }
      } else if (strLit) {
        result += `<span class="tok-str">${escapeHtml(full)}</span>`;
      } else if (numLit) {
        result += `<span class="tok-num">${escapeHtml(full)}</span>`;
      } else if (fnCall) {
        const cls = KEYWORDS.has(fnCall) ? 'tok-kw' : 'tok-fn';
        result += `<span class="${cls}">${escapeHtml(full)}</span>`;
      } else if (ident) {
        if (KEYWORDS.has(ident)) {
          result += `<span class="tok-kw">${escapeHtml(full)}</span>`;
        } else {
          result += escapeHtml(full);
        }
      } else {
        result += escapeHtml(full);
      }

      lastIndex = tokenRe.lastIndex;
    }

    if (lastIndex < rawCode.length) {
      result += escapeHtml(rawCode.slice(lastIndex));
    }
    return result;
  }

  function formatInline(rawText) {
    // 1. Protect inline code spans
    const codeSpans = [];
    let str = rawText.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    // 2. Protect inline LaTeX math ($...$)
    const mathSpans = [];
    str = str.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, tex) => {
      const idx = mathSpans.length;
      mathSpans.push(`<span class="math-inline" data-tex="${escapeHtml(tex.trim())}">$${escapeHtml(tex.trim())}$</span>`);
      return `\u0000MATH${idx}\u0000`;
    });

    // 3. Protect safe <kbd>...</kbd>
    const kbdSpans = [];
    str = str.replace(/<kbd>(.*?)<\/kbd>/gi, (_, key) => {
      const idx = kbdSpans.length;
      kbdSpans.push(`<kbd>${escapeHtml(key)}</kbd>`);
      return `\u0000KBD${idx}\u0000`;
    });

    str = escapeHtml(str);

    // Images
    str = str.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
      const safeUrl = /^(https?:\/\/|\/|\.\/|\.\.\/|content\/|assets\/|images\/)/i.test(url) ? url : '';
      return safeUrl ? `<img class="prose-img" src="${safeUrl}" alt="${alt}" loading="lazy" />` : '';
    });

    // Links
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

    str = str.replace(/\u0000KBD(\d+)\u0000/g, (_, i) => kbdSpans[Number(i)] || '');
    str = str.replace(/\u0000MATH(\d+)\u0000/g, (_, i) => mathSpans[Number(i)] || '');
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
        i++;
        const highlighted = highlightCode(codeLines.join('\n'), lang);
        out.push(
          `<div class="code-block">` +
            `<div class="code-header">` +
              `<span class="code-lang">${escapeHtml(lang)}</span>` +
              `<button type="button" class="code-copy-btn">复制</button>` +
            `</div>` +
            `<pre><code>${highlighted}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Display Math Block ($$ ... $$)
      if (trimmed.startsWith('$$')) {
        const mathLines = [];
        if (trimmed.length > 2 && trimmed.endsWith('$$')) {
          mathLines.push(trimmed.slice(2, -2).trim());
          i++;
        } else {
          if (trimmed.length > 2) mathLines.push(trimmed.slice(2));
          i++;
          while (i < lines.length && !lines[i].trim().endsWith('$$')) {
            mathLines.push(lines[i]);
            i++;
          }
          if (i < lines.length) {
            const tail = lines[i].trim().slice(0, -2);
            if (tail) mathLines.push(tail);
            i++;
          }
        }
        const tex = mathLines.join('\n').trim();
        out.push(`<div class="math-block" data-tex="${escapeHtml(tex)}">$$${escapeHtml(tex)}$$</div>`);
        continue;
      }

      // Headings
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

      // Markdown Table
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
      ) {
        const splitRow = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = splitRow(trimmed);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(splitRow(lines[i].trim()));
          i++;
        }
        out.push(
          `<div class="prose-table-wrap"><table class="prose-table">` +
            `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>` +
            `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>` +
          `</table></div>`
        );
        continue;
      }

      // Blockquote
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

      // Unordered List
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i++;
        }
        out.push(`<ul>${items.map((it) => `<li>${formatInline(it)}</li>`).join('')}</ul>`);
        continue;
      }

      // Ordered List
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        out.push(`<ol>${items.map((it) => `<li>${formatInline(it)}</li>`).join('')}</ol>`);
        continue;
      }

      // Standalone Image Figure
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

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|```|\$\$|>|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())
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
