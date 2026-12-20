[CmdletBinding()]
param(
    [ValidateSet('Install', 'Start', 'Status', 'Stop', 'Remove')]
    [string]$Action = 'Status'
)

$ErrorActionPreference = 'Stop'
$walletRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$taskName = 'Vi Nho Local'
$taskDescription = "Vi Nho local server from $walletRoot"
$task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue

if ($task -and $task.Description -ne $taskDescription) {
    throw 'The task name is already in use by another installation.'
}
if (-not $task -and $Action -in @('Start', 'Stop', 'Remove')) {
    throw 'The Vi Nho task is not installed.'
}

switch ($Action) {
    'Install' {
        $walletNode = (Get-Command node.exe -ErrorAction Stop).Source
        $walletUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $launcherSource = Join-Path $PSScriptRoot 'WindowsTaskLauncher.cs'
        $launcherHash = (Get-FileHash -LiteralPath $launcherSource -Algorithm SHA256).Hash.Substring(0, 12)
        $launcherDirectory = Join-Path $walletRoot 'data'
        $launcher = Join-Path $launcherDirectory "ViNhoTaskLauncher-$launcherHash.exe"
        if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
            $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
            if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
                throw 'The Windows .NET Framework C# compiler was not found.'
            }
            $null = New-Item -ItemType Directory -Path $launcherDirectory -Force
            $stagedLauncher = Join-Path $launcherDirectory ("ViNhoTaskLauncher-$([guid]::NewGuid().ToString('N')).exe")
            try {
                & $compiler /nologo /target:winexe "/out:$stagedLauncher" $launcherSource
                if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $stagedLauncher -PathType Leaf)) {
                    throw 'Could not build the Vi Nho Windows task launcher.'
                }
                try { [System.IO.File]::Move($stagedLauncher, $launcher) }
                catch [System.IO.IOException] {
                    if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { throw }
                }
            } finally {
                if (Test-Path -LiteralPath $stagedLauncher) { Remove-Item -LiteralPath $stagedLauncher }
            }
        }
        $taskAction = New-ScheduledTaskAction -Execute $launcher -Argument ('"{0}"' -f $walletNode) -WorkingDirectory $walletRoot
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $walletUser
        $principal = New-ScheduledTaskPrincipal -UserId $walletUser -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
            -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
            -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Description $taskDescription -Action $taskAction `
            -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    }
    'Start' { Start-ScheduledTask -InputObject $task }
    'Stop' { Stop-ScheduledTask -InputObject $task }
    'Remove' {
        if ($task.State -eq 'Running') { Stop-ScheduledTask -InputObject $task }
        Unregister-ScheduledTask -InputObject $task -Confirm:$false
        return
    }
}

Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue |
    Select-Object TaskName, State
