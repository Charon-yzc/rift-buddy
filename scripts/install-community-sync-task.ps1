[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
    [ValidatePattern('^[^\\/:*?"<>|\[\]\x00-\x1f]+$')]
    [string]$TaskName = 'RiftBuddyCommunitySync',

    [Parameter(ParameterSetName = 'Install')]
    [ValidateNotNullOrEmpty()]
    [string[]]$Times = @('08:30', '20:30'),

    [Parameter(ParameterSetName = 'Install')]
    [ValidateRange(1, [int]::MaxValue)]
    [int]$Limit = 50,

    [Parameter(ParameterSetName = 'Install')]
    [ValidateSet('codex', 'openai', 'none')]
    [string]$Llm = 'codex',

    [Parameter(Mandatory, ParameterSetName = 'Uninstall')]
    [switch]$Uninstall,

    [Parameter(Mandatory, ParameterSetName = 'Status')]
    [switch]$Status
)

$ErrorActionPreference = 'Stop'
$taskPath = '\'

if ($PSCmdlet.ParameterSetName -ne 'Install') {
    $task = $null
    try {
        $task = Get-ScheduledTask -TaskName $TaskName -TaskPath $taskPath -ErrorAction Stop
    } catch {
        if ($_.CategoryInfo.Category -ne 'ObjectNotFound') { throw }
    }
    if (!$task) {
        [pscustomobject]@{ TaskName = $TaskName; State = 'Not registered' }
    } elseif ($Uninstall) {
        Unregister-ScheduledTask -TaskName $TaskName -TaskPath $taskPath -Confirm:$false
        [pscustomobject]@{ TaskName = $TaskName; State = 'Removed' }
    } else {
        $info = Get-ScheduledTaskInfo -InputObject $task
        [pscustomobject]@{
            TaskName = $task.TaskName
            State = $task.State
            NextRunTime = $info.NextRunTime
            LastRunTime = $info.LastRunTime
            LastTaskResult = $info.LastTaskResult
        }
    }
    return
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'run-community-sync-job.ps1'
if (!(Test-Path -LiteralPath $runner -PathType Leaf)) {
    throw 'The community sync runner script is missing.'
}
# Use the same PowerShell edition as the installer under the user's execution policy.
$shellName = if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' }
$powershell = Join-Path $PSHOME $shellName
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -Limit {1} -Llm {2}' -f $runner, $Limit, $Llm
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $repoRoot
$today = [DateTime]::Today
$triggers = foreach ($time in ($Times | Select-Object -Unique)) {
    $offset = [TimeSpan]::ParseExact($time, 'hh\:mm', [Globalization.CultureInfo]::InvariantCulture)
    New-ScheduledTaskTrigger -Daily -At $today.Add($offset)
}
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 3) -MultipleInstances IgnoreNew
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -TaskPath $taskPath -Action $action -Trigger $triggers -Settings $settings `
    -Principal $principal -Description 'Discovers and processes Rift Buddy community videos twice daily.' -Force |
    Select-Object TaskName, State
