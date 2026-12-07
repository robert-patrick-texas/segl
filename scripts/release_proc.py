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

"""Run the commands a release needs: git, gh, uv, npm, and cloc.

Every command is an argument list and never passes through a shell. Tests
replace the runner with a fake, so no test talks to GitHub or pushes.
The pattern follows Sunstone's tools/release.
"""

from __future__ import annotations

import contextlib
import os
import queue
import signal
import subprocess
import threading
import time
from collections.abc import Generator, Sequence
from dataclasses import dataclass
from pathlib import Path
from types import FrameType

from release_progress import Progress

# How often a watched command that prints nothing is looked at.
WATCH_SECONDS = 1.0
# How long a watched command that was told to stop has before it is killed.
# scripts/e2e.py gives its groups 20 seconds to stop their servers.
STOP_SECONDS = 30.0
# Where interrupts are ignored, how long after the interrupt SIGTERM follows.
TERM_SECONDS = 2.0


class CommandError(RuntimeError):
    """A command was missing or exited with a status other than 0."""


@dataclass(frozen=True)
class Result:
    """The exit status and output of one finished command."""

    returncode: int
    stdout: str = ""
    stderr: str = ""
    # Ended because it was told to stop (`cancel`), not on its own.
    stopped: bool = False

    @property
    def output(self) -> str:
        """Return standard output followed by standard error."""
        return self.stdout + self.stderr


class Runner:
    """Runs commands in the repository."""

    def __init__(self, cwd: Path) -> None:
        self.cwd = cwd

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
        """Run one command and wait for it.

        Args:
            argv: The program and its arguments.
            check: Raise when the exit status is not 0.
            capture: Keep the output. False leaves it on the terminal, for a
                program that asks something there, such as a passphrase.
            stdin: Text to give the program on its standard input.
            progress: Is given each line of output as it comes, for a command
                that takes minutes. The output is kept all the same, with
                standard error among standard output, in the order written.
            cancel: Stops a watched command when it is set: the suite stops
                the commands beside one that failed.

        Raises:
            CommandError: When the program is missing, or exits with a status
                other than 0 while ``check`` is true.
        """
        if progress is not None:
            return self._watched(argv, check, stdin, progress, cancel)
        pipe = subprocess.PIPE if capture else None
        # At a terminal the command shares the script's process group, in the
        # foreground and in a background job: the shell's `fg` brings both
        # back, and a program such as ssh-keygen asks for a passphrase there.
        # A witness in the group tells whether a stop reached the command too.
        # Elsewhere the command gets a group of its own, as a watched command
        # does, so a signal sent to the script's group does not reach it.
        shared = _at_a_terminal()
        with _Witness() if shared else contextlib.nullcontext() as witness:
            try:
                process = subprocess.Popen(
                    list(argv),
                    cwd=self.cwd,
                    stdin=subprocess.PIPE if stdin is not None else None,
                    stdout=pipe,
                    stderr=pipe,
                    text=True,
                    process_group=None if shared else 0,
                )
            except FileNotFoundError as exc:
                raise CommandError(f"command not found: {argv[0]}") from exc
            try:
                stdout, stderr = process.communicate(stdin)
            except BaseException as exc:
                # Stopped as a watched command is, and waited for. A stop that
                # reached the script's whole group, as Ctrl+C at the terminal
                # does, reached the command too, so it is not told again. A
                # stop that reached the script alone is passed on once.
                number = _stopped_by or signal.SIGINT
                stopped = isinstance(exc, KeyboardInterrupt)
                had = number if stopped and witness is not None and witness.saw(number) else None
                stop = _Stop(process, group=not shared, had=had)
                stop.tell()
                while True:
                    try:
                        process.communicate(timeout=0.1)
                        break
                    except subprocess.TimeoutExpired:
                        # A child of the command can hold its output open after
                        # the command has ended: then the wait ends here.
                        if process.poll() is not None:
                            break
                        stop.tell()
                raise
        returncode = process.returncode
        result = Result(returncode, stdout or "", stderr or "")
        if check and returncode != 0:
            last = result.stderr.strip().splitlines()[-1:]
            suffix = f": {last[0]}" if last else ""
            raise CommandError(f"{' '.join(argv[:3])} exited with status {returncode}{suffix}")
        return result

    def _watched(
        self,
        argv: Sequence[str],
        check: bool,
        stdin: str | None,
        progress: Progress,
        cancel: threading.Event | None,
    ) -> Result:
        """Run one command and hand each line it prints to ``progress``.

        The command runs in a process group of its own, so that a stop reaches
        what it started too: pytest's workers, and the browser tests' servers.
        """
        try:
            process = subprocess.Popen(
                list(argv),
                cwd=self.cwd,
                stdin=subprocess.PIPE if stdin is not None else None,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                errors="replace",
                # Python holds its output back from a pipe otherwise.
                env={**os.environ, "PYTHONUNBUFFERED": "1"},
                start_new_session=True,
            )
        except FileNotFoundError as exc:
            raise CommandError(f"command not found: {argv[0]}") from exc
        assert process.stdout is not None
        output = process.stdout
        lines: queue.Queue[str | None] = queue.Queue()

        def read() -> None:
            for line in output:
                lines.put(line)
            lines.put(None)

        threading.Thread(target=read, daemon=True).start()
        kept: list[str] = []
        stop = _Stop(process)
        try:
            if stdin is not None and process.stdin is not None:
                process.stdin.write(stdin)
                process.stdin.close()
            while True:
                if cancel is not None and cancel.is_set():
                    stop.tell()
                try:
                    line = lines.get(timeout=WATCH_SECONDS)
                except queue.Empty:
                    progress.tick()
                    continue
                if line is None:
                    break
                kept.append(line)
                progress.line(line)
            returncode = process.wait()
        except BaseException:
            stop.tell()
            while process.poll() is None:
                time.sleep(0.1)
                stop.tell()
            raise
        result = Result(returncode, "".join(kept), stopped=stop.told is not None)
        if stop.told is not None:
            # Whatever it started that has not stopped by now is ended here.
            _signal(process, signal.SIGKILL)
        if check and returncode != 0:
            last = result.stdout.strip().splitlines()[-1:]
            suffix = f": {last[0]}" if last else ""
            raise CommandError(f"{' '.join(argv[:3])} exited with status {returncode}{suffix}")
        return result


def _signal(process: subprocess.Popen[str], number: int) -> None:
    """Send a signal to a command's process group.

    A kill also ends the rest of a watched command's session: what it started
    in process groups of their own, as scripts/e2e.py starts `docker run`.
    """
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, number)
    if number == signal.SIGKILL:
        for pid in _session(process.pid):
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.kill(pid, signal.SIGKILL)


def _session(leader: int) -> list[int]:
    """Return the processes of the session ``leader`` leads, from /proc: none elsewhere."""
    members = []
    for entry in Path("/proc").glob("[0-9]*"):
        try:
            # After the command's name: state, parent, process group, session.
            fields = (entry / "stat").read_text().rpartition(")")[2].split()
        except OSError:
            continue
        if len(fields) > 3 and fields[3] == str(leader):
            members.append(int(entry.name))
    return members


# The signal that stopped the script inside ``stop_once``, or None.
_stopped_by: int | None = None


@contextlib.contextmanager
def stop_once() -> Generator[None]:
    """Stop on SIGTERM as on Ctrl+C while the block runs, and on the first stop only.

    A shell background job cannot be sent Ctrl+C, so its stop is SIGTERM.
    Python's own answer to SIGTERM ends the script at once, and the commands
    it started run on: each is a session of its own. Here the first SIGTERM
    or interrupt raises KeyboardInterrupt, and the script stops its commands
    as it does on Ctrl+C. The script ignores a signal after that: it would
    cut short the clean-up the first one started. At a terminal a short
    command shares the script's group, so a second stop sent to the whole
    group, a second Ctrl+C or ``kill %1``, reaches the command again, as it
    would without the script. Where interrupts are ignored
    they stay so, since the commands inherit that and ``_Stop`` asks for it.
    """
    global _stopped_by

    def stop(number: int, _frame: FrameType | None) -> None:
        global _stopped_by
        if _stopped_by is None:
            _stopped_by = number
            raise KeyboardInterrupt

    before = {number: signal.getsignal(number) for number in (signal.SIGINT, signal.SIGTERM)}
    replaced = [number for number, handler in before.items() if handler != signal.SIG_IGN]
    try:
        for number in replaced:
            signal.signal(number, stop)
        yield
    finally:
        for number in replaced:
            signal.signal(number, before[number])
        _stopped_by = None


def _at_a_terminal() -> bool:
    """Report whether this process has a terminal, where its process group is a shell's job."""
    try:
        os.close(os.open("/dev/tty", os.O_RDONLY))
    except OSError:
        return False
    return True


class _Witness:
    """A process beside a plain command, in the script's group, that shows who had a stop.

    Linux sends a signal meant for a process group to each process in it:
    Ctrl+C at a terminal, `kill %1` at a shell, or kill() of the group. The
    witness blocks SIGINT and SIGTERM, so either stays pending there, and
    /proc shows it. A stop that reached the witness reached the command.
    Nothing else tells: si_code is SI_KERNEL for Ctrl+C, but SI_USER for a
    kill() of the script alone and of its whole group alike.
    """

    def __init__(self) -> None:
        # It inherits the signals this thread blocks while it starts. Its
        # input is a pipe from the script, so it ends when a kill ends the script.
        before = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGINT, signal.SIGTERM})
        try:
            self.process = subprocess.Popen(
                ["cat"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL
            )
        finally:
            signal.pthread_sigmask(signal.SIG_SETMASK, before)

    def __enter__(self) -> _Witness:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.process.kill()
        self.process.wait()
        if self.process.stdin is not None:
            self.process.stdin.close()

    def saw(self, number: int) -> bool:
        """Report whether signal ``number`` reached the witness.

        It looks again a moment later: the kernel sends a group's signal to
        each process in turn, and the script may have its own first.
        """
        for wait in (0.0, 0.05):
            time.sleep(wait)
            try:
                lines = Path(f"/proc/{self.process.pid}/status").read_text().splitlines()
            except OSError:
                return False
            pending = [line.split()[1] for line in lines if line.startswith("ShdPnd:")]
            if pending and int(pending[0], 16) >> (number - 1) & 1:
                return True
        return False


def _interrupts_are_ignored() -> bool:
    """Report whether SIGINT is ignored here, and so in every command started from here.

    A shell without job control starts a background job that way (`suite.py &`
    in a script). Python then sets no handler of its own, and neither Python
    nor bash can catch a signal that was ignored when it started.
    """
    return signal.getsignal(signal.SIGINT) == signal.SIG_IGN


class _Stop:
    """The stop of one command: Ctrl+C first, and a kill after a while.

    A watched command is a session of its own, and each signal goes to its
    process group. So does a plain command's away from a terminal, where it
    has a group of its own. At a terminal a plain command shares the script's
    process group, so each goes to the command alone. ``had`` is the signal
    it had already, sent to the script's whole group, as Ctrl+C is.
    """

    def __init__(
        self, process: subprocess.Popen[str], *, group: bool = True, had: int | None = None
    ) -> None:
        self.process = process
        self.group = group
        # When the command was first told to stop, or None while it was not.
        self.told: float | None = time.monotonic() if had else None
        # A SIGTERM it had already needs none after it.
        self._terminated = had == signal.SIGTERM

    def _send(self, number: int) -> None:
        if self.group:
            _signal(self.process, number)
        else:
            self.process.send_signal(number)

    def tell(self) -> None:
        """Tell the command to stop. Call it again for as long as the command runs.

        The interrupt comes first, as Ctrl+C would. Where interrupts are
        ignored the command cannot act on it, so SIGTERM follows, once: a
        second signal would cut short a clean-up the first one started. A
        command that is still there after ``STOP_SECONDS`` is killed.
        """
        now = time.monotonic()
        if self.told is None:
            self._send(signal.SIGINT)
            self.told = now
        elif now - self.told >= STOP_SECONDS:
            self._send(signal.SIGKILL)
        elif not self._terminated and now - self.told >= TERM_SECONDS and _interrupts_are_ignored():
            self._send(signal.SIGTERM)
            self._terminated = True
