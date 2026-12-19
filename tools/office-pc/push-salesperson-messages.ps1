# Sends the newest salesperson collection messages from this PC to the WhatsApp hub.
# Run three times a day after the statements refreshes (Task Scheduler at 09:50, 12:50 and 16:20). The hub sends at
# 10:00, 13:00 and 16:30 IST, one message to each salesperson only, never the same file twice and never old numbers.
#
# One time setup:
#   1. Put the hub secret in a Windows user environment variable called NALANDA_HUB_SECRET
#      (Start menu > "Edit environment variables for your account" > New). It is the same value as STAFF_UPDATE_SECRET on the server.
#   2. Fill "phone" for every salesperson in D:\software\nalanda-app\config.json, e.g. "phone": "91XXXXXXXXXX".
#      The hub only messages numbers on its allowed staff list, so tell Claude which new numbers to add.
param(
  [string]$File = 'D:\software\nalanda-outbox\salesperson_messages_LATEST.json',
  [string]$Url  = 'https://srv1693296.hstgr.cloud/report/salesperson-messages',
  [string]$Log  = 'D:\software\nalanda-outbox\push_log.txt'
)
$ErrorActionPreference = 'Stop'
function Write-Log($m) { Add-Content -Path $Log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) }
try {
  $secret = [Environment]::GetEnvironmentVariable('NALANDA_HUB_SECRET', 'User')
  if (-not $secret) { $secret = $env:NALANDA_HUB_SECRET }
  if (-not $secret) { throw 'NALANDA_HUB_SECRET is not set' }
  if (-not (Test-Path $File)) { throw "file not found: $File" }

  $bytes = [IO.File]::ReadAllBytes($File)
  $json = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
  $today = (Get-Date).ToString('yyyy-MM-dd')
  if (-not $json.generated -or -not $json.generated.StartsWith($today)) {
    throw "the file is dated '$($json.generated)', not today ($today). Not sent, check the statements app refresh."
  }

  $hmac = New-Object System.Security.Cryptography.HMACSHA256
  $hmac.Key = [Text.Encoding]::UTF8.GetBytes($secret)
  $sig = ($hmac.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join ''
  $resp = Invoke-WebRequest -Uri $Url -Method Post -Body $bytes -ContentType 'application/json' -Headers @{ 'x-update-signature' = "sha256=$sig" } -UseBasicParsing
  Write-Log ("OK  generated={0}  messages={1}  hub says: {2}" -f $json.generated, @($json.messages).Count, $resp.Content)
  Write-Host "Sent to the hub: $($resp.Content)"
} catch {
  Write-Log ("ERROR  " + $_.Exception.Message)
  Write-Error $_.Exception.Message
  exit 1
}
