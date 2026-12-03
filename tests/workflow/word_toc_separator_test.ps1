$ErrorActionPreference = 'Stop'

$source = Join-Path $PSScriptRoot '../../scripts/word_acceptance.ps1'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    (Resolve-Path $source), [ref]$tokens, [ref]$errors
)
if ($errors.Count -gt 0) { throw 'Word acceptance script has parse errors.' }

$names = @('Convert-StoTocInstruction', 'Set-StagedTocListSeparator')
foreach ($functionAst in $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in $names
}, $true)) {
    Invoke-Expression $functionAst.Extent.Text
}

function Assert-Equal([string]$Actual, [string]$Expected, [string]$Case) {
    if ($Actual -cne $Expected) { throw "$Case`: expected <$Expected>, got <$Actual>." }
}

function Read-PackageEntry([string]$Path, [string]$Entry) {
    $archive = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $reader = [IO.StreamReader]::new($archive.GetEntry($Entry).Open())
        try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
    } finally { $archive.Dispose() }
}

$comma = ' TOC \h \f "A" \t "+STO Heading,1,STO Built-in Heading 1,1,STO Built-in Heading 2,2" \p ",;" '
$semicolon = ' TOC \h \f "A" \t "+STO Heading;1;STO Built-in Heading 1;1;STO Built-in Heading 2;2" \p ",;" '
$custom = ' TOC \t "Custom style,2,Other style,3" \b "STO Built-in Heading 1,1" '
$tc = ' TC "Appendix, STO Built-in Heading 1,1; example" \f "A" \l "1" '
Assert-Equal (Convert-StoTocInstruction $comma ';') $semicolon 'Comma to semicolon, retaining other switches'
Assert-Equal (Convert-StoTocInstruction $semicolon ',') $comma 'Semicolon to comma, retaining other switches'
Assert-Equal (Convert-StoTocInstruction $semicolon ';') $semicolon 'Already localized instruction'
Assert-Equal (Convert-StoTocInstruction $custom ';') $custom 'Custom TOC with an unrelated bookmark switch'
Assert-Equal (Convert-StoTocInstruction $tc ';') $tc 'TC title with both punctuation marks'
Write-Output 'Word TOC separator instruction cases passed: both directions, idempotency, other switches, custom TOC and TC title.'

$namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
$styles = '<w:styles xmlns:w="' + $namespace + '"/>'
$split = $comma.IndexOf('Heading 1,1') + 'Heading 1'.Length
$first = $comma.Substring(0, $split)
$second = $comma.Substring($split)
$xml = @"
<w:document xmlns:w="$namespace"><w:body>
  <w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>
    <w:p>
      <w:r><w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve">$first</w:instrText></w:r>
      <w:r><w:instrText xml:space="preserve">$second</w:instrText><w:fldChar w:fldCharType="separate"/></w:r>
      <w:hyperlink w:anchor="appendix"><w:r><w:t>Appendix, cached title</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
  </w:sdtContent></w:sdt>
  <w:sdt><w:sdtPr/><w:sdtContent>
    <w:p><w:r><w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve">$custom</w:instrText><w:fldChar w:fldCharType="separate"/><w:fldChar w:fldCharType="end"/></w:r></w:p>
  </w:sdtContent></w:sdt>
  <w:p><w:r><w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve">$tc</w:instrText><w:fldChar w:fldCharType="end"/></w:r></w:p>
</w:body></w:document>
"@

$documentPart = 'word/document.xml'
$stylesPart = 'word/styles.xml'
$path = Join-Path ([IO.Path]::GetTempPath()) ('sto-toc-separator-' + [Guid]::NewGuid().ToString('N') + '.docx')
try {
    $archive = [IO.Compression.ZipFile]::Open($path, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $parts = @{ $documentPart = $xml; $stylesPart = $styles }
        foreach ($part in $parts.GetEnumerator()) {
            $writer = [IO.StreamWriter]::new($archive.CreateEntry($part.Key).Open())
            try { $writer.Write($part.Value) } finally { $writer.Dispose() }
        }
    } finally { $archive.Dispose() }

    $cases = @(
        @{ Separator = ';'; Expected = $semicolon; Name = 'Comma to semicolon' },
        @{ Separator = ';'; Expected = $semicolon; Name = 'Repeated localization' },
        @{ Separator = ','; Expected = $comma; Name = 'Semicolon to comma' }
    )
    foreach ($case in $cases) {
        Set-StagedTocListSeparator $path $case.Separator | Out-Null
        $entryXml = Read-PackageEntry $path $documentPart
        [xml]$document = $entryXml
        $namespaces = [Xml.XmlNamespaceManager]::new($document.NameTable)
        $namespaces.AddNamespace('w', $namespace)
        $tocControls = $document.SelectNodes('/w:document/w:body/w:sdt/w:sdtContent', $namespaces)
        $toc = $tocControls[0]
        $instructions = $toc.SelectNodes('./w:p[1]/w:r/w:instrText', $namespaces)
        $instruction = ($instructions | ForEach-Object InnerText) -join ''
        Assert-Equal $instruction $case.Expected $case.Name
        Assert-Equal $toc.SelectSingleNode('.//w:hyperlink/w:r/w:t', $namespaces).InnerText 'Appendix, cached title' 'Cached text'
        Assert-Equal ($toc.SelectNodes('.//w:fldChar', $namespaces).Count) '3' 'Field boundaries'
        $customInstruction = $tocControls[1].SelectSingleNode('.//w:instrText', $namespaces)
        Assert-Equal $customInstruction.InnerText $custom 'Unrelated custom TOC field in its own content control'
        $tcInstruction = $document.SelectSingleNode('//w:body/w:p/w:r/w:instrText', $namespaces)
        Assert-Equal $tcInstruction.InnerText $tc 'Separate TC field'
        Assert-Equal (Read-PackageEntry $path $stylesPart) $styles 'Other package part'
        Write-Output "Staged Word TOC separator case passed: $($case.Name) across split field code."
    }
} finally {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
}
