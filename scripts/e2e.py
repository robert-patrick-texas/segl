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

"""Run all the browser tests, in as many groups at once as the machine has room for.

    python3 scripts/e2e.py [--report FILE] [--part N/M] [-- arguments for `playwright test`]

`npm --prefix web run e2e` runs the tests one at a time, in one process, and
is the way to run one spec. This runs the whole suite. It splits the tests
into groups with Playwright's `--shard`, and runs the groups side by side.
Each group is a `playwright test` of its own with its own servers: the test
servers' ports all follow `SEGL_E2E_PORT` (web/e2e/sites.ts), and each group
gets a base of its own. Inside a group the tests still run one at a time and
share their slots, as they are written to.

scripts/capacity.py says how many groups: fewer on a busy machine, more
where there are more cores and memory, and it waits when there is no room.
`SEGL_TEST_GROUPS=1` is one group, as before. Spec files named after `--`
get no more groups than there are of them.

`--part N/M` runs part N of the tests, of M parts: CI runs the parts as jobs
side by side, each on a machine of its own. Every part must split the tests
the same way, so each needs `SEGL_TEST_GROUPS`, and part N's groups run
shards N*G-G+1 to N*G of M*G.

The exit status is 0 when every group passed. `--report` writes one
Playwright JSON report for all the groups, which scripts/testplan.py reads.

All of this runs in the dev container: the script builds the image of
deploy/Containerfile from this tree, and runs itself in a container of it,
with the same arguments. On a host, other work starts and stops containers.
Each one changes the host's network, and Chromium then ends the requests it
has in flight (`net::ERR_NETWORK_CHANGED`), so tests fail at random. A
container has a network of its own, which stays as it is.
`SEGL_E2E_CONTAINER=0` runs the tests here instead. CI sets it, on a runner
with no other work, and so does the dev container itself (docs/DEVELOPMENT.md,
the browser tests in the dev container).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import capacity
from release_proc import CommandError, Runner, stop_once

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
PORT_SETTING = "SEGL_E2E_PORT"
FIRST_PORT = 18950
# A group's servers take seven ports from its base (web/e2e/sites.ts).
PORTS_A_GROUP = 7
PORT_STEP = 10
CONTAINER_SETTING = "SEGL_E2E_CONTAINER"
# The dev image, and where it keeps the tree (deploy/Containerfile).
CONTAINERFILE = "deploy/Containerfile"
IMAGE = "segl-dev"
# What `_docker` returns when this host has no `docker` command, as a shell does.
NO_DOCKER = 127
# A run's own name for its image's tag and its container: segl-e2e-<process id>.
# Seven digits at most: Linux gives no process id past 4,194,304.
RUN_NAME = re.compile(r"segl-e2e-([1-9][0-9]{0,6})")
IMAGE_TREE = "/work"
# Where the run inside writes the report that `--report` copies out.
IMAGE_REPORT = "/tmp/segl-e2e-report.json"


def port_bases(groups: int, first: int) -> list[int]:
    """Return each group's port base."""
    return [first + PORT_STEP * index for index in range(groups)]


def busy_ports(bases: Sequence[int]) -> list[int]:
    """Return the ports the groups need that something already listens on."""
    taken = []
    for base in bases:
        for port in range(base, base + PORTS_A_GROUP):
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
                probe.settimeout(0.2)
                if probe.connect_ex(("127.0.0.1", port)) == 0:
                    taken.append(port)
    return taken


def parse_part(text: str) -> tuple[int, int]:
    """Return N and M of a part given as N/M."""
    match = re.fullmatch(r"([1-9]\d*)/([1-9]\d*)", text.strip())
    if match is None or int(match[1]) > int(match[2]):
        raise argparse.ArgumentTypeError(f"a part is N/M, with N from 1 to M, not {text!r}")
    return int(match[1]), int(match[2])


def group_command(
    index: int, groups: int, extra: Sequence[str], part: tuple[int, int] = (1, 1)
) -> list[str]:
    """Return the `playwright test` of one group of a part, counted from 1."""
    command = ["npx", "playwright", "test", "--reporter=list,json"]
    # Each group clears its output folder when it starts, so each has its own.
    command.append(f"--output=test-results/group-{index}")
    number, parts = part
    shards = groups * parts
    if shards > 1:
        command.append(f"--shard={(number - 1) * groups + index}/{shards}")
    return [*command, *extra]


def merge_reports(reports: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Return one Playwright JSON report with every group's suites and counts."""
    merged: dict[str, Any] = {"suites": [], "errors": [], "stats": {}}
    for report in reports:
        merged["suites"].extend(report.get("suites", []))
        merged["errors"].extend(report.get("errors", []))
        for key, value in report.get("stats", {}).items():
            if key == "startTime":
                merged["stats"][key] = min(merged["stats"].get(key, value), value)
            elif isinstance(value, (int, float)):
                # Counts add up. The groups ran side by side, so the time
                # that passed is the longest group's.
                joined = max if key == "duration" else (lambda a, b: a + b)
                merged["stats"][key] = joined(merged["stats"].get(key, 0), value)
    return merged


def _relay(stream: Any, label: str, log: Any) -> None:
    """Copy a group's output to its log, and to the terminal behind its label."""
    for line in stream:
        log.write(line)
        sys.stdout.write(f"{label}{line}")
        sys.stdout.flush()


def run_groups(
    groups: int,
    first_port: int,
    extra: Sequence[str],
    work: Path,
    part: tuple[int, int] = (1, 1),
) -> list[int]:
    """Run the groups side by side. Return each one's exit status."""
    bases = port_bases(groups, first_port)
    taken = busy_ports(bases)
    if taken:
        ports = ", ".join(str(port) for port in taken)
        raise SystemExit(f"e2e: something already listens on port {ports}; is a run under way?")
    running: list[tuple[subprocess.Popen[str], threading.Thread, Any]] = []
    try:
        for index, base in enumerate(bases, start=1):
            env = {
                **os.environ,
                PORT_SETTING: str(base),
                "PLAYWRIGHT_JSON_OUTPUT_FILE": str(work / f"group-{index}.json"),
                # A terminal's colors and cursor moves do not survive a pipe.
                "FORCE_COLOR": "0",
            }
            log = (work / f"group-{index}.log").open("w", encoding="utf-8")
            process = subprocess.Popen(
                group_command(index, groups, extra, part=part),
                cwd=WEB,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                # Its own process group, so a stop reaches its test servers too.
                start_new_session=True,
            )
            label = f"[{index}] " if groups > 1 else ""
            thread = threading.Thread(target=_relay, args=(process.stdout, label, log), daemon=True)
            thread.start()
            running.append((process, thread, log))
        return [process.wait() for process, _thread, _log in running]
    except KeyboardInterrupt:
        # Playwright stops its servers on an interrupt.
        for process, _thread, _log in running:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGINT)
        raise
    finally:
        deadline = time.monotonic() + 20
        for process, thread, log in running:
            try:
                process.wait(timeout=max(0.1, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
            thread.join(timeout=5)
            log.close()


def wants_container() -> bool:
    """Report whether the run goes in the dev container: unless `SEGL_E2E_CONTAINER=0`."""
    return os.environ.get(CONTAINER_SETTING, "").strip() != "0"


def _docker(*arguments: str, quiet: bool = False) -> int:
    """Run one docker command from the repository root. Return its exit status.

    A stop reaches it as it reaches the suite's commands (scripts/release_proc.py):
    the interrupt, time to end, and the kill after 30 seconds. `docker run`
    hands the interrupt to the run inside, which stops its groups. A host with
    no `docker` command gets a line that says what to do, and 127.
    """
    try:
        done = Runner(ROOT).run(["docker", *arguments], check=False, capture=quiet)
    except CommandError:
        print(f"e2e: no docker here. Install Docker, or set {CONTAINER_SETTING}=0 to run here")
        return NO_DOCKER
    return done.returncode


def run_in_container(args: argparse.Namespace) -> int:
    """Run this script in the dev container, with the same arguments. Return its exit status.

    The image is built from the tree as it is, less what .dockerignore names.
    It has a name of its own for the run, beside `segl-dev`, and loses that
    name after it. Another tree's build moves `segl-dev`, and Docker's
    containerd image store then deletes an image with no name left, which a
    run by the image's id would then not find.
    It has no network but its own loopback (`--network=none`): the tests'
    servers and the browser are all inside. So it adds no interface to the
    host, and other work's browser tests on the host are not upset by it.
    After a failure the traces are copied out to web/test-results, where a run
    on the host leaves them. The report of `--report` is copied out to the file
    named. The container is removed, after Ctrl+C too.
    """
    print(
        f"e2e: in the dev container, built from this tree ({CONTAINER_SETTING}=0 runs here)",
        flush=True,
    )
    name = f"segl-e2e-{os.getpid()}"
    image = f"{IMAGE}:{name}"
    built = None
    try:
        built = _docker("build", "--file", CONTAINERFILE, "--tag", IMAGE, "--tag", image, ".")
        if built:
            print(f"e2e: the dev image did not build ({CONTAINERFILE})")
            return 1
        _remove_leftovers()
        return _run(args, name, image)
    finally:
        # A host with no docker was told so once, by the build.
        if built != NO_DOCKER:
            _docker("image", "rm", image, quiet=True)


def _remove_leftovers() -> None:
    """Remove the tags and containers that runs killed before their end left.

    A run removes its own when it ends. A run killed at once, by SIGKILL or a
    host that stopped, cannot. Its tag would then keep its image: hundreds of
    megabytes of its own. A tag whose process is gone here is such a leftover.
    Its container goes first, since `docker image rm` refuses an image that a
    container uses. It goes only once it has stopped. A container still
    running may be a run this process cannot see, in another process
    namespace on the same Docker.
    """
    for tag in _docker_lines("images", IMAGE, "--format", "{{.Tag}}"):
        found = RUN_NAME.fullmatch(tag)
        if found is None or _alive(int(found.group(1))):
            continue
        _docker("rm", tag, quiet=True)
        if _docker("image", "rm", f"{IMAGE}:{tag}", quiet=True) == 0:
            print(f"e2e: removed {IMAGE}:{tag}, which a stopped run left", flush=True)


def _docker_lines(*arguments: str) -> list[str]:
    """Run one docker command quietly. Return its output's lines, or none when it fails."""
    try:
        done = Runner(ROOT).run(["docker", *arguments], check=False)
    except CommandError:
        return []
    return done.stdout.splitlines() if done.returncode == 0 else []


def _alive(pid: int) -> bool:
    """Report whether a process with this id runs here, another user's too."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _run(args: argparse.Namespace, name: str, image: str) -> int:
    """Run the tests in a container ``name`` of ``image``, and remove the container."""
    # A killed run may have had this run's process id, and so its name. The
    # sweep keeps that run's container, as this run's own: the id is alive.
    # Its image needs no removal. The build moved its tag, and Docker's
    # containerd image store deleted it, though the container uses it.
    state = _docker_lines("container", "inspect", "--format", "{{.State.Status}}", name)
    if state:
        # Plain `docker rm` removes only a stopped container. A running one
        # may be a live run in another process namespace on the same Docker.
        if _docker("rm", name, quiet=True) != 0:
            print(f"e2e: container {name} is {state[0]}; is a run under way?")
            return 1
        print(f"e2e: removed container {name}, which a stopped run left", flush=True)
    # The settings the run inside reads. The ports are the container's own.
    settings = [
        f"--env={setting}"
        for setting in (capacity.GROUPS_SETTING, capacity.WAIT_SETTING)
        if os.environ.get(setting, "").strip()
    ]
    inside = ["uv", "run", "python", "scripts/e2e.py"]
    if args.part != (1, 1):
        inside.append(f"--part={args.part[0]}/{args.part[1]}")
    if args.report is not None:
        inside.append(f"--report={IMAGE_REPORT}")
    if args.playwright:
        inside += ["--", *args.playwright]
    try:
        status = _docker(
            "run", "--init", "--network=none", f"--name={name}", *settings, image, *inside
        )
        if args.report is not None:
            # The run inside leaves no report when a group left none, as here.
            _docker("cp", f"{name}:{IMAGE_REPORT}", str(args.report.resolve()), quiet=True)
        if status != 0:
            results = WEB / "test-results"
            shutil.rmtree(results, ignore_errors=True)
            _docker("cp", f"{name}:{IMAGE_TREE}/web/test-results", str(WEB), quiet=True)
            print(f"e2e: the container's traces of a failure are in {results}")
        return status
    finally:
        _docker("rm", "--force", name, quiet=True)


def main(argv: Sequence[str] | None = None) -> int:
    """Run the command and return its exit status."""
    parser = argparse.ArgumentParser(
        prog="e2e.py", description="Run the browser tests, in several groups at once."
    )
    parser.add_argument("--report", type=Path, help="write one JSON report of every group here")
    parser.add_argument(
        "--part",
        type=parse_part,
        default=(1, 1),
        metavar="N/M",
        help=f"run part N of M of the tests; needs {capacity.GROUPS_SETTING}",
    )
    parser.add_argument("playwright", nargs="*", help="arguments for `playwright test`, after --")
    args = parser.parse_args(argv)

    if wants_container():
        return run_in_container(args)
    if args.part != (1, 1) and not os.environ.get(capacity.GROUPS_SETTING, "").strip():
        # A part that measured the machine could split the tests otherwise
        # than the others did, and leave some out.
        parser.error(f"--part needs {capacity.GROUPS_SETTING}, so that the parts agree")
    groups = capacity.wait_for_room()
    specs = [arg for arg in args.playwright if arg.endswith(".spec.ts")]
    if specs and args.part == (1, 1) and groups > len(specs):
        groups = len(specs)
        print(f"e2e: {groups} group(s), one for each spec file named")
    first_port = int(os.environ.get(PORT_SETTING, FIRST_PORT))
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="segl-e2e-groups-") as folder:
        work = Path(folder)
        statuses = run_groups(groups, first_port, args.playwright, work, args.part)
        reports = []
        for index in range(1, groups + 1):
            path = work / f"group-{index}.json"
            if path.is_file():
                reports.append(json.loads(path.read_text(encoding="utf-8")))
        merged = merge_reports(reports)
        if args.report is not None and len(reports) == groups:
            # A group that left no report leaves none here: the reader then
            # fails every row that needs one, which is the truth.
            args.report.write_text(json.dumps(merged), encoding="utf-8")
    minutes = (time.monotonic() - started) / 60
    stats = merged["stats"]
    failed = [index for index, status in enumerate(statuses, start=1) if status != 0]
    number, parts = args.part
    which = f"part {number} of {parts}, " if parts > 1 else ""
    print(
        f"e2e: {which}{groups} group(s) in {minutes:.1f} minutes: "
        f"{stats.get('expected', 0)} passed, {stats.get('unexpected', 0)} failed, "
        f"{stats.get('flaky', 0)} flaky, {stats.get('skipped', 0)} skipped"
    )
    if failed:
        print(f"e2e: group(s) {', '.join(str(index) for index in failed)} failed")
        return 1
    return 0


if __name__ == "__main__":
    # SIGTERM stops the run as Ctrl+C does: the groups are told to stop and
    # waited for. The suite's stop is SIGTERM where interrupts are ignored, in
    # a shell background job (scripts/release_proc.py), and Python's own
    # answer to SIGTERM would end this script and leave the groups running.
    # The script ignores a second signal during that wait.
    with stop_once():
        sys.exit(main())
