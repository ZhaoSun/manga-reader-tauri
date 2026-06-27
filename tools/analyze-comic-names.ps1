param(
  [Parameter(Mandatory = $true)]
  [string]$InputPath
)

if (-not (Test-Path -LiteralPath $InputPath)) {
  throw "Input file not found: $InputPath"
}

$TreePrefixPattern = '^[\u2502\s]*[\u251c\u2514]\u2500'
$Lines = Get-Content -LiteralPath $InputPath |
  ForEach-Object { ($_ -replace $TreePrefixPattern, '').Trim() } |
  Where-Object { $_ -and ($_ -notmatch '^[A-Z]:\\') }

function Take-LeadingGroup($Text, $Open, $Close) {
  $trimmed = $Text.TrimStart()
  if (-not $trimmed.StartsWith($Open)) { return $null }

  $depth = 0
  for ($i = 0; $i -lt $trimmed.Length; $i++) {
    $ch = $trimmed[$i]
    if ($ch -eq $Open) {
      $depth++
    } elseif ($ch -eq $Close) {
      $depth--
      if ($depth -eq 0) {
        return [pscustomobject]@{
          Value = $trimmed.Substring(1, $i - 1).Trim()
          Tail = $trimmed.Substring($i + 1).TrimStart()
        }
      }
    }
  }
  return $null
}

function Extract-Groups($Text, $Open, $Close) {
  $groups = New-Object System.Collections.Generic.List[string]
  $depth = 0
  $start = -1
  for ($i = 0; $i -lt $Text.Length; $i++) {
    $ch = $Text[$i]
    if ($ch -eq $Open) {
      if ($depth -eq 0) { $start = $i + 1 }
      $depth++
    } elseif ($ch -eq $Close -and $depth -gt 0) {
      $depth--
      if ($depth -eq 0 -and $start -ge 0) {
        $groups.Add($Text.Substring($start, $i - $start).Trim())
      }
    }
  }
  return $groups
}

function Find-FirstGroup($Text, $Open, $Close) {
  $depth = 0
  $start = -1
  for ($i = 0; $i -lt $Text.Length; $i++) {
    $ch = $Text[$i]
    if ($ch -eq $Open) {
      if ($depth -eq 0) { $start = $i }
      $depth++
    } elseif ($ch -eq $Close -and $depth -gt 0) {
      $depth--
      if ($depth -eq 0 -and $start -ge 0) {
        return [pscustomobject]@{
          Start = $start
          Value = $Text.Substring($start + 1, $i - $start - 1).Trim()
        }
      }
    }
  }
  return $null
}

function Normalize-AliasKey($Text) {
  if (-not $Text) { return "" }
  $chars = New-Object System.Collections.Generic.List[char]
  foreach ($ch in $Text.ToCharArray()) {
    if ([char]::IsLetterOrDigit($ch)) {
      $chars.Add([char]::ToLowerInvariant($ch))
    }
  }
  return -join $chars
}

function Canonicalize-Parody($Text) {
  if (-not $Text) { return $null }
  $key = Normalize-AliasKey $Text
  switch ($key) {
    'fategrandorder' { return 'Fate/Grand Order' }
    'fatego' { return 'Fate/Grand Order' }
    'fgo' { return 'Fate/Grand Order' }
    'kantaicollectionkancolle' { return 'Kantai Collection / Kancolle' }
    'idolmastercinderellagirls' { return 'Idolmaster Cinderella Girls' }
    'theidolmastercinderellagirls' { return 'Idolmaster Cinderella Girls' }
    'idolmaster' { return 'Idolmaster' }
    'theidolmaster' { return 'Idolmaster' }
    'lovelive' { return 'LoveLive!' }
    'touhouproject' { return 'Touhou Project' }
    'tohoproject' { return 'Touhou Project' }
    'naruto' { return 'NARUTO' }
    'onepiece' { return 'ONE PIECE' }
    'dragonquestxi' { return 'Dragon Quest XI' }
    'dqxi' { return 'Dragon Quest XI' }
    'dragoncrown' { return "Dragon's Crown" }
    'dragonscrown' { return "Dragon's Crown" }
    'persona5' { return 'Persona5' }
    'p5' { return 'Persona5' }
    'ssssgridman' { return 'SSSS.GRIDMAN' }
    default { return $Text }
  }
}

function HasAny($Text, $Needles) {
  foreach ($needle in $Needles) {
    if ($Text.IndexOf($needle) -ge 0) { return $true }
  }
  return $false
}

$bookEvent = -join ([char]0x5358, [char]0x884C, [char]0x672C)
$fan = [char]0x7FFB
$kanka = -join ([char]0x6F22, [char]0x5316)
$hanka = -join ([char]0x6C49, [char]0x5316)
$zassi1 = -join ([char]0x96D1, [char]0x8A8C)
$zassi2 = -join ([char]0x96DC, [char]0x8A8C)
$short = -join ([char]0x77ED, [char]0x7BC7)
$collection = -join ([char]0x5408, [char]0x96C6)
$doujinshi = -join ([char]0x540C, [char]0x4EBA, [char]0x8A8C)

$Parsed = foreach ($Line in $Lines) {
  $rest = $Line
  $event = $null
  $circleAuthor = $null

  $g = Take-LeadingGroup $rest '(' ')'
  if ($g) {
    $event = $g.Value
    $rest = $g.Tail
  }

  $g = Take-LeadingGroup $rest '[' ']'
  if ($g) {
    $circleAuthor = $g.Value
    $rest = $g.Tail
  }

  $parodyGroup = Find-FirstGroup $rest '(' ')'
  $parody = if ($parodyGroup) { Canonicalize-Parody $parodyGroup.Value } else { $null }
  $title = if ($parodyGroup) { $rest.Substring(0, $parodyGroup.Start).Trim() } else { ($rest -replace '\[.*$', '').Trim() }

  $kind = if ($event -eq $bookEvent) {
    'commercial_book'
  } elseif ($event -and $event.Contains($collection)) {
    'collection'
  } elseif ($event -and (HasAny $event @($zassi1, $zassi2, $short))) {
    'magazine_short'
  } elseif ($event -and $event -eq $doujinshi) {
    'doujin_event'
  } elseif ($event -and ((Normalize-AliasKey $event) -match '^c\d+$|^comic1|^ff|^ct')) {
    'doujin_event'
  } elseif ($event) {
    'event_or_tagged'
  } elseif ($circleAuthor) {
    'artist_work'
  } else {
    'unknown'
  }

  $isTranslated = (HasAny $Line @($fan, $kanka, $hanka))
  $brackets = @(Extract-Groups $Line '[' ']')

  [pscustomobject]@{
    Name = $Line
    Kind = $kind
    Release = $event
    CircleAuthor = $circleAuthor
    Title = $title
    Parody = $parody
    IsTranslated = $isTranslated
    TagCount = [Math]::Max(0, $brackets.Count - [int][bool]$circleAuthor)
  }
}

function Top($Items, $Property, $Take = 25) {
  $Items |
    Group-Object -Property $Property |
    Sort-Object Count -Descending |
    Select-Object -First $Take Name, Count
}

[pscustomobject]@{
  Total = $Parsed.Count
  KindCounts = @(Top $Parsed 'Kind' 20)
  ReleaseCounts = @(Top $Parsed 'Release' 30)
  ParodyCounts = @(Top $Parsed 'Parody' 30)
  Translated = @($Parsed | Where-Object IsTranslated).Count
  UnknownSamples = @($Parsed | Where-Object { $_.Kind -eq 'unknown' } | Select-Object -First 30 -ExpandProperty Name)
} | ConvertTo-Json -Depth 4
