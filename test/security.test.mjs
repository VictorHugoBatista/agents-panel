import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, '..', 'server.mjs');

let child;
let port;
let tmpHome;

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [SERVER], {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: '0',
        HOME: tmpHome,
        NODE_NO_WARNINGS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`servidor nao iniciou: ${stderr}`)), 5000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/ouvindo em http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!port) reject(new Error(`servidor saiu com codigo ${code}: ${stderr}`));
    });
  });
}

function request(urlPath, { method = 'GET', host, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(host !== undefined ? { Host: host } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, headers: res.headers, body });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function rawRequest(payload) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write(payload);
    });
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      data += chunk;
    });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });
}

before(async () => {
  tmpHome = await mkdtemp(path.join(os.tmpdir(), 'agents-panel-test-'));
  port = await startServer();
});

after(async () => {
  if (child && !child.killed) child.kill('SIGTERM');
  if (tmpHome) await rm(tmpHome, { recursive: true, force: true });
});

test('reproduz DNS rebinding: Host externo e recusado com 403', async () => {
  for (const host of ['attacker.example', `attacker.example:${port}`, '127.0.0.1.attacker.example']) {
    for (const urlPath of ['/api/state', '/api/sys']) {
      const res = await request(urlPath, { host });
      assert.equal(res.status, 403, `Host ${host} deveria ser recusado em ${urlPath}`);
      const json = JSON.parse(res.body);
      assert.equal(json.error, 'host nao permitido');
      assert.equal(json.sessions, undefined);
      assert.equal(json.temps, undefined);
    }
  }
});

test('aceita Host loopback legitimo', async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    const res = await request('/api/state', { host });
    assert.equal(res.status, 200, `Host ${host} deveria ser aceito`);
    const json = JSON.parse(res.body);
    assert.ok(Array.isArray(json.sessions));
  }
  const sys = await request('/api/sys', { host: `127.0.0.1:${port}` });
  assert.equal(sys.status, 200);
  const sysJson = JSON.parse(sys.body);
  assert.ok(sysJson.cpu && sysJson.memory);
});

test('rejeita requisicao sem cabecalho Host', async () => {
  const res = await rawRequest('GET /api/state HTTP/1.0\r\n\r\n');
  assert.match(res, /^HTTP\/1\.1 403 /);
  assert.doesNotMatch(res, /"sessions"/);
});

test('envia cabecalhos de seguranca em paginas e API', async () => {
  for (const urlPath of ['/', '/app.js', '/api/state', '/api/sys']) {
    const res = await request(urlPath, { host: `127.0.0.1:${port}` });
    assert.equal(res.status, 200, urlPath);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', urlPath);
    assert.equal(res.headers['x-frame-options'], 'DENY', urlPath);
    assert.equal(res.headers['referrer-policy'], 'no-referrer', urlPath);
    const csp = res.headers['content-security-policy'];
    assert.ok(csp, `CSP ausente em ${urlPath}`);
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.doesNotMatch(csp, /unsafe-inline.*script|script[^;]*unsafe-inline/);
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
});

test('pagina nao usa script inline (compativel com script-src self)', async () => {
  const res = await request('/', { host: `127.0.0.1:${port}` });
  const html = res.body;
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.match(html, /<script src="\/theme\.js"><\/script>/);
  const theme = await request('/theme.js', { host: `127.0.0.1:${port}` });
  assert.equal(theme.status, 200);
  assert.match(theme.headers['content-type'], /text\/javascript/);
});

test('mantem whitelist de arquivos estaticos e bloqueia escrita', async () => {
  for (const urlPath of ['/server.mjs', '/../server.mjs', '/%2e%2e/server.mjs', '/nope.txt']) {
    const res = await request(urlPath, { host: `127.0.0.1:${port}` });
    assert.equal(res.status, 404, urlPath);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  }
  const post = await request('/api/state', { method: 'POST', host: `127.0.0.1:${port}` });
  assert.equal(post.status, 405);
  const postSys = await request('/api/sys', { method: 'POST', host: `127.0.0.1:${port}` });
  assert.equal(postSys.status, 405);
});
