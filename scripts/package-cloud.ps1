[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$output = Join-Path $root ('submission/cloud-1.0-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$null = New-Item -ItemType Directory -Path $output
$files = @(
    'Dockerfile', '.dockerignore', 'railway.toml', 'package.json', 'package-lock.json',
    'server.js', 'mailer.js', 'auth-service.js', 'agent.js', 'assistant.js', 'casso.js',
    'index.html', 'style.css', 'app.js', 'api.js', 'icons.js', 'finance.js', 'model.js', 'planning.js', 'voice.js'
)
foreach ($name in $files) {
    $source = Join-Path $root $name
    if ((Get-Item -LiteralPath $source -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $name" }
    if ([IO.File]::ReadAllText($source) -match '(?:sec_|sk-)[A-Za-z0-9_-]{24,}|-----BEGIN .*PRIVATE KEY-----') {
        throw "Possible secret in $name"
    }
    Copy-Item -LiteralPath $source -Destination $output
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($output, "$output.zip")
Write-Output $output
