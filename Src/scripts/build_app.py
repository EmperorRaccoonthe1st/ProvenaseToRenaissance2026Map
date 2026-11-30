#!/usr/bin/env python3
"""
Package Src/web/ into a standalone, double-clickable macOS bundle:
Dist/ItalyMap.app

Double-clicking ItalyMap.app runs a native Mach-O stub that executes
Contents/Resources/launcher.py, starts/reuses a local Python HTTP server
bound to 127.0.0.1 with Cache-Control: no-store serving Contents/Resources/web/,
and opens the app directly in Safari.
"""

from __future__ import annotations

import math
import plistlib
import shutil
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SRC_WEB = PROJECT_ROOT / "Src" / "web"
DIST_DIR = PROJECT_ROOT / "Dist"
APP_BUNDLE = DIST_DIR / "ItalyMap.app"

REQUIRED_WEB_PATHS = [
    "index.html",
    "manifest.webmanifest",
    "sw.js",
    "styles/tokens.css",
    "styles/shell.css",
    "styles/editorial.css",
    "styles/renaissance_pastel.json",
    "js/app.js",
    "js/icons.js",
    "js/data.js",
    "js/outlines.js",
    "js/routes.js",
    "js/cards.js",
    "js/search_filter.js",
    "js/timeline.js",
    "data/itinerary.json",
    "data/locations.json",
    "data/optional_spots.json",
    "data/outlines.json",
    "data/routes.geojson",
    "vendor/maplibre-gl.js",
    "vendor/maplibre-gl.css",
    "assets/icons/icon.svg",
    "assets/icons/apple-touch-icon.png",
    "assets/icons/icon-192.png",
    "assets/icons/icon-512.png",
]

SERVER_PY = '''#!/usr/bin/env python3
"""Detached localhost static server for ItalyMap.app with no-cache headers."""

import argparse
import functools
import http.server
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        # Write concise logs to /tmp/italymap_server.log
        sys.stdout.write("%s - %s\\n" % (self.address_string(), format % args))
        sys.stdout.flush()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--dir", required=True)
    args = parser.parse_args()

    handler = functools.partial(NoCacheHandler, directory=args.dir)
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"ItalyMap serving {args.dir} at http://127.0.0.1:{args.port}/", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
'''

LAUNCHER_PY = '''#!/usr/bin/env python3
"""Reuse or launch the local ItalyMap HTTP server and open it in Safari."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

STATE_PATH = "/tmp/italymap_server.json"
LOG_PATH = "/tmp/italymap_server.log"
PREFERRED_PORT = 8787


def notify_error(message: str) -> None:
    escaped = message.replace("\\\\", "\\\\\\\\").replace('"', '\\\\"')
    try:
        subprocess.run(
            [
                "/usr/bin/osascript",
                "-e",
                f'display alert "ItalyMap Launch Error" message "{escaped}" as critical',
            ],
            check=False,
        )
    except Exception:
        pass


def is_pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def probe_server(port: int, timeout: float = 0.8) -> bool:
    url = f"http://127.0.0.1:{port}/index.html"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.status == 200
    except (urllib.error.URLError, OSError, TimeoutError):
        return False


def pick_port() -> int:
    for candidate in (PREFERRED_PORT, 0):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.bind(("127.0.0.1", candidate))
                return sock.getsockname()[1]
        except OSError:
            continue
    raise RuntimeError("Unable to bind any localhost port on 127.0.0.1")


def read_existing_state(web_dir: str):
    if not os.path.exists(STATE_PATH):
        return None
    try:
        with open(STATE_PATH, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        pid = int(data.get("pid", 0))
        port = int(data.get("port", 0))
        saved_dir = os.path.realpath(str(data.get("web_dir", "")))
        if pid > 0 and port > 0 and saved_dir == os.path.realpath(web_dir):
            if is_pid_alive(pid) and probe_server(port):
                return port
    except Exception:
        pass
    return None


def main() -> int:
    resources_dir = os.path.dirname(os.path.abspath(__file__))
    web_dir = os.path.realpath(os.path.join(resources_dir, "web"))
    server_script = os.path.join(resources_dir, "server.py")

    if not os.path.isfile(os.path.join(web_dir, "index.html")):
        notify_error(f"Missing bundled web payload at {web_dir}")
        return 1

    port = read_existing_state(web_dir)
    if port is None:
        port = pick_port()
        log_fh = open(LOG_PATH, "a", encoding="utf-8")
        proc = subprocess.Popen(
            [sys.executable, server_script, "--port", str(port), "--dir", web_dir],
            stdin=subprocess.DEVNULL,
            stdout=log_fh,
            stderr=log_fh,
            start_new_session=True,
            close_fds=True,
        )
        with open(STATE_PATH, "w", encoding="utf-8") as fh:
            json.dump({"pid": proc.pid, "port": port, "web_dir": web_dir}, fh)

        ready = False
        for _ in range(40):
            if probe_server(port, timeout=0.25):
                ready = True
                break
            time.sleep(0.12)
        if not ready:
            notify_error(f"Local Python HTTP server did not become ready on 127.0.0.1:{port}.")
            return 1

    target_url = f"http://127.0.0.1:{port}/"
    res = subprocess.run(["/usr/bin/open", "-a", "Safari", target_url], check=False)
    if res.returncode != 0:
        subprocess.run(["/usr/bin/open", target_url], check=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''

MACH_O_STUB_C = r'''#include <limits.h>
#include <libgen.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char *argv[]) {
    (void)argc;
    (void)argv;
    char raw_path[PATH_MAX];
    uint32_t size = sizeof(raw_path);
    if (_NSGetExecutablePath(raw_path, &size) != 0) {
        fprintf(stderr, "ItalyMap: failed to locate executable path\n");
        return 1;
    }
    char resolved[PATH_MAX];
    if (!realpath(raw_path, resolved)) {
        fprintf(stderr, "ItalyMap: failed to resolve executable path\n");
        return 1;
    }
    char *macos_dir = dirname(resolved);
    char launcher_path[PATH_MAX];
    snprintf(launcher_path, sizeof(launcher_path), "%s/../Resources/launcher.py", macos_dir);
    char *const py_argv[] = {
        "/usr/bin/python3",
        launcher_path,
        NULL
    };
    execv("/usr/bin/python3", py_argv);
    perror("execv /usr/bin/python3");
    return 1;
}
'''


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)


def _blend(dst, src):
    """Alpha-composite src (r,g,b,a float 0..1) over dst (r,g,b,a float 0..1)."""
    sr, sg, sb, sa = src
    dr, dg, db, da = dst
    oa = sa + da * (1.0 - sa)
    if oa <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    or_ = (sr * sa + dr * da * (1.0 - sa)) / oa
    og = (sg * sa + dg * da * (1.0 - sa)) / oa
    ob = (sb * sa + db * da * (1.0 - sa)) / oa
    return (or_, og, ob, oa)


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def _squircle_sdf(px: float, py: float, half: float, radius: float) -> float:
    qx = abs(px) - (half - radius)
    qy = abs(py) - (half - radius)
    ox = max(qx, 0.0)
    oy = max(qy, 0.0)
    return math.hypot(ox, oy) + min(max(qx, qy), 0.0) - radius


def _star_sdf(px: float, py: float, outer_r: float, inner_r: float, points: int = 5) -> float:
    """Signed-ish distance heuristic (inside < 0) for a 5-point star pointing up."""
    ang = math.atan2(py, px) + math.pi / 2.0
    rad = math.hypot(px, py)
    sector = (2.0 * math.pi) / points
    half_sec = sector / 2.0
    local = ((ang + half_sec) % sector) - half_sec
    ratio = abs(local) / half_sec
    edge_r = outer_r * (1.0 - ratio) + inner_r * ratio
    # Exact segment check using polar interpolation gives clean crisp bevels
    x1, y1 = outer_r, 0.0
    x2, y2 = inner_r * math.cos(half_sec), inner_r * math.sin(half_sec)
    px_rot = rad * math.cos(abs(local))
    py_rot = rad * math.sin(abs(local))
    vx, vy = x2 - x1, y2 - y1
    # Cross product tells which side of star edge segment we lie on
    cross = (px_rot - x1) * vy - (py_rot - y1) * vx
    seg_len = math.hypot(vx, vy)
    return -cross / seg_len if cross > 0 else -cross / seg_len


def render_app_icon_png(out_png: Path, size: int = 512) -> None:
    """Render a crisp Florentine Editorial 512x512 RGBA emblem icon."""
    half = size * 0.43
    corner = size * 0.115
    cx = size / 2.0
    cy = size / 2.0

    # Palette (0..1 floats)
    parchment = (250 / 255, 246 / 255, 238 / 255)
    cream_inner = (243 / 255, 236 / 255, 224 / 255)
    crimson = (142 / 255, 31 / 255, 59 / 255)
    cobalt = (38 / 255, 83 / 255, 148 / 255)
    gold = (212 / 255, 160 / 255, 36 / 255)
    gold_light = (240 / 255, 204 / 255, 102 / 255)
    espresso = (36 / 255, 30 / 255, 26 / 255)

    rows = []
    for y in range(size):
        row = bytearray([0])  # filter type 0
        py = y + 0.5 - cy
        for x in range(size):
            px = x + 0.5 - cx
            c = (0.0, 0.0, 0.0, 0.0)

            # Soft drop shadow under tile
            sh_sdf = _squircle_sdf(px, py - size * 0.015, half, corner)
            if sh_sdf < size * 0.03:
                sh_a = 0.24 * (1.0 - _smoothstep(-2.0, size * 0.028, sh_sdf))
                c = _blend(c, (0.14, 0.10, 0.08, sh_a))

            # Rounded tile base
            tile_sdf = _squircle_sdf(px, py, half, corner)
            tile_a = 1.0 - _smoothstep(-1.2, 1.2, tile_sdf)
            if tile_a > 0.0:
                # Subtle parchment vertical sheen
                t_v = (y / size)
                tile_rgb = (
                    parchment[0] * (1.0 - 0.03 * t_v),
                    parchment[1] * (1.0 - 0.03 * t_v),
                    parchment[2] * (1.0 - 0.04 * t_v),
                )
                c = _blend(c, (*tile_rgb, tile_a))

                # Inner crimson editorial frame ring
                r_dist = math.hypot(px, py)
                outer_ring = size * 0.345
                inner_ring = size * 0.312
                if r_dist < outer_ring + 2.0:
                    cream_a = 1.0 - _smoothstep(outer_ring - 1.5, outer_ring + 1.5, r_dist)
                    c = _blend(c, (*cream_inner, cream_a * tile_a))
                ring_d = abs(r_dist - size * 0.328)
                ring_a = (1.0 - _smoothstep(size * 0.012, size * 0.016, ring_d)) * tile_a
                if ring_a > 0.0:
                    c = _blend(c, (*crimson, ring_a))

                # Cobalt dashed compass route arc around the center star
                arc_r = size * 0.235
                arc_d = abs(r_dist - arc_r)
                if arc_d < size * 0.025:
                    theta = math.atan2(py, px)
                    # Subtle dashes around the ring
                    dash = math.sin(theta * 14.0)
                    dash_a = _smoothstep(-0.15, 0.25, dash)
                    arc_line_a = (1.0 - _smoothstep(size * 0.010, size * 0.014, arc_d)) * dash_a * tile_a
                    if arc_line_a > 0.0:
                        c = _blend(c, (*cobalt, arc_line_a * 0.92))

                # Crimson base disk behind gold star
                disc_r = size * 0.165
                if r_dist < disc_r + 2.0:
                    disc_a = (1.0 - _smoothstep(disc_r - 1.4, disc_r + 1.4, r_dist)) * tile_a
                    c = _blend(c, (*crimson, disc_a))

                # Gold compass star centered in emblem
                star_d = _star_sdf(px, py, size * 0.135, size * 0.056, points=5)
                if star_d < 3.0:
                    star_a = (1.0 - _smoothstep(-1.4, 1.4, star_d)) * tile_a
                    grad = max(0.0, min(1.0, 0.5 - py / (size * 0.24)))
                    s_rgb = (
                        gold[0] * (1.0 - grad) + gold_light[0] * grad,
                        gold[1] * (1.0 - grad) + gold_light[1] * grad,
                        gold[2] * (1.0 - grad) + gold_light[2] * grad,
                    )
                    c = _blend(c, (*s_rgb, star_a))

                # Subtle espresso border around squircle edge
                rim_d = abs(tile_sdf)
                rim_a = (1.0 - _smoothstep(1.5, 4.0, rim_d)) * tile_a * 0.22
                if rim_a > 0.0:
                    c = _blend(c, (*espresso, rim_a))

            row.extend(
                [
                    max(0, min(255, int(round(c[0] * 255)))),
                    max(0, min(255, int(round(c[1] * 255)))),
                    max(0, min(255, int(round(c[2] * 255)))),
                    max(0, min(255, int(round(c[3] * 255)))),
                ]
            )
        rows.append(bytes(row))

    ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"".join(rows), level=6)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )
    out_png.write_bytes(png_bytes)


def build_icns(resources_dir: Path) -> Path:
    icns_path = resources_dir / "AppIcon.icns"
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        base_png = tmp_dir / "base_512.png"
        render_app_icon_png(base_png, size=512)

        iconset_dir = tmp_dir / "AppIcon.iconset"
        iconset_dir.mkdir(parents=True, exist_ok=True)
        specs = [
            ("icon_16x16.png", 16),
            ("icon_16x16@2x.png", 32),
            ("icon_32x32.png", 32),
            ("icon_32x32@2x.png", 64),
            ("icon_128x128.png", 128),
            ("icon_128x128@2x.png", 256),
            ("icon_256x256.png", 256),
            ("icon_256x256@2x.png", 512),
            ("icon_512x512.png", 512),
            ("icon_512x512@2x.png", 512),
        ]
        for fname, px in specs:
            dst = iconset_dir / fname
            subprocess.run(
                ["/usr/bin/sips", "-z", str(px), str(px), str(base_png), "--out", str(dst)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        subprocess.run(
            ["/usr/bin/iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_path)],
            check=True,
        )
    return icns_path


def ignore_junk(_directory: str, names: list[str]) -> list[str]:
    return [n for n in names if n in (".DS_Store", "__pycache__") or n.endswith(".pyc")]


def main() -> int:
    missing = [rel for rel in REQUIRED_WEB_PATHS if not (SRC_WEB / rel).exists()]
    if missing:
        raise FileNotFoundError(
            "Src/web is incomplete; missing required files:\n  - " + "\n  - ".join(missing)
        )

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    if APP_BUNDLE.exists():
        shutil.rmtree(APP_BUNDLE)

    contents_dir = APP_BUNDLE / "Contents"
    macos_dir = contents_dir / "MacOS"
    resources_dir = contents_dir / "Resources"
    web_dest = resources_dir / "web"

    macos_dir.mkdir(parents=True, exist_ok=True)
    resources_dir.mkdir(parents=True, exist_ok=True)

    # 1. Mirror Src/web/ into Contents/Resources/web/
    shutil.copytree(SRC_WEB, web_dest, ignore=ignore_junk)

    # 2. Write server.py and launcher.py into Contents/Resources/
    server_path = resources_dir / "server.py"
    server_path.write_text(SERVER_PY, encoding="utf-8")
    server_path.chmod(0o755)

    launcher_path = resources_dir / "launcher.py"
    launcher_path.write_text(LAUNCHER_PY, encoding="utf-8")
    launcher_path.chmod(0o755)

    # 3. Compile Mach-O launcher stub into Contents/MacOS/ItalyMap
    exe_path = macos_dir / "ItalyMap"
    with tempfile.TemporaryDirectory() as tmp:
        c_file = Path(tmp) / "italymap_stub.c"
        c_file.write_text(MACH_O_STUB_C, encoding="utf-8")
        subprocess.run(
            ["/usr/bin/clang", "-O2", "-Wall", "-Wextra", str(c_file), "-o", str(exe_path)],
            check=True,
        )
    exe_path.chmod(0o755)

    # 4. Generate AppIcon.icns
    build_icns(resources_dir)

    # 5. Write Contents/Info.plist
    info_plist = {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleDisplayName": "ItalyMap",
        "CFBundleExecutable": "ItalyMap",
        "CFBundleIconFile": "AppIcon",
        "CFBundleIdentifier": "edu.scad.italymap",
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": "ItalyMap",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "1.0.0",
        "CFBundleVersion": "1",
        "LSMinimumSystemVersion": "11.0",
        "LSUIElement": False,
        "NSHighResolutionCapable": True,
    }
    with (contents_dir / "Info.plist").open("wb") as fh:
        plistlib.dump(info_plist, fh)

    # 6. Ad-hoc codesign and strict verification
    subprocess.run(
        ["/usr/bin/codesign", "--force", "--deep", "--sign", "-", str(APP_BUNDLE)],
        check=True,
    )
    subprocess.run(
        ["/usr/bin/codesign", "--verify", "--deep", "--strict", "--verbose=2", str(APP_BUNDLE)],
        check=True,
    )
    print(f"APP_BUNDLE_BUILT: {APP_BUNDLE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
