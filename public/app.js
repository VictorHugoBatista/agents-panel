/* agents-panel — Hosaka // Ono-Sendai Cyberspace 7 — cliente do painel */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Fonte bloco para o letreiro                                         */
  /* ------------------------------------------------------------------ */

  const GLYPHS = {
    A: [' ████ ', '█    █', '██████', '█    █', '█    █'],
    B: ['█████ ', '█    █', '█████ ', '█    █', '█████ '],
    C: [' ████ ', '█     ', '█     ', '█     ', ' ████ '],
    D: ['█████ ', '█    █', '█    █', '█    █', '█████ '],
    E: ['██████', '█     ', '█████ ', '█     ', '██████'],
    G: [' ████ ', '█     ', '█  ███', '█    █', ' ████ '],
    H: ['█    █', '█    █', '██████', '█    █', '█    █'],
    I: ['██████', '  ██  ', '  ██  ', '  ██  ', '██████'],
    L: ['█     ', '█     ', '█     ', '█     ', '██████'],
    M: ['█    █', '██  ██', '█ ██ █', '█    █', '█    █'],
    N: ['█    █', '██   █', '█ █  █', '█  █ █', '█    █'],
    O: ['██████', '█    █', '█    █', '█    █', '██████'],
    P: ['█████ ', '█    █', '█████ ', '█     ', '█     '],
    Q: ['██████', '█    █', '█    █', '█  █ █', '█████ '],
    R: ['█████ ', '█    █', '█████ ', '█  █  ', '█   █ '],
    S: ['██████', '█     ', '█████ ', '     █', '██████'],
    T: ['██████', '  ██  ', '  ██  ', '  ██  ', '  ██  '],
    U: ['█    █', '█    █', '█    █', '█    █', '██████'],
  };

  const BLANK_GLYPH = ['      ', '      ', '      ', '      ', '      '];

  function buildBannerText(lines) {
    const rows = [];
    lines.forEach((line, li) => {
      if (li > 0) rows.push('');
      const glyphs = [...line].map((ch) =>
        ch === ' ' ? BLANK_GLYPH : GLYPHS[ch] || GLYPHS[ch.toUpperCase()] || GLYPHS.D
      );
      for (let r = 0; r < 5; r += 1) {
        rows.push(glyphs.map((g) => g[r] || '      ').join(' ').replace(/\s+$/, ''));
      }
    });
    return rows.join('\n');
  }

  const BANNERS = {
    working: ['ROBOS TRABALHANDO'],
    waiting: ['AGUARDANDO ACAO'],
    quiet: ['ROBOS EM REPOUSO'],
  };

  /* ------------------------------------------------------------------ */
  /* Referências do DOM                                                  */
  /* ------------------------------------------------------------------ */

  const $ = (id) => document.getElementById(id);
  const el = {
    body: document.body,
    banner: $('banner'),
    bannerExtrude: $('banner-extrude'),
    bannerStage: $('banner-stage'),
    heroCode: $('hero-code'),
    heroSub: $('hero-sub'),
    heroSync: $('hero-sync'),
    sources: $('sources'),
    rosterCount: $('roster-count'),
    cards: $('cards'),
    empty: $('empty'),
    clockTime: $('clock-time'),
    clockDate: $('clock-date'),
    conn: $('conn'),
    offlineBar: $('offline-bar'),
    footMode: $('foot-mode'),
    fsBtn: $('fs-btn'),
    themeBtn: $('theme-btn'),
    limitOpencode: $('limit-opencode'),
    limitClaude: $('limit-claude'),
    sysCpuCard: $('sys-cpu-card'),
    sysCpuPct: $('sys-cpu-pct'),
    sysCpuFill: $('sys-cpu-fill'),
    sysCpuNote: $('sys-cpu-note'),
    sysCores: $('sys-cores'),
    sysMemCard: $('sys-mem-card'),
    sysMemPct: $('sys-mem-pct'),
    sysMemFill: $('sys-mem-fill'),
    sysMemNote: $('sys-mem-note'),
    sysSwap: $('sys-swap'),
    sysSwapFill: $('sys-swap-fill'),
    sysSwapPct: $('sys-swap-pct'),
    sysTemps: $('sys-temps'),
    sysMeta: $('sys-meta'),
    chartUse: $('chart-use'),
    chartTemp: $('chart-temp'),
    chartTempLegend: $('chart-temp-legend'),
    dockerCount: $('docker-count'),
    dockerSummary: $('docker-summary'),
    dockerRows: $('docker-rows'),
    dockerEmpty: $('docker-empty'),
    dockerEmptyMsg: $('docker-empty-msg'),
    dockerMeta: $('docker-meta'),
  };

  /* ------------------------------------------------------------------ */
  /* Estado local                                                        */
  /* ------------------------------------------------------------------ */

  let currentBannerKey = null;
  let cardsSignature = '';
  let limitsSignature = '';
  let lastData = null;
  let lastSuccessAt = 0;
  let firstLoadDone = false;

  const STALE_LIMIT_MS = 15 * 60 * 1000;

  /* ------------------------------------------------------------------ */
  /* Utilidades                                                          */
  /* ------------------------------------------------------------------ */

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${pad2(m)}m ${pad2(s)}s`;
    return `${pad2(m)}:${pad2(s)}`;
  }

  function formatAgo(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 5) return 'agora';
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}min`;
  }

  function compactAgo(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}min`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    return `${Math.floor(h / 24)}d`;
  }

  function formatTokens(n) {
    if (!n) return '';
    if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace('.', ',')}M tok`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace('.', ',')}k tok`;
    return `${n} tok`;
  }

  /* ------------------------------------------------------------------ */
  /* Relógio / timers                                                    */
  /* ------------------------------------------------------------------ */

  const WEEKDAYS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
  const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

  function updateClocks() {
    const now = new Date();
    el.clockTime.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    el.clockDate.textContent = `${WEEKDAYS[now.getDay()]} · ${pad2(now.getDate())} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;

    if (lastSuccessAt) {
      const age = Math.max(0, Math.floor((Date.now() - lastSuccessAt) / 1000));
      el.heroSync.textContent = `SYNC ${age}s`;
    }

    const timers = el.cards.querySelectorAll('.timer[data-start]');
    const nowMs = Date.now();
    timers.forEach((node) => {
      const start = Number(node.dataset.start) || nowMs;
      const completed = Number(node.dataset.completed) || 0;
      const state = node.dataset.state;
      if (state === 'done' && completed) {
        node.textContent = `há ${formatAgo(nowMs - completed)}`;
      } else {
        node.textContent = `T+${formatElapsed(nowMs - start)}`;
      }
    });

    const ages = document.querySelectorAll('.limit-age[data-read]');
    ages.forEach((node) => {
      const read = Number(node.dataset.read) || 0;
      if (!read) return;
      const age = Math.max(0, nowMs - read);
      node.textContent = `lido há ${formatAgo(age)}`;
      const stale = age > STALE_LIMIT_MS;
      node.classList.toggle('stale', stale);
      const group = node.closest('.limits-group');
      if (group) group.classList.toggle('stale', stale);
    });

    const winAges = document.querySelectorAll('.limit-win-age[data-read]');
    winAges.forEach((node) => {
      const read = Number(node.dataset.read) || 0;
      if (!read) return;
      const age = Math.max(0, nowMs - read);
      node.textContent = `há ${compactAgo(age)} ·`;
      const stale = age > STALE_LIMIT_MS;
      node.classList.toggle('fresh', !stale);
      const win = node.closest('.limit');
      if (win) win.classList.toggle('stale', stale);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Letreiro                                                            */
  /* ------------------------------------------------------------------ */

  function fitBanner() {
    if (!currentBannerKey) return;
    const rect = el.bannerStage.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    el.banner.style.fontSize = '100px';
    el.bannerExtrude.style.fontSize = '100px';
    const w = el.banner.offsetWidth || 1;
    const h = el.banner.offsetHeight || 1;
    const scale = Math.min((rect.width - 10) / w, (rect.height - 6) / h);
    const size = Math.max(8, 100 * scale);
    el.banner.style.fontSize = `${size.toFixed(2)}px`;
    el.bannerExtrude.style.fontSize = `${size.toFixed(2)}px`;
  }

  function applyBannerState(stateKey) {
    if (stateKey === currentBannerKey) return;
    currentBannerKey = stateKey;
    const text = buildBannerText(BANNERS[stateKey] || BANNERS.quiet);
    el.banner.textContent = text;
    el.bannerExtrude.textContent = text;
    el.body.dataset.state = stateKey;
    requestAnimationFrame(fitBanner);
  }

  /* ------------------------------------------------------------------ */
  /* Renderização dos dados                                              */
  /* ------------------------------------------------------------------ */

  const STATE_LABEL = {
    working: 'TRABALHANDO',
    waiting: 'AGUARDANDO VOCÊ',
    done: 'CONCLUÍDO',
  };

  function cardPrefix(s) {
    if (s.state === 'waiting') return '!';
    if (s.state === 'done') return s.actionKind === 'error' ? '✕' : '✓';
    return '▸';
  }

  function cardHtml(s) {
    const stateLabel = STATE_LABEL[s.state] || 'ATIVO';
    const kids = Array.isArray(s.children) ? s.children : [];
    const chips = [];
    if (s.model) {
      chips.push(`<span class="chip model" title="${esc(s.model)}">${esc(s.model)}</span>`);
    }
    if (s.tokens) {
      chips.push(`<span class="chip tokens">${esc(formatTokens(s.tokens))}</span>`);
    }
    if (s.subagents && !kids.length) {
      chips.push(
        `<span class="chip subagents">+${s.subagents} subagente${s.subagents > 1 ? 's' : ''}</span>`
      );
    }
    chips.push(
      `<span class="chip timer" data-start="${Number(s.startedAt) || 0}" data-completed="${
        Number(s.completedAt) || ''
      }" data-state="${esc(s.state)}">--</span>`
    );

    const project = s.project || '—';
    const dir = s.directory || '';
    const MAX_KIDS = 8;
    const shownKids = kids.slice(0, MAX_KIDS);
    const kidsHtml = kids.length
      ? `<div class="card-children">
          ${shownKids.map(childHtml).join('')}
          ${
            kids.length > MAX_KIDS
              ? `<div class="child-row more">+ ${kids.length - MAX_KIDS} subagente${
                  kids.length - MAX_KIDS > 1 ? 's' : ''
                } fora da lista</div>`
              : ''
          }
        </div>`
      : '';
    return `
      <article class="card ${esc(s.state)}" data-id="${esc(s.id)}">
        <div class="card-top">
          <span class="src-badge ${esc(s.source)}">${esc(s.sourceLabel || s.source)}</span>
          <span class="state-chip"><i></i>${stateLabel}</span>
        </div>
        <h2 class="card-title" title="${esc(s.title)}">${esc(s.title)}</h2>
        <div class="card-dir" title="${esc(dir)}"><b>${esc(project)}</b> // ${esc(dir)}</div>
        <div class="card-action">
          <span class="prompt">${cardPrefix(s)}</span>
          <span class="action-text">${esc(s.action || '…')}</span>
        </div>
        ${kidsHtml}
        <div class="card-meta">${chips.join('')}</div>
      </article>`;
  }

  function childHtml(c) {
    const label = c.state === 'waiting' ? 'AGUARDANDO' : c.state === 'done' ? 'OK' : 'ATIVO';
    return `
      <div class="child-row ${esc(c.state)}" title="${esc(c.action || '')}">
        <span class="child-prefix">${cardPrefix(c)}</span>
        <span class="child-title">${esc(c.title)}</span>
        ${c.model ? `<span class="child-model">${esc(c.model)}</span>` : ''}
        <span class="child-state">${label}</span>
        ${
          c.startedAt
            ? `<span
              class="child-timer timer"
              data-start="${Number(c.startedAt) || 0}"
              data-completed="${Number(c.completedAt) || ''}"
              data-state="${esc(c.state)}"
            >--</span>`
            : ''
        }
      </div>`;
  }

  function renderCards(data) {
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const sig = JSON.stringify(
      sessions.map((s) => [
        s.id,
        s.state,
        s.title,
        s.action,
        s.actionKind,
        s.model,
        s.subagents,
        s.startedAt,
        s.completedAt,
        s.project,
        s.directory,
        s.sourceLabel,
        s.tokens,
        (Array.isArray(s.children) ? s.children : [])
          .map((c) => [c.id, c.state, c.title, c.action].join('|'))
          .join(','),
      ])
    );
    if (sig === cardsSignature) return;
    cardsSignature = sig;

    if (!sessions.length) {
      el.cards.innerHTML = '';
      el.cards.hidden = true;
      el.empty.hidden = false;
      return;
    }
    el.empty.hidden = true;
    el.cards.hidden = false;
    el.cards.innerHTML = sessions.map(cardHtml).join('');
    updateClocks();
  }

  function renderSources(sources) {
    const list = Array.isArray(sources) ? sources : [];
    el.sources.innerHTML = list
      .map(
        (src) =>
          `<span class="pill ${src.ok ? '' : 'offline'}" title="${esc(
            src.ok ? 'fonte conectada' : src.error || 'indisponível'
          )}"><i></i>${esc(String(src.label || src.id).toUpperCase())}</span>`
      )
      .join('');
  }

  /* ------------------------------------------------------------------ */
  /* Limites de uso                                                      */
  /* ------------------------------------------------------------------ */

  function limitLevel(w) {
    const pct = Number(w.percent) || 0;
    if (w.limited || pct >= 100) return 'critical';
    if (pct >= 90) return 'danger';
    if (pct >= 70) return 'warn';
    return 'ok';
  }

  function formatReset(ms) {
    if (!ms) return 'sem reset';
    const d = new Date(Number(ms));
    if (Number.isNaN(d.getTime())) return 'sem reset';
    const now = new Date();
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return `reset ${time}`;
    return `reset ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${time}`;
  }

  function limitWindowHtml(w, source) {
    const raw = Number(w.percent) || 0;
    const width = Math.max(0, Math.min(100, raw));
    const pctLabel = w.limited ? 'LIMITE ATINGIDO' : `${Math.round(raw)}%`;
    const level = limitLevel(w);
    const readAge =
      source === 'claude' && w.updatedAt
        ? `<span class="limit-win-age fresh" data-read="${Number(w.updatedAt) || 0}"></span> `
        : '';
    return `
      <div class="limit lvl-${level}" title="${esc(w.label)}: ${esc(pctLabel)}${w.updatedAt ? ` · leitura ${esc(new Date(Number(w.updatedAt)).toLocaleString('pt-BR'))}` : ''}">
        <div class="limit-row">
          <span class="limit-name">${esc(w.label)}</span>
          <span class="limit-pct">${esc(pctLabel)}</span>
        </div>
        <div class="limit-track"><span class="limit-fill" style="width:${width}%"></span></div>
        <div class="limit-reset">${readAge}<span class="limit-reset-txt">${esc(formatReset(w.resetsAt))}</span></div>
      </div>`;
  }

  function limitGroupInner(source, data) {
    const sourceLabel = source === 'opencode' ? 'OPENCODE' : 'CLAUDE CODE';
    const ok = Boolean(data && data.ok);
    let right = '';
    if (source === 'opencode') {
      if (ok) {
        const ws = data.workspace ? ` · ${data.workspace}` : '';
        right = `<span class="limit-fresh" title="percentuais retornados pela API local do OpenCode">tempo real${esc(ws)}</span>`;
      } else {
        right = `<span class="limit-age stale">indisponível</span>`;
      }
    } else if (ok && data.updatedAt) {
      right = `<span class="limit-age" data-read="${Number(data.updatedAt) || 0}">lido há --</span>`;
    } else {
      right = `<span class="limit-age stale">sem leitura</span>`;
    }

    let body;
    if (ok && Array.isArray(data.windows) && data.windows.length) {
      body = `<div class="limit-windows">${data.windows.map((w) => limitWindowHtml(w, source)).join('')}</div>`;
    } else {
      const msg = esc(data?.error || 'sem dados locais');
      const hint =
        source === 'claude'
          ? 'rode uma sessão Claude para atualizar'
          : 'verifique o serviço do OpenCode';
      body = `<div class="limit-empty"><span class="warn">${msg}</span> — ${hint}</div>`;
    }

    return `
      <div class="limits-group-head">
        <span class="limit-source ${source}">${sourceLabel}</span>
        ${right}
      </div>
      ${body}`;
  }

  function renderLimits(limits) {
    const safe = limits && typeof limits === 'object' ? limits : {};
    const opencode = safe.opencode || { ok: false, error: 'sem dados' };
    const claude = safe.claude || { ok: false, error: 'sem leitura local do Claude' };
    const sig = JSON.stringify([opencode, claude]);
    if (sig === limitsSignature) return;
    limitsSignature = sig;

    const apply = (node, source, data) => {
      if (!node) return;
      const stale =
        source === 'claude' &&
        data &&
        data.ok &&
        data.updatedAt &&
        Date.now() - Number(data.updatedAt) > STALE_LIMIT_MS;
      node.classList.toggle('stale', Boolean(stale));
      node.innerHTML = limitGroupInner(source, data);
    };
    apply(el.limitOpencode, 'opencode', opencode);
    apply(el.limitClaude, 'claude', claude);
    updateClocks();
  }

  function renderState(data) {
    lastData = data;
    const counts = data.counts || { working: 0, waiting: 0, done: 0 };
    const bannerState = data.bannerState || 'quiet';

    applyBannerState(bannerState);
    document.title =
      bannerState === 'waiting'
        ? '⚠ AGUARDANDO ACAO // HOSAKA'
        : bannerState === 'working'
        ? 'ROBOS TRABALHANDO // HOSAKA'
        : 'ROBOS EM REPOUSO // HOSAKA';

    renderSources(data.sources);
    renderLimits(data.limits);
    renderCards(data);
    el.rosterCount.textContent = pad2((data.sessions || []).length);

    const w = counts.working || 0;
    const wt = counts.waiting || 0;
    const d = counts.done || 0;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

    let sub;
    if (bannerState === 'waiting') {
      if (w > 0) {
        sub = `${plural(wt, 'agente parado', 'agentes parados')} precisando de você // ${plural(
          w,
          'outro ainda trabalhando',
          'outros ainda trabalhando'
        )}`;
      } else {
        sub = `${plural(wt, 'agente parado', 'agentes parados')} precisando de você agora`;
      }
    } else if (bannerState === 'working') {
      sub = `${plural(w, 'agente em execução', 'agentes em execução')} // operação em andamento`;
    } else {
      sub = 'nenhum agente ativo // painel em escuta';
    }
    el.heroSub.textContent = sub;

    el.heroCode.textContent = `// ${data.host || 'local'} · ${w} em execução · ${wt} aguardando você · ${d} concluído${
      d === 1 ? '' : 's'
    } recente${d === 1 ? '' : 's'}`;

    el.footMode.textContent =
      bannerState === 'waiting'
        ? 'ALERTA ATIVO'
        : bannerState === 'working'
        ? 'OPERAÇÃO ATIVA'
        : 'ESCUTA ATIVA';

    updateClocks();
  }

  /* ------------------------------------------------------------------ */
  /* Abas                                                                */
  /* ------------------------------------------------------------------ */

  let activeTab = null;

  function setTab(name) {
    if (name === activeTab) return;
    activeTab = name;
    document.querySelectorAll('[data-tab]').forEach((node) => {
      if (node.classList.contains('tab-btn')) {
        const on = node.dataset.tab === name;
        node.classList.toggle('active', on);
        node.setAttribute('aria-selected', String(on));
      } else {
        node.hidden = node.dataset.tab !== name;
      }
    });
    try {
      localStorage.setItem('agents-panel-tab', name);
    } catch {
      /* sem persistencia */
    }
    if (name === 'sys') {
      fetchSys();
      requestAnimationFrame(drawSysCharts);
    }
    if (name === 'docker') {
      fetchDocker();
    }
    // o letreiro pode ter ficado invisivel e volta com retangulo valido
    requestAnimationFrame(fitBanner);
  }

  $('tab-agents').addEventListener('click', () => setTab('agents'));
  $('tab-sys').addEventListener('click', () => setTab('sys'));
  $('tab-docker').addEventListener('click', () => setTab('docker'));

  const TAB_CYCLE = ['agents', 'sys', 'docker'];
  function nextTab() {
    const i = TAB_CYCLE.indexOf(activeTab);
    return TAB_CYCLE[(i + 1) % TAB_CYCLE.length];
  }

  /* ------------------------------------------------------------------ */
  /* Monitor do sistema                                                  */
  /* ------------------------------------------------------------------ */

  function sysLevel(pct) {
    if (pct >= 95) return 'critical';
    if (pct >= 90) return 'danger';
    if (pct >= 75) return 'warn';
    return 'ok';
  }

  function tempLevel(c) {
    if (c >= 95) return 'critical';
    if (c >= 85) return 'danger';
    if (c >= 70) return 'warn';
    return 'ok';
  }

  function tempLabel(t) {
    const chip = String(t.chip || '').toLowerCase();
    if (t.kind === 'cpu') return 'CPU';
    if (t.kind === 'nvme') return /^nvme \d+$/i.test(t.label || '') ? t.label.toUpperCase() : 'NVMe';
    if (t.kind === 'board') return 'PLACA';
    if (t.kind === 'gpu') return 'GPU';
    if (/iwl|wifi|wlan/.test(chip)) return 'WIFI';
    return String(t.label || chip).toUpperCase().slice(0, 10);
  }

  function formatGiB(bytes) {
    return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GiB`;
  }

  function renderSys(data) {
    const cpu = data.cpu || {};
    const cores = Array.isArray(cpu.coresPercent) ? cpu.coresPercent : [];

    if (Number.isFinite(cpu.usagePercent)) {
      const level = sysLevel(cpu.usagePercent);
      el.sysCpuCard.className = `sys-card lvl-${level}`;
      el.sysCpuPct.textContent = `${Math.round(cpu.usagePercent)}%`;
      el.sysCpuFill.style.width = `${Math.max(0, Math.min(100, cpu.usagePercent))}%`;
    } else {
      el.sysCpuPct.textContent = '--%';
      el.sysCpuFill.style.width = '0%';
    }

    // barrinhas por nucleo: reconstrui so se mudou a contagem
    if (el.sysCores.childElementCount !== cores.length) {
      el.sysCores.innerHTML = cores
        .map(() => '<span class="core-track"><i></i></span>')
        .join('');
    }
    const coreBars = el.sysCores.children;
    cores.forEach((pct, i) => {
      const bar = coreBars[i] && coreBars[i].firstElementChild;
      if (!bar) return;
      if (Number.isFinite(pct)) {
        bar.style.height = `${Math.max(2, Math.min(100, pct))}%`;
        bar.dataset.lvl = sysLevel(pct);
      } else {
        bar.style.height = '0%';
      }
    });
    el.sysCpuNote.textContent = cores.length ? `${cores.length} núcleos` : 'sem leitura';

    const mem = data.memory;
    if (mem && Number.isFinite(mem.usedPercent)) {
      const level = sysLevel(mem.usedPercent);
      el.sysMemCard.className = `sys-card lvl-${level}`;
      el.sysMemPct.textContent = `${Math.round(mem.usedPercent)}%`;
      el.sysMemFill.style.width = `${Math.max(0, Math.min(100, mem.usedPercent))}%`;
      el.sysMemNote.textContent = `${formatGiB(mem.usedBytes || 0)} / ${formatGiB(mem.totalBytes || 0)}`;
      if (Number.isFinite(mem.swapUsedPercent)) {
        el.sysSwap.hidden = false;
        el.sysSwapFill.style.width = `${Math.max(0, Math.min(100, mem.swapUsedPercent))}%`;
        el.sysSwapPct.textContent = `${Math.round(mem.swapUsedPercent)}%`;
      } else {
        el.sysSwap.hidden = true;
      }
    } else {
      el.sysMemPct.textContent = '--%';
      el.sysMemFill.style.width = '0%';
      el.sysMemNote.textContent = 'sem leitura';
      el.sysSwap.hidden = true;
    }

    const temps = Array.isArray(data.temps) ? data.temps : [];
    el.sysTemps.innerHTML = temps.length
      ? temps
          .map(
            (t) =>
              `<span class="temp-chip lvl-${tempLevel(t.celsius)}" title="${esc(t.chip)} · ${esc(
                t.label
              )}">${esc(tempLabel(t))}<b>${Math.round(t.celsius)}°C</b></span>`
          )
          .join('')
      : '<span class="sys-empty-note">nenhum sensor de temperatura encontrado</span>';

    const load = Array.isArray(data.load) && data.load.every(Number.isFinite) ? data.load : null;
    const time = new Date(data.generatedAt || Date.now()).toLocaleTimeString('pt-BR');
    el.sysMeta.textContent = `carga ${load ? load.map((n) => n.toFixed(2)).join(' · ') : '--'} // ${
      data.host || 'local'
    } // leitura ${time}`;

    recordSample(data) && drawSysCharts();
  }

  /* ------------------------------------------------------------------ */
  /* Gráficos da última hora (só na memória da página)                   */
  /* ------------------------------------------------------------------ */

  const SAMPLE_MS = 120 * 1000;
  const HISTORY_MS = 60 * 60 * 1000;
  const TEMP_COLORS = ['#00f0ff', '#ff2bd6', '#52ffb8', '#ffb000', '#ff5c1a', '#ff3b5c', '#8bfbff', '#e9fdff'];
  const chartColors = () =>
    document.documentElement.dataset.theme === 'light'
      ? { grid: 'rgba(90, 118, 132, 0.45)', label: '#335666' }
      : { grid: 'rgba(115, 151, 170, 0.32)', label: 'rgba(159, 198, 214, 0.9)' };

  const sysHistory = [];
  let lastSampleAt = 0;
  let sampling = false;

  function recordSample(data) {
    const now = Date.now();
    if (now - lastSampleAt < SAMPLE_MS / 2) return false; // o poll de 2s da aba nao duplica amostra
    lastSampleAt = now;
    const cpu = data.cpu || {};
    const mem = data.memory || {};
    sysHistory.push({
      t: now,
      cpu: Number.isFinite(cpu.usagePercent) ? cpu.usagePercent : null,
      mem: mem && Number.isFinite(mem.usedPercent) ? mem.usedPercent : null,
      temps: (Array.isArray(data.temps) ? data.temps : []).map((t) => ({
        label: tempLabel(t),
        c: t.celsius,
      })),
    });
    while (sysHistory.length && sysHistory[0].t < now - HISTORY_MS) sysHistory.shift();
    return true;
  }

  async function sampleSys() {
    if (sampling) return;
    sampling = true;
    try {
      const res = await fetch('/api/sys', { cache: 'no-store' });
      if (res.ok) {
        recordSample(await res.json());
        drawSysCharts();
      }
    } catch {
      /* sem amostra agora; a proxima tentativa vem no proximo ciclo */
    } finally {
      sampling = false;
    }
  }
  setInterval(sampleSys, SAMPLE_MS);
  sampleSys();

  function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (!cssW || !cssH) return null;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    return { ctx, w: cssW, h: cssH };
  }

  function chartFrame(ctx, w, h, padL, padR, padT, padB, start, now) {
    const pw = w - padL - padR;
    const ph = h - padT - padB;
    const x = (t) => padL + ((t - start) / Math.max(1, now - start)) * pw;
    const colors = chartColors();
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = colors.label;
    ctx.font = '9px ui-monospace, monospace';
    return { pw, ph, x };
  }

  function timeLabels(ctx, h, padL, pw, ageStartMin) {
    const fmt = (min) => (min < 1 ? 'agora' : `-${Math.round(min)}min`);
    ctx.fillStyle = chartColors().label;
    ctx.textAlign = 'center';
    ctx.fillText(fmt(ageStartMin), padL, h - 5);
    ctx.fillText(fmt(ageStartMin / 2), padL + pw / 2, h - 5);
    ctx.fillText('agora', padL + pw, h - 5);
  }

  function drawSysCharts() {
    if (activeTab !== 'sys') return;
    drawUseChart();
    drawTempChart();
  }

  function drawUseChart() {
    const setup = setupCanvas(el.chartUse);
    if (!setup) return;
    const { ctx, w, h } = setup;
    const padL = 34;
    const padR = 8;
    const padT = 10;
    const padB = 18;
    const now = Date.now();
    const oldest = sysHistory.length ? sysHistory[0].t : now - SAMPLE_MS;
    const start = now - oldest >= HISTORY_MS ? now - HISTORY_MS : oldest;
    const { pw, ph, x } = chartFrame(ctx, w, h, padL, padR, padT, padB, start, now);
    const y = (pct) => padT + (1 - Math.max(0, Math.min(100, pct)) / 100) * ph;

    for (const pct of [0, 25, 50, 75, 100]) {
      const yy = Math.round(y(pct)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(w - padR, yy);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(`${pct}`, padL - 4, yy + 3);
    }
    timeLabels(ctx, h, padL, pw, (now - start) / 60000);

    for (const { color, get } of [
      { color: '#00f0ff', get: (s) => s.cpu },
      { color: '#ff2bd6', get: (s) => s.mem },
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let pen = false;
      for (const s of sysHistory) {
        const v = get(s);
        if (v == null) {
          pen = false;
          continue;
        }
        if (!pen) {
          ctx.moveTo(x(s.t), y(v));
          pen = true;
        } else {
          ctx.lineTo(x(s.t), y(v));
        }
      }
      ctx.stroke();
    }
  }

  function drawTempChart() {
    const setup = setupCanvas(el.chartTemp);
    if (!setup) return;
    const { ctx, w, h } = setup;
    const padL = 34;
    const padR = 8;
    const padT = 10;
    const padB = 18;
    const now = Date.now();
    const oldest = sysHistory.length ? sysHistory[0].t : now - SAMPLE_MS;
    const start = now - oldest >= HISTORY_MS ? now - HISTORY_MS : oldest;
    const { pw, ph, x } = chartFrame(ctx, w, h, padL, padR, padT, padB, start, now);

    // series na ordem em que os sensores apareceram; cor fixa por posicao
    const series = [];
    const seen = new Set();
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of sysHistory) {
      for (const t of s.temps || []) {
        if (!seen.has(t.label)) {
          seen.add(t.label);
          series.push({ label: t.label, color: TEMP_COLORS[series.length % TEMP_COLORS.length] });
        }
        if (Number.isFinite(t.c)) {
          lo = Math.min(lo, t.c);
          hi = Math.max(hi, t.c);
        }
      }
    }
    if (!Number.isFinite(lo)) {
      lo = 40;
      hi = 80;
    }
    lo = Math.max(0, Math.floor((lo - 5) / 10) * 10);
    hi = Math.min(125, Math.ceil((hi + 5) / 10) * 10);
    el.chartTempLegend.innerHTML = series
      .map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`)
      .join('');

    const y = (c) => padT + (1 - (c - lo) / (hi - lo)) * ph;
    for (let i = 0; i <= 4; i += 1) {
      const v = lo + ((hi - lo) * i) / 4;
      const yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = chartColors().grid;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(w - padR, yy);
      ctx.stroke();
      ctx.fillStyle = chartColors().label;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(v)}°`, padL - 4, yy + 3);
    }
    timeLabels(ctx, h, padL, pw, (now - start) / 60000);

    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let pen = false;
      for (const sample of sysHistory) {
        const point = (sample.temps || []).find((t) => t.label === s.label);
        if (!point || !Number.isFinite(point.c)) {
          pen = false;
          continue;
        }
        if (!pen) {
          ctx.moveTo(x(sample.t), y(point.c));
          pen = true;
        } else {
          ctx.lineTo(x(sample.t), y(point.c));
        }
      }
      ctx.stroke();
    }
  }

  let fetchingSys = false;
  let sysTimer = null;
  async function fetchSys() {
    if (activeTab !== 'sys' || fetchingSys) return;
    fetchingSys = true;
    try {
      const res = await fetch('/api/sys', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      renderSys(await res.json());
    } catch {
      el.sysMeta.textContent = 'LINK COM O SERVIDOR PERDIDO — TENTANDO RECONECTAR';
    } finally {
      fetchingSys = false;
      clearTimeout(sysTimer);
      sysTimer = setTimeout(fetchSys, 2000);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Docker (aba CONTAINERS) — somente visualizacao                      */
  /* ------------------------------------------------------------------ */

  function dockerLevel(pct) {
    if (pct >= 95) return 'critical';
    if (pct >= 90) return 'danger';
    if (pct >= 75) return 'warn';
    if (pct > 0) return 'ok';
    return 'idle';
  }

  function dockerStateLabel(state) {
    const labels = {
      running: 'RUN',
      paused: 'PAUSA',
      restarting: 'RESTART',
      created: 'CRIADO',
      exited: 'SAIU',
      dead: 'MORTO',
    };
    return labels[state] || String(state || '--').toUpperCase();
  }

  function dockerRowHtml(c) {
    const running = c.state === 'running';
    const memPct = Number.parseFloat(c.memPerc || '');
    const memLevel = running && Number.isFinite(memPct) ? dockerLevel(memPct) : 'idle';
    const memText = running
      ? `${c.memUsed || '--'}${c.memPerc ? ` · ${c.memPerc}` : ''}`
      : '--';
    const title = [
      c.name,
      `imagem: ${c.image}`,
      `estado: ${c.state}${c.health ? ` (${c.health})` : ''}`,
      c.status,
      running && c.cpuPerc ? `cpu: ${c.cpuPerc}` : '',
      c.project ? `compose: ${c.project}${c.service ? ` · ${c.service}` : ''}` : '',
      c.ports ? `portas: ${c.ports}` : '',
      `disco: ${c.sizeRw || '--'} + virtual ${c.sizeRootFs || '--'}`,
    ]
      .filter(Boolean)
      .join('\n');
    return `
      <div class="docker-row ${esc(c.state)}" title="${esc(title)}">
        <span class="d-dot"></span>
        <span class="d-name">${esc(c.name)}</span>
        <span class="d-image" title="${esc(c.image)}">${esc(c.image || '--')}</span>
        <span class="d-state-chip st-${esc(c.state)}">${esc(dockerStateLabel(c.state))}</span>
        <span class="d-status">${esc(running ? c.status : '')}</span>
        <span class="d-mem-track"><i data-lvl="${memLevel}" style="width:${
          running && Number.isFinite(memPct) ? Math.max(0, Math.min(100, memPct)) : 0
        }%"></i></span>
        <span class="d-mem">${esc(memText)}</span>
        <span class="d-disk" title="camada gravável + imagem (virtual)">rw ${esc(c.sizeRw || '--')} <span class="dim">+${esc(
          c.sizeRootFs || '--'
        )}</span></span>
      </div>`;
  }

  function dockerSignature(data) {
    return JSON.stringify([data.ok, data.error, data.containers, data.summary]);
  }

  let dockerSignature_ = '';
  let dockerLastData = null;

  function renderDocker(data) {
    dockerLastData = data;
    const containers = Array.isArray(data.containers) ? data.containers : [];
    const running = containers.filter((c) => c.state === 'running').length;

    if (!data.ok) {
      el.dockerRows.innerHTML = '';
      el.dockerSummary.innerHTML = '';
      dockerSignature_ = dockerSignature(data);
      el.dockerEmpty.hidden = false;
      el.dockerEmptyMsg.textContent = data.error || 'sem leitura';
      el.dockerMeta.textContent = 'docker indisponível // o restante do painel segue funcionando';
      return;
    }

    const sig = dockerSignature(data);
    if (sig === dockerSignature_ && el.dockerRows.childElementCount) return;
    dockerSignature_ = sig;

    el.dockerEmpty.hidden = true;
    const s = data.summary && typeof data.summary === 'object' ? data.summary : {};
    const chip = (label, entry) =>
      entry
        ? `<span class="docker-sum-chip" title="${esc(label)}">${esc(label)} <b>${esc(
            entry.size || '--'
          )}</b></span>`
        : '';
    el.dockerSummary.innerHTML = [
      chip('IMAGENS', s.Images),
      chip('CONTAINERS', s.Containers),
      chip('VOLUMES', s['Local Volumes'] || s.Volumes),
      chip('BUILD CACHE', s['Build Cache']),
    ]
      .filter(Boolean)
      .join('');

    if (containers.length) {
      el.dockerRows.innerHTML = containers.map(dockerRowHtml).join('');
    } else {
      el.dockerRows.innerHTML = '';
      el.dockerEmpty.hidden = false;
      el.dockerEmptyMsg.textContent = 'nenhum container no daemon';
    }

    el.dockerCount.textContent = String(containers.length).padStart(2, '0');
  }

  async function fetchDocker() {
    if (activeTab !== 'docker' || dockerFetching) return;
    dockerFetching = true;
    try {
      const res = await fetch('/api/docker', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      renderDocker(await res.json());
      const data = dockerLastData;
      if (data && data.ok) {
        const containers = Array.isArray(data.containers) ? data.containers : [];
        const running = containers.filter((c) => c.state === 'running').length;
        const time = new Date(data.generatedAt || Date.now()).toLocaleTimeString('pt-BR');
        el.dockerMeta.textContent = `${running} em execução · ${
          containers.length - running
        } parados // leitura ${time} // cache 5s no servidor`;
      }
    } catch {
      el.dockerMeta.textContent = 'LINK COM O SERVIDOR PERDIDO — TENTANDO RECONECTAR';
    } finally {
      dockerFetching = false;
      if (activeTab === 'docker') {
        clearTimeout(dockerTimer);
        dockerTimer = setTimeout(fetchDocker, 2000);
      }
    }
  }

  let dockerFetching = false;
  let dockerTimer = null;

  /* ------------------------------------------------------------------ */
  /* Conexão                                                             */
  /* ------------------------------------------------------------------ */

  function setOffline(offline) {
    el.body.classList.toggle('offline', offline);
    el.offlineBar.hidden = !offline;
    el.conn.innerHTML = `<i></i> ${offline ? 'LINK PERDIDO' : 'ONLINE'}`;
    if (offline && !firstLoadDone) {
      el.heroCode.textContent = '// servidor inacessível — tentando novamente…';
      el.heroSub.textContent = 'sem telemetria // tentando reconectar';
    }
  }

  let fetching = false;
  async function fetchState() {
    if (fetching) return;
    fetching = true;
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      firstLoadDone = true;
      lastSuccessAt = Date.now();
      setOffline(false);
      renderState(data);
    } catch {
      setOffline(true);
      updateClocks();
    } finally {
      fetching = false;
      setTimeout(fetchState, 2000);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Tela cheia, cursor, eventos                                         */
  /* ------------------------------------------------------------------ */

  function applyTheme(theme) {
    const light = theme === 'light';
    if (light) document.documentElement.dataset.theme = 'light';
    else delete document.documentElement.dataset.theme;
    if (el.themeBtn) {
      el.themeBtn.textContent = light ? '☾ ESCURO' : '☀ CLARO';
      el.themeBtn.setAttribute('aria-pressed', String(light));
      el.themeBtn.title = light ? 'Voltar ao tema escuro (T)' : 'Ativar tema claro (T)';
    }
    try {
      localStorage.setItem('agents-panel-theme', light ? 'light' : 'dark');
      localStorage.removeItem('agentes-panel-theme');
    } catch {
      /* sem persistencia */
    }
  }

  function toggleTheme() {
    const light = document.documentElement.dataset.theme === 'light';
    applyTheme(light ? 'dark' : 'light');
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function updateFsLabel() {
    el.fsBtn.textContent = document.fullscreenElement ? '[ SAIR DA TELA ]' : '[ TELA CHEIA ]';
  }

  el.fsBtn.addEventListener('click', toggleFullscreen);
  el.themeBtn?.addEventListener('click', toggleTheme);
  document.addEventListener('fullscreenchange', updateFsLabel);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'f' || ev.key === 'F') {
      if (!ev.metaKey && !ev.ctrlKey && !ev.altKey) toggleFullscreen();
    }
    if (ev.key === 's' || ev.key === 'S') {
      if (!ev.metaKey && !ev.ctrlKey && !ev.altKey) setTab(nextTab());
    }
    if (ev.key === 't' || ev.key === 'T') {
      if (!ev.metaKey && !ev.ctrlKey && !ev.altKey) toggleTheme();
    }
  });
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

  let cursorTimer = null;
  function wakeCursor() {
    el.body.classList.remove('cursor-idle');
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => el.body.classList.add('cursor-idle'), 4000);
  }
  window.addEventListener('mousemove', wakeCursor, { passive: true });
  window.addEventListener('mousedown', wakeCursor, { passive: true });
  window.addEventListener('keydown', wakeCursor, { passive: true });
  wakeCursor();

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => fitBanner());
    ro.observe(el.bannerStage);
  } else {
    window.addEventListener('resize', fitBanner);
  }
  window.addEventListener('resize', () => drawSysCharts());

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      // força atualização imediata ao voltar para a aba
      if (!fetching) setTimeout(fetchState, 0);
      sampleSys(); // amostra fresca: timers ficam throttled com a pagina em fundo
    }
  });

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  el.body.dataset.state = 'quiet';
  applyBannerState('quiet');
  updateClocks();
  setInterval(updateClocks, 1000);
  fetchState();
  let savedTab = 'agents';
  try {
    const saved = localStorage.getItem('agents-panel-tab');
    savedTab = ['sys', 'docker'].includes(saved) ? saved : 'agents';
  } catch {
    /* sem persistencia */
  }
  setTab(savedTab);
})();
