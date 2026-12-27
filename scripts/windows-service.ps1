#Requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('boot','login')][string] $Mode = 'boot',
    [ValidateSet('install','status','remove','check','start','stop')][string] $Action = 'status',
    [string] $NodePath
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
$Root = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$Identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$Account = $Identity.Name
$TaskName = 'DM Studio - ' + $Identity.User.Value
$Description = "DM Studio ($Mode) - $Root"

function New-DMStudioSettings {
    New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
}
function New-DMStudioDefinition {
    $Run = New-ScheduledTaskAction -Execute $NodePath -Argument '--env-file-if-exists=.env src/server.js' -WorkingDirectory $Root
    if ($Mode -eq 'boot') {
        $When = New-ScheduledTaskTrigger -AtStartup
        $AsUser = New-ScheduledTaskPrincipal -UserId $Account -LogonType Password -RunLevel Limited
    } else {
        $When = New-ScheduledTaskTrigger -AtLogOn -User $Account
        $AsUser = New-ScheduledTaskPrincipal -UserId $Account -LogonType Interactive -RunLevel Limited
    }
    New-ScheduledTask -Action $Run -Principal $AsUser -Trigger $When -Description $Description -Settings (New-DMStudioSettings)
}
function Wait-DMStudio {
    for ($n=0; $n -lt 30; $n++) {
        Start-Sleep -Milliseconds 500
        $State = (Get-ScheduledTask -TaskName $TaskName -TaskPath '\').State
        if ($State -ne 'Running') { continue }
        try {
            $Response = Invoke-WebRequest -Uri 'http://127.0.0.1:4310/' -UseBasicParsing -TimeoutSec 2
            if ($Response.StatusCode -eq 200 -and $Response.Content -match 'DM Studio') {
                Write-Host "DM Studio is running ($Mode)  http://127.0.0.1:4310/"
                return
            }
        } catch { continue }
    }
    throw 'The scheduled task did not become ready. Check Task Scheduler and ports 4310 and 4311.'
}
if ($Action -eq 'check' -or $Action -eq 'install') {
    if (-not $NodePath) { $NodePath = (Get-Command node.exe -CommandType Application).Source }
    $NodePath = (Get-Item -LiteralPath $NodePath).FullName
    & $NodePath --check (Join-Path $Root 'src/server.js')
    if ($LASTEXITCODE -ne 0) { throw 'Node.js or the application is unavailable.' }
    $Definition = New-DMStudioDefinition
    if ($Action -eq 'check') {
        Write-Host "Task definition OK ($Mode)  $Root"
        return
    }
}
$Existing = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($Action -eq 'status') {
    if ($Existing) {
        $Existing | Select-Object TaskName, State, Description
        Get-ScheduledTaskInfo -TaskName $TaskName -TaskPath '\' | Select-Object LastRunTime, LastTaskResult | Format-List
    } else { Write-Host 'DM Studio is not registered.' }
    return
}
if ($Existing -and ($Existing.Description -ne $Description -or $Existing.Actions[0].WorkingDirectory -ne $Root)) {
    throw 'A different DM Studio installation or startup mode is registered. Remove it from its original directory first.'
}
if ($Action -in @('start','stop','remove') -and -not $Existing) {
    if ($Action -eq 'start') { throw 'Install startup for your account first.' }
    Write-Host 'DM Studio is not registered.'
    return
}
if ($Mode -eq 'boot' -and -not ([Security.Principal.WindowsPrincipal]::new($Identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'For system startup, run as administrator using your own Windows account. Alternatively, use npm run service:install for sign-in.'
}
if ($Action -in @('stop','remove')) {
    if ($Existing.State -eq 'Running') { Stop-ScheduledTask -TaskName $TaskName -TaskPath '\' }
    if ($Action -eq 'remove') { Unregister-ScheduledTask -TaskName $TaskName -TaskPath '\' -Confirm:$false }
    Write-Host "DM Studio $Action completed. Settings and data have been kept."
    return
}
if ($Existing -and $Existing.State -eq 'Running') {
    Wait-DMStudio
    return
}
if (Get-NetTCPConnection -State Listen -LocalPort 4310,4311 -ErrorAction SilentlyContinue) {
    throw 'Stop any server using port 4310 or 4311 before installing.'
}
if ($Action -eq 'install') {
    if ($Mode -eq 'boot') {
        # The Windows scheduler requires a password for a user task before sign-in.
        # Use the native credential prompt. Never pass a password on the command line.
        $Credential = Get-Credential -UserName $Account -Message "Windows Task Scheduler: run DM Studio at startup as $Account. Enter the account password, not a PIN."
        if (-not $Credential -or $Credential.UserName -ne $Account) { throw 'Registration cancelled. Use the current account.' }
        try {
            Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -InputObject $Definition `
                -User $Account -Password ($Credential.GetNetworkCredential().Password) -Force | Out-Null
        } finally {
            $Credential.Password.Dispose()
            Remove-Variable Credential
        }
    } else {
        Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -InputObject $Definition -Force | Out-Null
    }
}
Start-ScheduledTask -TaskName $TaskName -TaskPath '\'
Wait-DMStudio
