param(
    [Parameter(Mandatory = $true)][string]$Server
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
Write-Host 'No change to existing sites, system packages, firewall or Nginx.'
$account = (Read-Host 'SSH username (leave empty to cancel)').Trim()
if (-not $account) { return }
if ($account -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$') { throw 'Invalid username' }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
$script = @'
set -eu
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
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --fetch-retries=1 --fetch-timeout=45000 --registry=https://registry.npmmirror.com
node deploy/preflight.ts
'@
$script = $script.Replace('__HASH__', $hash).Replace("`r", '')
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = (Get-Command ssh.exe).Source
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$remote = $script.Replace('"', '\"')
$info.Arguments = "-T -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=15 -l $account $Server `"$remote`""
$ssh = [System.Diagnostics.Process]::Start($info)
$reader = $ssh.StandardOutput.ReadToEndAsync()
$stream = [IO.File]::OpenRead($archive)
try {
    $stream.CopyTo($ssh.StandardInput.BaseStream)
} finally {
    $stream.Dispose()
    $ssh.StandardInput.Close()
}
Write-Host 'Waiting for the remote dependency check...'
$ssh.WaitForExit()
$report = $reader.GetAwaiter().GetResult()
$report | Tee-Object -FilePath (Join-Path $root 'output\stage.log') | Out-Host
Write-Host "SSH exit $($ssh.ExitCode)"
