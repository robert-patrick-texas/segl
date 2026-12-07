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

"""The dev container's build reuses what a pin move or a source change does not touch.

These tests read ``deploy/Containerfile``. They build no image: the times of
the builds are in ``docs/DEVELOPMENT.md``.
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTAINERFILE = ROOT / "deploy" / "Containerfile"
# Playwright's own package, the one copy from the web stage the browser may take.
PLAYWRIGHT = "/work/web/node_modules/playwright-core"
# drawio's cache folder is ~/.cache/segl/drawio (web/scripts/drawio.ts). It must
# be the account's, and two builds at once must not share it.
DRAWIO_CACHE = {
    "type": "cache",
    "target": "/home/ubuntu/.cache/segl",
    "uid": "1000",
    "sharing": "private",
}


def image_steps() -> list[str]:
    """Return the image's own instructions, from its ``FROM``, one line each."""
    text = re.sub(r"\\\n\s*", "", CONTAINERFILE.read_text(encoding="utf-8"))
    steps = [line for line in text.splitlines() if line and not line.startswith("#")]
    start = max(index for index, step in enumerate(steps) if step.startswith("FROM "))
    return steps[start:]


def takes_no_pin(step: str) -> bool:
    """Report whether a copy takes only Node, or Playwright's own package."""
    words = step.split()[1:]
    stage = next((word for word in words if word.startswith("--from=")), "--from=")
    sources = [word.rstrip("/") for word in words if not word.startswith("--")][:-1]
    if stage == "--from=node":
        return True
    return stage == "--from=web" and all(source == PLAYWRIGHT for source in sources)


def mount_options(word: str) -> dict[str, str]:
    """Return the options of one ``--mount=`` flag, by name."""
    pairs = (option.partition("=") for option in word.removeprefix("--mount=").split(","))
    return {name: value for name, _, value in pairs}


def test_chromium_comes_before_every_pin() -> None:
    steps = image_steps()
    browser = [index for index, step in enumerate(steps) if "chromium" in step]
    assert browser, "no step installs Chromium"

    for step in steps[: max(browser)]:
        if step.startswith(("COPY ", "ADD ")):
            assert takes_no_pin(step), f"a pin move fetches Chromium again after: {step}"


def test_drawio_stays_in_a_private_build_cache() -> None:
    builds = [step for step in image_steps() if "npm --prefix web run build" in step]
    assert len(builds) == 1, f"one step must run the web build, not {len(builds)}"
    mounts = [mount_options(word) for word in builds[0].split() if word.startswith("--mount=")]

    assert any(DRAWIO_CACHE.items() <= mount.items() for mount in mounts), (
        f"the web build's mounts are {mounts}, and none has {DRAWIO_CACHE}"
    )


def test_a_start_syncs_nothing_and_needs_no_network() -> None:
    # pytest's bytecode under src/ makes uv build segl again at the start,
    # which fetches hatchling, unless a start does not sync.
    steps = image_steps()
    last_run = max(index for index, step in enumerate(steps) if step.startswith("RUN "))
    after = [step.split() for step in steps[last_run + 1 :] if step.startswith("ENV ")]

    assert any("UV_NO_SYNC=1" in words for words in after), "no UV_NO_SYNC=1 after the build"
