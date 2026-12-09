# 建立或移除 repo 外的開發 worktree。
#
# 安裝步驟完全由鎖定檔決定：pnpm install --frozen-lockfile 與 uv sync 會讀
# package.json、pnpm-lock.yaml、backend/uv.lock。之後新增前端或後端模組時，
# 只要更新鎖定檔，這裡不需要再列一次依賴清單。

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("create", "remove", "list")]
  [string]$Action,

  [Parameter(Position = 1)]
  [string]$Name,

  [string]$Base = "",

  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"

$repo = Split-Path -Parent $PSScriptRoot
$repoParent = Split-Path -Parent $repo
$repoLeaf = Split-Path -Leaf $repo
$worktreeRoot = Join-Path $repoParent "$repoLeaf.worktrees"

function Get-WorktreePath {
  param([string]$WorktreeName)
  return Join-Path $worktreeRoot $WorktreeName
}

switch ($Action) {
  "list" {
    git -C $repo worktree list
    break
  }

  "create" {
    if ([string]::IsNullOrWhiteSpace($Name)) {
      throw "create 需要 worktree 名稱"
    }
    $target = Get-WorktreePath $Name
    if (Test-Path $target) {
      throw "worktree 已存在：$target"
    }

    $baseBranch = if ([string]::IsNullOrWhiteSpace($Base)) {
      (git -C $repo rev-parse --abbrev-ref HEAD).Trim()
    } else {
      $Base
    }

    New-Item -ItemType Directory -Force -Path $worktreeRoot | Out-Null
    git -C $repo worktree add -b "work/$Name" $target $baseBranch
    if ($LASTEXITCODE -ne 0) {
      throw "git worktree add 失敗"
    }

    if (-not $SkipInstall) {
      pnpm install --frozen-lockfile --prefer-offline --dir $target
      if ($LASTEXITCODE -ne 0) {
        throw "pnpm install 失敗"
      }
      uv sync --project (Join-Path $target "backend")
      if ($LASTEXITCODE -ne 0) {
        throw "uv sync 失敗"
      }
    }

    Write-Output "created: $target (branch work/$Name, base $baseBranch)"
    break
  }

  "remove" {
    if ([string]::IsNullOrWhiteSpace($Name)) {
      throw "remove 需要 worktree 名稱"
    }
    $target = Get-WorktreePath $Name

    # node_modules 會讓 git worktree remove 失敗並留下非空目錄；先直接用
    # Windows 的刪除指令移除目錄，再讓 git prune 清掉 worktree 中繼資料。
    if (Test-Path $target) {
      cmd /c rmdir /s /q "$target" | Out-Null
    }
    git -C $repo worktree prune
    if (Test-Path $target) {
      throw "worktree 目錄仍存在：$target"
    }

    Write-Output "removed: $target (branch work/$Name 保留，確認不再需要時再刪)"
    break
  }
}
