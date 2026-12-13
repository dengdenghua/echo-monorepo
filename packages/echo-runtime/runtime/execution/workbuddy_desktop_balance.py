"""Read the balance shown by the local WorkBuddy profile menu using Windows UI Automation."""

from __future__ import annotations

import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import NotRequired, TypedDict

from runtime.execution.workbuddy_checkin import station_day


class DesktopBalance(TypedDict):
    account_name: str
    balance: float
    daily: NotRequired[dict]


# Windows ships the UI Automation assemblies. This probe only queries the official
# client's menu controls and emits the two visible labels, never the window tree.
_PROBE = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$type = [System.Windows.Automation.ControlType]
$desc = [System.Windows.Automation.TreeScope]::Descendants
$child = [System.Windows.Automation.TreeScope]::Children
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$install = Join-Path $env:LOCALAPPDATA 'Programs\WorkBuddy\versions'
$app = @(Get-Process -Name 'WorkBuddy-app' -ErrorAction SilentlyContinue | Where-Object {
    $_.SessionId -eq $session -and $_.MainWindowHandle -ne 0 -and
    $_.Path -like "$install\*\WorkBuddy-app.exe" -and $_.MainWindowTitle -eq 'WorkBuddy'
})
if ($app.Count -ne 1) { return }
function byType($t) {
    New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, $t)
}
function profileTrigger($window) {
    $triggers = @(foreach ($item in $window.FindAll($desc, (byType $type::MenuItem))) {
        if ($item.Current.AutomationId -notmatch '^wb-popover-trigger\\?:') { continue }
        $name = $item.FindFirst($child, (byType $type::Text))
        $avatar = $item.FindFirst($child, (byType $type::Image))
        if ($name -and $avatar -and $name.Current.Name -and
            $avatar.Current.Name -ceq $name.Current.Name -and
            $item.Current.Name -ceq ($name.Current.Name + ' ' + $name.Current.Name)) {
            $item
        }
    })
    if ($triggers.Count -eq 1) { $triggers[0] }
}
$owner = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, [int]$app[0].Id)
$windows = @($ae::RootElement.FindAll($child, $owner) | Where-Object {
    $_.Current.Name -eq 'WorkBuddy' -and !$_.Current.IsOffscreen
})
$profiles = @(foreach ($w in $windows) {
    $t = profileTrigger $w
    if ($t) { @{Window=$w; Trigger=$t} }
})
if ($profiles.Count -ne 1) {
    if ($profiles.Count -eq 0 -and $windows.Count -le 2) {
        @{pid=$app[0].Id; windows=@($windows | ForEach-Object { $_.Current.NativeWindowHandle })} | ConvertTo-Json -Compress
    }
    return
}
$window = $profiles[0].Window
$trigger = $profiles[0].Trigger
$menuId = $trigger.Current.AutomationId.Replace('wb-popover-trigger', 'wb-popover')
$menuCondition = New-Object System.Windows.Automation.PropertyCondition($ae::AutomationIdProperty, $menuId)
function profileMenu {
    $menu = $window.FindFirst($desc, $menuCondition)
    if ($menu -and $menu.Current.ControlType -eq $type::Menu -and !$menu.Current.IsOffscreen) { $menu }
}
function visibleDailyReceipt {
    $goId = New-Object System.Windows.Automation.PropertyCondition($ae::AutomationIdProperty, 'go')
    $go = $window.FindFirst($desc, $goId)
    if (!$go -or $go.Current.ControlType -ne $type::Button -or $go.Current.IsOffscreen -or
        $go.Current.Name -ne '今日已领取') { return }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $card = $walker.GetParent($go)
    if (!$card) { return }
    $texts = @($card.FindAll($child, (byType $type::Text)) | ForEach-Object { $_.Current.Name })
    $index = [array]::IndexOf($texts, '每日可领')
    if ($index -gt 0 -and $index + 2 -lt $texts.Count -and $texts[$index - 1] -eq 'Buddy加油站' -and
        $texts[$index + 2] -like '积分*' -and $texts[$index + 1] -match '^[1-9][0-9]{0,5}$') {
        return [int]$texts[$index + 1]
    }
}
$menu = profileMenu
$daily = visibleDailyReceipt
$opened = $false
try {
    if (!$menu -and $openProfile) {
        $invoke = $null
        if (!$trigger.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) { return }
        $invoke.Invoke()
        $opened = $true
        for ($i = 0; $i -lt 10 -and !$menu; $i++) {
            Start-Sleep -Milliseconds 100
            $menu = profileMenu
        }
    }
    if (!$menu) { return }
    $account = $menu.FindFirst($child, (byType $type::Text))
    if (!$account -or $trigger.Current.Name -cne ($account.Current.Name + ' ' + $account.Current.Name)) { return }
    foreach ($card in $menu.FindAll($child, (byType $type::Button))) {
        $labels = $card.FindAll($child, (byType $type::Text))
        if ($labels.Count -ne 2 -or $labels[0].Current.Name -notin @('积分余额','Credit balance','Credits balance')) { continue }
        @{account_name=$account.Current.Name; amount=$labels[1].Current.Name; claimed_today=$daily} | ConvertTo-Json -Compress
        return
    }
} finally {
    if ($opened -and (profileMenu)) { $invoke.Invoke() }
}
"""

_AMOUNT = re.compile(r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?\Z")


def _read_labels(output: bytes, day: str) -> DesktopBalance | None:
    try:
        value = json.loads(output.decode("utf-8-sig"))
        if not isinstance(value, dict):
            return None
        account, amount = value.get("account_name"), value.get("amount")
        if not isinstance(account, str) or not account.strip() or len(account) > 128:
            return None
        if not isinstance(amount, str) or not _AMOUNT.fullmatch(amount):
            return None
        balance = float(amount.replace(",", ""))
    except (ValueError, OverflowError):
        return None
    if not math.isfinite(balance):
        return None
    result: DesktopBalance = {"account_name": account.strip(), "balance": balance}
    daily = value.get("claimed_today")
    if type(daily) is int and daily > 0 and day == station_day():
        result["daily"] = {"state": "claimed", "date": day, "amount": daily}
    return result


def read_desktop_balance(*, open_menu: bool = False) -> DesktopBalance | None:
    """Read a visible balance. Explicit reads may briefly open the account's profile menu."""
    if sys.platform != "win32":
        return None
    day = station_day()
    shell = (
        Path(os.environ.get("SYSTEMROOT", r"C:\Windows"))
        / "System32/WindowsPowerShell/v1.0/powershell.exe"
    )
    open_flag = "$true" if open_menu else "$false"
    try:
        result = subprocess.run(
            [
                str(shell),
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                f"$openProfile={open_flag}\n{_PROBE}",
            ],
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    labels = _read_labels(result.stdout, day)
    if labels is not None:
        return labels
    try:
        target = json.loads(result.stdout)
        if not isinstance(target, dict) or type(target.get("pid")) is not int:
            return None
        windows = target.get("windows")
        if not isinstance(windows, list) or not 1 <= len(windows) <= 2:
            return None
        from runtime.execution.workbuddy_desktop_ocr import read_open_profile

        amount = read_open_profile(shell, target["pid"], windows, explicit=open_menu)
        return _read_labels(json.dumps(amount).encode(), day) if amount else None
    except Exception:
        # Optional native OCR/capture providers also raise their own platform errors
        # if the selected window disappears or Windows declines a capture.
        return None
