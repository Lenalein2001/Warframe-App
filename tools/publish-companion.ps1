param(
    [ValidateSet('win-x64', 'linux-x64')][string]$Runtime = 'win-x64',
    [string]$OutputDirectory,
    [string]$TesseractRoot,
    [switch]$IncludeOcr,
    [switch]$WindowsSplitPortable
)
$ErrorActionPreference = 'Stop'
if ($WindowsSplitPortable -and ($Runtime -ne 'win-x64' -or $IncludeOcr)) {
    throw '-WindowsSplitPortable requires win-x64 and the standard optional OCR download.'
}
$repoRoot = Split-Path $PSScriptRoot -Parent
$project = Join-Path $repoRoot 'src/Desktop/Desktop.csproj'
if ($Runtime.StartsWith('win-')) {
    if (!$IsWindows) { throw 'Build Windows desktop packages on Windows.' }
    if ($IncludeOcr -and (!$TesseractRoot -or !(Test-Path -LiteralPath (Join-Path $TesseractRoot 'tesseract.exe')) -or !(Test-Path -LiteralPath (Join-Path $TesseractRoot 'tessdata/eng.traineddata')) -or !(Test-Path -LiteralPath (Join-Path $TesseractRoot 'licenses')))) { throw 'Supply -TesseractRoot with the complete OCR bundle, English data and licenses.' }
    & (Join-Path $PSScriptRoot 'build-native.ps1')
} else {
    if (!$IsLinux) { throw 'Build Linux desktop packages on Linux so native libraries match the target.' }
    & cmake -S (Join-Path $repoRoot 'src/Native') -B (Join-Path $repoRoot 'src/Native/build') -DCMAKE_BUILD_TYPE=Release
    if ($LASTEXITCODE -ne 0) { throw 'Native configure failed.' }
    & cmake --build (Join-Path $repoRoot 'src/Native/build') --parallel
    if ($LASTEXITCODE -ne 0) { throw 'Native build failed.' }
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$outputRoot = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $repoRoot "artifacts/companion-$Runtime-$stamp" }
if (Test-Path -LiteralPath $outputRoot) { throw "Package output already exists: $outputRoot" }
New-Item -ItemType Directory -Path $outputRoot | Out-Null
$measurements = @()
$selfContained = $false
$edition = 'framework-dependent'
$destination = Join-Path $outputRoot $edition
$arguments = @('publish', $project, '-c', 'Release', '-r', $Runtime,
    '--self-contained', $selfContained.ToString().ToLowerInvariant(), '-o', $destination,
    '-p:DebugType=None', '-p:DebugSymbols=false', '-p:RestoreLockedMode=true')
& dotnet @arguments
if ($LASTEXITCODE -ne 0) { throw "Publishing $edition failed." }
Copy-Item -LiteralPath (Join-Path $repoRoot 'docs/USAGE.md') -Destination (Join-Path $destination 'README.md')
Copy-Item -LiteralPath (Join-Path $repoRoot 'LICENSE') -Destination $destination
Copy-Item -LiteralPath (Join-Path $repoRoot 'licenses') -Destination $destination -Recurse
if ($Runtime.StartsWith('win-') -and $IncludeOcr) {
    New-Item -ItemType Directory -Path (Join-Path $destination 'tools') | Out-Null
    Copy-Item -LiteralPath $TesseractRoot -Destination (Join-Path $destination 'tools/tesseract') -Recurse
}
Copy-Item -LiteralPath (Join-Path $repoRoot 'web/fonts/OFL-Rajdhani.txt'), (Join-Path $repoRoot 'web/fonts/OFL-SourceSans3.txt') -Destination (Join-Path $destination 'licenses')
& python (Join-Path $PSScriptRoot 'release-manifest.py') $destination --runtime $Runtime --edition $edition
if ($LASTEXITCODE -ne 0) { throw 'Release manifest creation failed.' }
& python (Join-Path $PSScriptRoot 'release-manifest.py') $destination --verify
if ($LASTEXITCODE -ne 0) { throw 'Release manifest verification failed.' }
$label = if ($WindowsSplitPortable) { 'portable-split' } else { 'portable' }
$portable = Join-Path $outputRoot "$edition-$label"
New-Item -ItemType Directory -Path $portable | Out-Null
$portableEdition = $null
if ($WindowsSplitPortable) {
    Get-ChildItem -LiteralPath $destination | Copy-Item -Destination $portable -Recurse
    Rename-Item -LiteralPath (Join-Path $portable 'WarframeCompanion.Desktop.exe') -NewName 'Start Warframe Companion.exe'
    $portableEdition = 'split-portable'
} elseif ($Runtime -eq 'win-x64' -and !$IncludeOcr) {
    $single = Join-Path $outputRoot 'single-file'
    & (Join-Path $PSScriptRoot 'publish-single-file.ps1') -OutputDirectory $single
    Copy-Item -LiteralPath (Join-Path $single 'portable/WarframeCompanion-win-x64.exe') -Destination (Join-Path $portable 'Start Warframe Companion.exe')
    $portableEdition = 'single-file-portable'
} else {
    Copy-Item -LiteralPath $destination -Destination (Join-Path $portable 'app') -Recurse
    if ($Runtime -eq 'win-x64') {
        Copy-Item -LiteralPath (Join-Path $repoRoot 'src/Native/build/Release/companion_launcher.exe') -Destination (Join-Path $portable 'Start Warframe Companion.exe')
    } else {
        Copy-Item -LiteralPath (Join-Path $repoRoot 'packaging/linux/Portable.sh') -Destination $portable
    }
    foreach ($name in @('Portable.cmd', 'Portable.sh')) {
        $innerLauncher = Join-Path $portable "app/$name"
        if (Test-Path -LiteralPath $innerLauncher) { Remove-Item -LiteralPath $innerLauncher }
    }
}
Copy-Item -LiteralPath (Join-Path $repoRoot 'packaging/PORTABLE.md') -Destination (Join-Path $portable 'README.md')
if ($portableEdition) {
    & python (Join-Path $PSScriptRoot 'release-manifest.py') $portable --runtime $Runtime --edition $portableEdition
    if ($LASTEXITCODE -ne 0) { throw 'Portable manifest creation failed.' }
}
$extension = if ($Runtime.StartsWith('win-')) { 'zip' } else { 'tar.gz' }
$archive = Join-Path $outputRoot "WarframeCompanion-$Runtime-$label.$extension"
& python (Join-Path $PSScriptRoot 'archive-companion.py') $portable $archive
if ($LASTEXITCODE -ne 0) { throw 'Archive creation failed.' }
$files = @(Get-ChildItem -LiteralPath $destination -Recurse -File)
$measurements += [PSCustomObject]@{
    edition = $edition
    runtime = $Runtime
    requiresAspNetCore10 = -not $selfContained
    fileCount = $files.Count
    installedBytes = ($files | Measure-Object -Property Length -Sum).Sum
    archive = [IO.Path]::GetFileName($archive)
    archiveBytes = (Get-Item -LiteralPath $archive).Length
    sha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    scope = 'Desktop C# replacement candidate; see validation report for outstanding live-platform checks'
}
ConvertTo-Json -InputObject @($measurements) | Set-Content -LiteralPath (Join-Path $outputRoot 'measurements.json')
$measurements | Format-Table
Write-Output $outputRoot
