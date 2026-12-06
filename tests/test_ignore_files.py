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

"""The private files a developer keeps beside the tree stay out of git and the image.

.gitignore keeps them out of a commit, and .dockerignore keeps them out of the
build context of deploy/Containerfile.
"""

import fnmatch
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
# Each private name, at the root of the tree, and a path git is asked about for it.
PRIVATE = {
    "STATUS.md": "STATUS.md",
    "CLAUDE.local.md": "CLAUDE.local.md",
    "local-notes/": "local-notes/notes.md",
    ".claude/": ".claude/worktrees/agent-1/README.md",
}


def git_top() -> Path | None:
    """Return the top folder of the git checkout the tree is in, or None outside one."""
    if shutil.which("git") is None:
        return None
    done = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    return Path(done.stdout.strip()).resolve() if done.returncode == 0 else None


def gitignore_rule(path: str) -> tuple[str, str]:
    """Return the file and the pattern that decide whether git ignores ``path``.

    Both are empty when no pattern matches. ``--no-index`` asks about the path
    as if it were new, so a tracked file cannot hide the answer.
    """
    done = subprocess.run(
        ["git", "check-ignore", "--verbose", "--non-matching", "--no-index", path],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode in (0, 1), done.stderr
    # <source>:<line>:<pattern><TAB><path>
    rule, _path = done.stdout.rstrip("\n").split("\t", 1)
    source, _line, pattern = rule.split(":", 2)
    return source, pattern


def dockerignore_keeps_out(name: str) -> bool:
    """Return whether .dockerignore keeps ``name`` out of the build context.

    Docker reads the lines in order, and the last line that matches decides.
    It drops a leading and a trailing slash from a pattern.
    """
    kept_out = False
    for line in (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines():
        pattern = line.strip()
        if not pattern or pattern.startswith("#"):
            continue
        let_in = pattern.startswith("!")
        pattern = pattern.removeprefix("!").strip().strip("/")
        if fnmatch.fnmatchcase(name.strip("/"), pattern):
            kept_out = not let_in
    return kept_out


@pytest.mark.parametrize("name", sorted(PRIVATE))
def test_gitignore_keeps_each_private_name_out_of_a_commit(name: str) -> None:
    if git_top() != ROOT:
        pytest.skip("not a git checkout, so git cannot say what it ignores")

    source, pattern = gitignore_rule(PRIVATE[name])

    # Not the clone's own .git/info/exclude: a fresh clone does not have it.
    assert source == ".gitignore", f"{PRIVATE[name]} is not ignored by .gitignore"
    assert not pattern.startswith("!"), f".gitignore lets {name} back in"


@pytest.mark.parametrize("name", sorted(PRIVATE))
def test_dockerignore_keeps_each_private_name_out_of_the_image(name: str) -> None:
    assert dockerignore_keeps_out(name), f".dockerignore does not keep out {name}"
