"""Run with Python + Pillow and Node 22.13+ from the repository root."""

import io
import json
from pathlib import Path
import struct
import subprocess
import unittest

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
EXPORTER_TS = Path(__file__).with_name("skinZipExporter.ts")
CODEC_TS = Path(__file__).with_name("rawImageCodec.ts")
WEBP_DEC_WASM = REPO_ROOT / "node_modules/@jsquash/webp/codec/dec/webp_dec.wasm"


def _run_dds_fn(fn_name: str, rgba_bytes: bytes, size: int, include_mips: bool = False) -> bytes:
    # Load just the standalone DDS routines without the editor's Three.js imports.
    script = """
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
const [exporterPath, fnName, sizeStr, mipsStr] = process.argv.slice(1)
const source = readFileSync(exporterPath, 'utf8')
const routines = source.split('class RawTextureReader')[0].slice(source.indexOf('const DDS_MAGIC'))
const mod = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(routines)))
const rgba = new Uint8Array(readFileSync(0))
const out = mod[fnName](rgba, Number(sizeStr), mipsStr === 'true')
process.stdout.write(out)
"""
    return subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            script,
            str(EXPORTER_TS),
            fn_name,
            str(size),
            "true" if include_mips else "false",
        ],
        input=rgba_bytes,
    )


def _run_codec_fn(mode: str, payload: bytes, meta: dict) -> bytes:
    script = """
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'
const [codecPath, decJsPath, encJsPath, wasmPath, mode, metaJson] = process.argv.slice(1)
const meta = JSON.parse(metaJson)
let source = readFileSync(codecPath, 'utf8')
source = source.replace("'@jsquash/webp/decode'", JSON.stringify(pathToFileURL(decJsPath).href))
source = source.replace("'@jsquash/webp/encode'", JSON.stringify(pathToFileURL(encJsPath).href))
const mod = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(source)))
const wasmMod = new WebAssembly.Module(readFileSync(wasmPath))
await mod.initWebpDecodeModule(wasmMod)
const input = new Uint8Array(readFileSync(0))
if (mode === 'decode') {
  const decoded = await mod.decodeImageRgba(input)
  if (decoded.width !== meta.width || decoded.height !== meta.height) {
    throw new Error(`Dimension mismatch: ${decoded.width}x${decoded.height}`)
  }
  process.stdout.write(decoded.data)
} else if (mode === 'sanitize') {
  const out = mod.sanitizeAndResizeIlluminationRgba(input, meta.width, meta.height, meta.dstSize)
  process.stdout.write(out)
} else {
  throw new Error('Unknown mode: ' + mode)
}
"""
    return subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            script,
            str(CODEC_TS),
            str(REPO_ROOT / "node_modules/@jsquash/webp/decode.js"),
            str(REPO_ROOT / "node_modules/@jsquash/webp/encode.js"),
            str(WEBP_DEC_WASM),
            mode,
            json.dumps(meta),
        ],
        input=payload,
    )


def _decode_dxt5_mip_rgba(dds: bytes, mip_index: int) -> tuple[int, int, bytes]:
    width = struct.unpack_from("<I", dds, 16)[0]
    height = struct.unpack_from("<I", dds, 12)[0]
    offset = 128
    dim_w, dim_h = width, height
    for i in range(mip_index):
        bw = max(1, dim_w >> 2)
        bh = max(1, dim_h >> 2)
        offset += bw * bh * 16
        dim_w = max(1, dim_w >> 1)
        dim_h = max(1, dim_h >> 1)
    bw = max(1, dim_w >> 2)
    bh = max(1, dim_h >> 2)
    size_bytes = bw * bh * 16
    hdr = bytearray(128)
    struct.pack_into("<4sIIIIIII", hdr, 0, b"DDS ", 124, 0x1 | 0x2 | 0x4 | 0x1000 | 0x80000, dim_h, dim_w, size_bytes, 0, 1)
    struct.pack_into("<II4s", hdr, 76, 32, 0x4, b"DXT5")
    struct.pack_into("<I", hdr, 108, 0x1000)
    with Image.open(io.BytesIO(bytes(hdr) + dds[offset : offset + size_bytes])) as im:
        return dim_w, dim_h, im.convert("RGBA").tobytes()


def round_trip_alpha(image: Image.Image) -> bytes:
    dds = _run_dds_fn("encodeDxt5DdsWithMips", image.tobytes(), image.width, False)
    with Image.open(io.BytesIO(dds)) as decoded:
        return decoded.getchannel("A").tobytes()


class IlluminationAlpha(unittest.TestCase):
    def test_topo_rear_lip_keeps_a_single_trigger_without_touching_other_lights(self):
        size = 128
        image = Image.new("RGBA", (size, size))
        for y in range(112, 115):
            for x in range(12, 42):
                image.putpixel((x, y), (32, 0, 96, 157 if y == 113 else 3))
        image.putpixel((94, 58), (255, 255, 255, 157))
        image.putpixel((24, 115), (120, 120, 120, 255))
        aligned = _run_dds_fn("alignTopoWingTrigger", image.tobytes(), size)
        for x in range(12, 42):
            image.putpixel((x, 113), (32, 0, 96, 3))
        self.assertEqual(aligned, image.tobytes())

    def test_apex(self):
        with Image.open(REPO_ROOT / "public/textures/skins/apex-demo/Skin_I.webp") as source:
            image = source.convert("RGBA")
        self.assertEqual(round_trip_alpha(image), image.getchannel("A").tobytes())

    def test_four_trigger_codes_exact(self):
        for codes in ([0, 3, 97, 255], [0, 3, 157, 255], [0, 97, 157, 255]):
            with self.subTest(codes=codes):
                alpha = bytes(codes * 4)
                image = Image.new("RGBA", (4, 4), "white")
                image.putalpha(Image.frombytes("L", image.size, alpha))
                self.assertEqual(list(round_trip_alpha(image)), list(alpha))

    def test_mixed_five_trigger_codes_single_block(self):
        alpha = bytes([0, 3, 97, 157, 255] * 3 + [0])
        image = Image.new("RGBA", (4, 4), "white")
        image.putalpha(Image.frombytes("L", image.size, alpha))
        decoded = list(round_trip_alpha(image))
        for i, (src_a, dst_a) in enumerate(zip(alpha, decoded)):
            self.assertLessEqual(
                abs(src_a - dst_a),
                1,
                f"pixel {i}: expected {src_a} +/- 1, got {dst_a} (full={decoded})",
            )
        self.assertEqual(decoded[0], 0)
        self.assertEqual(decoded[1], 3)
        self.assertEqual(decoded[4], 255)

    def test_emissive_dxt5_zero_rgb_bleed_on_unlit_pixels(self):
        pixels = bytearray(4 * 4 * 4)
        for idx in range(16):
            off = idx * 4
            if idx == 0:
                pixels[off : off + 4] = bytes([0, 255, 40, 97])
            elif idx == 1:
                pixels[off : off + 4] = bytes([255, 0, 220, 97])
            elif idx == 2:
                pixels[off : off + 4] = bytes([255, 255, 255, 157])
            else:
                pixels[off : off + 4] = bytes([0, 0, 0, 0])

        dds = _run_dds_fn("encodeEmissiveDxt5DdsWithMips", bytes(pixels), 4, False)
        _, _, decoded = _decode_dxt5_mip_rgba(dds, 0)
        for idx in range(3, 16):
            off = idx * 4
            rgb = tuple(decoded[off : off + 3])
            self.assertEqual(rgb, (0, 0, 0), f"unlit pixel {idx} bled RGB={rgb}")

    def test_emissive_mipmaps_preserve_discrete_triggers(self):
        size = 64
        buf = bytearray(size * size * 4)
        for y in range(size):
            for x in range(size):
                off = (y * size + x) * 4
                if y == 4 and 4 <= x < 28:
                    # Thin 1px rear speedometer bar (code 157)
                    buf[off : off + 4] = bytes([255, 255, 255, 157])
                elif x == 16 and 16 <= y < 48:
                    # Thin 1px always-on pattern line (code 97)
                    buf[off : off + 4] = bytes([0, 255, 180, 97])
                elif 40 <= y < 44 and 40 <= x < 44:
                    # Brake light island (code 3)
                    buf[off : off + 4] = bytes([255, 0, 0, 3])
                elif 52 <= y < 56 and 8 <= x < 20:
                    # Night light bar (code 255)
                    buf[off : off + 4] = bytes([200, 220, 255, 255])

        dds = _run_dds_fn("encodeEmissiveDxt5DdsWithMips", bytes(buf), size, True)
        mip_count = struct.unpack_from("<I", dds, 28)[0]
        self.assertEqual(mip_count, 7)

        allowed = {0, 3, 97, 157, 255}
        for mip in range(mip_count):
            w, h, rgba = _decode_dxt5_mip_rgba(dds, mip)
            alphas = set(rgba[3::4])
            if mip == 4:
                # At 4x4 all five trigger codes collide in one BC4 block (max error <= 1 in D3D11,
                # <= 2 under Pillow integer truncation); verify every code stays within 2 bytes.
                for a in alphas:
                    self.assertLessEqual(
                        min(abs(a - t) for t in allowed),
                        2,
                        f"mip {mip} ({w}x{h}) drifted trigger alpha {a} away from {sorted(allowed)}",
                    )
            else:
                self.assertTrue(
                    alphas.issubset(allowed),
                    f"mip {mip} ({w}x{h}) synthesized invalid trigger alphas: {sorted(alphas - allowed)}",
                )

    def test_antialiased_fringe_sanitization(self):
        size = 32
        buf = bytearray(size * size * 4)

        def set_px(x: int, y: int, r: int, g: int, b: int, a: int):
            off = (y * size + x) * 4
            buf[off : off + 4] = bytes([r, g, b, a])

        # Alpha=97 stroke with feathered anti-aliased border alphas.
        for x in range(4, 16):
            set_px(x, 6, 255, 255, 255, 97)
            set_px(x, 7, 255, 255, 255, 97)
        for idx, fringe_a in enumerate([2, 5, 14, 48, 72]):
            set_px(4 + idx, 5, 255, 255, 255, fringe_a)
            set_px(4 + idx, 8, 255, 255, 255, fringe_a)

        # Adjacent 2x2 red brake light (code 3) right next to white display (code 157).
        for y in (20, 21):
            for x in (20, 21):
                set_px(x, y, 255, 0, 0, 3)
            for x in (22, 23, 24, 25):
                set_px(x, y, 255, 255, 255, 157)

        out = _run_codec_fn("sanitize", bytes(buf), {"width": size, "height": size, "dstSize": size})

        for y in (5, 6, 7, 8):
            for x in range(4, 16):
                off = (y * size + x) * 4
                r, g, b, a = out[off : off + 4]
                if a != 0:
                    self.assertEqual(a, 97, f"stroke pixel ({x},{y}) kept bad alpha {a}")
                    if y in (5, 8):
                        self.assertLess(r, 255, f"fringe pixel ({x},{y}) RGB was not attenuated")

        for y in range(size):
            for x in range(size):
                if (x, y) in {(20, 20), (21, 20), (20, 21), (21, 21)}:
                    continue
                off = (y * size + x) * 4
                a = out[off + 3]
                self.assertFalse(1 <= a <= 80, f"unexpected low trigger alpha {a} at ({x},{y})")

        for y in (20, 21):
            for x in (20, 21):
                off = (y * size + x) * 4
                self.assertEqual(tuple(out[off : off + 4]), (255, 0, 0, 3))
            for x in (22, 23, 24, 25):
                off = (y * size + x) * 4
                self.assertEqual(tuple(out[off : off + 4]), (255, 255, 255, 157))

    def test_raw_codec_preserves_alpha_zero_rgb(self):
        mask_path = REPO_ROOT / "public/textures/skins/apex-demo/Skin_Mask.webp"
        raw_webp = mask_path.read_bytes()
        with Image.open(mask_path) as im:
            expected_webp = im.convert("RGBA").tobytes()
            w, h = im.size
        actual_webp = _run_codec_fn("decode", raw_webp, {"width": w, "height": h})
        self.assertEqual(actual_webp, expected_webp)

        png_src = Image.new("RGBA", (4, 4))
        png_pixels = [
            (123, 45, 200, 0),
            (255, 0, 0, 3),
            (12, 250, 99, 97),
            (255, 255, 255, 157),
        ] * 4
        png_src.putdata(png_pixels)
        png_buf = io.BytesIO()
        png_src.save(png_buf, format="PNG")
        actual_png = _run_codec_fn("decode", png_buf.getvalue(), {"width": 4, "height": 4})
        self.assertEqual(actual_png, png_src.tobytes())

    def test_preattenuated_webp_fringe_not_double_darkened(self):
        size = 16
        buf = bytearray(size * size * 4)

        def set_px(x: int, y: int, r: int, g: int, b: int, a: int):
            off = (y * size + x) * 4
            buf[off : off + 4] = bytes([r, g, b, a])

        for x in range(2, 14):
            set_px(x, 6, 255, 255, 255, 97)
            set_px(x, 7, 255, 255, 255, 97)
        set_px(6, 5, 89, 89, 89, 34)
        set_px(7, 5, 248, 248, 248, 95)

        out = _run_codec_fn("sanitize", bytes(buf), {"width": size, "height": size, "dstSize": size})
        p34 = tuple(out[(5 * size + 6) * 4 : (5 * size + 6) * 4 + 4])
        p95 = tuple(out[(5 * size + 7) * 4 : (5 * size + 7) * 4 + 4])
        self.assertEqual(p34[3], 97)
        self.assertGreaterEqual(p34[0], 85)
        self.assertEqual(p95[3], 97)
        self.assertGreaterEqual(p95[0], 245)

    def test_emissive_bilinear_border_no_brake_heat_synthesis(self):
        size = 32
        buf = bytearray(size * size * 4)
        for x in range(4, 28):
            for y in (15, 16):
                off = (y * size + x) * 4
                buf[off : off + 4] = bytes([148, 40, 156, 97])

        dds = _run_dds_fn("encodeEmissiveDxt5DdsWithMips", bytes(buf), size, True)
        for mip in (0, 1):
            w, h, rgba = _decode_dxt5_mip_rgba(dds, mip)
            for y in range(h):
                for x in range(w):
                    off = (y * w + x) * 4
                    src_x = x if mip == 0 else x * 2
                    src_y = y if mip == 0 else y * 2
                    is_bg = (
                        all(
                            buf[(sy * size + sx) * 4 + 3] == 0
                            for sy in range(src_y, min(size, src_y + (1 if mip == 0 else 2)))
                            for sx in range(src_x, min(size, src_x + (1 if mip == 0 else 2)))
                        )
                    )
                    if is_bg:
                        self.assertEqual(tuple(rgba[off : off + 3]), (0, 0, 0))
            for y in range(h - 1):
                for x in range(w - 1):
                    coords = [(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)]
                    avg_r = sum(rgba[(cy * w + cx) * 4] for cx, cy in coords) / 4
                    avg_g = sum(rgba[(cy * w + cx) * 4 + 1] for cx, cy in coords) / 4
                    avg_b = sum(rgba[(cy * w + cx) * 4 + 2] for cx, cy in coords) / 4
                    if avg_r + avg_g + avg_b > 10:
                        avg_a = sum(rgba[(cy * w + cx) * 4 + 3] for cx, cy in coords) / 4
                        self.assertGreaterEqual(
                            avg_a,
                            95,
                            f"mip {mip} bilinear sample at ({x},{y}) dropped alpha to {avg_a}",
                        )

    def test_emissive_mipmap_preserves_thin_line_srgb_brightness(self):
        size = 32
        buf = bytearray(size * size * 4)
        for x in range(size):
            off = (16 * size + x) * 4
            buf[off : off + 4] = bytes([148, 40, 156, 3])

        dds = _run_dds_fn("encodeEmissiveDxt5DdsWithMips", bytes(buf), size, True)
        w1, h1, rgba1 = _decode_dxt5_mip_rgba(dds, 1)
        peak_r = max(rgba1[(y * w1 + x) * 4] for y in range(h1) for x in range(w1))
        self.assertGreaterEqual(peak_r, 90, f"mip 1 peak red collapsed to {peak_r}")


if __name__ == "__main__":
    unittest.main()
