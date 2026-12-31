#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$InstallDir = 'C:\Program Files (x86)\Neuracle\Neusen W',
    [ValidateSet('uV', 'V')]
    [string]$Unit = 'uV',
    [string]$SimulatorDir = 'D:\Research\neusenw_simulator'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$controller = Join-Path $PSScriptRoot 'tools\neusen_control.py'
$site = 'http://127.0.0.1:5174'
$logs = Join-Path $PSScriptRoot 'logs'
$sessionFile = Join-Path $logs 'launcher.json'
. (Join-Path $PSScriptRoot 'tools\benchmark_session.ps1')

Write-Host 'Benchmark 启动菜单' -ForegroundColor Cyan
Write-Host "  [1] 常规（默认）  Docker 后台运行 + Neusen 控制工具 ($Unit)"
Write-Host '  [2] 测试          Docker 前台日志 + Neusen 控制工具 + 脑电模拟器（N/M/O 最长 2/1/1 秒）'
Write-Host '  [3] 一键停止      停止本次启动的容器、控制工具和模拟器'
Write-Host '  [0] 退出'
do {
    $choice = Read-Host '请选择 [默认 1]'
    if ($null -eq $choice) { return }
    $choice = $choice.Trim()
} until ($choice -in '', '0', '1', '2', '3')
if ($choice -eq '0') { return }
$testing = $choice -eq '2'

function Start-BenchmarkTool {
    param([string]$Name, [string]$Program, [string]$Arguments, [string]$Directory)

    $log = Join-Path $PSScriptRoot "logs\$Name"
    # 测试时共享终端，让 Compose 和两个工具都能收到 Ctrl+C。
    $window = if ($testing) { @{ NoNewWindow = $true } } else { @{ WindowStyle = 'Hidden' } }
    $process = Start-Process -FilePath $Program -ArgumentList $Arguments -WorkingDirectory $Directory `
        @window -PassThru -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.err"
    Write-Host "启动 $Name (PID $($process.Id))，日志见 $log.log 和 $log.err"
    if ($process.WaitForExit(1000)) {
        throw "$Name 已退出，退出码 $($process.ExitCode)。请检查 $log.err"
    }
    return $process
}

function Wait-BenchmarkApi {
    param([switch]$RequireController)

    # 前台 up 还包括首次构建镜像的时间。
    $timeout = if ($compose -and !$RequireController) { 1800 } else { 90 }
    $deadline = (Get-Date).AddSeconds($timeout)
    do {
        if ($compose -and $compose.HasExited) { throw "Compose 已退出，退出码 $($compose.ExitCode)" }
        if ($worker -and $worker.HasExited) { throw '控制工具已退出，请检查 logs\neusen_control.err' }
        try {
            $status = (Invoke-RestMethod "$site/engine/api/v1/eeg/status" -TimeoutSec 2).data
            if ($null -ne $status.controllerOnline -and (!$RequireController -or $status.controllerOnline)) {
                # 前台 up 构建期间，旧引擎仍可能响应请求。
                if (!$testing -or $RequireController -or 'engine' -notin $before.Service) { return }
                $mode = & $docker compose -f compose.benchmark.yml exec -T engine printenv BENCHMARK_TEST_PLAYBACK
                if ($LASTEXITCODE -eq 0 -and $mode -eq '1') { return }
            }
        } catch {
            # Nginx 和引擎在容器启动期间可能暂时不可用。
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    if ($RequireController) { throw '控制工具未上线，请检查 logs\neusen_control.log 和配对凭证。' }
    throw "无法通过 $site 访问实验 API，请检查容器状态和前端镜像。"
}

$compose = $worker = $sim = $lock = $previous = $null
$started = $false
Push-Location -LiteralPath $root
try {
    New-Item -ItemType Directory -Force -Path $logs | Out-Null
    try {
        $lock = [IO.File]::Open((Join-Path $logs 'launcher.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw '启动器正在执行其他操作，请稍后重试。'
    }
    if (Test-Path -LiteralPath $sessionFile) {
        $previous = Get-Content -LiteralPath $sessionFile -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    if ($choice -eq '3') {
        $docker = 'docker.exe'
        Stop-BenchmarkSession $previous
        return
    }

    $docker = (Get-Command docker.exe).Source
    $uv = (Get-Command uv.exe).Source
    $InstallDir = (Get-Item -LiteralPath $InstallDir).FullName
    $viewer = Join-Path $InstallDir 'Bin\Neuracle.EEGRecorder.Viewer.WPF.exe'
    foreach ($file in @('compose.benchmark.yml', $controller, $viewer)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "缺少文件 $file" }
    }
    if ($testing) {
        $simulator = (Get-Item -LiteralPath (Join-Path $SimulatorDir 'main.py')).FullName
        $python = (Get-Command python.exe).Source
        & $python -c 'import numpy'
        if ($LASTEXITCODE -ne 0) { throw '模拟器需要安装 NumPy 的 Python 3。' }
    }
    $before = @(Get-BenchmarkContainers)
    # 切换播放模式会让 Compose 重建引擎，先保护正在使用的实验和采集任务。
    if ('engine' -in $before.Service) { Assert-BenchmarkIdle $before }
    $oldPlayback = $env:BENCHMARK_TEST_PLAYBACK
    $oldMenu = $env:COMPOSE_MENU
    try {
        if ($testing) {
            Write-Warning '结束实验后再按 Ctrl+C。前台 Compose 退出时可能同时停止共享 PostgreSQL。'
            $env:BENCHMARK_TEST_PLAYBACK = '1'
            # 避免 Compose 快捷键菜单与模拟器争用终端输入。
            $env:COMPOSE_MENU = 'false'
            $compose = Start-Process $docker -ArgumentList 'compose -f compose.benchmark.yml up' `
                -WorkingDirectory $root -NoNewWindow -PassThru
            # Windows PowerShell 5.1 需要在进程退出前取得句柄才能读到退出码。
            $null = $compose.Handle
        } else {
            $env:BENCHMARK_TEST_PLAYBACK = '0'
            & $docker compose -f compose.benchmark.yml up -d
            if ($LASTEXITCODE -ne 0) {
                $code = $LASTEXITCODE
                Save-BenchmarkSession $before $previous
                throw "Compose 启动失败，退出码 $code"
            }
        }
    } finally {
        $env:BENCHMARK_TEST_PLAYBACK = $oldPlayback
        $env:COMPOSE_MENU = $oldMenu
    }

    try {
        Wait-BenchmarkApi
        $processes = Get-CimInstance Win32_Process -Filter "Name LIKE 'python%.exe' OR Name = 'uv.exe'"
        if ($processes.CommandLine -match '\bneusen_control\.py\b') {
            Write-Host '复用已有 Neusen 控制工具，沿用其安装目录和单位。'
        } else {
            $worker = Start-BenchmarkTool 'neusen_control' $uv "run --script `"$controller`" `"$InstallDir`" --unit $Unit" $root
        }
        Wait-BenchmarkApi -RequireController
        Write-Host "Neusen 控制工具已上线。实验页面 $site/" -ForegroundColor Green

        if ($testing) {
            if ($processes.CommandLine -match [regex]::Escape($simulator)) {
                Write-Host '复用已有脑电模拟器。'
            } else {
                $sim = Start-BenchmarkTool 'neusen_simulator' $python "`"$simulator`" --cli --preset eeg_preset" $SimulatorDir
            }
        }
        $started = $true
    } catch {
        if (!$compose -or $compose.HasExited) { throw }
        Write-Warning $_.Exception.Message
    } finally {
        Save-BenchmarkSession $before $previous $worker $sim
        $lock.Dispose()
    }
    Write-Host '需要停止时，重新运行本脚本并选择 [3]。'
    if ($compose) {
        # 共用的 PostgreSQL 仍在运行时，up 会继续附着。只关闭本次的日志客户端。
        while (!$compose.WaitForExit(1000)) {
            if (!(Test-Path -LiteralPath $sessionFile)) {
                taskkill.exe /PID $compose.Id /T /F | Out-Null
                return
            }
        }
        if ($compose.ExitCode) { throw "Compose 退出码 $($compose.ExitCode)" }
    }
} finally {
    if ($lock) { $lock.Dispose() }
    Pop-Location
    if (($testing -or !$started) -and ($sim -or $worker)) {
        foreach ($tool in Get-StartedTools $worker $sim) {
            if (!$tool.Process.HasExited) { Stop-Process -InputObject $tool.Process -Force }
        }
    }
}
