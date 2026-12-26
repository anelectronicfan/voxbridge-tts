#!/usr/bin/env python3
"""
Downloads the standalone prebuilt kokoro-js browser bundle AND the exact matching
ONNX Runtime Web WASM binaries from @huggingface/transformers into src/vendor/kokoro/
so Manifest V3 extensions can run Kokoro-82M in-browser (WebGPU / WASM) under strict
MV3 CSP without Node/npm.

Usage:
  python3 scripts/fetch-kokoro-runtime.py
  python3 scripts/build.py
"""

import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR_DIR = ROOT / "src" / "vendor" / "kokoro"

KOKORO_BUNDLE_URLS = [
    "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js",
    "https://esm.sh/kokoro-js@1.2.1?standalone",
]

WASM_FILENAMES = [
    "ort-wasm-simd-threaded.jsep.wasm",
    "ort-wasm-simd-threaded.jsep.mjs",
]


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "VoxBridge-Setup/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def download_kokoro_bundle(dest: Path):
    last_err = None
    for url in KOKORO_BUNDLE_URLS:
        try:
            print(f"Downloading standalone Kokoro bundle from {url} ...")
            data = fetch_bytes(url)
            text = data.decode("utf-8", errors="replace")
            if re.search(r"""from\s+["']/npm/""", text):
                raise RuntimeError("Bundle contains unresolved /npm/ CDN imports")
            dest.write_bytes(data)
            print(f"  Saved {dest.name} ({len(data) / 1024:.1f} KB)")
            return url, text
        except Exception as exc:
            print(f"  Skipped ({exc})")
            last_err = exc
    raise RuntimeError(f"Could not download standalone Kokoro bundle: {last_err}")


def detect_transformers_version(bundle_text: str) -> str:
    # kokoro.web.js embeds @huggingface/transformers env.version (e.g. version:"3.5.1")
    m = re.search(r'version\s*:\s*["\']([0-9]+\.[0-9]+\.[0-9]+[^"\']*)["\']', bundle_text)
    return m.group(1) if m else "3.5.1"


def main():
    VENDOR_DIR.mkdir(parents=True, exist_ok=True)

    # Clean stale wasm/mjs files from previous downloads to avoid version mismatches
    for old in VENDOR_DIR.glob("ort-wasm-*"):
        old.unlink()

    source_url, bundle_text = download_kokoro_bundle(VENDOR_DIR / "kokoro.mjs")
    tf_version = detect_transformers_version(bundle_text)
    print(f"Detected embedded @huggingface/transformers@{tf_version}")

    base_wasm_url = f"https://cdn.jsdelivr.net/npm/@huggingface/transformers@{tf_version}/dist"
    for filename in WASM_FILENAMES:
        url = f"{base_wasm_url}/{filename}"
        print(f"Downloading {filename} from @huggingface/transformers@{tf_version} ...")
        try:
            data = fetch_bytes(url)
            (VENDOR_DIR / filename).write_bytes(data)
            print(f"  Saved {filename} ({len(data) / 1024:.1f} KB)")
        except Exception as exc:
            print(f"ERROR downloading {filename} from {url}: {exc}", file=sys.stderr)
            sys.exit(1)

    (VENDOR_DIR / "ready.json").write_text(
        json.dumps(
            {
                "ready": True,
                "kokoroSource": source_url,
                "transformersVersion": tf_version,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print("\nDone! Now run: python3 scripts/build.py")
    print("Then reload VoxBridge in Firefox/Chrome to use In-Browser Kokoro-82M.")


if __name__ == "__main__":
    main()
