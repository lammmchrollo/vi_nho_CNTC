[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
if ($package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric release version.' }

# Keep the release and the Docker build on the same explicit source allowlist.
$sourceFiles = Get-Content -LiteralPath (Join-Path $projectRoot '.dockerignore') |
    Where-Object { $_ -match '^!src/(client(?:/(?:fonts|js|styles|assets))?|server|shared)/[a-z0-9-]+\.(js|html|css|svg|woff2|txt)$' } |
    ForEach-Object { $_.Substring(1) }
$files = @($sourceFiles) + @(
    '.env.example', '.env.casso.example', '.gitignore', 'README.md',
    'package.json', 'package-lock.json', 'start.cmd',
    'server.js', 'Dockerfile', '.dockerignore', 'railway.toml', 'scripts/package-cloud.ps1',
    'tests/model.test.js', 'tests/server.test.js', 'tests/auth.test.js', 'tests/mailer.test.js', 'playwright.config.js',
    'tests/browser.spec.js', 'tests/e2e-server.cjs', 'tests/casso-check.test.cjs', 'tests/wallet-backup.test.cjs', 'tests/assistant.test.cjs',
    'scripts/check-casso.cjs', 'scripts/check-mail.cjs', 'scripts/ViNhoOTP.gs', 'scripts/wallet-backup.cjs',
    'scripts/windows-service.ps1', 'scripts/WindowsTaskLauncher.cs', 'scripts/package-release.ps1', 'scripts/export-documents.py',
    'docs/assistant.md', 'docs/operations.md', 'docs/GMAIL_SETUP.md', 'docs/security-auth.md', 'docs/report.md', 'docs/presentation.md',
    'docs/slides/ViNho_ThuyetTrinh_8Slide.pptx', 'docs/docs.css', 'docs/presentation.js', 'docs/screenshots/dashboard.png',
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
