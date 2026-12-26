[CmdletBinding()]
param([switch]$Apply)

# Dry run by default. Only named, rebuildable folders inside this checkout qualify.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$workspacePrefix = $workspaceRoot.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$relativeTargets = @(
    '.scratchpad',
    'onchain/target',
    'onchain/.anchor',
    'backend/target',
    'android/app/build',
    'android/build',
    'android/.gradle',
    'android/app/.cxx',
    'android/.kotlin',
    'web/dist',
    'web/.vite'
)

function Get-CheckedTarget([string]$RelativePath) {
    $candidate = [IO.Path]::GetFullPath((Join-Path $workspaceRoot $RelativePath))
    if (-not $candidate.StartsWith($workspacePrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Target escapes checkout: $RelativePath"
    }
    if (-not (Test-Path -LiteralPath $candidate)) { return $null }
    $resolved = (Resolve-Path -LiteralPath $candidate).Path
    if (-not $resolved.StartsWith($workspacePrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Resolved target escapes checkout: $RelativePath"
    }
    $item = Get-Item -LiteralPath $resolved -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Target must be an ordinary directory: $RelativePath"
    }
    $links = @(Get-ChildItem -LiteralPath $resolved -Recurse -Force -Attributes ReparsePoint)
    if ($links.Count) { throw "Refusing a target containing links or junctions: $RelativePath" }
    return $resolved
}

$targets = @()
foreach ($relative in $relativeTargets) {
    $absolute = Get-CheckedTarget $relative
    if ($null -eq $absolute) { continue }
    $size = 0L
    foreach ($file in @(Get-ChildItem -LiteralPath $absolute -Recurse -Force -File)) {
        $size += $file.Length
    }
    $targets += [pscustomobject]@{Folder = $relative; GiB = [math]::Round($size / 1GB, 3); Bytes = [long]$size; Path = $absolute}
}
$targets | Format-Table Folder, GiB -AutoSize | Out-Host
$totalBytes = 0L
foreach ($target in $targets) { $totalBytes += $target.Bytes }
Write-Output ('{0}: {1:N2} GiB of generated files.' -f $(if ($Apply) {'Removing'} else {'Dry run'}), ($totalBytes / 1GB))
if (-not $Apply) {
    Write-Output 'Close Android builds/emulators, then run: npm run clean:local -- -Apply'
    Write-Output '.secrets, .env, source code, tests, installed dependencies and dist APKs are preserved.'
    return
}

# Program identities may live in Anchor output. Preserve them before clearing any target.
foreach ($target in $targets) {
    $keys = @(Get-ChildItem -LiteralPath $target.Path -Recurse -Force -File -Filter '*-keypair.json')
    foreach ($key in $keys) {
        $digest = (Get-FileHash -LiteralPath $key.FullName -Algorithm SHA256).Hash
        $backupFolder = Join-Path $workspaceRoot '.secrets/cleanup-preserved'
        New-Item -ItemType Directory -Path $backupFolder -Force | Out-Null
        $backup = Join-Path $backupFolder ("$digest.json")
        if (-not (Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $key.FullName -Destination $backup }
        if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $digest) {
            throw 'Private key backup failed verification; cleanup stopped.'
        }
    }
}

$removedBytes = 0L
foreach ($target in $targets) {
    # Delete checked files individually, without recursive or force deletion.
    $checked = Get-CheckedTarget $target.Folder
    if ($null -eq $checked) { continue }
    $filePrefix = $checked.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    foreach ($file in @(Get-ChildItem -LiteralPath $checked -Recurse -Force -File)) {
        $resolvedFile = (Resolve-Path -LiteralPath $file.FullName).Path
        if (-not $resolvedFile.StartsWith($filePrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'A generated file resolved outside its checked directory.'
        }
        if ((Get-Item -LiteralPath $resolvedFile -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Refusing to remove a linked file.'
        }
        $bytes = $file.Length
        Remove-Item -LiteralPath $resolvedFile
        $removedBytes += $bytes
    }
    # Remove only empty directories, deepest first. No recursive delete is used.
    $emptyCandidates = @(Get-ChildItem -LiteralPath $checked -Recurse -Force -Directory | Sort-Object { $_.FullName.Length } -Descending)
    foreach ($directory in $emptyCandidates) {
        if (@(Get-ChildItem -LiteralPath $directory.FullName -Force).Count -eq 0) {
            Remove-Item -LiteralPath $directory.FullName
        }
    }
    if (@(Get-ChildItem -LiteralPath $checked -Force).Count -eq 0) { Remove-Item -LiteralPath $checked }
    Write-Output "Cleared $($target.Folder)"
}

# Legacy scaffold directories are removed only when genuinely empty, never recursively.
foreach ($relative in @('__tests__/config', '__tests__/services', '__tests__/utils', '__tests__', 'contracts/AgoraBounty/mocks', 'contracts/AgoraBounty', 'contracts/test', 'contracts', 'test', 'onchain/test')) {
    $candidate = Get-CheckedTarget $relative
    if ($null -ne $candidate -and @(Get-ChildItem -LiteralPath $candidate -Force).Count -eq 0) {
        Remove-Item -LiteralPath $candidate
    }
}
Write-Output ('Cleanup complete: removed {0:N2} GiB. Build tools recreate generated folders when needed.' -f ($removedBytes / 1GB))
