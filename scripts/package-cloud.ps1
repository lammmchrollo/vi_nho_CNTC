[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$output = Join-Path $root ('submission/cloud-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$null = New-Item -ItemType Directory -Path $output
# Keep the release and the Docker build on the same explicit source allowlist.
$sourceFiles = Get-Content -LiteralPath (Join-Path $root '.dockerignore') |
    Where-Object { $_ -match '^!src/(client(?:/(?:fonts|js|styles|assets))?|server|shared)/[a-z0-9-]+\.(js|html|css|svg|woff2|txt)$' } |
    ForEach-Object { $_.Substring(1) }
$files = @($sourceFiles) + @(
    'Dockerfile', '.dockerignore', 'railway.toml', 'package.json', 'package-lock.json',
    'server.js'
)
foreach ($name in $files) {
    $source = Join-Path $root $name
    if ((Get-Item -LiteralPath $source -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $name" }
    if ($name -notlike "*.woff2" -and [IO.File]::ReadAllText($source) -match '(?:sec_|sk-)[A-Za-z0-9_-]{24,}|-----BEGIN .*PRIVATE KEY-----') {
        throw "Possible secret in $name"
    }
    $target = Join-Path $output $name
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force
    Copy-Item -LiteralPath $source -Destination $target
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($output, "$output.zip")
Write-Output $output
