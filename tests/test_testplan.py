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

"""`scripts/testplan.py`: the rows of docs/TEST-PLAN.md as one command (T-018).

The table, `tests/testplan.toml`, is held to the test plan and to the names
of the tests it cites. Every browser test must have a place in it: in a row,
or under `[outside]` with a reason. So must every pytest file. The judging is
held to made-up reports: a row passes only when every test it names ran and
passed.
"""

import contextlib
import importlib.util
import io
import json
import re
import subprocess
import sys
import tomllib
from collections import Counter
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
import suite
import testplan
from release_proc import Result
from testplan import FAILED, PASSED, SKIPPED, Row, Table

ROOT = Path(__file__).resolve().parents[1]
SPECS = ROOT / "web" / "e2e"


# The table against the repository.


def plan_rows() -> list[str]:
    text = (ROOT / "docs" / "TEST-PLAN.md").read_text(encoding="utf-8")
    return re.findall(r"^\| \*\*(T-\d{3})\*\* ", text, flags=re.MULTILINE)


def test_the_table_has_every_row_of_the_test_plan_but_the_three_it_cannot_run() -> None:
    table = testplan.load_table()
    elsewhere = {*testplan.NOT_HERE, testplan.CONTAINER_ROW}
    # The two rows of the installed .deb, and the row of the dev container.
    assert elsewhere == {"T-017", "T-018", "T-021"}
    assert [row.name for row in table.rows] == [row for row in plan_rows() if row not in elsewhere]
    assert len(plan_rows()) == 39


def test_every_row_names_a_test() -> None:
    for row in testplan.load_table().rows:
        assert row.pytest or row.browser, row.name


def test_every_pytest_test_the_table_names_exists() -> None:
    for row in testplan.load_table().rows:
        for claim in row.pytest:
            file, _, name = claim.partition("::")
            path = ROOT / file
            assert path.is_file(), f"{row.name}: no file {file}"
            assert path.parent == ROOT / "tests", f"{row.name}: {file} is not in tests/"
            text = path.read_text(encoding="utf-8")
            wanted = rf"^(async )?def {re.escape(name)}\(" if name else r"^(async )?def test_"
            assert re.search(wanted, text, flags=re.MULTILINE), f"{row.name}: no test {claim}"


def test_every_browser_test_the_table_names_exists() -> None:
    table = testplan.load_table()
    claims = [(row.name, claim) for row in table.rows for claim in row.browser]
    claims += [("[outside.browser]", claim) for claim in table.outside]
    for where, claim in claims:
        spec, *titles = claim.split(" > ")
        path = SPECS / spec
        assert path.is_file(), f"{where}: no spec {spec}"
        text = path.read_text(encoding="utf-8")
        for title in titles:
            quoted = [f"({quote}{title}{quote}," for quote in "'\"`"]
            assert any(each in text for each in quoted), f"{where}: {spec} has no {title!r}"


# A browser test as a spec declares it: `test('title',`, in any of the three quotes.
DECLARED = re.compile(
    r"(?<![\w.$])test(?:\.(?:only|skip|fixme|fail|slow))*\(\s*(['\"`])((?:\\.|(?!\1).)*)\1\s*,",
    flags=re.DOTALL,
)
# Every `test(` call declares a test, and each must be one that DECLARED reads.
CALLED = re.compile(r"(?<![\w.$])test\(")
# The files Playwright takes as tests: its default `testMatch`.
SPEC_NAME = re.compile(r".+\.(spec|test)\.[cm]?[jt]sx?")


def lost_tests(table: Table, specs: Path) -> list[str]:
    """Return the tests the specs declare that have no place in the table."""
    claims = {claim for row in table.rows for claim in row.browser} | set(table.outside)
    lost = []
    # The guard reads what it knows. Any other form fails here, in words.
    found = sorted(each for each in specs.rglob("*") if SPEC_NAME.fullmatch(each.name))
    assert found == sorted(specs.glob("*.spec.ts")), "a spec that is not web/e2e/*.spec.ts"
    for path in found:
        text = path.read_text(encoding="utf-8")
        read = list(DECLARED.finditer(text))
        starts = {each.start() for each in read}
        unread = [each.start() for each in CALLED.finditer(text) if each.start() not in starts]
        assert not unread, f"{path.name}: a test whose title is not written out"
        declared = Counter(each.group(2) for each in read)
        assert declared, f"{path.name}: no test found, so the pattern above is out of date"
        if path.name in claims:
            continue
        # A claim ends with the test's own title. Two groups of a spec may
        # each hold a test of one title, so the titles are counted.
        named = Counter(
            claim.split(" > ")[-1] for claim in claims if claim.startswith(f"{path.name} > ")
        )
        lost += [
            f"{path.name} > {title}" for title, count in declared.items() if named[title] < count
        ]
    return lost


def test_every_browser_test_has_a_place_in_the_table() -> None:
    """A new browser test fails here until a row names it, or `[outside]` says why none does."""
    lost = lost_tests(testplan.load_table(), SPECS)
    assert not lost, (
        "in no row, and not under [outside.browser] in tests/testplan.toml:\n" + "\n".join(lost)
    )


def test_a_test_no_row_names_is_found_in_a_made_up_spec(tmp_path: Path) -> None:
    (tmp_path / "a.spec.ts").write_text(
        "test('draws', async () => {});\n"
        "test.describe('one group', () => {\n\ttest('turns', async () => {});\n});\n"
        "test.describe('another group', () => {\n\ttest('turns', async () => {});\n});\n"
        "for (const size of [1, 2]) {\n\ttest(`fits a page ${size} wide`, async () => {});\n}\n"
        'test(\n\t"is written over two lines",\n\tasync () => {}\n);\n',
        encoding="utf-8",
    )
    (tmp_path / "whole.spec.ts").write_text("test('restarts', async () => {});\n", encoding="utf-8")
    rows = (
        Row("T-001", browser=("a.spec.ts > draws", "a.spec.ts > one group > turns")),
        Row("T-002", browser=("whole.spec.ts",)),
    )
    assert lost_tests(Table(rows, PROJECTS), tmp_path) == [
        "a.spec.ts > turns",
        "a.spec.ts > fits a page ${size} wide",
        "a.spec.ts > is written over two lines",
    ]
    outside = {
        "a.spec.ts > another group > turns": "why",
        "a.spec.ts > fits a page ${size} wide": "why",
        "a.spec.ts > is written over two lines": "why",
    }
    assert lost_tests(Table(rows, PROJECTS, outside), tmp_path) == []


@pytest.mark.parametrize(
    ("name", "text", "said"),
    [
        ("b.spec.ts", "const title = 'draws';\ntest(title, async () => {});\n", "not written out"),
        ("b.spec.ts", "test('a ' + 'b', async () => {});\n", "not written out"),
        ("b.spec.ts", "const each = 1;\n", "no test found"),
        ("b.test.ts", "test('draws', async () => {});\n", r"not web/e2e/\*\.spec\.ts"),
        ("sub/b.spec.ts", "test('draws', async () => {});\n", r"not web/e2e/\*\.spec\.ts"),
    ],
)
def test_a_form_the_guard_cannot_read_fails_it_in_words(
    name: str, text: str, said: str, tmp_path: Path
) -> None:
    (tmp_path / name).parent.mkdir(exist_ok=True)
    (tmp_path / name).write_text(text, encoding="utf-8")
    with pytest.raises(AssertionError, match=said):
        lost_tests(Table((Row("T-001", browser=("b.spec.ts",)),), PROJECTS), tmp_path)


def test_a_test_set_outside_has_a_reason_and_is_in_no_row() -> None:
    table = testplan.load_table()
    in_rows = {claim for row in table.rows for claim in row.browser}
    for claim, reason in table.outside.items():
        spec = claim.split(" > ")[0]
        assert claim != spec, f"[outside.browser] names a whole spec: {claim}"
        assert in_rows.isdisjoint({claim, spec}), f"[outside.browser] and a row both name {claim}"
        assert isinstance(reason, str) and len(reason.split()) >= 3, (
            f"[outside.browser]: no reason for {claim}"
        )


# The folders pytest collects from, and the file names it takes as tests.
TEST_FOLDERS = ("tests", "tools")
TEST_FILES = ("test_*.py", "*_test.py")


def pytest_files(root: Path) -> set[str]:
    """Return the files under `root` that pytest takes as tests."""
    return {
        path.relative_to(root).as_posix()
        for folder in TEST_FOLDERS
        for pattern in TEST_FILES
        for path in (root / folder).rglob(pattern)
    }


def lost_files(table: Table, root: Path) -> list[str]:
    """Return the pytest files under `root` that have no place in the table."""
    named = {claim.split("::")[0] for row in table.rows for claim in row.pytest}
    return sorted(pytest_files(root) - named - set(table.outside_files))


def test_every_pytest_file_has_a_place_in_the_table(pytestconfig: pytest.Config) -> None:
    """A new pytest file fails here until a row or `[outside.pytest]` names it."""
    # The folders and the file names this guard reads are the ones pytest is running with.
    assert pytestconfig.getini("testpaths") == list(TEST_FOLDERS)
    assert pytestconfig.getini("python_files") == list(TEST_FILES)
    lost = lost_files(testplan.load_table(), ROOT)
    assert not lost, (
        "in no row, and not under [outside.pytest] in tests/testplan.toml:\n" + "\n".join(lost)
    )


def test_no_pytest_file_holds_a_test_class() -> None:
    """scripts/testplan.py reads a JUnit classname as a file. A class would read as a folder."""
    for file in sorted(pytest_files(ROOT)):
        text = (ROOT / file).read_text(encoding="utf-8")
        assert not re.search(r"^[ \t]*class Test", text, flags=re.MULTILINE), (
            f"{file}: a test class"
        )


def test_outside_holds_its_two_tables_and_nothing_else() -> None:
    doc = tomllib.loads(testplan.TABLE.read_text(encoding="utf-8"))
    assert set(doc["outside"]) == {"browser", "pytest"}, (
        "[outside]: only [outside.browser] and [outside.pytest]"
    )


def test_a_pytest_file_no_row_names_is_found_in_a_made_up_tree(tmp_path: Path) -> None:
    for name in (
        "tests/test_a.py",
        "tests/test_b.py",
        "tests/test_new.py",
        "tests/deep/test_under.py",
        "tests/late_test.py",
        "tests/harness.py",
        "tools/kit/test_kit.py",
        "scripts/test_elsewhere.py",
    ):
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text("", encoding="utf-8")
    rows = (Row("T-001", pytest=("tests/test_a.py::test_one", "tests/test_b.py")),)
    assert lost_files(Table(rows, PROJECTS), tmp_path) == [
        "tests/deep/test_under.py",
        "tests/late_test.py",
        "tests/test_new.py",
        "tools/kit/test_kit.py",
    ]
    held = dict.fromkeys(
        ("tests/deep/test_under.py", "tests/late_test.py", "tools/kit/test_kit.py"), "why"
    )
    assert lost_files(Table(rows, PROJECTS, {}, held), tmp_path) == ["tests/test_new.py"]


def test_a_file_set_outside_exists_says_what_it_holds_and_is_in_no_row() -> None:
    table = testplan.load_table()
    named = {claim.split("::")[0] for row in table.rows for claim in row.pytest}
    for file, holds in table.outside_files.items():
        assert file in pytest_files(ROOT), f"[outside.pytest]: {file} is no pytest file"
        assert file not in named, f"[outside.pytest] and a row both name {file}"
        assert isinstance(holds, str) and len(holds.split()) >= 3, (
            f"[outside.pytest]: {file} says nothing"
        )


def test_the_projects_of_the_table_are_those_of_the_playwright_config() -> None:
    table = testplan.load_table()
    config = (ROOT / "web" / "playwright.config.ts").read_text(encoding="utf-8")
    named = {project for projects in table.projects.values() for project in projects}
    for project in named:
        assert f"'{project}'" in config, project
    assert table.projects_of("collab.spec.ts") == ("direct", "root", "board")
    assert table.projects_of("access.spec.ts") == ("access-direct", "access-root", "access-board")
    # The specs the config keeps apart are the ones the table gives projects of their own.
    apart = set(re.findall(r"'(\w+\.spec\.ts)'", config))
    assert apart == set(table.projects) - {"default"}


# The reports.


JUNIT = """<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="pytest" tests="8">
<testcase classname="tests.test_room" name="test_one" time="0.1" />
<testcase classname="tests.test_room" name="test_cases[a-b]" time="0.1" />
<testcase classname="tests.test_room" name="test_cases[c]" time="0.1">
  <failure message="boom">trace</failure></testcase>
<testcase classname="tests.test_mount" name="test_through_nginx" time="0.0">
  <skipped type="pytest.skip" message="nginx is not installed">why</skipped></testcase>
<testcase classname="tests.test_mount" name="test_teardown" time="0.1" />
<testcase classname="tests.test_mount" name="test_teardown" time="0.0">
  <error message="failed on teardown">trace</error></testcase>
<testcase classname="tests.test_mount" name="test_setup" time="0.0">
  <error message="failed on setup">trace</error></testcase>
<testcase classname="tests.test_mount" name="test_setup" time="0.1" />
</testsuite></testsuites>
"""


def test_a_pytest_report_is_read_by_file_and_test(tmp_path: Path) -> None:
    path = tmp_path / "pytest.xml"
    path.write_text(JUNIT, encoding="utf-8")
    assert testplan.read_pytest_report(path) == {
        "tests/test_room.py::test_one": PASSED,
        "tests/test_room.py::test_cases[a-b]": PASSED,
        "tests/test_room.py::test_cases[c]": FAILED,
        "tests/test_mount.py::test_through_nginx": SKIPPED,
        # In the file twice, and failed once: failed, whichever comes first.
        "tests/test_mount.py::test_teardown": FAILED,
        "tests/test_mount.py::test_setup": FAILED,
    }


def browser_test(project: str, status: str) -> dict[str, Any]:
    return {"projectName": project, "status": status, "results": []}


def browser_report() -> dict[str, Any]:
    return {
        "suites": [
            {
                "title": "collab.spec.ts",
                "file": "collab.spec.ts",
                "specs": [
                    {
                        "title": "a rectangle appears",
                        "tests": [
                            browser_test("direct", "expected"),
                            browser_test("root", "expected"),
                            browser_test("board", "unexpected"),
                        ],
                    },
                    {"title": "a retried test", "tests": [browser_test("direct", "flaky")]},
                    {
                        "title": "a repeated test",
                        "tests": [
                            browser_test("direct", "unexpected"),
                            browser_test("direct", "expected"),
                            browser_test("root", "expected"),
                            browser_test("root", "unexpected"),
                        ],
                    },
                ],
                "suites": [
                    {
                        "title": "a new visitor",
                        "file": "collab.spec.ts",
                        "specs": [
                            {"title": "gets a label", "tests": [browser_test("direct", "skipped")]}
                        ],
                    }
                ],
            }
        ]
    }


def test_a_browser_report_is_read_by_spec_title_and_project(tmp_path: Path) -> None:
    path = tmp_path / "browser.json"
    path.write_text(json.dumps(browser_report()), encoding="utf-8")
    assert testplan.read_browser_report(path) == {
        "collab.spec.ts > a rectangle appears": {"direct": PASSED, "root": PASSED, "board": FAILED},
        "collab.spec.ts > a retried test": {"direct": FAILED},
        "collab.spec.ts > a repeated test": {"direct": FAILED, "root": FAILED},
        "collab.spec.ts > a new visitor > gets a label": {"direct": SKIPPED},
    }


# The judging.


PROJECTS = {"default": ("direct", "board"), "own.spec.ts": ("restart",)}
EVERYWHERE = {"direct": PASSED, "board": PASSED}


def judge_one(
    row: Row,
    pytest_outcomes: dict[str, str] | None,
    browser_outcomes: dict[str, dict[str, str]] | None,
) -> testplan.Verdict:
    (verdict,) = testplan.judge(Table((row,), PROJECTS), pytest_outcomes, browser_outcomes)
    return verdict


def test_a_row_passes_when_every_test_it_names_passed() -> None:
    row = Row(
        "T-001",
        pytest=("tests/test_a.py::test_one", "tests/test_b.py"),
        browser=("a.spec.ts > draws", "own.spec.ts"),
    )
    verdict = judge_one(
        row,
        {
            "tests/test_a.py::test_one": PASSED,
            "tests/test_a.py::test_one_more": FAILED,
            "tests/test_b.py::test_x": PASSED,
            "tests/test_b.py::test_y[1]": PASSED,
        },
        {
            "a.spec.ts > draws": dict(EVERYWHERE),
            "a.spec.ts > draws twice": {"direct": FAILED, "board": FAILED},
            "own.spec.ts > restarts": {"restart": PASSED},
            "own.spec.ts > group > restarts again": {"restart": PASSED},
        },
    )
    assert verdict.passed
    assert verdict.problems == []
    # Three pytest tests, and four runs of browser tests: two mounts, and two tests.
    assert (verdict.pytest, verdict.browser) == (3, 4)


@pytest.mark.parametrize("outcome", [FAILED, SKIPPED])
def test_a_pytest_test_that_failed_or_was_skipped_fails_its_row(outcome: str) -> None:
    row = Row("T-002", pytest=("tests/test_a.py::test_one",))
    verdict = judge_one(row, {"tests/test_a.py::test_one": outcome}, {})
    assert not verdict.passed
    assert verdict.problems == [f"{outcome}: tests/test_a.py::test_one"]


def test_one_failed_case_of_a_parametrized_test_fails_its_row() -> None:
    row = Row("T-002", pytest=("tests/test_a.py::test_cases",))
    verdict = judge_one(
        row,
        {
            "tests/test_a.py::test_cases[a]": PASSED,
            "tests/test_a.py::test_cases[b]": FAILED,
            # Another test, whose name only starts the same.
            "tests/test_a.py::test_cases_more": FAILED,
        },
        {},
    )
    assert verdict.problems == ["failed: tests/test_a.py::test_cases[b]"]
    assert verdict.pytest == 1


def test_a_named_test_that_did_not_run_fails_its_row() -> None:
    row = Row(
        "T-003",
        pytest=("tests/test_a.py::test_gone", "tests/test_none.py"),
        browser=("a.spec.ts > gone", "none.spec.ts"),
    )
    verdict = judge_one(row, {"tests/test_a.py::test_other": PASSED}, {"a.spec.ts > other": {}})
    assert verdict.problems == [
        "did not run: tests/test_a.py::test_gone",
        "did not run: tests/test_none.py",
        "did not run: a.spec.ts > gone",
        "did not run: none.spec.ts",
    ]


def test_a_file_is_not_taken_for_another_whose_name_starts_the_same() -> None:
    row = Row("T-003", pytest=("tests/test_a.py",), browser=("a.spec.ts",))
    verdict = judge_one(
        row, {"tests/test_a.py.py::test_x": PASSED}, {"a.spec.ts.ts > x": dict(EVERYWHERE)}
    )
    assert verdict.problems == ["did not run: tests/test_a.py", "did not run: a.spec.ts"]


@pytest.mark.parametrize("outcome", [FAILED, SKIPPED])
def test_a_browser_test_that_failed_or_was_skipped_in_one_project_fails_its_row(
    outcome: str,
) -> None:
    row = Row("T-013", browser=("a.spec.ts > draws",))
    verdict = judge_one(row, {}, {"a.spec.ts > draws": {"direct": PASSED, "board": outcome}})
    assert verdict.problems == [f"{outcome} in board: a.spec.ts > draws"]
    assert verdict.browser == 1


def test_a_title_built_in_a_loop_stands_for_every_test_built_from_it() -> None:
    row = Row("T-013", browser=("a.spec.ts > ${path} goes to (slot) 1?",))
    outcomes = {
        "a.spec.ts > s/0 goes to (slot) 1?": dict(EVERYWHERE),
        "a.spec.ts > s/abc goes to (slot) 1?": dict(EVERYWHERE),
        # Other tests, whose titles only look alike.
        "a.spec.ts > s/0 goes to (slot) 1? Yes": {"direct": FAILED, "board": FAILED},
        "a.spec.ts >  goes to (slot) 1?": {"direct": FAILED, "board": FAILED},
        "a.spec.ts > s/0 goes to slot 1": {"direct": FAILED, "board": FAILED},
        "a.spec.ts > group > s/0 goes to (slot) 1?": {"direct": FAILED, "board": FAILED},
        "b.spec.ts > s/0 goes to (slot) 1?": {"direct": FAILED, "board": FAILED},
    }
    verdict = judge_one(row, {}, outcomes)
    assert verdict.problems == []
    assert verdict.browser == 4

    outcomes["a.spec.ts > s/abc goes to (slot) 1?"] = {"direct": PASSED}
    assert judge_one(row, {}, outcomes).problems == [
        "did not run in board: a.spec.ts > s/abc goes to (slot) 1?"
    ]
    assert judge_one(row, {}, {"a.spec.ts > other": dict(EVERYWHERE)}).problems == [
        "did not run: a.spec.ts > ${path} goes to (slot) 1?"
    ]


def test_a_browser_test_with_no_place_in_the_table_is_found() -> None:
    rows = (Row("T-001", browser=("a.spec.ts > draws", "own.spec.ts", "a.spec.ts > ${n} wide")),)
    outside = {"a.spec.ts > group > holds a file": "It holds a data file, and proves no row."}
    outcomes = {
        "a.spec.ts > draws": dict(EVERYWHERE),
        "a.spec.ts > 390 wide": dict(EVERYWHERE),
        "a.spec.ts > group > holds a file": dict(EVERYWHERE),
        "own.spec.ts > group > restarts": {"restart": PASSED},
        "a.spec.ts > draws twice": dict(EVERYWHERE),
        "new.spec.ts > is new": dict(EVERYWHERE),
    }
    table = Table(rows, PROJECTS, outside)
    assert testplan.unnamed(table, outcomes) == ["a.spec.ts > draws twice", "new.spec.ts > is new"]
    assert testplan.unnamed(Table(rows, PROJECTS), outcomes) == [
        "a.spec.ts > draws twice",
        "a.spec.ts > group > holds a file",
        "new.spec.ts > is new",
    ]


def test_a_pytest_file_with_no_place_in_the_table_is_found() -> None:
    rows = (Row("T-001", pytest=("tests/test_a.py::test_one", "tests/test_b.py")),)
    outcomes = {
        "tests/test_a.py::test_one": PASSED,
        "tests/test_a.py::test_other": PASSED,
        "tests/test_b.py::test_x[1]": PASSED,
        "tests/test_tool.py::test_y": PASSED,
        "tests/test_new.py::test_z": FAILED,
        "tools/kit/test_kit.py::test_k": PASSED,
    }
    held = {"tests/test_tool.py": "Tooling: it holds a script."}
    assert testplan.unnamed_files(Table(rows, PROJECTS, {}, held), outcomes) == [
        "tests/test_new.py",
        "tools/kit/test_kit.py",
    ]
    assert testplan.unnamed_files(Table(rows, PROJECTS), outcomes) == [
        "tests/test_new.py",
        "tests/test_tool.py",
        "tools/kit/test_kit.py",
    ]


def test_a_browser_test_that_missed_one_of_its_projects_fails_its_row() -> None:
    row = Row("T-013", browser=("a.spec.ts > draws", "own.spec.ts > restarts"))
    verdict = judge_one(
        row,
        {},
        {"a.spec.ts > draws": {"direct": PASSED}, "own.spec.ts > restarts": {"direct": PASSED}},
    )
    assert verdict.problems == [
        "did not run in board: a.spec.ts > draws",
        "did not run in restart: own.spec.ts > restarts",
    ]


def test_a_file_that_failed_to_import_is_read_by_its_module_name(tmp_path: Path) -> None:
    path = tmp_path / "pytest.xml"
    path.write_text(
        '<testsuites><testsuite name="pytest">'
        '<testcase classname="" name="tests.test_broken" time="0.0">'
        '<error message="collection failure">trace</error></testcase>'
        "</testsuite></testsuites>",
        encoding="utf-8",
    )
    assert testplan.read_pytest_report(path) == {"tests/test_broken.py::tests.test_broken": FAILED}


def test_a_suite_that_left_no_report_fails_the_rows_that_need_it() -> None:
    table = Table(
        (
            Row("T-001", pytest=("tests/test_a.py",), browser=("a.spec.ts",)),
            Row("T-020", pytest=("tests/test_a.py",)),
        ),
        PROJECTS,
    )
    both, server_only = testplan.judge(table, {"tests/test_a.py::test_x": PASSED}, None)
    assert both.problems == ["no browser report: a.spec.ts"]
    assert server_only.passed
    both, server_only = testplan.judge(table, None, {"a.spec.ts > x": dict(EVERYWHERE)})
    assert both.problems == ["no pytest report: tests/test_a.py"]
    assert server_only.problems == ["no pytest report: tests/test_a.py"]


def test_a_row_without_tests_does_not_pass() -> None:
    assert judge_one(Row("T-099"), {}, {}).problems == ["the table names no test for this row"]


# The command, with stand-ins for the two suites.


def passing_reports() -> tuple[dict[str, str], dict[str, dict[str, str]]]:
    """Reports in which every test the real table names ran and passed."""
    table = testplan.load_table()
    server: dict[str, str] = {}
    browser: dict[str, dict[str, str]] = {}
    for row in table.rows:
        for claim in row.pytest:
            server[claim if "::" in claim else f"{claim}::test_all"] = PASSED
        for claim in row.browser:
            spec = claim.split(" > ", 1)[0]
            test = claim if " > " in claim else f"{claim} > all"
            browser[test] = dict.fromkeys(table.projects_of(spec), PASSED)
    return server, browser


class Suites:
    """Stands in for `subprocess.run`: writes the reports the two suites would."""

    def __init__(
        self,
        server: dict[str, str] | None,
        browser: dict[str, dict[str, str]] | None,
        exits: tuple[int, int] = (0, 0),
    ) -> None:
        self.server, self.browser, self.exits = server, browser, exits
        self.commands: list[list[str]] = []
        self.environments: list[dict[str, str]] = []
        self.folders: list[Path] = []

    def __call__(self, command: list[str], **options: Any) -> subprocess.CompletedProcess[str]:
        self.commands.append(command)
        self.environments.append(options["env"])
        self.folders.append(options["cwd"])
        if "pytest" in command:
            (path,) = (arg.split("=", 1)[1] for arg in command if arg.startswith("--junitxml="))
            if self.server is not None:
                Path(path).write_text(self.junit(), encoding="utf-8")
            return subprocess.CompletedProcess(command, self.exits[0])
        if self.browser is not None:
            report = Path(command[command.index("--report") + 1])
            report.write_text(json.dumps(self.report()), encoding="utf-8")
        return subprocess.CompletedProcess(command, self.exits[1])

    def junit(self) -> str:
        assert self.server is not None
        cases = []
        for test, outcome in self.server.items():
            file, name = test.split("::")
            classname = file.removesuffix(".py").replace("/", ".")
            inner = {PASSED: "", FAILED: "<failure/>", SKIPPED: "<skipped/>"}[outcome]
            cases.append(f'<testcase classname="{classname}" name="{name}">{inner}</testcase>')
        return f"<testsuites><testsuite>{''.join(cases)}</testsuite></testsuites>"

    def report(self) -> dict[str, Any]:
        assert self.browser is not None
        status = {PASSED: "expected", FAILED: "unexpected", SKIPPED: "skipped"}
        suites = []
        for test, by_project in self.browser.items():
            spec, *groups, title = test.split(" > ")
            tests = [browser_test(project, status[each]) for project, each in by_project.items()]
            node: dict[str, Any] = {"specs": [{"title": title, "tests": tests}]}
            for group in reversed(groups):
                node = {"suites": [{"title": group, **node}]}
            suites.append({"title": spec, "file": spec, **node})
        return {"suites": suites}


@pytest.fixture
def built(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """A repository root that has a web build, and is not the dev container."""
    for name in ("tests", "versions.toml", ".python-version"):
        (tmp_path / name).symlink_to(ROOT / name)
    (tmp_path / "web" / "dist").mkdir(parents=True)
    (tmp_path / "web" / "dist" / "index.html").write_text("<!doctype html>", encoding="utf-8")
    monkeypatch.setattr(testplan, "ROOT", tmp_path)
    monkeypatch.setattr(testplan, "TABLE", tmp_path / "tests" / "testplan.toml")
    monkeypatch.delenv(testplan.CONTAINER_MARK, raising=False)
    # CI and the dev container set this. The command has to set it itself.
    monkeypatch.delenv("SEGL_REQUIRE_NGINX", raising=False)
    return tmp_path


def run_main(suites: Suites, capsys: pytest.CaptureFixture[str]) -> tuple[int, str]:
    status = testplan.main(run=suites)
    return status, capsys.readouterr().out


def test_the_command_passes_when_every_row_did(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    suites = Suites(*passing_reports())
    status, out = run_main(suites, capsys)
    assert status == 0, out
    assert "All 36 rows passed." in out
    for row in testplan.load_table().rows:
        assert re.search(rf"^  {row.name}  pass  \d+ pytest, \d+ browser$", out, flags=re.MULTILINE)
    assert "T-017  -     not run here: the .deb: deploy/debian/package-test.sh" in out
    assert "T-021  -     not run here: segl update: deploy/debian/package-test.sh" in out
    assert "T-018  -     not judged: this is not the dev container" in out
    held = len(testplan.load_table().outside_files)
    assert f"  {held} pytest file(s) have no test in a row: [outside.pytest]\n" in out
    assert "  0 browser test(s) prove no row: [outside.browser] in the table\n" in out
    assert "FAIL" not in out

    # It ran pytest whole, and then the browser tests whole, each once, from the root.
    assert suites.folders == [built, built]
    server, browser = suites.commands
    assert server[1:3] == ["-m", "pytest"] and len(server) == 4
    assert browser[:3] == [sys.executable, "scripts/e2e.py", "--report"]
    assert len(browser) == 4
    # A test through nginx fails here where it would skip.
    assert suites.environments[0]["SEGL_REQUIRE_NGINX"] == "1"


def test_the_command_fails_and_names_the_row_when_one_test_failed(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    test = "collab.spec.ts > both browsers draw at the same time, and both elements remain"
    browser[test]["board"] = FAILED
    status, out = run_main(Suites(server, browser, exits=(0, 1)), capsys)
    assert status == 1
    assert "  T-002  FAIL  1 pytest, 17 browser\n" in out
    assert f"failed in board: {test}" in out
    assert out.rstrip().endswith("FAILED: T-002")
    assert "  T-001  pass" in out


def test_the_command_fails_when_a_named_test_was_skipped(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    server["tests/test_mount.py::test_all"] = SKIPPED
    # pytest calls a run with skips a pass.
    status, out = run_main(Suites(server, browser), capsys)
    assert status == 1
    assert "skipped: tests/test_mount.py::test_all" in out
    assert out.rstrip().endswith("FAILED: T-013")


def test_the_command_fails_when_a_browser_test_has_no_place_in_the_table(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    browser["collab.spec.ts > a test that nobody listed"] = {"direct": PASSED}
    status, out = run_main(Suites(server, browser), capsys)
    assert status == 1
    assert "  In no row, and not under [outside.browser] (tests/testplan.toml):\n" in out
    assert "           collab.spec.ts > a test that nobody listed\n" in out
    assert out.rstrip().endswith("FAILED: 1 browser test(s) with no place in the table")
    # Every row still passed.
    assert not re.search(r"^  T-\d{3}  FAIL", out, flags=re.MULTILINE)


def test_the_command_fails_when_a_pytest_file_has_no_place_in_the_table(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    server["tests/test_nobody_listed.py::test_one"] = PASSED
    status, out = run_main(Suites(server, browser), capsys)
    assert status == 1
    assert (
        "  pytest files in no row, and not under [outside.pytest] (tests/testplan.toml):\n" in out
    )
    assert "           tests/test_nobody_listed.py\n" in out
    assert out.rstrip().endswith("FAILED: 1 pytest file(s) with no place in the table")
    assert not re.search(r"^  T-\d{3}  FAIL", out, flags=re.MULTILINE)


@pytest.mark.parametrize("exits", [(1, 0), (0, 1)])
def test_the_command_fails_when_a_suite_failed_outside_the_rows(
    exits: tuple[int, int], built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    status, out = run_main(Suites(*passing_reports(), exits=exits), capsys)
    assert status == 1
    said = f"pytest exit {exits[0]}, browser tests exit {exits[1]}."
    assert f"Every row passed, but a suite did not: {said}" in out
    assert "All 27 rows passed." not in out


def test_the_command_fails_every_browser_row_when_the_browser_tests_left_no_report(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, _ = passing_reports()
    status, out = run_main(Suites(server, None, exits=(0, 1)), capsys)
    assert status == 1
    assert "no browser report: origin.spec.ts" in out
    # T-020 is pytest alone, and stands.
    assert "  T-020  pass" in out
    assert "T-020" not in out.rstrip().splitlines()[-1]


def test_in_the_dev_container_the_command_judges_t018(
    built: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv(testplan.CONTAINER_MARK, "1")
    monkeypatch.setattr(testplan, "python_is_uvs", lambda: True)
    status, out = run_main(Suites(*passing_reports()), capsys)
    assert status == 0, out
    assert "  T-018  pass  the dev container ran the rows above on uv's Python" in out

    # On the system's Python the rows may pass, and T-018 does not.
    monkeypatch.setattr(testplan, "python_is_uvs", lambda: False)
    status, out = run_main(Suites(*passing_reports()), capsys)
    assert status == 1
    assert "  T-018  FAIL" in out
    assert out.rstrip().endswith("FAILED: T-018")

    # A failed row fails T-018 with it.
    monkeypatch.setattr(testplan, "python_is_uvs", lambda: True)
    server, browser = passing_reports()
    server["tests/test_networks.py::test_all"] = FAILED
    status, out = run_main(Suites(server, browser, exits=(1, 0)), capsys)
    assert status == 1
    assert out.rstrip().endswith("FAILED: T-020, T-018")


def test_the_command_stops_without_a_web_build(
    built: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (built / "web" / "dist" / "index.html").unlink()
    suites = Suites(*passing_reports())
    status, out = run_main(suites, capsys)
    assert status == 2
    assert out == "testplan: no web build. Run: npm --prefix web run build\n"
    assert suites.commands == []


# The command given reports, as CI's testplan job runs it.


def refuse(command: list[str], **options: Any) -> subprocess.CompletedProcess[str]:
    """Stands in for `subprocess.run` where the command must run nothing."""
    raise AssertionError(f"ran {command}")


@pytest.fixture
def reports(built: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A folder for reports, beside a root with no web build, on a Python with no pytest."""
    (built / "web" / "dist" / "index.html").unlink()
    find_spec = importlib.util.find_spec
    monkeypatch.setattr(
        importlib.util,
        "find_spec",
        lambda name, *rest: None if name == "pytest" else find_spec(name, *rest),
    )
    folder = built / "reports"
    folder.mkdir()
    return folder


def in_two_parts(
    browser: dict[str, dict[str, str]],
) -> list[dict[str, dict[str, str]]]:
    """Split the browser outcomes as CI's parts do: one test's projects may fall in both."""
    parts: list[dict[str, dict[str, str]]] = [{}, {}]
    for index, (test, by_project) in enumerate(browser.items()):
        for number, (project, outcome) in enumerate(by_project.items()):
            parts[(index + number) % 2].setdefault(test, {})[project] = outcome
    return parts


def write_reports(
    folder: Path, server: dict[str, str], parts: list[dict[str, dict[str, str]]]
) -> list[str]:
    """Write the reports CI's jobs keep. Return the options that name them."""
    (folder / "pytest.xml").write_text(Suites(server, None).junit(), encoding="utf-8")
    options = ["--pytest-report", str(folder / "pytest.xml")]
    for number, part in enumerate(parts, start=1):
        path = folder / f"browser-{number}.json"
        path.write_text(json.dumps(Suites(None, part).report()), encoding="utf-8")
        options += ["--browser-report", str(path)]
    return options


def test_given_reports_the_command_merges_the_parts_judges_every_row_and_runs_nothing(
    reports: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    parts = in_two_parts(browser)
    # Some test has its projects in both parts.
    assert set(parts[0]) & set(parts[1])

    status = testplan.main(write_reports(reports, server, parts), run=refuse)

    out = capsys.readouterr().out
    assert status == 0, out
    assert "All 36 rows passed." in out
    for row in testplan.load_table().rows:
        assert re.search(rf"^  {row.name}  pass  \d+ pytest, \d+ browser$", out, flags=re.MULTILINE)
    pins = r"^  Python pin [\d.]+, Excalidraw \S+, Playwright \S+$"
    assert re.search(pins, out, flags=re.MULTILINE)
    assert "  Read from reports: no test ran here\n" in out
    assert f"  pytest: {len(server)} passed, 0 failed, 0 skipped (from pytest.xml)\n" in out
    runs = sum(len(found) for found in browser.values())
    assert (
        f"  browser tests: {runs} passed, 0 failed, 0 skipped"
        " (from browser-1.json, browser-2.json)\n"
    ) in out
    assert "T-017  -     not run here: the .deb: deploy/debian/package-test.sh" in out
    assert "T-021  -     not run here: segl update: deploy/debian/package-test.sh" in out
    assert "T-018  -     not judged: this is not the dev container" in out
    assert "FAIL" not in out


@pytest.mark.parametrize("first", [FAILED, PASSED])
def test_given_reports_a_test_that_failed_in_either_part_fails_its_row(
    first: str, reports: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    test = "collab.spec.ts > both browsers draw at the same time, and both elements remain"
    second = PASSED if first == FAILED else FAILED
    # Each part ran the test in board: one passed, and the other failed.
    parts = [
        {**browser, test: {"direct": PASSED, "root": PASSED, "board": first}},
        {test: {"board": second}},
    ]

    status = testplan.main(write_reports(reports, server, parts), run=refuse)

    out = capsys.readouterr().out
    assert status == 1
    assert "  T-002  FAIL  1 pytest, 17 browser\n" in out
    assert f"failed in board: {test}" in out
    assert out.rstrip().endswith("FAILED: T-002")


@pytest.mark.parametrize("gone", ["pytest.xml", "browser-2.json"])
def test_given_reports_one_that_is_missing_fails_every_row_that_needs_it(
    gone: str, reports: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    options = write_reports(reports, server, in_two_parts(browser))
    (reports / gone).unlink()

    status = testplan.main(options, run=refuse)

    out = capsys.readouterr().out
    assert status == 1
    assert f"no report at {reports / gone}\n" in out
    suite = "pytest" if gone == "pytest.xml" else "browser"
    needing = {row.name for row in testplan.load_table().rows if getattr(row, suite)}
    assert set(re.findall(r"^  (T-\d+)  FAIL ", out, flags=re.MULTILINE)) == needing
    if gone == "pytest.xml":
        # T-004 names browser tests alone, and stands.
        assert "  T-004  pass" in out
        assert "  T-020  FAIL  0 pytest, 0 browser\n" in out
        assert "no pytest report: tests/test_networks.py" in out
    else:
        # T-020 names pytest tests alone, and stands. Part 1's report alone counts for nothing.
        assert "  T-020  pass" in out
        assert "  T-004  FAIL  0 pytest, 0 browser\n" in out
        assert "no browser report: origin.spec.ts" in out


def test_given_reports_a_test_and_a_file_with_no_place_fail_the_command(
    reports: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server, browser = passing_reports()
    server["tests/test_nobody_listed.py::test_one"] = PASSED
    parts = [browser, {"collab.spec.ts > a test that nobody listed": {"direct": PASSED}}]

    status = testplan.main(write_reports(reports, server, parts), run=refuse)

    out = capsys.readouterr().out
    assert status == 1
    assert "           collab.spec.ts > a test that nobody listed\n" in out
    assert "           tests/test_nobody_listed.py\n" in out
    assert out.rstrip().endswith(
        "FAILED: 1 browser test(s) with no place in the table,"
        " 1 pytest file(s) with no place in the table"
    )


def test_given_reports_in_the_dev_container_the_command_does_not_judge_t018(
    reports: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv(testplan.CONTAINER_MARK, "1")
    monkeypatch.setattr(testplan, "python_is_uvs", lambda: True)

    server, browser = passing_reports()
    status = testplan.main(write_reports(reports, server, in_two_parts(browser)), run=refuse)

    out = capsys.readouterr().out
    assert status == 0, out
    assert "  T-018  -     not judged: no test ran here\n" in out


def test_after_a_whole_run_the_suite_judges_the_rows_from_its_own_reports(
    reports: Path, fake_runner, capsys: pytest.CaptureFixture[str]
) -> None:
    """pytest and the browser tests pass, and a test that a row names was skipped."""
    root = reports.parent
    (root / "web" / "package.json").write_text("{}", encoding="utf-8")
    server, browser = passing_reports()

    def writes(text: str) -> Callable[[Sequence[str]], Result]:
        def reply(argv: Sequence[str]) -> Result:
            Path(argv[-1].partition("=")[2]).write_text(text, encoding="utf-8")
            return Result(0)

        return reply

    def judges(argv: Sequence[str]) -> Result:
        with contextlib.redirect_stdout(io.StringIO()) as out:
            status = testplan.main(argv[2:], run=refuse)
        return Result(status, out.getvalue())

    def run_whole() -> str | None:
        replies = {
            ("npm",): "",
            suite.PYTHON_TESTS: writes(Suites(server, None).junit()),
            suite.WEB_E2E: writes(json.dumps(Suites(None, browser).report())),
            suite.TEST_PLAN: judges,
        }
        return suite.run_whole(fake_runner(root, replies), root)

    assert run_whole() is None
    rows = len(testplan.load_table().rows)
    assert f"test plan: All {rows} rows passed.\n" in capsys.readouterr().out

    server["tests/test_mount.py::test_all"] = SKIPPED

    assert run_whole() == "the test plan: T-013"
    # The row and its test are said, not only the last lines of the judge.
    said = capsys.readouterr().out
    assert "test plan: T-013  FAIL " in said
    assert "test plan: skipped: tests/test_mount.py::test_all\n" in said


def test_ci_judges_the_rows_from_pytests_report_and_one_report_for_each_browser_part() -> None:
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    (parts,) = re.findall(r"^ +part: \[(.+)\]$", ci, flags=re.MULTILINE)
    # Where the checks job and each browser part write their reports.
    assert 'uv run pytest --junitxml="$RUNNER_TEMP/pytest.xml"' in ci
    assert '--report "$RUNNER_TEMP/browser-${{ matrix.part }}.json"' in ci
    # The testplan job gets them back in one folder, and reads each.
    command = re.search(r"python3 scripts/testplan\.py((?:\s+--[\w-]+ \S+)+)", ci)
    assert command
    options = command.group(1).split()
    assert list(zip(options[::2], options[1::2], strict=True)) == [
        ("--pytest-report", '"$RUNNER_TEMP/reports/pytest.xml"'),
        *(
            ("--browser-report", f'"$RUNNER_TEMP/reports/browser-{part.strip()}.json"')
            for part in parts.split(",")
        ),
    ]


def test_this_python_is_the_pinned_one_from_uv() -> None:
    # The suite itself runs on uv's Python (docs/DEVELOPMENT.md), so this holds here.
    assert testplan.python_is_uvs()


def test_the_system_python_is_not_uvs(monkeypatch: pytest.MonkeyPatch) -> None:
    with monkeypatch.context() as patch:
        patch.setattr(sys, "base_prefix", "/usr")
        assert not testplan.python_is_uvs()
    with monkeypatch.context() as patch:
        patch.setattr(sys, "version_info", (3, 14, 4, "final", 0))
        assert not testplan.python_is_uvs()
    assert testplan.python_is_uvs()


def test_the_environment_lines_name_what_an_evidence_block_needs() -> None:
    lines = "\n".join(testplan.environment())
    versions = (ROOT / "versions.toml").read_text(encoding="utf-8")
    pin = re.search(r'^python = "(.+)"$', versions, flags=re.MULTILINE)
    excalidraw = re.search(r'^"@excalidraw/excalidraw" = "(.+)"$', versions, flags=re.MULTILINE)
    assert pin and excalidraw
    assert f"Python {pin.group(1)} from " in lines
    assert f"Excalidraw {excalidraw.group(1)}" in lines
    assert "revision: " in lines
    assert "Node " in lines


def test_the_environment_lines_say_where_the_browser_ran(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PW_WS_ENDPOINT", raising=False)
    # tests/conftest.py sets SEGL_E2E_CONTAINER=0, as the dev container does.
    assert testplan.environment()[-1].endswith(", run here")

    monkeypatch.setenv("PW_WS_ENDPOINT", "ws://127.0.0.1:3124/")
    assert testplan.environment()[-1].endswith(", through PW_WS_ENDPOINT")

    # The default on a host: scripts/e2e.py runs the browser tests in the dev container.
    monkeypatch.delenv("SEGL_E2E_CONTAINER")
    assert testplan.environment()[-1].endswith(", in the dev container")
