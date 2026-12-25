param([Parameter(Mandatory=$true)][string]$Archive,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskRoot = [IO.Path]::GetFullPath($Destination).TrimEnd('\') + '\'
if (-not [IO.Directory]::Exists($taskRoot)) { [IO.Directory]::CreateDirectory($taskRoot) | Out-Null }
$taskZip = [IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($Archive))
$taskCount = 0
$taskLicenseCount = 0
try {
  foreach ($taskEntry in $taskZip.Entries) {
    $taskRelative = $null
    if ($taskEntry.FullName -match '^pgsql/bin/(pg_dump\.exe|pg_restore\.exe|[^/]+\.dll)$') {
      $taskRelative = 'bin\' + $Matches[1]
    } elseif ($taskEntry.FullName -notmatch '(?i)pgadmin|python' -and $taskEntry.FullName -match '(?i)copyright|licen[cs]e|notice' -and $taskEntry.Length -gt 0 -and $taskEntry.Length -lt 1048576 -and $taskLicenseCount -lt 100) {
      $taskRelative = 'licenses\' + ($taskEntry.FullName -replace '[^a-zA-Z0-9._-]','_')
      $taskLicenseCount++
    }
    if (-not $taskRelative) { continue }
    $taskTarget = [IO.Path]::GetFullPath([IO.Path]::Combine($taskRoot,$taskRelative))
    if (-not $taskTarget.StartsWith($taskRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'Archive target escaped the tools directory' }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($taskTarget)) | Out-Null
    [IO.Compression.ZipFileExtensions]::ExtractToFile($taskEntry,$taskTarget,$false)
    $taskCount++
  }
} finally { $taskZip.Dispose() }
if (-not [IO.File]::Exists([IO.Path]::Combine($taskRoot,'bin\pg_dump.exe')) -or -not [IO.File]::Exists([IO.Path]::Combine($taskRoot,'bin\pg_restore.exe'))) { throw 'Archive does not contain both client tools' }
Write-Output "Extracted $taskCount client/runtime files; retained $taskLicenseCount notices."
