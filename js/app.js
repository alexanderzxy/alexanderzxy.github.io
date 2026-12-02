/**
 * ============================================================================
 *  APP CONTROLLER v2 — Lazy Markdown Loader, Global Cmd+K Command Palette,
 *  Safe-Triangle Popover, Dive Transitions, Theme Ripple, Lightbox & On-Demand KaTeX
 * ============================================================================
 */
(function () {
  'use strict';

  const MD = window.MarkdownEngine;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const DATA = {
    profile: {
      name: 'Vesper',
      themeName: '曜环 · Astrolabe',
      handle: '@alexanderzxy',
      tagline: '实时图形、系统工程与安静的数字器物',
      github: 'https://github.com/alexanderzxy',
      location: 'Shanghai',
      bio: '',
      focus: '',
      stack: [],
      now: '',
      links: []
    },
    notes: [],
    projects: [],
    loaded: false
  };

  // In-memory cache for lazily fetched Markdown bodies
  const markdownHtmlCache = new Map();

  // DOM References
  const body = document.body;
  const canvas = $('#astrolabe-canvas');
  const stageHint = $('#stage-hint');
  const brandReset = $('#brand-reset');
  const telemetryText = $('#telemetry-text');
  const dock = $('#horizon-dock');
  const dockPill = $('#dock-pill');
  const dockItems = $$('.dock-item', dock);
  const portalMenu = $('#portal-menu');
  const menuLeft = $('#portal-menu-left');
  const menuRight = $('#portal-menu-right');
  const intentControls = $('#intent-controls');
  const btnPortalCmd = $('#btn-portal-cmd');
  const btnInnerCmd = $('#btn-inner-cmd');
  const btnResetOrbit = $('#btn-reset-orbit');
  const btnPause = $('#btn-pause');
  const btnPortalTheme = $('#btn-portal-theme');
  const btnInnerTheme = $('#btn-inner-theme');
  const editorialShell = $('#editorial-shell');
  const editorialHeader = $('.editorial-header');
  const editorialMain = $('#editorial-main');
  const readProgress = $('#read-progress');
  const articleToc = $('#article-toc');
  const tocList = $('#toc-list');
  const tocIndicator = $('#toc-indicator');

  // Command Palette DOM
  const cmdPalette = $('#cmd-palette');
  const cmdInput = $('#cmd-input');
  const cmdResults = $('#cmd-results');

  // Image Lightbox DOM
  const imgLightbox = $('#img-lightbox');
  const lightboxImg = $('#lightbox-img');
  const lightboxCaption = $('#lightbox-caption');

  function slugFromPath(filePath) {
    return String(filePath).split('/').pop().replace(/\.md$/i, '');
  }

  function ensureArray(val) {
    if (Array.isArray(val)) return val;
    if (typeof val === 'string' && val.trim()) return [val.trim()];
    return [];
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function hydrateProfileChrome() {
    $('#portal-brand-name').textContent = DATA.profile.name;
    $('#inner-brand-name').textContent = DATA.profile.name;
    $('#footer-copy').textContent = `© ${new Date().getFullYear()} ${DATA.profile.name} · ${DATA.profile.themeName}`;
    if (DATA.profile.github) $('#footer-github').href = DATA.profile.github;
    if (currentRouteType === 'portal') {
      document.title = `${DATA.profile.name} — Astrolabe`;
    }
  }

  // ---- Metadata-First Index Loader + Lazy Markdown Body Fetch ----
  async function loadManifestOnly() {
    try {
      const [profileRes, indexRes] = await Promise.all([
        fetch('content/profile.json', { cache: 'no-cache' }),
        fetch('content/index.json', { cache: 'no-cache' })
      ]);

      if (profileRes.ok) {
        Object.assign(DATA.profile, await profileRes.json());
      }

      const manifest = indexRes.ok ? await indexRes.json() : { notes: [], projects: [] };
      const rawNotes = ensureArray(manifest.notes);
      const rawProjects = ensureArray(manifest.projects);

      // Support BOTH lightweight metadata objects (zero extra fetches on boot)
      // AND plain string paths (backward-compatible manual edits)
      const resolveEntry = async (entry, type) => {
        if (typeof entry === 'string') {
          const res = await fetch(entry, { cache: 'no-cache' });
          if (!res.ok) return null;
          const text = await res.text();
          const { meta, body: mdBody } = MD.parseFrontmatter(text);
          const slug = meta.slug || slugFromPath(entry);
          const html = MD.renderMarkdown(mdBody);
          markdownHtmlCache.set(entry, { html, readingTime: meta.readingTime || MD.estimateReadingTime(mdBody) });
          return type === 'note'
            ? {
                slug, path: entry,
                title: meta.title || slug,
                category: meta.category || 'Notes',
                date: meta.date || '2026-01-01',
                updated: meta.updated || meta.date || '',
                readingTime: meta.readingTime || MD.estimateReadingTime(mdBody),
                tags: ensureArray(meta.tags),
                summary: meta.summary || ''
              }
            : {
                slug, path: entry,
                title: meta.title || slug,
                category: meta.category || 'Projects',
                date: meta.date || '2026-01',
                status: meta.status || 'Active',
                stack: ensureArray(meta.stack),
                demoUrl: meta.demoUrl || '',
                repoUrl: meta.repoUrl || '',
                summary: meta.summary || ''
              };
        }
        return type === 'note'
          ? {
              slug: entry.slug || slugFromPath(entry.path),
              path: entry.path,
              title: entry.title || entry.slug,
              category: entry.category || 'Notes',
              date: entry.date || '2026-01-01',
              updated: entry.updated || entry.date || '',
              readingTime: entry.readingTime || '3 分钟',
              tags: ensureArray(entry.tags),
              summary: entry.summary || ''
            }
          : {
              slug: entry.slug || slugFromPath(entry.path),
              path: entry.path,
              title: entry.title || entry.slug,
              category: entry.category || 'Projects',
              date: entry.date || '2026-01',
              status: entry.status || 'Active',
              stack: ensureArray(entry.stack),
              demoUrl: entry.demoUrl || '',
              repoUrl: entry.repoUrl || '',
              summary: entry.summary || ''
            };
      };

      const [notes, projects] = await Promise.all([
        Promise.all(rawNotes.map((e) => resolveEntry(e, 'note'))),
        Promise.all(rawProjects.map((e) => resolveEntry(e, 'project')))
      ]);

      DATA.notes = notes.filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)));
      DATA.projects = projects.filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    } catch (err) {
      console.error('Failed to load site manifest:', err);
    } finally {
      DATA.loaded = true;
      hydrateProfileChrome();
    }
  }

  async function fetchMarkdownHtml(item) {
    if (!item || !item.path) return '';
    if (markdownHtmlCache.has(item.path)) {
      return markdownHtmlCache.get(item.path).html;
    }
    try {
      const res = await fetch(item.path, { cache: 'no-cache' });
      if (!res.ok) return '<p>无法加载 Markdown 正文。</p>';
      const text = await res.text();
      const { meta, body: mdBody } = MD.parseFrontmatter(text);
      const html = MD.renderMarkdown(mdBody);
      const readingTime = meta.readingTime || MD.estimateReadingTime(mdBody);
      markdownHtmlCache.set(item.path, { html, readingTime });
      item.readingTime = readingTime;
      return html;
    } catch (err) {
      console.error('Failed to fetch markdown:', item.path, err);
      return '<p>加载文章时出现网络错误。</p>';
    }
  }

  const contentReady = loadManifestOnly();

  // ---- On-Demand KaTeX Math Loader (0KB cost when no math is present) ----
  let katexPromise = null;
  function renderMathIfPresent(rootEl) {
    const mathNodes = $$('.math-inline, .math-block', rootEl);
    if (mathNodes.length === 0) return;

    if (!katexPromise) {
      katexPromise = new Promise((resolve) => {
        if (window.katex) { resolve(window.katex); return; }
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
        document.head.appendChild(link);

        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';
        script.onload = () => resolve(window.katex);
        script.onerror = () => resolve(null);
        document.head.appendChild(script);
      });
    }

    katexPromise.then((katex) => {
      if (!katex) return;
      mathNodes.forEach((node) => {
        const tex = node.getAttribute('data-tex');
        if (!tex) return;
        const displayMode = node.classList.contains('math-block');
        try {
          katex.render(tex, node, { displayMode, throwOnError: false });
        } catch (_) {}
      });
    });
  }

  // ---- Color Mode Management ----
  function getColorMode() {
    return document.documentElement.getAttribute('data-color-mode') === 'dark' ? 'dark' : 'light';
  }

  function applyColorMode(mode) {
    document.documentElement.setAttribute('data-color-mode', mode);
    try { localStorage.setItem('vesper_color_mode', mode); } catch (_) {}
    if (engine) engine.setInnerTheme(mode);
  }

  function toggleColorMode(triggerEl, withRipple) {
    const next = getColorMode() === 'dark' ? 'light' : 'dark';
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!withRipple || reduce || !document.startViewTransition) {
      applyColorMode(next);
      return;
    }

    const rect = triggerEl
      ? triggerEl.getBoundingClientRect()
      : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    document.documentElement.style.setProperty('--vt-x', `${x}px`);
    document.documentElement.style.setProperty('--vt-y', `${y}px`);
    document.documentElement.style.setProperty('--vt-r', `${maxR}px`);

    document.startViewTransition(() => applyColorMode(next));
  }

  // ---- WebGL2 Engine Init ----
  let hintDismissed = false;
  const engine = new window.AstrolabeEngine(canvas, {
    onInteraction: () => {
      if (!hintDismissed) {
        hintDismissed = true;
        stageHint.classList.add('is-dismissed');
      }
    }
  });
  engine.setInnerTheme(getColorMode());

  if (telemetryText && engine.totalParticles) {
    const k = Math.round(engine.totalParticles / 1000);
    telemetryText.textContent = `${k}K PARTICLES · KEPLERIAN RING`;
  }

  // ---- Damped Spring Dock Pill ----
  function moveDockPill(el) {
    if (!el) {
      dockPill.classList.remove('is-visible');
      dockItems.forEach((item) => item.classList.remove('is-active'));
      return;
    }
    dockItems.forEach((item) => item.classList.toggle('is-active', item === el));
    const dockRect = dock.getBoundingClientRect();
    const itemRect = el.getBoundingClientRect();
    dockPill.style.width = `${itemRect.width}px`;
    dockPill.style.transform = `translateX(${itemRect.left - dockRect.left}px)`;
    dockPill.classList.add('is-visible');
  }

  // ---- Safe Triangle Split-Pane Desktop Popover ----
  let popoverSection = null;
  let activeCategory = '全部';
  let openTimer = null;
  let closeTimer = null;
  let switchTimer = null;
  const pointerTrail = [];

  function isDesktopFinePointer() {
    return window.innerWidth >= 768 && (!window.matchMedia || window.matchMedia('(pointer: fine)').matches);
  }

  function pointInTriangle(p, a, b, c) {
    const sign = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
    const d1 = sign(p, a, b);
    const d2 = sign(p, b, c);
    const d3 = sign(p, c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }

  function isMovingTowardRightPane(curr) {
    if (pointerTrail.length < 2) return false;
    const prev = pointerTrail[0];
    if (curr.x <= prev.x + 1) return false;
    const rightRect = menuRight.getBoundingClientRect();
    return pointInTriangle(curr, prev, { x: rightRect.left, y: rightRect.top - 14 }, { x: rightRect.left, y: rightRect.bottom + 14 });
  }

  function buildPopoverCategories(section) {
    const list = section === 'notes' ? DATA.notes : DATA.projects;
    const counts = new Map();
    counts.set('全部', list.length);
    list.forEach((item) => counts.set(item.category, (counts.get(item.category) || 0) + 1));
    return Array.from(counts.entries());
  }

  function renderPopover(section, category) {
    popoverSection = section;
    activeCategory = category;

    const cats = buildPopoverCategories(section);
    menuLeft.innerHTML = cats
      .map(
        ([cat, count]) => `
        <button type="button" class="menu-cat-btn ${cat === category ? 'is-selected' : ''}" data-cat="${escapeHtml(cat)}">
          <span>${escapeHtml(cat)}</span>
          <span class="menu-cat-count">${count}</span>
        </button>`
      )
      .join('');

    const source = section === 'notes' ? DATA.notes : DATA.projects;
    const filtered = category === '全部' ? source : source.filter((item) => item.category === category);
    const baseHash = section === 'notes' ? '#/notes' : '#/projects';

    menuRight.innerHTML =
      filtered
        .slice(0, 6)
        .map(
          (item) => `
          <a href="${baseHash}/${item.slug}" class="menu-preview-link" data-dive-link>
            <span class="menu-preview-title">${escapeHtml(item.title)}</span>
            <span class="menu-preview-meta">${escapeHtml(item.date)}</span>
          </a>`
        )
        .join('') +
      `<div class="menu-preview-footer">
        <a href="${baseHash}${category !== '全部' ? `?cat=${encodeURIComponent(category)}` : ''}" class="menu-all-link" data-dive-link>
          浏览全部${section === 'notes' ? '笔记' : '作品'} →
        </a>
      </div>`;

    $$('.menu-cat-btn', menuLeft).forEach((btn) => {
      const selectCat = () => {
        const nextCat = btn.getAttribute('data-cat');
        if (nextCat && nextCat !== activeCategory) renderPopover(section, nextCat);
      };

      btn.addEventListener('mouseenter', (e) => {
        clearTimeout(switchTimer);
        if (isMovingTowardRightPane({ x: e.clientX, y: e.clientY })) {
          switchTimer = setTimeout(selectCat, 280);
        } else {
          selectCat();
        }
      });

      btn.addEventListener('click', () => {
        clearTimeout(switchTimer);
        selectCat();
      });
    });
  }

  function openPopover(section, dockEl) {
    if (!isDesktopFinePointer()) return;
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    const delay = portalMenu.classList.contains('is-open') ? 0 : 140;
    openTimer = setTimeout(async () => {
      if (!DATA.loaded) await contentReady;
      renderPopover(section, '全部');
      portalMenu.classList.add('is-open');
      portalMenu.setAttribute('aria-hidden', 'false');
      moveDockPill(dockEl);
    }, delay);
  }

  function scheduleClosePopover() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => closePopoverNow(), 240);
  }

  function closePopoverNow() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    clearTimeout(switchTimer);
    portalMenu.classList.remove('is-open');
    portalMenu.setAttribute('aria-hidden', 'true');
    popoverSection = null;
    moveDockPill(null);
    engine.setDestinationIntent(null);
  }

  dockItems.forEach((item) => {
    const navKey = item.getAttribute('data-nav');
    const popKey = item.getAttribute('data-popover');

    item.addEventListener('mouseenter', () => {
      clearTimeout(closeTimer);
      moveDockPill(item);
      engine.setDestinationIntent(navKey);
      if (popKey && isDesktopFinePointer()) {
        openPopover(popKey, item);
      } else {
        clearTimeout(openTimer);
        portalMenu.classList.remove('is-open');
        portalMenu.setAttribute('aria-hidden', 'true');
      }
    });

    item.addEventListener('focus', () => {
      moveDockPill(item);
      engine.setDestinationIntent(navKey);
    });
  });

  dock.addEventListener('mouseleave', () => scheduleClosePopover());
  portalMenu.addEventListener('mouseenter', () => clearTimeout(closeTimer));
  portalMenu.addEventListener('mouseleave', () => scheduleClosePopover());

  window.addEventListener(
    'mousemove',
    (e) => {
      pointerTrail.push({ x: e.clientX, y: e.clientY });
      if (pointerTrail.length > 4) pointerTrail.shift();
      if (body.classList.contains('is-portal')) {
        const distCorner = Math.hypot(window.innerWidth - e.clientX, window.innerHeight - e.clientY);
        intentControls.classList.toggle('is-awake', distCorner < 210);
      }
    },
    { passive: true }
  );

  // ---- Global Cmd+K Command Palette ----
  let cmdOpen = false;
  let cmdFlatItems = [];
  let cmdSelectedIdx = 0;

  function buildCommandItems(q) {
    const query = q.trim().toLowerCase();
    const groups = [];

    const matchNotes = DATA.notes.filter((n) => {
      if (!query) return true;
      return `${n.title} ${n.category} ${n.tags.join(' ')} ${n.summary}`.toLowerCase().includes(query);
    });
    if (matchNotes.length) {
      groups.push({
        label: 'Notes 笔记',
        items: matchNotes.slice(0, 6).map((n) => ({
          title: n.title,
          meta: `${n.category} · ${n.date}`,
          run: () => navigateTo(`#/notes/${n.slug}`)
        }))
      });
    }

    const matchProjects = DATA.projects.filter((p) => {
      if (!query) return true;
      return `${p.title} ${p.category} ${p.stack.join(' ')} ${p.summary}`.toLowerCase().includes(query);
    });
    if (matchProjects.length) {
      groups.push({
        label: 'Projects 作品',
        items: matchProjects.slice(0, 4).map((p) => ({
          title: p.title,
          meta: `${p.status} · ${p.date}`,
          run: () => navigateTo(`#/projects/${p.slug}`)
        }))
      });
    }

    const actions = [
      { title: '返回曜环星空首页', meta: 'Portal', keywords: 'home portal 首页 星环', run: () => navigateTo('#/') },
      { title: '浏览全部笔记归档', meta: 'Notes', keywords: 'notes 笔记 归档', run: () => navigateTo('#/notes') },
      { title: '关于我与联系方式', meta: 'About', keywords: 'about 关于 简介', run: () => navigateTo('#/about') },
      {
        title: `切换为${getColorMode() === 'dark' ? '浅色雾纸' : '深色石板'}模式`,
        meta: 'Theme',
        keywords: 'theme dark light 主题 浅色 深色 暗夜',
        run: () => toggleColorMode(currentRouteType === 'editorial' ? btnInnerTheme : btnPortalTheme, currentRouteType === 'editorial')
      },
      { title: '重置星环轨道视角', meta: 'R', keywords: 'reset orbit 重置 视角', run: () => engine.resetOrbit() },
      {
        title: '打开 GitHub 个人主页 ↗',
        meta: 'External',
        keywords: 'github 开源 源码',
        run: () => window.open(DATA.profile.github || 'https://github.com/alexanderzxy', '_blank', 'noopener,noreferrer')
      }
    ].filter((a) => !query || `${a.title} ${a.meta} ${a.keywords}`.toLowerCase().includes(query));

    if (actions.length) {
      groups.push({ label: 'Actions 快捷指令', items: actions });
    }
    return groups;
  }

  function renderCmdResults(query) {
    const groups = buildCommandItems(query);
    cmdFlatItems = [];

    if (groups.length === 0) {
      cmdResults.innerHTML = `<div class="cmd-empty">没有找到与「${escapeHtml(query)}」匹配的内容</div>`;
      return;
    }

    let idx = 0;
    cmdResults.innerHTML = groups
      .map((g) => {
        const itemsHtml = g.items
          .map((item) => {
            const myIdx = idx++;
            cmdFlatItems.push(item);
            return `<button type="button" class="cmd-item ${myIdx === cmdSelectedIdx ? 'is-selected' : ''}" data-cmd-idx="${myIdx}" role="option">
              <span class="cmd-item-title">${escapeHtml(item.title)}</span>
              <span class="cmd-item-meta">${escapeHtml(item.meta)}</span>
            </button>`;
          })
          .join('');
        return `<div class="cmd-group-label">${escapeHtml(g.label)}</div>${itemsHtml}`;
      })
      .join('');

    if (cmdSelectedIdx >= cmdFlatItems.length) cmdSelectedIdx = 0;
    updateCmdSelection();

    $$('.cmd-item', cmdResults).forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        cmdSelectedIdx = Number(btn.getAttribute('data-cmd-idx'));
        updateCmdSelection();
      });
      btn.addEventListener('click', () => {
        const item = cmdFlatItems[Number(btn.getAttribute('data-cmd-idx'))];
        closeCmdPalette();
        if (item) item.run();
      });
    });
  }

  function updateCmdSelection() {
    $$('.cmd-item', cmdResults).forEach((btn, i) => {
      btn.classList.toggle('is-selected', i === cmdSelectedIdx);
      if (i === cmdSelectedIdx) btn.scrollIntoView({ block: 'nearest' });
    });
  }

  async function openCmdPalette() {
    if (!DATA.loaded) await contentReady;
    closePopoverNow();
    cmdOpen = true;
    cmdSelectedIdx = 0;
    cmdInput.value = '';
    renderCmdResults('');
    cmdPalette.classList.add('is-open');
    cmdPalette.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => cmdInput.focus());
  }

  function closeCmdPalette() {
    cmdOpen = false;
    cmdPalette.classList.remove('is-open');
    cmdPalette.setAttribute('aria-hidden', 'true');
  }

  cmdInput.addEventListener('input', () => {
    cmdSelectedIdx = 0;
    renderCmdResults(cmdInput.value);
  });

  cmdInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (cmdFlatItems.length) {
        cmdSelectedIdx = (cmdSelectedIdx + 1) % cmdFlatItems.length;
        updateCmdSelection();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (cmdFlatItems.length) {
        cmdSelectedIdx = (cmdSelectedIdx - 1 + cmdFlatItems.length) % cmdFlatItems.length;
        updateCmdSelection();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = cmdFlatItems[cmdSelectedIdx];
      closeCmdPalette();
      if (item) item.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCmdPalette();
    }
  });

  $$('[data-cmd-close]').forEach((el) => el.addEventListener('click', closeCmdPalette));
  if (btnPortalCmd) btnPortalCmd.addEventListener('click', openCmdPalette);
  if (btnInnerCmd) btnInnerCmd.addEventListener('click', openCmdPalette);

  // ---- Image Lightbox ----
  function openLightbox(src, alt) {
    lightboxImg.src = src;
    lightboxImg.alt = alt || '';
    lightboxCaption.textContent = alt || '';
    imgLightbox.classList.add('is-open');
    imgLightbox.setAttribute('aria-hidden', 'false');
  }

  function closeLightbox() {
    imgLightbox.classList.remove('is-open');
    imgLightbox.setAttribute('aria-hidden', 'true');
  }

  imgLightbox.addEventListener('click', closeLightbox);

  // ---- Controls & Global Shortcuts ----
  brandReset.addEventListener('click', () => engine.resetOrbit());
  btnResetOrbit.addEventListener('click', () => engine.resetOrbit());
  btnPause.addEventListener('click', () => {
    const paused = engine.togglePause();
    btnPause.setAttribute('aria-pressed', String(paused));
  });
  btnPortalTheme.addEventListener('click', () => toggleColorMode(btnPortalTheme, false));
  btnInnerTheme.addEventListener('click', () => toggleColorMode(btnInnerTheme, true));

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdOpen) closeCmdPalette();
      else openCmdPalette();
      return;
    }

    if (e.key === 'Escape') {
      if (imgLightbox.classList.contains('is-open')) { closeLightbox(); return; }
      if (cmdOpen) { closeCmdPalette(); return; }
      closePopoverNow();
      return;
    }

    if (cmdOpen || !body.classList.contains('is-portal')) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if (e.key === 'r' || e.key === 'R') {
      engine.resetOrbit();
    } else if (e.code === 'Space') {
      e.preventDefault();
      const paused = engine.togglePause();
      btnPause.setAttribute('aria-pressed', String(paused));
    }
  });

  // Scroll-activated subtle 1px header hairline on editorial pages
  window.addEventListener(
    'scroll',
    () => {
      if (editorialHeader && body.classList.contains('is-editorial')) {
        editorialHeader.classList.toggle('is-scrolled', window.scrollY > 12);
      }
    },
    { passive: true }
  );

  // ---- Navigation & Coordinated Dive Transitions ----
  let isTransitioning = false;
  let currentRouteType = 'portal';
  let scrollCleanup = null;

  function parseRoute(hashStr) {
    const raw = (hashStr || '#/').replace(/^#/, '') || '/';
    const [pathPart, queryPart] = raw.split('?');
    const cleanPath = pathPart.replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(queryPart || '');

    if (cleanPath === '/') return { view: 'portal' };
    if (cleanPath === '/notes') return { view: 'notes', cat: params.get('cat') || '全部' };
    if (cleanPath.startsWith('/notes/')) return { view: 'note-detail', slug: cleanPath.slice(7) };
    if (cleanPath === '/projects') return { view: 'projects', cat: params.get('cat') || '全部' };
    if (cleanPath.startsWith('/projects/')) return { view: 'project-detail', slug: cleanPath.slice(10) };
    if (cleanPath === '/about') return { view: 'about' };
    return { view: 'portal' };
  }

  async function navigateTo(hashUrl) {
    if (isTransitioning) return;
    const targetRoute = parseRoute(hashUrl);
    const currentHash = window.location.hash || '#/';

    if (hashUrl === currentHash && (targetRoute.view === 'portal') === (currentRouteType === 'portal')) {
      return;
    }

    if (targetRoute.view !== 'portal' && currentRouteType === 'portal') {
      isTransitioning = true;
      closePopoverNow();
      body.classList.add('is-diving');
      engine.setDive(true, getColorMode());

      await Promise.all([contentReady, new Promise((r) => setTimeout(r, 290))]);

      window.location.hash = hashUrl;
      await mountEditorialRoute(targetRoute);
      body.classList.remove('is-portal', 'is-diving');
      body.classList.add('is-editorial');
      $('#portal-stage').setAttribute('aria-hidden', 'true');
      editorialShell.setAttribute('aria-hidden', 'false');
      currentRouteType = 'editorial';
      engine.sleep();
      window.scrollTo({ top: 0, behavior: 'instant' });
      isTransitioning = false;
    } else if (targetRoute.view === 'portal' && currentRouteType === 'editorial') {
      isTransitioning = true;
      teardownScrollEffects();
      window.location.hash = '#/';
      engine.setInnerTheme(getColorMode());
      engine.diveProgress = 1.0;
      engine.wake();
      body.classList.remove('is-editorial');
      body.classList.add('is-portal');
      $('#portal-stage').setAttribute('aria-hidden', 'false');
      editorialShell.setAttribute('aria-hidden', 'true');
      currentRouteType = 'portal';
      document.title = `${DATA.profile.name} — Astrolabe`;

      requestAnimationFrame(() => {
        engine.setDive(false);
        setTimeout(() => { isTransitioning = false; }, 320);
      });
    } else {
      if (!DATA.loaded) await contentReady;
      window.location.hash = hashUrl;
      await mountEditorialRoute(targetRoute);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#/"]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigateTo(link.getAttribute('href'));
  });

  window.addEventListener('hashchange', async () => {
    if (isTransitioning) return;
    const route = parseRoute(window.location.hash);
    if (route.view === 'portal') {
      if (currentRouteType !== 'portal') {
        teardownScrollEffects();
        engine.diveProgress = 0.85;
        engine.wake();
        body.classList.remove('is-editorial', 'is-diving');
        body.classList.add('is-portal');
        $('#portal-stage').setAttribute('aria-hidden', 'false');
        editorialShell.setAttribute('aria-hidden', 'true');
        currentRouteType = 'portal';
        document.title = `${DATA.profile.name} — Astrolabe`;
        requestAnimationFrame(() => engine.setDive(false));
      }
    } else {
      if (!DATA.loaded) await contentReady;
      await mountEditorialRoute(route);
      body.classList.remove('is-portal', 'is-diving');
      body.classList.add('is-editorial');
      $('#portal-stage').setAttribute('aria-hidden', 'true');
      editorialShell.setAttribute('aria-hidden', 'false');
      currentRouteType = 'editorial';
      engine.sleep();
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  });

  // ---- Editorial Renderers ----
  function teardownScrollEffects() {
    if (scrollCleanup) {
      scrollCleanup();
      scrollCleanup = null;
    }
    if (editorialHeader) editorialHeader.classList.remove('is-scrolled');
    readProgress.classList.remove('is-active');
    readProgress.style.width = '0%';
    articleToc.classList.remove('is-visible');
    tocList.innerHTML = '';
  }

  function updateInnerNavActive(section) {
    $$('.editorial-nav-link').forEach((link) => {
      link.classList.toggle('is-current', link.getAttribute('data-route') === section);
    });
  }

  function wireProseInteractions() {
    $$('.code-copy-btn', editorialMain).forEach((btn) => {
      btn.addEventListener('click', () => {
        const codeEl = btn.closest('.code-block').querySelector('code');
        const text = codeEl ? codeEl.textContent : '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(() => {});
        }
        btn.textContent = '已复制';
        btn.classList.add('is-copied');
        setTimeout(() => {
          btn.textContent = '复制';
          btn.classList.remove('is-copied');
        }, 1600);
      });
    });

    $$('.spoiler', editorialMain).forEach((sp) => {
      sp.addEventListener('click', () => sp.classList.toggle('is-revealed'));
    });

    $$('.prose-img', editorialMain).forEach((img) => {
      img.addEventListener('click', () => openLightbox(img.src, img.alt));
    });

    renderMathIfPresent(editorialMain);
  }

  async function mountEditorialRoute(route) {
    teardownScrollEffects();

    if (route.view === 'notes') {
      updateInnerNavActive('notes');
      document.title = `Notes — ${DATA.profile.name}`;
      renderNotesIndex(route.cat || '全部');
    } else if (route.view === 'note-detail') {
      updateInnerNavActive('notes');
      await renderNoteDetail(route.slug);
    } else if (route.view === 'projects') {
      updateInnerNavActive('projects');
      document.title = `Projects — ${DATA.profile.name}`;
      renderProjectsIndex();
    } else if (route.view === 'project-detail') {
      updateInnerNavActive('projects');
      await renderProjectDetail(route.slug);
    } else if (route.view === 'about') {
      updateInnerNavActive('about');
      document.title = `About — ${DATA.profile.name}`;
      renderAboutPage();
    }
  }

  function renderNotesIndex(initialCat) {
    const categories = ['全部', ...Array.from(new Set(DATA.notes.map((n) => n.category)))];
    let selectedCat = categories.includes(initialCat) ? initialCat : '全部';
    let query = '';

    editorialMain.innerHTML = `
      <div class="view-enter">
        <header class="page-head">
          <div class="page-title-row">
            <h1 class="page-title">Notes</h1>
            <span class="page-count" id="notes-count">${DATA.notes.length} 篇</span>
          </div>
          <p class="page-subtitle">所有笔记直接由 <code>content/notes/*.md</code> 按需懒加载渲染，随时通过 Markdown 写作更新。</p>
        </header>

        <div class="notes-toolbar">
          <div class="filter-pills" id="notes-pills">
            ${categories
              .map(
                (cat) =>
                  `<button type="button" class="filter-pill ${cat === selectedCat ? 'is-active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
              )
              .join('')}
          </div>

          <div class="search-box">
            <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7.5" />
              <line x1="20" y1="20" x2="16.4" y2="16.4" />
            </svg>
            <input type="search" id="notes-search" class="search-input" placeholder="搜索标题、标签…" aria-label="搜索笔记" />
          </div>
        </div>

        <div id="notes-archive-root"></div>
      </div>
    `;

    const archiveRoot = $('#notes-archive-root', editorialMain);
    const countEl = $('#notes-count', editorialMain);
    const searchInput = $('#notes-search', editorialMain);

    function drawList() {
      const q = query.trim().toLowerCase();
      const filtered = DATA.notes.filter((note) => {
        if (selectedCat !== '全部' && note.category !== selectedCat) return false;
        if (!q) return true;
        return `${note.title} ${note.summary} ${note.category} ${note.tags.join(' ')}`.toLowerCase().includes(q);
      });

      countEl.textContent = `${filtered.length} 篇`;

      if (filtered.length === 0) {
        archiveRoot.innerHTML = `<div class="empty-state">没有找到与「${escapeHtml(query)}」匹配的笔记。</div>`;
        return;
      }

      const byYear = new Map();
      filtered.forEach((n) => {
        const y = String(n.date).slice(0, 4);
        if (!byYear.has(y)) byYear.set(y, []);
        byYear.get(y).push(n);
      });

      let rowIdx = 0;
      archiveRoot.innerHTML = Array.from(byYear.entries())
        .map(
          ([year, items]) => `
          <section class="year-group">
            <h2 class="year-label">${escapeHtml(year)}</h2>
            <ul class="archive-list">
              ${items
                .map(
                  (item) => `
                <li>
                  <a href="#/notes/${item.slug}" class="archive-row" style="--i: ${rowIdx++}">
                    <div class="archive-row-left">
                      <span class="archive-title">${escapeHtml(item.title)}</span>
                      <span class="archive-meta-sub">
                        <span class="archive-cat-badge">${escapeHtml(item.category)}</span>
                        <span>·</span>
                        <span>${escapeHtml(item.readingTime)}</span>
                        ${item.tags.length ? `<span>·</span><span>${item.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</span>` : ''}
                      </span>
                    </div>
                    <time class="archive-date">${escapeHtml(String(item.date).slice(5))}</time>
                  </a>
                </li>`
                )
                .join('')}
            </ul>
          </section>`
        )
        .join('');
    }

    $$('.filter-pill', editorialMain).forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCat = btn.getAttribute('data-cat');
        $$('.filter-pill', editorialMain).forEach((b) => b.classList.toggle('is-active', b === btn));
        drawList();
      });
    });

    searchInput.addEventListener('input', (e) => {
      query = e.target.value || '';
      drawList();
    });

    drawList();
  }

  async function renderNoteDetail(slug) {
    const idx = DATA.notes.findIndex((n) => n.slug === slug);
    const note = idx >= 0 ? DATA.notes[idx] : DATA.notes[0];
    if (!note) {
      editorialMain.innerHTML = `<div class="empty-state">暂无笔记内容。</div>`;
      return;
    }

    document.title = `${note.title} — ${DATA.profile.name}`;
    const prevNote = idx > 0 ? DATA.notes[idx - 1] : null;
    const nextNote = idx >= 0 && idx < DATA.notes.length - 1 ? DATA.notes[idx + 1] : null;

    // Lazy-fetch .md body (cached in memory after first visit)
    const htmlBody = await fetchMarkdownHtml(note);

    editorialMain.innerHTML = `
      <article class="view-enter">
        <div class="breadcrumb">
          <a href="#/notes">Notes</a>
          <span>/</span>
          <a href="#/notes?cat=${encodeURIComponent(note.category)}">${escapeHtml(note.category)}</a>
        </div>

        <h1 class="article-title">${escapeHtml(note.title)}</h1>

        <div class="article-meta">
          <time>${escapeHtml(note.date)}</time>
          <span>·</span>
          <span>约 ${escapeHtml(note.readingTime)}</span>
          ${note.updated && note.updated !== note.date ? `<span>·</span><span>更新于 ${escapeHtml(note.updated)}</span>` : ''}
        </div>

        ${
          note.tags.length
            ? `<div class="article-tags">${note.tags.map((t) => `<span class="article-tag">#${escapeHtml(t)}</span>`).join('')}</div>`
            : ''
        }

        <div class="prose">${htmlBody}</div>

        <nav class="detail-pager" aria-label="相邻文章">
          ${
            prevNote
              ? `<a href="#/notes/${prevNote.slug}" class="pager-link">
                  <span class="pager-dir">← 上一篇</span>
                  <span class="pager-title">${escapeHtml(prevNote.title)}</span>
                </a>`
              : ''
          }
          ${
            nextNote
              ? `<a href="#/notes/${nextNote.slug}" class="pager-link is-next">
                  <span class="pager-dir">下一篇 →</span>
                  <span class="pager-title">${escapeHtml(nextNote.title)}</span>
                </a>`
              : ''
          }
        </nav>
      </article>
    `;

    wireProseInteractions();
    setupReadingProgressAndToc();
  }

  function setupReadingProgressAndToc() {
    readProgress.classList.add('is-active');
    const headings = $$('.prose h2', editorialMain);

    if (headings.length > 0) {
      tocList.innerHTML = headings
        .map(
          (h) => `<li><a href="javascript:void(0)" class="toc-link" data-target="${escapeHtml(h.id)}">${escapeHtml(h.textContent)}</a></li>`
        )
        .join('');
      articleToc.classList.add('is-visible');

      $$('.toc-link', tocList).forEach((link) => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const target = document.getElementById(link.getAttribute('data-target'));
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
    }

    const onScroll = () => {
      const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
      const pct = Math.min(Math.max(window.scrollY / maxScroll, 0), 1);
      readProgress.style.width = `${(pct * 100).toFixed(2)}%`;

      if (headings.length > 0) {
        let activeIdx = 0;
        for (let i = 0; i < headings.length; i++) {
          if (headings[i].getBoundingClientRect().top <= 140) activeIdx = i;
        }
        const links = $$('.toc-link', tocList);
        links.forEach((l, i) => l.classList.toggle('is-active', i === activeIdx));
        const activeLink = links[activeIdx];
        if (activeLink) {
          const trackRect = $('.toc-track', articleToc).getBoundingClientRect();
          const linkRect = activeLink.getBoundingClientRect();
          tocIndicator.style.opacity = '1';
          tocIndicator.style.height = `${Math.max(14, linkRect.height - 2)}px`;
          tocIndicator.style.transform = `translateY(${linkRect.top - trackRect.top + 1}px)`;
        }
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    scrollCleanup = () => window.removeEventListener('scroll', onScroll);
  }

  function renderProjectsIndex() {
    editorialMain.innerHTML = `
      <div class="view-enter">
        <header class="page-head">
          <div class="page-title-row">
            <h1 class="page-title">Projects</h1>
            <span class="page-count">${DATA.projects.length} 项</span>
          </div>
          <p class="page-subtitle">聚合个人开源仓库、独立交互 Demo 与实验作品。</p>
        </header>

        <div class="project-list">
          ${
            DATA.projects.length === 0
              ? `<div class="empty-state">暂无项目，待后续补充。可在 <code>content/projects/</code> 下新增 Markdown 文件。</div>`
              : DATA.projects
                  .map(
                    (proj, pIdx) => `
                  <article class="project-row" style="--i: ${pIdx}">
                    <div>
                      <div class="project-row-head">
                        <a href="#/projects/${proj.slug}"><h2 class="project-title">${escapeHtml(proj.title)}</h2></a>
                        <span class="project-status">${escapeHtml(proj.status)}</span>
                      </div>
                      <p class="project-desc">${escapeHtml(proj.summary)}</p>
                      <div class="project-stack">
                        <span>${escapeHtml(proj.date)}</span>
                        ${proj.stack.length ? `<span>·</span><span>${proj.stack.map((s) => escapeHtml(s)).join(' · ')}</span>` : ''}
                      </div>
                    </div>
                    <div class="project-actions">
                      <a href="#/projects/${proj.slug}" class="pill-btn is-primary">项目说明</a>
                      ${proj.demoUrl ? `<a href="${escapeHtml(proj.demoUrl)}" class="pill-btn">在线体验</a>` : ''}
                      ${
                        proj.repoUrl
                          ? `<a href="${escapeHtml(proj.repoUrl)}" target="_blank" rel="noopener noreferrer" class="pill-btn">GitHub ↗</a>`
                          : ''
                      }
                    </div>
                  </article>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  async function renderProjectDetail(slug) {
    const idx = DATA.projects.findIndex((p) => p.slug === slug);
    const proj = idx >= 0 ? DATA.projects[idx] : DATA.projects[0];
    if (!proj) {
      editorialMain.innerHTML = `<div class="empty-state">暂无作品内容。</div>`;
      return;
    }

    document.title = `${proj.title} — ${DATA.profile.name}`;
    const prevProj = idx > 0 ? DATA.projects[idx - 1] : null;
    const nextProj = idx >= 0 && idx < DATA.projects.length - 1 ? DATA.projects[idx + 1] : null;
    const htmlBody = await fetchMarkdownHtml(proj);

    editorialMain.innerHTML = `
      <article class="view-enter">
        <div class="breadcrumb">
          <a href="#/projects">Projects</a>
          <span>/</span>
          <span>${escapeHtml(proj.category)}</span>
        </div>

        <h1 class="article-title">${escapeHtml(proj.title)}</h1>

        <div class="article-meta">
          <span>${escapeHtml(proj.date)}</span>
          <span>·</span>
          <span>${escapeHtml(proj.status)}</span>
        </div>

        ${
          proj.stack.length
            ? `<div class="article-tags">${proj.stack.map((s) => `<span class="article-tag">${escapeHtml(s)}</span>`).join('')}</div>`
            : ''
        }

        <div class="prose">${htmlBody}</div>

        <div class="project-actions" style="margin-top: 32px;">
          ${proj.demoUrl ? `<a href="${escapeHtml(proj.demoUrl)}" class="pill-btn is-primary">打开体验</a>` : ''}
          ${proj.repoUrl ? `<a href="${escapeHtml(proj.repoUrl)}" target="_blank" rel="noopener noreferrer" class="pill-btn">查看 GitHub 源码 ↗</a>` : ''}
        </div>

        <nav class="detail-pager" aria-label="相邻作品">
          ${
            prevProj
              ? `<a href="#/projects/${prevProj.slug}" class="pager-link">
                  <span class="pager-dir">← 上一个作品</span>
                  <span class="pager-title">${escapeHtml(prevProj.title)}</span>
                </a>`
              : ''
          }
          ${
            nextProj
              ? `<a href="#/projects/${nextProj.slug}" class="pager-link is-next">
                  <span class="pager-dir">下一个作品 →</span>
                  <span class="pager-title">${escapeHtml(nextProj.title)}</span>
                </a>`
              : ''
          }
        </nav>
      </article>
    `;

    wireProseInteractions();
  }

  function renderAboutPage() {
    const p = DATA.profile;
    editorialMain.innerHTML = `
      <div class="view-enter">
        <header class="about-hero">
          <div class="about-avatar" aria-hidden="true">
            <svg viewBox="0 0 48 48" fill="none">
              <ellipse cx="24" cy="24" rx="19" ry="7.6" transform="rotate(-24 24 24)" stroke="currentColor" stroke-width="2" />
              <ellipse cx="24" cy="24" rx="15" ry="5.5" transform="rotate(32 24 24)" stroke="currentColor" stroke-width="1.4" opacity="0.55" />
              <circle cx="24" cy="24" r="5.2" fill="currentColor" />
              <circle cx="39" cy="17" r="2.2" fill="#EEF3F8" />
            </svg>
          </div>
          <div>
            <h1 class="about-name">${escapeHtml(p.name)}</h1>
            <div class="about-handle">${escapeHtml(p.handle)}${p.location ? ` · ${escapeHtml(p.location)}` : ''}</div>
          </div>
        </header>

        <section class="about-kv-grid">
          <div class="kv-label">Name</div>
          <div class="kv-value">${escapeHtml(p.name)}（${escapeHtml(p.tagline)}）</div>

          <div class="kv-label">Theme</div>
          <div class="kv-value">${escapeHtml(p.themeName)} — 纯原生 WebGL2 行星环粒子导引台与按需加载 Markdown 阅读壳。</div>

          <div class="kv-label">About</div>
          <div class="kv-value">${escapeHtml(p.bio)}</div>

          <div class="kv-label">Focus</div>
          <div class="kv-value">${escapeHtml(p.focus)}</div>

          <div class="kv-label">Stack</div>
          <div class="kv-value">
            <div class="stack-tags">
              ${ensureArray(p.stack).map((s) => `<span class="stack-tag">${escapeHtml(s)}</span>`).join('')}
            </div>
          </div>

          <div class="kv-label">Now</div>
          <div class="kv-value">${escapeHtml(p.now)}</div>

          <div class="kv-label">Links</div>
          <div class="kv-value">
            <div class="about-links">
              ${ensureArray(p.links)
                .map(
                  (lk) => `
                <a href="${escapeHtml(lk.url)}" ${lk.url.startsWith('http') ? 'target="_blank" rel="noopener noreferrer"' : ''} class="about-link-row">
                  <span class="about-link-label">${escapeHtml(lk.label)}</span>
                  <span class="about-link-note">${escapeHtml(lk.note)}</span>
                </a>`
                )
                .join('')}
            </div>
          </div>
        </section>
      </div>
    `;
  }

  // ---- Initial Route Boot ----
  (async function boot() {
    const initialRoute = parseRoute(window.location.hash);
    if (initialRoute.view !== 'portal') {
      await contentReady;
      await mountEditorialRoute(initialRoute);
      body.classList.remove('is-portal');
      body.classList.add('is-editorial');
      $('#portal-stage').setAttribute('aria-hidden', 'true');
      editorialShell.setAttribute('aria-hidden', 'false');
      currentRouteType = 'editorial';
      engine.sleep();
    }
  })();
})();
