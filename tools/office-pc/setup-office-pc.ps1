# One time setup for the office PC. Run it once in PowerShell (right click, Run with PowerShell).
# It asks for the hub secret (typed, not shown, not saved in any file), saves it as a Windows user setting,
# downloads the push script, schedules it three times a day, and runs it once so you see the result.
$ErrorActionPreference = 'Stop'
$dir = 'D:\software\nalanda-outbox'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }

$sec = Read-Host 'Paste the hub secret (the STAFF_UPDATE_SECRET value) and press Enter' -AsSecureString
$secret = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
if (-not $secret -or $secret.Length -lt 16) { throw 'That does not look like the secret (too short).' }
[Environment]::SetEnvironmentVariable('NALANDA_HUB_SECRET', $secret, 'User')
$env:NALANDA_HUB_SECRET = $secret

$script = Join-Path $dir 'push-salesperson-messages.ps1'
$raw = 'https://raw.githubusercontent.com/laveshne19/nalanda-whatsapp-hub/main/tools/office-pc/push-salesperson-messages.ps1'
Invoke-WebRequest -Uri $raw -OutFile $script -UseBasicParsing
Write-Host "Downloaded $script"

foreach ($t in @(@('Nalanda push 0950', '09:50'), @('Nalanda push 1250', '12:50'), @('Nalanda push 1620', '16:20'))) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
  $trigger = New-ScheduledTaskTrigger -Daily -At $t[1]
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $t[0] -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Host "Scheduled: $($t[0]) every day at $($t[1])"
}

Write-Host 'Sending once now as a test...'
try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script } catch { Write-Host $_.Exception.Message }
Write-Host "Done. The log is $dir\push_log.txt"
