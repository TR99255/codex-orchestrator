let currentState = {
  enabled: true,
  strategy: 'balanced',
  reasoningEffort: 'medium',
  model: '',
  useWorktree: false,
  timeoutSeconds: 300,
};

let toastTimer = null;
let clearConfirmTimer = null;
let clearConfirmArmed = false;
let isRefreshing = false;
let activeLogData = null;
let activeLogTab = 'output';
const expandedRunIds = new Set();
const FETCH_TIMEOUT_MS = 5000;
const STATE_CACHE_KEY = 'co_last_state_v1';

const apiFetch = (url, opts = {}) => {
  const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  if (opts.signal) return f(url, opts);
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const tid = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
  const reqOpts = ctrl ? { ...opts, signal: ctrl.signal } : opts;
  return Promise.resolve(f(url, reqOpts)).finally(() => {
    if (tid) clearTimeout(tid);
  });
};

function hydrateFromCache() {
  try {
    const raw = localStorage.getItem(STATE_CACHE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data?.state) renderState(data.state);
    if (data?.cli) renderCli(data.cli);
    if (data?.runs) renderRuns(data.runs);
  } catch {
    // ignore corrupt cache
  }
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2150);
}

function resetClearConfirm() {
  clearConfirmArmed = false;
  if (clearConfirmTimer) {
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = null;
  }
  const btn = document.getElementById('clearRunsBtn');
  if (btn) {
    btn.textContent = '清空';
    btn.classList.remove('danger-confirm');
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderState(state) {
  currentState = state;
  const enabled = Boolean(state.enabled);

  const heroCard = document.getElementById('heroCard');
  const headerDot = document.getElementById('headerDot');
  const masterToggle = document.getElementById('masterToggle');
  const statusText = document.getElementById('statusText');
  const statusDesc = document.getElementById('statusDesc');

  heroCard.classList.toggle('active', enabled);
  headerDot.classList.toggle('active', enabled);
  masterToggle.classList.toggle('on', enabled);
  masterToggle.setAttribute('aria-checked', String(enabled));

  document.getElementById('strategyCard')?.classList.toggle('dimmed', !enabled);
  document.getElementById('paramsCard')?.classList.toggle('dimmed', !enabled);

  const quotaHighWarn = document.getElementById('quotaHighWarn');
  if (quotaHighWarn) {
    const showQuotaWarn = state.strategy === 'quota_saver' && state.reasoningEffort === 'high';
    quotaHighWarn.classList.toggle('hidden', !showQuotaWarn);
  }

  const highWarn = document.getElementById('highTimeoutWarn');
  if (highWarn) {
    const showWarn = state.reasoningEffort === 'high' && Number(state.timeoutSeconds) < 600;
    highWarn.classList.toggle('hidden', !showWarn);
  }

  if (enabled) {
    statusText.textContent = '已开启 · 双引擎协同中';
    statusDesc.textContent =
      'Antigravity 主导架构规划与最终验收，按下方策略自动调度本机 Codex CLI 执行或互审。';
  } else {
    statusText.textContent = '已关闭 · 单兵模式';
    statusDesc.textContent =
      '仅由 Antigravity 独立完成任务，不会自动调用 Codex CLI（手动点名除外）。';
  }

  document.querySelectorAll('#strategyGroup .strategy-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.strategy === state.strategy);
  });

  document.querySelectorAll('#effortGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.effort === state.reasoningEffort);
  });

  document.querySelectorAll('#timeoutGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.timeout) === Number(state.timeoutSeconds));
  });

  const modelInput = document.getElementById('modelInput');
  if (modelInput && document.activeElement !== modelInput) {
    modelInput.value = state.model || '';
  }

  const wtToggle = document.getElementById('worktreeToggle');
  wtToggle.classList.toggle('on', Boolean(state.useWorktree));
  wtToggle.setAttribute('aria-checked', String(Boolean(state.useWorktree)));
}

function renderCli(cli) {
  if (!cli) return;
  document.getElementById('dotCli').className = `dot ${cli.cliReady ? 'ok' : 'err'}`;
  document.getElementById('dotHost').className = `dot ${cli.hasHost ? 'ok' : 'err'}`;
  document.getElementById('dotAuth').className = `dot ${cli.hasAuth ? 'ok' : 'err'}`;
  const authItem = document.getElementById('authHealthItem');
  if (authItem && cli.authDetail) {
    authItem.title = cli.authDetail;
  }
  document.getElementById('cliPathNote').textContent = cli.cliReady
    ? `CLI 路径：${cli.cliPath}`
    : '未检测到可用 codex CLI，请先安装 ~/.local/bin/codex/codex.exe 或全局 codex';
}

function formatRunningElapsed(startedAt) {
  if (!startedAt) return '...';
  const startMs = Date.parse(startedAt);
  if (Number.isNaN(startMs)) return '...';
  const sec = Math.max(0, Math.round((Date.now() - startMs) / 1000));
  return `${sec}s`;
}

function renderRuns(runs) {
  const listEl = document.getElementById('runsList');
  const summaryEl = document.getElementById('runsSummary');
  const clearBtn = document.getElementById('clearRunsBtn');
  if (!Array.isArray(runs) || runs.length === 0) {
    if (summaryEl) summaryEl.textContent = '';
    if (clearBtn) clearBtn.style.display = 'none';
    resetClearConfirm();
    listEl.innerHTML =
      '<div class="empty-tip">暂无调度记录。开启开关后派发任务给 Codex 将在此实时显示。</div>';
    return;
  }

  const runningCount = runs.filter((r) => r.status === 'running').length;
  const okCount = runs.filter((r) => r.status !== 'running' && Number(r.exitCode) === 0).length;
  const failCount = runs.length - runningCount - okCount;
  if (summaryEl) {
    const parts = [];
    if (runningCount > 0) parts.push(`运行中 ${runningCount}`);
    if (okCount > 0) parts.push(`成功 ${okCount}`);
    if (failCount > 0) parts.push(`失败 ${failCount}`);
    summaryEl.textContent = parts.join(' · ');
  }
  if (clearBtn) clearBtn.style.display = '';

  const liveIds = new Set(runs.map((r) => r && r.id).filter(Boolean));
  for (const id of expandedRunIds) {
    if (!liveIds.has(id)) expandedRunIds.delete(id);
  }

  listEl.innerHTML = runs
    .map((r) => {
      const isRunning = r.status === 'running';
      const ok = !isRunning && Number(r.exitCode) === 0;
      const modeMap = { plan: '方案评审', review: '代码审查', implement: '代码实现' };
      const modeLabel = modeMap[r.mode] || r.mode || 'task';
      const rawTime = isRunning ? r.startedAt : r.finishedAt;
      const timeStr = rawTime ? String(rawTime).replace('T', ' ').slice(5, 19) : '';
      const effortBadge = r.reasoningEffort
        ? `<span class="badge effort">${escapeHtml(r.reasoningEffort)}</span>`
        : '';

      let statusBadge = '';
      if (isRunning) {
        statusBadge = '<span class="badge running">运行中</span>';
      } else if (r.status === 'aborted') {
        statusBadge = '<span class="badge fail">已中止</span>';
      } else if (r.status === 'interrupted') {
        statusBadge = '<span class="badge fail">已中断</span>';
      } else if (ok) {
        statusBadge = '<span class="badge ok">成功</span>';
      } else {
        statusBadge = `<span class="badge fail">失败(${escapeHtml(r.exitCode ?? '?')})</span>`;
      }

      const elapsedLabel = isRunning ? formatRunningElapsed(r.startedAt) : `${escapeHtml(r.elapsedSec ?? '?')}s`;
      const actionBtns = isRunning
        ? `<button class="copy-path-btn abort-btn" type="button" data-abort-id="${escapeHtml(r.id)}" title="中止正在运行的 Codex 任务">中止</button>`
        : `
          <button class="copy-path-btn view-log-btn" type="button" data-log-id="${escapeHtml(r.id)}" title="查看完整输出或错误日志">报告</button>
          ${r.outputFile ? `<button class="copy-path-btn" type="button" data-copy-path="${escapeHtml(r.outputFile)}" title="复制输出报告路径">复制路径</button>` : ''}
        `;

      return `
        <div class="run-item ${isRunning ? 'is-running' : ''}">
          <div class="run-top">
            <div class="run-badges">
              <span class="badge mode">${escapeHtml(modeLabel)}</span>
              ${statusBadge}
              ${effortBadge}
              <span class="run-meta">${escapeHtml(r.taskId || '')}</span>
            </div>
            <div class="run-right">
              <span class="run-meta">${elapsedLabel} · ${escapeHtml(timeStr)}</span>
              ${actionBtns}
            </div>
          </div>
          ${r.preview ? `<div class="run-preview ${expandedRunIds.has(r.id) ? 'expanded' : ''}" data-preview-id="${escapeHtml(r.id)}" title="点击展开或收起">${escapeHtml(r.preview)}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderLogModalBody() {
  const bodyEl = document.getElementById('logModalBody');
  if (!bodyEl || !activeLogData) return;
  const block = activeLogTab === 'stderr' ? activeLogData.stderr : activeLogData.output;
  if (!block || !block.exists || !block.content) {
    bodyEl.textContent = activeLogTab === 'stderr' ? '无错误日志输出。' : '未生成输出报告文件。';
  } else {
    bodyEl.textContent = block.truncated
      ? `${block.content}\n\n[内容已截断，完整文件见：${activeLogTab === 'stderr' ? activeLogData.stderrFile : activeLogData.outputFile}]`
      : block.content;
  }
  document.querySelectorAll('.modal-tabs .tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeLogTab);
  });
}

async function openLogModal(runId) {
  const modal = document.getElementById('logModal');
  const titleEl = document.getElementById('logModalTitle');
  const bodyEl = document.getElementById('logModalBody');
  if (!modal) return;
  titleEl.textContent = '加载报告中...';
  bodyEl.textContent = '正在读取日志...';
  modal.classList.remove('hidden');

  try {
    const res = await apiFetch('/api/runs/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: runId }),
    });
    const data = await res.json();
    if (!data?.ok) {
      titleEl.textContent = '读取失败';
      bodyEl.textContent = data?.error || '无法读取日志';
      return;
    }
    activeLogData = data;
    titleEl.textContent = `调度报告 · ${data.taskId || runId}`;
    activeLogTab = data.output?.exists && data.output?.content ? 'output' : 'stderr';
    renderLogModalBody();
  } catch {
    titleEl.textContent = '读取失败';
    bodyEl.textContent = '请求日志接口失败';
  }
}

async function fetchAll(manual = false) {
  if (isRefreshing) return;
  if (!manual && document.hidden) return;
  isRefreshing = true;
  const refreshBtn = document.getElementById('refreshBtn');
  if (manual && refreshBtn) refreshBtn.classList.add('spinning');
  try {
    const url = manual ? '/api/state?force=1' : '/api/state';
    const res = await apiFetch(url, { cache: 'no-store' });
    const data = await res.json();
    if (data?.state) renderState(data.state);
    if (data?.cli) renderCli(data.cli);
    if (data?.runs) renderRuns(data.runs);
    try { localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(data)); } catch {}
    if (manual) showToast('状态已刷新');
  } catch (err) {
    if (manual) showToast(err?.name === 'AbortError' ? '读取状态超时' : '读取状态失败');
  } finally {
    isRefreshing = false;
    if (refreshBtn) refreshBtn.classList.remove('spinning');
  }
}

async function patchState(patch, toastMsg) {
  try {
    const res = await apiFetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) {
      showToast(data?.error || `保存配置失败（HTTP ${res.status}）`);
      return;
    }
    if (data?.state) renderState(data.state);
    if (data?.cli) renderCli(data.cli);
    if (toastMsg) showToast(toastMsg);
  } catch {
    showToast('保存配置失败');
  }
}

document.getElementById('masterToggle').addEventListener('click', () => {
  const next = !currentState.enabled;
  patchState({ enabled: next }, next ? '已开启双引擎协同模式' : '已切换为单兵模式');
});

document.getElementById('strategyGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.strategy-btn');
  if (!btn) return;
  patchState({ strategy: btn.dataset.strategy }, '协作策略已更新');
});

document.getElementById('effortGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.pill-btn');
  if (!btn) return;
  patchState({ reasoningEffort: btn.dataset.effort }, `推理档位：${btn.dataset.effort}`);
});

document.getElementById('timeoutGroup').addEventListener('click', (e) => {
  const btn = e.target.closest('.pill-btn');
  if (!btn) return;
  patchState({ timeoutSeconds: Number(btn.dataset.timeout) }, '超时设置已更新');
});

document.getElementById('worktreeToggle').addEventListener('click', () => {
  const next = !currentState.useWorktree;
  patchState({ useWorktree: next }, next ? '已开启 Git Worktree 隔离' : '已关闭 Git Worktree 隔离');
});

document.getElementById('quickEffortMediumBtn')?.addEventListener('click', () => {
  patchState({ reasoningEffort: 'medium' }, '已切换为 Medium 均衡档位');
});

document.getElementById('quickTimeout600Btn')?.addEventListener('click', () => {
  patchState({ timeoutSeconds: 600 }, '已将超时调整为 10 分钟');
});

document.getElementById('saveModelBtn')?.addEventListener('click', () => {
  const val = (document.getElementById('modelInput')?.value || '').trim();
  patchState({ model: val }, val ? `默认模型已设为 ${val}` : '已恢复跟随 CLI 默认模型');
});

document.getElementById('modelInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    document.getElementById('saveModelBtn')?.click();
  }
});

document.getElementById('refreshBtn').addEventListener('click', () => {
  fetchAll(true);
});

document.getElementById('runsList').addEventListener('click', async (e) => {
  const abortBtn = e.target.closest('.abort-btn');
  if (abortBtn) {
    const id = abortBtn.dataset.abortId;
    if (id) {
      try {
        const res = await apiFetch('/api/runs/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        const data = await res.json();
        if (data?.ok) {
          if (data.runs) renderRuns(data.runs);
          showToast('已中止该任务');
        } else {
          showToast(data?.error || '中止失败');
        }
      } catch {
        showToast('中止请求失败');
      }
    }
    return;
  }

  const logBtn = e.target.closest('.view-log-btn');
  if (logBtn) {
    const id = logBtn.dataset.logId;
    if (id) openLogModal(id);
    return;
  }

  const copyBtn = e.target.closest('.copy-path-btn');
  if (copyBtn) {
    const p = copyBtn.dataset.copyPath;
    if (p) {
      try {
        await navigator.clipboard.writeText(p);
        showToast('已复制报告路径');
      } catch {
        showToast('复制失败，请手动查看路径');
      }
    }
    return;
  }

  const previewEl = e.target.closest('.run-preview');
  if (previewEl) {
    const pid = previewEl.dataset.previewId;
    const expanded = previewEl.classList.toggle('expanded');
    if (pid) {
      if (expanded) expandedRunIds.add(pid);
      else expandedRunIds.delete(pid);
    }
  }
});

document.getElementById('closeLogModalBtn')?.addEventListener('click', () => {
  document.getElementById('logModal')?.classList.add('hidden');
});

document.getElementById('logModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'logModal') {
    document.getElementById('logModal')?.classList.add('hidden');
  }
});

document.querySelector('.modal-tabs')?.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.tab-btn');
  if (!tabBtn) return;
  activeLogTab = tabBtn.dataset.tab;
  renderLogModalBody();
});

document.getElementById('clearRunsBtn').addEventListener('click', async () => {
  const btn = document.getElementById('clearRunsBtn');
  if (!clearConfirmArmed) {
    clearConfirmArmed = true;
    btn.textContent = '确认清空？';
    btn.classList.add('danger-confirm');
    clearConfirmTimer = setTimeout(resetClearConfirm, 3400);
    return;
  }
  resetClearConfirm();
  try {
    const res = await apiFetch('/api/runs/clear', { method: 'POST' });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
    renderRuns([]);
    showToast('已清空调度记录');
  } catch (err) {
    showToast(err?.message ? `清空失败：${err.message}` : '清空失败');
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) fetchAll(false);
});

hydrateFromCache();
fetchAll(false);
setInterval(() => fetchAll(false), 7800);
