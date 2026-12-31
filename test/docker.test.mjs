import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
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

function request(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    req.end();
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

/* Vale para qualquer máquina: com docker instalado devolve ok:true com a
 * lista; sem docker (ou sem daemon) devolve ok:false com mensagem — e em
 * nenhum dos casos o endpoint estoura 500 ou derruba o processo. */
test('/api/docker responde JSON com formato estavel', async () => {
  const res = await request('/api/docker');
  assert.equal(res.status, 200);
  const json = JSON.parse(res.body);
  assert.equal(typeof json.ok, 'boolean');
  if (json.ok) {
    assert.ok(Array.isArray(json.containers));
    for (const c of json.containers) {
      assert.ok(c.name);
      assert.ok(typeof c.state === 'string');
      assert.ok('sizeRw' in c && 'memPerc' in c && 'cpuPerc' in c);
    }
  } else {
    assert.ok(typeof json.error === 'string' && json.error.length > 0);
    assert.deepEqual(json.containers, []);
  }
});

test('/api/docker com Host externo e recusado com 403', async () => {
  const res = await request('/api/docker');
  // sanity da porta correta; o 403 de verdade precisa de outro host
  assert.equal(res.status, 200);
  const req = http.request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/docker',
      method: 'GET',
      headers: { Host: 'attacker.example' },
    },
    (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        assert.equal(res.statusCode, 403);
        const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        assert.equal(json.error, 'host nao permitido');
      });
    }
  );
  req.on('error', assert.fail);
  req.end();
  await new Promise((r) => setTimeout(r, 100));
});
