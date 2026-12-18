$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$AssetsDir = Join-Path $ProjectRoot "assets"
$WebPublicDir = Join-Path $ProjectRoot "web\public"
New-Item -ItemType Directory -Force -Path $AssetsDir, $WebPublicDir | Out-Null

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function Render-IconPngBytes([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = [float]$size / 256.0
  $pad = 12.0 * $s
  $bgW = 232.0 * $s
  $bgR = 52.0 * $s

  # GitHub dark slate rounded background
  $bgPath = New-RoundedRectPath $pad $pad $bgW $bgW $bgR
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.PointF(0, 0)),
    (New-Object System.Drawing.PointF($size, $size)),
    [System.Drawing.Color]::FromArgb(255, 22, 27, 34),
    [System.Drawing.Color]::FromArgb(255, 13, 17, 23)
  )
  $g.FillPath($bgBrush, $bgPath)

  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 48, 54, 61), [Math]::Max(1.0, 5.0 * $s))
  $g.DrawPath($borderPen, $bgPath)

  # 3 Token Ledger bars: Emerald (Codex), Blue (Antigravity), Amber (Claude)
  $barW = 36.0 * $s
  $barR = 10.0 * $s
  $bottomY = 204.0 * $s

  $bars = @(
    @{ x = 52.0 * $s;  h = 74.0 * $s;  color = [System.Drawing.Color]::FromArgb(255, 57, 211, 83) },
    @{ x = 110.0 * $s; h = 116.0 * $s; color = [System.Drawing.Color]::FromArgb(255, 88, 166, 255) },
    @{ x = 168.0 * $s; h = 152.0 * $s; color = [System.Drawing.Color]::FromArgb(255, 210, 153, 34) }
  )

  foreach ($b in $bars) {
    $y = $bottomY - $b.h
    $p = New-RoundedRectPath $b.x $y $barW $b.h $barR
    $br = New-Object System.Drawing.SolidBrush($b.color)
    $g.FillPath($br, $p)
    $br.Dispose()
    $p.Dispose()
  }

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()

  $ms.Dispose()
  $borderPen.Dispose()
  $bgBrush.Dispose()
  $bgPath.Dispose()
  $g.Dispose()
  $bmp.Dispose()
  return ,$bytes
}

# Save 256px PNG for web manifest / favicon
$png256 = Render-IconPngBytes 256
[System.IO.File]::WriteAllBytes((Join-Path $WebPublicDir "icon-256.png"), $png256)

# Pack multi-size PNG frames into a standard Windows .ico file
$sizes = @(16, 32, 48, 64, 256)
$frames = @()
foreach ($sz in $sizes) {
  $frames += ,(@{ size = $sz; bytes = (Render-IconPngBytes $sz) })
}

$icoStream = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($icoStream)
# ICONDIR header (6 bytes)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$frames.Count)

$offset = 6 + (16 * $frames.Count)
foreach ($f in $frames) {
  $dim = if ($f.size -ge 256) { [byte]0 } else { [byte]$f.size }
  $bw.Write($dim)
  $bw.Write($dim)
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$f.bytes.Length)
  $bw.Write([UInt32]$offset)
  $offset += $f.bytes.Length
}
foreach ($f in $frames) {
  $bw.Write($f.bytes)
}
$bw.Flush()

$icoPath = Join-Path $AssetsDir "token-ledger.ico"
[System.IO.File]::WriteAllBytes($icoPath, $icoStream.ToArray())
$bw.Dispose()
$icoStream.Dispose()

Write-Output "Generated icon: $icoPath ($((Get-Item $icoPath).Length) bytes)"
