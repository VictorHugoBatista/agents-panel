#!/usr/bin/env node
/**
 * agents-panel — painel web para acompanhar agentes de IA (OpenCode + Claude Code).
 * Hosaka // Ono-Sendai Cyberspace 7.
 * Servidor local sem dependencias externas.
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const HOME = process.env.HOME || os.homedir();
const OPENCODE_SERVICE = path.join(HOME, '.local/state/opencode/service.json');
const OPENCODE_DB = path.join(HOME, '.local/share/opencode/opencode.db');
const CLAUDE_SESSIONS = path.join(HOME, '.claude/sessions');
const CLAUDE_PROJECTS = path.join(HOME, '.claude/projects');
const ORCA_USAGE_READINGS = path.join(HOME, '.config/orca/orca-usage-readings.json');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const RECENT_MS = Number(process.env.RECENT_MINUTES || 30) * 60_000;
const HTTP_TIMEOUT_MS = 1500;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'];

function normalizeHost(value) {
  let host = String(value || '').trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    return end > 0 ? host.slice(1, end) : '';
  }
  const colon = host.indexOf(':');
  if (colon !== -1) return host.slice(0, colon);
  return host;
}

// Valida o cabecalho Host para bloquear DNS rebinding: um site externo que
// resolva para 127.0.0.1 chega com Host do dominio dele e e recusado.
function buildAllowedHosts() {
  const hosts = new Set(LOOPBACK_HOSTS);
  const hostname = os.hostname().toLowerCase();
  if (hostname) hosts.add(hostname);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      const address = String(entry?.address || '').toLowerCase().replace(/%.+$/, '');
      if (address) hosts.add(address);
    }
  }
  const configured = normalizeHost(HOST);
  if (configured && configured !== '0.0.0.0' && configured !== '::') hosts.add(configured);
  for (const part of String(process.env.ALLOWED_HOSTS || '').split(',')) {
    const extra = normalizeHost(part);
    if (extra) hosts.add(extra);
  }
  return hosts;
}

const ALLOWED_HOSTS = buildAllowedHosts();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function firstLine(text, max = 110) {
  if (!text) return '';
  const line = String(text).split(/\r?\n/).find((l) => l.trim().length) || '';
  const clean = line.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

function basename(p) {
  if (!p) return '';
  return path.basename(String(p).replace(/[\\/]+$/, '')) || String(p);
}

function shortModel(model) {
  if (!model) return '';
  if (typeof model === 'string') return model;
  const id = model.id || model.modelID || model.model || '';
  const provider = model.providerID || '';
  return id || provider;
}

function summarizeTool(name, input) {
  const n = name || 'ferramenta';
  const i = input && typeof input === 'object' ? input : {};
  const cmd = i.command || i.cmd || i.script || i.shell;
  if (cmd) return `${n} · ${firstLine(cmd, 96)}`;
  const file = i.filePath || i.file_path || i.path || i.file || i.target || i.notebook_path;
  if (file) {
    const extra = i.description ? ` — ${firstLine(i.description, 50)}` : '';
    return `${n} · ${file}${extra}`;
  }
  const q = i.query || i.url || i.pattern || i.description || i.prompt || i.task || i.title;
  if (q) return `${n} · ${firstLine(q, 80)}`;
  return n;
}

function clampText(s, max = 96) {
  s = String(s ?? '');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

async function fetchJson(url, options = {}, timeoutMs = HTTP_TIMEOUT_MS) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
    if (cmd.trim() && !/claude/i.test(cmd)) return false;
  } catch {
    /* /proc indisponivel: confia no kill(0) */
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* OpenCode                                                            */
/* ------------------------------------------------------------------ */

function openOpenCodeDb() {
  if (!fs.existsSync(OPENCODE_DB)) return null;
  try {
    const db = new DatabaseSync(OPENCODE_DB, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 400');
    return db;
  } catch {
    return null;
  }
}

function getOpenCodeAction(db, sessionId) {
  if (!db) return null;
  try {
    const tools = db
      .prepare(
        "SELECT data FROM session_part WHERE session_id = ? AND type = 'tool' ORDER BY time_updated DESC LIMIT 12"
      )
      .all(sessionId);
    for (const row of tools) {
      try {
        const d = JSON.parse(row.data);
        if (d?.state?.status === 'running') {
          return { kind: 'tool', text: `executando ${summarizeTool(d.name, d.state.input)}` };
        }
      } catch {
        /* ignora linha malformada */
      }
    }
    const last = db
      .prepare(
        'SELECT type, data FROM session_part WHERE session_id = ? ORDER BY time_updated DESC LIMIT 1'
      )
      .get(sessionId);
    if (last) {
      if (last.type === 'reasoning') return { kind: 'think', text: 'raciocinando…' };
      if (last.type === 'text') return { kind: 'text', text: 'escrevendo resposta…' };
      if (last.type === 'tool') {
        try {
          const d = JSON.parse(last.data);
          const st = d?.state?.status;
          if (st === 'completed') return { kind: 'tool', text: 'processando resultado…' };
          if (st === 'error') return { kind: 'tool', text: 'tratando erro de ferramenta…' };
        } catch {
          /* ignora */
        }
      }
    }
  } catch {
    /* banco ocupado/mudou: sem detalhe extra */
  }
  return null;
}

function getOpenCodeParents(db, ids) {
  const parents = new Map();
  if (!db || !ids.length) return parents;
  try {
    const stmt = db.prepare('SELECT parent_id FROM session_v2 WHERE id = ?');
    for (const id of ids) {
      const row = stmt.get(id);
      if (row?.parent_id) parents.set(id, row.parent_id);
    }
  } catch {
    /* ignora */
  }
  return parents;
}

function unavailableOpenCodeLimits(error, now) {
  return { ok: false, error, fetchedAt: now, workspace: null, windows: [] };
}

/* A instância ativa do OpenCode nem sempre reescreve o service.json (ex.:
 * servidor lançado por `opencode acp` com porta aleatória). Quando o arquivo
 * está velho, descobrimos o servidor vivo varrendo /proc: pegamos a senha do
 * environ do processo e a porta de escuta casando os inodes dos fds com
 * /proc/net/tcp{,6}. Tudo local, sem dependências externas. */
function listeningPortsOf(pid) {
  const inodes = new Set();
  try {
    for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
      const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
      if (m) inodes.add(m[1]);
    }
  } catch {
    return [];
  }
  if (!inodes.size) return [];
  const ports = [];
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text;
    try {
      text = fs.readFileSync(table, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== '0A') continue; // 0A = LISTEN
      if (inodes.has(f[9])) {
        const port = parseInt(f[1].split(':')[1], 16);
        if (port > 0) ports.push(port);
      }
    }
  }
  return ports;
}

function discoverOpenCodeServers() {
  const found = [];
  let pids;
  try {
    pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number);
  } catch {
    return found;
  }
  for (const pid of pids) {
    if (pid === process.pid) continue;
    let args;
    try {
      args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    } catch {
      continue; // processo de outro usuário ou já morto
    }
    if (!args.length) continue;
    if (path.basename(args[0]) !== 'opencode' || !args.includes('serve')) continue;
    let env = {};
    try {
      for (const kv of fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) {
        const eq = kv.indexOf('=');
        if (eq > 0) env[kv.slice(0, eq)] = kv.slice(eq + 1);
      }
    } catch {
      continue;
    }
    const password = env.OPENCODE_PASSWORD;
    if (!password) continue;
    const explicitUrl = env.OPENCODE_URL;
    if (explicitUrl) {
      found.push({ url: explicitUrl.replace(/\/+$/, ''), password, pid });
      continue;
    }
    for (const port of listeningPortsOf(pid)) {
      found.push({ url: `http://127.0.0.1:${port}`, password, pid });
    }
  }
  return found;
}

// Servidor que respondeu por último: evita re-testar candidatos mortos a cada
// polling do navegador. Se ele cair, o loop de candidatos se auto-recupera.
let openCodeWorking = null; // { url, password, pid }

function openCodeAttempts(service) {
  const attempts = [];
  const seen = new Set();
  const push = (url, password, pid) => {
    if (!url || !password) return;
    url = String(url).replace(/\/+$/, '');
    const key = `${url}|${password}`;
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push({ url, password, pid });
  };
  push(openCodeWorking?.url, openCodeWorking?.password, openCodeWorking?.pid);
  if (service?.url && service?.password) push(service.url, service.password, service.pid);
  for (const cand of discoverOpenCodeServers()) push(cand.url, cand.password, cand.pid);
  return attempts;
}

// O endpoint de limites do OpenCode responde em ~180ms; cache curto evita
// pagar isso a cada polling de 2s do navegador.
const OPENCODE_USAGE_TTL_MS = 30_000;
let openCodeUsageCache = { url: null, fetchedAt: 0, payload: null, error: null, failedAt: 0 };

async function getOpenCodeUsage(serviceUrl, api, now) {
  const cache = openCodeUsageCache;
  if (cache.url === serviceUrl && cache.payload && now - cache.fetchedAt < OPENCODE_USAGE_TTL_MS) {
    return { ok: true, payload: cache.payload, fetchedAt: cache.fetchedAt };
  }
  try {
    const res = await api('/api/experimental/usage/limits');
    openCodeUsageCache = { url: serviceUrl, fetchedAt: now, payload: res, error: null, failedAt: 0 };
    return { ok: true, payload: res, fetchedAt: now };
  } catch (err) {
    if (cache.url === serviceUrl && cache.payload) {
      return { ok: true, payload: cache.payload, fetchedAt: cache.fetchedAt, stale: true };
    }
    if (cache.url === serviceUrl && cache.error && now - cache.failedAt < 10_000) {
      return { ok: false, error: cache.error };
    }
    openCodeUsageCache = { url: serviceUrl, fetchedAt: 0, payload: null, error: 'limites indisponiveis', failedAt: now };
    return { ok: false, error: 'limites indisponiveis' };
  }
}

async function collectOpenCode(now) {
  const source = { id: 'opencode', label: 'OpenCode', ok: false, error: null };
  let service;
  try {
    service = JSON.parse(await fsp.readFile(OPENCODE_SERVICE, 'utf8'));
  } catch {
    service = null; // sem arquivo ainda: a descoberta em /proc cobre
  }

  let api = null;
  let apiUrl = null;
  let listRes;
  let activeRes;
  const attempts = openCodeAttempts(service);
  if (!attempts.length) {
    source.error = 'nenhum servidor opencode ativo';
    return {
      source,
      sessions: [],
      limits: unavailableOpenCodeLimits('nenhum servidor opencode ativo', now),
    };
  }
  const failures = [];
  for (const cand of attempts) {
    const auth = 'Basic ' + Buffer.from(`opencode:${cand.password}`).toString('base64');
    const headers = { Authorization: auth, Accept: 'application/json' };
    // Sonda com timeout curto: candidato pendurado nao pode travar o polling.
    const probe = (p) => fetchJson(cand.url + p, { headers }, 900);
    try {
      [listRes, activeRes] = await Promise.all([probe('/api/session'), probe('/api/session/active')]);
      api = (p) => fetchJson(cand.url + p, { headers });
      apiUrl = cand.url;
      if (openCodeWorking?.url !== cand.url) {
        console.log(`[agents-panel] opencode: usando ${cand.url} (pid ${cand.pid || 'n/d'})`);
      }
      openCodeWorking = { url: cand.url, password: cand.password, pid: cand.pid };
      break;
    } catch (err) {
      failures.push(`${cand.url} -> ${String(err?.message || err)}`);
    }
  }
  if (!api) {
    source.error = 'API local fora do ar';
    console.warn(`[agents-panel] opencode: ${source.error} (${new Date(now).toISOString()}): ${failures.join('; ')}`);
    return { source, sessions: [], limits: unavailableOpenCodeLimits(source.error, now) };
  }
  source.ok = true;

  const usage = await getOpenCodeUsage(apiUrl, api, now);
  const limits = unavailableOpenCodeLimits('limites indisponiveis', now);
  if (usage.ok) {
    try {
      const payload = usage.payload?.data ?? usage.payload;
      const go = payload?.go || {};
      const defs = [
        ['rolling', 'ROTATIVO'],
        ['weekly', 'SEMANAL'],
        ['monthly', 'MENSAL'],
      ];
      limits.windows = defs
        .filter(([key]) => go[key] && typeof go[key] === 'object')
        .map(([key, label]) => ({
          id: key,
          label,
          percent: Number(go[key].percent) || 0,
          limited: Boolean(go[key].limited),
          resetsAt: Number(go[key].resetsAt) || null,
        }));
      limits.ok = limits.windows.length > 0;
      limits.error = limits.ok ? null : 'retorno sem janelas de uso';
      limits.workspace = payload?.workspace?.name || null;
      limits.fetchedAt = usage.fetchedAt || now;
    } catch (err) {
      limits.error = 'resposta de limites invalida';
    }
  } else {
    limits.error = usage.error || 'limites indisponiveis';
  }

  const list = Array.isArray(listRes?.data) ? listRes.data : [];
  const activeMap = activeRes?.data && typeof activeRes.data === 'object' ? activeRes.data : {};
  const activeIds = Object.keys(activeMap);
  const byId = new Map(list.map((s) => [s.id, s]));

  // Sessoes ativas que nao vieram na lista de 50 mais recentes
  await Promise.all(
    activeIds
      .filter((id) => !byId.has(id))
      .map(async (id) => {
        try {
          const detail = await api(`/api/session/${encodeURIComponent(id)}`);
          if (detail?.data) byId.set(id, detail.data);
        } catch {
          /* ignora */
        }
      })
  );

  const db = openOpenCodeDb();
  const parents = getOpenCodeParents(db, activeIds);
  const activeSet = new Set(activeIds);

  // Acoes e estados de espera de cada sessao ativa
  const details = new Map();
  await Promise.all(
    activeIds.map(async (id) => {
      const info = { waiting: null, action: null };
      try {
        const [perm, form] = await Promise.allSettled([
          api(`/api/session/${encodeURIComponent(id)}/permission`),
          api(`/api/session/${encodeURIComponent(id)}/form`),
        ]);
        if (perm.status === 'fulfilled') {
          const arr = Array.isArray(perm.value?.data) ? perm.value.data : [];
          if (arr.length) info.waiting = 'aguardando permissão';
        }
        if (!info.waiting && form.status === 'fulfilled') {
          const arr = Array.isArray(form.value?.data) ? form.value.data : [];
          if (arr.length) info.waiting = 'aguardando sua resposta';
        }
      } catch {
        /* ignora */
      }
      info.action = getOpenCodeAction(db, id);
      details.set(id, info);
    })
  );
  try {
    db?.close();
  } catch {
    /* ignora */
  }

  // Raiz de cada sessao ativa (para agrupar subagentes)
  const rootOf = (id) => {
    let cur = id;
    const seen = new Set();
    while (parents.get(cur) && activeSet.has(parents.get(cur)) && !seen.has(cur)) {
      seen.add(cur);
      cur = parents.get(cur);
    }
    return cur;
  };

  const roots = new Map(); // rootId -> { subagents, children }
  for (const id of activeIds) {
    const root = rootOf(id);
    if (!roots.has(root)) roots.set(root, { subagents: 0, children: [] });
    if (root !== id) {
      const entry = roots.get(root);
      entry.subagents += 1;
      const childInfo = details.get(id);
      const s = byId.get(id);
      const waiting = childInfo?.waiting || null;
      const time = s?.time || {};
      entry.children.push({
        id: `opencode:${id}`,
        sessionId: id,
        title: clampText((s?.title || '').trim() || 'Subagente', 70),
        state: waiting ? 'waiting' : 'working',
        action: waiting || childInfo?.action?.text || 'trabalhando…',
        model: s ? shortModel(s.model) : '',
        startedAt:
          time.busy && time.busy >= (time.idle || 0) ? time.busy : time.created || now,
        completedAt: null,
      });
    }
  }

  const sessions = [];
  for (const id of activeIds) {
    const root = rootOf(id);
    if (root !== id) continue;
    const s = byId.get(id);
    if (!s) continue;
    const info = details.get(id) || {};
    const rootInfo = roots.get(id) || { subagents: 0, children: [] };
    const time = s.time || {};
    const start = time.busy && time.busy >= (time.idle || 0) ? time.busy : time.created || now;
    const waiting = info.waiting;
    let action = info.action?.text || null;
    if (info.waiting) action = info.waiting;
    const tokens = s.tokens || {};
    const totalTokens =
      (tokens.input || 0) + (tokens.output || 0) + (tokens.reasoning || 0);

    sessions.push({
      id: `opencode:${s.id}`,
      sessionId: s.id,
      source: 'opencode',
      sourceLabel: 'OPENCODE',
      state: waiting ? 'waiting' : 'working',
      waitingFor: waiting || null,
      title: clampText((s.title || '').trim() || 'Sessão sem título', 90),
      project: basename(s.location?.directory),
      directory: s.location?.directory || '',
      model: shortModel(s.model),
      action: action || (waiting ? waiting : 'trabalhando…'),
      actionKind: info.action?.kind || (waiting ? 'wait' : 'think'),
      subagents: rootInfo.subagents,
      children: rootInfo.children,
      startedAt: start,
      updatedAt: time.updated || start,
      completedAt: null,
      elapsedMs: Math.max(0, now - start),
      tokens: totalTokens || 0,
      cost: s.cost || 0,
      htmlUrl: null,
    });
  }

  // Concluidos recentes (apenas sessoes raiz)
  const done = [];
  for (const s of list) {
    if (activeSet.has(s.id) || s.parentID) continue;
    const time = s.time || {};
    const completedAt = time.idle || time.updated || 0;
    if (!completedAt || now - completedAt > RECENT_MS) continue;
    if (time.idle && time.busy && time.idle < time.busy) continue;
    const start = time.busy && time.busy <= completedAt ? time.busy : time.created || completedAt;
    const tokens = s.tokens || {};
    done.push({
      id: `opencode:${s.id}`,
      sessionId: s.id,
      source: 'opencode',
      sourceLabel: 'OPENCODE',
      state: 'done',
      waitingFor: null,
      title: clampText((s.title || '').trim() || 'Sessão sem título', 90),
      project: basename(s.location?.directory),
      directory: s.location?.directory || '',
      model: shortModel(s.model),
      action: s.outcome === 'failed' ? 'terminou com erro' : 'concluído',
      actionKind: s.outcome === 'failed' ? 'error' : 'done',
      subagents: 0,
      children: [],
      startedAt: start,
      updatedAt: completedAt,
      completedAt,
      elapsedMs: Math.max(0, completedAt - start),
      tokens: (tokens.input || 0) + (tokens.output || 0) + (tokens.reasoning || 0),
      cost: s.cost || 0,
      htmlUrl: null,
    });
  }
  done.sort((a, b) => b.completedAt - a.completedAt);
  sessions.push(...done.slice(0, 8));

  return { source, sessions, limits };
}

/* ------------------------------------------------------------------ */
/* Claude Code                                                         */
/* ------------------------------------------------------------------ */

const transcriptCache = new Map(); // sessionId -> path

async function findTranscript(sessionId, logPath) {
  if (logPath && fs.existsSync(logPath)) return logPath;
  if (transcriptCache.has(sessionId)) {
    const p = transcriptCache.get(sessionId);
    if (fs.existsSync(p)) return p;
  }
  try {
    const dirs = await fsp.readdir(CLAUDE_PROJECTS, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const candidate = path.join(CLAUDE_PROJECTS, d.name, `${sessionId}.jsonl`);
      try {
        await fsp.access(candidate);
        transcriptCache.set(sessionId, candidate);
        return candidate;
      } catch {
        /* continua */
      }
    }
  } catch {
    /* sem pasta de projetos */
  }
  return null;
}

async function readClaudeTranscript(file) {
  const info = {
    title: '',
    model: '',
    promptPreview: '',
    lastAssistant: null,
    lastUserPromptTs: 0,
    lastToolResultTs: 0,
    lastEventTs: 0,
    lastAssistantText: '',
  };
  if (!file) return info;
  let fh;
  try {
    const stat = await fsp.stat(file);
    const start = Math.max(0, stat.size - 300_000);
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(stat.size - start);
    await fh.read(buf, 0, buf.length, start);
    let text = buf.toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    const lines = text.split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      let d;
      try {
        d = JSON.parse(line);
      } catch {
        continue;
      }
      const ts = d.timestamp ? Date.parse(d.timestamp) || 0 : 0;
      if (ts > info.lastEventTs) info.lastEventTs = ts;
      if (d.type === 'ai-title' && d.aiTitle) info.title = d.aiTitle;
      const msg = d.message;
      if (!msg || typeof msg !== 'object') continue;
      if (d.type === 'assistant') {
        const content = Array.isArray(msg.content) ? msg.content : [];
        const toolUses = content.filter((b) => b && b.type === 'tool_use');
        const texts = content
          .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join(' ');
        if (msg.model) info.model = msg.model;
        if (texts) info.lastAssistantText = texts;
        info.lastAssistant = {
          ts,
          stopReason: msg.stop_reason || null,
          toolUses,
          texts,
        };
      } else if (d.type === 'user') {
        const content = msg.content;
        if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_result')) {
          if (ts > info.lastToolResultTs) info.lastToolResultTs = ts;
        } else {
          let txt = '';
          if (typeof content === 'string') txt = content;
          else if (Array.isArray(content)) {
            txt = content
              .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
              .map((b) => b.text)
              .join(' ');
          }
          const clean = txt.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
          if (clean) {
            info.lastUserPromptTs = Math.max(info.lastUserPromptTs, ts);
            info.promptPreview = firstLine(clean, 80);
          }
        }
      }
    }
  } catch {
    /* arquivo mudou/ilegivel */
  } finally {
    try {
      await fh?.close();
    } catch {
      /* ignora */
    }
  }
  return info;
}

/* Subagentes de uma sessao Claude: ~/.claude/projects/<projeto>/<sessionId>/
 * subagents/ guarda um agent-*.meta.json por subagente (description, agentType,
 * model, finished). O mtime do agent-*.jsonl da mesma raiz da o ultimo sinal
 * de vida; o nascimento, o inicio. So metadados pequenos, sem ler transcript. */
async function readClaudeSubagents(sessionId, transcriptFile, now) {
  if (!transcriptFile || !sessionId) return [];
  const dir = path.join(
    path.dirname(transcriptFile),
    path.basename(transcriptFile, '.jsonl'),
    'subagents'
  );
  let metas;
  try {
    metas = (await fsp.readdir(dir)).filter((f) => f.endsWith('.meta.json'));
  } catch {
    return [];
  }
  const children = [];
  for (const m of metas) {
    try {
      const meta = JSON.parse(await fsp.readFile(path.join(dir, m), 'utf8'));
      let st = null;
      try {
        st = await fsp.stat(path.join(dir, m.replace(/\.meta\.json$/, '.jsonl')));
      } catch {
        /* sem transcript: segue com datas zeradas */
      }
      const startedAt = Math.round(st?.birthtimeMs || st?.mtimeMs || 0);
      const lastAt = Math.round(st?.mtimeMs || 0);
      const finished = Boolean(meta.finished);
      // subagente concluido ha mais de RECENT_MS deixa de aparecer
      if (finished && now - lastAt > RECENT_MS) continue;
      children.push({
        id: `claude-sub:${sessionId}:${m}`,
        title: clampText(meta.description || meta.agentType || 'subagente', 70),
        state: finished ? 'done' : 'working',
        action: finished ? 'concluído' : 'trabalhando…',
        model: shortModel(meta.model) || '',
        startedAt,
        completedAt: finished ? lastAt : null,
      });
    } catch {
      /* ignora */
    }
  }
  // Quem ainda trabalha vem primeiro; dentro de cada grupo, o mais recente.
  children.sort((a, b) => {
    if (a.state !== 'working' && b.state === 'working') return 1;
    if (a.state === 'working' && b.state !== 'working') return -1;
    return (b.startedAt || 0) - (a.startedAt || 0);
  });
  return children;
}

function mapClaudeState(reg) {
  const tempo = reg.tempo;
  const status = String(reg.status || '').toLowerCase();
  const state = String(reg.state || '').toLowerCase();
  if (reg.waitingFor || reg.needs || tempo === 'blocked' || /waiting|blocked|needs_/.test(status) || /needs_/.test(state)) {
    return 'waiting';
  }
  if (tempo === 'active' || /^(busy|working|running|active)$/.test(status) || state === 'working' || state === 'active') {
    return 'working';
  }
  if (tempo === 'idle' || /^(idle|done|finished)$/.test(status) || state === 'done' || state === 'failed') {
    return 'done';
  }
  return null;
}

function unavailableClaudeLimits(error) {
  return { ok: false, error, updatedAt: null, windows: [] };
}

function collectClaudeLimits(now) {
  const limits = unavailableClaudeLimits('sem leitura local de limites');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(ORCA_USAGE_READINGS, 'utf8'));
  } catch (err) {
    limits.error = err?.code === 'ENOENT' ? 'sem leitura local do Claude' : 'nao foi possivel ler limites do Claude';
    return limits;
  }
  try {
    const series = data?.series && typeof data.series === 'object' ? data.series : {};
    const labels = {
      session: 'JANELA 5H',
      weekly: 'SEMANAL',
      fableWeekly: 'FABLE SEMANAL',
    };
    const order = ['session', 'weekly', 'fableWeekly'];
    const collected = new Map();
    for (const [key, value] of Object.entries(series)) {
      const parts = String(key).split('|');
      if (parts.length < 4 || parts[1] !== 'claude') continue;
      const account = parts[2];
      const win = parts.slice(3).join('|');
      if (!Object.prototype.hasOwnProperty.call(labels, win)) continue;
      const points = Array.isArray(value?.points) ? value.points : [];
      if (!points.length) continue;
      let last = points[0];
      for (const p of points) {
        if (Array.isArray(p) && Number(p[0]) > Number(last[0])) last = p;
      }
      const ts = Number(last[0]);
      if (!Number.isFinite(ts)) continue;
      const percent = Number(last[1]);
      const resetSec = last[2] === null || last[2] === undefined ? NaN : Number(last[2]);
      const candidate = {
        id: win,
        label: labels[win] || win.toUpperCase(),
        percent: Number.isFinite(percent) ? percent : 0,
        limited: Number.isFinite(percent) && percent >= 100,
        resetsAt: Number.isFinite(resetSec) ? resetSec * 1000 : null,
        updatedAt: ts * 1000,
        _local: parts[0] === 'local',
        _default: account === 'default',
      };
      const existing = collected.get(win);
      // prefere leitura local e conta default
      const better =
        !existing ||
        (candidate._local && !existing._local) ||
        (candidate._local === existing._local && candidate._default && !existing._default) ||
        (candidate._local === existing._local && candidate._default === existing._default && candidate.updatedAt > existing.updatedAt);
      if (better) collected.set(win, candidate);
    }
    const windows = [...collected.values()];
    windows.sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.id.localeCompare(b.id);
    });
    if (!windows.length) {
      limits.error = 'sem leituras do Claude';
      return limits;
    }
    limits.ok = true;
    limits.error = null;
    limits.updatedAt = Math.max(...windows.map((w) => w.updatedAt || 0));
    limits.windows = windows.map(({ _local, _default, ...w }) => w);
  } catch {
    limits.error = 'formato de leitura do Claude inesperado';
  }
  return limits;
}

async function collectClaude(now) {
  const source = { id: 'claude', label: 'Claude Code', ok: false, error: null };
  const limits = collectClaudeLimits(now);
  let files = [];
  try {
    files = (await fsp.readdir(CLAUDE_SESSIONS)).filter((f) => /^\d+\.json$/.test(f));
    source.ok = true;
  } catch (err) {
    if (err?.code === 'ENOENT') {
      source.ok = true;
      files = [];
    } else {
      source.error = 'nao foi possivel ler sessoes';
      return { source, sessions: [], limits };
    }
  }

  const sessions = [];
  for (const file of files) {
    let reg;
    try {
      reg = JSON.parse(await fsp.readFile(path.join(CLAUDE_SESSIONS, file), 'utf8'));
    } catch {
      continue;
    }
    if (!reg?.sessionId || !reg?.pid) continue;
    const alive = pidAlive(reg.pid);
    const updatedAt = reg.statusUpdatedAt || reg.updatedAt || reg.startedAt || 0;
    if (!alive && now - updatedAt > RECENT_MS) continue;

    let state = mapClaudeState(reg);
    const transcript = await findTranscript(reg.sessionId, reg.logPath);
    const info = await readClaudeTranscript(transcript);
    const children = await readClaudeSubagents(reg.sessionId, transcript, now);

    // Fallback pelo transcript quando o registro nao traz estado
    if (!state) {
      const la = info.lastAssistant;
      if (!la) state = alive ? 'working' : 'done';
      else if (la.stopReason && la.stopReason !== 'tool_use' && info.lastUserPromptTs <= la.ts) state = 'done';
      else state = alive ? 'working' : 'done';
    }

    // Sessao morta e que nao estava ociosa/concluida = registro antigo; evita fantasma trabalhando
    if (!alive) {
      if (state === 'working' || state === 'waiting') {
        const wasIdle = /^(idle|done|finished)$/.test(String(reg.status || '').toLowerCase()) || reg.tempo === 'idle' || reg.state === 'done';
        if (!wasIdle) continue;
      }
      state = 'done';
    }

    if (state === 'done' && now - updatedAt > RECENT_MS) continue;

    const waitingFor = reg.waitingFor || reg.needs || (state === 'waiting' ? 'sua resposta' : null);
    let action;
    let actionKind = 'think';
    const la = info.lastAssistant;
    if (state === 'waiting') {
      actionKind = 'wait';
      const pendingTool = la?.toolUses?.length && la.ts >= info.lastToolResultTs ? la.toolUses[0] : null;
      if (waitingFor && pendingTool) {
        action = `aguardando ${waitingFor} · ${summarizeTool(pendingTool.name, pendingTool.input)}`;
      } else if (waitingFor) {
        action = `aguardando ${waitingFor}`;
      } else {
        action = 'aguardando sua resposta';
      }
    } else if (state === 'working') {
      const pendingTool = la?.toolUses?.length && la.ts >= info.lastToolResultTs ? la.toolUses[0] : null;
      if (pendingTool) {
        actionKind = 'tool';
        action = `executando ${summarizeTool(pendingTool.name, pendingTool.input)}`;
      } else if (info.lastToolResultTs > (la?.ts || 0)) {
        action = 'processando resultado…';
      } else if (reg.detail) {
        action = clampText(reg.detail, 96);
      } else {
        action = 'trabalhando…';
      }
    } else {
      actionKind = 'done';
      action = reg.state === 'failed' ? 'terminou com erro' : 'concluído';
    }

    const startedAt = reg.startedAt || info.lastUserPromptTs || updatedAt || now;
    const turnStart = state === 'done' ? startedAt : info.lastUserPromptTs || startedAt;
    const completedAt = state === 'done' ? updatedAt : null;

    sessions.push({
      id: `claude:${reg.sessionId}`,
      sessionId: reg.sessionId,
      source: 'claude',
      sourceLabel: 'CLAUDE CODE',
      state,
      waitingFor,
      title: clampText(info.title || info.promptPreview || reg.name || basename(reg.cwd) || 'Sessão Claude', 90),
      project: basename(reg.cwd),
      directory: reg.cwd || '',
      model: shortModel(info.model) || reg.model || '',
      action,
      actionKind,
      subagents: children.length,
      children,
      startedAt: turnStart,
      updatedAt: reg.updatedAt || updatedAt,
      completedAt,
      elapsedMs: Math.max(0, (completedAt || now) - turnStart),
      tokens: 0,
      cost: 0,
      htmlUrl: null,
    });
  }

  return { source, sessions, limits };
}

/* ------------------------------------------------------------------ */
/* Agregacao                                                           */
/* ------------------------------------------------------------------ */

let lastGood = null;

/* ------------------------------------------------------------------ */
/* Monitor do sistema (aba SISTEMA)                                    */
/* ------------------------------------------------------------------ */

/* Amostra anterior de /proc/stat: o uso de CPU e o delta entre duas
 * leituras. Pede no minimo 500ms entre amostras para o percentual nao
 * tremer quando duas requisicoes chegam em sequencia. */
const CPU_MIN_INTERVAL_MS = 500;
let cpuSample = null;
let cpuUsageCache = { at: 0, overall: null, cores: [] };

function parseCpuTimes(line) {
  const fields = line.trim().split(/\s+/).slice(1).map(Number);
  if (!fields.length || fields.some(Number.isNaN)) return null;
  return { idle: (fields[3] || 0) + (fields[4] || 0), total: fields.reduce((a, b) => a + b, 0) };
}

function readCpuTimes() {
  const lines = fs.readFileSync('/proc/stat', 'utf8').split('\n');
  const overall = parseCpuTimes(lines[0] || '');
  if (!overall) return null;
  const cores = [];
  for (const line of lines.slice(1)) {
    if (!/^cpu\d+\s/.test(line)) break;
    const times = parseCpuTimes(line);
    if (times) cores.push(times);
  }
  return { overall, cores };
}

function cpuUsage(now) {
  if (now - cpuUsageCache.at < CPU_MIN_INTERVAL_MS) {
    return { overall: cpuUsageCache.overall, cores: cpuUsageCache.cores };
  }
  let sample;
  try {
    sample = readCpuTimes();
  } catch {
    sample = null;
  }
  if (!sample) {
    cpuSample = null;
    return { overall: null, cores: [] };
  }
  let overall = null;
  const cores = sample.cores.map((core, i) => {
    const prev = cpuSample && cpuSample.cores[i];
    if (!prev) return null;
    const dt = core.total - prev.total;
    const di = core.idle - prev.idle;
    if (dt <= 0) return null;
    return Math.max(0, Math.min(100, (1 - di / dt) * 100));
  });
  if (cpuSample) {
    const dt = sample.overall.total - cpuSample.overall.total;
    const di = sample.overall.idle - cpuSample.overall.idle;
    if (dt > 0) overall = Math.max(0, Math.min(100, (1 - di / dt) * 100));
  }
  cpuSample = sample;
  cpuUsageCache = { at: now, overall, cores };
  return { overall, cores };
}

function memoryUsage() {
  try {
    const info = {};
    for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
      const m = /^(\w+):\s+(\d+)\s*kB/.exec(line);
      if (m) info[m[1]] = Number(m[2]) * 1024;
    }
    if (!info.MemTotal || info.MemAvailable == null) return null;
    const used = Math.max(0, info.MemTotal - info.MemAvailable);
    const out = {
      totalBytes: info.MemTotal,
      usedBytes: used,
      usedPercent: (used / info.MemTotal) * 100,
    };
    if (info.SwapTotal > 0) {
      out.swapTotalBytes = info.SwapTotal;
      out.swapUsedBytes = Math.max(0, info.SwapTotal - (info.SwapFree || 0));
      out.swapUsedPercent = (out.swapUsedBytes / info.SwapTotal) * 100;
    }
    return out;
  } catch {
    return null;
  }
}

function loadAverage() {
  try {
    const f = fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/);
    return [Number(f[0]), Number(f[1]), Number(f[2])].map((n) => (Number.isFinite(n) ? n : null));
  } catch {
    return null;
  }
}

/* Temperaturas: primeiro /sys/class/hwmon; sem hwmon, tenta
 * /sys/class/thermal/thermal_zone* (ex.: Raspberry Pi). Chips de CPU
 * (coretemp, k10temp...) viram uma unica leitura "CPU" (package se houver,
 * senao o nucleo mais quente); os outros chips reportam sensor por sensor. */
function tempKind(chip) {
  const s = chip.toLowerCase();
  if (/coretemp|k10temp|zenpower|cpu/.test(s)) return 'cpu';
  if (/nvme|ssd|nvme0n1/.test(s)) return 'nvme';
  if (/gpu/.test(s)) return 'gpu';
  if (/acpitz|board|pch/.test(s)) return 'board';
  return 'other';
}

function readCelsius(text) {
  const raw = Number(String(text).trim());
  return Number.isFinite(raw) ? raw / 1000 : null;
}

async function readHwmonTemps() {
  let chips;
  try {
    chips = (await fsp.readdir('/sys/class/hwmon')).filter((d) => /^hwmon\d+$/.test(d)).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const chip of chips) {
    const dir = `/sys/class/hwmon/${chip}`;
    let name = '';
    try {
      name = (await fsp.readFile(`${dir}/name`, 'utf8')).trim();
    } catch {
      continue;
    }
    const files = await fsp.readdir(dir).catch(() => []);
    const entries = [];
    for (const file of files.filter((f) => /^temp\d+_input$/.test(f))) {
      const celsius = readCelsius(await fsp.readFile(`${dir}/${file}`, 'utf8').catch(() => ''));
      if (celsius == null) continue;
      const base = file.replace(/_input$/, '');
      let label = '';
      try {
        label = (await fsp.readFile(`${dir}/${base}_label`, 'utf8')).trim();
      } catch {
        /* sensor sem label */
      }
      entries.push({ label, celsius });
    }
    if (!entries.length) continue;
    const kind = tempKind(name);
    if (kind === 'cpu') {
      const pkg = entries.find((e) => /package|tdie|tctl/i.test(e.label));
      const max = Math.max(...entries.map((e) => e.celsius));
      out.push({ chip: name, label: 'CPU', kind, celsius: pkg ? pkg.celsius : max });
    } else {
      const pretty = kind === 'nvme' ? 'NVMe' : name.toUpperCase();
      entries.forEach((e, i) => {
        out.push({
          chip: name,
          label: e.label || pretty,
          kind,
          celsius: e.celsius,
        });
        if (i > 0) out[out.length - 1].label = `${pretty} ${i + 1}`;
      });
    }
  }
  return out;
}

async function readThermalZoneTemps() {
  let zones;
  try {
    zones = (await fsp.readdir('/sys/class/thermal'))
      .filter((d) => /^thermal_zone\d+$/.test(d))
      .sort();
  } catch {
    return [];
  }
  const out = [];
  for (const zone of zones) {
    const type = (
      await fsp.readFile(`/sys/class/thermal/${zone}/type`, 'utf8').catch(() => zone)
    ).trim();
    const celsius = readCelsius(
      await fsp.readFile(`/sys/class/thermal/${zone}/temp`, 'utf8').catch(() => '')
    );
    if (celsius == null) continue;
    out.push({ chip: type, label: type, kind: tempKind(type), celsius });
  }
  return out;
}

async function collectSys(now) {
  const cpu = cpuUsage(now);
  let temps;
  try {
    temps = await readHwmonTemps();
    if (!temps.length) temps = await readThermalZoneTemps();
  } catch {
    temps = [];
  }
  return {
    ok: true,
    generatedAt: now,
    host: os.hostname(),
    cpu: { usagePercent: cpu.overall, coresPercent: cpu.cores, coreCount: cpu.cores.length },
    memory: memoryUsage(),
    temps,
    load: loadAverage(),
  };
}

async function buildState() {
  const now = Date.now();
  const [oc, cl] = await Promise.all([
    collectOpenCode(now).catch((err) => ({
      source: { id: 'opencode', label: 'OpenCode', ok: false, error: String(err?.message || err) },
      sessions: [],
      limits: unavailableOpenCodeLimits('falha ao coletar limites', now),
    })),
    collectClaude(now).catch((err) => ({
      source: { id: 'claude', label: 'Claude Code', ok: false, error: String(err?.message || err) },
      sessions: [],
      limits: unavailableClaudeLimits('falha ao coletar limites do Claude'),
    })),
  ]);

  const order = { waiting: 0, working: 1, done: 2 };
  const sessions = [...oc.sessions, ...cl.sessions].sort((a, b) => {
    const d = order[a.state] - order[b.state];
    if (d !== 0) return d;
    if (a.state === 'done') return (b.completedAt || 0) - (a.completedAt || 0);
    return (b.startedAt || 0) - (a.startedAt || 0);
  });

  // Subagentes contam para o letreiro: um filho preso em permissao acende
  // AGUARDANDO ACAO mesmo com o pai trabalhando.
  const childCount = (s, state) =>
    (Array.isArray(s.children) ? s.children : []).filter((c) => c.state === state).length;
  const waiting = sessions.reduce(
    (n, s) => n + (s.state === 'waiting' ? 1 : 0) + childCount(s, 'waiting'),
    0
  );
  const working = sessions.reduce(
    (n, s) => n + (s.state === 'working' ? 1 : 0) + childCount(s, 'working'),
    0
  );
  const done = sessions.reduce(
    (n, s) => n + (s.state === 'done' ? 1 : 0) + childCount(s, 'done'),
    0
  );
  const bannerState = waiting > 0 ? 'waiting' : working > 0 ? 'working' : 'quiet';

  const state = {
    generatedAt: now,
    host: os.hostname(),
    bannerState,
    counts: { waiting, working, done },
    sources: [oc.source, cl.source],
    limits: {
      opencode: oc.limits || unavailableOpenCodeLimits('limites indisponiveis', now),
      claude: cl.limits || unavailableClaudeLimits('sem leitura local do Claude'),
    },
    sessions,
  };
  lastGood = state;
  return state;
}

/* ------------------------------------------------------------------ */
/* Docker (aba CONTAINERS)                                             */
/* ------------------------------------------------------------------ */

/* Somente visualizacao: listamos containeres com tamanho em disco
 * (`docker ps -a --size`) e uso de memoria/CPU (`docker stats --no-stream`).
 * Nenhum comando altera estado. Se o docker nao existir, o daemon estiver
 * fora do ar ou a socket nao for acessivel, devolvemos um payload com
 * ok:false e mensagem — o painel continua de pe. */

function dockerRun(args, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    execFile(
      'docker',
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function dockerErrorMessage(err, stderr) {
  if (!err) return null;
  if (err.code === 'ENOENT') return 'docker não instalado neste host';
  if (err.killed || err.code === 'ETIMEDOUT' || err.signal === 'SIGTERM') return 'docker demorou demais para responder';
  if (err.code === 'EACCES') return 'sem permissão para executar o docker';
  const text = `${stderr} ${err.message || ''}`;
  if (
    /failed to connect to the docker api|cannot connect to the docker daemon|is the docker daemon running/i.test(
      text
    )
  ) {
    return 'daemon do docker fora do ar';
  }
  if (/permission denied while trying to connect|permission denied.*docker\.sock/i.test(text)) {
    return 'sem permissão para acessar o docker';
  }
  return 'falha ao consultar o docker';
}

function parseJsonLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t));
    } catch {
      /* ignora linha malformada */
    }
  }
  return out;
}

/* "4.1kB (virtual 372MB)" -> { rw: "4.1kB", rootFs: "372MB" } */
function splitContainerSize(size) {
  const m = /^\s*([^\s]+)\s*(?:\(virtual\s+(.+)\))?\s*$/.exec(String(size || ''));
  if (!m) return { rw: '', rootFs: '' };
  return { rw: m[1] || '', rootFs: m[2] || '' };
}

function splitMemUsage(memUsage) {
  const parts = String(memUsage || '').split('/');
  return {
    memUsed: (parts[0] || '').trim(),
    memLimit: (parts[1] || '').trim(),
  };
}

/* As tres coletas correm em paralelo. `docker stats --no-stream` e o mais
 * caro (1-2s); cache curto evita martelar o daemon com o polling da pagina. */
const DOCKER_CACHE_TTL_MS = 5000;
let dockerCache = { at: 0, payload: null, inflight: null };

async function collectDocker(now) {
  const cache = dockerCache;
  if (cache.payload && now - cache.at < DOCKER_CACHE_TTL_MS) return cache.payload;
  if (cache.inflight) return cache.inflight;

  const job = (async () => {
    const [ps, stats, df] = await Promise.all([
      dockerRun(['ps', '-a', '--size', '--format', '{{json .}}']),
      dockerRun(['stats', '--no-stream', '--format', '{{json .}}']),
      dockerRun(['system', 'df', '--format', '{{json .}}']),
    ]);

    // Sem a lista de containeres nao ha o que mostrar. As outras coletas
    // falham de forma degradada: daemon ocupado pode perder o stats (uma
    // rodada) sem justificar derrubar a aba inteira.
    if (ps.err) {
      return {
        ok: false,
        error: dockerErrorMessage(ps.err, ps.stderr),
        generatedAt: now,
        summary: null,
        containers: [],
      };
    }

    const statsByName = new Map();
    for (const s of parseJsonLines(stats.stdout)) {
      if (s?.Name) statsByName.set(s.Name, s);
    }

    const summary = {};
    if (!df.err) {
      for (const row of parseJsonLines(df.stdout)) {
        if (row?.Type) summary[row.Type] = { size: row.Size || '', count: row.TotalCount ?? null };
      }
    }

    const containers = parseJsonLines(ps.stdout)
      .map((c) => {
        const name = c?.Names || '';
        const st = statsByName.get(name) || {};
        const size = splitContainerSize(c?.Size);
        const mem = splitMemUsage(st.MemUsage);
        return {
          id: c?.ID || '',
          name,
          image: c?.Image || '',
          state: c?.State || 'unknown',
          status: c?.Status || '',
          health: c?.HealthStatus && c.HealthStatus !== '' ? c.HealthStatus : null,
          createdAt: c?.CreatedAt || '',
          ports: c?.Ports || '',
          project: (c?.Labels || '').match(/com\.docker\.compose\.project=([^,\s]+)/)?.[1] || '',
          service: (c?.Labels || '').match(/com\.docker\.compose\.service=([^,\s]+)/)?.[1] || '',
          sizeRw: size.rw,
          sizeRootFs: size.rootFs,
          cpuPerc: st.CPUPerc || null,
          memUsed: mem.memUsed,
          memLimit: mem.memLimit,
          memPerc: st.MemPerc || null,
          pids: st.PIDs || null,
        };
      })
      .sort((a, b) => {
        const running = (s) => (s.state === 'running' ? 0 : s.state === 'paused' || s.state === 'restarting' ? 1 : 2);
        const d = running(a) - running(b);
        if (d !== 0) return d;
        return a.name.localeCompare(b.name);
      });

    return {
      ok: true,
      error: null,
      generatedAt: now,
      summary: df.err ? null : summary,
      containers,
    };
  })();

  dockerCache.inflight = job;
  try {
    const payload = await job;
    dockerCache = { at: Date.now(), payload, inflight: null };
    return payload;
  } catch (err) {
    // nem deveria acontecer: o job nunca lanca, mas se lancar o painel nao quebra
    const payload = {
      ok: false,
      error: String(err?.message || err),
      generatedAt: now,
      summary: null,
      containers: [],
    };
    dockerCache = { at: Date.now(), payload, inflight: null };
    return payload;
  }
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  if (!/^(index\.html|style\.css|app\.js|theme\.js|favicon\.svg)$/.test(rel)) {
    sendText(res, 404, '404');
    return;
  }
  const file = path.join(PUBLIC_DIR, rel);
  try {
    const buf = await fsp.readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': buf.length,
    });
    res.end(buf);
  } catch {
    sendText(res, 404, '404');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(normalizeHost(req.headers.host))) {
      sendJson(res, 403, { error: 'host nao permitido' });
      return;
    }
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/state') {
      const state = await buildState();
      sendJson(res, 200, state);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/sys') {
      const sys = await collectSys(Date.now());
      sendJson(res, 200, sys);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/docker') {
      const docker = await collectDocker(Date.now());
      sendJson(res, 200, docker);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/favicon.svg') {
      await serveStatic(res, url.pathname);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(res, url.pathname);
      return;
    }
    sendJson(res, 405, { error: 'method not allowed' });
  } catch (err) {
    sendJson(res, 500, { error: String(err?.message || err), stale: lastGood });
  }
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const listeningPort = addr && typeof addr === 'object' ? addr.port : PORT;
  console.log(`[agents-panel] ouvindo em http://${HOST}:${listeningPort}`);
});
