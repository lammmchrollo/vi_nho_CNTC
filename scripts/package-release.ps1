[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
if ($package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric release version.' }

$files = @(
    '.env.example', '.env.casso.example', '.gitignore', 'README.md',
    'package.json', 'package-lock.json', 'start.cmd',
    'server.js', 'auth-service.js', 'mailer.js', 'casso.js', 'assistant.js', 'finance.js', 'planning.js', 'agent.js', 'voice.js',
    'index.html', 'style.css', 'app.js', 'api.js', 'model.js', 'icons.js',
    'model.test.js', 'server.test.js', 'auth.test.js', 'mailer.test.js', 'playwright.config.js',
    'tests/browser.spec.js', 'tests/e2e-server.cjs', 'tests/casso-check.test.cjs', 'tests/wallet-backup.test.cjs', 'tests/assistant.test.cjs',
    'scripts/check-casso.cjs', 'scripts/check-mail.cjs', 'scripts/wallet-backup.cjs',
    'scripts/windows-service.ps1', 'scripts/WindowsTaskLauncher.cs', 'scripts/package-release.ps1', 'scripts/export-documents.py',
    'docs/GMAIL_SETUP.md', 'docs/security-auth.md', 'docs/report.md', 'docs/presentation.md',
    'docs/docs.css', 'docs/presentation.js', 'docs/screenshots/dashboard.png',
    'docs/screenshots/mobile.png', 'docs/screenshots/reports.png'
)

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$releaseDirectory = Join-Path $projectRoot 'submission'
$null = New-Item -ItemType Directory -Path $releaseDirectory -Force
$releaseName = "ViNho-$($package.version)-Windows"
$archivePath = Join-Path $releaseDirectory "$releaseName.zip"
if (Test-Path -LiteralPath $archivePath) {
    $archivePath = Join-Path $releaseDirectory "$releaseName-$([guid]::NewGuid().ToString('N').Substring(0, 8)).zip"
}
$staged = Join-Path $releaseDirectory ('.vi-nho-' + [guid]::NewGuid().ToString('N') + '.tmp')

try {
    $archive = [System.IO.Compression.ZipFile]::Open($staged, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $files) {
            $source = Join-Path $projectRoot $name
            if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing release file: $name" }
            $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $source, $name,
                [System.IO.Compression.CompressionLevel]::Optimal)
        }
    } finally {
        $archive.Dispose()
    }
    [System.IO.File]::Move($staged, $archivePath)
} finally {
    if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged }
}

Get-FileHash -LiteralPath $archivePath -Algorithm SHA256
