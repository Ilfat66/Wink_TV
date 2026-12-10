$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    python -m unittest test_connection.py
    if ($LASTEXITCODE -ne 0) { throw 'Controller reconnect checks failed' }
    python verify-programme-watch.py
    if ($LASTEXITCODE -ne 0) { throw 'Programme watch checks failed' }
    $winkNode = python -c "from playwright._impl._driver import compute_driver_executable; print(compute_driver_executable()[0])"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot locate the bundled Node runtime' }
    & $winkNode 'archive-core.test.cjs'
    if ($LASTEXITCODE -ne 0) { throw 'Archive model checks failed' }
    & $winkNode 'playback-recovery.test.cjs'
    if ($LASTEXITCODE -ne 0) { throw 'Playback recovery checks failed' }
    & $winkNode 'archive-buffer.test.cjs'
    if ($LASTEXITCODE -ne 0) { throw 'Archive lifecycle checks failed' }
    python -m PyInstaller --noconfirm 'Wink TV.spec'
    if ($LASTEXITCODE -ne 0) { throw 'PyInstaller failed' }
    $winkDist = Join-Path $PSScriptRoot 'dist\Wink TV'
    $winkCheck = Start-Process -FilePath (Join-Path $winkDist 'Wink TV.exe') -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
    if ($winkCheck.ExitCode -ne 0) { throw 'Application self-test failed' }
    $winkCommit = (git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Cannot identify Git commit' }
    $winkDirty = @(git status --porcelain).Count -gt 0
    $winkInfo = @{
        version = (Get-Content -LiteralPath 'VERSION' -Raw).Trim()
        commit = $winkCommit
        dirty = $winkDirty
        builtUtc = [DateTime]::UtcNow.ToString('o')
    }
    $winkInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $winkDist 'build-info.json') -Encoding UTF8
    Copy-Item -LiteralPath 'APP-README.txt' -Destination (Join-Path $winkDist 'README.txt') -Force
    Compress-Archive -LiteralPath $winkDist -DestinationPath (Join-Path $PSScriptRoot 'Wink-TV-Windows.zip') -Force
    Get-FileHash -LiteralPath 'Wink-TV-Windows.zip' -Algorithm SHA256
} finally {
    Pop-Location
}
