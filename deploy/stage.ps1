param(
    [Parameter(Mandatory = $true)][string]$Server,
    [switch]$Install
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$archive = Join-Path $root 'out\website2video.tar.gz'
if (-not (Test-Path -LiteralPath $archive)) { throw 'Run npm run release first.' }
if ($Server -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]+$') { throw 'Invalid host' }
$Host.UI.RawUI.WindowTitle = 'SSH 208 - Website2Video'
New-Item -ItemType Directory -Path (Join-Path $root 'output') -Force | Out-Null
Write-Host "Website2Video | $Server" -ForegroundColor Cyan
Write-Host 'Stage the application in a NEW private directory under your home directory.'
Write-Host 'Install production npm packages there and check runtime dependencies.'
if ($Install) {
    Write-Host 'First install only: root login, /opt/website2video and two isolated systemd services.'
    Write-Host 'Listen on 127.0.0.1:8180 and test two public websites. No public port is opened.'
}
Write-Host 'No change to existing sites, system packages, firewall or Nginx.'
$account = (Read-Host 'SSH username (leave empty to cancel)').Trim()
if (-not $account) { return }
if ($account -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$') { throw 'Invalid username' }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
$script = @'
set -eu
exec 2>&1
umask 077
stage=$(mktemp -d "$HOME/website2video.XXXXXXXX")
cd "$stage"
printf 'Stage: %s\n' "$stage"
cat > release.tar.gz
printf '%s  release.tar.gz\n' __HASH__ | sha256sum -c -
tar -xzf release.tar.gz
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then
  set +u
  . "$HOME/.nvm/nvm.sh"
  set -u
fi
node --version
npm --version
free -m
if command -v nginx >/dev/null; then
  nginx -T 2>/dev/null | grep -E '^[[:space:]]*server_name[[:space:]][^;]*msxs\.site([[:space:]]|;)' || :
fi
if command -v openssl >/dev/null; then
  for domain in msxs.site video.msxs.site; do
    printf 'Local TLS for %s: ' "$domain"
    timeout 5 openssl s_client -connect 127.0.0.1:443 -servername "$domain" </dev/null 2>/dev/null |
      openssl x509 -noout -enddate -ext subjectAltName 2>/dev/null | grep -E 'notAfter|msxs\.site' || echo unavailable
  done
fi
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --fetch-retries=1 --fetch-timeout=45000 --registry=https://registry.npmmirror.com
for bin in node_modules/@ffmpeg-installer/linux-x64/ffmpeg node_modules/@ffprobe-installer/linux-x64/ffprobe; do
  if [ -f "$bin" ]; then chmod 755 "$bin"; fi
done
export CAPTURE_MODE=browser
node deploy/preflight.ts
if [ __INSTALL__ = yes ]; then bash deploy/install.sh; fi
'@
$script = $script.Replace('__INSTALL__', $(if ($Install) { 'yes' } else { 'no' }))
$script = $script.Replace('__HASH__', $hash).Replace("`r", '')
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = (Get-Command ssh.exe).Source
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$remote = $script.Replace('"', '\"')
$info.Arguments = "-T -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=15 -l $account $Server `"$remote`""
$ssh = [System.Diagnostics.Process]::Start($info)
$log = Join-Path $root 'output\stage.log'
$writer = [IO.StreamWriter]::new($log, $false, [Text.Encoding]::UTF8)
$writer.AutoFlush = $true
$stream = [IO.File]::OpenRead($archive)
try {
    $stream.CopyTo($ssh.StandardInput.BaseStream)
    $ssh.StandardInput.Close()
    Write-Host 'Waiting for remote checks...'
    while ($null -ne ($line = $ssh.StandardOutput.ReadLine())) {
        $writer.WriteLine($line)
        Write-Host $line
    }
    $ssh.WaitForExit()
    $writer.WriteLine("SSH exit $($ssh.ExitCode)")
} finally {
    $stream.Dispose()
    $ssh.StandardInput.Close()
    $writer.Dispose()
}
if ($ssh.ExitCode -ne 0) { throw "SSH exit $($ssh.ExitCode). See $log" }
Write-Host 'Remote checks passed.' -ForegroundColor Green
