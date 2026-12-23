$ErrorActionPreference = 'Stop'

$source = Join-Path $PSScriptRoot '../../scripts/word_acceptance.ps1'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    (Resolve-Path $source), [ref]$tokens, [ref]$errors
)
if ($errors.Count -gt 0) { throw 'Word acceptance script has parse errors.' }

$names = @('Sanitize-StagedDocxMetadata')
foreach ($functionAst in $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in $names
}, $true)) {
    Invoke-Expression $functionAst.Extent.Text
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Assert-NoBom([byte[]]$Bytes, [string]$Case) {
    if ($Bytes.Length -ge 3 -and $Bytes[0] -eq 0xEF -and $Bytes[1] -eq 0xBB -and $Bytes[2] -eq 0xBF) {
        throw "$Case`: unexpected UTF-8 BOM."
    }
}

function Write-TestDocx([string]$Path, [hashtable]$Parts) {
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    $archive = [System.IO.Compression.ZipFile]::Open($Path, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($part in $Parts.GetEnumerator()) {
            $bytes = $utf8NoBom.GetBytes([string]$part.Value)
            $stream = $archive.CreateEntry([string]$part.Key).Open()
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        }
    } finally { $archive.Dispose() }
}

function Read-TestEntryBytes([string]$Path, [string]$EntryName) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $entry = $archive.GetEntry($EntryName)
        if ($null -eq $entry) { return $null }
        $ms = [System.IO.MemoryStream]::new()
        $stream = $entry.Open()
        try {
            $stream.CopyTo($ms)
            return $ms.ToArray()
        } finally {
            $stream.Dispose()
            $ms.Dispose()
        }
    } finally { $archive.Dispose() }
}

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$cpNs = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties'
$dcNs = 'http://purl.org/dc/elements/1.1/'
$epNs = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties'
$author = [regex]::Unescape('\u0418\u0432\u0430\u043d\u043e\u0432 \u0418\u0432\u0430\u043d \u0418\u0432\u0430\u043d\u043e\u0432\u0438\u0447')

$tmpDir = Join-Path ([IO.Path]::GetTempPath()) ('sto-metadata-sanitize-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
try {
    $cyrillicDocx = Join-Path $tmpDir 'cyrillic.docx'
    $longHost = 'Very Long Host Office Account Name That Exceeds Original Entry Length'
    $coreXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="$cpNs" xmlns:dc="$dcNs"><dc:creator>  $author  </dc:creator><cp:lastModifiedBy>$longHost</cp:lastModifiedBy></cp:coreProperties>
"@.Trim()
    $appXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ep:Properties xmlns:ep="$epNs"><ep:Company>Very Long Private Corporation Name</ep:Company><ep:Manager>Private Manager Name</ep:Manager></ep:Properties>
"@.Trim()
    Write-TestDocx $cyrillicDocx @{
        'docProps/core.xml' = $coreXml
        'docProps/app.xml' = $appXml
        'word/document.xml' = '<w:document/>'
    }

    Sanitize-StagedDocxMetadata $cyrillicDocx
    $coreBytes = Read-TestEntryBytes $cyrillicDocx 'docProps/core.xml'
    $appBytes = Read-TestEntryBytes $cyrillicDocx 'docProps/app.xml'
    Assert-NoBom $coreBytes 'Cyrillic core.xml'
    Assert-NoBom $appBytes 'Prefixed app.xml'
    $coreText = $utf8NoBom.GetString($coreBytes)
    $appText = $utf8NoBom.GetString($appBytes)
    [xml]$parsedCore = $coreText
    [xml]$parsedApp = $appText
    if ($coreText.Contains($longHost) -or -not $coreText.Contains("<dc:creator>$author</dc:creator>") -or -not $coreText.Contains("<cp:lastModifiedBy>$author</cp:lastModifiedBy>")) {
        throw "Unexpected sanitized core.xml: $coreText"
    }
    if ($appText.Contains('Private Corporation') -or $appText.Contains('Private Manager')) {
        throw "Prefixed app.xml properties were not cleared: $appText"
    }
    $cleanCoreBefore = $coreBytes
    $cleanAppBefore = $appBytes
    Sanitize-StagedDocxMetadata $cyrillicDocx
    $coreAfter = Read-TestEntryBytes $cyrillicDocx 'docProps/core.xml'
    $appAfter = Read-TestEntryBytes $cyrillicDocx 'docProps/app.xml'
    if ([Convert]::ToBase64String($coreAfter) -cne [Convert]::ToBase64String($cleanCoreBefore) -or
        [Convert]::ToBase64String($appAfter) -cne [Convert]::ToBase64String($cleanAppBefore)) {
        throw 'Sanitize-StagedDocxMetadata was not idempotent on a clean DOCX.'
    }

    $unnamedDocx = Join-Path $tmpDir 'unnamed.docx'
    $unnamedCore = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="$cpNs" xmlns:dc="$dcNs"><dc:creator>Un-named</dc:creator><cp:lastModifiedBy>Host Account Leak With Extra Length</cp:lastModifiedBy></cp:coreProperties>
"@.Trim()
    Write-TestDocx $unnamedDocx @{
        'docProps/core.xml' = $unnamedCore
        'word/document.xml' = '<w:document/>'
    }
    Sanitize-StagedDocxMetadata $unnamedDocx
    $unnamedBytes = Read-TestEntryBytes $unnamedDocx 'docProps/core.xml'
    Assert-NoBom $unnamedBytes 'Un-named core.xml'
    $unnamedText = $utf8NoBom.GetString($unnamedBytes)
    [xml]$null = $unnamedText
    if ($unnamedText.Contains('Un-named') -or $unnamedText.Contains('Host Account Leak')) {
        throw "Unexpected sanitized Un-named core.xml: $unnamedText"
    }

    $minimalDocx = Join-Path $tmpDir 'minimal.docx'
    Write-TestDocx $minimalDocx @{ 'word/document.xml' = '<w:document/>' }
    Sanitize-StagedDocxMetadata $minimalDocx
    if ($utf8NoBom.GetString((Read-TestEntryBytes $minimalDocx 'word/document.xml')) -cne '<w:document/>') {
        throw 'Minimal DOCX without docProps was altered.'
    }

    Write-Output 'Word metadata sanitization tests passed: Cyrillic UTF-8 without BOM, truncation, Un-named, prefixed app.xml, missing parts, idempotency.'
} finally {
    if (Test-Path -LiteralPath $tmpDir) { Remove-Item -LiteralPath $tmpDir -Recurse -Force }
}
