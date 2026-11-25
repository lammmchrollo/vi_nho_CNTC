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
        $walletPowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
        $walletUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $walletNodeLiteral = $walletNode.Replace("'", "''")
        $walletArguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -Command "& ''{0}'' --env-file-if-exists=.env --env-file-if-exists=.env.casso server.js; exit $LASTEXITCODE"' -f $walletNodeLiteral
        $taskAction = New-ScheduledTaskAction -Execute $walletPowerShell -Argument $walletArguments -WorkingDirectory $walletRoot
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
