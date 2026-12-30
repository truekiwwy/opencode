# Builds this fork and installs it as `opencode`, replacing any official install.
# Extra arguments go to the build (for example --baseline).
$ErrorActionPreference = "Stop"

function Invoke-Bun {
  & bun @args
  if ($LASTEXITCODE -ne 0) { throw "bun $args failed" }
}

$bin = "$HOME\.local\bin"
$target = "$bin\opencode.exe"

# Build first: the official version is only removed once there is something to replace it with.
Push-Location $PSScriptRoot
Invoke-Bun install --frozen-lockfile
Set-Location packages\cli
# The local channel disables auto-update, which would put the official version back.
$env:OPENCODE_CHANNEL = "local"
Invoke-Bun run build --single --skip-install --skip-web-ui @args
$built = Get-ChildItem dist\cli-windows-*\bin\opencode.exe | Sort-Object LastWriteTime | Select-Object -Last 1
Pop-Location

# A running executable cannot be replaced. OpenCode 1 has no background service.
$env:Path = "$bin;$env:Path"
Get-Command opencode, opencode-custom -All -ErrorAction SilentlyContinue | ForEach-Object {
  if ((& $_.Source --version) -notlike "1.*") { & $_.Source service stop }
}

if (Get-Command npm -ErrorAction SilentlyContinue) { npm uninstall -g "@opencode/cli" opencode-ai }
if (Test-Path "$HOME\.bun\install\global\package.json") { bun remove -g "@opencode/cli" opencode-ai }
if (Test-Path "$HOME\scoop\apps\opencode") { scoop uninstall opencode }
Remove-Item "$HOME\.opencode\bin\opencode*", "$bin\opencode-custom.exe" -ErrorAction SilentlyContinue

New-Item -ItemType Directory -Force $bin | Out-Null
Copy-Item $built.FullName $target -Force

# Auto-resume and reformboss fallback plugin, loaded by opencode from the global config.
$plugins = "$HOME\.config\opencode\plugins"
New-Item -ItemType Directory -Force $plugins | Out-Null
Copy-Item "$PSScriptRoot\extras\auto-resume.ts" $plugins -Force

# Read unexpanded so that %VAR% entries in the user PATH survive the rewrite.
$userPath = (Get-Item HKCU:\Environment).GetValue("Path", "", "DoNotExpandEnvironmentNames")
$entries = @($userPath -split ";" | Where-Object { $_ -and $_ -ne $bin })
Set-ItemProperty HKCU:\Environment Path (@($bin) + $entries -join ";") -Type ExpandString
# Set-ItemProperty does not tell Windows that the environment changed; this call does.
[Environment]::SetEnvironmentVariable("OPENCODE_PATH_REFRESH", $null, "User")

$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
$others = Get-Command opencode -All -ErrorAction SilentlyContinue | Where-Object Source -ne $target
if ($others) {
  Write-Warning "Another opencode is still installed, uninstall it: $($others.Source -join ', ')"
}

Write-Host "Installed opencode $(& $target --version). Open a new terminal and run: opencode"
