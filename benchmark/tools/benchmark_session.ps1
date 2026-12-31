# 只记录启动器拥有的实例。同名容器重启或 Windows 复用 PID 后，旧记录不再匹配。
function Get-BenchmarkContainers {
    $rows = & $docker compose -f compose.benchmark.yml ps --status running --orphans --no-trunc --format '{{.Service}}:{{.ID}}'
    if ($LASTEXITCODE -ne 0) { throw '无法查询 Compose 服务状态。' }
    foreach ($row in $rows) {
        $name, $id = $row -split ':', 2
        $startedAt = & $docker inspect --format '{{.State.StartedAt}}' $id
        if ($LASTEXITCODE -ne 0 -or !$startedAt) { throw "无法核实容器 $name 的启动时间。" }
        [pscustomobject]@{ Service = $name; Instance = "$id/$startedAt" }
    }
}

function Get-BenchmarkTools {
    $processes = Get-CimInstance Win32_Process -Filter "Name LIKE 'python%.exe' OR Name = 'uv.exe'"
    foreach ($item in $processes) {
        if ($item.CommandLine -notmatch '(\\|/)neusen_control\.py\b|(\\|/)main\.py"?\s+--cli\s+--preset\s+eeg_preset\b') { continue }
        $process = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$process) { continue }
        [pscustomobject]@{
            Process = $process
            Id = $item.ProcessId
            Parent = $item.ParentProcessId
            Instance = "$($item.ProcessId)/$($process.StartTime.ToUniversalTime().Ticks)"
        }
    }
}

function Get-StartedTools {
    param($Worker, $Simulator, $Previous)
    # uv 及虚拟环境会各自启动 Python 子进程。只追踪工具进程，保留由它打开的采集软件。
    $tools = @(Get-BenchmarkTools)
    $ids = @($Worker, $Simulator | Where-Object { $_ -and !$_.HasExited } | ForEach-Object { $_.Id })
    do {
        $children = @($tools | Where-Object { $_.Parent -in $ids -and $_.Id -notin $ids })
        if ($children.Count) { $ids += $children.Id }
    } while ($children.Count)
    $tools | Where-Object { $_.Id -in $ids -or $_.Instance -in $Previous.Tools }
}

function Save-BenchmarkSession {
    param($Before, $Previous, $Worker, $Simulator)
    $containers = foreach ($item in Get-BenchmarkContainers) {
        if ($item.Service -notin 'benchmark-frontend', 'engine', 'postgres', 'benchmark-grants') { continue }
        $existing = $Before | Where-Object Service -eq $item.Service
        if (!$existing -or $existing.Instance -in $Previous.Containers) { $item.Instance }
    }
    $owned = Get-StartedTools $Worker $Simulator $Previous
    $session = @{ Containers = @($containers); Tools = @($owned | ForEach-Object { $_.Instance }) }
    $session | ConvertTo-Json | Set-Content -LiteralPath $sessionFile -Encoding UTF8
}

function Assert-BenchmarkIdle {
    param($Running)

    $record = $null
    $experiments = Join-Path $logs 'experiments'
    if (Test-Path -LiteralPath $experiments) {
        foreach ($file in Get-ChildItem -LiteralPath $experiments -Filter manifest.json -Recurse -File) {
            $manifest = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($manifest.status -in 'READY', 'RUNNING') {
                throw "有 $($manifest.status) 实验，请先在页面结束实验。"
            }
        }
    }

    if ('engine' -in $Running.Service) {
        $status = (Invoke-RestMethod 'http://127.0.0.1:8001/engine/api/v1/eeg/status' -TimeoutSec 5).data
        if ($null -eq $status.controllerOnline -or $status.recoveryError) { throw '无法确认脑电采集状态。' }
        if (($status.calibration -and $status.calibration.status -notin 'ready','invalid','error','stopped') -or
            ($status.analysis -and $status.analysis.status -notin 'error','stopped')) {
            throw '脑电校准或分析尚未结束。'
        }
        $record = $status.recording
    } else {
        $file = Join-Path $logs 'eeg\recording.json'
        if (Test-Path -LiteralPath $file) {
            $record = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
        }
    }
    if ($record -and $record.status -notin 'stopped','rejected') { throw '脑电录制未结束或状态未知。' }
}

function Stop-BenchmarkSession {
    param($Session)

    if (!$Session) {
        Write-Host '没有本脚本记录的启动会话，无需停止。'
        return
    }
    $running = @(Get-BenchmarkContainers)
    $owned = $running | Where-Object { $_.Instance -in $Session.Containers }
    $services = @('benchmark-frontend','engine','benchmark-grants','postgres' | Where-Object { $_ -in $owned.Service })
    $tools = @(Get-BenchmarkTools | Where-Object { $_.Instance -in $Session.Tools })
    if (!$tools.Count -and !$services.Count) {
        Remove-Item -LiteralPath $sessionFile
        Write-Host '没有仍在运行的本次实例，已清理启动记录。'
        return
    }
    Assert-BenchmarkIdle $running

    if ('postgres' -in $services -and ($running | Where-Object { $_.Service -notin $services })) {
        Write-Host '其他服务仍在运行，保留共享 PostgreSQL。'
        $services = @($services | Where-Object { $_ -ne 'postgres' })
    }
    foreach ($tool in $tools) {
        if (!$tool.Process.HasExited) { Stop-Process -InputObject $tool.Process -Force }
    }
    if ($services.Count) {
        & $docker compose -f compose.benchmark.yml stop @services
        if ($LASTEXITCODE -ne 0) { throw '容器未全部停止，请重试。' }
    }
    if ((Get-BenchmarkTools | Where-Object { $_.Instance -in $Session.Tools }) -or
        (Get-BenchmarkContainers | Where-Object { $_.Service -in $services -and $_.Instance -in $Session.Containers })) {
        throw '部分服务仍在运行，请重新选择停止。'
    }
    Remove-Item -LiteralPath $sessionFile
    Write-Host "停止完成。容器 $($services.Count) 个，工具进程 $($tools.Count) 个。已保留数据卷和实验记录。" -ForegroundColor Green
}
