$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$buildId = [guid]::NewGuid().ToString('N')
$work = Join-Path $root ('.build-' + $buildId)
$package = Join-Path $work 'Artify'
$runtime = Join-Path $package 'runtime'
$archive = Join-Path $root ('Artify-Windows-x64-' + $buildId.Substring(0,8) + '.zip')
$version = '24.24.0'
$name = "node-v$version-win-x64"
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
Invoke-WebRequest "https://nodejs.org/dist/v$version/$name.zip" -OutFile (Join-Path $work 'node.zip')
Invoke-WebRequest "https://nodejs.org/dist/v$version/SHASUMS256.txt" -OutFile (Join-Path $work 'checksums.txt')
$line = Get-Content (Join-Path $work 'checksums.txt') | Where-Object { $_ -match ("\s" + [regex]::Escape($name + '.zip') + '$') }
if (-not $line) { throw 'Node checksum missing.' }
$expected = ($line -split '\s+')[0]
$actual = (Get-FileHash (Join-Path $work 'node.zip') -Algorithm SHA256).Hash
if ($actual -ne $expected) { throw 'Node checksum mismatch.' }
Expand-Archive (Join-Path $work 'node.zip') (Join-Path $work 'unpacked')
$nodeDir = Join-Path (Join-Path $work 'unpacked') $name
Copy-Item (Join-Path $nodeDir 'node.exe') $runtime
Copy-Item (Join-Path $nodeDir 'LICENSE') (Join-Path $runtime 'NODE-LICENSE.txt')
foreach ($file in @('index.html','styles.css','app.js','paint.js','artwork.svg','server.mjs','launch.mjs')) {
  Copy-Item (Join-Path $root $file) $package
}
Copy-Item (Join-Path $root 'portable/Start Artify.cmd') $package
Copy-Item (Join-Path $root 'portable/READ ME.txt') $package
Compress-Archive -Path $package -DestinationPath $archive -CompressionLevel Optimal
Write-Output "Package: $archive"
