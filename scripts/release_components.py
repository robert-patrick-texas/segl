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

"""Every pinned component beside its newest release, and the gate.

The components are Python, Node, the direct Python and web dependencies in
versions.toml, the GitHub Actions the workflows pin, and the images and Go
tools the container files in deploy/ pin (docs/RELEASING.md). Each has its
newest stable release beside it, but for Excalidraw, whose builds segl follows.
"""

from __future__ import annotations

import http.client
import json
import re
import tomllib
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from operator import ne
from pathlib import Path
from typing import Any

from release_proc import CommandError, Runner
from release_versions import is_newer, newest_stable, parse_version, within_pin

PYTHON_TABLES = ("dependencies", "dev", "build", "docs")
WEB_TABLES = ("dependencies", "dev", "overrides")
WORKFLOWS = ".github/workflows"
CONTAINER_FILES = "deploy/**/Containerfile*"

# Where the newest release of each image pinned by digest comes from: the
# project whose version the image's tag carries. An image not named here
# cannot be checked, and fails the gate.
IMAGE_RELEASES = {
    "ghcr.io/astral-sh/uv": "pypi:uv",
    "docker.io/library/golang": "go.dev",
}
# Node's image carries runtime.node, and moves with it.
NODE_IMAGE = "docker.io/library/node"

# drawio's releases, on GitHub. Diagram mode serves the web files in this folder
# of a release's tag (D2-039), pinned with git's hash of the folder in
# versions.toml's [drawio] table.
DRAWIO_REPO = "jgraph/drawio"
DRAWIO_FOLDER = "src/main/webapp"

# The whiteboards' editor. segl takes the build that npm's `next` tag names, and
# not the stable release under `latest` (D2-025). A build's version is the last
# release's with the commit after it, 0.18.0-6917251, so numbers put it below
# 0.18.1 and give two builds no order. The tag alone says which is the newest.
EXCALIDRAW = "@excalidraw/excalidraw"
EXCALIDRAW_TAG = "next"
# The newest stable release when segl left them. `check` names a newer one.
EXCALIDRAW_STABLE = "0.18.1"

CURRENT = "current"
NEWER = "newer"
HELD = "held"
STALE = "stale hold"
UNKNOWN = "unknown"

_USES = re.compile(
    r"""^\s*(?:-\s*)?uses:\s*["']?(?P<target>[^\s"'#]+)["']?\s*(?:\#\s*(?P<note>.*?))?\s*$"""
)
_NOTE_VERSION = re.compile(r"(?<![\w.])(v?\d+(?:\.\d+)*)")
_SHA = re.compile(r"^[0-9a-f]{40}$")
# A stable CPython build in `uv python list` output. Pre-releases (3.16.0a1)
# and build variants (3.15.2+freethreaded) do not match.
_STABLE_CPYTHON = re.compile(r"\bcpython-(\d+\.\d+\.\d+)-")
# A stage taken from an image pinned by digest, after any flags such as
# --platform. The tag starts with the version, and may go on with a variant:
# 26.13.1-trixie-slim. A tag with no version leading cannot be checked.
_FROM = re.compile(
    r"^FROM\s+(?:--\S+\s+)*(?P<name>[^\s:@]+):(?P<tag>[^\s@]+)@sha256:[0-9a-f]{64}(?:\s|$)",
    flags=re.MULTILINE,
)
_TAG_VERSION = re.compile(r"^v?\d+(?:\.\d+)*")
# A Go tool built at a version, after any flags such as -trimpath. Its
# releases are its GitHub repository's. Another module host cannot be checked.
_GO_INSTALL = re.compile(r"\bgo install (?:-\S+\s+)*(?P<module>[^\s@]+)@(?P<version>v[\w.+-]+)")
_DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")


class LookupFailed(Exception):
    """The newest release of a component could not be found."""


@dataclass(frozen=True)
class Component:
    """One pinned component.

    ``kind`` is ``runtime`` (Python or Node), ``python`` or ``web`` (a direct
    dependency), ``action``, ``image`` (a container image pinned by digest),
    ``go`` (a tool a container file builds with ``go install``), or
    ``drawio`` (drawio's release, whose ``name`` is its GitHub repository). ``name``
    is also the ``[held.<name>]`` key. ``table`` is the versions.toml table of
    a dependency. ``ref`` is the text after ``@`` in a workflow, and
    ``version`` is then the tag, or the version in the comment after a commit
    pin. For an image, ``ref`` is the whole tag, for a Go tool the module, and
    for a web dependency the npm tag it follows when that is not ``latest``.
    """

    kind: str
    name: str
    version: str
    table: str = ""
    ref: str = ""

    @property
    def label(self) -> str:
        """Return the component as `check` prints it."""
        kind = "python" if self.name == "python" else self.kind
        name = "cpython" if self.name == "python" else self.name
        return f"{kind} {name} {self.version or self.ref}"


@dataclass(frozen=True)
class Status:
    """A component compared with its newest release."""

    component: Component
    state: str
    latest: str = ""
    detail: str = ""
    # False for what never fails the gate: Excalidraw's builds.
    gated: bool = True

    @property
    def settled(self) -> bool:
        """Report whether this component is current or held."""
        return self.state in (CURRENT, HELD)

    @property
    def blocks(self) -> bool:
        """Report whether this component fails the gate."""
        return self.gated and not self.settled

    @property
    def line(self) -> str:
        """Return the line `check` prints."""
        return f"{self.component.label}: {self.detail or self.state}"


def fetch_json(url: str) -> Any:
    """Return the JSON document at ``url``."""
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


class Sources:
    """Looks up the newest release of a component.

    PyPI, the npm registry, nodejs.org, and go.dev are read over HTTPS.
    CPython comes from ``uv python list``, GitHub Actions and Go tools from
    ``gh api``, and an image's digest from ``docker buildx imagetools``.
    """

    def __init__(self, runner: Runner, fetch: Callable[[str], Any] = fetch_json) -> None:
        self.runner = runner
        self.fetch = fetch

    def latest(self, component: Component) -> str:
        """Return the newest stable release of ``component``, or the build its npm tag names.

        Raises:
            LookupFailed: When the source did not answer or named no stable release.
        """
        try:
            if component.kind == "runtime":
                found = self._python() if component.name == "python" else self._node()
            elif component.kind == "python":
                found = self._pypi(component.name)
            elif component.kind == "web":
                found = self._npm(component.name, component.ref or "latest")
            elif component.kind == "image":
                found = self._image(component.name)
            else:  # an action, a Go tool, or drawio: their GitHub releases
                found = self._github(component.name)
                if found and component.kind == "drawio":
                    # Its tags start with v, and versions.toml's pin does not.
                    found = found.removeprefix("v")
        except (OSError, http.client.HTTPException, CommandError, ValueError) as exc:
            raise LookupFailed(str(exc)) from exc
        except (KeyError, TypeError, AttributeError) as exc:
            raise LookupFailed(f"unexpected answer ({exc!r})") from exc
        if not found:
            raise LookupFailed("no stable release found")
        return found

    def action_commit(self, repo: str, tag: str) -> str:
        """Return the commit a release tag of a GitHub Action points at.

        Raises:
            LookupFailed: When ``gh`` could not resolve the tag.
        """
        try:
            payload = json.loads(
                self.runner.run(["gh", "api", f"repos/{repo}/commits/{tag}"]).stdout
            )
            sha = str(payload["sha"])
        except (CommandError, ValueError, KeyError, TypeError) as exc:
            raise LookupFailed(f"cannot resolve {repo}@{tag}: {exc}") from exc
        if not _SHA.match(sha):
            raise LookupFailed(f"cannot resolve {repo}@{tag}: {sha!r} is not a commit")
        return sha

    def tree_hash(self, repo: str, tag: str, folder: str) -> str:
        """Return git's hash of one folder of a repository at a tag, as GitHub reports it.

        Raises:
            LookupFailed: When GitHub finds no such folder at the tag.
        """
        try:
            out = self.runner.run(["gh", "api", f"repos/{repo}/git/trees/{tag}:{folder}"]).stdout
            sha = str(json.loads(out)["sha"])
        except (CommandError, ValueError, KeyError, TypeError) as exc:
            raise LookupFailed(f"cannot find {folder} in {repo} {tag}: {exc}") from exc
        if not _SHA.match(sha):
            raise LookupFailed(f"cannot find {folder} in {repo} {tag}: {sha!r} is not a hash")
        return sha

    def image_digest(self, name: str, tag: str) -> str:
        """Return the digest an image's tag points at now: its index, for every platform.

        Raises:
            LookupFailed: When the registry does not know the tag.
        """
        argv = ["docker", "buildx", "imagetools", "inspect", f"{name}:{tag}"]
        try:
            out = self.runner.run([*argv, "--format", "{{json .Manifest}}"]).stdout
            digest = str(json.loads(out)["digest"])
        except (CommandError, ValueError, KeyError, TypeError) as exc:
            raise LookupFailed(f"cannot find the digest of {name}:{tag}: {exc}") from exc
        if not _DIGEST.match(digest):
            raise LookupFailed(f"cannot find the digest of {name}:{tag}: {digest!r}")
        return digest

    def _image(self, name: str) -> str | None:
        source = IMAGE_RELEASES.get(name)
        if source == "go.dev":
            return self._go()
        if source and source.startswith("pypi:"):
            return self._pypi(source.removeprefix("pypi:"))
        raise LookupFailed(f"no source of releases for {name} (IMAGE_RELEASES)")

    def _go(self) -> str | None:
        releases = self.fetch("https://go.dev/dl/?mode=json")
        return newest_stable(
            str(r["version"]).removeprefix("go") for r in releases if r.get("stable")
        )

    def _python(self) -> str | None:
        listing = self.runner.run(["uv", "python", "list", "--all-versions"]).stdout
        return newest_stable(_STABLE_CPYTHON.findall(listing))

    def _node(self) -> str | None:
        releases = self.fetch("https://nodejs.org/dist/index.json")
        return newest_stable(str(r["version"]).removeprefix("v") for r in releases if r.get("lts"))

    def _pypi(self, name: str) -> str | None:
        payload = self.fetch(f"https://pypi.org/pypi/{urllib.parse.quote(name)}/json")
        # A release with no files, or with every file yanked, is not installable.
        return newest_stable(
            version
            for version, files in payload["releases"].items()
            if any(not file.get("yanked") for file in files)
        )

    def _npm(self, name: str, tag: str) -> str | None:
        quoted = urllib.parse.quote(name, safe="@")
        version = str(self.fetch(f"https://registry.npmjs.org/{quoted}/{tag}")["version"])
        if tag == EXCALIDRAW_TAG:
            return version if parse_version(version) else None
        return newest_stable([version])

    def _github(self, repo: str) -> str | None:
        out = self.runner.run(["gh", "api", f"repos/{repo}/releases/latest"]).stdout
        return newest_stable([str(json.loads(out)["tag_name"])])


def load_versions(root: Path) -> dict[str, Any]:
    """Return the parsed versions.toml of the repository at ``root``."""
    return tomllib.loads((root / "versions.toml").read_text(encoding="utf-8"))


def direct_rows(doc: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    """Return (ecosystem, table, name, version) for pinned direct dependencies."""
    rows: list[tuple[str, str, str, str]] = []
    for ecosystem, tables in (("python", PYTHON_TABLES), ("web", WEB_TABLES)):
        block = doc.get(ecosystem, {})
        for table in tables:
            entries = block.get(table, {}) if isinstance(block, dict) else {}
            if not isinstance(entries, dict):
                continue
            for name, version in entries.items():
                if isinstance(version, str) and version:
                    rows.append((ecosystem, table, name, version))
    return rows


def workflow_files(root: Path) -> list[Path]:
    """Return the workflow files, in name order."""
    folder = root / WORKFLOWS
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if p.suffix in (".yml", ".yaml") and p.is_file())


def action_components(root: Path) -> list[Component]:
    """Return one component for each distinct Actions pin in the workflows."""
    found: list[Component] = []
    for path in workflow_files(root):
        for line in path.read_text(encoding="utf-8").splitlines():
            match = _USES.match(line)
            if match is None:
                continue
            target = match["target"]
            if target.startswith(("./", "docker://")) or "@" not in target:
                continue
            spec, ref = target.rsplit("@", 1)
            repo = "/".join(spec.split("/")[:2])
            if _SHA.match(ref):
                noted = _NOTE_VERSION.search(match["note"] or "")
                version = noted[1] if noted else ""
            else:
                version = ref
            component = Component("action", repo, version, ref=ref)
            if component not in found:
                found.append(component)
    return found


def container_files(root: Path) -> list[Path]:
    """Return the container files under deploy/, in path order."""
    return sorted(p for p in root.glob(CONTAINER_FILES) if p.is_file())


def image_pins(text: str) -> list[tuple[str, str, str]]:
    """Return (name, tag, version) for each ``FROM`` line that pins an image by digest."""
    pins = []
    for match in _FROM.finditer(text):
        version = _TAG_VERSION.match(match["tag"])
        pins.append((match["name"], match["tag"], version[0] if version else match["tag"]))
    return pins


def container_components(root: Path) -> list[Component]:
    """Return one component for each distinct image and Go tool the container files pin.

    Node's image is left out: it carries runtime.node, and moves with it. An
    image named by tag alone, as the base ``ubuntu:26.04`` is, is not a pin.
    """
    found: list[Component] = []
    for path in container_files(root):
        text = path.read_text(encoding="utf-8")
        for name, tag, version in image_pins(text):
            component = Component("image", name, version, ref=tag)
            if name != NODE_IMAGE and component not in found:
                found.append(component)
        for match in _GO_INSTALL.finditer(text):
            module = match["module"]
            parts = module.split("/")
            repo = "/".join(parts[1:3]) if parts[0] == "github.com" else module
            component = Component("go", repo, match["version"], ref=module)
            if component not in found:
                found.append(component)
    return found


def discover(root: Path) -> list[Component]:
    """Return every pinned component of the repository at ``root``."""
    doc = load_versions(root)
    runtime = doc.get("runtime", {})
    found = [Component("runtime", "python", str(runtime.get("python", "")))]
    if runtime.get("node"):
        found.append(Component("runtime", "node", str(runtime["node"])))
    for ecosystem, table, name, version in direct_rows(doc):
        tag = EXCALIDRAW_TAG if name == EXCALIDRAW else ""
        found.append(Component(ecosystem, name, version, table=table, ref=tag))
    drawio = doc.get("drawio", {})
    if drawio.get("version"):
        found.append(Component("drawio", DRAWIO_REPO, str(drawio["version"])))
    found.extend(action_components(root))
    found.extend(container_components(root))
    return found


def assess(component: Component, sources: Sources, holds: dict[str, Any]) -> Status:
    """Compare one component with its newest release and its hold.

    Excalidraw's pin is current when it is the build npm's tag names, and a hold
    covers the one build it names. What is found of its builds never fails the
    gate: a newer one waits for the next `upgrade`. So a failed lookup of the
    tag does not fail it either, since no answer to it could.
    """
    pin = component.version
    gated = component.name != EXCALIDRAW
    newer = is_newer if gated else ne
    if component.kind == "action" and parse_version(pin) is None:
        if _SHA.match(component.ref):
            detail = "pinned to a commit without a '# vX.Y.Z' comment"
        else:
            detail = f"ref {component.ref!r} is a branch, not a release"
        return Status(component, UNKNOWN, detail=detail)
    if parse_version(pin) is None:
        return Status(component, UNKNOWN, detail=f"{pin!r} is not an exact version")
    try:
        latest = sources.latest(component)
    except LookupFailed as exc:
        return Status(component, UNKNOWN, detail=f"lookup failed ({exc})", gated=gated)
    hold = holds.get(component.name)
    reduced = component.kind == "action" and not _SHA.match(component.ref)
    if within_pin(pin, latest) if reduced else not newer(latest, pin):
        detail = "current, and its hold can go" if hold else ""
        return Status(component, CURRENT, latest, detail)
    if isinstance(hold, dict):
        skipped = str(hold.get("skipped", ""))
        if newer(latest, skipped):
            detail = f"newer {latest}, and the hold only covers {skipped}"
            return Status(component, STALE, latest, detail, gated)
        reason = str(hold.get("reason", "no reason recorded"))
        return Status(component, HELD, latest, f"held, {latest} skipped ({reason})")
    detail = f"newer {latest}" if gated else f"newer {latest}, for the next `upgrade`"
    return Status(component, NEWER, latest, detail, gated)


def stable_excalidraw(sources: Sources) -> str | None:
    """Return what `check` says of a stable Excalidraw newer than the one segl left, or None.

    Whether segl goes back to stable releases then is a person's choice. So this
    fails no gate, and `upgrade` does nothing about it.
    """
    try:
        latest = sources.latest(Component("web", EXCALIDRAW, EXCALIDRAW_STABLE))
    except LookupFailed as exc:
        return f"web {EXCALIDRAW}, stable releases: lookup failed ({exc})"
    if not is_newer(latest, EXCALIDRAW_STABLE):
        return None
    return f"web {EXCALIDRAW}: stable release {latest} is out (docs/RELEASING.md, policy)"


def report(root: Path, sources: Sources) -> list[Status]:
    """Return the status of every component."""
    holds = load_versions(root).get("held", {})
    return [assess(component, sources, holds) for component in discover(root)]


def gate_passes(statuses: list[Status]) -> bool:
    """Report whether every component but Excalidraw is current or held."""
    return not any(status.blocks for status in statuses)
