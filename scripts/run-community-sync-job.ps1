[CmdletBinding()]
param(
    [ValidateRange(1, [int]::MaxValue)]
    [int]$Limit = 50,

    [ValidateSet('codex', 'openai', 'none')]
    [string]$Llm = 'codex',

    [switch]$NoUpload
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $repoRoot '.local\community-sync-logs'
$logFile = Join-Path $logDir 'task-run.log'
$logLimit = 2MB
$utf8 = [Text.UTF8Encoding]::new($false)

function Write-RunLog([string]$Message) {
    $ErrorActionPreference = 'Stop'
    $line = '[{0:yyyy-MM-dd HH:mm:ss zzz}] {1}' -f [DateTimeOffset]::Now, $Message
    $line += [Environment]::NewLine
    if ($utf8.GetByteCount($line) -gt $logLimit) {
        $line = $line.Substring(0, [int]($logLimit / 4)) + ' [truncated]' + [Environment]::NewLine
    }
    if (Test-Path -LiteralPath $logFile -PathType Leaf) {
        $length = (Get-Item -LiteralPath $logFile).Length
        if ($length -gt $logLimit) {
            Clear-Content -LiteralPath $logFile
        } elseif ($length + $utf8.GetByteCount($line) -gt $logLimit) {
            Move-Item -LiteralPath $logFile -Destination ($logFile + '.1') -Force
        }
    }
    [IO.File]::AppendAllText($logFile, $line, $utf8)
}

$mutex = [Threading.Mutex]::new($false, 'Global\RiftBuddyCommunitySync')
$ownsMutex = $false
$exitCode = 1
try {
    try {
        $ownsMutex = $mutex.WaitOne(0)
    } catch [Threading.AbandonedMutexException] {
        $ownsMutex = $true
    }
    if (!$ownsMutex) {
        Write-Output 'RiftBuddyCommunitySync is already running.'
        exit 0
    }

    [IO.Directory]::CreateDirectory($logDir) | Out-Null
    Write-RunLog "Starting community video sync (limit $Limit, LLM $Llm)."
    try {
        $condaRoot = Join-Path $env:USERPROFILE 'miniconda3'
        $condaPython = Join-Path $condaRoot 'python.exe'
        if (!$env:RIFT_BUDDY_PYTHON -and (Test-Path -LiteralPath $condaPython -PathType Leaf)) {
            $env:RIFT_BUDDY_PYTHON = $condaPython
        }
        if (!$env:HF_ENDPOINT) {
            $env:HF_ENDPOINT = 'https://hf-mirror.com'
        }

        $toolDirs = @(
            (Join-Path $condaRoot 'Scripts')
            (Join-Path $env:APPDATA 'npm')
            (Join-Path $env:ProgramFiles 'nodejs')
            (Join-Path $env:SystemRoot 'System32\OpenSSH')
            (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links')
            (Join-Path $env:LOCALAPPDATA 'ffmpeg\bin')
            (Join-Path $env:ProgramFiles 'ffmpeg\bin')
        )
        $ffmpeg = Get-Command ffmpeg.exe -CommandType Application -ErrorAction SilentlyContinue
        if ($ffmpeg) {
            $toolDirs += Split-Path -Parent $ffmpeg.Source
        } else {
            $wingetPackages = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
            if (Test-Path -LiteralPath $wingetPackages -PathType Container) {
                $toolDirs += @(Get-ChildItem -LiteralPath $wingetPackages -Directory -Filter 'Gyan.FFmpeg*_Microsoft.Winget.Source_*' |
                    ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -Directory -Filter 'ffmpeg-*' } |
                    ForEach-Object { Join-Path $_.FullName 'bin' })
            }
        }
        $env:PATH = (@($toolDirs | Where-Object { Test-Path -LiteralPath $_ -PathType Container }) + $env:PATH) -join ';'

        $node = Get-Command node.exe -CommandType Application
        $syncArgs = @('scripts/sync-community-videos.mjs', '--limit', $Limit, '--llm', $Llm.ToLowerInvariant(), '--json')
        if ($NoUpload) {
            $syncArgs += '--no-upload'
        }

        Push-Location -LiteralPath $repoRoot
        $originalOutputEncoding = [Console]::OutputEncoding
        try {
            [Console]::OutputEncoding = $utf8
            # Windows PowerShell emits redirected native stderr as error records.
            & {
                $ErrorActionPreference = 'Continue'
                $PSNativeCommandUseErrorActionPreference = $false
                & $node.Source @syncArgs 2>&1 | ForEach-Object { Write-RunLog ($_.ToString()) }
            }
            $exitCode = $LASTEXITCODE
        } finally {
            [Console]::OutputEncoding = $originalOutputEncoding
            Pop-Location
        }
    } catch {
        Write-RunLog $_.Exception.Message
    }
    Write-RunLog "Community video sync exited with code $exitCode."
} finally {
    if ($ownsMutex) {
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}
exit $exitCode
