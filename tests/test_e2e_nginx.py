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

"""``tests/e2e_nginx.py``, the nginx that ``web/playwright.config.ts`` starts
in front of segl for the browser tests.

Playwright only reports that its servers did not start, so the script is
checked here: one nginx for each site example, a line on stdout when both
answer, and nothing left running after SIGTERM.
"""

import contextlib
import os
import signal
import socket
import ssl
import subprocess
import sys
import time
from pathlib import Path

import e2e_nginx
import harness
import pytest
from harness import ROOT


def _listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def _get(port: int, path: str) -> harness.Reply:
    """GET over TLS by address, as the browser tests do. The certificate names the sites."""
    insecure = ssl.create_default_context()
    insecure.check_hostname = False
    insecure.verify_mode = ssl.CERT_NONE
    return harness.fetch(port, path, site="127.0.0.1", tls=insecure)


def test_each_site_example_is_served_on_its_own_port_until_sigterm(tmp_path: Path) -> None:
    harness.nginx_tools_or_skip()
    board_port, root_port = harness.free_port(), harness.free_port()
    with harness.running_segl(tmp_path / "segl") as segl:
        command = [sys.executable, str(ROOT / "tests" / "e2e_nginx.py")]
        command += ["--prefix", str(tmp_path / "proxy"), "--upstream-port", str(segl.port)]
        command += ["--board-port", str(board_port), "--root-port", str(root_port)]
        # Outside a worker, as Playwright starts it: the script then asks the system
        # for its redirect ports. As this worker it would start the worker's turn
        # again, and could hand nginx the two ports above a second time.
        outside = {k: v for k, v in os.environ.items() if k != "PYTEST_XDIST_WORKER"}
        errors_file = tmp_path / "e2e_nginx.stderr"
        with errors_file.open("wb") as stderr:
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=stderr, env=outside)
        try:
            assert process.stdout is not None
            ready = process.stdout.readline().decode()
            # Without the line the script has ended, and its stderr says why.
            assert ready.startswith(e2e_nginx.READY), ready + errors_file.read_text()
            assert f"https://127.0.0.1:{board_port}/board/" in ready
            assert f"https://127.0.0.1:{root_port}/" in ready

            # segl at /board/ on one port, and at the host root on the other.
            assert _get(board_port, "/board/api/v1/health").json() == {"status": "ok"}
            assert _get(root_port, "/api/v1/health").json() == {"status": "ok"}
            redirect = _get(board_port, "/board")
            assert (redirect.status, redirect.headers["Location"]) == (301, "/board/")
            # Outside the mount, nginx answers and segl is not asked.
            assert _get(board_port, "/api/v1/health").status == 404
            assert "/board/api/v1/health" not in segl.log()
        finally:
            process.send_signal(signal.SIGTERM)
            process.communicate(timeout=20)

    errors = errors_file.read_text()
    assert process.returncode == 0, errors
    assert "Traceback" not in errors
    assert not _listening(board_port)
    assert not _listening(root_port)
    # The shipped files were copied, not edited.
    assert (
        tmp_path / "proxy" / harness.BOARD_SITE / "snippets" / "segl-proxy.conf"
    ).read_bytes() == (harness.NGINX_FILES / "segl-proxy.conf").read_bytes()


def _signal_again_and_again(group: int, times: int, apart_ns: int) -> None:
    """Send SIGTERM to a process group ``times`` times, ``apart_ns`` nanoseconds apart."""
    began = time.perf_counter_ns()
    for index in range(times):
        while time.perf_counter_ns() - began < index * apart_ns:
            pass  # A sleep this short would take far longer than asked.
        os.killpg(group, signal.SIGTERM)


def test_stop_signals_back_to_back_end_the_script_at_once(tmp_path: Path) -> None:
    # Playwright signals the whole process group, and `uv run` passes the signal
    # on again, so a second can come while the first one's handler runs. A
    # handler that took a lock then waited on it for ever: on 2026-12-06, 30 of
    # 30 runs hung with signals 10 microseconds apart.
    harness.nginx_tools_or_skip()
    outside = {k: v for k, v in os.environ.items() if k != "PYTEST_XDIST_WORKER"}
    for trial in range(10):
        board_port, root_port = harness.free_port(), harness.free_port()
        command = [sys.executable, str(ROOT / "tests" / "e2e_nginx.py")]
        command += ["--prefix", str(tmp_path / f"proxy-{trial}")]
        command += ["--upstream-port", str(harness.free_port())]
        command += ["--board-port", str(board_port), "--root-port", str(root_port)]
        errors_file = tmp_path / f"e2e_nginx-{trial}.stderr"
        with errors_file.open("wb") as stderr:
            # A group of its own, as Playwright's, and one the test can kill.
            process = subprocess.Popen(
                command, stdout=subprocess.PIPE, stderr=stderr, env=outside, start_new_session=True
            )
        with process:
            try:
                assert process.stdout is not None
                ready = process.stdout.readline().decode()
                assert ready.startswith(e2e_nginx.READY), ready + errors_file.read_text()

                _signal_again_and_again(process.pid, times=50, apart_ns=10_000)
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pytest.fail(f"run {trial + 1} did not stop 5 seconds after the signals")

                errors = errors_file.read_text()
                assert process.returncode == 0, errors
                assert "Traceback" not in errors
                assert not _listening(board_port)
                assert not _listening(root_port)
            finally:
                # Whatever a failure left: the script, and its nginx.
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)


def test_without_nginx_the_script_says_why_and_fails(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    monkeypatch.setattr(harness, "find_nginx_tools", lambda: "nginx is not installed")
    argv = ["--prefix", str(tmp_path), "--upstream-port", "1", "--board-port", "2"]

    assert e2e_nginx.main([*argv, "--root-port", "3"]) == 1
    assert "nginx is not installed" in capsys.readouterr().err
