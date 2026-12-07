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

"""Every shell script passes shellcheck, at the version versions.toml pins."""

import re
import subprocess
import sys
from pathlib import Path

import pytest
import suite

ROOT = Path(__file__).resolve().parents[1]
# A first line that runs the file with sh, bash, or dash, from any folder or through env.
SHEBANG = re.compile(rb"#!\s*(?:\S*/)?(?:env\s+(?:-\S+\s+)*)?(?:ba|da)?sh(?:\s|$)")
# The pinned shellcheck, beside this environment's Python (shellcheck-py).
SHELLCHECK = Path(sys.executable).parent / "shellcheck"


def shell_scripts(root: Path) -> list[Path]:
    """Return every shell script git tracks or would add: `.sh`, `.bash`, or a shell's `#!`.

    The dev container's image has no .git: there git lists the files a new
    repository would add (`suite.tracked_files`).
    """
    found = []
    for name in suite.tracked_files(root):
        path = root / name
        with path.open("rb") as file:
            first = file.readline(100)
        if path.suffix in (".sh", ".bash") or SHEBANG.match(first):
            found.append(path)
    return found


SCRIPTS = shell_scripts(ROOT)


@pytest.mark.parametrize(
    ("first", "shell"),
    [
        (b"#!/bin/sh\n", True),
        (b"#!/bin/bash -e\n", True),
        (b"#! /usr/local/bin/bash\n", True),
        (b"#!/usr/bin/env bash\n", True),
        (b"#!/usr/bin/env -S bash -eu\n", True),
        (b"#!/bin/dash", True),
        (b"#!/usr/bin/env python3\n", False),
        (b"#!/bin/zsh\n", False),
        (b"#!/bin/shell-tool\n", False),
        (b"# a sourced file\n", False),
    ],
)
def test_a_shell_is_known_by_its_first_line(first: bytes, shell: bool) -> None:
    assert bool(SHEBANG.match(first)) is shell


def test_the_shell_scripts_are_found() -> None:
    names = {path.relative_to(ROOT).as_posix() for path in SCRIPTS}

    # A sourced file has no #!, and a maintainer script has no .sh.
    assert {"deploy/debian/testlib.sh", "deploy/debian/postinst"} <= names
    assert "deploy/debian/package-test.sh" in names
    assert not any(name.endswith(".py") for name in names)


@pytest.mark.parametrize("git", [True, False], ids=["git", "no-git"])
def test_a_script_in_any_folder_is_found_and_what_gitignore_keeps_out_is_not(
    tmp_path: Path, git_env: None, git: bool
) -> None:
    files = {
        "new-folder/run.sh": "echo run\n",
        "new-folder/deeper/tool": "#!/bin/sh\necho tool\n",
        "setup.bash": "echo setup\n",
        "notes.txt": "#!/usr/bin/env python3\n",
        "node_modules/a/install.sh": "echo a\n",
        "web/node_modules/b/install.sh": "echo b\n",
        "build/out.sh": "echo out\n",
        ".gitignore": "node_modules/\n/build/\n",
    }
    for name, text in files.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text)
    if git:
        subprocess.run(["git", "init", "--quiet"], cwd=tmp_path, check=True)

    found = {path.relative_to(tmp_path).as_posix() for path in shell_scripts(tmp_path)}

    assert found == {"new-folder/run.sh", "new-folder/deeper/tool", "setup.bash"}


@pytest.mark.parametrize(
    "script", SCRIPTS, ids=[path.relative_to(ROOT).as_posix() for path in SCRIPTS]
)
def test_a_shell_script_passes_shellcheck(script: Path) -> None:
    if not SHELLCHECK.is_file():
        pytest.fail(f"no {SHELLCHECK}: run uv sync, which installs shellcheck-py")
    # -x follows a `source` to the file it names, from the repository root.
    done = subprocess.run(
        [str(SHELLCHECK), "-x", str(script.relative_to(ROOT))],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )

    assert done.returncode == 0, done.stdout + done.stderr
