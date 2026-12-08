(function () {
  if (window.__VB_DEMO_MOUNTED__) return;
  window.__VB_DEMO_MOUNTED__ = true;

  const DATA = window.__VB_SQUARE_DATA__ || {
    COLLEGES: [],
    SPECIALTIES: [],
    RECRUITMENTS: [],
    PHOTOGRAPHERS: [],
  };

  const STORAGE_KEY = 'vb_square_demo_state_v1';

  function loadPersistedState() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  const persisted = loadPersistedState();

  const state = {
    squareActive: false,
    activeTab: 'recruitments',
    role: persisted.role === 'photographer' ? 'photographer' : 'student',
    filters: {
      campus: '全部',
      deptType: '全部',
      rewardType: '全部',
      status: '全部',
    },
    visibleCount: 6,
    signedIds: new Set(Array.isArray(persisted.signedIds) ? persisted.signedIds : []),
    recruitments: DATA.RECRUITMENTS.map((item) => ({ ...item })),
    photographers: DATA.PHOTOGRAPHERS.map((p) => ({
      ...p,
      specialties: [...p.specialties],
      customPhotos: [...(p.customPhotos || [])],
    })),
    publicPhotos: [],
    photosLoadFailed: false,
    applicationDraftPhotos: [],
    extraRound: 0,
    prevSiteScrollY: 0,
    tabScrollY: { recruitments: 0, photographers: 0 },
  };

  function persistState() {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          role: state.role,
          signedIds: Array.from(state.signedIds),
        })
      );
    } catch {
      // 忽略存储配额限制
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const old = document.querySelector('.vb-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'vb-toast';
    el.setAttribute('role', 'status');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, 2600);
  }

  /* =========================================================
     1. 统一浮层栈管理（Scroll Lock / Focus Trap / Esc 单层）
     ========================================================= */
  const overlayStack = [];
  let savedBodyOverflowPadding = '';

  function getScrollbarWidth() {
    return Math.max(0, window.innerWidth - document.documentElement.clientWidth);
  }

  function lockBodyScroll() {
    if (document.body.classList.contains('vb-overlay-open')) return;
    const sw = getScrollbarWidth();
    savedBodyOverflowPadding = document.body.style.paddingRight;
    if (sw > 0) {
      document.body.style.paddingRight = `${sw}px`;
    }
    document.body.classList.add('vb-overlay-open');
  }

  function unlockBodyScroll() {
    document.body.classList.remove('vb-overlay-open');
    document.body.style.paddingRight = savedBodyOverflowPadding;
  }

  function getFocusableElements(container) {
    return Array.from(
      container.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
  }

  function pushOverlay(el, onCleanup) {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (overlayStack.length === 0) {
      lockBodyScroll();
    }
    const entry = { el, prevFocus, onCleanup };
    overlayStack.push(entry);
    document.body.appendChild(el);

    requestAnimationFrame(() => {
      const focusables = getFocusableElements(el);
      if (focusables.length) {
        focusables[0].focus();
      } else {
        el.setAttribute('tabindex', '-1');
        el.focus();
      }
    });

    return entry;
  }

  function removeOverlay(el) {
    const idx = overlayStack.findIndex((item) => item.el === el);
    if (idx === -1) {
      if (el && el.parentNode) el.remove();
      return;
    }
    const [entry] = overlayStack.splice(idx, 1);
    if (typeof entry.onCleanup === 'function') {
      entry.onCleanup();
    }
    if (entry.el.parentNode) {
      entry.el.remove();
    }
    if (overlayStack.length === 0) {
      unlockBodyScroll();
    }
    if (entry.prevFocus && document.contains(entry.prevFocus)) {
      entry.prevFocus.focus();
    }
  }

  function popTopOverlay() {
    if (!overlayStack.length) return;
    const top = overlayStack[overlayStack.length - 1];
    removeOverlay(top.el);
  }

  function closeAllOverlays() {
    while (overlayStack.length) {
      popTopOverlay();
    }
  }

  function bindBackdropSafeClose(backdrop, onClose) {
    let downOnBackdrop = false;
    backdrop.addEventListener('mousedown', (e) => {
      downOnBackdrop = e.target === backdrop;
    });
    backdrop.addEventListener('click', (e) => {
      if ((downOnBackdrop && e.target === backdrop) || e.target.closest('.vb-modal-close, .vb-drawer-close')) {
        onClose();
      }
      downOnBackdrop = false;
    });
  }

  /* =========================================================
     2. 真实图库加载 & 图片失败兜底
     ========================================================= */
  async function loadPublicPhotos() {
    const applyStaticFallback = () => {
      if (Array.isArray(window.__VB_STATIC_PHOTOS__) && window.__VB_STATIC_PHOTOS__.length) {
        state.publicPhotos = window.__VB_STATIC_PHOTOS__.map((item) => ({ ...item }));
        state.photosLoadFailed = false;
        if (state.squareActive) {
          renderSquareContent();
        }
        return true;
      }
      return false;
    };

    if (window.__VB_STANDALONE__ && applyStaticFallback()) {
      return;
    }

    try {
      const resp = await fetch('/api/v1/photos/public?page=1&page_size=24');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.publicPhotos = (json.items || []).map((item) => ({
        id: item.id,
        title: item.title || '校园影像',
        author: item.author || '',
        thumbUrl: `/api/v1/photos/${item.id}/image/thumbnail`,
        fullUrl: `/api/v1/photos/${item.id}/image/watermarked`,
      }));
      state.photosLoadFailed = false;
      if (state.squareActive) {
        renderSquareContent();
      }
    } catch {
      if (!applyStaticFallback()) {
        state.photosLoadFailed = true;
      }
    }
  }

  function getRecruitmentCover(item) {
    if (!state.publicPhotos.length) return null;
    const idx = (item.coverPhotoIndex ?? 0) % state.publicPhotos.length;
    return state.publicPhotos[idx];
  }

  // 全局捕获广场及浮层图片加载异常，防止显示系统破图图标
  document.addEventListener(
    'error',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLImageElement)) return;
      const inSquare = target.closest('#vb-square-root, .vb-drawer-backdrop, .vb-modal-backdrop, .vb-lightbox');
      if (!inSquare) return;

      if (target.closest('.vb-lightbox')) {
        const fallback = document.createElement('div');
        fallback.className = 'vb-lightbox-fallback';
        fallback.textContent = '图片暂无法加载，请稍后重试';
        target.replaceWith(fallback);
        return;
      }

      const wrap = target.parentElement;
      if (wrap) wrap.classList.add('vb-img-fallback');
    },
    true
  );

  /* =========================================================
     3. 导航栏注入与 SPA 事件委托（零漏绑）
     ========================================================= */
  function copyVueScopeAttrs(sourceEl, targetEl) {
    if (!sourceEl) return;
    for (const attr of sourceEl.attributes) {
      if (attr.name.startsWith('data-v-')) {
        targetEl.setAttribute(attr.name, '');
      }
    }
  }

  function ensureNavInjected() {
    const navLinks = document.querySelector('header.nav .nav-links');
    if (navLinks && !navLinks.querySelector('.vb-nav-square')) {
      const sibling = navLinks.querySelector('.nav-link');
      const link = document.createElement('a');
      link.href = '#square';
      link.className = 'nav-link vb-nav-square';
      link.textContent = '广场';
      copyVueScopeAttrs(sibling, link);
      link.addEventListener('click', (e) => {
        e.preventDefault();
        openSquare(true);
      });
      navLinks.appendChild(link);
    }

    const mobileList = document.querySelector('.mobile-menu-list');
    if (mobileList && !mobileList.querySelector('.vb-mobile-square')) {
      const sibling = mobileList.querySelector('.mobile-menu-link');
      const mLink = document.createElement('a');
      mLink.href = '#square';
      mLink.className = 'mobile-menu-link vb-mobile-square';
      copyVueScopeAttrs(sibling, mLink);
      mLink.innerHTML = '<span class="mobile-menu-label">广场</span>';
      mLink.addEventListener('click', (e) => {
        e.preventDefault();
        const backdrop = document.querySelector('.mobile-menu-backdrop');
        if (backdrop) backdrop.click();
        requestAnimationFrame(() => openSquare(true));
      });
      mobileList.appendChild(mLink);
    }
  }

  // 事件委托统一处理点击原站导航/Logo/移动端链接时退出广场并清理 #square
  document.addEventListener('click', (e) => {
    if (window.__VB_STANDALONE__) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const hitNav = target.closest(
      'header.nav .nav-link:not(.vb-nav-square), header.nav .nav-logo, .mobile-menu-link:not(.vb-mobile-square)'
    );
    if (hitNav && !hitNav.hasAttribute('data-vb-external') && state.squareActive) {
      closeSquare(true);
    }
  });

  /* =========================================================
     4. 广场视图开关与 History 历史栈同步
     ========================================================= */
  let isInternalHistory = false;

  function openSquare(pushHistory = true) {
    if (!state.squareActive) {
      state.prevSiteScrollY = window.scrollY;
    }
    ensureSquareContainer();
    state.squareActive = true;
    document.body.classList.add('vb-square-active');

    if (location.hash !== '#square') {
      isInternalHistory = true;
      if (pushHistory) {
        history.pushState({ vbSquare: true }, '', '#square');
      } else {
        history.replaceState({ vbSquare: true }, '', '#square');
      }
      setTimeout(() => {
        isInternalHistory = false;
      }, 0);
    }

    window.scrollTo({ top: 0, behavior: 'instant' });
    renderSquare();
    updateDemoBadge();
  }

  function closeSquare(clearHash = true) {
    if (!state.squareActive) return;
    state.squareActive = false;
    document.body.classList.remove('vb-square-active');
    closeAllOverlays();

    if (clearHash && location.hash === '#square') {
      isInternalHistory = true;
      history.replaceState(null, '', location.pathname + location.search);
      setTimeout(() => {
        isInternalHistory = false;
      }, 0);
    }

    window.scrollTo({ top: state.prevSiteScrollY || 0, behavior: 'instant' });
    updateDemoBadge();
  }

  function ensureSquareContainer() {
    let root = document.getElementById('vb-square-root');
    if (!root) {
      root = document.createElement('section');
      root.id = 'vb-square-root';
      root.setAttribute('aria-label', '北化特邀摄影师广场');
      document.body.appendChild(root);
    }
    return root;
  }

  /* =========================================================
     5. 核心数据状态计算（单点真相）
     ========================================================= */
  function getRecruitmentStats(item) {
    const hasSigned = state.signedIds.has(item.id);
    const isSigned = state.role === 'photographer' && hasSigned;
    const currentSigned = item.signedCount + (hasSigned ? 1 : 0);
    const remaining = Math.max(0, item.neededCount - currentSigned);
    const isFull = !isSigned && remaining === 0;
    return { isSigned, currentSigned, remaining, isFull };
  }

  function getActiveFilterCount() {
    return Object.values(state.filters).filter((v) => v !== '全部').length;
  }

  function getFilteredRecruitments() {
    return state.recruitments.filter((item) => {
      if (state.filters.campus !== '全部' && item.campus !== state.filters.campus) return false;
      if (state.filters.deptType !== '全部' && item.deptType !== state.filters.deptType) return false;
      if (state.filters.rewardType !== '全部' && item.rewardType !== state.filters.rewardType) return false;
      if (state.filters.status !== '全部') {
        const stats = getRecruitmentStats(item);
        if (state.filters.status === '招募中' && stats.isFull) return false;
      }
      return true;
    });
  }

  function appendMoreRecruitments() {
    const filtered = getFilteredRecruitments();
    if (state.visibleCount < filtered.length) {
      state.visibleCount = Math.min(filtered.length, state.visibleCount + 4);
      renderSquareContent();
      return;
    }

    // 有任意激活筛选时不克隆无关 extraRound 数据，防止短列表死循环
    if (getActiveFilterCount() > 0) return;

    if (state.extraRound < 4) {
      state.extraRound += 1;
      const batch = DATA.RECRUITMENTS.slice(0, 4).map((tpl, idx) => ({
        ...tpl,
        id: `rec-extra-${state.extraRound}-${idx}`,
        coverPhotoIndex: (tpl.coverPhotoIndex + state.extraRound * 4) % 18,
        title: `${tpl.title}（第 ${state.extraRound + 1} 期）`,
        signedCount: idx % 2,
        status: '招募中',
      }));
      state.recruitments.push(...batch);
      state.visibleCount += 4;
      renderSquareContent();
    }
  }

  function syncRecruitmentTabCount() {
    const numEl = document.querySelector('.vb-tab-btn[data-tab="recruitments"] .vb-tab-num');
    if (numEl) {
      numEl.textContent = String(getFilteredRecruitments().length);
    }
    const metaEl = document.querySelector('.vb-issue-meta');
    if (metaEl) {
      metaEl.textContent = `2026 冬季 · ${state.recruitments.length} 项校内拍摄招募`;
    }
  }

  /* =========================================================
     6. 渲染主视图
     ========================================================= */
  function renderSquare() {
    const root = ensureSquareContainer();
    const filteredCount = getFilteredRecruitments().length;
    const activeFilterCount = getActiveFilterCount();

    root.innerHTML = `
      <div class="vb-container">
        <header class="vb-editorial-header">
          <div>
            <div class="vb-issue-meta">2026 冬季 · 校园摄影接单与团队名录</div>
            <h1 class="vb-editorial-title">北化摄影广场</h1>
            <p class="vb-editorial-sub">汇聚全校职能部门、学院与社团官方拍摄任务，连接认证校园摄影力量</p>
          </div>
          <div class="vb-header-stats" aria-hidden="true">
            <div class="vb-stat-item">
              <div class="vb-stat-num">${state.recruitments.length}</div>
              <div class="vb-stat-label">公开招募</div>
            </div>
            <div class="vb-stat-divider"></div>
            <div class="vb-stat-item">
              <div class="vb-stat-num">${state.photographers.length}</div>
              <div class="vb-stat-label">认证摄影师</div>
            </div>
          </div>
        </header>

        <div class="vb-subnav-bar">
          <div class="vb-underline-tabs" role="tablist">
            <button class="vb-tab-btn ${state.activeTab === 'recruitments' ? 'active' : ''}" data-tab="recruitments" role="tab" aria-selected="${state.activeTab === 'recruitments'}">
              <span>活动招募</span>
              <span class="vb-tab-num">${filteredCount}</span>
            </button>
            <button class="vb-tab-btn ${state.activeTab === 'photographers' ? 'active' : ''}" data-tab="photographers" role="tab" aria-selected="${state.activeTab === 'photographers'}">
              <span>特邀摄影师</span>
              <span class="vb-tab-num">${state.photographers.length}</span>
            </button>
          </div>

          <div class="vb-subnav-actions">
            ${
              state.activeTab === 'recruitments'
                ? `<button type="button" class="vb-filter-btn ${activeFilterCount ? 'has-active' : ''}" id="vb-open-filter-btn">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
                    <span>筛选</span>
                    ${activeFilterCount ? `<span class="vb-filter-dot">${activeFilterCount}</span>` : ''}
                  </button>`
                : ''
            }
            <div class="vb-role-switch" title="演示视角切换">
              <button type="button" class="vb-role-btn ${state.role === 'student' ? 'active' : ''}" data-role="student">普通同学</button>
              <button type="button" class="vb-role-btn ${state.role === 'photographer' ? 'active' : ''}" data-role="photographer">特邀摄影师</button>
            </div>
          </div>
        </div>

        <div id="vb-square-body"></div>
      </div>
    `;

    root.querySelectorAll('.vb-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.tab;
        if (nextTab === state.activeTab) return;
        state.tabScrollY[state.activeTab] = window.scrollY;
        state.activeTab = nextTab;
        renderSquare();
        requestAnimationFrame(() => {
          window.scrollTo({ top: state.tabScrollY[nextTab] || 0, behavior: 'instant' });
        });
      });
    });

    root.querySelectorAll('.vb-role-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRole = btn.dataset.role;
        if (nextRole === state.role) return;
        const keepScroll = window.scrollY;
        state.role = nextRole;
        persistState();
        showToast(
          nextRole === 'photographer'
            ? '已切换为「特邀摄影师」视角：可直接接单并完善主页'
            : '已切换为「普通同学」视角：点击报名将引导加入团队'
        );
        renderSquare();
        requestAnimationFrame(() => window.scrollTo({ top: keepScroll, behavior: 'instant' }));
      });
    });

    const filterBtn = root.querySelector('#vb-open-filter-btn');
    if (filterBtn) {
      filterBtn.addEventListener('click', openFilterModal);
    }

    renderSquareContent();
  }

  function renderSquareContent() {
    const body = document.getElementById('vb-square-body');
    if (!body) return;

    syncRecruitmentTabCount();

    if (state.activeTab === 'recruitments') {
      renderRecruitmentsTab(body);
    } else {
      renderPhotographersTab(body);
    }
  }

  /* =========================================================
     7. 左侧 Tab：单排编辑级任务清单（参考 Linear / Read.cv）
     ========================================================= */
  function renderActiveFilterChips() {
    const labels = {
      campus: '校区',
      deptType: '发布方',
      rewardType: '报酬',
      status: '状态',
    };
    const entries = Object.entries(state.filters).filter(([, v]) => v !== '全部');
    if (!entries.length) return '';

    const chips = entries
      .map(
        ([key, val]) => `
        <span class="vb-active-chip">
          ${labels[key]}：${escapeHtml(val)}
          <button type="button" data-clear-key="${key}" aria-label="移除筛选">×</button>
        </span>`
      )
      .join('');

    return `
      <div class="vb-active-filters">
        ${chips}
        <button type="button" class="vb-clear-filters-btn" id="vb-reset-filters-inline">重置筛选</button>
      </div>
    `;
  }

  function formatShortSchedule(dateTime) {
    return String(dateTime || '').replace(/^\d{4}-/, '').replace('-', '/');
  }

  function shortCampusName(campus) {
    if (campus === '昌平校区') return '昌平';
    if (campus === '东校区') return '东区';
    if (campus === '西校区') return '西区';
    return campus || '校内';
  }

  function cleanLocation(campus, location) {
    const raw = String(location || '');
    return campus && raw.startsWith(campus) ? raw.slice(campus.length) : raw;
  }

  function buildRecruitmentRowHtml(item) {
    const { isSigned, remaining, isFull } = getRecruitmentStats(item);
    const cover = getRecruitmentCover(item);

    let statusHtml = '';
    if (isSigned) {
      statusHtml = '<span class="vb-task-status signed">已报名</span>';
    } else if (isFull) {
      statusHtml = '<span class="vb-task-status">已满员</span>';
    } else if (remaining === 1) {
      statusHtml = '<span class="vb-task-status urgent">仅剩 1 席</span>';
    }

    const quotaText = isFull ? `已满 ${item.neededCount} 人` : `缺 ${remaining} 席 / 招 ${item.neededCount} 人`;
    const btnText = isSigned ? '已报名 · 取消' : isFull ? '名额已满' : '我要报名';
    const gearTags = Array.isArray(item.gearTags) ? item.gearTags : [];
    const shotTags = Array.isArray(item.shotTags) ? item.shotTags : [];

    return `
      <article class="vb-task-row" data-rec-id="${escapeHtml(item.id)}" tabindex="0" role="button" aria-label="${escapeHtml(item.title)}">
        <div class="vb-task-top">
          <div class="vb-task-thumb ${cover ? '' : 'vb-img-fallback'}">
            ${cover ? `<img src="${escapeHtml(cover.thumbUrl)}" alt="${escapeHtml(item.title)}" loading="lazy">` : ''}
          </div>

          <div class="vb-task-main">
            <div class="vb-task-head-line">
              <div class="vb-task-org-cluster">
                <span class="vb-campus-tag" data-campus="${escapeHtml(item.campus)}">
                  <span class="vb-campus-dot" aria-hidden="true"></span>
                  <span>${escapeHtml(shortCampusName(item.campus))}</span>
                </span>
                <span class="vb-dept-text">${escapeHtml(item.department)}</span>
                ${statusHtml}
              </div>
              <span class="vb-reward-pill" data-reward="${escapeHtml(item.rewardType)}">${escapeHtml(item.rewardText)}</span>
            </div>

            <div class="vb-task-title-row">
              <h3 class="vb-task-title">${escapeHtml(item.title)}</h3>
            </div>

            <div class="vb-facts-row">
              <span class="vb-fact-item">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>${escapeHtml(formatShortSchedule(item.dateTime))} · ${escapeHtml(item.duration)}</span>
              </span>
              <span class="vb-fact-item">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                <span>${escapeHtml(cleanLocation(item.campus, item.location))}</span>
              </span>
              <span class="vb-fact-item ${remaining === 1 && !isFull ? 'urgent' : ''}">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                <span>${escapeHtml(quotaText)}</span>
              </span>
            </div>
          </div>
        </div>

        <div class="vb-tags-strip">
          ${gearTags.map((g) => `<span class="vb-gear-tag">${escapeHtml(g)}</span>`).join('')}
          ${gearTags.length && shotTags.length ? '<span class="vb-tag-sep" aria-hidden="true"></span>' : ''}
          ${shotTags.map((s) => `<span class="vb-shot-tag">${escapeHtml(s)}</span>`).join('')}
        </div>

        <div class="vb-task-bottom-bar">
          <p class="vb-task-summary">${escapeHtml(item.summary)}</p>
          <div class="vb-task-actions">
            <span class="vb-task-detail-hint">完整清单 →</span>
            <button type="button" class="vb-btn vb-btn-primary vb-task-row-btn ${isSigned ? 'signed' : ''}" data-row-signup="${escapeHtml(item.id)}" ${isFull ? 'disabled' : ''}>
              ${btnText}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardInteraction(row) {
    const signupBtn = row.querySelector('[data-row-signup]');
    if (signupBtn) {
      signupBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rec = state.recruitments.find((r) => r.id === signupBtn.dataset.rowSignup);
        if (!rec) return;
        if (state.role !== 'photographer') {
          showToast('仅供特邀摄影师报名');
          openStudentGateModal(rec);
          return;
        }
        togglePhotographerSignup(rec);
      });
    }

    const open = (e) => {
      if (e && e.target instanceof Element && e.target.closest('button')) return;
      openRecruitmentDrawer(row.dataset.recId);
    };
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target instanceof Element && e.target.closest('button')) return;
        e.preventDefault();
        open();
      }
    });
  }

  function updateRecruitmentCardDOM(recId) {
    const item = state.recruitments.find((r) => r.id === recId);
    if (!item) return;
    const oldRow = document.querySelector(`.vb-task-row[data-rec-id="${CSS.escape(recId)}"]`);
    if (!oldRow) return;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = buildRecruitmentRowHtml(item).trim();
    const newRow = wrapper.firstElementChild;
    if (newRow) {
      bindCardInteraction(newRow);
      oldRow.replaceWith(newRow);
    }
    syncRecruitmentTabCount();
  }

  let listObserver = null;

  function renderRecruitmentsTab(container) {
    if (listObserver) {
      listObserver.disconnect();
      listObserver = null;
    }

    const filtered = getFilteredRecruitments();
    const visibleItems = filtered.slice(0, state.visibleCount);

    let contentHtml = renderActiveFilterChips();

    if (!visibleItems.length) {
      contentHtml += `
        <div class="vb-empty-state">
          <p style="margin:0 0 14px;font-size:15px;">当前筛选条件下暂无匹配招募</p>
          <button type="button" class="vb-btn vb-btn-outline" id="vb-empty-reset-btn">重置全部筛选</button>
        </div>
      `;
      container.innerHTML = contentHtml;
      bindFilterChipEvents(container);
      const resetEmpty = container.querySelector('#vb-empty-reset-btn');
      if (resetEmpty) resetEmpty.addEventListener('click', resetAllFilters);
      return;
    }

    const rowsHtml = visibleItems.map(buildRecruitmentRowHtml).join('');
    const hasMore =
      state.visibleCount < filtered.length ||
      (getActiveFilterCount() === 0 && state.extraRound < 4);

    contentHtml += `
      <div class="vb-task-surface">
        <div class="vb-task-surface-head">
          <span>招募清单 · 描边为拍摄须知，浅标为拍摄重点</span>
          <span>点击行看详情</span>
        </div>
        <div class="vb-task-list">${rowsHtml}</div>
      </div>
      <div class="vb-load-more-wrap">
        ${
          hasMore
            ? `<button type="button" class="vb-btn vb-btn-outline" id="vb-load-more-btn">向下滑动加载更多招募</button>
               <div id="vb-scroll-sentinel" style="height:8px;"></div>`
            : `<span style="font-size:13px;color:var(--ink-500);">已展示全部匹配招募</span>`
        }
      </div>
    `;

    container.innerHTML = contentHtml;
    bindFilterChipEvents(container);
    container.querySelectorAll('.vb-task-row').forEach(bindCardInteraction);

    const loadMoreBtn = container.querySelector('#vb-load-more-btn');
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', appendMoreRecruitments);
    }

    const sentinel = container.querySelector('#vb-scroll-sentinel');
    if (sentinel && 'IntersectionObserver' in window) {
      listObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            appendMoreRecruitments();
          }
        },
        { rootMargin: '160px' }
      );
      listObserver.observe(sentinel);
    }
  }

  function bindFilterChipEvents(container) {
    container.querySelectorAll('[data-clear-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters[btn.dataset.clearKey] = '全部';
        state.visibleCount = 6;
        renderSquare();
      });
    });
    const resetInline = container.querySelector('#vb-reset-filters-inline');
    if (resetInline) resetInline.addEventListener('click', resetAllFilters);
  }

  function resetAllFilters() {
    state.filters = {
      campus: '全部',
      deptType: '全部',
      rewardType: '全部',
      status: '全部',
    };
    state.visibleCount = 6;
    renderSquare();
  }

  /* =========================================================
     8. 右侧 Tab：特邀摄影师名录（简略列表 + 细节主页抽屉）
     ========================================================= */
  function getPhotographerPortfolio(ph, limit = 6) {
    const list = [];
    const seenIds = new Set();

    (ph.customPhotos || []).forEach((item) => {
      list.push({
        thumbUrl: item.url,
        fullUrl: item.url,
        title: item.name || '个人自传作品',
        isCustom: true,
      });
    });

    (ph.photoIndices || []).forEach((idx) => {
      const photo = state.publicPhotos[idx];
      if (photo && !seenIds.has(photo.id)) {
        seenIds.add(photo.id);
        list.push({
          thumbUrl: photo.thumbUrl,
          fullUrl: photo.fullUrl,
          title: photo.title,
          isCustom: false,
        });
      }
    });

    // 若细节主页需展示更多代表作，自动从真实公开图库补充不重复作品
    if (list.length < limit && state.publicPhotos.length) {
      const startOffset = ((ph.photoIndices && ph.photoIndices[0]) || 0) + 6;
      for (let i = 0; i < state.publicPhotos.length && list.length < limit; i += 1) {
        const photo = state.publicPhotos[(startOffset + i) % state.publicPhotos.length];
        if (photo && !seenIds.has(photo.id)) {
          seenIds.add(photo.id);
          list.push({
            thumbUrl: photo.thumbUrl,
            fullUrl: photo.fullUrl,
            title: photo.title,
            isCustom: false,
          });
        }
      }
    }

    return list.slice(0, limit);
  }

  function splitGearItems(gearStr) {
    return String(gearStr || '')
      .split(/\s*[·•|]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function renderPhotographersTab(container) {
    const rowsHtml = state.photographers
      .map((ph) => {
        const previewList = getPhotographerPortfolio(ph, 3);
        const thumbsHtml = previewList.length
          ? previewList
              .map(
                (p, i) => `
              <div class="vb-ph-thumb" data-ph-id="${escapeHtml(ph.id)}" data-photo-idx="${i}" tabindex="0" role="button" aria-label="查看大图：${escapeHtml(p.title)}">
                <img src="${escapeHtml(p.thumbUrl)}" alt="${escapeHtml(p.title)}" loading="lazy">
                ${p.isCustom ? `<span class="vb-ph-thumb-tag">自传</span>` : ''}
              </div>`
              )
              .join('')
          : [0, 1, 2].map(() => `<div class="vb-ph-thumb vb-img-fallback"></div>`).join('');

        const isSelfEditable = ph.isCurrentUser && state.role === 'photographer';

        return `
          <article class="vb-ph-row ${isSelfEditable ? 'is-self' : ''}" data-ph-row-id="${escapeHtml(ph.id)}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(ph.name)} 的详细主页">
            <div class="vb-ph-row-main">
              <div class="vb-ph-head-line">
                <div class="vb-ph-id-cluster">
                  <span class="vb-ph-name">${escapeHtml(ph.name)}</span>
                  <span class="vb-ph-role-pill" data-role-label="${escapeHtml(ph.roleLabel)}">${escapeHtml(ph.roleLabel)}</span>
                  <span class="vb-ph-college-tag">${escapeHtml(ph.college)} · 学号 ${escapeHtml(ph.studentIdMasked)}</span>
                </div>
                ${
                  isSelfEditable
                    ? `<button type="button" class="vb-ph-edit-link" data-edit-self="1">编辑</button>`
                    : ''
                }
              </div>

              <p class="vb-ph-bio-short">${escapeHtml(ph.bio)}</p>

              <div class="vb-ph-meta-line">
                ${ph.specialties.map((s) => `<span class="vb-gear-tag">${escapeHtml(s)}</span>`).join('')}
                <span class="vb-ph-count-chip">已承接 ${ph.completedCount} 场</span>
              </div>
            </div>

            <div class="vb-ph-row-aside">
              <div class="vb-ph-mini-strip">${thumbsHtml}</div>
              <span class="vb-ph-open-hint">主页 →</span>
            </div>
          </article>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="vb-team-subbar">
        <p class="vb-team-note">实行「线上初审 + 线下复审/面试」双阶准入；点击任意成员查看完整主页、器材配置与作品集。</p>
        <div class="vb-team-actions">
          ${
            state.role === 'photographer'
              ? `<button type="button" class="vb-btn vb-btn-outline" id="vb-edit-profile-btn">完善我的主页信息</button>`
              : ''
          }
          <button type="button" class="vb-btn vb-btn-primary" id="vb-join-team-btn">申请加入特邀摄影师</button>
        </div>
      </div>

      <div class="vb-task-surface">
        <div class="vb-task-surface-head">
          <span>认证摄影师名录 · 点击行打开摄影师细节主页</span>
          <span>代表作预览</span>
        </div>
        <div class="vb-ph-list">${rowsHtml}</div>
      </div>
    `;

    container.querySelector('#vb-join-team-btn').addEventListener('click', () => {
      openApplyModal(null);
    });

    const editBtn = container.querySelector('#vb-edit-profile-btn');
    if (editBtn) {
      editBtn.addEventListener('click', openEditProfileModal);
    }

    container.querySelectorAll('[data-edit-self]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openEditProfileModal();
      });
    });

    container.querySelectorAll('.vb-ph-thumb[data-ph-id]').forEach((el) => {
      const openItem = (e) => {
        if (e) e.stopPropagation();
        const ph = state.photographers.find((p) => p.id === el.dataset.phId);
        if (!ph) return;
        const portfolio = getPhotographerPortfolio(ph, 3);
        const item = portfolio[Number(el.dataset.photoIdx)];
        if (item) {
          openLightbox(item.fullUrl, `${ph.name} · ${item.title}`);
        }
      };
      el.addEventListener('click', openItem);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openItem(e);
        }
      });
    });

    container.querySelectorAll('.vb-ph-row[data-ph-row-id]').forEach((row) => {
      const openProfile = (e) => {
        if (e && e.target instanceof Element && e.target.closest('.vb-ph-thumb, button')) return;
        openPhotographerDrawer(row.dataset.phRowId);
      };
      row.addEventListener('click', openProfile);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target instanceof Element && e.target.closest('.vb-ph-thumb, button')) return;
          e.preventDefault();
          openProfile(e);
        }
      });
    });
  }

  function openPhotographerDrawer(phId) {
    const ph = state.photographers.find((p) => p.id === phId);
    if (!ph) {
      showToast('未找到该摄影师主页信息');
      return;
    }

    closeAllOverlays();
    const portfolio = getPhotographerPortfolio(ph, 6);
    const heroPhoto = portfolio[0] || null;
    const gearItems = splitGearItems(ph.gear);
    const isSelfEditable = ph.isCurrentUser && state.role === 'photographer';

    const galleryHtml = portfolio.length
      ? portfolio
          .map(
            (p, idx) => `
            <div class="vb-ph-thumb" data-drawer-photo-idx="${idx}" tabindex="0" role="button" aria-label="查看大图：${escapeHtml(p.title)}">
              <img src="${escapeHtml(p.thumbUrl)}" alt="${escapeHtml(p.title)}" loading="lazy">
              ${p.isCustom ? `<span class="vb-ph-thumb-tag">自传</span>` : ''}
            </div>`
          )
          .join('')
      : '<div class="vb-ph-thumb vb-img-fallback"></div>';

    const footerHint = isSelfEditable
      ? '当前为您的认证主页'
      : '可通过发布活动招募定向协作';
    const footerBtnText = isSelfEditable
      ? '完善我的主页信息'
      : state.role === 'photographer'
        ? '查看招募广场'
        : '申请加入特邀摄影师';

    const backdrop = document.createElement('div');
    backdrop.className = 'vb-drawer-backdrop';
    backdrop.innerHTML = `
      <aside class="vb-drawer-panel" role="dialog" aria-modal="true" aria-label="${escapeHtml(ph.name)} 的摄影师主页">
        <div class="vb-drawer-scroll">
          <div class="vb-drawer-hero ${heroPhoto ? '' : 'vb-img-fallback'}">
            ${heroPhoto ? `<img src="${escapeHtml(heroPhoto.fullUrl)}" alt="${escapeHtml(ph.name)} 代表作">` : ''}
            <button type="button" class="vb-drawer-close" aria-label="关闭抽屉">×</button>
          </div>

          <div class="vb-drawer-content">
            <div class="vb-drawer-eyebrow">
              <span>视觉北化认证摄影师</span>
              <span class="vb-ph-role-pill" data-role-label="${escapeHtml(ph.roleLabel)}">${escapeHtml(ph.roleLabel)}</span>
            </div>

            <h2 class="vb-drawer-title">${escapeHtml(ph.name)}</h2>

            <div class="vb-spec-grid">
              <div class="vb-spec-cell">
                <div class="vb-spec-k">所属学院</div>
                <div class="vb-spec-v">${escapeHtml(ph.college)}</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">学号</div>
                <div class="vb-spec-v">${escapeHtml(ph.studentIdMasked)}</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">累计拍摄</div>
                <div class="vb-spec-v">${ph.completedCount} 场校内活动</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">擅长方向</div>
                <div class="vb-spec-v">${escapeHtml(ph.specialties.join(' / '))}</div>
              </div>
            </div>

            <div class="vb-drawer-section">
              <div class="vb-drawer-section-title">个人简介</div>
              <p class="vb-drawer-text">${escapeHtml(ph.bio)}</p>
            </div>

            <div class="vb-drawer-section">
              <div class="vb-drawer-section-title">主力器材配置</div>
              <div class="vb-drawer-gear-list">
                ${gearItems.map((g) => `<span class="vb-shot-tag">${escapeHtml(g)}</span>`).join('')}
              </div>
            </div>

            <div class="vb-drawer-section" style="margin-bottom:0;">
              <div class="vb-drawer-section-title">精选代表作（${portfolio.length} 张，点击放大）</div>
              <div class="vb-drawer-portfolio-grid">${galleryHtml}</div>
            </div>
          </div>
        </div>

        <div class="vb-drawer-footer">
          <span class="vb-drawer-hint">${escapeHtml(footerHint)}</span>
          <button type="button" class="vb-btn vb-btn-primary" id="vb-ph-drawer-action">${escapeHtml(footerBtnText)}</button>
        </div>
      </aside>
    `;

    bindBackdropSafeClose(backdrop, () => removeOverlay(backdrop));

    backdrop.querySelectorAll('[data-drawer-photo-idx]').forEach((el) => {
      const openItem = () => {
        const item = portfolio[Number(el.dataset.drawerPhotoIdx)];
        if (item) {
          openLightbox(item.fullUrl, `${ph.name} · ${item.title}`);
        }
      };
      el.addEventListener('click', openItem);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openItem();
        }
      });
    });

    backdrop.querySelector('#vb-ph-drawer-action').addEventListener('click', () => {
      removeOverlay(backdrop);
      if (isSelfEditable) {
        openEditProfileModal();
      } else if (state.role === 'photographer') {
        state.activeTab = 'recruitments';
        renderSquare();
      } else {
        openApplyModal(null);
      }
    });

    pushOverlay(backdrop);
  }

  /* =========================================================
     9. 右侧滑出式活动详情抽屉 + 报名状态闭环
     ========================================================= */
  function openStudentGateModal(rec) {
    closeAllOverlays();
    const backdrop = document.createElement('div');
    backdrop.className = 'vb-modal-backdrop';
    backdrop.innerHTML = `
      <div class="vb-modal-card vb-gate-card" role="dialog" aria-modal="true" aria-labelledby="vb-gate-title">
        <button type="button" class="vb-modal-close" aria-label="关闭">×</button>
        <div class="vb-gate-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
        </div>
        <h3 class="vb-gate-title" id="vb-gate-title">仅供特邀摄影师报名</h3>
        <p class="vb-gate-desc">
          「${escapeHtml(rec.title)}」为校内官方拍摄任务。为保障成片质量与交付规范，目前仅面向已认证的<strong>北化特邀摄影师</strong>开放报名接单。
        </p>
        <div class="vb-gate-meta">
          认证路径：线上提交作品初审 → 线下复审/面试 → 解锁全校官方拍摄任务与个人作品主页
        </div>
        <div class="vb-gate-footer">
          <button type="button" class="vb-btn vb-btn-ghost" id="vb-gate-cancel">取消</button>
          <button type="button" class="vb-btn vb-btn-primary" id="vb-gate-apply">申请成为特邀摄影师</button>
        </div>
      </div>
    `;

    bindBackdropSafeClose(backdrop, () => removeOverlay(backdrop));
    backdrop.querySelector('#vb-gate-cancel').addEventListener('click', () => removeOverlay(backdrop));
    backdrop.querySelector('#vb-gate-apply').addEventListener('click', () => {
      removeOverlay(backdrop);
      openApplyModal(rec);
    });
    pushOverlay(backdrop);
  }

  function togglePhotographerSignup(rec, drawerBackdrop = null) {
    const statsBefore = getRecruitmentStats(rec);
    if (state.signedIds.has(rec.id)) {
      state.signedIds.delete(rec.id);
      showToast(`已取消报名「${rec.title}」`);
    } else {
      if (statsBefore.isFull) {
        showToast('该活动名额已满');
        return;
      }
      state.signedIds.add(rec.id);
      showToast(`报名成功！请留意 ${rec.contact} 的对接消息`);
    }

    persistState();
    updateRecruitmentCardDOM(rec.id);

    if (state.filters.status === '招募中') {
      const statsAfter = getRecruitmentStats(rec);
      if (statsAfter.isFull) {
        if (drawerBackdrop) removeOverlay(drawerBackdrop);
        renderSquareContent();
        return;
      }
    }

    if (drawerBackdrop) {
      const statsAfter = getRecruitmentStats(rec);
      const hintEl = drawerBackdrop.querySelector('.vb-drawer-hint');
      const btnEl = drawerBackdrop.querySelector('#vb-drawer-apply-btn');
      if (hintEl) {
        hintEl.textContent = `特邀摄影师 · 招募进度 ${statsAfter.currentSigned}/${rec.neededCount} 人`;
      }
      if (btnEl) {
        btnEl.classList.toggle('signed', statsAfter.isSigned);
        btnEl.disabled = statsAfter.isFull;
        btnEl.textContent = statsAfter.isSigned ? '已报名 · 取消' : statsAfter.isFull ? '名额已满' : '我要报名';
      }
    }
  }

  function handleSignupInDrawer(rec, drawerBackdrop) {
    if (state.role !== 'photographer') {
      showToast('仅供特邀摄影师报名');
      removeOverlay(drawerBackdrop);
      openStudentGateModal(rec);
      return;
    }

    togglePhotographerSignup(rec, drawerBackdrop);
  }

  function openRecruitmentDrawer(recId) {
    const item = state.recruitments.find((r) => r.id === recId);
    if (!item) {
      showToast('未找到该招募活动信息');
      return;
    }

    closeAllOverlays();
    const cover = getRecruitmentCover(item);
    const { isSigned, currentSigned, isFull } = getRecruitmentStats(item);

    const hintText =
      state.role === 'photographer'
        ? `特邀摄影师 · 招募进度 ${currentSigned}/${item.neededCount} 人`
        : '普通同学视角 · 接单需先认证特邀摄影师';

    const deliverablesHtml = item.deliverables
      .map(
        (d, idx) => `
        <li class="vb-deliverable-item">
          <span class="vb-deliverable-num">${String(idx + 1).padStart(2, '0')}</span>
          <span>${escapeHtml(d)}</span>
        </li>`
      )
      .join('');

    const backdrop = document.createElement('div');
    backdrop.className = 'vb-drawer-backdrop';
    backdrop.innerHTML = `
      <aside class="vb-drawer-panel" role="dialog" aria-modal="true" aria-label="${escapeHtml(item.title)}">
        <div class="vb-drawer-scroll">
          <div class="vb-drawer-hero ${cover ? '' : 'vb-img-fallback'}">
            ${cover ? `<img src="${escapeHtml(cover.fullUrl)}" alt="${escapeHtml(item.title)}">` : ''}
            <button type="button" class="vb-drawer-close" aria-label="关闭抽屉">×</button>
          </div>

          <div class="vb-drawer-content">
            <div class="vb-drawer-eyebrow">
              <span>${escapeHtml(item.department)} · ${escapeHtml(item.campus)}</span>
              <span class="vb-reward-pill" data-reward="${escapeHtml(item.rewardType)}">${escapeHtml(item.rewardText)}</span>
            </div>

            <h2 class="vb-drawer-title">${escapeHtml(item.title)}</h2>

            <div class="vb-spec-grid">
              <div class="vb-spec-cell">
                <div class="vb-spec-k">拍摄时间</div>
                <div class="vb-spec-v">${escapeHtml(item.dateTime)}</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">预计时长</div>
                <div class="vb-spec-v">${escapeHtml(item.duration)}</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">拍摄地点</div>
                <div class="vb-spec-v">${escapeHtml(item.location)}</div>
              </div>
              <div class="vb-spec-cell">
                <div class="vb-spec-k">对接联系</div>
                <div class="vb-spec-v">${escapeHtml(item.contact)}</div>
              </div>
            </div>

            <div class="vb-drawer-section">
              <div class="vb-drawer-section-title">活动内容</div>
              <p class="vb-drawer-text">${escapeHtml(item.content)}</p>
            </div>

            <div class="vb-drawer-section">
              <div class="vb-drawer-section-title">需拍摄照片清单</div>
              <ul class="vb-deliverable-list">${deliverablesHtml}</ul>
            </div>

            <div class="vb-drawer-section" style="margin-bottom:0;">
              <div class="vb-drawer-section-title">拍摄要求与须知（需 ${item.neededCount} 人）</div>
              <p class="vb-drawer-text">${escapeHtml(item.requirements)}</p>
            </div>
          </div>
        </div>

        <div class="vb-drawer-footer">
          <span class="vb-drawer-hint">${escapeHtml(hintText)}</span>
          <button type="button" class="vb-btn vb-btn-primary ${isSigned ? 'signed' : ''}" id="vb-drawer-apply-btn" ${isFull ? 'disabled' : ''}>
            ${isSigned ? '已报名 · 取消' : isFull ? '名额已满' : '我要报名'}
          </button>
        </div>
      </aside>
    `;

    bindBackdropSafeClose(backdrop, () => removeOverlay(backdrop));
    backdrop.querySelector('#vb-drawer-apply-btn').addEventListener('click', () => {
      handleSignupInDrawer(item, backdrop);
    });

    pushOverlay(backdrop);
  }

  /* =========================================================
     10. 弹窗体系（筛选 / 入队两阶段表单 / 主页编辑 / 灯箱）
     ========================================================= */
  function createModal(html, { wide = false, onCleanup = null } = {}) {
    closeAllOverlays();
    const backdrop = document.createElement('div');
    backdrop.className = 'vb-modal-backdrop';
    backdrop.innerHTML = `
      <div class="vb-modal-card ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <button type="button" class="vb-modal-close" aria-label="关闭">×</button>
        ${html}
      </div>
    `;
    bindBackdropSafeClose(backdrop, () => removeOverlay(backdrop));
    pushOverlay(backdrop, onCleanup);
    return backdrop;
  }

  function openFilterModal() {
    const draft = { ...state.filters };
    const options = {
      campus: ['全部', '昌平校区', '东校区', '西校区'],
      deptType: ['全部', '校级部门', '学院', '学生社团'],
      rewardType: ['全部', '劳务费', '志愿时长', '综测加分'],
      status: ['全部', '招募中'],
    };
    const titles = {
      campus: '活动校区',
      deptType: '发布方类别',
      rewardType: '报酬类型',
      status: '招募状态',
    };

    const sectionsHtml = Object.keys(options)
      .map(
        (key) => `
      <div class="vb-filter-section">
        <div class="vb-filter-section-title">${titles[key]}</div>
        <div class="vb-chip-select" data-filter-group="${key}">
          ${options[key]
            .map(
              (opt) =>
                `<button type="button" class="vb-chip-option ${draft[key] === opt ? 'selected' : ''}" data-val="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`
            )
            .join('')}
        </div>
      </div>`
      )
      .join('');

    const modal = createModal(`
      <h3 class="vb-modal-title">筛选活动招募</h3>
      ${sectionsHtml}
      <div class="vb-modal-footer">
        <button type="button" class="vb-btn vb-btn-ghost" id="vb-filter-reset">重置条件</button>
        <button type="button" class="vb-btn vb-btn-primary" id="vb-filter-apply">应用筛选</button>
      </div>
    `);

    modal.querySelectorAll('.vb-chip-select').forEach((group) => {
      const key = group.dataset.filterGroup;
      group.querySelectorAll('.vb-chip-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          draft[key] = btn.dataset.val;
          group.querySelectorAll('.vb-chip-option').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
      });
    });

    modal.querySelector('#vb-filter-reset').addEventListener('click', () => {
      removeOverlay(modal);
      resetAllFilters();
    });

    modal.querySelector('#vb-filter-apply').addEventListener('click', () => {
      state.filters = { ...draft };
      state.visibleCount = 6;
      removeOverlay(modal);
      renderSquare();
    });
  }

  function validateUploadFile(file) {
    if (!file.type || !file.type.startsWith('image/')) {
      showToast(`「${file.name}」不是有效图片格式`);
      return false;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast(`「${file.name}」超过 15MB 限制`);
      return false;
    }
    return true;
  }

  function openApplyModal(fromRecruitment) {
    const selectedSpecs = new Set(['活动纪实', '校园风光']);
    const createdUrls = [];
    let submittedSuccess = false;

    const calloutHtml = fromRecruitment
      ? `<div class="vb-callout warn">
           「${escapeHtml(fromRecruitment.title)}」仅面向 <strong>北化特邀摄影师</strong> 开放接单。完成下方申请并通过审核后，即可接取全校带报酬/志愿时长拍摄任务。
         </div>`
      : `<div class="vb-callout">
           提交个人基础信息与代表作品（支持上传未录入图库的个人作品），通过两轮审核后即可解锁全校招募接单与个人主页展示权限。
         </div>`;

    const modal = createModal(
      `
      <h3 class="vb-modal-title">申请加入北化特邀摄影师</h3>
      ${calloutHtml}

      <div class="vb-stepper">
        <div class="vb-step-item active">
          <div class="vb-step-num">1</div>
          <div class="vb-step-text">线上提交</div>
          <div class="vb-step-sub">填写资料与作品</div>
        </div>
        <div class="vb-step-item">
          <div class="vb-step-num">2</div>
          <div class="vb-step-text">线上初审</div>
          <div class="vb-step-sub">作品与器材审核</div>
        </div>
        <div class="vb-step-item">
          <div class="vb-step-num">3</div>
          <div class="vb-step-text">线下复审/面试</div>
          <div class="vb-step-sub">具体形式后续通知</div>
        </div>
        <div class="vb-step-item">
          <div class="vb-step-num">4</div>
          <div class="vb-step-text">过审完善主页</div>
          <div class="vb-step-sub">补充作品并接单</div>
        </div>
      </div>

      <form id="vb-apply-form">
        <div class="vb-form-grid">
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-apply-name">姓名<span>*</span></label>
            <input id="vb-apply-name" class="vb-input" name="name" maxlength="20" required placeholder="例如：张明远" />
          </div>
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-apply-sid">学号<span>*</span></label>
            <input id="vb-apply-sid" class="vb-input" name="studentId" maxlength="16" required placeholder="例如：2025040123" />
          </div>
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-apply-college">所属学院<span>*</span></label>
            <select id="vb-apply-college" class="vb-select" name="college" required>
              <option value="">请选择学院</option>
              ${DATA.COLLEGES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-apply-gear">主力器材<span>*</span></label>
            <input id="vb-apply-gear" class="vb-input" name="gear" maxlength="80" required placeholder="机身 + 镜头，如：R6 II + 24-70 F2.8" />
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label">擅长题材（至少选 1 项）</label>
            <div class="vb-chip-select" id="vb-apply-specs">
              ${DATA.SPECIALTIES.map(
                (s) =>
                  `<button type="button" class="vb-chip-option ${selectedSpecs.has(s) ? 'selected' : ''}" data-spec="${escapeHtml(s)}">${escapeHtml(s)}</button>`
              ).join('')}
            </div>
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label" for="vb-apply-bio">个人简介与拍摄经历</label>
            <textarea id="vb-apply-bio" class="vb-textarea" name="bio" rows="2" maxlength="240" placeholder="简述过往校园拍摄、活动跟拍或修图经验…"></textarea>
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label">上传个人代表作（支持上传未录入图库的作品）</label>
            <label class="vb-upload-drop">
              <input type="file" id="vb-apply-file-input" accept="image/*" multiple />
              <div class="vb-upload-drop-title">+ 点击选择本地摄影作品（支持多张）</div>
              <div class="vb-upload-drop-sub">支持 JPG / PNG / WebP（单张 ≤ 15MB），用于线上初审展示</div>
            </label>
            <div class="vb-upload-previews" id="vb-apply-previews"></div>
          </div>
        </div>

        <div class="vb-modal-footer">
          <button type="button" class="vb-btn vb-btn-ghost" id="vb-apply-cancel">取消</button>
          <button type="submit" class="vb-btn vb-btn-primary">提交线上初审</button>
        </div>
      </form>
    `,
      {
        wide: true,
        onCleanup: () => {
          if (!submittedSuccess) {
            createdUrls.forEach((url) => URL.revokeObjectURL(url));
            state.applicationDraftPhotos = [];
          }
        },
      }
    );

    const previewsEl = modal.querySelector('#vb-apply-previews');
    function renderApplyPreviews() {
      previewsEl.innerHTML = state.applicationDraftPhotos
        .map(
          (p, idx) => `
          <div class="vb-upload-item">
            <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.name)}" />
            <button type="button" class="vb-upload-remove" data-remove-idx="${idx}" aria-label="删除">×</button>
          </div>`
        )
        .join('');
      previewsEl.querySelectorAll('.vb-upload-remove').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [removed] = state.applicationDraftPhotos.splice(Number(btn.dataset.removeIdx), 1);
          if (removed && removed.url.startsWith('blob:')) {
            URL.revokeObjectURL(removed.url);
          }
          renderApplyPreviews();
        });
      });
    }
    renderApplyPreviews();

    modal.querySelector('#vb-apply-file-input').addEventListener('change', (e) => {
      Array.from(e.target.files || []).forEach((f) => {
        if (!validateUploadFile(f)) return;
        const url = URL.createObjectURL(f);
        createdUrls.push(url);
        state.applicationDraftPhotos.push({ name: f.name, url });
      });
      renderApplyPreviews();
      e.target.value = '';
    });

    modal.querySelectorAll('#vb-apply-specs .vb-chip-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.spec;
        if (selectedSpecs.has(val)) {
          selectedSpecs.delete(val);
          btn.classList.remove('selected');
        } else {
          selectedSpecs.add(val);
          btn.classList.add('selected');
        }
      });
    });

    modal.querySelector('#vb-apply-cancel').addEventListener('click', () => removeOverlay(modal));

    modal.querySelector('#vb-apply-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get('name') || '').trim();
      const studentId = String(fd.get('studentId') || '').trim();
      const college = String(fd.get('college') || '').trim();
      const gear = String(fd.get('gear') || '').trim();
      const bio =
        String(fd.get('bio') || '').trim() ||
        '热爱校园纪实与风光摄影，期待用镜头记录北化点滴。';

      if (!name || !studentId || !college || !gear) {
        showToast('请完整填写姓名、学号、学院与主力器材');
        return;
      }
      if (!selectedSpecs.size) {
        showToast('请至少选择 1 项擅长题材');
        return;
      }

      submittedSuccess = true;
      const appData = {
        name,
        studentIdMasked:
          studentId.length > 6 ? `${studentId.slice(0, 6)}****` : `${studentId}****`,
        college,
        gear,
        bio,
        specialties: Array.from(selectedSpecs),
        photos: [...state.applicationDraftPhotos],
      };
      // 提交后清空草稿列表，避免二次打开残留
      state.applicationDraftPhotos = [];
      showApplicationSuccessModal(modal, appData);
    });
  }

  function showApplicationSuccessModal(modal, app) {
    modal.querySelector('.vb-modal-card').innerHTML = `
      <button type="button" class="vb-modal-close" aria-label="关闭">×</button>
      <h3 class="vb-modal-title">已提交至线上初审队列</h3>

      <div class="vb-stepper">
        <div class="vb-step-item done">
          <div class="vb-step-num">✓</div>
          <div class="vb-step-text">线上提交</div>
          <div class="vb-step-sub">已完成</div>
        </div>
        <div class="vb-step-item active">
          <div class="vb-step-num">2</div>
          <div class="vb-step-text">线上初审</div>
          <div class="vb-step-sub">审核中</div>
        </div>
        <div class="vb-step-item">
          <div class="vb-step-num">3</div>
          <div class="vb-step-text">线下复审/面试</div>
          <div class="vb-step-sub">初审后通知</div>
        </div>
        <div class="vb-step-item">
          <div class="vb-step-num">4</div>
          <div class="vb-step-text">过审完善主页</div>
          <div class="vb-step-sub">解锁接单</div>
        </div>
      </div>

      <div class="vb-callout">
        <div><strong>申请人：</strong>${escapeHtml(app.name)}（${escapeHtml(app.college)} · 学号 ${escapeHtml(app.studentIdMasked)}）</div>
        <div><strong>主力器材：</strong>${escapeHtml(app.gear)}</div>
        <div><strong>自传作品：</strong>${app.photos.length} 张</div>
        <div style="margin-top:6px;">管理员将在 2 个工作日内完成<strong>线上初审</strong>；初审通过后将通知参加<strong>线下复审/面试</strong>（具体形式及时间另行通知）。正式过审后，您可在「特邀摄影师」主页继续完善信息与作品集。</div>
      </div>

      <div class="vb-modal-footer">
        <button type="button" class="vb-btn vb-btn-ghost" id="vb-success-close">我知道了</button>
        <button type="button" class="vb-btn vb-btn-primary" id="vb-preview-approved">模拟过审</button>
      </div>
    `;

    modal.querySelector('#vb-success-close').addEventListener('click', () => {
      app.photos.forEach((p) => {
        if (p.url && p.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
      });
      removeOverlay(modal);
    });

    modal.querySelector('#vb-preview-approved').addEventListener('click', () => {
      const selfPh = state.photographers.find((p) => p.isCurrentUser);
      if (selfPh) {
        selfPh.name = app.name;
        selfPh.studentIdMasked = app.studentIdMasked;
        selfPh.college = app.college;
        selfPh.gear = app.gear;
        selfPh.bio = app.bio;
        if (app.specialties.length) selfPh.specialties = app.specialties;
        if (app.photos.length) {
          selfPh.customPhotos = [...app.photos, ...selfPh.customPhotos];
        }
      }
      state.role = 'photographer';
      persistState();
      removeOverlay(modal);
      showToast('已模拟通过复审，切换为「特邀摄影师」视角');
      renderSquare();
    });
  }

  function openEditProfileModal() {
    const selfPh = state.photographers.find((p) => p.isCurrentUser);
    if (!selfPh) {
      showToast('未找到当前摄影师主页');
      return;
    }

    const selectedSpecs = new Set(selfPh.specialties);
    const draftCustomPhotos = [...(selfPh.customPhotos || [])];
    const newCreatedUrls = [];
    const removedExistingUrls = [];
    let saved = false;

    const modal = createModal(
      `
      <h3 class="vb-modal-title">完善我的特邀摄影师主页</h3>
      <div class="vb-callout">
        您已通过认证。可随时更新个人简介、主力器材、擅长题材，或继续上传未被图库录入的个人代表作。
      </div>
      <form id="vb-edit-profile-form">
        <div class="vb-form-grid">
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-edit-name">姓名<span>*</span></label>
            <input id="vb-edit-name" class="vb-input" name="name" maxlength="20" value="${escapeHtml(selfPh.name)}" required />
          </div>
          <div class="vb-form-group">
            <label class="vb-form-label" for="vb-edit-college">所属学院</label>
            <select id="vb-edit-college" class="vb-select" name="college">
              ${DATA.COLLEGES.map(
                (c) =>
                  `<option value="${escapeHtml(c)}" ${c === selfPh.college ? 'selected' : ''}>${escapeHtml(c)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label" for="vb-edit-gear">主力器材<span>*</span></label>
            <input id="vb-edit-gear" class="vb-input" name="gear" maxlength="80" value="${escapeHtml(selfPh.gear)}" required />
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label">擅长题材（至少选 1 项）</label>
            <div class="vb-chip-select" id="vb-edit-specs">
              ${DATA.SPECIALTIES.map(
                (s) =>
                  `<button type="button" class="vb-chip-option ${selectedSpecs.has(s) ? 'selected' : ''}" data-spec="${escapeHtml(s)}">${escapeHtml(s)}</button>`
              ).join('')}
            </div>
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label" for="vb-edit-bio">个人简介</label>
            <textarea id="vb-edit-bio" class="vb-textarea" name="bio" rows="3" maxlength="240">${escapeHtml(selfPh.bio)}</textarea>
          </div>
          <div class="vb-form-group full">
            <label class="vb-form-label">上传更多个人代表作（将在你的摄影师名片优先展示）</label>
            <label class="vb-upload-drop">
              <input type="file" id="vb-edit-file-input" accept="image/*" multiple />
              <div class="vb-upload-drop-title">+ 添加新作品图片</div>
              <div class="vb-upload-drop-sub">支持 JPG / PNG / WebP（单张 ≤ 15MB），即时展示在名片画廊中</div>
            </label>
            <div class="vb-upload-previews" id="vb-edit-previews"></div>
          </div>
        </div>
        <div class="vb-modal-footer">
          <button type="button" class="vb-btn vb-btn-ghost" id="vb-edit-cancel">取消</button>
          <button type="submit" class="vb-btn vb-btn-primary">保存主页信息</button>
        </div>
      </form>
    `,
      {
        wide: true,
        onCleanup: () => {
          if (!saved) {
            newCreatedUrls.forEach((url) => URL.revokeObjectURL(url));
          } else {
            removedExistingUrls.forEach((url) => URL.revokeObjectURL(url));
          }
        },
      }
    );

    const previewsEl = modal.querySelector('#vb-edit-previews');
    function renderEditPreviews() {
      previewsEl.innerHTML = draftCustomPhotos
        .map(
          (p, idx) => `
          <div class="vb-upload-item">
            <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.name)}" />
            <button type="button" class="vb-upload-remove" data-remove-idx="${idx}" aria-label="删除">×</button>
          </div>`
        )
        .join('');
      previewsEl.querySelectorAll('.vb-upload-remove').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [removed] = draftCustomPhotos.splice(Number(btn.dataset.removeIdx), 1);
          if (removed && removed.url.startsWith('blob:')) {
            if (newCreatedUrls.includes(removed.url)) {
              URL.revokeObjectURL(removed.url);
            } else {
              removedExistingUrls.push(removed.url);
            }
          }
          renderEditPreviews();
        });
      });
    }
    renderEditPreviews();

    modal.querySelector('#vb-edit-file-input').addEventListener('change', (e) => {
      Array.from(e.target.files || []).forEach((f) => {
        if (!validateUploadFile(f)) return;
        const url = URL.createObjectURL(f);
        newCreatedUrls.push(url);
        draftCustomPhotos.push({ name: f.name, url });
      });
      renderEditPreviews();
      e.target.value = '';
    });

    modal.querySelectorAll('#vb-edit-specs .vb-chip-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.spec;
        if (selectedSpecs.has(val)) {
          selectedSpecs.delete(val);
          btn.classList.remove('selected');
        } else {
          selectedSpecs.add(val);
          btn.classList.add('selected');
        }
      });
    });

    modal.querySelector('#vb-edit-cancel').addEventListener('click', () => removeOverlay(modal));

    modal.querySelector('#vb-edit-profile-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get('name') || '').trim();
      const gear = String(fd.get('gear') || '').trim();
      const bio = String(fd.get('bio') || '').trim();

      if (!name || !gear) {
        showToast('姓名与主力器材不能为空');
        return;
      }
      if (!selectedSpecs.size) {
        showToast('请至少保留 1 项擅长题材');
        return;
      }

      saved = true;
      selfPh.name = name;
      selfPh.college = String(fd.get('college') || selfPh.college);
      selfPh.gear = gear;
      selfPh.bio = bio || selfPh.bio;
      selfPh.specialties = Array.from(selectedSpecs);
      selfPh.customPhotos = draftCustomPhotos;
      removeOverlay(modal);
      showToast('个人主页信息已保存并同步展示');
      renderSquare();
    });
  }

  function openLightbox(url, caption) {
    const box = document.createElement('div');
    box.className = 'vb-lightbox';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML = `
      <img src="${escapeHtml(url)}" alt="${escapeHtml(caption)}" />
      <div class="vb-lightbox-caption">${escapeHtml(caption)}（点击任意处或按 Esc 关闭）</div>
    `;
    box.addEventListener('click', () => removeOverlay(box));
    pushOverlay(box);
  }

  /* =========================================================
     11. 极简 Demo 浮标 & 全局键盘/路由监听
     ========================================================= */
  function updateDemoBadge() {
    let badge = document.getElementById('vb-demo-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'vb-demo-badge';
      badge.title = 'Visual BUCT 本地演示（点击隐藏）';
      badge.addEventListener('click', () => {
        badge.style.display = 'none';
      });
      document.body.appendChild(badge);
    }
    const routeLabel = state.squareActive ? '/square' : location.pathname;
    badge.innerHTML = `<span class="vb-dot"></span><span>Demo ${escapeHtml(routeLabel)}</span>`;
  }

  function wrapHistory() {
    ['pushState', 'replaceState'].forEach((method) => {
      const orig = history[method];
      history[method] = function (...args) {
        const ret = orig.apply(this, args);
        if (isInternalHistory) return ret;
        setTimeout(() => {
          ensureNavInjected();
          if (!window.__VB_STANDALONE__ && location.hash !== '#square' && state.squareActive) {
            closeSquare(false);
          }
          updateDemoBadge();
        }, 30);
        return ret;
      };
    });

    const handleUrlSync = () => {
      if (isInternalHistory) return;
      if (window.__VB_STANDALONE__ || location.hash === '#square') {
        openSquare(false);
      } else {
        closeSquare(false);
      }
      updateDemoBadge();
    };

    window.addEventListener('popstate', handleUrlSync);
    window.addEventListener('hashchange', handleUrlSync);
  }

  // 全局 Esc 关闭顶层浮层 & Tab Focus Trap
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || !overlayStack.length) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      popTopOverlay();
      return;
    }
    if (e.key === 'Tab') {
      const topEl = overlayStack[overlayStack.length - 1].el;
      const focusables = getFocusableElements(topEl);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !topEl.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !topEl.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  function init() {
    ensureNavInjected();
    updateDemoBadge();
    wrapHistory();
    loadPublicPhotos();

    let rafPending = false;
    const observer = new MutationObserver(() => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        const needNav =
          (document.querySelector('header.nav .nav-links') &&
            !document.querySelector('header.nav .vb-nav-square')) ||
          (document.querySelector('.mobile-menu-list') &&
            !document.querySelector('.mobile-menu-list .vb-mobile-square'));
        if (needNav) {
          ensureNavInjected();
        }
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });

    if (window.__VB_STANDALONE__ || location.hash === '#square') {
      openSquare(false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
