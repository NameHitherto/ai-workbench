# Neusen W 脑电采集与 ROAMM 分析

Benchmark 的 `engine` 容器提供八个业务接口。录制文件由采集机上的 Neusen W 生成。引擎从 Neusen 的 DataService 接收原始信号，执行 ICA、分窗和模型推理。用户关掉结果订阅后，后台任务继续工作，直到显式停止或发生终止性故障。

## 首次部署

1. 准备 Docker Desktop 的 Linux x86-64 环境。继续使用仓库根目录的 `compose.benchmark.yml` 和已有数据库配置。镜像为脑电处理单独建立 Python 3.12 CPU 环境 `/opt/eeg`。首次构建需要从 PyPI 和 PyTorch 下载依赖。
2. 把可信的 ROAMM 模型包放进现有只读配置挂载。仅在启用分析时需要权重。容器启动、检查和录制不需要加载模型。模型包含 Python 代码和 joblib 文件，升级前应核对来源、更新 `src/eeg/jobs.py` 的包摘要并重做一致性测试。
3. 在仓库根目录执行下列命令。已有复制好的权重时可跳过复制步骤。

```powershell
$bundle = '\\wsl.localhost\Ubuntu\home\namehitherto\research\ROAMM\outputs\eeg\roamm_eeg_models.zip'
New-Item -ItemType Directory -Force benchmark/configs/eeg/local | Out-Null
Copy-Item -LiteralPath $bundle -Destination benchmark/configs/eeg/local
docker compose -f compose.benchmark.yml up -d --build
```

### 采集机

使用 Neusen W 2.0.1.4200、NSW3BA0064 和 EEGCap64-V3.0。开发时可先在模拟器目录执行 `py -3 main.py --cli --preset eeg_preset`。在 Neusen 里连接放大器，选择一个新的匿名被试检查，打开单个设备的 Recorder 预览窗口。被试编号要与 API 的 `participantId` 一致。请使用可区分的编号，避免在接口或日志中填写姓名。

在 Recorder 的 **DataService** 中选择 **EEGCap64-V3.0** 全导、端口 8712，点击 Start 并关闭设置窗口。确认 64 通道、1000 Hz 或 500 Hz，转发设备原始参考。SSVEP-8 只有八导，无法用于该模型。容器通过 `host.docker.internal` 连接转发端口。仅允许可信采集网络访问脑电数据，避免将该端口暴露给无关设备。

已验证的录制控制路径使用 Windows UI Automation。请在与 Neusen 相同的交互式用户会话内，从仓库根目录运行轻量工具并保持窗口可用。首次运行由 uv 准备 Python 依赖。选择已核实的信号单位，微伏使用 `uV`，伏使用 `V`。

```powershell
$install = 'C:\Program Files (x86)\Neuracle\Neusen W'
uv run --script benchmark/tools/neusen_control.py $install --unit uV
```

工具只接受和启动参数一致的本地目录，只执行检查、开始、停止和试录。它主动轮询 `http://127.0.0.1:5174/engine/api/v1/eeg/internal/`，无需新增主机监听端口。首次运行会在 `configs/eeg/local/controller.key` 创建配对凭证。每台采集机只运行一份工具。请保护该目录及日志目录，不提交密钥、模型、录制或被试数据。可用 `--list-controls` 仅查看控件类型和自动化标识。不同版本的控件标识可通过 `--selectors` 指定本地 JSON 文件，默认使用 `RecordStart`、`RecordStop`、`PatientInformation`。

## 调用顺序

通过现有 Nginx 代理访问 `http://127.0.0.1:5174/engine/api/v1/eeg`。普通接口沿用 `code`、`message`、`data` 结构。除订阅事件外，示例在 PowerShell 7 中执行。

| 方法 | 路径 | 结果 |
| --- | --- | --- |
| POST | `/check` | 绑定本次安装目录，分项返回控制工具、采集配置、信号流和保存目录的状态 |
| POST | `/launch` | 通过本地控制工具启动指定安装目录下的 Neusen W 采集系统（已运行时幂等返回） |
| GET | `/status` | 读取上次检查快照、录制状态、校准进度和分析任务的最近事件 |
| POST | `/recordings` | 启动录制并返回 `recordingId` |
| POST | `/recordings/{recordingId}/stop` | 确认停止，返回 `fileVerified`、`directory` 和采集机上的 `filePath` |
| POST | `/calibrations` | 创建校准任务，返回 `calibrationId` |
| POST | `/analyses` | 核实被试、校准和模型列表，创建分析任务并返回 `analysisId` |
| GET | `/analyses/{analysisId}/events` | SSE 订阅或补发历史事件 |
| POST | `/analyses/{analysisId}/stop` | 停止当前分析，保留历史和独立录制 |

### 检查并录制

```powershell
$base = 'http://127.0.0.1:5174/engine/api/v1/eeg'
$install = 'C:\Program Files (x86)\Neuracle\Neusen W'
function Invoke-EegRequest($route, $payload) {
    (Invoke-RestMethod -Uri "$base/$route" -Method Post -ContentType 'application/json' -Body ($payload | ConvertTo-Json -Compress)).data
}
$check = Invoke-EegRequest check @{installDir=$install}
$check | Format-List
```

默认 `mode=inspect` 只读检查。核对 `recordingReady`、`signalReady`、`directory` 和 `writable`。引擎按端口、采样率和单位探测连续数据。`streamValid` 为真表示通过 64 导加触发通道的帧格式和速率检查，为空表示未探测。帧中没有导联名称和参考信息，只有导联配置也通过校验后 `signalReady` 才为真。

Neusen W 的 `setting.json` 可能仍保存上一次的 `SSVEP-8`。若页面提示已收到数据但待核对，请核实 Data Sending 正使用内置 `EEGCap64-V3.0` 默认顺序和设备原始参考，关闭设置弹窗，保持转发。回到单个 Recorder 预览窗口，点击网页上的“已核对全导与原始参考，重新检测”。API 客户端仅在 `canConfirmCap` 为真且人工核对后发送 `confirmCapFor=$check.session` 到同一目录的 `/check`。引擎重新探测，确认只适用于当前会话和配置。切换设备、窗口或转发设置后应重新检查。请同步更新控制工具和引擎。

`trial=notRun` 表示未实测落盘。普通检查只核实可见状态、配置和网络数据，不替代试录。若要实测，先在 Neusen 选择全新的 **BENCHMARK_TEST** 专用检查，确保当前没有录制、校准或分析，再执行下列单独的调用。

```powershell
$trial = Invoke-EegRequest check @{installDir=$install;mode='trial'}
$trial.trial
```

试录约 5 秒并保留文件。随后切换到新的正式被试检查，重新开启数据转发并执行普通检查。同一次检查可能无法重新录制。开始与结束录制不要求启动模型。下列命令中请将 `s-01` 换为当前匿名编号。重试同一次启动请复用 `requestId`。

```powershell
$participant = 's-01'
$requestId = [guid]::NewGuid().ToString()
$record = Invoke-EegRequest recordings @{participantId=$participant;requestId=$requestId}
# 在需要结束录制时调用
$file = Invoke-EegRequest "recordings/$($record.recordingId)/stop" @{}
$file.filePath
```

### 校准和分析

录制与分析可以任意顺序启动。单个设备会话同时只运行一个校准或分析任务。每位被试必须完成本次会话的 ICA 校准。更换被试、采集窗口、采样率、通道或参考方式后，重新检查和校准。请勿在分析期间切换导联或被试。

```powershell
$participant = 's-01'
$cal = Invoke-EegRequest calibrations @{participantId=$participant;seconds=60}
do {
    Start-Sleep -Seconds 2
    $state = (Invoke-RestMethod "$base/status").data.calibration
} while ($state.status -in 'starting','calibrating','fitting','gap')
if ($state.status -ne 'ready') { throw ($state.lastEvent | ConvertTo-Json) }
$analysis = Invoke-EegRequest analyses @{
    participantId=$participant
    calibrationId=$cal.calibrationId
    models=@('classic','labram','cbramod')
}
$events = "$base/analyses/$($analysis.analysisId)/events"
curl.exe -N $events
```

按 Ctrl+C 断开订阅不会结束任务。每条事件含 `seq`、`type` 和 Unix 秒时间戳。记录最后消费的序号，重连时通过 `Last-Event-ID` 或查询参数 `after` 提交该值。两者同时传入时取较大值。下例从第 121 条开始接收。收到终止事件后关闭客户端订阅，避免自动重连。

```powershell
curl.exe -N -H "Last-Event-ID: 120" $events
# 显式停止分析
Invoke-EegRequest "analyses/$($analysis.analysisId)/stop" @{}
```

`models` 是非空、无重复数组，可选择任意一个或多个模型。分析任务异步加载权重，HTTP 创建成功后还要观察 `loaded` 或 `error`。有效窗口发布 `prediction`，每个所选模型返回 `score` 和 `mw`，阈值为 0.5。结果同时记录窗口起止时间、质量标记、插值通道和处理延迟。得分未经概率校准，适用于研究对照。不能据此可靠判定某一被试在单个时刻的注意状态。

## 信号处理与质量边界

- Neusen 的 TCP 帧为小端 float32，每个采样点含 64 路信号和一路事件。按配置恢复导联顺序，转换为伏。使用 57 个共有脑电电极，辅助眼电和心电参与伪迹识别。PO5、PO6 不替代缺失电极。
- 以连续状态完成抗混叠重采样、平均参考和 0.5–50 Hz 四阶 Butterworth 带通。每 2 秒处理一个窗口。多相重采样保留前一数据块及约 102 毫秒前视，重连后先重新预热。窗口时间按 TCP 接收时间估算，精确同步请使用设备事件。
- ICA 默认收集 60 秒有效数据，可配置为 10–300 秒的偶数。FastICA 按有效秩和收敛情况依次尝试 20、12、8 个成分。用双极眼电及心电参考筛选绝对相关系数超过 0.35 的成分，仅去除选中的成分。全部拟合失败、有效秩不足或辅助信号无效时需重新校准。阈值和时长是工程初值，需要用真实被试复核。
- 采用球面样条估算 P1、P2、P9、P10、Iz、CPz、AFz 并再次取平均参考，输出 64 × 512。原始 BDF 不做修改。预热、平线、非有限值、饱和或清理后峰峰值超过 300 微伏的窗口报告 `quality`，不给出走神标签。TCP 中断或队列积压报告 `gap`，不跨缺口拼接。连续三次取流失败会结束任务。
- 本地 `logs/eeg/` 保存录制索引、校准矩阵、模型参数标识与事件 JSONL。原始脑电由 Neusen 按其设置落盘。客户端重连可续传，容器重启后可以回读历史事件，需要重新检查、校准和启动分析。

## 故障处理

| 表现 | 处理 |
| --- | --- |
| `controllerOnline=false` | 检查控制工具是否与 Neusen 位于同一用户会话，5174 代理与配对凭证是否可用。已有分析可继续接收信号。 |
| `recordingReady=false` | 查看 `controlError`，确保只有一个 Recorder、被试编号一致、无模态对话框，数据目录可写。 |
| `signalReady=false` | 查看 `signalError` 和 `missingChannels`。核对全导设置和端口是否可从容器访问。 |
| HTTP 409 或 504 | 若录制状态未知，先查看 Neusen 与 `/status`，执行普通检查核对状态。禁止盲目重发启动请求。停止已确认但文件未核实时检查原始数据目录。 |
| `error` | 查看对应任务的 `worker.log` 和最后一条事件。确认包摘要、环境及 ICA 校准状态。分析异常不会替用户停止录制。 |

## 验证

在仓库根目录通过现有 Compose 启动临时引擎容器，运行无硬件测试。需要已放置模型包。此命令不连接真实放大器。

```powershell
docker compose -f compose.benchmark.yml run --rm --no-deps -T --entrypoint /opt/eeg/bin/python -v "${PWD}/benchmark/tools:/opt/benchmark/tools:ro" -e PYTHONPATH=/opt/benchmark/src engine tools/verify_eeg.py
```

在 ROAMM 研究环境中运行 `python benchmark/tools/evaluate_eeg.py <ROAMM根目录> benchmark/logs/eeg`，可用原五折留出权重重建 `paired.csv`。该脚本只使用离线研究资料，容器在线分析无需该研究环境。
