# 结构图画图服务：装到本机、登录后自动在后台跑。
#   powershell -ExecutionPolicy Bypass -File tools\struct-agent\install.ps1
# 做三件事：
#   1. agent.mjs / cairosvg.py 复制到 %LOCALAPPDATA%\prestova-struct-agent\app
#      （不从仓库目录直接跑：仓库在 Google Drive 上，worktree 还会被清理）
#   2. 写一个 start.vbs，用它隐藏窗口启动 node（计划任务直接起 node 会弹一个黑窗）；
#      node 退出（崩溃、内存不够）15 秒后自动再启动
#   3. 计划任务「Prestova 结构图画图服务」：当前用户登录时运行；装完立刻启动一次
# 改了 agent.mjs 之后重跑这个脚本即可（会先停掉在跑的那个）。
# 卸载：schtasks /End /TN "Prestova 结构图画图服务"，结束命令行里带 prestova-struct-agent 的 wscript.exe 和 node.exe，
#       再 schtasks /Delete /TN "Prestova 结构图画图服务" /F，最后删 %LOCALAPPDATA%\prestova-struct-agent
$ErrorActionPreference = "Stop"
$name = "Prestova 结构图画图服务"
$home_ = Join-Path $env:LOCALAPPDATA "prestova-struct-agent"
$app = Join-Path $home_ "app"
$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) { throw "找不到 $node" }
New-Item -ItemType Directory -Force $app | Out-Null

# 停掉正在跑的旧版：先停负责自动重启的 wscript，不然 node 一停它又拉起来。按命令行里的路径认，别误杀别的程序
Get-CimInstance Win32_Process -Filter "Name='wscript.exe'" |
  Where-Object { $_.CommandLine -like "*prestova-struct-agent*start.vbs*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like "*prestova-struct-agent*agent.mjs*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Copy-Item (Join-Path $PSScriptRoot "agent.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "path-guard.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "quota.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "qa.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "qa-mcp.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "qa-stats.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "hub.mjs") $app -Force
Copy-Item (Join-Path $PSScriptRoot "qa-guide.md") $app -Force
Copy-Item (Join-Path $PSScriptRoot "kb_extract.py") $app -Force
Copy-Item (Join-Path $PSScriptRoot "cairosvg.py") $app -Force
Copy-Item (Join-Path $PSScriptRoot "fix_xlsx.py") $app -Force
Copy-Item (Join-Path $PSScriptRoot "set-claude-token.mjs") $app -Force

$vbs = Join-Path $home_ "start.vbs"
$cmd = '"' + $node + '" "' + (Join-Path $app "agent.mjs") + '"'
$vbsText = @(
  'Set sh = CreateObject("WScript.Shell")'
  'Do'
  '  sh.Run "' + $cmd.Replace('"', '""') + '", 0, True'
  '  WScript.Sleep 15000'
  'Loop'
) -join "`r`n"
[System.IO.File]::WriteAllText($vbs, $vbsText, (New-Object System.Text.UTF8Encoding $false))

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument ('"' + $vbs + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Output "已安装并启动：$name"
Write-Output "日志：$(Join-Path $home_ 'agent.log')"
