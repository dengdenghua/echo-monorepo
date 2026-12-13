# Echo 前台稳定性测试

在仓库根目录使用已安装本项目的 Python 3.12 环境运行。测试使用独立的回环地址、测试数据目录、模拟规划器和真实 HTTP、WebSocket、调度器及 SQLite 协作队列。不会禁用系统网卡，不会重启日常使用的实例。使用工作区虚拟环境中的 httpx 和 websockets，额外安装的 psutil 放在测试目录。

```powershell
uv pip install --target test-results/echo-endurance/deps psutil==7.2.2
$env:PYTHONPATH = (Resolve-Path 'test-results/echo-endurance/deps').Path
.venv\Scripts\python.exe -u -B scripts/echo_soak/run.py --smoke --port 13678 --api-port 18578
```

短测使用独立的 240 秒，打开 [短测面板](http://127.0.0.1:13678/)。正式测试用下面的命令和 [七天面板](http://127.0.0.1:13679/)。请保持前台终端开启并让电脑保持唤醒。Ctrl+C 会结束本轮，重新启动会新建一轮，不能把中断前后的时间拼接成七天。

```powershell
.venv\Scripts\python.exe -u -B scripts/echo_soak/run.py
```

## 覆盖和判定

- 首份自动巡检回执和记忆召回成功后，开始计算 604800 秒。每次运行单独复制 runtime 源码和队列探针，记录 SHA-256 清单。解释器和已安装的依赖由工作区提供。
- 首轮以及随后每 10 分钟中断一次测试客户端 TCP 连接，核实 WebSocket 异常关闭并重新连接。检查心跳、记忆和简报。浏览器断网恢复另由 assistant-follow-up.spec.ts 覆盖。
- 每 15 分钟在独立的队列库中压入 32 项，每 24 轮压入 128 项。验证限流、领取中途进程硬退出、重新接管、旧执行结果被拒绝、重复提交被拒绝、逐份核验协作黑板。该负载不消耗真实模型额度。
- 首轮以及每 6 小时中断本轮隔离服务，跨过两个真实分钟边界后启动，确认只保留一份最新补跑回执，语言偏好既不丢失也不回退。只读巡检每分钟触发，回执时段必须与执行时间所在分钟一致，补跑时段不得早于重启所在分钟。简报卡和回执的时段、补跑标记及计数须一致。若两次读取之间到了下一分钟，只允许重新读取并核对一次。在测试程序运行期间允许计划内故障，意外退出或超时判失败。
- 监测进程每 5 秒发送心跳，超过 60 秒的采样中断使本轮失效。每约 15 秒记录进程树 RSS、CPU 占整机的比例、线程和句柄数、主机可用 RAM 及测试盘剩余空间。进程树包含监测程序和测试子进程，不含浏览器。短命进程可能在两次采样之间结束，RSS 包含共享页，曲线不代表精确的系统内存增量。
- 空闲 RAM 低于 384 MiB 或测试盘剩余低于 1 GiB 时停止。连续 12 次超过 2048 MiB RSS、6000 个句柄、500 个线程或 75% 总 CPU 的限值也会停止。达到目标时长后还需通过最低检查覆盖、每轮交付数量和无丢失、重复、积压、采样中断的核对。
- 每次输出位于 `test-results/echo-endurance/live-*` 或 `smoke-*`。查看 `summary.json`、`events.jsonl`、`samples.jsonl`、`queue.jsonl` 和轮转的 `service.log`。若流程失败，查看 `failure.log`。结束后面板保留最近快照，服务端自动关闭。程序被强制终止时，陈旧的 running 快照不能作为通过证据。

## 离线复核一轮记录

从仓库根目录运行，只读取选定目录的记录，无需连接面板、启动服务或安装额外依赖。示例选择最近一轮正式测试。复核历史结果时可将 `$run` 换成对应目录的完整路径。

```powershell
$run = Get-ChildItem -Directory -Path test-results/echo-endurance/live-* |
  Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
.venv\Scripts\python.exe -B scripts/echo_soak/review.py $run
$LASTEXITCODE
```

- 退出码 0 仅代表同一轮满 604800 秒，驱动已报告通过，且本地记录满足核对条件。检查 `week_passed=true`。短测或多轮用时不能合并。
- 退出码 2 表示尚在运行或仅通过了短测。运行时汇总和队列逐行写入，读数可能相差一轮，结束后再核对。快照持续更新不能单独证明进程存活。
- 退出码 1 表示已失败、已停止、运行快照超过 60 秒未更新、记录不完整或前后不一致。先查看 `phase`、`issues` 或 `error`，再查看原目录的日志。不可手改计数续接测试。

复核器逐行检查采样时间间隔和队列批次，结束时比对终止事件、实际交付份数、最低覆盖和最后一份资源样本。`summary_sha256` 仅标识本次读到的快照，运行中会变化。该检查无法证明日志未经改写，也无法追溯旧驱动没有记下的逐次回执。新驱动的判定规则只影响随后启动的测试。

## Windows 资源保护

Windows 面板分别报告系统物理内存、系统提交余量和测试进程私有内存。采样仅跟踪当前监测进程、专属 Windows Job 内的隔离服务及正在处理积压的工作进程。启动时先绑定 Job 再放行，监测进程异常退出时由系统关闭服务组。其他应用和系统页面文件设置保持原样。

系统提交余量不足 768 MiB 时先延后增加负载，最长等 5 分钟。启动前遇到瞬时内存分配失败会短暂重试，不重放已运行的任务。单次采样遇到内存不足会写入 `resource-warnings.jsonl` 并在 3 秒后重试。仅线程数不可用时记录为 null。资源采样完成间隔超过 60 秒、主循环超过 5 分钟没有进展、最后一份资源采样超过 45 秒或采样线程在收尾时未按时退出，均不能通过。

按上述步骤设置依赖路径后，使用 `.venv\Scripts\python.exe -m pytest scripts/echo_soak -q` 测试提交余量保护、进程归属、强制退出和队列恢复。故障用例通过注入分配错误验证，不会刻意耗尽电脑内存。
