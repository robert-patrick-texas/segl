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

"""Fixtures: a bootstrapped database, nginx for the tests that go through it,
and what the release-script tests need.

``repository`` is a SQLite file in the test's temporary folder, with the nine
slots. For the release script there are fakes and a throwaway git repository.

The fake runner stands in for ``uv``, ``gh``, ``cloc``, and ``git push``, and
runs other git commands for real against a work repository with a local bare
``origin``, as Sunstone's tools/release tests do. The fake sources stand in
for PyPI, npm, nodejs.org, go.dev, GitHub, and the image registries. No test
uses the network.
"""

import json
import os
import subprocess
import sys
import threading
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import harness
import pytest
from harness import NginxTools
from release_components import EXCALIDRAW, Component, LookupFailed, Sources
from release_proc import Result, Runner
from release_progress import Progress

from segl.repository import Repository

# Every test runs the browser tests' commands here, as CI does, whatever a
# developer has set. Without `SEGL_E2E_CONTAINER=0`, scripts/e2e.py would build
# the dev image and start a container, and scripts/suite.py would plan without
# the browser's fetch. It goes here, for the whole run, and not in a fixture
# every test would share: that would change the order in which each test's
# other fixtures end.
os.environ["SEGL_E2E_CONTAINER"] = "0"

# What `cloc --vcs=git --by-file --json` prints, for a tree of 1,234 lines of
# code in three files, 40 lines of documentation, and a lock file.
CLOC_BY_FILE = {
    "header": {"cloc_version": "2.06"},
    "./src/segl/app.py": {"language": "Python", "code": 1000, "comment": 50, "blank": 9},
    "./tests/test_app.py": {"language": "Python", "code": 200, "comment": 4, "blank": 9},
    "./web/src/main.ts": {"language": "TypeScript", "code": 34, "comment": 2, "blank": 9},
    "./README.md": {"language": "Markdown", "code": 40, "comment": 0, "blank": 9},
    "./web/package-lock.json": {"language": "JSON", "code": 5000, "comment": 0, "blank": 0},
    "SUM": {"code": 6274, "comment": 56, "blank": 36, "nFiles": 5},
}

SHA_OLD = "a" * 40
SHA_NEW = "b" * 40

VERSIONS = """\
# Test manifest.
[project]
name = "segl"
version = "0.0.0"
license = "Apache-2.0"

[runtime]
python = "3.15.2"  # exact
node = ""

[python.dependencies]
good = "1.0.0"
bad = "1.0.0"

[python.dev]

[python.build]

[python.docs]
markdown-it-py = "4.3.0"

[web.dependencies]

[web.dev]

# [held.example]
[held]

[publish]
github = true
github_repo = "example/segl"
pypi = false
"""

PYPROJECT = """\
[project]
name = "segl"
version = "0.0.0"
requires-python = ">=3.15,<3.16"
dependencies = [
    "good==1.0.0",
    "bad==1.0.0",
]

[dependency-groups]
docs = ["markdown-it-py==4.3.0"]

[tool.ruff]
target-version = "py315"

[tool.ty.environment]
python-version = "3.15"
"""

MD2HTML = """\
# /// script
# dependencies = [
#     "markdown-it-py==4.3.0",
# ]
# ///
"""

WORKFLOW = f"""\
jobs:
  checks:
    steps:
      - uses: actions/checkout@v7
      - uses: astral-sh/setup-uv@{SHA_OLD} # v10.3.3
"""

DIGEST_OLD = "sha256:" + "a" * 64
DIGEST_NEW = "sha256:" + "c" * 64

# The two container files in the shape of segl's deploy/: the dev container,
# and the package's builder image with nfpm. The base image is not a pin.
CONTAINERS = {
    "deploy/Containerfile": f"""\
FROM ghcr.io/astral-sh/uv:0.13.7@{DIGEST_OLD} AS uv
FROM docker.io/library/node:24.22.1-trixie-slim@{DIGEST_OLD} AS node

FROM docker.io/library/ubuntu:26.04
COPY --from=uv /uv /uvx /usr/local/bin/
""",
    "deploy/debian/Containerfile": f"""\
ARG BASE_IMAGE=docker.io/library/ubuntu:26.04

FROM docker.io/library/golang:1.27.4@{DIGEST_OLD} AS nfpm
RUN CGO_ENABLED=0 GOTOOLCHAIN=local GOBIN=/out \\
    go install github.com/goreleaser/nfpm/v2/cmd/nfpm@v2.49.0

FROM ghcr.io/astral-sh/uv:0.13.7@{DIGEST_OLD} AS uv
FROM docker.io/library/node:24.22.1-trixie-slim@{DIGEST_OLD} AS node

FROM ${{BASE_IMAGE}}
""",
}

CHANGELOG = """\
# Changelog

## Unreleased

The first release. It serves a health route.

### New

- A health route.

### Fixed

- A typo.
"""

LATEST = {
    "python": "3.15.2",
    "good": "1.0.0",
    "bad": "1.0.0",
    "markdown-it-py": "4.3.0",
    "actions/checkout": "v7.0.1",
    "astral-sh/setup-uv": "v10.3.3",
    # The pins of CONTAINERS, current.
    "ghcr.io/astral-sh/uv": "0.13.7",
    "docker.io/library/golang": "1.27.4",
    "goreleaser/nfpm": "v2.49.0",
    # npm's two tags of Excalidraw: the build of the `whiteboards` fixture, and
    # the stable release, whose number is the higher.
    f"{EXCALIDRAW}@next": "0.18.0-6917251",
    EXCALIDRAW: "0.18.1",
}

Reply = str | Exception | Result | Callable[[Sequence[str]], Result]


@pytest.fixture(scope="session")
def tools() -> NginxTools:
    """nginx and openssl. Without them the test skips, or fails where nginx is required."""
    return harness.nginx_tools_or_skip()


@pytest.fixture(scope="session")
def certificate(tools: NginxTools, tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    """The test certificate for both site examples, and its key."""
    return harness.make_certificate(tools, tmp_path_factory.mktemp("certificate"))


@pytest.fixture
def repository(tmp_path: Path) -> Iterator[Repository]:
    """A database in the test's folder, bootstrapped as segl does at startup."""
    with Repository(tmp_path / "segl.sqlite") as repository:
        repository.bootstrap()
        yield repository


class FakeRunner(Runner):
    """A runner that fakes chosen commands and runs the others for real.

    ``replies`` maps an argv prefix to canned output, an exception to raise,
    a result, or a function of the argv. ``calls`` records every argv.
    """

    def __init__(self, cwd: Path, replies: dict[tuple[str, ...], Reply] | None = None) -> None:
        super().__init__(cwd)
        self.replies: dict[tuple[str, ...], Reply] = {
            ("uv",): "",
            ("cloc",): json.dumps(CLOC_BY_FILE),
            ("git", "push"): "",
            ("gh", "release"): "",
            # CI's passes, which scripts/suite.py asks for: none by default.
            ("gh", "run", "list"): "[]",
            # The documentation site's link check, which `cut` runs for a
            # changed CHANGELOG.md.
            (sys.executable, "scripts/build_docs.py"): "",
        }
        self.replies.update(replies or {})
        self.calls: list[list[str]] = []

    def run(
        self,
        argv: Sequence[str],
        *,
        check: bool = True,
        capture: bool = True,
        stdin: str | None = None,
        progress: Progress | None = None,
        cancel: threading.Event | None = None,
    ) -> Result:
        self.calls.append(list(argv))
        # The longest matching prefix wins.
        for prefix in sorted(self.replies, key=len, reverse=True):
            if tuple(argv[: len(prefix)]) != prefix:
                continue
            reply = self.replies[prefix]
            if isinstance(reply, Exception):
                raise reply
            if isinstance(reply, Result):
                result = reply
            elif isinstance(reply, str):
                result = Result(0, reply)
            else:
                result = reply(argv)
            # A canned command says its lines as a real one would.
            if progress is not None:
                for line in result.output.splitlines():
                    progress.line(line)
            return result
        # Always captured: a test has no terminal for a program to ask at.
        return super().run(argv, check=check, stdin=stdin, progress=progress, cancel=cancel)

    def called(self, *prefix: str) -> list[list[str]]:
        """Return the recorded calls that start with ``prefix``."""
        return [call for call in self.calls if tuple(call[: len(prefix)]) == prefix]


class FakeSources(Sources):
    """Sources that answer from a dictionary of name → newest release.

    A web package that follows an npm tag of its own is ``name@tag``, as npm writes it.
    """

    def __init__(self, runner: Runner, latest: dict[str, Any] | None = None) -> None:
        super().__init__(runner)
        self.newest: dict[str, Any] = {**LATEST, **(latest or {})}
        # The digest of every new tag, and ``name:tag`` → an exception to raise instead.
        self.digest = DIGEST_NEW
        self.digest_errors: dict[str, Exception] = {}
        self.digests_asked: list[str] = []

    def latest(self, component: Component) -> str:
        tagged = component.kind == "web" and component.ref
        name = f"{component.name}@{component.ref}" if tagged else component.name
        found = self.newest.get(name)
        if found is None or isinstance(found, Exception):
            raise LookupFailed(str(found or "no answer"))
        return found

    def action_commit(self, repo: str, tag: str) -> str:
        return SHA_NEW

    def tree_hash(self, repo: str, tag: str, folder: str) -> str:
        self.digests_asked.append(f"{repo}:{tag}:{folder}")
        return "d" * 40

    def image_digest(self, name: str, tag: str) -> str:
        self.digests_asked.append(f"{name}:{tag}")
        error = self.digest_errors.get(f"{name}:{tag}")
        if error is not None:
            raise error
        return self.digest


def git(repo: Path, *args: str) -> str:
    """Run git in ``repo`` and return its standard output."""
    done = subprocess.run(
        ["git", "-C", str(repo), *args], check=True, capture_output=True, text=True
    )
    return done.stdout


@pytest.fixture
def run_git() -> Callable[..., str]:
    """Provide ``git(repo, *args)``."""
    return git


@pytest.fixture
def git_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep git away from the developer's configuration, and give it an identity."""
    settings = {
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_AUTHOR_NAME": "Release Test",
        "GIT_AUTHOR_EMAIL": "release-test@example.invalid",
        "GIT_COMMITTER_NAME": "Release Test",
        "GIT_COMMITTER_EMAIL": "release-test@example.invalid",
    }
    for key, value in settings.items():
        monkeypatch.setenv(key, value)


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    """Create a small project tree with versions.toml and its mirrors. No git."""
    root = tmp_path / "work"
    files = {
        # As in segl's own tree: what the package build and `publish` write.
        ".gitignore": "dist/\n",
        "versions.toml": VERSIONS,
        "pyproject.toml": PYPROJECT,
        ".python-version": "3.15.2\n",
        "uv.lock": "version = 1\n",
        "CHANGELOG.md": CHANGELOG,
        "tools/md2html/md2html.py": MD2HTML,
        ".github/workflows/ci.yml": WORKFLOW,
    }
    for name, content in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return root


@pytest.fixture
def whiteboards(tree: Path) -> Path:
    """Pin a build of Excalidraw in ``tree``, as segl does, and return the tree."""
    path = tree / "versions.toml"
    pin = f'[web.dependencies]\n"{EXCALIDRAW}" = "0.18.0-6917251"\n'
    path.write_text(path.read_text().replace("[web.dependencies]\n", pin))
    return tree


@pytest.fixture
def containers(tree: Path) -> Path:
    """Add the container files of ``CONTAINERS`` to ``tree``, and return the tree."""
    for name, content in CONTAINERS.items():
        path = tree / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return tree


@pytest.fixture
def repo(tree: Path, tmp_path: Path, git_env: None) -> Path:
    """Commit ``tree`` on ``main`` and push it to a local bare ``origin``."""
    origin = tmp_path / "origin.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(origin)], check=True)
    subprocess.run(["git", "init", "-q", "-b", "main", str(tree)], check=True)
    git(tree, "add", ".")
    git(tree, "commit", "-q", "-m", "initial")
    git(tree, "remote", "add", "origin", str(origin))
    git(tree, "push", "-q", "origin", "main")
    return tree


@pytest.fixture
def fake_runner() -> type[FakeRunner]:
    """Provide the ``FakeRunner`` class."""
    return FakeRunner


@pytest.fixture
def fake_sources() -> type[FakeSources]:
    """Provide the ``FakeSources`` class."""
    return FakeSources
