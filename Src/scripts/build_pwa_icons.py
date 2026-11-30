#!/usr/bin/env python3
"""
Rasterize Src/web/assets/icons/icon.svg into opaque PNG icons required for
iOS Home Screen (apple-touch-icon.png) and PWA manifest (icon-192.png, icon-512.png).

Uses macOS QuickLook (`qlmanage -t -s 512`) and `sips` to render exact 512x512,
192x192, and 180x180 PNGs and verifies opaque #FAF6EE corners on every output.
"""

from __future__ import annotations

import shutil
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
ICONS_DIR = PROJECT_ROOT / "Src" / "web" / "assets" / "icons"
SVG_PATH = ICONS_DIR / "icon.svg"


def read_png_info(png_path: Path) -> tuple[int, int, list[tuple[int, int, int, int]]]:
    data = png_path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Not a PNG: {png_path}"
    pos = 8
    width = height = color_type = 0
    idat_chunks: list[bytes] = []
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, _bit_depth, color_type, _comp, _filt, _inter = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"IDAT":
            idat_chunks.append(chunk)
        elif ctype == b"IEND":
            break
    raw = zlib.decompress(b"".join(idat_chunks))
    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    recon = bytearray(height * stride)

    def paeth(a: int, b: int, c: int) -> int:
        p = a + b - c
        pa = abs(p - a)
        pb = abs(p - b)
        pc = abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        if pb <= pc:
            return b
        return c

    in_pos = 0
    for y in range(height):
        filt = raw[in_pos]
        in_pos += 1
        row_off = y * stride
        prev_off = (y - 1) * stride
        for i in range(stride):
            x = raw[in_pos]
            in_pos += 1
            a = recon[row_off + i - bpp] if i >= bpp else 0
            b = recon[prev_off + i] if y > 0 else 0
            c = recon[prev_off + i - bpp] if (y > 0 and i >= bpp) else 0
            if filt == 0:
                val = x
            elif filt == 1:
                val = (x + a) & 0xFF
            elif filt == 2:
                val = (x + b) & 0xFF
            elif filt == 3:
                val = (x + ((a + b) >> 1)) & 0xFF
            elif filt == 4:
                val = (x + paeth(a, b, c)) & 0xFF
            else:
                raise ValueError(f"Unsupported PNG filter {filt}")
            recon[row_off + i] = val

    def px(x: int, y: int) -> tuple[int, int, int, int]:
        idx = y * stride + x * bpp
        if bpp == 4:
            return (recon[idx], recon[idx + 1], recon[idx + 2], recon[idx + 3])
        return (recon[idx], recon[idx + 1], recon[idx + 2], 255)

    corners = [px(0, 0), px(width - 1, 0), px(0, height - 1), px(width - 1, height - 1)]
    return width, height, corners


def main() -> int:
    if not SVG_PATH.exists():
        raise FileNotFoundError(f"Missing SVG icon source: {SVG_PATH}")

    out_512 = ICONS_DIR / "icon-512.png"
    out_192 = ICONS_DIR / "icon-192.png"
    out_180 = ICONS_DIR / "apple-touch-icon.png"

    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(
            ["/usr/bin/qlmanage", "-t", "-s", "512", "-o", tmp, str(SVG_PATH)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        rendered = Path(tmp) / f"{SVG_PATH.name}.png"
        if not rendered.exists():
            raise FileNotFoundError(f"QuickLook did not produce {rendered}")
        shutil.copyfile(rendered, out_512)

    for target_size, target_path in [(192, out_192), (180, out_180)]:
        subprocess.run(
            ["/usr/bin/sips", "-z", str(target_size), str(target_size), str(out_512), "--out", str(target_path)],
            check=True,
            stdout=subprocess.DEVNULL,
        )

    for expected_size, path in [(512, out_512), (192, out_192), (180, out_180)]:
        w, h, corners = read_png_info(path)
        assert (w, h) == (expected_size, expected_size), f"{path}: got {w}x{h}, expected {expected_size}x{expected_size}"
        for corner in corners:
            r, g, b, a = corner
            assert a == 255, f"{path}: transparent corner pixel {corner}"
            assert abs(r - 250) <= 2 and abs(g - 246) <= 2 and abs(b - 238) <= 2, f"{path}: unexpected corner color {corner}"
        print(f"ICON_OK: {path.name} ({w}x{h}) corners={corners[0]}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
