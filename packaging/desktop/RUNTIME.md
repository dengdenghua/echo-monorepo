# Echo Shell 桌面发行

完整安装包包含本机平台的 Node、Echo Shell、SDK、前端、PyInstaller 后端和 Codex。在仓库根目录执行。以下命令中的 `ai` 可换成 `os`。

| 目标 | 命令 | 产物 | 构建机还需具备 |
| --- | --- | --- | --- |
| Windows x64 | `pnpm.cmd package:ai:win` | Inno Setup EXE | ISCC 6，支持用 `ECHO_ISCC` 指定完整路径 |
| Linux | `pnpm package:ai:linux` | AppImage | `appimagetool`，支持用 `ECHO_APPIMAGETOOL` 指定完整路径 |
| macOS | `pnpm package:ai:mac` | DMG 与 ZIP | `hdiutil`、`ditto`、`unzip`，公证另需 Xcode 工具 |

默认输出到目标应用的 `release/`，可追加 `--out <目录>`。默认本地构建不签名。各平台须在相同架构的本机打包，CI 原生工具包要求见下文。

本地验证 Windows 预览包时可设置 `ECHO_FAST_INSTALLER=1`，用较大的 ZIP 压缩安装包缩短打包时间。默认构建和签名发布仍使用 LZMA2。两者均执行相同的内容检查和隔离试装流程。

## 本地构建

1. 使用 Git 检出的源码、Node 22、pnpm 10.26.2 和 uv 0.11.25。在干净构建环境运行 `corepack pnpm install --frozen-lockfile`、`uv sync --locked --all-packages --python 3.11.9 --extra desktop-core --extra desktop-build`。Windows 在同一条 uv 命令末尾加 `--extra browser --extra desktop`，以便打包 Playwright、COM 和桌面自动化依赖。Intel macOS 使用 `UV_PROJECT_ENVIRONMENT=.venv-x64`。
2. 准备匹配的原生运行时。默认查找相邻的 `echo-chromium/dist/echo-runtime`（Windows）、`echo-runtime-linux-<arch>` 或 `echo-runtime-darwin-<arch>`，以及该仓库的 `packages/echo-sdk/index.mjs`。Windows 还需要 `dist/lean-browser/Chrome-bin/chrome.exe`。可用 `ECHO_SHELL_EXE`、`ECHO_SDK_PATH` 和 `EGO_CHROME_EXE` 指向上述文件。打包会复制每个文件所在的完整目录，请使用专用发行目录。
3. 运行表中命令。已有可信本机构建时，可用 `ECHO_APP_DIST` 指向包含 `index.html` 的独立前端输出目录，`ECHO_BACKEND_EXE` 指向单文件后端，`ECHO_CODEX_BUNDLE_DIR` 指向与 pnpm 锁文件匹配的 Codex 目录。该目录需要由 `extras/desktop/prepare-codex-*.cjs` 生成。

| 选项 | 行为 |
| --- | --- |
| `--prepare-only` | 预备后端、Codex、前端并检查目标，CI 在装载签名凭据前执行 |
| `--check` | 只核对已有构建输入、工具和 Codex 版本，不写安装包 |
| `--prepared` | 使用已预备的输入，仍需通过检查、临时组装、首启自检与编译 |
| `--smoke` | 在临时目录中启动真实应用，分配空闲回环端口，校验后端、渲染进程连接及退出后端口释放。需要图形桌面 |

`pnpm.cmd package:portable:win:ai` 和 `pnpm.cmd package:portable:win:os` 生成单独的 Windows 客户端目录，默认位于 `dist-portable/echo-<app>-win-x64`。客户端自带 Node，使用外部后端，地址由 `ECHO_BACKEND_URL` 指定。单独检查客户端输入可用 `node scripts/package-windows-portable.mjs --app ai --check`。完整安装包默认自启本地后端，设置 `ECHO_BACKEND_URL` 后改用外部服务。

## Windows 安装与升级

在完整的安装目录中运行 `.\backend\echo-backend.exe --echo-computer-check`，加载 Windows UI 自动化接口并用独立浏览器离线读取两行固定数据。检查结果中的 `ok`、`uia`、`bundled_chromium` 和 `table_relocated` 均应为 `true`，`desktop_manifest_limit` 应为 12。调换相似数据表的位置后，程序必须重新找到指定的表。单独启动后端时可使用系统浏览器，不能据此验收内置浏览器。显式追加 `--wps` 可在已安装 WPS 的机器上用临时目录检查表格、文字与 PDF 导出，结束后删除测试文件。追加 `--wps --slides` 时还会启动独立的 WPS 演示进程并核验第四份 PPTX，四份文件的 `workflow_matches` 应均为 2。

自检还会在内存中将同一份合并草稿按两种不同顺序拆成两个导出件，核对文件名和直接输入，再在离线页面中只改动目录卡片的行数。输出的 `separate_export_sources` 应为 `[2, 3]`，`directory_card_changed` 应为 `true`。前一项用固定模型答复测试草稿校验，不调用模型，不创建用户文件。后一项检查标题和网址相同但卡片说明改变时能否识别差异。

在同时安装 WPS 和微软签名的 VS Code 的机器上，追加 `--wps --slides --review` 可检查五份文件。第五份是 Markdown 清单，使用独立的 Windows 桌面核对编辑器原文和预览。确认 `editor_preview` 为 `vscode-uia`，并且五个 `workflow_matches` 均为 2。三种 WPS 检查均在发布前暂停，恢复时逐件复核。`resumed_files` 依次应为 3、4、5。默认检查不会启动 WPS 或 VS Code。

Echo AI 和 Echo OS 分别使用 `%LOCALAPPDATA%\Programs\EchoAI` 和 `%LOCALAPPDATA%\Programs\EchoOS`。安装前请退出正在运行的对应应用。普通安装和附带的 PowerShell 安装脚本在复制文件前执行同一份只读检查。Inno Setup 会从安装包中取出该检查脚本，使用 Windows PowerShell 运行。系统策略禁止脚本执行或无法检查目标时，安装将停止。

- 允许全新目录和空目录。已有安装允许同版本修复或升级。安装程序根据 `manifest.json` 核对产品、Windows x64 架构和三段数字版本，兼容仅用 `name` 标识产品的早期清单。
- 未知非空目录、其他产品、损坏的清单、较新版本、驱动器根目录、目录链接或重解析点都会阻止覆盖。检查失败时，请确认所选目录与安装包相符。不要删除原目录或修改清单来绕过检查。
- 安装包不会清空旧目录或删除已不再随包分发的文件。新安装程序不注册或删除共享的 `echo://` 协议，也不会清理旧安装程序留下的协议项。旧版卸载器的行为仍取决于它自己的安装记录。

应用按用户保存配置和数据。默认数据目录为 `%LOCALAPPDATA%\EchoAI` 或 `%LOCALAPPDATA%\EchoOS`，若设置了 `ECHO_DATA_DIR` 则使用该目录。安装前请在应用完全退出后备份数据目录并保留原版安装包。程序版本降级不会自动还原已迁移的数据。需要回退时，请在独立目录使用旧版本及与其匹配的备份，保留现有数据，先验证登录、草稿和任务。下述同版本重启检查不证明不同版本间的数据兼容性。

## Windows 隔离安装验证

在 Windows x64 图形桌面上，从仓库根目录运行以下命令。仅使用本源码构建且支持 `/ECHOISOLATED=1` 的可信安装程序。旧版安装程序可能忽略该开关。`--out` 可省略，指定时必须使用已有目录中的新文件。

```powershell
node scripts/verify-installed-desktop.mjs --installer "apps/echo-ai-web/release/EchoAI-Setup-0.2.0-win-x64.exe" --app ai --out "ai-installed.json"
node scripts/verify-installed-desktop.mjs --installer "apps/echo-os-desktop/release/EchoOS-Setup-0.3.0-win-x64.exe" --app os --out "os-installed.json"
```

脚本在独立临时目录安装，使用随包 Node 启动三次桌面应用。每次为后端分配新的回环端口，排除外部后端配置和用户凭据。AI 通过默认本机登录进入输入框，OS 通过“以本机账户继续”按钮进入桌面。脚本使用页面自己的会话核对身份、服务就绪状态和 OS 交接接口，然后由页面请求任务 API。任务设置为不执行，不调用模型。

1. 首次启动创建一份合成草稿和一条协作任务，读回内容并确认任务只有一条。
2. 关闭后以同一用户目录启动，检查页面来源不变，核验草稿内容和任务数量。
3. 用新用户目录启动，确认旧草稿及其任务接口均返回 404。再以相同编号新建空白草稿，确认旧任务不会重新出现。

每轮检查应用版本、渲染进程连接、进程退出、两个端口释放及临时目录中无残留 `_MEI` 解包目录。若发现仍有运行中的进程或目录被重定向，脚本会停止清理并报告路径。系统输入法等外部程序可能在临时配置的 `AppData/LocalLow` 下写入文件。脚本会保留该子目录并报告位置。

### Windows 成品的界面资源和报告交接

通过 `package:ai:win` 或 `package:os:win` 生成的桌面安装包将界面保存到 `ui-<64 位 SHA-256>`。清单中的 `rendererSha256` 绑定目录名、相对路径和文件内容。启动器和 `--doctor` 在初始化用户配置前校验完整目录，拒绝多出、缺失、被改动或被重定向的资源。校验失败时应核对可信来源并重新安装，勿手工改写摘要。它无法替代发行签名。

安装前会检查本次包要写入的 `ui-<摘要>`。如果目录已存在，可以补齐缺件，已有文件须与包内内容、大小写和类型一致。如果目录中有额外文件、链接或内容冲突，安装器会在写入前拒绝继续。请保留原目录，核实安装来源后选择空的本地目录。切勿手工修改旧清单来绕过产品或版本检查，尤其是早期版本号高于当前包的便携构建。

同路径覆盖后，旧的 `app-dist` 或其他 `ui-*` 目录可能仍然在磁盘上。新版本只加载当前清单指定的目录，旧资源不进入现用页面的 HTTP 根目录。此措施不删除用户文件，也不清理旧版本占用的磁盘空间。普通便携目录和其他平台仍使用 `app-dist`。

在 Windows x64 上使用 Node 22 或更高版本。先独立确认安装包支持 `/ECHOISOLATED=1`，设置受信任来源提供的 `$trustedSha256`，并把 `$installer` 和 `$newReport` 设为本地绝对路径。输出文件不能已存在。以下命令会安装到独立临时目录，以随包的启动器初始化用户配置。

~~~powershell
node scripts/verify-installed-handoff.mjs --app ai --installer $installer --sha256 $trustedSha256 --out $newReport
~~~

验收程序调用成品自带的资源服务和受管后端。它在旧目录放入合成脚本，核对当前脚本的响应字节与磁盘一致，旧脚本返回 404 且原文件保持不变。随后用同一后端的两个独立本机所有者会话，走完以下流程。

1. 上传两份发货数据、审批差额并核验报告和源文件摘要。未经批准不能下载。
2. 使用接收会话申请一次性配对码。发送后正常关闭服务，以同一配置重启。原请求重放应返回同一条记录，更换请求编号重用配对码必须失败。
3. 验证发件会话不能读取收件报告或代为确认。接收会话打开报告，使用匹配摘要明确确认。重复确认不能产生第二份回执。
4. 删除合成任务，再确认收件箱没有遗留项目，历史和旧报告不再可见。检查服务干净退出及端口释放。

这是单一受管服务上的 API 验收。它不模拟遥控器，也未连接两个独立安装的默认服务。Echo AI 与 Echo OS 默认使用不同的数据目录和端口。跨实体设备仍需两端连接同一受信任的服务并独立登录，不能通过共享凭据或关闭认证代替。发布工作流将本项与界面启动分开验证，在两个检查都通过并复核安装包摘要后才上传 Windows 成品。

### Windows 验收的可用内存检查

单包和双包命令都可以追加 `--memory-check`。默认要求可用物理内存至少 2048 MiB，系统提交余量至少 3072 MiB。以下命令把每个检查点的等待预算调整到 90 秒。

```powershell
node scripts/verify-installed-desktop.mjs --app ai --installer "apps/echo-ai-web/release/EchoAI-Setup-0.2.0-win-x64.exe" --memory-check --memory-wait-ms 90000 --out "ai-checked.json"
```

| 参数 | 取值 |
| --- | --- |
| `--min-free-ram-mib` | 正整数，最低可用物理内存，单位 MiB |
| `--min-free-commit-mib` | 正整数，最低系统提交余量，单位 MiB |
| `--memory-wait-ms` | 0 到 300000 的整数，默认 60000，0 表示只测一次 |

传入任一数值参数也会启用检查。未启用时沿用原有验收流程。脚本在每次隔离安装前、启动前和退出校验后通过 Windows [GetPerformanceInfo](https://learn.microsoft.com/en-us/windows/win32/api/psapi/nf-psapi-getperformanceinfo) 一次读取系统内存快照，避免等待 WMI 性能计数器初始化。根据[计数器定义](https://learn.microsoft.com/en-us/windows/win32/api/psapi/ns-psapi-performance_information)，可用物理内存为 `PhysicalAvailable × PageSize`，系统提交余量为 `(CommitLimit − CommitTotal) × PageSize`，均向下取整为 MiB。任一余量不足时，每隔最多 2 秒复测，直至两项均达标或等待预算用尽。单次采样另有 10 秒超时。读数无效、系统策略禁止 PowerShell 加载本机接口或采样超时都会中止验收。检查只覆盖这些时间点，无法捕捉运行期间所有瞬时峰值。

成功报告的 `memory.samples` 按顺序列出检查阶段、对应构建、轮次、读数和状态。验收失败时，脚本以非零状态退出，向标准错误输出 `ok: false` 的 JSON，不创建成功报告。子进程失败会附加即时内存快照、可用的退出码及已知分配失败信号，排除原始日志、账户和目录。启动失败仍执行原有退出检查，内存恢复也不会自动重试失败的应用。此选项仅适用于验收脚本。

### 双安装包数据兼容性验证

可同时传入 `--previous-installer` 和 `--previous-version`，指定已核验的旧安装包与其三段数字版本。两个包都必须支持隔离安装、SDK 摘要清单和上述桌面验收流程。请先独立确认来源和摘要，脚本会拒绝两个字节相同的安装包，但不会验证发布者身份。以下示例使用同一版本的两次构建，若使用更早版本，请按实际旧包调整版本号和路径。

```powershell
node scripts/verify-installed-desktop.mjs --app ai --installer "apps/echo-ai-web/release/EchoAI-Setup-0.2.0-win-x64.exe" --previous-installer "D:\verified\EchoAI-Setup-0.2.0-win-x64.exe" --previous-version 0.2.0 --out "ai-compatibility.json"
```

两个安装包分别写入全新的临时子目录。脚本逐个核对产品、架构、版本及 SDK 入口文件。前四次启动共用一个合成用户目录，依次由旧包创建、新包读取、旧包再读、新包再读。三次读取都必须沿用首次启动的页面来源。第五次由新包使用全新用户目录验证数据隔离。每次启动都有独立的临时目录和后端端口。

报告保留单包汇总字段，`launches` 记录每次启动的构建、版本、操作、配置目录代号、端口和摘要。`installerSha256`、`previousInstallerSha256` 标识两个安装包，`backendSha256`、`previousBackendSha256` 分别来自新旧安装目录中的 `backend/echo-backend.exe`。`comparison` 为 `build-only` 时仅证明同版本不同构建间的上述操作。旧版本号低于当前版本号时报告 `upgrade-rollback`。结果只涵盖这两份安装包和这组合成数据，不能证明就地覆盖安装、历史用户数据迁移或自动回滚安全。

### Windows 同路径覆盖、卸载和旧构建回装

在 Windows x64 图形桌面上用 `scripts/verify-windows-lifecycle.mjs` 检查两份已验证的安装包。下文用 A 表示旧构建，B 表示新构建。A 的三段数字版本不得高于 B，按各段数值比较且不接受前导零。两者的安装包和后端摘要都必须不同。

- 两个受信任且支持 `/ECHOISOLATED=1` 的本地安装包。对照可信构建记录确认各自的 SHA-256。更早的安装器可能忽略隔离开关。
- 上节双包验收生成的成功 JSON 报告，分别包含 A 和 B 的五次启动记录。同版本共同验收时可向 `--previous-report` 和 `--report` 传入同一份报告。跨版本时两处必须传入针对 A 到 B 的同一份完整 `upgrade-rollback` 对照报告，不能用两场单独的验证拼接。脚本按摘要识别每个包在报告中的位置，核对产品、版本、后端、SDK、会话及退出结果。报告须来自独立可信的验收过程，不能仅凭收到的 EXE 和随附 JSON 判断发布者身份。
- 按 `.github/workflows/build-desktop.yml` 下载并校验完整的 Inno Setup 6.7.3 工具包。`ECHO_ISCC` 指向其中的 `tools\ISCC.exe`，脚本会复核编译器 SHA-256。使用现有本地临时父目录，至少留出 6 GiB 空间。脚本默认启用前述内存检查，并接受相同的三个数值参数。

以下示例从仓库根目录运行。按实际位置替换路径，`--out` 必须指向已有目录中的新 JSON 文件。使用 Echo OS 时将 `--app` 改为 `os`，并使用对应的版本、安装包和报告。

```powershell
$env:TEMP = $env:TMP = 'D:\qa\temp'
$env:ECHO_ISCC = 'D:\qa\inno\tools\ISCC.exe'
$a = 'D:\qa\previous\EchoAI-Setup-0.2.0-win-x64.exe'
$b = 'D:\qa\current\EchoAI-Setup-0.2.0-win-x64.exe'
node scripts/verify-windows-lifecycle.mjs --app ai `
  --previous-installer $a --previous-version 0.2.0 `
  --previous-sha256 (Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash `
  --previous-report 'D:\qa\previous-comparison.json' `
  --installer $b --installer-sha256 (Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash `
  --report 'D:\qa\current-comparison.json' --out 'D:\qa\ai-lifecycle.json'
```

脚本自行分配临时目录，无法指定已有安装目录或卸载器。A 和 B 先分别安装到空路径。脚本从 B 恢复文件，重新生成并逐项核对发行清单，用相同的文件复制规则和目标目录预检脚本编译专用 QA 安装器。它使用独立的临时应用 ID，只接受本次创建的目标目录和随机标识，生成 Inno 卸载器，禁用卸载注册、快捷方式以及关闭或重启其他应用。

1. A 创建合成草稿和任务。QA 安装器把 B 覆盖到同一路径，核对文件内容并读回数据。
2. 调用本次生成的 Inno 卸载器，确认 B 的文件和卸载记录均已移除，独立哨兵文件及 A 独有的文件逐项保持原样。只有核对通过才会将已验证的剩余文件移到本次工作区内，再把 A 回装到原路径，核对完整摘要并读回原数据。
3. 再次覆盖到 B，验证原配置和新配置隔离，最后再次调用卸载器并核对结果。清理工作区不会替代卸载断言。

报告中同版本比较标为 `build-only`，跨版本比较标为 `upgrade-rollback`。`rollbackVia` 为 `uninstall-reinstall`。`launches` 记录五次启动，`cycles` 记录两次卸载及保留文件数。回装后的完整摘要须与 A 的首次安装相同。结果只覆盖所测的两个实际构建及合成数据，不能用同版本结果推断跨版本迁移，也不代表支持直接降级。QA 安装器在本机重新编译且未签名，无法验证原始安装器的签名信任链、正式产品注册、快捷方式或生产卸载记录。

#### 验证旧文件隔离

正式 Inno 的 `[Files]` 和备用 PowerShell 的 `Copy-Item` 都按新构建复制文件，安装目录可能仍含旧构建独有的资源。未传 `--reference` 时，上述命令记录这种覆盖行为，报告标记为 `observation-only`。首次采样的报告应与受信任的构建记录一起保存，并在另一轮使用前复核来源和摘要。

用同一对安装包和相同资格报告再运行一轮，保留上例所有参数，将最后的 `--out` 替换为下面两行。

```powershell
  --reference 'D:\qa\ai-lifecycle.json' `
  --out 'D:\qa\ai-lifecycle-isolated.json'
```

这会启用 `reference-quarantine`。隔离验证只操作本次创建的测试目录。正式安装和卸载逻辑未变。新旧两次清单必须分别匹配参考报告中的文件数和完整摘要。即使测试报告记录了相对文件名，验证器也只读取从本次全新安装中枚举的路径。

1. 每次覆盖前检查目录身份、文件内容和哨兵。未知文件、额外目录、链接、Windows 路径冲突、已修改文件都会阻止覆盖。只将 A 独有的普通文件逐个移入安装路径外的本次临时目录。预检中断时按相反顺序放回已移动文件。若还原路径已被占用或内容改变，停止操作，报告失败。
2. 启动 B 之前核对完整目标清单，确认只有 B、哨兵及本次 Inno 卸载记录。卸载前后复核隔离区内容。卸载后原目录仅允许留下哨兵文件。安装已经开始后遇到异常，脚本停止验收，避免将两个构建重新混合。
3. 第一次卸载后在原路径重新安装受信任的 A，逐项核对完整文件清单，并通过一次实际启动验证合成数据可以读回。后续重新覆盖时独立执行相同检查。

验收时同时检查 `ok`、`upgradePolicy` 和 `rollbackPayloadSha256`。回装摘要须与 `previousPayloadSha256` 相同。`upgradePlan.exclusive` 列出旧版独有资源及逐文件 SHA-256。两次 `cycles` 记录中的 `quarantineVerified` 均应为真，`quarantinedFiles` 须与清单条目数一致，`quarantinedSha256` 须匹配 `upgradePlan.exclusiveSha256`。启动及卸载后原目录中的旧版独有文件数 `previousFilesInTargetAtLaunch`、`previousFilesInTargetAfterRemoval` 均应为零。隔离模式下 `preservedPreviousFiles` 表示隔离区保留的旧文件数。

可用 `node --test --test-concurrency=1 tests/scripts/windows-lifecycle.test.mjs` 运行合成回归。Windows 上设置 `ECHO_ISCC` 后还会编译一个小型测试包。单测不会启动任何安装器或卸载器。

### 验证环境与手动检查

本机托管模式下，桌面在 `127.0.0.1` 的独立端口提供只读前端。该进程先成功绑定地址，再把精确来源传给自启的后端。主机只向自己启动的服务申请本机身份。开发来源和额外的启动参数不能与此模式混用。原端口被占用时，桌面会换用空闲端口，浏览器保存的界面偏好可能需要重设。若后端端口已占用，托管模式会停止启动。原生桌面仅提供本机登录用户的 TV 交接通道，跨设备接收仍需连接同一个受信任的设备服务。

可用 `node --test tests/scripts/verify-installed-desktop.test.mjs` 单独检查脚本行为。此测试使用合成输入，不会运行安装包。

测试安装包时，传入 `/ECHOISOLATED=1 /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-`，同时显式传入 `/DIR="<当前 TEMP>\Echo-Install-<新 GUID>"`。目录必须是当前进程 `TEMP` 下尚不存在的直接子目录。缺少目录、路径不符或已存在会使安装程序退出。隔离模式不创建快捷方式、协议注册、卸载信息或卸载程序，也不会启动客户端。手动启动验证时另设临时的 `ECHO_DATA_DIR`，避免写入日常使用的账户与设置目录。

## Linux x64 成品验收

先核对构建来源和独立保存的 SHA-256。在启用沙箱、带本地 X11 显示的 Linux x64 临时用户环境中运行。使用 Node 22，确保临时分区允许执行程序并能容纳解压后的完整包和后端。只运行受信任的普通镜像文件，不要用 root。建议将网络限制在回环接口，验收脚本本身不创建网络命名空间。

~~~bash
chmod u+x "$image"
node scripts/verify-linux-appimage.mjs --app ai --version 0.2.0 \
  --image "$image" --sha256 "$trustedSha256" --out "$newReport"
~~~

镜像、输出均使用绝对路径。给 Echo OS 传入匹配的镜像和摘要，改用 `--app os --version 0.3.0`，另选尚不存在的 JSON 报告。保留系统提供的本地 `DISPLAY`。缺少独立的 `XDG_RUNTIME_DIR` 时脚本自动为每次启动创建私有目录。

运行器校验架构、摘要及文件身份后，用 `--appimage-extract-and-run` 进入自检和三次界面启动。检查本地后端、所有者会话、IPC 版本、草稿写入、同一配置重开和独立配置隔离。每次退出后检查启动进程组以及回执中的回环端口，清理解压目录。通过后才写报告。此项不覆盖 FUSE 挂载、桌面集成、主动脱离进程组的子进程或其他 Linux 发行版。

用 `node --test tests/scripts/linux-appimage.test.mjs` 验证判定规则。单元测试不启动原生程序。

## CI 原生工具包

`prepare_runtime.py` 默认使用 Echo Chromium 的 [Windows 运行时](https://github.com/dengdenghua/echo-chromium/releases/tag/v0.2.1)、[Windows 浏览器](https://github.com/dengdenghua/echo-chromium/releases/tag/v0.2.0)和 [Linux 运行时](https://github.com/dengdenghua/echo-chromium/releases/tag/v0.3.0)，同时锁定 SDK 提交和各文件的 SHA-256。Windows 构建机用 7-Zip 解包浏览器，Linux 构建机使用固定版本的 appimagetool 和 AppImage 运行时。缺包、空文件、校验不符都会中止构建。

macOS 需要在仓库变量中提供对应架构的原生工具包 HTTPS 地址及 SHA-256。Windows 和 Linux 也可用同一方式覆盖默认输入。下表中的压缩包文件名为建议值。

| 平台 | 压缩包文件名 | 变量前缀，分别追加 `_URL` 和 `_SHA256` |
| --- | --- | --- |
| Windows | `echo-shell-win32-x64.tar.gz` | `ECHO_RUNTIME_WIN32_X64` |
| Linux | `echo-shell-linux-x64.tar.gz` | `ECHO_RUNTIME_LINUX_X64` |
| Apple Silicon | `echo-shell-darwin-arm64.tar.gz` | `ECHO_RUNTIME_DARWIN_ARM64` |
| Intel Mac | `echo-shell-darwin-x64.tar.gz` | `ECHO_RUNTIME_DARWIN_X64` |

压缩包顶层必须直接包含 `echo-runtime/` 和 `echo-sdk/`。前者须包括 `echo_shell`（Windows 为 `echo_shell.exe`）、动态库、语言包、资源包等成套运行文件。后者包含 `index.mjs` 和 SDK 依赖。Windows 再加入 `lean-browser/Chrome-bin/`，Linux 再加入可执行文件 `appimagetool`。以下命令在专用工具包目录中创建压缩包，未包含上传操作。

```sh
tar -czf ../echo-shell-win32-x64.tar.gz echo-runtime echo-sdk lean-browser
tar -czf ../echo-shell-linux-x64.tar.gz echo-runtime echo-sdk appimagetool
tar -czf ../echo-shell-darwin-arm64.tar.gz echo-runtime echo-sdk
```

正式 Windows 构建使用 `WINDOWS_CODE_SIGNING_CERTIFICATE_BASE64`、`WINDOWS_CODE_SIGNING_CERTIFICATE_PASSWORD`，验证签名和时间戳。正式 macOS 构建使用 `MACOS_CSC_LINK`（Base64 编码的 P12）、`MACOS_CSC_KEY_PASSWORD` 和可选的 `APPLE_SIGNING_IDENTITY`。公证使用 `APPLE_API_KEY`（P8 原文）、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`，或 `APPLE_ID`、`APPLE_APP_PASSWORD`、`APPLE_TEAM_ID`。如需在本地执行签名和公证，设置 `ECHO_SIGN_RELEASE=1`，并预先在本机安装相应 Apple 证书。预览包使用单独的未签名流程。
打包器只在复制出的 SDK 中匹配旧版 IPC 出错回复逻辑。当窗口退出且 SDK 已关闭通信管道时，停止发送迟到的错误回复。连接仍然有效时，回复失败继续向上抛出。打包清单 `manifest.json` 记录原始入口文件摘要、打包后的摘要和使用的兼容修复。验收脚本在第一次启动前核对安装目录中 `echo-sdk/index.mjs` 的 SHA-256，并将清单信息与安装程序摘要写入结果。摘要用于关联受测文件，发布者身份仍需通过代码签名验证。
