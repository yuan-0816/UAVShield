#requires -Version 5.1

[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProjectRoot = (Get-Location).Path
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Resolve-NormalizedPath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $expandedPath = [System.Environment]::ExpandEnvironmentVariables($Path)
    $fullPath = [System.IO.Path]::GetFullPath($expandedPath)
    $pathRoot = [System.IO.Path]::GetPathRoot($fullPath)

    if ([string]::Equals(
        $fullPath,
        $pathRoot,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
        return $fullPath
    }

    return $fullPath.TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    )
}

function Write-Utf8NoBom {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$Path,

        [Parameter(Mandatory = $true)]
        [AllowEmptyString()]
        [string]$Content
    )

    $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Ensure-Directory {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $existingItem = Get-Item `
        -LiteralPath $Path `
        -Force `
        -ErrorAction SilentlyContinue

    if ($null -eq $existingItem) {
        New-Item `
            -ItemType Directory `
            -Path $Path `
            -Force `
            -ErrorAction Stop `
            | Out-Null

        Write-Output "Created directory: $Path"
        return
    }

    if (-not $existingItem.PSIsContainer) {
        throw "'$Path' exists but is not a directory."
    }

    Write-Verbose "Verified directory: $Path"
}

function Get-LinkTargetPath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [System.IO.FileSystemInfo]$Item,

        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$LinkParent
    )

    $target = $Item.Target

    if ($target -is [System.Array]) {
        $target = $target[0]
    }

    $targetText = [string]$target

    if ([string]::IsNullOrWhiteSpace($targetText)) {
        throw "Unable to determine the target of Junction '$($Item.FullName)'."
    }

    if ([System.IO.Path]::IsPathRooted($targetText)) {
        return Resolve-NormalizedPath -Path $targetText
    }

    return Resolve-NormalizedPath -Path (
        Join-Path $LinkParent $targetText
    )
}

function Ensure-Junction {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$JunctionPath,

        [Parameter(Mandatory = $true)]
        [ValidateNotNullOrEmpty()]
        [string]$TargetPath
    )

    $normalizedJunctionPath = Resolve-NormalizedPath -Path $JunctionPath
    $normalizedTargetPath = Resolve-NormalizedPath -Path $TargetPath

    if (-not (Test-Path -LiteralPath $normalizedTargetPath -PathType Container)) {
        throw "Junction target '$normalizedTargetPath' does not exist."
    }

    $junctionParent = Split-Path -Parent $normalizedJunctionPath
    Ensure-Directory -Path $junctionParent

    $existingItem = Get-Item `
        -LiteralPath $normalizedJunctionPath `
        -Force `
        -ErrorAction SilentlyContinue

    if ($null -eq $existingItem) {
        New-Item `
            -ItemType Junction `
            -Path $normalizedJunctionPath `
            -Target $normalizedTargetPath `
            -ErrorAction Stop `
            | Out-Null

        Write-Output "Created Junction: $normalizedJunctionPath -> $normalizedTargetPath"
        return
    }

    if ($existingItem.LinkType -ne "Junction") {
        throw @"
'$normalizedJunctionPath' already exists but is not a Windows Junction.
The script will not overwrite a physical directory, file, symbolic link, or .lnk shortcut.
Move or remove it manually, then run this script again.
"@
    }

    $actualTarget = Get-LinkTargetPath `
        -Item $existingItem `
        -LinkParent $junctionParent

    if (-not [string]::Equals(
        $actualTarget,
        $normalizedTargetPath,
        [System.StringComparison]::OrdinalIgnoreCase
    )) {
        throw @"
Junction target mismatch.

Junction:
  $normalizedJunctionPath

Expected target:
  $normalizedTargetPath

Actual target:
  $actualTarget
"@
    }

    Write-Output "Verified Junction: $normalizedJunctionPath -> $normalizedTargetPath"
}

if ($env:OS -ne "Windows_NT") {
    throw "This script requires Windows because it creates NTFS directory Junctions."
}

$resolvedProjectRoot = Resolve-NormalizedPath -Path $ProjectRoot

$projectRootItem = Get-Item `
    -LiteralPath $resolvedProjectRoot `
    -Force `
    -ErrorAction SilentlyContinue

if ($null -eq $projectRootItem) {
    New-Item `
        -ItemType Directory `
        -Path $resolvedProjectRoot `
        -Force `
        -ErrorAction Stop `
        | Out-Null

    Write-Output "Created project root: $resolvedProjectRoot"
}
elseif (-not $projectRootItem.PSIsContainer) {
    throw "Project root '$resolvedProjectRoot' exists but is not a directory."
}

$sharedSkillsPath = Join-Path $resolvedProjectRoot "skills"
$agentSkillsPath = Join-Path $resolvedProjectRoot ".agents\skills"
$claudeSkillsPath = Join-Path $resolvedProjectRoot ".claude\skills"
$agentsMdPath = Join-Path $resolvedProjectRoot "AGENTS.md"
$claudeMdPath = Join-Path $resolvedProjectRoot "CLAUDE.md"

Ensure-Directory -Path $sharedSkillsPath

Ensure-Junction `
    -JunctionPath $agentSkillsPath `
    -TargetPath $sharedSkillsPath

Ensure-Junction `
    -JunctionPath $claudeSkillsPath `
    -TargetPath $sharedSkillsPath

$agentsBody = "CLAUDE.md" + [System.Environment]::NewLine
Write-Utf8NoBom -Path $agentsMdPath -Content $agentsBody
Write-Output "Created or updated file: $agentsMdPath"

$claudeBody = "安裝 skills 時，請安裝至專案根目錄的 skills 資料夾內。" + [System.Environment]::NewLine
Write-Utf8NoBom -Path $claudeMdPath -Content $claudeBody
Write-Output "Created or updated file: $claudeMdPath"

$requiredPaths = @(
    $sharedSkillsPath,
    $agentSkillsPath,
    $claudeSkillsPath,
    $agentsMdPath,
    $claudeMdPath
)

foreach ($requiredPath in $requiredPaths) {
    if (-not (Test-Path -LiteralPath $requiredPath)) {
        throw "Verification failed. Required path does not exist: $requiredPath"
    }
}

Ensure-Junction `
    -JunctionPath $agentSkillsPath `
    -TargetPath $sharedSkillsPath

Ensure-Junction `
    -JunctionPath $claudeSkillsPath `
    -TargetPath $sharedSkillsPath

$missingCommands = @()

foreach ($commandName in @("node", "npm", "npx")) {
    if ($null -eq (Get-Command $commandName -ErrorAction SilentlyContinue)) {
        $missingCommands += $commandName
    }
}

Write-Output ""
Write-Output "Shared Agent Skills setup completed successfully."
Write-Output "Project root:          $resolvedProjectRoot"
Write-Output "Canonical skills:      $sharedSkillsPath"
Write-Output "Codex skills Junction: $agentSkillsPath"
Write-Output "Claude skills Junction:$claudeSkillsPath"
Write-Output "Project instructions:  $claudeMdPath"
Write-Output "Codex routing file:    $agentsMdPath"

if ($missingCommands.Count -gt 0) {
    Write-Warning (
        "Setup succeeded, but future skill installation requires these missing commands: " +
        ($missingCommands -join ", ")
    )
}
else {
    Write-Output "Node.js installation tools are available: node, npm, npx"
}