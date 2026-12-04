# Generates the realistic JPEG sample for the canvas image performance benchmark.
#
# The sample is intentionally not committed: the perf spec regenerates it into
# frontend/test-results/ before measuring. Each image is a distinct 4000x3000
# JPEG at quality 85 with enough high-frequency detail (per-pixel sensor-like
# noise plus geometric shapes) that its encoded size lands in the 2-5 MB range
# of a phone photo, so the measured download and decode costs stay realistic.
#
# Usage:
#   pwsh -NoProfile -File frontend/perf/generate-sample-images.ps1 -OutputDir <dir>
#
# Existing files larger than 1 MB are reused, so repeated runs do not regenerate
# the same sample. The random seed is derived from the image index only, so a
# partial output is repaired deterministically.

param(
  [Parameter(Mandatory = $true)][string]$OutputDir,
  [int]$Count = 20,
  [int]$Width = 4000,
  [int]$Height = 3000,
  [int]$Quality = 85
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
  Where-Object { $_.MimeType -eq "image/jpeg" }
if ($null -eq $codec) {
  throw "No JPEG encoder is available."
}

for ($index = 0; $index -lt $Count; $index += 1) {
  $path = Join-Path $OutputDir ("sample-{0:D2}.jpg" -f ($index + 1))
  if ((Test-Path $path) -and ((Get-Item $path).Length -gt 1MB)) {
    continue
  }

  $seed = 4100 + $index * 97
  $rng = [System.Random]::new($seed)
  $bmp = [System.Drawing.Bitmap]::new(
    $Width,
    $Height,
    [System.Drawing.Imaging.PixelFormat]::Format24bppRgb
  )
  $bounds = [System.Drawing.Rectangle]::new(0, 0, $Width, $Height)

  # Per-pixel noise: a cheap stand-in for photographic detail. Uniform RGB
  # bytes decode to a mid-grey noise field; the overlay below tints it.
  $locked = $bmp.LockBits(
    $bounds,
    [System.Drawing.Imaging.ImageLockMode]::WriteOnly,
    $bmp.PixelFormat
  )
  try {
    $bytes = [byte[]]::new($locked.Stride * $Height)
    $rng.NextBytes($bytes)
    [System.Runtime.InteropServices.Marshal]::Copy(
      $bytes,
      0,
      $locked.Scan0,
      $bytes.Length
    )
  }
  finally {
    $bmp.UnlockBits($locked)
  }

  $graphics = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.CompositingQuality =
      [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    # Distinct hue per image plus a diagonal light gradient.
    $hue = ($index * 18) % 360
    $tint = [System.Drawing.Color]::FromArgb(
      70,
      40 + (($index * 37) % 180),
      60,
      200 - (($index * 29) % 160)
    )
    $tintBrush = [System.Drawing.SolidBrush]::new($tint)
    $graphics.FillRectangle($tintBrush, $bounds)
    $tintBrush.Dispose()

    $gradient = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
      $bounds,
      [System.Drawing.Color]::FromArgb(40, 255, 255, 255),
      [System.Drawing.Color]::FromArgb(60, 0, 0, 0),
      [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal
    )
    $graphics.FillRectangle($gradient, $bounds)
    $gradient.Dispose()

    # Large soft shapes break the noise into a scene-like composition.
    for ($shape = 0; $shape -lt 26; $shape += 1) {
      $sw = $rng.Next([int]($Width / 12), [int]($Width / 2))
      $sh = $rng.Next([int]($Height / 12), [int]($Height / 2))
      $sx = $rng.Next(0, $Width - $sw)
      $sy = $rng.Next(0, $Height - $sh)
      $alpha = $rng.Next(24, 96)
      $color = [System.Drawing.Color]::FromArgb(
        $alpha,
        $rng.Next(40, 240),
        $rng.Next(40, 240),
        $rng.Next(40, 240)
      )
      $brush = [System.Drawing.SolidBrush]::new($color)
      if (($shape % 3) -eq 0) {
        $graphics.FillEllipse($brush, $sx, $sy, $sw, $sh)
      }
      else {
        $graphics.FillRectangle($brush, $sx, $sy, $sw, $sh)
      }
      $brush.Dispose()
    }

    # One high-contrast label, so images differ at a glance as well.
    $label = "SAMPLE {0:D2} / {1}" -f ($index + 1), $hue
    $font = [System.Drawing.Font]::new("Segoe UI", 220, [System.Drawing.FontStyle]::Bold)
    $labelBrush = [System.Drawing.SolidBrush]::new(
      [System.Drawing.Color]::FromArgb(235, 250, 250, 250)
    )
    $graphics.DrawString($label, $font, $labelBrush, 160, 140)
    $labelBrush.Dispose()
    $font.Dispose()
  }
  finally {
    $graphics.Dispose()
  }

  $encoderParameters = [System.Drawing.Imaging.EncoderParameters]::new(1)
  $encoderParameters.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new(
    [System.Drawing.Imaging.Encoder]::Quality,
    [long]$Quality
  )
  try {
    $bmp.Save($path, $codec, $encoderParameters)
  }
  finally {
    $encoderParameters.Dispose()
    $bmp.Dispose()
  }
  $sizeMb = [math]::Round((Get-Item $path).Length / 1MB, 2)
  Write-Output ("generated {0} ({1} MB)" -f (Split-Path $path -Leaf), $sizeMb)
}
