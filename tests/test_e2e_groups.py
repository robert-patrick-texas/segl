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

"""scripts/e2e.py: the browser tests in several groups at once.

The groups here are small stand-ins for `playwright test`. The real thing
runs in CI, in the dev container, and from scripts/testplan.py.
"""

import argparse
import contextlib
import json
import os
import re
import signal
import socket
import subprocess
import sys
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import Any

import e2e
import harness
import pytest

ROOT = Path(__file__).resolve().parents[1]
SITES = ROOT / "web" / "e2e" / "sites.ts"

# What a group does in these tests: say its port base and its place among
# the groups, write a report with one passed test, or fail when told to.
STAND_IN = """
import json, os, sys
index, groups, fail = sys.argv[1:4]
print("port base", os.environ["SEGL_E2E_PORT"], "group", index, "of", groups)
print("arguments", sys.argv[4:])
suite = {"title": f"group-{index}.spec.ts", "specs": []}
stats = {"expected": int(index), "unexpected": int(fail == index), "skipped": 0, "flaky": 0,
         "duration": 1000.0 * int(index), "startTime": f"2026-11-13T00:00:0{index}.000Z"}
with open(os.environ["PLAYWRIGHT_JSON_OUTPUT_FILE"], "w") as report:
    json.dump({"suites": [suite], "errors": [], "stats": stats}, report)
sys.exit(1 if fail == index else 0)
"""


@pytest.fixture
def stand_in(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, str]:
    """Put the stand-in where `playwright test` goes. Set `fail` to a group's number.

    The stand-in listens on no port, so the look for a run on the same ports
    is a stand-in too: set `taken` to the ports, joined by commas, it finds in
    use. A real look could find another pytest worker's server there.
    """
    options = {"fail": "0", "taken": ""}

    def command(
        index: int, groups: int, extra: Sequence[str], part: tuple[int, int] = (1, 1)
    ) -> list[str]:
        return [sys.executable, "-c", STAND_IN, str(index), str(groups), options["fail"], *extra]

    def busy_ports(bases: Sequence[int]) -> list[int]:
        taken = [int(port) for port in options["taken"].split(",") if port]
        return [p for p in taken if any(b <= p < b + e2e.PORTS_A_GROUP for b in bases)]

    monkeypatch.setattr(e2e, "group_command", command)
    monkeypatch.setattr(e2e, "busy_ports", busy_ports)
    monkeypatch.setattr(e2e, "WEB", tmp_path)
    monkeypatch.delenv("SEGL_E2E_PORT", raising=False)
    monkeypatch.setattr(e2e, "FIRST_PORT", STAND_IN_PORT)
    return options


# Where the stand-in's groups say their ports start. Nothing listens there.
STAND_IN_PORT = 40000


def test_each_group_has_ports_of_its_own() -> None:
    assert e2e.port_bases(1, 18950) == [18950]
    assert e2e.port_bases(3, 18950) == [18950, 18960, 18970]
    # A group's servers take their ports from its base, and no group reaches the next.
    offsets = [int(n) for n in re.findall(r"PORT \+ (\d+)", SITES.read_text(encoding="utf-8"))]
    assert max(offsets) + 1 == e2e.PORTS_A_GROUP
    assert e2e.PORTS_A_GROUP <= e2e.PORT_STEP
    assert "process.env['SEGL_E2E_PORT'] ?? 18950" in SITES.read_text(encoding="utf-8")
    assert e2e.FIRST_PORT == 18950


def test_one_group_is_a_plain_run_and_several_are_shards() -> None:
    assert e2e.group_command(1, 1, []) == [
        "npx",
        "playwright",
        "test",
        "--reporter=list,json",
        "--output=test-results/group-1",
    ]
    assert e2e.group_command(2, 3, ["--project", "board"]) == [
        "npx",
        "playwright",
        "test",
        "--reporter=list,json",
        "--output=test-results/group-2",
        "--shard=2/3",
        "--project",
        "board",
    ]


def test_a_port_in_use_is_found() -> None:
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]

        # Another pytest worker may listen next to it: only this port is known.
        assert port in e2e.busy_ports([port - 3])
    assert port not in e2e.busy_ports([port - 3])


def test_the_reports_of_the_groups_become_one() -> None:
    one = {
        "suites": [{"title": "a.spec.ts"}],
        "errors": [],
        "stats": {
            "expected": 80,
            "unexpected": 1,
            "duration": 200.0,
            "startTime": "2026-11-13T10:00:01Z",
        },
    }
    two = {
        "suites": [{"title": "b.spec.ts"}, {"title": "c.spec.ts"}],
        "errors": [{"message": "x"}],
        "stats": {
            "expected": 70,
            "unexpected": 0,
            "duration": 250.0,
            "startTime": "2026-11-13T10:00:00Z",
        },
    }

    merged = e2e.merge_reports([one, two])

    assert [suite["title"] for suite in merged["suites"]] == ["a.spec.ts", "b.spec.ts", "c.spec.ts"]
    assert merged["errors"] == [{"message": "x"}]
    # Counts add up. The groups ran side by side, so the time is the longest one's.
    assert merged["stats"] == {
        "expected": 150,
        "unexpected": 1,
        "duration": 250.0,
        "startTime": "2026-11-13T10:00:00Z",
    }
    assert e2e.merge_reports([]) == {"suites": [], "errors": [], "stats": {}}


def test_the_groups_run_side_by_side_each_on_its_ports(
    stand_in: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capfd: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "3")
    report = tmp_path / "all.json"
    base = e2e.FIRST_PORT

    assert e2e.main(["--report", str(report)]) == 0

    out = capfd.readouterr().out
    assert "capacity: 3 group(s), set by SEGL_TEST_GROUPS" in out
    # Each group's lines carry its number.
    for index in (1, 2, 3):
        assert f"[{index}] port base {base + 10 * (index - 1)} group {index} of 3\n" in out
    assert re.search(r"e2e: 3 group\(s\) in \d+\.\d minutes: 6 passed, 0 failed", out)
    merged = json.loads(report.read_text())
    assert sorted(suite["title"] for suite in merged["suites"]) == [
        "group-1.spec.ts",
        "group-2.spec.ts",
        "group-3.spec.ts",
    ]
    assert merged["stats"]["expected"] == 6


def test_one_group_that_fails_fails_the_run_and_the_others_still_finish(
    stand_in: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capfd: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "3")
    stand_in["fail"] = "2"
    report = tmp_path / "all.json"

    assert e2e.main(["--report", str(report)]) == 1

    out = capfd.readouterr().out
    assert "e2e: group(s) 2 failed" in out
    assert "1 failed" in out
    assert len(json.loads(report.read_text())["suites"]) == 3


def test_one_group_runs_without_a_label_and_passes_its_arguments_on(
    stand_in: dict[str, str], monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "1")
    monkeypatch.setenv("SEGL_E2E_PORT", str(e2e.FIRST_PORT + 100))

    assert e2e.main(["--", "--project", "board"]) == 0

    out = capfd.readouterr().out
    assert f"\nport base {e2e.FIRST_PORT + 100} group 1 of 1\n" in out
    assert "\narguments ['--project', 'board']\n" in out
    assert "[1]" not in out


def test_a_run_does_not_start_beside_another_on_the_same_ports(
    stand_in: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "2")
    stand_in["taken"] = str(e2e.FIRST_PORT + 10)

    with pytest.raises(SystemExit, match=f"already listens on port {e2e.FIRST_PORT + 10}"):
        e2e.main([])


def test_a_group_that_leaves_no_report_leaves_none_for_the_reader(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "2")
    monkeypatch.setattr(e2e, "WEB", tmp_path)
    monkeypatch.setattr(e2e, "FIRST_PORT", STAND_IN_PORT)
    monkeypatch.setattr(e2e, "busy_ports", lambda _bases: [])
    monkeypatch.setattr(
        e2e, "group_command", lambda *_, **__: [sys.executable, "-c", "raise SystemExit(3)"]
    )
    report = tmp_path / "all.json"

    assert e2e.main(["--report", str(report)]) == 1
    assert not report.exists()


# --- In the dev container ----------------------------------------------------


@pytest.fixture
def docker(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Any]:
    """Put a stand-in where docker goes. Its `calls` are the commands, in order.

    `build` and `run` are the exit statuses of those two commands, and `run`
    may be an exception to raise, as Ctrl+C does. `images` are the tags that
    `docker images segl-dev` lists, and `listed` counts the listings.
    `containers` gives each container's state by its name. As in Docker,
    `run` fails on a name in use, and a plain `rm` keeps a running container.
    """
    said: dict[str, Any] = {
        "calls": [],
        "build": 0,
        "run": 0,
        "images": [],
        "listed": 0,
        "containers": {},
    }

    def stand_in(*arguments: str, quiet: bool = False) -> int:
        said["calls"].append(arguments)
        containers = said["containers"]
        if arguments[0] == "build":
            if isinstance(said["build"], BaseException):
                raise said["build"]
            return said["build"]
        if arguments[0] == "run":
            name = arguments[3].removeprefix("--name=")
            if name in containers:
                print(f'docker: Conflict. The container name "/{name}" is already in use')
                return 125
            if isinstance(said["run"], BaseException):
                containers[name] = "running"
                raise said["run"]
            containers[name] = "exited"
            return said["run"]
        if arguments[0] == "rm":
            name = arguments[-1]
            stays = containers.get(name) == "running" and "--force" not in arguments
            if name not in containers or stays:
                return 1
            del containers[name]
        return 0

    def lines(*arguments: str) -> list[str]:
        if arguments[:2] == ("container", "inspect"):
            assert arguments[2:4] == ("--format", "{{.State.Status}}")
            state = said["containers"].get(arguments[4])
            return [state] if state else []
        assert arguments == ("images", "segl-dev", "--format", "{{.Tag}}")
        said["listed"] += 1
        return list(said["images"])

    monkeypatch.setattr(e2e, "_docker", stand_in)
    monkeypatch.setattr(e2e, "_docker_lines", lines)
    monkeypatch.setattr(e2e, "WEB", tmp_path)
    # The dev container is the default: tests/conftest.py's setting goes.
    monkeypatch.delenv("SEGL_E2E_CONTAINER")
    monkeypatch.delenv("SEGL_TEST_GROUPS", raising=False)
    monkeypatch.delenv("SEGL_TEST_WAIT", raising=False)
    return said


@pytest.mark.parametrize(
    ("value", "wanted"), [("0", False), (" 0 ", False), ("1", True), ("", True), (None, True)]
)
def test_the_container_is_the_default_and_a_setting_of_0_runs_here(
    monkeypatch: pytest.MonkeyPatch, value: str | None, wanted: bool
) -> None:
    assert not e2e.wants_container()  # tests/conftest.py sets 0, whatever a developer set

    if value is None:
        monkeypatch.delenv("SEGL_E2E_CONTAINER")
    else:
        monkeypatch.setenv("SEGL_E2E_CONTAINER", value)

    assert e2e.wants_container() is wanted


def test_in_the_container_the_tree_is_built_and_the_run_is_this_script_there(
    docker: dict[str, Any], monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "2")

    assert e2e.main(["--", "slot.spec.ts", "--project", "board"]) == 0

    build, run, remove, untag = docker["calls"]
    name = f"segl-e2e-{os.getpid()}"
    image = f"segl-dev:{name}"
    assert build == (
        *("build", "--file", "deploy/Containerfile", "--tag", "segl-dev", "--tag", image, "."),
    )
    # The image of this build, by a name of its own: another tree's build moves
    # segl-dev, and Docker may then delete the image this run built. No
    # network: no port, and no interface on the host. The setting for the
    # groups goes in with the run.
    assert run == (
        *("run", "--init", "--network=none", f"--name={name}"),
        *("--env=SEGL_TEST_GROUPS", image),
        *("uv", "run", "python", "scripts/e2e.py", "--", "slot.spec.ts", "--project", "board"),
    )
    assert remove == ("rm", "--force", name)
    # The run's own name goes: segl-dev stays, as the next build's cache.
    assert untag == ("image", "rm", image)
    said = capfd.readouterr().out
    assert "e2e: in the dev container, built from this tree (SEGL_E2E_CONTAINER=0" in said


def test_a_failure_in_the_container_fails_the_run_and_its_traces_come_out(
    docker: dict[str, Any], tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    docker["run"] = 1
    stale = tmp_path / "test-results" / "group-1" / "a-run-on-the-host"
    stale.mkdir(parents=True)

    assert e2e.main([]) == 1

    name = f"segl-e2e-{os.getpid()}"
    assert docker["calls"][2:] == [
        ("cp", f"{name}:/work/web/test-results", str(tmp_path)),
        ("rm", "--force", name),
        ("image", "rm", f"segl-dev:{name}"),
    ]
    # Only this run's traces are there afterwards.
    assert not stale.exists()
    assert f"traces of a failure are in {tmp_path / 'test-results'}" in capfd.readouterr().out


def test_an_image_that_does_not_build_fails_the_run_and_starts_no_container(
    docker: dict[str, Any], capfd: pytest.CaptureFixture[str]
) -> None:
    docker["build"] = 1

    assert e2e.main([]) == 1

    assert [call[0] for call in docker["calls"]] == ["build", "image"]
    assert "the dev image did not build (deploy/Containerfile)" in capfd.readouterr().out


def a_process_id_that_has_ended() -> int:
    """Return the id of a process that ran and ended."""
    ended = subprocess.Popen([sys.executable, "-c", "pass"])
    ended.wait()
    return ended.pid


def test_a_run_removes_what_a_killed_run_left_and_keeps_the_rest(
    docker: dict[str, Any], capfd: pytest.CaptureFixture[str]
) -> None:
    gone = a_process_id_that_has_ended()
    mine, running = os.getpid(), os.getppid()
    docker["images"] = [
        "latest",
        f"segl-e2e-{gone}",
        f"segl-e2e-{mine}",
        f"segl-e2e-{running}",
        "segl-e2e-x",
        "segl-e2e-0",
        "segl-e2e-99999999999",
        f"other-{gone}",
    ]

    assert e2e.main([]) == 0

    # After the build: the leftover's container first, if it has stopped, then its tag.
    build, container, tag, run = docker["calls"][:4]
    assert build[0] == "build"
    assert container == ("rm", f"segl-e2e-{gone}")
    assert tag == ("image", "rm", f"segl-dev:segl-e2e-{gone}")
    assert run[0] == "run"
    # This run's own tag goes only at its end, and no other tag goes.
    removed = [call for call in docker["calls"] if call[:2] == ("image", "rm")]
    assert removed == [tag, ("image", "rm", f"segl-dev:segl-e2e-{mine}")]
    said = capfd.readouterr().out
    assert f"e2e: removed segl-dev:segl-e2e-{gone}, which a stopped run left" in said


def test_a_stopped_container_that_has_this_runs_name_goes_before_the_run(
    docker: dict[str, Any], capfd: pytest.CaptureFixture[str]
) -> None:
    # A killed run had this process id, and left its container. The build
    # has moved that run's tag, which the sweep keeps as this run's own.
    name = f"segl-e2e-{os.getpid()}"
    docker["images"] = ["latest", name]
    docker["containers"] = {name: "exited"}

    assert e2e.main([]) == 0

    build, leftover, run, *_ = docker["calls"]
    assert build[0] == "build"
    assert leftover == ("rm", name)
    assert run[:4] == ("run", "--init", "--network=none", f"--name={name}")
    assert docker["containers"] == {}
    assert f"e2e: removed container {name}, which a stopped run left" in capfd.readouterr().out


def test_a_running_container_that_has_this_runs_name_stays_and_no_run_starts(
    docker: dict[str, Any], capfd: pytest.CaptureFixture[str]
) -> None:
    # It may be a live run in another process namespace on the same Docker.
    name = f"segl-e2e-{os.getpid()}"
    docker["containers"] = {name: "running"}

    status = e2e.main([])

    assert docker["containers"] == {name: "running"}
    assert status == 1
    assert [call[0] for call in docker["calls"]] == ["build", "rm", "image"]
    assert f"e2e: container {name} is running; is a run under way?" in capfd.readouterr().out


def test_a_leftover_is_looked_for_only_after_the_image_built(docker: dict[str, Any]) -> None:
    docker["build"] = 1
    docker["images"] = [f"segl-e2e-{a_process_id_that_has_ended()}"]

    assert e2e.main([]) == 1

    assert docker["listed"] == 0
    assert [call[0] for call in docker["calls"]] == ["build", "image"]


def test_a_process_that_has_ended_is_not_alive_and_this_one_is() -> None:
    assert e2e._alive(os.getpid())
    assert e2e._alive(1)  # another user's here, and a container's own first process there
    assert not e2e._alive(a_process_id_that_has_ended())


def test_with_no_docker_the_listing_is_empty_and_says_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))

    assert e2e._docker_lines("images", "segl-dev", "--format", "{{.Tag}}") == []

    assert capsys.readouterr().out == ""


def test_a_build_stopped_by_ctrl_c_starts_no_container_and_its_name_goes(
    docker: dict[str, Any],
) -> None:
    docker["build"] = KeyboardInterrupt()

    with pytest.raises(KeyboardInterrupt):
        e2e.main([])

    name = f"segl-e2e-{os.getpid()}"
    assert [call[0] for call in docker["calls"]] == ["build", "image"]
    assert docker["calls"][-1] == ("image", "rm", f"segl-dev:{name}")


def test_a_stopped_run_in_the_container_leaves_no_container(docker: dict[str, Any]) -> None:
    docker["run"] = KeyboardInterrupt()

    with pytest.raises(KeyboardInterrupt):
        e2e.main([])

    name = f"segl-e2e-{os.getpid()}"
    assert docker["calls"][-2:] == [("rm", "--force", name), ("image", "rm", f"segl-dev:{name}")]


@pytest.mark.parametrize("status", [0, 1])
def test_the_report_and_the_part_from_the_container_come_out(
    docker: dict[str, Any], monkeypatch: pytest.MonkeyPatch, tmp_path: Path, status: int
) -> None:
    # scripts/testplan.py reads the report, on a host and in the dev container.
    docker["run"] = status
    monkeypatch.setenv("SEGL_TEST_GROUPS", "3")
    report = tmp_path / "all.json"

    arguments = ["--part", "2/2", "--report", str(report), "--", "--project", "board"]
    assert e2e.main(arguments) == status

    name = f"segl-e2e-{os.getpid()}"
    run = docker["calls"][1]
    assert run[-6:] == (
        *("scripts/e2e.py", "--part=2/2", "--report=/tmp/segl-e2e-report.json"),
        *("--", "--project", "board"),
    )
    # A failed run's report comes out too: it says which tests failed.
    assert docker["calls"][2] == ("cp", f"{name}:/tmp/segl-e2e-report.json", str(report))
    assert docker["calls"][-2:] == [("rm", "--force", name), ("image", "rm", f"segl-dev:{name}")]


def test_a_host_with_no_docker_is_told_what_to_do(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))

    assert e2e._docker("version") == 127

    said = capsys.readouterr().out
    assert "no docker here. Install Docker, or set SEGL_E2E_CONTAINER=0 to run here" in said


def test_a_run_with_no_docker_says_so_once(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.delenv("SEGL_E2E_CONTAINER")

    assert e2e.main([]) == 1

    said = capsys.readouterr().out
    assert said.count("no docker here.") == 1
    assert "the dev image did not build" in said


# What stands in for `npx playwright test` when the script itself is run: a
# group that says its process id, and writes down an interrupt before it ends.
STOPPABLE_GROUP = """#!{python}
import os, signal, sys, time
def stop(_number, _frame):
    with open(os.environ["GROUP_SAID"], "w") as said:
        said.write("interrupted")
    sys.exit(130)
signal.signal(signal.SIGINT, stop)
print("group", os.getpid(), flush=True)
time.sleep(60)
"""


@pytest.fixture
def e2e_port_base() -> Iterator[int]:
    """A port base for the script's one group. Its ports stay held while the test runs.

    The script refuses to start when something listens on one of them, and
    the stand-in for the group listens on none (held_ports in tests/harness.py).
    """
    with harness.held_ports(e2e.PORTS_A_GROUP) as base:
        yield base


def test_sigterm_stops_the_groups_as_ctrl_c_does(tmp_path: Path, e2e_port_base: int) -> None:
    # The suite's stop is SIGTERM where interrupts are ignored, in a shell
    # background job. A group is a session of its own, so only the script hears it.
    (tmp_path / "npx").write_text(STOPPABLE_GROUP.format(python=sys.executable))
    (tmp_path / "npx").chmod(0o755)
    said = tmp_path / "said"
    environment = {
        **os.environ,
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "GROUP_SAID": str(said),
        "SEGL_TEST_GROUPS": "1",
        "SEGL_E2E_PORT": str(e2e_port_base),
    }
    script = subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / "e2e.py")],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        env=environment,
    )
    group = 0
    try:
        assert script.stdout is not None
        for line in script.stdout:
            if line.startswith("group "):
                group = int(line.split()[1])
                break
        assert group, "the group never started"

        script.send_signal(signal.SIGTERM)
        script.wait(timeout=15)

        assert said.read_text() == "interrupted"
    finally:
        script.kill()
        if group:
            # Without the stop, the group outlives the script.
            with contextlib.suppress(ProcessLookupError):
                os.kill(group, signal.SIGKILL)


def shard_of(index: int, groups: int, part: tuple[int, int]) -> str | None:
    command = e2e.group_command(index, groups, [], part=part)
    return next((arg for arg in command if arg.startswith("--shard=")), None)


def test_the_parts_of_a_run_take_each_shard_once() -> None:
    assert shard_of(1, 3, (1, 2)) == "--shard=1/6"
    assert shard_of(3, 3, (2, 2)) == "--shard=6/6"
    taken = [shard_of(index, 3, (number, 2)) or "" for number in (1, 2) for index in (1, 2, 3)]
    assert sorted(taken) == sorted(f"--shard={number}/6" for number in range(1, 7))
    # One group of one part is the whole run; one group of two parts is a half.
    assert shard_of(1, 1, (1, 1)) is None
    assert shard_of(1, 1, (2, 2)) == "--shard=2/2"


@pytest.mark.parametrize("text", ["0/2", "3/2", "1", "a/b", "1/0", "-1/2"])
def test_a_part_is_n_of_m(text: str) -> None:
    with pytest.raises(argparse.ArgumentTypeError):
        e2e.parse_part(text)


def test_a_part_needs_a_fixed_number_of_groups(
    stand_in: dict[str, str], monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("SEGL_TEST_GROUPS", raising=False)
    # Without the check it would measure the machine, and wait while it is busy.
    monkeypatch.setenv("SEGL_TEST_WAIT", "0")

    with pytest.raises(SystemExit):
        e2e.main(["--part", "1/2"])

    assert "--part needs SEGL_TEST_GROUPS, so that the parts agree" in capsys.readouterr().err


def test_a_part_says_which_it_is(
    stand_in: dict[str, str], monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "2")

    assert e2e.main(["--part", "2/2"]) == 0

    assert re.search(r"e2e: part 2 of 2, 2 group\(s\) in \d", capfd.readouterr().out)


def test_spec_files_named_get_no_more_groups_than_there_are(
    stand_in: dict[str, str], monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SEGL_TEST_GROUPS", "3")

    assert e2e.main(["--", "e2e/slot.spec.ts"]) == 0

    out = capfd.readouterr().out
    assert "e2e: 1 group(s), one for each spec file named" in out
    assert "group 1 of 1" in out


def test_ci_and_the_dev_container_run_the_browser_tests_where_they_are() -> None:
    # A CI runner has no other work to change its network, and the dev container
    # is the place itself. Without the setting each would build the image again.
    containerfile = (ROOT / "deploy" / "Containerfile").read_text(encoding="utf-8")
    lines = re.sub(r"\\\n\s*", " ", containerfile).splitlines()
    assert any(line.startswith("ENV ") and "SEGL_E2E_CONTAINER=0" in line.split() for line in lines)
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert ci.count("run: python3 scripts/e2e.py") == ci.count('SEGL_E2E_CONTAINER: "0"') == 1
