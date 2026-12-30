#!/usr/bin/env python3
# Copyright 2026 segl contributors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Build segl's documentation site with tools/md2html. See docs/DEVELOPMENT.md.

    python3 scripts/build_docs.py            # build _site/ and check every link
    python3 scripts/build_docs.py OUT_DIR    # build somewhere else

Every Markdown file in the repository becomes a page, and README.md is the
index. Every page's left-hand index opens with the project name linking to the
GitHub repository. A picture works from Markdown (![alt](images/x.png)) and from
a raw HTML <img> tag. A broken internal link, anchor, or image fails the build,
and nothing is published.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MD2HTML = ROOT / "tools" / "md2html" / "md2html.py"
DEFAULT_OUT = ROOT / "_site"
# Not documentation: GitHub's pull request template, and what a failed
# browser test leaves behind (Playwright writes an error-context.md).
EXCLUDE = [".github", "web/test-results", "web/playwright-report"]


def project() -> tuple[str, str]:
    """Return the project name and its GitHub URL from versions.toml."""
    doc = tomllib.loads((ROOT / "versions.toml").read_text(encoding="utf-8"))
    name = str(doc["project"]["name"])
    return name, f"https://github.com/{doc['publish']['github_repo']}"


def out_dir(argv: list[str]) -> Path:
    """Return the folder to build in, from the command line.

    --help prints the usage and exits 0. A bad argument prints the usage and
    the reason, and exits 2. Either exits before anything is built.
    """
    parser = argparse.ArgumentParser(prog="build_docs.py", description=__doc__.splitlines()[0])
    parser.add_argument(
        "out",
        nargs="?",
        metavar="OUT_DIR",
        help="the folder to build in (default: _site/ in the repository, emptied first)",
    )
    out = parser.parse_args(argv).out
    if out is None:
        return DEFAULT_OUT
    # An empty name would build in the current folder.
    if not out:
        parser.error("OUT_DIR must not be empty")
    # argparse takes "-", "-1", and a name after "--" as OUT_DIR. Such a name
    # is most likely a mistyped option, and must not become a folder.
    if out.startswith("-"):
        parser.error(f"OUT_DIR must not start with '-': {out}")
    return Path(out).resolve()


def main(argv: list[str]) -> int:
    out = out_dir(argv)
    if out == DEFAULT_OUT and out.exists():
        # md2html never empties its output. In the default build a page whose
        # source was removed must not linger; other directories are left alone.
        shutil.rmtree(out)
    name, url = project()
    command = [
        "uv",
        "run",
        "--quiet",
        str(MD2HTML),
        str(ROOT),
        str(out),
        "--title",
        name,
        "--repo-url",
        url,
        "--branch",
        "main",
        "--repo-in-index",
        "--check",
    ]
    for pattern in EXCLUDE:
        command += ["--exclude", pattern]
    return subprocess.run(command, cwd=ROOT, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
