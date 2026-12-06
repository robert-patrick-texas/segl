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

"""A stop of scripts/suite.py, scripts/release.py, and scripts/e2e.py by SIGTERM.

A shell background job cannot be sent Ctrl+C, so its stop is SIGTERM. Each
script, sent SIGTERM, stops the commands it started as Ctrl+C does, and waits
for their clean-up. A second signal during that clean-up cannot cut it short
(``release_proc.stop_once``). Each test runs the script in a process of its
own, with a stand-in for its command that writes down each signal it gets.
"""

import contextlib
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import e2e
import harness
import pytest
import release_proc

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"

# The stand-in for a command. It writes down that it started, each signal it
# is sent, and the end of a clean-up that takes a second.
COMMAND = """
import os, signal, sys, time
def write(text):
    with open(os.environ["STAND_IN_SAID"], "a") as said:
        said.write(text + chr(10))
def clean_up(number, _frame):
    write(signal.Signals(number).name)
    time.sleep(1)
    write("cleaned up")
    sys.exit(0)
signal.signal(signal.SIGTERM, clean_up)
# As bash, it cannot act on an interrupt that was ignored when it started.
if signal.getsignal(signal.SIGINT) != signal.SIG_IGN:
    signal.signal(signal.SIGINT, clean_up)
write(f"started {os.getpid()}")
time.sleep(60)
"""

# Runs a script as its command line does, with its command replaced by COMMAND.
DRIVER = """
import signal, sys
from pathlib import Path
scripts, script, mode, work, command_text = sys.argv[1:]
sys.path.insert(0, scripts)
# A shell without job control starts a background job with interrupts ignored
# (`suite.py &` in a script), and every command started from it inherits that.
ignored = mode == "background"
signal.signal(signal.SIGINT, signal.SIG_IGN if ignored else signal.default_int_handler)
import release_proc
release_proc.WATCH_SECONDS = 0.1
release_proc.TERM_SECONDS = 0.3
command = (sys.executable, "-c", command_text)
if script == "suite":
    import suite
    suite.whole_suite = lambda root: (command,)
    sys.exit(suite.main([], root=Path(work)))
if script.startswith("release"):
    import release, release_upgrade
    from release_progress import Progress
    # A watched command, as the suite's, or a plain one, as `git push` or `uv lock`.
    watched = {"progress": Progress()} if script == "release" else {}
    def upgrade(root, runner, sources):
        return runner.run(command, check=False, **watched).returncode
    release_upgrade.upgrade = upgrade
    sys.exit(release.main(["upgrade"], root=Path(work)))
# scripts/e2e.py whole, its `if __name__` too. `npx` on PATH is the stand-in.
import runpy
sys.argv = [f"{scripts}/e2e.py"]
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def _gone(pid: int) -> bool:
    """Report whether a process has ended (a zombie counts as ended)."""
    try:
        state = Path(f"/proc/{pid}/stat").read_text().split(") ", 1)[1][0]
    except FileNotFoundError, ProcessLookupError, IndexError:
        return True
    return state == "Z"


def _group_base() -> int:
    """Return a port base for scripts/e2e.py's one group, with nothing on its ports.

    In a pytest worker the group's ports are all from the worker's own range,
    which no other worker takes ports from.
    """
    ports = harness.worker_ports(os.environ.get("PYTEST_XDIST_WORKER", ""))
    for _ in range(100):
        base = harness.free_port()
        last = base + e2e.PORTS_A_GROUP - 1
        if (ports is None or last in ports) and not e2e.busy_ports([base]):
            return base
    raise RuntimeError("found no base with a free port for each of the group's servers")


def _lines(said: Path, count: int, errors: Path) -> list[str]:
    """Wait until the stand-in has written ``count`` lines. Return them."""
    deadline = time.monotonic() + 10
    while True:
        text = said.read_text() if said.is_file() else ""
        if text.count("\n") >= count:
            return text.splitlines()
        if time.monotonic() > deadline:
            pytest.fail(f"the stand-in wrote {text!r}; the script wrote:\n{errors.read_text()}")
        time.sleep(0.02)


@pytest.mark.parametrize(
    ("script", "mode", "first", "told"),
    [
        ("suite", "foreground", "sigterm", "SIGINT"),
        ("suite", "background", "sigterm", "SIGTERM"),
        ("release", "foreground", "sigterm", "SIGINT"),
        ("release", "background", "sigterm", "SIGTERM"),
        # Ctrl+C, then SIGTERM: one stop as well.
        ("release", "foreground", "ctrl-c", "SIGINT"),
        ("release-plain", "foreground", "sigterm", "SIGINT"),
        ("release-plain", "background", "sigterm", "SIGTERM"),
        # The terminal's interrupt reaches a plain command too: no second one.
        ("release-plain", "foreground", "ctrl-c", "SIGINT"),
        ("e2e", "foreground", "sigterm", "SIGINT"),
    ],
    ids=[
        "suite",
        "suite-in-the-background",
        "release",
        "release-in-the-background",
        "release-after-ctrl-c",
        "release-plain-command",
        "release-plain-command-in-the-background",
        "release-plain-command-after-ctrl-c",
        "e2e",
    ],
)
def test_a_stop_waits_for_the_command_and_a_second_sigterm_changes_nothing(
    tmp_path: Path, script: str, mode: str, first: str, told: str
) -> None:
    # In the foreground the command is told with an interrupt, as on Ctrl+C.
    # In the background it ignores that, and one SIGTERM follows (SG-3). A
    # watched command is a session of its own; a plain one shares the script's
    # process group, which Ctrl+C in a terminal reaches as a whole.
    said = tmp_path / "said"
    errors = tmp_path / "script.stderr"
    environment = {
        **{k: v for k, v in os.environ.items() if k != "PYTEST_XDIST_WORKER"},
        "STAND_IN_SAID": str(said),
    }
    if script == "e2e":
        npx = tmp_path / "npx"
        npx.write_text(f"#!{sys.executable}\n{COMMAND}")
        npx.chmod(0o755)
        environment["PATH"] = f"{tmp_path}{os.pathsep}{environment['PATH']}"
        environment["SEGL_TEST_GROUPS"] = "1"
        environment["SEGL_E2E_PORT"] = str(_group_base())
    driver = [sys.executable, "-c", DRIVER, str(SCRIPTS), script, mode, str(tmp_path), COMMAND]
    with errors.open("w") as stderr:
        process = subprocess.Popen(
            driver,
            stdout=subprocess.DEVNULL,
            stderr=stderr,
            env=environment,
            start_new_session=True,
        )
    command = 0
    try:
        command = int(_lines(said, 1, errors)[0].split()[1])
        if first == "ctrl-c":
            os.killpg(process.pid, signal.SIGINT)
        else:
            process.send_signal(signal.SIGTERM)
        _lines(said, 2, errors)  # the command was told, and its clean-up runs
        process.send_signal(signal.SIGTERM)
        process.wait(timeout=15)

        # The script ended after the command's clean-up, which ran to its end.
        assert said.read_text().splitlines()[1:] == [told, "cleaned up"], errors.read_text()
        assert _gone(command)
        # As after Ctrl+C: Python's answer to SIGTERM would be -SIGTERM.
        assert process.returncode == -signal.SIGINT, errors.read_text()
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        if command and not _gone(command):
            # Without the stop, the command outlives the script.
            os.kill(command, signal.SIGKILL)


# A command that starts a child with its own output, as `git push` starts ssh,
# writes the child's process id down, and ends on an interrupt.
LEAVES_A_CHILD = """
import os, subprocess, sys, time
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
with open(os.environ["STAND_IN_SAID"], "a") as said:
    said.write(f"started {child.pid}" + chr(10))
time.sleep(60)
"""


def test_a_stop_ends_when_the_command_has_ended_though_its_child_holds_the_output(
    tmp_path: Path,
) -> None:
    # The child keeps the command's output open after the command has ended.
    # The script must not wait for that, nor for the child.
    said = tmp_path / "said"
    errors = tmp_path / "script.stderr"
    environment = {**os.environ, "STAND_IN_SAID": str(said)}
    driver = [sys.executable, "-c", DRIVER, str(SCRIPTS), "release-plain", "foreground"]
    with errors.open("w") as stderr:
        process = subprocess.Popen(
            [*driver, str(tmp_path), LEAVES_A_CHILD],
            stdout=subprocess.DEVNULL,
            stderr=stderr,
            env=environment,
            start_new_session=True,
        )
    child = 0
    try:
        child = int(_lines(said, 1, errors)[0].split()[1])
        began = time.monotonic()
        process.send_signal(signal.SIGTERM)
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            pytest.fail("the script still waited 10 seconds after SIGTERM")
        assert time.monotonic() - began < 5
        assert process.returncode == -signal.SIGINT, errors.read_text()
    finally:
        # The command and its child share the script's process group.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        if child and not _gone(child):
            os.kill(child, signal.SIGKILL)


def test_the_block_puts_the_handlers_back() -> None:
    # Tests call a script's main() in pytest's own process.
    before = (signal.getsignal(signal.SIGINT), signal.getsignal(signal.SIGTERM))

    with release_proc.stop_once():
        assert signal.getsignal(signal.SIGTERM) != before[1]

    assert (signal.getsignal(signal.SIGINT), signal.getsignal(signal.SIGTERM)) == before
