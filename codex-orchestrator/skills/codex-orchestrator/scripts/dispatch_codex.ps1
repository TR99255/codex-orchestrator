<#
.SYNOPSIS
  Antigravity -> Codex CLI 双引擎调度脚本 (dispatch_codex.ps1) v1.1.1
.DESCRIPTION
  由 Antigravity 主导调用本机 Codex CLI（非交互模式 codex exec），
  自动读取侧边栏开关面板配置（~/.gemini/config/codex-orchestrator-state.json），
  支持 plan / review / implement 三种模式，实时写入运行中与完成状态至
  ~/.gemini/config/codex-orchestrator-runs.json 供侧边栏展示。
#>

[CmdletBinding()]
param(
  [ValidateSet("plan", "review", "implement")]
  [string]$Mode = "plan",

  [Parameter(Mandatory = $true)]
  [string]$WorkDir,

  [string]$TaskId = "",

  [string]$Prompt = "",

  [string]$PromptFile = "",

  [string]$Model = "",

  [ValidateSet("", "low", "medium", "high", "xhigh")]
  [string]$ReasoningEffort = "",

  [string]$OutputFile = "",

  [switch]$UseWorktree,

  [switch]$PersistSession,

  [switch]$Ephemeral,

  [switch]$NoSkipGitCheck,

  [int]$TimeoutSeconds = 0
)

$ErrorActionPreference = "Stop"
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$configDir = Join-Path $env:USERPROFILE ".gemini\config"
$stateFile = Join-Path $configDir "codex-orchestrator-state.json"
$runsFile  = Join-Path $configDir "codex-orchestrator-runs.json"
$logsDir   = Join-Path $configDir "codex-orchestrator-logs"

# 读取侧边栏面板默认配置
$panelState = $null
if (Test-Path $stateFile) {
  try {
    $panelState = Get-Content -Path $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {}
}

if ([string]::IsNullOrWhiteSpace($ReasoningEffort)) {
  if ($panelState -and -not [string]::IsNullOrWhiteSpace($panelState.reasoningEffort)) {
    $ReasoningEffort = [string]$panelState.reasoningEffort
  } else {
    $ReasoningEffort = "medium"
  }
}

if ([string]::IsNullOrWhiteSpace($Model)) {
  if ($panelState -and -not [string]::IsNullOrWhiteSpace($panelState.model)) {
    $Model = ([string]$panelState.model).Trim()
  }
}
if (-not [string]::IsNullOrWhiteSpace($Model)) {
  $Model = $Model.Trim()
  if ($Model.Length -gt 80 -or $Model -notmatch '^[a-zA-Z0-9._:/-]+$') {
    throw "无效的模型名称格式: $Model"
  }
}

if (-not $PSBoundParameters.ContainsKey("UseWorktree") -and $panelState -and $panelState.useWorktree -eq $true -and $Mode -eq "implement") {
  $UseWorktree = $true
}

if ($TimeoutSeconds -le 0) {
  if ($panelState -and $panelState.timeoutSeconds -gt 0) {
    $TimeoutSeconds = [int]$panelState.timeoutSeconds
  } else {
    $TimeoutSeconds = 300
  }
}

function Resolve-CodexLaunch {
  $localStandalone = Join-Path $env:USERPROFILE ".local\bin\codex\codex.exe"
  if (Test-Path $localStandalone) {
    return @{ Kind = "exe"; File = $localStandalone; PrefixArgs = @() }
  }

  $sandboxBin = Join-Path $env:USERPROFILE ".codex\.sandbox-bin\codex.exe"
  if (Test-Path $sandboxBin) {
    return @{ Kind = "exe"; File = $sandboxBin; PrefixArgs = @() }
  }

  $desktopBinRoot = Join-Path $env:LOCALAPPDATA "OpenAI\Codex\bin"
  if (Test-Path $desktopBinRoot) {
    $desktopExe = Get-ChildItem -Path $desktopBinRoot -Filter "codex.exe" -Recurse -File -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($desktopExe -and (Test-Path $desktopExe.FullName)) {
      return @{ Kind = "exe"; File = $desktopExe.FullName; PrefixArgs = @() }
    }
  }

  # 优先尝试定位 npm 全局安装的实际 JS 入口，直接用 node.exe 启动，规避 cmd /c 命令注入与 .ps1 无法启动问题
  $nodeCmd = Get-Command "node.exe" -ErrorAction SilentlyContinue
  if (-not $nodeCmd) { $nodeCmd = Get-Command "node" -ErrorAction SilentlyContinue }
  if ($nodeCmd -and (Test-Path $nodeCmd.Source)) {
    $npmCandidates = @(
      (Join-Path $env:APPDATA "npm\node_modules\@openai\codex\bin\codex.js"),
      (Join-Path $env:APPDATA "npm\node_modules\@openai\codex\bin\codex.mjs")
    )
    foreach ($entry in $npmCandidates) {
      if (Test-Path $entry) {
        return @{ Kind = "node"; File = $nodeCmd.Source; PrefixArgs = @($entry) }
      }
    }
  }

  $fromPath = Get-Command "codex" -All -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandType -eq "Application" -and $_.Source -and (Test-Path $_.Source) -and ($_.Source -notmatch '\.ps1$')
  } | Select-Object -First 1
  if ($fromPath) {
    if ($fromPath.Source -match '\.(cmd|bat)$') {
      return @{ Kind = "cmd"; File = $fromPath.Source; PrefixArgs = @() }
    }
    return @{ Kind = "exe"; File = $fromPath.Source; PrefixArgs = @() }
  }

  $npmBin = Join-Path $env:APPDATA "npm\codex.cmd"
  if (Test-Path $npmBin) {
    return @{ Kind = "cmd"; File = $npmBin; PrefixArgs = @() }
  }

  throw "未找到可用的 codex CLI。请确认已安装 ~/.local/bin/codex/codex.exe、全局 codex CLI 或 OpenAI Codex 桌面端。"
}

function Test-GitRepository([string]$PathToCheck) {
  try {
    $gitCmd = Get-Command "git" -ErrorAction SilentlyContinue
    if (-not $gitCmd) { return $false }
    $out = & $gitCmd.Source -C $PathToCheck rev-parse --is-inside-work-tree 2>$null
    return ($LASTEXITCODE -eq 0 -and $out -and $out.Trim() -eq "true")
  } catch {
    return $false
  }
}

function Join-CommandArgs([string[]]$ArgItems) {
  $escaped = foreach ($a in $ArgItems) {
    if ($null -eq $a -or $a.Length -eq 0) {
      '""'
    } elseif ($a -match '[\s"]') {
      '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
    } else {
      $a
    }
  }
  return ($escaped -join ' ')
}

function Assert-SafeCmdArgs([string[]]$ArgItems) {
  foreach ($a in $ArgItems) {
    if ($null -ne $a -and $a -match '[&|<>^%!\r\n]') {
      throw "通过 .cmd/.bat 启动 Codex 时检测到不安全的 CMD 元字符参数: $a。请改用独立版 codex.exe 或安装 node.exe。"
    }
  }
}

function Test-LocalTcpPort([string]$HostName, [int]$Port, [int]$TimeoutMs = 300) {
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect($HostName, $Port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    if ($client) { try { $client.Close() } catch {} }
  }
}

function Normalize-ProxyUrl([string]$RawProxy) {
  if ([string]::IsNullOrWhiteSpace($RawProxy)) { return $null }
  $v = $RawProxy.Trim()
  # 处理 "http=127.0.0.1:7890;https=127.0.0.1:7890" 格式
  if ($v -match 'https=([^;]+)') {
    $v = $Matches[1].Trim()
  } elseif ($v -match 'http=([^;]+)') {
    $v = $Matches[1].Trim()
  } elseif ($v.Contains(';')) {
    $v = ($v -split ';')[0].Trim()
  }
  if ($v -notmatch '^[a-zA-Z]+://') {
    $v = "http://$v"
  }
  return $v
}

function Resolve-FallbackHttpProxy {
  $candidates = New-Object System.Collections.Generic.List[string]
  $sysEnabled = $false
  $sysUrl = $null
  try {
    $reg = Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
    if ($reg) {
      $sysEnabled = ($reg.ProxyEnable -eq 1)
      $sysUrl = Normalize-ProxyUrl ([string]$reg.ProxyServer)
      if ($sysUrl) { $candidates.Add($sysUrl) }
    }
  } catch {}

  foreach ($port in @(12450, 7897, 7890, 10809, 10808, 2080, 1081)) {
    $u = "http://127.0.0.1:$port"
    if (-not $candidates.Contains($u)) { $candidates.Add($u) }
  }

  foreach ($cand in $candidates) {
    try {
      $uri = [System.Uri]$cand
      if ($uri.Host -and $uri.Port -gt 0 -and (Test-LocalTcpPort -HostName $uri.Host -Port $uri.Port)) {
        return @{
          Url           = $cand
          SystemEnabled = ($sysEnabled -and $cand -eq $sysUrl)
        }
      }
    } catch {}
  }
  return $null
}

function Test-RetryableNetworkError([string]$ErrText) {
  if ([string]::IsNullOrWhiteSpace($ErrText)) { return $false }
  if ($ErrText -match 'Unable to load site|blocked-icon|Ray ID') { return $false }
  return ($ErrText -match 'stream disconnected|connection reset|timed out|timeout|error sending request|tls|handshake|dns error|unexpected eof|channel closed|502 Bad Gateway|503 Service Unavailable|504 Gateway|broken pipe|forcibly closed')
}

function Format-StderrSummary([string]$ErrSource) {
  if ([string]::IsNullOrWhiteSpace($ErrSource)) { return "" }
  if ($ErrSource -match 'Unable to load site|blocked-icon') {
    $ipInfo = ""
    if ($ErrSource -match '\[IP:([^\|\]]+)') {
      $ip = $Matches[1].Trim()
      $ipKind = if ($ip.Contains(':')) { "IPv6" } else { "IPv4" }
      $ipInfo = "（${ipKind}: ${ip}）"
    }
    return "[网络拦截] 代理出口 IP${ipInfo} 被 OpenAI/Cloudflare 拦截，请切换干净的 IPv4 节点（美/日/新）后重试"
  }
  if (Test-RetryableNetworkError $ErrSource) {
    return "[网络波动] 与 OpenAI 通信中断或超时，请检查代理节点稳定性或切换节点后重试"
  }
  $lines = ($ErrSource -split "`r?`n") | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
  $tail = ($lines | Select-Object -Last 4) -join " | "
  $tail = ($tail.Trim() -replace '\s+', ' ')
  if ($tail.Length -gt 184) {
    $tail = $tail.Substring(0, 184) + "..."
  }
  if ($tail) { return "[stderr] $tail" }
  return ""
}

function Prune-OldLogs([string]$TargetDir, [int]$MaxFiles = 64) {
  try {
    if (-not (Test-Path $TargetDir)) { return }
    $files = Get-ChildItem -Path $TargetDir -File -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending
    if ($files -and $files.Count -gt $MaxFiles) {
      $files | Select-Object -Skip $MaxFiles | Remove-Item -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}

function Test-RunAborted([string]$TargetRunId) {
  if ([string]::IsNullOrWhiteSpace($TargetRunId) -or -not (Test-Path $runsFile)) { return $false }
  try {
    $raw = Get-Content -Path $runsFile -Raw -Encoding UTF8
    if ([string]::IsNullOrWhiteSpace($raw)) { return $false }
    $parsed = $raw.TrimStart([char]0xFEFF) | ConvertFrom-Json
    $items = if ($parsed -is [System.Array]) { @($parsed) } elseif ($parsed) { @($parsed) } else { @() }
    $hit = $items | Where-Object { $_.id -eq $TargetRunId } | Select-Object -First 1
    return ($null -ne $hit -and $hit.status -eq "aborted")
  } catch {
    return $false
  }
}

function Upsert-RunHistory($entry) {
  $mutex = $null
  $acquired = $false
  try {
    if (-not (Test-Path $configDir)) {
      New-Item -ItemType Directory -Path $configDir -Force | Out-Null
    }
    $mutex = New-Object System.Threading.Mutex($false, "Local\CodexOrchestrator_Runs_Mutex_v11")
    try {
      $acquired = $mutex.WaitOne(5000)
    } catch [System.Threading.AbandonedMutexException] {
      $acquired = $true
    }
    if (-not $acquired) {
      Write-Warning "获取运行记录互斥锁超时，本次跳过写入以避免并发覆盖。"
      return
    }

    $list = @()
    if (Test-Path $runsFile) {
      try {
        $raw = Get-Content -Path $runsFile -Raw -Encoding UTF8
        if (-not [string]::IsNullOrWhiteSpace($raw)) {
          $raw = $raw.TrimStart([char]0xFEFF)
          $parsed = $raw | ConvertFrom-Json
          if ($parsed -is [System.Array]) {
            $list = @($parsed)
          } elseif ($parsed) {
            $list = @($parsed)
          }
        }
      } catch {
        try {
          $corruptPath = "${runsFile}.corrupt.$(Get-Date -Format 'yyyyMMdd_HHmmss')"
          Move-Item -Path $runsFile -Destination $corruptPath -Force -ErrorAction SilentlyContinue
        } catch {}
        $list = @()
      }
    }

    $filtered = @($list | Where-Object { $_.id -ne $entry.id })
    $updated = @($entry) + $filtered
    if ($updated.Count -gt 32) {
      $updated = $updated[0..31]
    }
    $jsonOut = ConvertTo-Json -InputObject @($updated) -Depth 6
    $tmpFile = "${runsFile}.tmp.${PID}.$([System.Guid]::NewGuid().ToString('N').Substring(0,8))"
    try {
      [System.IO.File]::WriteAllText($tmpFile, $jsonOut, [System.Text.UTF8Encoding]::new($false))
      Move-Item -Path $tmpFile -Destination $runsFile -Force
    } catch {
      if (Test-Path $tmpFile) { Remove-Item -Path $tmpFile -Force -ErrorAction SilentlyContinue }
      throw
    }
  } catch {} finally {
    if ($acquired -and $mutex) {
      try { $mutex.ReleaseMutex() } catch {}
    }
    if ($mutex) {
      try { $mutex.Dispose() } catch {}
    }
  }
}

# 1. 校验工作目录
if (-not (Test-Path $WorkDir -PathType Container)) {
  throw "WorkDir 不存在或不是目录: $WorkDir"
}
$WorkDir = (Resolve-Path $WorkDir).Path

# 2. 解析提示词内容
if ([string]::IsNullOrWhiteSpace($Prompt) -and [string]::IsNullOrWhiteSpace($PromptFile)) {
  throw "必须提供 -Prompt 或 -PromptFile 之一。"
}

$promptText = ""
if (-not [string]::IsNullOrWhiteSpace($PromptFile)) {
  if (-not (Test-Path $PromptFile -PathType Leaf)) {
    throw "PromptFile 不存在: $PromptFile"
  }
  $promptText = Get-Content -Path $PromptFile -Raw -Encoding UTF8
}
if (-not [string]::IsNullOrWhiteSpace($Prompt)) {
  if ($promptText.Length -gt 0) {
    $promptText = $promptText + "`n`n" + $Prompt
  } else {
    $promptText = $Prompt
  }
}

# 3. 角色护栏与沙箱策略
$sandboxMode = "read-only"
$handoffNote = "主控 Antigravity 已完成跨机交接检查，请直接聚焦本次子任务，无需重复读取跨机交接目录。`n"
$roleHeader = ""
switch ($Mode) {
  "plan" {
    $sandboxMode = "read-only"
    $roleHeader = "[协作角色: Codex 方案评审与架构顾问 | 只读模式]`n${handoffNote}请勿修改任何文件。请基于当前工作区给出严谨的技术评估、潜在风险、替代方案与可执行建议。`n---`n"
  }
  "review" {
    $sandboxMode = "read-only"
    $roleHeader = "[协作角色: Codex 独立代码审查员 | 只读模式]`n${handoffNote}请勿修改任何文件。请按 [严重/中/低] 级别指出 Bug、边界条件缺陷、安全隐患和可维护性问题，并给出具体文件路径与修复建议。`n---`n"
  }
  "implement" {
    $sandboxMode = "workspace-write"
    $roleHeader = "[协作角色: Codex 专职实现工程师 | 工作区写入模式]`n${handoffNote}请严格遵守任务单中的允许修改范围与验收标准。完成后简明汇报：改动文件清单、核心改动说明、自测命令与结果、遗留风险。`n---`n"
  }
}
$finalPrompt = $roleHeader + $promptText

# 4. 准备输出与日志目录（默认集中存放，避免污染目标仓库 git status）
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
if ([string]::IsNullOrWhiteSpace($TaskId)) {
  $TaskId = "${Mode}_${timestamp}"
}
$safeTaskId = ($TaskId -replace '[^a-zA-Z0-9_\-]', '_')
$runId = "${safeTaskId}_${timestamp}"

if ([string]::IsNullOrWhiteSpace($OutputFile)) {
  if (-not (Test-Path $logsDir)) {
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
  }
  $OutputFile = Join-Path $logsDir "${runId}_output.md"
  Prune-OldLogs -TargetDir $logsDir -MaxFiles 64
} else {
  $outParent = Split-Path -Parent $OutputFile
  if ($outParent -and -not (Test-Path $outParent)) {
    New-Item -ItemType Directory -Path $outParent -Force | Out-Null
  }
}

$stderrLog = [System.IO.Path]::ChangeExtension($OutputFile, ".stderr.log")
$launchInfo = Resolve-CodexLaunch
$codexExe = $launchInfo.File

# 非 Git 仓库时自动降级关闭 Worktree，避免硬报错
if ($UseWorktree -and -not (Test-GitRepository $WorkDir)) {
  Write-Warning "目标目录不是 Git 仓库，已自动关闭 --worktree 隔离并在当前目录执行。"
  $UseWorktree = $false
}

# 5. 组装 codex exec 参数
$argsList = @(
  "exec",
  "-C", $WorkDir,
  "-s", $sandboxMode,
  "-c", 'windows.sandbox="unelevated"',
  "--color", "never",
  "-o", $OutputFile
)

if (-not [string]::IsNullOrWhiteSpace($ReasoningEffort)) {
  $argsList += @("-c", "model_reasoning_effort=`"$ReasoningEffort`"")
}
if (-not $NoSkipGitCheck -and -not $UseWorktree) {
  $argsList += "--skip-git-repo-check"
}
if ($Ephemeral -and -not $PersistSession) {
  $argsList += "--ephemeral"
}
if ($UseWorktree) {
  $argsList += "--worktree"
}
if (-not [string]::IsNullOrWhiteSpace($Model)) {
  $argsList += @("-m", $Model)
}
$argsList += "-"

Write-Output "=== CODEX DISPATCH START ==="
Write-Output "CodexExe : $codexExe"
Write-Output "Mode     : $Mode (sandbox=$sandboxMode, effort=$ReasoningEffort, model=$(if ($Model) { $Model } else { 'default' }))"
Write-Output "WorkDir  : $WorkDir"
Write-Output "TaskId   : $safeTaskId"
Write-Output "OutFile  : $OutputFile"

$startedAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$exitCode = 1
$runStatus = "failed"
$outputPreview = ""
$stderrText = ""
$procPid = $null

$hasEnvProxy = (-not [string]::IsNullOrWhiteSpace($env:HTTPS_PROXY)) -or (-not [string]::IsNullOrWhiteSpace($env:HTTP_PROXY)) -or (-not [string]::IsNullOrWhiteSpace($env:ALL_PROXY))
$fallbackProxy = if (-not $hasEnvProxy) { Resolve-FallbackHttpProxy } else { $null }
$useProxyThisAttempt = ($fallbackProxy -and $fallbackProxy.SystemEnabled)
$maxAttempts = 2

try {
  for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
  $proc = $null
  $stdinWriter = $null
  $attemptProxy = if ($useProxyThisAttempt -and $fallbackProxy) { $fallbackProxy.Url } else { $null }
  if ($attempt -gt 1) {
    Write-Output "=== CODEX NETWORK RETRY ($attempt/$maxAttempts) ==="
    if ($attemptProxy) {
      Write-Output "FallbackProxy : $attemptProxy"
    }
  } elseif ($attemptProxy) {
    Write-Output "Proxy    : $attemptProxy (system proxy)"
  }

  try {
    $psi = [System.Diagnostics.ProcessStartInfo]::new()
    $fullArgs = @($launchInfo.PrefixArgs) + $argsList
    if ($launchInfo.Kind -eq "cmd") {
      $cmdItems = @($codexExe) + $fullArgs
      Assert-SafeCmdArgs $cmdItems
      $psi.FileName = $env:ComSpec
      $psi.Arguments = '/d /s /c "' + (Join-CommandArgs $cmdItems) + '"'
    } else {
      $psi.FileName = $codexExe
      $psi.Arguments = Join-CommandArgs $fullArgs
    }
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $psi.StandardErrorEncoding  = [System.Text.UTF8Encoding]::new($false)

    if ($attemptProxy) {
      $psi.EnvironmentVariables["HTTPS_PROXY"] = $attemptProxy
      $psi.EnvironmentVariables["HTTP_PROXY"]  = $attemptProxy
      if ([string]::IsNullOrWhiteSpace($psi.EnvironmentVariables["NO_PROXY"])) {
        $psi.EnvironmentVariables["NO_PROXY"] = "localhost,127.0.0.1,::1"
      }
    }

    $proc = [System.Diagnostics.Process]::Start($psi)
    $procPid = $proc.Id

    # 启动后立即登记 running 状态，供侧边栏实时展示
    Upsert-RunHistory ([ordered]@{
      id              = $runId
      taskId          = $safeTaskId
      mode            = $Mode
      status          = "running"
      pid             = $procPid
      model           = $Model
      reasoningEffort = $ReasoningEffort
      workDir         = $WorkDir
      startedAt       = $startedAt
      elapsedSec      = [math]::Round($sw.Elapsed.TotalSeconds, 2)
      exitCode        = $null
      outputFile      = $OutputFile
      stderrFile      = $stderrLog
      preview         = if ($attempt -gt 1) { "网络瞬断，正在自动重试 ($attempt/$maxAttempts)..." } else { "正在执行中..." }
      finishedAt      = $null
    })

    # 先启动异步读取 stdout/stderr，防止大提示词写入 stdin 时管道阻塞
    $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    $stderrTask = $proc.StandardError.ReadToEndAsync()

    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    $stdinWriter = [System.IO.StreamWriter]::new($proc.StandardInput.BaseStream, $utf8NoBom)
    $writeTask = $stdinWriter.WriteAsync($finalPrompt)
    $writeTimeoutMs = [math]::Min($TimeoutSeconds * 1000, 15400)
    if (-not $writeTask.Wait($writeTimeoutMs)) {
      try { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null } catch {}
      $exitCode = 124
      $runStatus = "timeout"
      $outputPreview = "写入标准输入超时，已终止进程树"
      throw "向 Codex CLI 写入提示词超时，已终止进程树。"
    }
    try {
      $stdinWriter.Flush()
      $stdinWriter.Close()
      $stdinWriter = $null
    } catch [System.IO.IOException] {
      # 若子进程提前退出导致 stdin 管道关闭，继续等待进程结束并保留真实 stderr/exitCode
    }

    $remainingSec = [math]::Max(15, [int]($TimeoutSeconds - $sw.Elapsed.TotalSeconds))
    $exited = $proc.WaitForExit($remainingSec * 1000)
    if (-not $exited) {
      try {
        & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null
      } catch {}
      try {
        if (-not $proc.HasExited) { $proc.Kill() }
      } catch {}
      $exitCode = 124
      $runStatus = "timeout"
      $outputPreview = "执行超时（超过 ${TimeoutSeconds}s）"
      throw "Codex CLI 执行超时（超过 ${TimeoutSeconds}s），已终止进程树。"
    }
    # 无参 WaitForExit 确保异步输出流完全刷新
    $proc.WaitForExit()
    $exitCode = $proc.ExitCode
    $runStatus = if ($exitCode -eq 0) { "done" } else { "failed" }

    $stdoutText = $stdoutTask.GetAwaiter().GetResult()
    $stderrText = $stderrTask.GetAwaiter().GetResult()

    if (-not [string]::IsNullOrWhiteSpace($stderrText)) {
      [System.IO.File]::WriteAllText($stderrLog, $stderrText, $utf8NoBom)
    }
  } finally {
    if ($stdinWriter) {
      try { $stdinWriter.Dispose() } catch {}
    }
    if ($proc) {
      try {
        if (-not $proc.HasExited) {
          & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null
        }
      } catch {}
      try { $proc.Dispose() } catch {}
    }
  }

  if ($exitCode -eq 0) { break }
  if (Test-RunAborted $runId) {
    $runStatus = "aborted"
    $exitCode = 130
    $outputPreview = "已从侧边栏手动中止"
    break
  }

  $canRetry = ($attempt -lt $maxAttempts) -and (-not (Test-Path $OutputFile)) -and (Test-RetryableNetworkError $stderrText) -and (($TimeoutSeconds - $sw.Elapsed.TotalSeconds) -gt 20)
  if ($canRetry) {
    if (-not $useProxyThisAttempt -and $fallbackProxy) {
      $useProxyThisAttempt = $true
    }
    Start-Sleep -Seconds 3
    continue
  }
  break
  }
} finally {
  $sw.Stop()
  $elapsedSec = [math]::Round($sw.Elapsed.TotalSeconds, 2)

  if ((Test-Path $OutputFile) -and [string]::IsNullOrWhiteSpace($outputPreview)) {
    try {
      $rawOut = Get-Content -Path $OutputFile -Raw -Encoding UTF8
      if ($rawOut) {
        $outputPreview = ($rawOut.Trim() -replace '\s+', ' ')
        if ($outputPreview.Length -gt 184) {
          $outputPreview = $outputPreview.Substring(0, 184) + "..."
        }
      }
    } catch {}
  }

  # 若输出为空且存在错误日志，自动提取关键错误摘要供面板直接展示
  if ([string]::IsNullOrWhiteSpace($outputPreview)) {
    $errSource = $stderrText
    if ([string]::IsNullOrWhiteSpace($errSource) -and (Test-Path $stderrLog)) {
      try { $errSource = Get-Content -Path $stderrLog -Raw -Encoding UTF8 } catch {}
    }
    $outputPreview = Format-StderrSummary $errSource
  }

  if ($runStatus -ne "aborted" -and (Test-RunAborted $runId)) {
    $runStatus = "aborted"
    $exitCode = 130
    $outputPreview = "已从侧边栏手动中止"
  }

  Upsert-RunHistory ([ordered]@{
    id              = $runId
    taskId          = $safeTaskId
    mode            = $Mode
    status          = $runStatus
    pid             = $procPid
    model           = $Model
    reasoningEffort = $ReasoningEffort
    workDir         = $WorkDir
    startedAt       = $startedAt
    elapsedSec      = $elapsedSec
    exitCode        = $exitCode
    outputFile      = $OutputFile
    stderrFile      = $stderrLog
    preview         = $outputPreview
    finishedAt      = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
  })
}

Write-Output "Elapsed  : $([math]::Round($sw.Elapsed.TotalSeconds, 2))s"
Write-Output "ExitCode : $exitCode"

if (Test-Path $OutputFile) {
  Write-Output "=== CODEX OUTPUT BEGIN ==="
  Get-Content -Path $OutputFile -Raw -Encoding UTF8
  Write-Output "=== CODEX OUTPUT END ==="
} else {
  Write-Output "WARNING: OutputFile 未生成。"
  if (Test-Path $stderrLog) {
    Write-Output "=== STDERR TAIL ==="
    Get-Content -Path $stderrLog -Tail 30 -Encoding UTF8
  }
}

exit $exitCode
