$ErrorActionPreference = 'Stop'
$version = '26.2.6'
$archiveVersion = "$version.3"
# Published by The Document Foundation at the same official URL with .sha256 appended.
$expectedHash = 'f9877032fd908beb9c0ddf06df4af5c2e85f419c42e14876c4cce5aae5fb2660'
$installerBytes = 373252096
$fileName = "LibreOffice_${archiveVersion}_Win_x86-64.msi"
$installer = Join-Path $env:RUNNER_TEMP $fileName
$extract = Join-Path $env:RUNNER_TEMP "koma-libreoffice-$version"
$log = Join-Path $env:RUNNER_TEMP 'koma-libreoffice-extract.log'
# The stable mirror rotates out older releases. The archive keeps the pinned build.
$url = "https://downloadarchive.documentfoundation.org/libreoffice/old/$archiveVersion/win/x86_64/$fileName"
# Four connections keep the archive transfer within the integration job's time budget.
$partCount = 4
$parts = for ($index = 0; $index -lt $partCount; $index++) {
  $first = [long][Math]::Floor($index * $installerBytes / $partCount)
  $limit = [long][Math]::Floor(($index + 1) * $installerBytes / $partCount)
  @{
    Path = "$installer.part$index"
    Range = "$first-$($limit - 1)"
    Bytes = $limit - $first
  }
}
$curlArgs = @('--parallel', '--parallel-immediate', '--parallel-max', "$partCount", '--fail-early')
for ($index = 0; $index -lt $parts.Count; $index++) {
  $part = $parts[$index]
  if ($index -gt 0) { $curlArgs += '--next' }
  $curlArgs += @(
    '--http1.1', '--fail', '--location', '--silent', '--show-error',
    '--connect-timeout', '30', '--max-time', '600',
    '--range', $part.Range, '--max-filesize', "$($part.Bytes)", '--output', $part.Path, $url
  )
}
& curl.exe @curlArgs
if ($LASTEXITCODE -ne 0) {
  throw "Could not download the pinned LibreOffice MSI (curl exited $LASTEXITCODE)."
}
foreach ($part in $parts) {
  if ((Get-Item -LiteralPath $part.Path).Length -ne $part.Bytes) {
    throw "LibreOffice MSI download returned the wrong length for range $($part.Range)."
  }
}
$destination = [IO.File]::Create($installer)
try {
  foreach ($part in $parts) {
    $source = [IO.File]::OpenRead($part.Path)
    try { $source.CopyTo($destination) } finally { $source.Dispose() }
  }
} finally {
  $destination.Dispose()
}
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedHash) {
  throw 'The pinned LibreOffice MSI checksum does not match.'
}
foreach ($part in $parts) { Remove-Item -LiteralPath $part.Path }
# Administrative extraction creates a private portable test tree, not a machine-wide installation.
$result = Start-Process -FilePath 'msiexec.exe' -WindowStyle Hidden -Wait -PassThru -ArgumentList @(
  '/a', "`"$installer`"", '/qn', "TARGETDIR=`"$extract`"", '/L*v', "`"$log`""
)
if ($result.ExitCode -ne 0) { throw "LibreOffice extraction failed: $($result.ExitCode). See $log" }
$executables = @(Get-ChildItem -LiteralPath $extract -Filter 'soffice.exe' -File -Recurse)
if ($executables.Count -ne 1) { throw 'Expected exactly one extracted LibreOffice executable.' }
$executable = $executables[0].FullName
"KOMA_LIBREOFFICE_EXECUTABLE=$executable" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
"KOMA_REQUIRE_LIBREOFFICE=1" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
"KOMA_EXPECT_LIBREOFFICE_VERSION=$version" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
Write-Output "Verified LibreOffice $version MSI SHA256 $expectedHash; extracted executable $executable"
