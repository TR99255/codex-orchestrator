/**
 * Codex 双引擎协同（codex-orchestrator）Sidecar 控制面板后端 v1.1.3
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOME = homedir();
const CONFIG_DIR = join(HOME, '.gemini', 'config');
const STATE_FILE = join(CONFIG_DIR, 'codex-orchestrator-state.json');
const RUNS_FILE = join(CONFIG_DIR, 'codex-orchestrator-runs.json');
const MAX_LOG_BYTES = 65536;
const MAX_RUNS_RETURN = 24;
const CLI_HEALTH_TTL_MS = 15000;
const staticFileCache = new Map();
let cliHealthCache = null; // { ts, value }

function readStaticCached(filePath) {
  const st = statSync(filePath);
  const hit = staticFileCache.get(filePath);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    return hit.content;
  }
  const content = readFileSync(filePath, 'utf-8');
  staticFileCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, content });
  return content;
}

const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
};

const DEFAULT_STATE = {
  enabled: true,
  strategy: 'quota_saver',
  reasoningEffort: 'medium',
  model: '',
  useWorktree: false,
  timeoutSeconds: 300,
  updatedAt: null,
};

function ensureConfigDir() {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

function atomicWriteJson(filePath, payload) {
  ensureConfigDir();
  const suffix = Math.random().toString(36).slice(2, 9);
  const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}.${suffix}`;
  try {
    writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
    renameSync(tmpFile, filePath);
  } catch (err) {
    try { unlinkSync(tmpFile); } catch { /* ignore cleanup failure */ }
    throw err;
  }
}

function sanitizeModel(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return '';
  if (!/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) return '';
  return trimmed;
}

function loadState() {
  try {
    if (!existsSync(STATE_FILE)) return saveState(DEFAULT_STATE);
    const raw = readFileSync(STATE_FILE, 'utf-8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_STATE.enabled,
      strategy: ['balanced', 'quota_saver', 'strict_review'].includes(parsed.strategy)
        ? parsed.strategy
        : DEFAULT_STATE.strategy,
      reasoningEffort: ['low', 'medium', 'high'].includes(parsed.reasoningEffort)
        ? parsed.reasoningEffort
        : DEFAULT_STATE.reasoningEffort,
      model: sanitizeModel(parsed.model),
      useWorktree: Boolean(parsed.useWorktree),
      timeoutSeconds: [180, 300, 600].includes(Number(parsed.timeoutSeconds))
        ? Number(parsed.timeoutSeconds)
        : DEFAULT_STATE.timeoutSeconds,
      updatedAt: parsed.updatedAt || null,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveState(next) {
  const payload = {
    ...DEFAULT_STATE,
    ...next,
    model: sanitizeModel(next?.model),
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(STATE_FILE, payload);
  return payload;
}

function isProcessAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function loadRunsRaw() {
  try {
    if (!existsSync(RUNS_FILE)) return [];
    const raw = readFileSync(RUNS_FILE, 'utf-8').replace(/^\uFEFF/, '');
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    return parsed ? [parsed] : [];
  } catch {
    return [];
  }
}

function loadRuns() {
  const list = loadRunsRaw().slice(0, MAX_RUNS_RETURN);
  return list.map((item) => {
    if (item && item.status === 'running' && !isProcessAlive(item.pid)) {
      return {
        ...item,
        status: 'interrupted',
        preview: item.preview === '正在执行中...' ? '进程已结束（可能被外部中断）' : item.preview,
      };
    }
    return item;
  });
}

function readLimitedText(filePath) {
  if (!filePath || typeof filePath !== 'string' || !existsSync(filePath)) {
    return { exists: false, truncated: false, content: '' };
  }
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return { exists: false, truncated: false, content: '' };
    const buf = readFileSync(filePath);
    const truncated = buf.length > MAX_LOG_BYTES;
    const slice = truncated ? buf.subarray(0, MAX_LOG_BYTES) : buf;
    return {
      exists: true,
      truncated,
      content: slice.toString('utf-8').replace(/^\uFEFF/, ''),
    };
  } catch {
    return { exists: false, truncated: false, content: '' };
  }
}

function checkAuthHealth(authFile) {
  if (!existsSync(authFile)) {
    return { valid: false, detail: '未找到 ~/.codex/auth.json' };
  }
  try {
    const raw = readFileSync(authFile, 'utf-8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, detail: 'auth.json 格式无效' };
    }
    const hasTokens = Boolean(
      parsed.OPENAI_API_KEY ||
      parsed.tokens?.access_token ||
      parsed.tokens?.id_token ||
      parsed.tokens?.refresh_token ||
      parsed.access_token,
    );
    if (!hasTokens) {
      return { valid: false, detail: 'auth.json 缺少有效凭据' };
    }
    return { valid: true, detail: '已登录' };
  } catch {
    return { valid: false, detail: 'auth.json 解析失败' };
  }
}

function findInPath(candidates) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(';').map((d) => d.trim()).filter(Boolean);
  for (const dir of dirs) {
    for (const name of candidates) {
      const full = join(dir, name);
      if (existsSync(full)) return full;
    }
  }
  return '';
}

function findCodexDesktopExe() {
  const localAppData = process.env.LOCALAPPDATA || join(HOME, 'AppData', 'Local');
  const binRoot = join(localAppData, 'OpenAI', 'Codex', 'bin');
  if (!existsSync(binRoot)) return '';
  try {
    const candidates = [];
    for (const entry of readdirSync(binRoot)) {
      const exe = join(binRoot, entry, 'codex.exe');
      if (existsSync(exe)) {
        try {
          const st = statSync(exe);
          if (st.isFile()) candidates.push({ exe, mtimeMs: st.mtimeMs });
        } catch {
          // 忽略不可读项
        }
      }
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return candidates[0]?.exe || '';
  } catch {
    return '';
  }
}

function detectCliHealth() {
  const standaloneDir = join(HOME, '.local', 'bin', 'codex');
  const standaloneExe = join(standaloneDir, 'codex.exe');
  const standaloneHost = join(standaloneDir, 'codex-code-mode-host.exe');
  const sandboxExe = join(HOME, '.codex', '.sandbox-bin', 'codex.exe');
  const desktopExe = findCodexDesktopExe();
  const appData = process.env.APPDATA || join(HOME, 'AppData', 'Roaming');
  const npmJs = join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  const npmMjs = join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.mjs');
  const npmCmd = join(appData, 'npm', 'codex.cmd');
  const authFile = join(HOME, '.codex', 'auth.json');

  const hasStandalone = existsSync(standaloneExe);
  const hasHost = existsSync(standaloneHost);
  const hasSandbox = existsSync(sandboxExe);
  const authCheck = checkAuthHealth(authFile);

  let cliPath = '';
  let cliReady = false;
  if (hasStandalone) {
    cliPath = standaloneExe;
    cliReady = true;
  } else if (hasSandbox) {
    cliPath = sandboxExe;
    cliReady = true;
  } else if (desktopExe) {
    cliPath = desktopExe;
    cliReady = true;
  } else if (existsSync(npmJs)) {
    cliPath = npmJs;
    cliReady = true;
  } else if (existsSync(npmMjs)) {
    cliPath = npmMjs;
    cliReady = true;
  } else if (existsSync(npmCmd)) {
    cliPath = npmCmd;
    cliReady = true;
  } else {
    const fromPath = findInPath(['codex.exe', 'codex.cmd']);
    if (fromPath) {
      cliPath = fromPath;
      cliReady = true;
    }
  }

  return {
    cliReady,
    cliPath,
    hasStandalone,
    hasHost,
    hasAuth: authCheck.valid,
    authDetail: authCheck.detail,
    stateFile: STATE_FILE,
  };
}

function detectCliHealthCached(force = false) {
  const now = Date.now();
  if (!force && cliHealthCache && now - cliHealthCache.ts < CLI_HEALTH_TTL_MS) {
    return cliHealthCache.value;
  }
  const value = detectCliHealth();
  cliHealthCache = { ts: now, value };
  return value;
}

const app = new SidecarApp();

app.page('/', () => new Response(readStaticCached(join(__dirname, 'index.html')), {
  contentType: 'text/html; charset=utf-8',
  headers: { 'Cache-Control': 'no-cache' },
}));

for (const [route, [file, type]] of Object.entries(STATIC)) {
  app.api(
    route,
    () => new Response(readStaticCached(join(__dirname, file)), {
      contentType: type,
      headers: { 'Cache-Control': 'no-cache' },
    }),
    'GET',
  );
}

app.api(
  '/api/state',
  (data) => {
    const force = data?.force === '1' || data?.force === 'true';
    return {
      ok: true,
      now: new Date().toISOString(),
      state: loadState(),
      cli: detectCliHealthCached(force),
      runs: loadRuns(),
    };
  },
  'GET',
);

app.api(
  '/api/state',
  (data) => {
    const current = loadState();
    const next = { ...current };

    if (typeof data?.enabled === 'boolean') {
      next.enabled = data.enabled;
    }
    if (['balanced', 'quota_saver', 'strict_review'].includes(data?.strategy)) {
      next.strategy = data.strategy;
    }
    if (['low', 'medium', 'high'].includes(data?.reasoningEffort)) {
      next.reasoningEffort = data.reasoningEffort;
    }
    if (typeof data?.model === 'string') {
      next.model = sanitizeModel(data.model);
    }
    if (typeof data?.useWorktree === 'boolean') {
      next.useWorktree = data.useWorktree;
    }
    if ([180, 300, 600].includes(Number(data?.timeoutSeconds))) {
      next.timeoutSeconds = Number(data.timeoutSeconds);
    }

    try {
      const saved = saveState(next);
      return {
        ok: true,
        state: saved,
        cli: detectCliHealthCached(true),
      };
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: `保存状态失败：${err?.message || '未知错误'}` }),
        { status: 500, contentType: 'application/json' },
      );
    }
  },
  'POST',
);

app.api(
  '/api/runs/log',
  (data) => {
    const id = typeof data?.id === 'string' ? data.id : '';
    if (!id) return { ok: false, error: '缺少任务 ID' };
    const runs = loadRunsRaw();
    const target = runs.find((r) => r && r.id === id);
    if (!target) return { ok: false, error: '未找到对应调度记录' };

    const outRes = readLimitedText(target.outputFile);
    const stderrPath =
      target.stderrFile ||
      (target.outputFile ? target.outputFile.replace(/\.[^.\\/]+$/, '.stderr.log') : '');
    const errRes = readLimitedText(stderrPath);

    return {
      ok: true,
      id,
      taskId: target.taskId || '',
      mode: target.mode || '',
      outputFile: target.outputFile || '',
      stderrFile: stderrPath,
      output: outRes,
      stderr: errRes,
    };
  },
  'POST',
);

app.api(
  '/api/runs/abort',
  (data) => {
    const id = typeof data?.id === 'string' ? data.id : '';
    if (!id) return { ok: false, error: '缺少任务 ID' };
    const runs = loadRunsRaw();
    const idx = runs.findIndex((r) => r && r.id === id);
    if (idx === -1) return { ok: false, error: '未找到对应调度记录' };

    const target = runs[idx];
    const pid = Number(target.pid);
    if (target.status !== 'running' || !Number.isInteger(pid) || pid <= 0) {
      return { ok: false, error: '该任务当前未在运行' };
    }

    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        timeout: 5000,
      });
    } catch {
      // 进程可能刚好已退出
    }

    runs[idx] = {
      ...target,
      status: 'aborted',
      exitCode: 130,
      preview: '已从侧边栏手动中止',
      finishedAt: new Date().toISOString(),
    };
    atomicWriteJson(RUNS_FILE, runs);
    return { ok: true, runs: loadRuns() };
  },
  'POST',
);

app.api(
  '/api/runs/clear',
  () => {
    try {
      atomicWriteJson(RUNS_FILE, []);
      return { ok: true, runs: [] };
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: `清空记录失败：${err?.message || '未知错误'}` }),
        { status: 500, contentType: 'application/json' },
      );
    }
  },
  'POST',
);

if (!existsSync(STATE_FILE)) {
  try {
    saveState(DEFAULT_STATE);
  } catch {
    // 忽略首次落盘失败，待后续手动保存
  }
}

app.run();
