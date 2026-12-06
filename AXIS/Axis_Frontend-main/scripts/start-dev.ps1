# A.X.I.S. dev launcher (run it through start-dev.bat).
#
#   1. starts the public tunnel and prints its address,
#   2. tells you the three places to update by hand (the helper's .env, Slack, GitHub),
#   3. waits for you, then starts the sign-in helper and the app.
#
# It never edits your .env or the Slack / GitHub settings, and never prints secrets.
# (ASCII only on purpose: Windows PowerShell 5.1 misreads other characters in a script without a BOM.)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# --- settings you may want to change -------------------------------------------------------
$HelperPort = 8787
$SlackAppId = 'A0CFQHUNRAR'   # from api.slack.com/apps (shown in your app list)
# -------------------------------------------------------------------------------------------

$envFile = Join-Path $root 'dev-oauth\.env'
$log = Join-Path $env:TEMP 'axis-tunnel.log'
$started = @()

function Header($text) { Write-Host ''; Write-Host ('=== ' + $text + ' ===') -ForegroundColor Cyan }
function Ok($text) { Write-Host ('  OK   ' + $text) -ForegroundColor Green }
function Warn($text) { Write-Host ('  !!   ' + $text) -ForegroundColor Yellow }
function Fail($text) { Write-Host ('  FAIL ' + $text) -ForegroundColor Red }

function Get-EnvValue($name) {
  if (-not (Test-Path $envFile)) { return $null }
  $m = Select-String -Path $envFile -Pattern ('^' + $name + '=(.*)$') | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value.Trim() }
  return $null
}

function Stop-All {
  foreach ($p in $script:started) {
    if ($p -and -not $p.HasExited) { & taskkill /PID $p.Id /T /F *> $null }
  }
  Remove-Item (Join-Path $env:TEMP 'axis-tunnel') -Recurse -Force -ErrorAction SilentlyContinue # tunnel credentials
}

# --- 1. checks -------------------------------------------------------------------------------
Header 'Checking your setup'
foreach ($tool in 'node', 'npm', 'cloudflared') {
  if (Get-Command $tool -ErrorAction SilentlyContinue) { Ok $tool }
  else {
    Fail "$tool was not found. Install it and open a new terminal."
    if ($tool -eq 'cloudflared') { Write-Host '       https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/' }
    exit 1
  }
}
if (-not (Test-Path (Join-Path $root 'node_modules'))) { Warn 'Installing packages (first run)...'; & npm install }

# creates dev-oauth\.env if missing, or fills in an empty TOKEN_KEY; never touches other lines
& npm run broker:init --silent

$envLocal = Join-Path $root '.env.local'
if ((Test-Path $envLocal) -and (Select-String -Path $envLocal -Pattern '^VITE_AUTH_BROKER_URL=\S+' -Quiet)) { Ok '.env.local points the app at the helper' }
else { Warn ('.env.local is missing VITE_AUTH_BROKER_URL. Add this line, then restart the app:  VITE_AUTH_BROKER_URL=http://localhost:' + $HelperPort) }

foreach ($key in 'SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET') {
  if (Get-EnvValue $key) { Ok "$key is set" } else { Warn "$key is empty in dev-oauth\.env" }
}

# --- 2. tunnel -------------------------------------------------------------------------------
Header 'Starting the public tunnel'
# "cloudflared tunnel --url" asks Cloudflare for a free tunnel and gives up after ~10 seconds, which is
# too short on some networks (it fails with "context deadline exceeded"). So ask Cloudflare ourselves
# with a longer wait (same free service, same request), then hand cloudflared the result.
$tunnelDir = Join-Path $env:TEMP 'axis-tunnel'
$credFile = Join-Path $tunnelDir 'credentials.json'
$cfgFile = Join-Path $tunnelDir 'config.yml'
$url = $null
$tunnel = $null
New-Item -ItemType Directory -Force $tunnelDir | Out-Null
for ($attempt = 1; $attempt -le 4 -and -not $url; $attempt++) {
  Remove-Item $log, $credFile, $cfgFile -ErrorAction SilentlyContinue
  $why = $null
  $json = $null
  try {
    $raw = & curl.exe -s -m 90 -X POST -H 'Content-Type: application/json' https://api.trycloudflare.com/tunnel
    if ($LASTEXITCODE -ne 0 -or -not $raw) { throw "no answer from api.trycloudflare.com (curl exit $LASTEXITCODE)" }
    $json = ($raw -join '') | ConvertFrom-Json
    if (-not $json.success) { throw 'Cloudflare refused the request' }
  } catch { $why = $_.Exception.Message }
  if (-not $why) {
    $r = $json.result
    (@{ AccountTag = $r.account_tag; TunnelSecret = $r.secret; TunnelID = $r.id } | ConvertTo-Json -Compress) | Set-Content -Path $credFile -Encoding ASCII
    @(('tunnel: ' + $r.id), ('credentials-file: ' + ($credFile -replace '\\', '/')), 'no-autoupdate: true', 'ingress:', ('  - service: http://localhost:' + $HelperPort)) | Set-Content -Path $cfgFile -Encoding ASCII
    $tunnel = Start-Process -FilePath 'cloudflared' -ArgumentList @('tunnel', '--config', "`"$cfgFile`"", '--logfile', "`"$log`"", 'run') -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 30 -and -not $url; $i++) {
      Start-Sleep -Seconds 1
      if ($tunnel.HasExited) { $why = 'cloudflared stopped right after starting'; break }
      $text = ''
      try { $text = Get-Content -Path $log -Raw -ErrorAction Stop } catch { }
      if ($text -match 'Registered tunnel connection') { $url = 'https://' + $r.hostname }
    }
    if (-not $url -and -not $why) { $why = 'no connection to Cloudflare after 30 seconds' }
  }
  if ($url) { break }
  Warn "Tunnel attempt $attempt of 4 failed: $why"
  if ($tunnel -and -not $tunnel.HasExited) { & taskkill /PID $tunnel.Id /T /F *> $null }
  Start-Sleep -Seconds 2
}
if (-not $url) {
  Fail 'Could not set up a tunnel (Cloudflare may be busy or blocked on this network). Try again in a minute.'
  exit 1
}
$started += $tunnel
Ok 'Tunnel is up'

# --- 3. what to update by hand ----------------------------------------------------------------
$current = Get-EnvValue 'PUBLIC_URL'
Header 'Update these three places (copy exactly)'
Write-Host ''
Write-Host '  1) dev-oauth\.env' -ForegroundColor White
Write-Host ('       PUBLIC_URL=' + $url) -ForegroundColor Green
if ($current -eq $url) { Write-Host '       (already matches)' -ForegroundColor DarkGray }
elseif ($current) { Write-Host ('       (currently: ' + $current + ')') -ForegroundColor DarkGray }
Write-Host ''
Write-Host '  2) Slack  >  OAuth & Permissions  >  Redirect URLs  (replace the old one, then Save URLs)' -ForegroundColor White
Write-Host ('       ' + $url + '/oauth/callback/slack') -ForegroundColor Green
Write-Host ''
Write-Host '  3) GitHub  >  your OAuth App  >  Authorization callback URL  (then Update application)' -ForegroundColor White
Write-Host ('       ' + $url + '/oauth/callback/github') -ForegroundColor Green
Write-Host ''

@(
  'A.X.I.S. public addresses (changes every time the tunnel restarts)',
  '',
  ('dev-oauth\.env      PUBLIC_URL=' + $url),
  ('Slack redirect URL   ' + $url + '/oauth/callback/slack'),
  ('GitHub callback URL  ' + $url + '/oauth/callback/github')
) | Set-Content -Path (Join-Path $root 'public-urls.txt') -Encoding ASCII
Write-Host '  (also saved in public-urls.txt)' -ForegroundColor DarkGray

try { Set-Clipboard -Value ('PUBLIC_URL=' + $url); Write-Host '  The line "PUBLIC_URL=..." is on your clipboard.' -ForegroundColor DarkGray } catch { }

$open = Read-Host "`n  Open the Slack and GitHub settings pages in your browser now? (y/N)"
if ($open -match '^[yY]') {
  Start-Process ('https://api.slack.com/apps/' + $SlackAppId + '/oauth')
  Start-Process 'https://github.com/settings/developers'
}

Write-Host ''
Read-Host '  Update the three places, then press Enter to start the helper and the app'

# --- 4. start the helper and the app (after the .env edit: the helper reads it at start) -------
Header 'Starting the sign-in helper and the app'
$started += Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', '"title AXIS sign-in helper && npm run broker"' -WorkingDirectory $root -PassThru

$health = $null
for ($i = 0; $i -lt 20 -and -not $health; $i++) {
  Start-Sleep -Seconds 1
  try { $health = Invoke-RestMethod -Uri "http://localhost:$HelperPort/health" -TimeoutSec 2 } catch { }
}
if ($health) {
  Ok 'Sign-in helper is running'
  foreach ($p in 'slack', 'github') {
    if ($health.configured.$p) { Ok "$p is configured" } else { Warn "$p is NOT configured (client ID or secret missing in dev-oauth\.env)" }
  }
} else {
  Fail 'The helper did not start. Look at its window for the reason.'
}

$started += Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', '"title AXIS app && npm run dev"' -WorkingDirectory $root -PassThru

Header 'Running'
Write-Host ('  App               http://localhost:5173   (if busy, the app window shows the address it used)')
Write-Host ('  Helper            http://localhost:' + $HelperPort + '/health')
Write-Host ('  Public address    ' + $url)
Write-Host ''
Write-Host '  Windows opened: tunnel (minimized), helper, app.' -ForegroundColor DarkGray
Write-Host ''
Read-Host '  Press Enter here to stop everything'
Stop-All
Write-Host '  Stopped.' -ForegroundColor Green
