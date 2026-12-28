# Install AgentBees (`bees`) on Windows:
#
#   irm https://agentbees.ai/install.ps1 | iex
#
# Downloads the standalone bees binary from the GitHub release, checks it against the release's SHA256SUMS,
# installs it as %LOCALAPPDATA%\Programs\AgentBees\bin\bees.exe and adds that folder to your user PATH.
# No Node, Python or Java needed.
#
# Settings (environment variables):
#   BEES_VERSION        a version such as 0.1.8 (default: the latest release)
#   BEES_INSTALL_DIR    where to put bees.exe (default: %LOCALAPPDATA%\Programs\AgentBees\bin)
#
# Part of AgentBees, https://agentbees.ai (PolyForm Noncommercial 1.0.0).

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    function Fail($message) { throw "AgentBees: $message" }

    if (-not [Environment]::Is64BitOperatingSystem) {
        Fail 'needs 64-bit Windows. Install with npm instead: npm install -g @agentbees-cli/bees'
    }
    # Windows on ARM runs the x64 binary through its built-in emulation.
    $asset = 'bees-windows-x64.exe'
    $repo = 'https://github.com/agentbees/bees-releases'
    if ($env:BEES_DOWNLOAD_BASE) {
        $base = $env:BEES_DOWNLOAD_BASE.TrimEnd('/')   # for testing a local build
    } elseif ($env:BEES_VERSION) {
        $base = "$repo/releases/download/v$($env:BEES_VERSION.TrimStart('v'))"
    } else {
        $base = "$repo/releases/latest/download"
    }
    $dir = if ($env:BEES_INSTALL_DIR) { $env:BEES_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\AgentBees\bin' }

    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("bees-install-" + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        Write-Host "AgentBees: downloading $asset ..."
        Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile "$tmp\SHA256SUMS"
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile "$tmp\$asset"

        $expected = $null
        foreach ($line in Get-Content "$tmp\SHA256SUMS") {
            $parts = $line.Trim() -split '\s+\*?'
            if ($parts.Count -eq 2 -and $parts[1] -eq $asset) { $expected = $parts[0].ToLowerInvariant() }
        }
        if (-not $expected) { Fail "SHA256SUMS has no entry for $asset" }
        $actual = (Get-FileHash -Algorithm SHA256 "$tmp\$asset").Hash.ToLowerInvariant()
        if ($actual -ne $expected) { Fail "checksum mismatch for $asset (expected $expected, got $actual)" }

        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        $target = Join-Path $dir 'bees.exe'
        try {
            Move-Item -Force "$tmp\$asset" $target
        } catch {
            Fail "couldn't replace $target. Close anything running bees (for example a coding tool) and try again."
        }
    } finally {
        Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }

    $version = & $target --version
    if ($LASTEXITCODE -ne 0) { Fail "installed $target but it doesn't run on this machine" }
    Write-Host "AgentBees: installed bees $version to $target"

    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $entries = @($userPath -split ';' | Where-Object { $_ })
    if ($entries -notcontains $dir) {
        [Environment]::SetEnvironmentVariable('Path', (($entries + $dir) -join ';'), 'User')
        $env:Path = "$env:Path;$dir"
        Write-Host "AgentBees: added $dir to your user PATH (open a new terminal for other windows to see it)"
    }
    Write-Host 'AgentBees: next, cd your-repo; bees init'
}
