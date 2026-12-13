# 试用复用与收款对账

在[离线试用](ECHO_PILOT.md)结束后，由独立复核人用现场记录、实际收款凭证和费用账单对账。每次核对同一产品、版本、设备与观察窗口的一个真人批次。自动化脚本、模拟付款和表单测试夹具一律不得录入。真实人员独立操作合成题目可计入真人试用。

## 两步运行

在主仓根目录的 PowerShell 中执行，先将 $batch 指向现有的匿名终稿。导出文件、复核表和原始证据均留在受控目录，勿提交到仓库。

~~~powershell
$batch = Join-Path $HOME "echo-pilot.json"
$ledger = Join-Path $HOME "echo-review.json"
.\.venv\Scripts\python.exe -B -m scripts.pilot_reconcile $batch $ledger --template
~~~

首条命令自动计算批次 SHA-256，带入原币种和所有试用者的随机编号。复核表拒绝覆盖。补齐下列字段后，去掉模板开关即可只读核对。

~~~powershell
.\.venv\Scripts\python.exe -B -m scripts.pilot_reconcile $batch $ledger
~~~

## 复核表

- 独立核实真人操作及完整名单后才填 **independent_human_review** 为 true，并在 **observation_sha256** 填本批脱敏观察记录摘要。先约定 **cycle_end** 为初试最后一天，**next_cycle_end** 为下周期最后一天。**as_of** 是本次核对日期，三者均按 YYYY-MM-DD。下周期从初试结束的次日算起。保留未完成和放弃尝试，按时间排序。原批次字节改变后须重新生成模板。
- 按人填 **followup_sha256**。确认主动复用还需在原表填 reused 为 true，在 **reuse_attempt_id** 填该人下周期的原尝试编号。v2 只接受已有初期 A/B 使用记录且后续明确标记 reuse 的 A/B 尝试。v1 需要复核人另行排除受邀复测和重试。只随访了意向不能确认复用。
- **statement_sha256** 对应此人的订单及退款对账记录。**orders** 未核查留 null，已核实无订单填空数组。每笔订单只录一次，使用截至核对日的累计状态，不能将退款另列为新订单。
- **metered_sha256** 对应原批次 metered_total 的整批实测账单，包含重试、失败和放弃。**support_sha256** 对应支持工时和成本记录，**support_s** 是总秒数，**support_extra** 仅填原费用中未包含的支持费用。已计入或确实零费用时填字符串 "0"。不清楚留 null，不得按干预次数猜工时或金额。
- 金额使用同一 **currency** 币种的非负十进制字符串，最多六位小数，不混币、不换算。未核实金额不要补零。全无金额时可不填币种。

| 每笔订单字段 | 填写规则 |
| --- | --- |
| order_sha256 | 对应这笔订单的稳定匿名凭证摘要，同一笔不得因状态变化换编号 |
| status | settled 已到账，pending 尚未到账，free 免单 |
| received | settled 填累计实收总额，必须大于零。其他状态填 null |
| refunded | settled 填累计已退款金额，不得超过实收。其他状态填 null |

所有凭证均使用各自唯一的脱敏副本，仅在表中填 64 位小写十六进制摘要。可用 PowerShell 计算，例如 (Get-FileHash -LiteralPath $redactedFile -Algorithm SHA256).Hash.ToLowerInvariant()。不要把姓名、账号、订单号、原始凭证或其可猜测的直接哈希写入表内。每类记录使用独立的随机匿名标记，原件由复核方保管。摘要可用于回查，不能自动证明凭证来源、真人身份或真实到账。

## 如何解读

- **next_cycle_reuse** 按完整名单计算。未到期为 not_due，窗口内仍待观察为 open，结束后缺凭证为 unknown。窗口结束且人人有结论才给比例。**abandonment_rate** 按所有尝试计算主动放弃率，不据此推断用户流失。
- **net_payers_as_of** 按截至核对日仍有净付款的试用者去重。原表 payment_verified 对应历史实收，全额退款时仍为 true，但此笔净额为零。**reconciled_orders** 分列已到账、部分退款、全额退款、未到账与免单。缺任一人的收款复核时，净付款率和全批净实收均留空。
- **per_success_including_support** 用实测成本加未重复计入的支持费用，除以原始口径下的正确交付数。无成功交付、交付状态待核实、缺费用凭证或支持工时均留空。
- 输入错误、重复订单或矛盾记录返回 1。原始风险核查停止时返回 stop 和退出码 2，仍有缺项或待收款时返回 needs_evidence 和退出码 2。manual_review 返回 0，仅表示可交给人工复核。输出含两个输入文件的摘要和汇总，不含个人与订单编号。脚本不会自动作出商业达标或扩大试用的结论。
