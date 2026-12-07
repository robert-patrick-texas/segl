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
for their clean-up. The script ignores a second signal during that clean-up
(``release_proc.stop_once``). Each test runs the script in a process of its
own, with a stand-in for its command that writes down each signal it gets.
Some run it at a terminal (a pty), and some as a job of an interactive bash.
"""

import contextlib
import os
import re
import select
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import e2e
import harness
import pytest
import release_proc
from release_progress import Progress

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
if mode.startswith("terminal"):
    # Its standard input is a terminal: it becomes the session's own, with
    # this process group in its foreground, as a shell runs a command.
    import fcntl, termios
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)
# A shell without job control starts a background job with interrupts ignored
# (`suite.py &` in a script), and every command started from it inherits that.
# `terminal-background` is such a job at a terminal.
ignored = mode.endswith("background")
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
        # Away from a terminal a plain command has a group of its own, and the
        # script tells it once, whoever had the signal: the script alone, as an
        # editor's stop button sends it, or the script's whole group.
        ("release-plain", "foreground", "ctrl-c", "SIGINT"),
        ("release-plain", "foreground", "sigint", "SIGINT"),
        ("release-plain", "foreground", "sigterm-to-the-group", "SIGINT"),
        # At a terminal a plain command shares the script's group. What the
        # whole group had, Ctrl+C among them, the command had too, and it is
        # not told again. After a signal to the script alone, the script tells
        # the command once, with an interrupt.
        ("release-plain", "terminal", "ctrl-c", "SIGINT"),
        ("release-plain", "terminal", "sigint-to-the-group", "SIGINT"),
        ("release-plain", "terminal", "sigterm-to-the-group", "SIGTERM"),
        ("release-plain", "terminal", "sigint", "SIGINT"),
        ("release-plain", "terminal", "sigterm", "SIGINT"),
        # A shell script's background job at a terminal: interrupts ignored.
        ("release-plain", "terminal-background", "sigterm", "SIGTERM"),
        ("release-plain", "terminal-background", "sigterm-to-the-group", "SIGTERM"),
        # A watched command is a session of its own, which Ctrl+C does not reach.
        ("suite", "terminal", "ctrl-c", "SIGINT"),
        ("release", "terminal", "ctrl-c", "SIGINT"),
        ("e2e", "foreground", "sigterm", "SIGINT"),
        ("e2e", "terminal", "ctrl-c", "SIGINT"),
    ],
    ids=[
        "suite",
        "suite-in-the-background",
        "release",
        "release-in-the-background",
        "release-after-ctrl-c",
        "release-plain-command",
        "release-plain-command-in-the-background",
        "release-plain-command-after-sigint-to-the-group",
        "release-plain-command-after-sigint-to-the-script",
        "release-plain-command-after-sigterm-to-the-group",
        "release-plain-command-after-ctrl-c-at-a-terminal",
        "release-plain-command-after-sigint-to-the-group-at-a-terminal",
        "release-plain-command-after-sigterm-to-the-group-at-a-terminal",
        "release-plain-command-after-sigint-to-the-script-at-a-terminal",
        "release-plain-command-after-sigterm-to-the-script-at-a-terminal",
        "release-plain-command-in-the-background-at-a-terminal",
        "release-plain-command-in-the-background-after-sigterm-to-the-group-at-a-terminal",
        "suite-after-ctrl-c-at-a-terminal",
        "release-after-ctrl-c-at-a-terminal",
        "e2e",
        "e2e-after-ctrl-c-at-a-terminal",
    ],
)
def test_a_stop_waits_for_the_command_and_a_second_sigterm_changes_nothing(
    tmp_path: Path, script: str, mode: str, first: str, told: str
) -> None:
    # In the foreground the command is told with an interrupt, as on Ctrl+C.
    # In the background it ignores that, and one SIGTERM follows (SG-3). A
    # watched command is a session of its own. A plain one shares the script's
    # process group at a terminal, and has a group of its own elsewhere.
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
    terminal, its_end = os.openpty() if mode.startswith("terminal") else (-1, -1)
    with errors.open("w") as stderr:
        process = subprocess.Popen(
            driver,
            stdin=its_end if its_end >= 0 else None,
            stdout=subprocess.DEVNULL,
            stderr=stderr,
            env=environment,
            start_new_session=True,
        )
    command = 0
    try:
        command = int(_lines(said, 1, errors)[0].split()[1])
        if script == "release-plain":
            group = process.pid if terminal >= 0 else command
            assert os.getpgid(command) == group, "the plain command's process group"
        if first == "ctrl-c" and terminal >= 0:
            os.write(terminal, b"\x03")  # Ctrl+C, typed at the terminal
        elif first in ("ctrl-c", "sigint-to-the-group"):
            os.killpg(process.pid, signal.SIGINT)
        elif first == "sigint":
            process.send_signal(signal.SIGINT)
        elif first == "sigterm-to-the-group":
            os.killpg(process.pid, signal.SIGTERM)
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
        for end in (terminal, its_end):
            if end >= 0:
                os.close(end)


# A command that asks on the terminal, as ssh-keygen asks for a passphrase: it
# turns the echo off, which a background job may not do, and reads a line.
ASKS = """
import os, termios
def write(text):
    with open(os.environ["STAND_IN_SAID"], "a") as said:
        said.write(text + chr(10))
write(f"started {os.getpid()}")
terminal = os.open("/dev/tty", os.O_RDWR)
before = termios.tcgetattr(terminal)
quiet = termios.tcgetattr(terminal)
quiet[3] &= ~termios.ECHO
termios.tcsetattr(terminal, termios.TCSANOW, quiet)
os.write(terminal, b"passphrase: ")
answer = os.read(terminal, 100).decode().strip()
termios.tcsetattr(terminal, termios.TCSANOW, before)
write(f"answered {answer}")
"""

# Makes the pty on its standard input the terminal of its session, then runs its arguments.
SESSION = """
import fcntl, os, sys, termios
fcntl.ioctl(0, termios.TIOCSCTTY, 0)
os.execvp(sys.argv[1], sys.argv[1:])
"""
PROMPT = b"ready> "


class Shell:
    """An interactive bash at a pty of its own, with job control, as a person runs one."""

    def __init__(self, environment: dict[str, str], log: Path) -> None:
        self.terminal, its_end = os.openpty()
        self.log = log
        bash = ["bash", "--norc", "--noprofile", "--noediting", "-i"]
        self.process = subprocess.Popen(
            [sys.executable, "-c", SESSION, *bash],
            stdin=its_end,
            stdout=its_end,
            stderr=its_end,
            env={**environment, "PS1": PROMPT.decode(), "HISTFILE": "/dev/null", "TERM": "dumb"},
            start_new_session=True,
        )
        os.close(its_end)
        self.seen = b""
        self.wait_for(PROMPT)

    def type(self, text: str) -> None:
        os.write(self.terminal, text.encode())

    def wait_for(self, pattern: bytes) -> re.Match[bytes]:
        """Read what the shell prints until ``pattern`` is in it. Return the match.

        What is read up to the match is used up, so a later wait looks after it.
        """
        deadline = time.monotonic() + 10
        while (found := re.search(pattern, self.seen)) is None:
            left = deadline - time.monotonic()
            ready, _, _ = select.select([self.terminal], [], [], max(left, 0))
            try:
                chunk = os.read(self.terminal, 4096) if ready else b""
            except OSError:  # the shell has ended, and the pty with it
                chunk = b""
            with self.log.open("ab") as log:
                log.write(chunk)
            if not chunk:
                pytest.fail(f"the shell did not print {pattern!r}; see {self.log}")
            self.seen += chunk
        self.seen = self.seen[found.end() :]
        return found

    def foreground(self) -> int:
        """Return the terminal's foreground process group."""
        return os.tcgetpgrp(self.terminal)

    def close(self) -> None:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(self.process.pid, signal.SIGKILL)
        self.process.wait()
        os.close(self.terminal)


def _parent(pid: int) -> int:
    """Return a process's parent."""
    return int(Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()[1])


def _state(pid: int) -> str:
    """Return a process's state: T while it is stopped."""
    return Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()[0]


def _until(done: Callable[[], bool], what: str) -> None:
    """Wait up to 10 seconds for ``done()``, or fail with ``what``."""
    deadline = time.monotonic() + 10
    while not done():
        if time.monotonic() > deadline:
            pytest.fail(f"not after 10 seconds: {what}")
        time.sleep(0.02)


@pytest.mark.skipif(shutil.which("bash") is None, reason="no bash here")
@pytest.mark.parametrize(
    "step",
    ["asks-after-fg", "kill-%1", "ctrl-c-after-fg", "kill-%1-twice", "ctrl-c-after-fg-twice"],
)
def test_a_shell_job_can_ask_after_fg_and_each_stop_of_the_job_reaches_it_once(
    tmp_path: Path, step: str
) -> None:
    # A plain command shares the script's process group as a background job
    # too: the shell's job. A command that asks on the terminal stops the job,
    # and `fg` lets it ask. `kill %1` and Ctrl+C reach the whole job, the
    # command among them, and the script sends nothing more. So a second one
    # reaches the command again, as it would without the script.
    said = tmp_path / "said"
    driver = tmp_path / "driver.py"
    driver.write_text(DRIVER)
    command = tmp_path / "command.py"
    command.write_text(ASKS if step == "asks-after-fg" else COMMAND)
    environment = {**os.environ, "STAND_IN_SAID": str(said)}
    shell = Shell(environment, tmp_path / "shell.log")
    started = script = 0
    try:
        job = [sys.executable, str(driver), str(SCRIPTS), "release-plain", "job", str(tmp_path)]
        shell.type(f'{shlex.join(job)} "$(cat {shlex.quote(str(command))})" &\n')
        started = int(_lines(said, 1, shell.log)[0].split()[1])
        script = _parent(started)
        if step == "asks-after-fg":
            # A background job that touches the terminal is stopped, all of it.
            _until(lambda: _state(started) == "T", "the command stopped to ask")
            shell.type("fg\n")
            _until(
                lambda: shell.foreground() == os.getpgid(started) and _state(started) != "T",
                "the command has the terminal after fg",
            )
            shell.type("secret\n")

            assert _lines(said, 2, shell.log)[1] == "answered secret"
            shell.type('echo "status=$?"\n')
            assert shell.wait_for(rb"status=(\d+)")[1] == b"0"
            return
        stop = "kill %1\n" if step.startswith("kill-%1") else "\x03"  # Ctrl+C
        if stop == "\x03":
            shell.type("fg\n")
            _until(lambda: shell.foreground() == os.getpgid(script), "the job after fg")
        shell.type(stop)
        _lines(said, 2, shell.log)  # the command was told, and its clean-up runs
        told = ["SIGTERM" if stop == "kill %1\n" else "SIGINT"]
        if step.endswith("twice"):
            shell.type(stop)  # a second stop, to the whole job again
            told *= 2
        else:
            os.kill(script, signal.SIGTERM)  # a second signal, to the script alone
        _until(lambda: _gone(script), "the script ended")

        assert said.read_text().splitlines()[1:] == [*told, "cleaned up"]
        assert _gone(started)
    finally:
        for pid in (started, script):
            if pid and not _gone(pid):
                os.kill(pid, signal.SIGKILL)
        shell.close()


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
        # The command and its child share a process group of their own.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        if child and not _gone(child):
            with contextlib.suppress(ProcessLookupError):
                os.killpg(os.getpgid(child), signal.SIGKILL)


def test_the_witness_shows_a_stop_signal_sent_to_it_and_ends_with_its_block() -> None:
    with release_proc._Witness() as witness:
        pid = witness.process.pid
        assert not witness.saw(signal.SIGTERM)

        os.kill(pid, signal.SIGTERM)

        assert witness.saw(signal.SIGTERM)
        assert not witness.saw(signal.SIGINT)
        assert witness.process.poll() is None, "it blocks the signal, which stays pending"
    assert _gone(pid)


def test_the_block_puts_the_handlers_back() -> None:
    # Tests call a script's main() in pytest's own process.
    before = (signal.getsignal(signal.SIGINT), signal.getsignal(signal.SIGTERM))

    with release_proc.stop_once():
        assert signal.getsignal(signal.SIGTERM) != before[1]

    assert (signal.getsignal(signal.SIGINT), signal.getsignal(signal.SIGTERM)) == before


# A script run as the suite runs scripts/e2e.py: a watched command, a session
# of its own. It runs a plain command, as e2e.py runs `docker run`, which then
# has a process group of its own, and it waits long for that command to stop.
NESTED = """
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import release_proc
release_proc.STOP_SECONDS = 60
release_proc.Runner(Path(sys.argv[2])).run([sys.executable, "-c", sys.argv[3]], check=False)
"""
# A plain command that does not stop on an interrupt, as a hung one would not.
STUBBORN = """
import os, signal, time
signal.signal(signal.SIGINT, signal.SIG_IGN)
with open(os.environ["STAND_IN_SAID"], "a") as said:
    said.write(f"started {os.getpid()}" + chr(10))
time.sleep(60)
"""


def test_the_kill_of_a_watched_command_ends_what_it_started_in_groups_of_their_own(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(release_proc, "STOP_SECONDS", 1.0)
    monkeypatch.setattr(release_proc, "WATCH_SECONDS", 0.1)
    said = tmp_path / "said"
    errors = tmp_path / "script.stderr"
    errors.write_text("(the output goes to the runner)")
    monkeypatch.setenv("STAND_IN_SAID", str(said))
    cancel = threading.Event()
    results: list[release_proc.Result] = []
    nested = [sys.executable, "-c", NESTED, str(SCRIPTS), str(tmp_path), STUBBORN]
    runner = release_proc.Runner(tmp_path)

    def run() -> None:
        results.append(runner.run(nested, check=False, progress=Progress(), cancel=cancel))

    thread = threading.Thread(target=run)
    thread.start()
    command = 0
    try:
        command = int(_lines(said, 1, errors)[0].split()[1])
        assert os.getpgid(command) == command, "away from a terminal, a group of its own"

        cancel.set()  # the interrupt, then the kill a second later
        thread.join(timeout=15)

        assert results and results[0].stopped
        deadline = time.monotonic() + 5
        while not _gone(command) and time.monotonic() < deadline:
            time.sleep(0.05)
        assert _gone(command), "the plain command outlived the kill of its script"
    finally:
        cancel.set()
        thread.join(timeout=15)
        if command and not _gone(command):
            os.kill(command, signal.SIGKILL)
