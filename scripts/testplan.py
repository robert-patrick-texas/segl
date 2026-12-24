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

"""Run the rows of docs/TEST-PLAN.md and print one line for each.

    uv run python scripts/testplan.py

It runs pytest and the browser tests once, whole, then reads each row's
result from their reports. tests/testplan.toml says which tests run which
row. A row passes when every test it names ran and passed: a skipped test, or
one that is missing from the report, fails its row.

Every browser test has a place in that table: in a row, or under `[outside]`
with the reason it proves no row. So has every pytest file: a row names a
test of it, or `[outside]` says what it holds. A browser test or a pytest
file that ran and has neither fails the command.

The exit status is 0 when every row passed and both suites did. The browser
tests need the build (`npm --prefix web run build`) and a browser, as
docs/DEVELOPMENT.md says. The dev container has both, and runs this as its
command.

    python3 scripts/testplan.py --pytest-report FILE --browser-report FILE ...

Given reports, it runs no tests. It judges the rows from those files alone,
and prints the same lines. CI does this after its jobs ran pytest and the
browser tests' two parts (.github/workflows/ci.yml), and scripts/suite.py at
the end of a whole run. `--browser-report` comes once for each part. A test
fails when it failed in any part. A report that is missing fails every row
that needs it. This needs no pytest, no build, and no browser. It does not
judge the suites' exit status: the jobs that ran them do. The exit status is
0 when every row passed.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import tomllib
import xml.etree.ElementTree as ET
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import e2e

ROOT = Path(__file__).resolve().parents[1]
TABLE = ROOT / "tests" / "testplan.toml"

PASSED = "passed"
FAILED = "failed"
SKIPPED = "skipped"

# The dev container sets this (deploy/Containerfile). T-018 is judged there.
CONTAINER_MARK = "SEGL_DEV_CONTAINER"
# Rows of the test plan that no test here runs, and why.
NOT_HERE = {
    "T-017": "the .deb: deploy/debian/package-test.sh builds and installs it",
    "T-021": "segl update: deploy/debian/package-test.sh runs it on the installed .deb",
}
CONTAINER_ROW = "T-018"

Run = Callable[..., Any]
"""`subprocess.run`, or a test's stand-in for it."""


@dataclass(frozen=True)
class Row:
    """One row of the test plan, and the tests that run it."""

    name: str
    pytest: tuple[str, ...] = ()
    browser: tuple[str, ...] = ()


@dataclass(frozen=True)
class Table:
    rows: tuple[Row, ...]
    # Spec file → the Playwright projects its tests must pass in.
    projects: Mapping[str, tuple[str, ...]]
    # Browser tests that prove no row: `spec > title` → the reason.
    outside: Mapping[str, str] = field(default_factory=dict)
    # pytest files no row names a test of: `tests/file.py` → what the file holds.
    outside_files: Mapping[str, str] = field(default_factory=dict)

    def projects_of(self, spec: str) -> tuple[str, ...]:
        return self.projects.get(spec, self.projects["default"])


@dataclass
class Verdict:
    """What the reports say about one row."""

    row: str
    pytest: int = 0
    browser: int = 0
    problems: list[str] = field(default_factory=list)

    @property
    def passed(self) -> bool:
        return not self.problems


def load_table(path: Path = TABLE) -> Table:
    doc = tomllib.loads(path.read_text(encoding="utf-8"))
    rows = tuple(
        Row(name, tuple(claims.get("pytest", ())), tuple(claims.get("browser", ())))
        for name, claims in doc["rows"].items()
    )
    projects = {spec: tuple(names) for spec, names in doc["projects"].items()}
    outside = doc.get("outside", {})
    return Table(rows, projects, dict(outside.get("browser", {})), dict(outside.get("pytest", {})))


def read_pytest_report(path: Path) -> dict[str, str]:
    """Read pytest's JUnit file: test id, as `tests/file.py::name[case]`, to outcome."""
    outcomes: dict[str, str] = {}
    for case in ET.parse(path).getroot().iter("testcase"):
        # A file that failed to import has no classname: its name is the module.
        module = case.get("classname") or case.get("name", "")
        file = module.replace(".", "/") + ".py"
        test = f"{file}::{case.get('name', '')}"
        if case.find("failure") is not None or case.find("error") is not None:
            outcome = FAILED
        elif case.find("skipped") is not None:
            outcome = SKIPPED
        else:
            outcome = PASSED
        # A test whose teardown failed is in the file twice. The failure counts.
        if outcomes.get(test) != FAILED:
            outcomes[test] = outcome
    return outcomes


def read_browser_report(*paths: Path) -> dict[str, dict[str, str]]:
    """Read Playwright's JSON reports as one: `spec > title` to each project's outcome.

    CI's two parts leave a report each. They merge as scripts/e2e.py merges
    the reports of its groups. A test fails when it failed in any of them.
    """
    outcomes: dict[str, dict[str, str]] = {}

    def walk(suite: dict[str, Any], names: list[str]) -> None:
        for spec in suite.get("specs", []):
            by_project = outcomes.setdefault(" > ".join([*names, spec["title"]]), {})
            for test in spec.get("tests", []):
                status = test.get("status")
                # `flaky` passed on a second try. Here that is a failure.
                outcome = {"expected": PASSED, "skipped": SKIPPED}.get(status, FAILED)
                if by_project.get(test["projectName"]) != FAILED:
                    by_project[test["projectName"]] = outcome
        for group in suite.get("suites", []):
            walk(group, [*names, group["title"]])

    reports = [json.loads(path.read_text(encoding="utf-8")) for path in paths]
    for top in e2e.merge_reports(reports)["suites"]:
        walk(top, [Path(top["file"]).name])
    return outcomes


# The part of a built title that each test fills in, as the spec writes it.
_FILLED_IN = re.compile(r"\$\{[^}]*\}")


def _pytest_matches(claim: str, outcomes: Mapping[str, str]) -> dict[str, str]:
    if "::" in claim:
        return {
            test: outcome
            for test, outcome in outcomes.items()
            if test == claim or test.startswith(claim + "[")
        }
    return {test: outcome for test, outcome in outcomes.items() if test.startswith(claim + "::")}


def _browser_matches(
    claim: str, outcomes: Mapping[str, Mapping[str, str]]
) -> dict[str, Mapping[str, str]]:
    if " > " not in claim:
        return {test: found for test, found in outcomes.items() if test.startswith(claim + " > ")}
    if "${" in claim:
        # A title the spec builds in a loop. The claim is the title as the
        # spec writes it, and stands for every test built from it.
        # The part a test fills in stays inside the title: it holds no " > ".
        built = re.compile("(?:(?! > ).)+".join(map(re.escape, _FILLED_IN.split(claim))))
        return {test: found for test, found in outcomes.items() if built.fullmatch(test)}
    return {claim: outcomes[claim]} if claim in outcomes else {}


def unnamed(table: Table, browser_outcomes: Mapping[str, Mapping[str, str]]) -> list[str]:
    """Return the browser tests that ran and have no place in the table."""
    claims = [claim for row in table.rows for claim in row.browser]
    named: set[str] = set()
    for claim in [*claims, *table.outside]:
        named.update(_browser_matches(claim, browser_outcomes))
    return sorted(set(browser_outcomes) - named)


def unnamed_files(table: Table, pytest_outcomes: Mapping[str, str]) -> list[str]:
    """Return the pytest files that ran and have no place in the table."""
    named = {claim.split("::")[0] for row in table.rows for claim in row.pytest}
    ran = {test.split("::")[0] for test in pytest_outcomes}
    return sorted(ran - named - set(table.outside_files))


def judge(
    table: Table,
    pytest_outcomes: Mapping[str, str] | None,
    browser_outcomes: Mapping[str, Mapping[str, str]] | None,
) -> list[Verdict]:
    """Judge every row. `None` for a suite means it left no report."""
    verdicts = []
    for row in table.rows:
        verdict = Verdict(row.name)
        if not row.pytest and not row.browser:
            verdict.problems.append("the table names no test for this row")
        for claim in row.pytest:
            if pytest_outcomes is None:
                verdict.problems.append(f"no pytest report: {claim}")
                continue
            matches = _pytest_matches(claim, pytest_outcomes)
            if not matches:
                verdict.problems.append(f"did not run: {claim}")
            for test, outcome in matches.items():
                if outcome == PASSED:
                    verdict.pytest += 1
                else:
                    verdict.problems.append(f"{outcome}: {test}")
        for claim in row.browser:
            if browser_outcomes is None:
                verdict.problems.append(f"no browser report: {claim}")
                continue
            matches = _browser_matches(claim, browser_outcomes)
            if not matches:
                verdict.problems.append(f"did not run: {claim}")
            needed = table.projects_of(claim.split(" > ", 1)[0])
            for test, by_project in matches.items():
                for project in needed:
                    if project not in by_project:
                        verdict.problems.append(f"did not run in {project}: {test}")
                for project, outcome in by_project.items():
                    if outcome == PASSED:
                        verdict.browser += 1
                    else:
                        verdict.problems.append(f"{outcome} in {project}: {test}")
        verdicts.append(verdict)
    return verdicts


def python_is_uvs() -> bool:
    """Say whether this Python is the pinned one, and not the system's."""
    pin = (ROOT / ".python-version").read_text(encoding="utf-8").strip()
    running = ".".join(str(part) for part in sys.version_info[:3])
    return running == pin and Path(sys.base_prefix) not in (Path("/usr"), Path("/usr/local"))


def _first_line(command: list[str]) -> str:
    """Return the first line a tool prints, or `not found`."""
    try:
        done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
    except OSError:
        return "not found"
    lines = (done.stdout + done.stderr).strip().splitlines()
    return lines[0].strip() if done.returncode == 0 and lines else "not found"


def environment(reading: bool = False) -> list[str]:
    """The lines an evidence block needs (docs/TEST-PLAN.md, "Evidence").

    Given reports, the tests may have run on another machine. Then only the
    tree's pins hold for them, not this machine's Python, Node, nginx, or browser.
    """
    versions = tomllib.loads((ROOT / "versions.toml").read_text(encoding="utf-8"))
    web = {**versions["web"]["dependencies"], **versions["web"]["dev"]}
    revision = _first_line(["git", "rev-parse", "--short", "HEAD"])
    if revision == "not found":
        revision = "no git checkout here"
    place = "in" if os.environ.get(CONTAINER_MARK) else "not in"
    version = versions["project"]["version"]
    first = f"segl {version}, revision: {revision}, {place} the dev container"
    if reading:
        return [
            first,
            f"Python pin {versions['runtime']['python']},"
            f" Excalidraw {web['@excalidraw/excalidraw']}, Playwright {web['@playwright/test']}",
            "Read from reports: no test ran here",
        ]
    chromium = "not found"
    browsers = ROOT / "web" / "node_modules" / "playwright-core" / "browsers.json"
    if browsers.is_file():
        for browser in json.loads(browsers.read_text(encoding="utf-8"))["browsers"]:
            if browser["name"] == "chromium":
                chromium = browser["browserVersion"]
    if e2e.wants_container():
        where = "in the dev container"
    elif os.environ.get("PW_WS_ENDPOINT"):
        where = "through PW_WS_ENDPOINT"
    else:
        where = "run here"
    return [
        first,
        f"Python {sys.version.split()[0]} from {sys.base_prefix}"
        f" (pin {versions['runtime']['python']})",
        f"Node {_first_line(['node', '--version'])},"
        f" {_first_line(['nginx', '-v']).removeprefix('nginx version: ')}",
        f"Excalidraw {web['@excalidraw/excalidraw']}, Playwright {web['@playwright/test']},"
        f" Chromium {chromium}, {where}",
    ]


def _tally(outcomes: list[str]) -> str:
    return ", ".join(f"{outcomes.count(each)} {each}" for each in (PASSED, FAILED, SKIPPED))


def _source(status: int | None, files: Sequence[Path]) -> str:
    """Say where a suite's counts came from: its exit status in a run, or its reports."""
    if status is not None:
        return f"exit {status}"
    return "from " + ", ".join(path.name for path in files)


def _no_report(files: Sequence[Path]) -> str:
    lost = [str(path) for path in files if not path.is_file()]
    return f"no report at {', '.join(lost)}" if lost else "no report given"


def main(argv: Sequence[str] = (), run: Run = subprocess.run) -> int:
    parser = argparse.ArgumentParser(
        prog="testplan.py", description="Run the rows of docs/TEST-PLAN.md, one line for each."
    )
    parser.add_argument(
        "--pytest-report",
        type=Path,
        metavar="FILE",
        help="read pytest's JUnit report here, and run no tests",
    )
    parser.add_argument(
        "--browser-report",
        type=Path,
        action="append",
        default=[],
        metavar="FILE",
        help="read a browser report here, once for each part, and run no tests",
    )
    args = parser.parse_args(argv)
    # Given reports, the command reads them and runs nothing. It needs no
    # pytest and no build here, and judges neither suite's exit status.
    reading = args.pytest_report is not None or bool(args.browser_report)
    pytest_files: list[Path] = [args.pytest_report] if args.pytest_report is not None else []
    browser_files: list[Path] = args.browser_report
    if reading:
        pytest_exit = browser_exit = None
        table = load_table()
        pytest_outcomes = (
            read_pytest_report(args.pytest_report)
            if args.pytest_report is not None and args.pytest_report.is_file()
            else None
        )
        # A missing part could have held any test, so every browser row fails.
        browser_outcomes = (
            read_browser_report(*browser_files)
            if browser_files and all(path.is_file() for path in browser_files)
            else None
        )
    else:
        if importlib.util.find_spec("pytest") is None:
            print("testplan: this Python has no pytest. Run: uv run python scripts/testplan.py")
            return 2
        if not (ROOT / "web" / "dist" / "index.html").is_file():
            print("testplan: no web build. Run: npm --prefix web run build")
            return 2
        table = load_table()

        with tempfile.TemporaryDirectory(prefix="segl-testplan-") as work:
            junit = Path(work) / "pytest.xml"
            report = Path(work) / "browser.json"
            # Here a test through nginx fails where it would skip.
            pytest_exit = run(
                [sys.executable, "-m", "pytest", f"--junitxml={junit}"],
                cwd=ROOT,
                env={**os.environ, "SEGL_REQUIRE_NGINX": "1"},
                check=False,
            ).returncode
            # In as many groups at once as the machine has room for, with one
            # report for all of them (scripts/e2e.py).
            browser_exit = run(
                [sys.executable, "scripts/e2e.py", "--report", str(report)],
                cwd=ROOT,
                env=dict(os.environ),
                check=False,
            ).returncode
            pytest_outcomes = read_pytest_report(junit) if junit.is_file() else None
            browser_outcomes = read_browser_report(report) if report.is_file() else None

    verdicts = judge(table, pytest_outcomes, browser_outcomes)
    failed = [verdict.row for verdict in verdicts if not verdict.passed]
    lost = unnamed(table, browser_outcomes) if browser_outcomes is not None else []
    lost_files = unnamed_files(table, pytest_outcomes) if pytest_outcomes is not None else []

    print()
    print("Test plan rows (docs/TEST-PLAN.md)")
    for line in environment(reading):
        print(f"  {line}")
    if pytest_outcomes is not None:
        tally = _tally(list(pytest_outcomes.values()))
        print(f"  pytest: {tally} ({_source(pytest_exit, pytest_files)})")
    elif reading:
        print(f"  pytest: {_no_report(pytest_files)}")
    if browser_outcomes is not None:
        every = [each for found in browser_outcomes.values() for each in found.values()]
        print(f"  browser tests: {_tally(every)} ({_source(browser_exit, browser_files)})")
    elif reading:
        print(f"  browser tests: {_no_report(browser_files)}")
    print()
    for verdict in verdicts:
        word = "pass" if verdict.passed else "FAIL"
        print(f"  {verdict.row}  {word}  {verdict.pytest} pytest, {verdict.browser} browser")
        for problem in verdict.problems:
            print(f"           {problem}")
    for row, why in NOT_HERE.items():
        print(f"  {row}  -     not run here: {why}")

    suites_passed = pytest_exit == 0 and browser_exit == 0
    if os.environ.get(CONTAINER_MARK) and reading:
        # Reports from elsewhere say nothing of this container.
        print(f"  {CONTAINER_ROW}  -     not judged: no test ran here")
    elif os.environ.get(CONTAINER_MARK):
        if not failed and suites_passed and python_is_uvs():
            print(f"  {CONTAINER_ROW}  pass  the dev container ran the rows above on uv's Python")
        else:
            print(f"  {CONTAINER_ROW}  FAIL  the dev container did not pass the rows above")
            failed.append(CONTAINER_ROW)
    else:
        print(f"  {CONTAINER_ROW}  -     not judged: this is not the dev container")
    if table.outside and browser_outcomes is not None:
        apart = {
            test for claim in table.outside for test in _browser_matches(claim, browser_outcomes)
        }
        print(f"  {len(apart)} browser test(s) prove no row: [outside.browser] in the table")
    if lost:
        print("  In no row, and not under [outside.browser] (tests/testplan.toml):")
        for test in lost:
            print(f"           {test}")
        failed.append(f"{len(lost)} browser test(s) with no place in the table")
    if table.outside_files and pytest_outcomes is not None:
        print(
            f"  {len(table.outside_files)} pytest file(s) have no test in a row: [outside.pytest]"
        )
    if lost_files:
        print("  pytest files in no row, and not under [outside.pytest] (tests/testplan.toml):")
        for file in lost_files:
            print(f"           {file}")
        failed.append(f"{len(lost_files)} pytest file(s) with no place in the table")

    print()
    if failed:
        print(f"FAILED: {', '.join(failed)}")
        return 1
    if not reading and not suites_passed:
        print(
            f"Every row passed, but a suite did not: "
            f"pytest exit {pytest_exit}, browser tests exit {browser_exit}."
        )
        return 1
    print(f"All {len(verdicts)} rows passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
