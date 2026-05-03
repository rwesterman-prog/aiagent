[CmdletBinding()]
param(
  [string]$OutputPath = "practice-intake-agent-student.zip"
)

$ErrorActionPreference = "Stop"

$repoRoot = git rev-parse --show-toplevel
Set-Location -LiteralPath $repoRoot

$dirty = git status --porcelain
if ($dirty) {
  Write-Error "The git tree has uncommitted changes. Commit or stash them before creating a student package."
}

$absoluteOutput = [System.IO.Path]::GetFullPath($OutputPath)
if (Test-Path -LiteralPath $absoluteOutput) {
  Remove-Item -LiteralPath $absoluteOutput -Force
}

git archive --format=zip --output $absoluteOutput HEAD
Write-Host "Created $absoluteOutput"
