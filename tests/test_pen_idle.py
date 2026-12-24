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

"""The pen frees itself (T20, D-004; docs/API.md, "Diagram mode").

The server frees slot 9's pen when the room has taken nothing a person does
from its holder for 10 minutes: no patch, cursor, view, or selection. A take
starts the time, and each of those from the holder starts it again. Freeing
is a give-back, with ``"reason": "idle"``. First the room alone, on a clock the
test sets, asked as the timer asks it. Then the timer in ``Rooms``, on the
event loop, and the socket.
"""

import asyncio
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from harness import DIAGRAM_SLOT, make_settings
from test_diagram import ONE, Browser, numbered_patch
from test_follow import joined, received
from test_selection import crowd

from segl import diagram
from segl.app import create_app
from segl.assets import AssetStore
from segl.collab import Rooms
from segl.diagram import EMPTY_DIAGRAM, DiagramRoom
from segl.repository import Repository

# The time docs/API.md gives, written here and not read from segl, so that a
# change to segl's constant fails a test.
TEN_MINUTES = 600
START = 1000.0
TAKE = {"type": "pen", "take": True}
GIVE_BACK = {"type": "pen", "take": False}
FREED = {"type": "pen", "holder": None, "reason": "idle"}
VIEW = {"x": 0, "y": 0, "width": 800, "height": 600, "page": "segl-page-1"}

# What a person does, as a page sends it: from the holder, each starts the time again.
ACTS = {
    "patch": {
        "type": "patch",
        "epoch": 1,
        "base": 0,
        "pid": "p1",
        "patch": {},
        "checksum": None,
        "xml": ONE,
    },
    "cursor": {"type": "presence", "cursor": {"x": 1, "y": 2, "page": "segl-page-1"}},
    "no cursor": {"type": "presence", "cursor": None},
    "view": {"type": "view", "view": VIEW},
    "selection": {"type": "selection", "selection": {"page": "segl-page-1", "cells": ["2"]}},
    "no selection": {"type": "selection", "selection": None},
}

# The holder follows the other browser on the slot: the test puts in its id.
FOLLOW_THE_OTHER = {"type": "follow", "connectionId": "the other"}

# What does not start it again, from the holder: what a page sends by itself,
# and a message the room refused.
NOT_ACTS = {
    "copy": {"type": "copy", "epoch": 1, "base": 0, "xml": ONE},
    "reload": {"type": "reload"},
    "rename": {"type": "rename", "displayName": "Alpha"},
    "follow": FOLLOW_THE_OTHER,
    "stop following": {"type": "follow", "connectionId": None},
    "follow nobody": {"type": "follow", "connectionId": "nobody"},
    "bad patch": {**ACTS["patch"], "pid": ""},
    "patch of another epoch": {**ACTS["patch"], "epoch": 0},
    "bad cursor": {"type": "presence", "cursor": {"x": "1", "y": 2}},
    "bad view": {"type": "view", "view": {**VIEW, "width": 0}},
    "bad selection": {"type": "selection", "selection": {"page": "p", "cells": []}},
    "unknown type": {"type": "lasso"},
}


class Clock:
    """A monotonic clock that the test moves."""

    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> float:
        return self.now

    def at(self, seconds: float) -> None:
        """Set the clock to ``seconds`` after the start."""
        self.now = START + seconds


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def room(clock: Clock) -> DiagramRoom:
    return DiagramRoom(DIAGRAM_SLOT, "Workspace 9", 1, EMPTY_DIAGRAM, start="s", clock=clock)


def pen_messages(browser: Browser) -> list[dict[str, Any]]:
    return [message for message in browser.take() if message["type"] == "pen"]


def taken(room: DiagramRoom, *browsers: Browser) -> None:
    """The first browser takes the pen, and nothing waits for any of them."""
    browsers[0].send(TAKE)
    assert room.pen is browsers[0].connection
    for browser in browsers:
        browser.take()


# The time, and the message.


def test_the_pen_is_held_until_ten_minutes_after_the_take_and_then_frees_itself(
    room: DiagramRoom, clock: Clock
) -> None:
    holder, other, viewer = crowd(room, 3, viewers=(2,))
    taken(room, holder, other, viewer)
    assert diagram.PEN_IDLE_SECONDS == TEN_MINUTES
    assert room.pen_idle_in() == TEN_MINUTES

    clock.at(TEN_MINUTES - 1)
    assert room.free_idle_pen() == 1
    assert room.pen is holder.connection
    assert holder.take() == other.take() == viewer.take() == []

    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None

    assert room.pen is None
    assert room.pen_idle_in() is None
    # To every connection, the holder too, which may say why.
    assert holder.take() == other.take() == viewer.take() == [FREED]
    # Asked again, the room has nothing more to say.
    clock.at(2 * TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert holder.take() == other.take() == []


def test_a_late_timer_frees_the_pen_at_once(room: DiagramRoom, clock: Clock) -> None:
    holder, other = crowd(room, 2)
    taken(room, holder, other)

    # The host was busy, and the timer fired late.
    clock.at(TEN_MINUTES + 50)

    assert room.pen_idle_in() == 0
    assert room.free_idle_pen() is None
    assert pen_messages(other) == [FREED]


def test_a_pen_that_frees_itself_is_free_for_a_later_browser(
    room: DiagramRoom, clock: Clock
) -> None:
    (holder,) = crowd(room, 1)
    taken(room, holder)
    clock.at(TEN_MINUTES)
    room.free_idle_pen()

    assert Browser(room).take()[0]["pen"] is None


@pytest.mark.parametrize("act", ACTS.values(), ids=ACTS.keys())
def test_what_the_holder_does_starts_the_time_again(
    room: DiagramRoom, clock: Clock, act: dict[str, Any]
) -> None:
    holder, other = crowd(room, 2)
    taken(room, holder, other)

    clock.at(300)
    holder.send(act)

    assert holder.errors() == []
    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() == 300
    clock.at(300 + TEN_MINUTES - 1)
    assert room.free_idle_pen() == 1
    assert room.pen is holder.connection
    assert pen_messages(other) == []
    clock.at(300 + TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert pen_messages(other) == [FREED]


@pytest.mark.parametrize("act", ACTS.values(), ids=ACTS.keys())
def test_what_another_connection_does_does_not(
    room: DiagramRoom, clock: Clock, act: dict[str, Any]
) -> None:
    holder, other, viewer = crowd(room, 3, viewers=(2,))
    taken(room, holder, other, viewer)

    clock.at(300)
    other.send(act)
    viewer.send(act)

    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert pen_messages(holder) == [FREED]


@pytest.mark.parametrize("message", NOT_ACTS.values(), ids=NOT_ACTS.keys())
def test_what_a_page_sends_by_itself_or_a_refused_message_does_not(
    room: DiagramRoom, clock: Clock, message: dict[str, Any]
) -> None:
    holder, other = crowd(room, 2)
    taken(room, holder, other)

    clock.at(300)
    if message is FOLLOW_THE_OTHER:
        message = {**message, "connectionId": other.id}
    holder.send(message)

    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert pen_messages(other) == [FREED]


def test_a_patch_too_large_for_the_slot_does_not_start_the_time_again(clock: Clock) -> None:
    limit = len(json.dumps(EMPTY_DIAGRAM))
    room = DiagramRoom(
        DIAGRAM_SLOT, "Workspace 9", 1, EMPTY_DIAGRAM, max_scene_bytes=limit, start="s", clock=clock
    )
    (holder,) = crowd(room, 1)
    taken(room, holder)

    clock.at(300)
    holder.patch("big", 0, EMPTY_DIAGRAM + "x" * 10)

    assert holder.errors() == ["scene_too_large"]
    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None


def test_the_holders_copy_is_taken_and_does_not_start_the_time_again(
    room: DiagramRoom, clock: Clock
) -> None:
    (holder,) = crowd(room, 1)
    taken(room, holder)

    clock.at(300)
    holder.copy(0, ONE)

    assert (room.xml, room.dirty) == (ONE, True)
    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None


# A give-back, a leave, and a take.


def test_a_give_back_sends_one_pen_and_the_time_later_sends_none(
    room: DiagramRoom, clock: Clock
) -> None:
    holder, other = crowd(room, 2)
    taken(room, holder, other)

    clock.at(10)
    holder.send(GIVE_BACK)

    assert pen_messages(holder) == pen_messages(other) == [{"type": "pen", "holder": None}]
    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert holder.take() == other.take() == []


def test_a_leave_sends_one_pen_and_the_time_later_sends_none(
    room: DiagramRoom, clock: Clock
) -> None:
    holder, other = crowd(room, 2)
    taken(room, holder, other)

    clock.at(10)
    room.leave(holder.connection)

    assert other.take() == [
        {"type": "pen", "holder": None},
        {"type": "presence-end", "connectionId": holder.id},
    ]
    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert other.take() == []


def test_a_take_by_another_starts_the_time_for_the_new_holder(
    room: DiagramRoom, clock: Clock
) -> None:
    first, second, watcher = crowd(room, 3)
    taken(room, first, second, watcher)

    clock.at(300)
    second.send(TAKE)
    # The one who held it before acts, and that counts for nothing now.
    clock.at(400)
    first.send(ACTS["cursor"])

    clock.at(TEN_MINUTES)
    assert room.free_idle_pen() == 300
    clock.at(300 + TEN_MINUTES - 1)
    assert room.free_idle_pen() == 1
    assert pen_messages(watcher) == [{"type": "pen", "holder": second.id}]
    clock.at(300 + TEN_MINUTES)
    assert room.free_idle_pen() is None
    assert pen_messages(watcher) == [FREED]


def test_after_the_pen_frees_itself_anyone_who_may_edit_changes_the_diagram(
    room: DiagramRoom, clock: Clock
) -> None:
    holder, other, viewer = crowd(room, 3, viewers=(2,))
    taken(room, holder, other, viewer)
    clock.at(TEN_MINUTES)
    room.free_idle_pen()
    for browser in (holder, other, viewer):
        browser.take()

    other.patch("o1", 0, ONE)
    holder.patch("h1", 1, ONE)
    viewer.patch("v1", 2, ONE)

    assert holder.errors() == other.errors() == []
    assert viewer.errors() == ["view_only"]
    assert [patch.pid for patch in room.patches] == ["o1", "h1"]
    # And anyone who may edit takes the pen, which starts the time again.
    clock.at(TEN_MINUTES + 5)
    other.send(TAKE)
    assert pen_messages(holder) == [{"type": "pen", "holder": other.id}]
    assert room.pen_idle_in() == TEN_MINUTES


def test_the_room_says_when_the_pen_is_taken_and_at_no_other_time(room: DiagramRoom) -> None:
    takes: list[str] = []
    first, second, viewer = crowd(room, 3, viewers=(2,))
    room.on_take = lambda: takes.append("take")

    first.send(TAKE)
    first.send(TAKE)
    viewer.send(TAKE)
    second.send(TAKE)
    first.send(GIVE_BACK)
    second.send(GIVE_BACK)
    second.send({"type": "pen", "take": "yes"})

    # A take by the holder changes nothing, and is not one.
    assert takes == ["take", "take"]


# The timer, on the event loop.


async def until(condition: Callable[[], bool]) -> None:
    """Wait for ``condition``, and fail the test rather than wait for ever."""
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.005)


def test_one_timer_frees_the_pen_and_waits_again_when_the_holder_acted(
    repository: Repository, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The timer waits these real seconds. The room counts on the test's clock.
    monkeypatch.setattr(diagram, "PEN_IDLE_SECONDS", 0.05)
    clock = Clock()

    async def main() -> list[dict[str, Any]]:
        rooms = Rooms(repository, make_settings(), AssetStore(tmp_path / "assets"))
        room = await rooms.room(DIAGRAM_SLOT)
        assert isinstance(room, DiagramRoom)
        room._clock = clock
        first, second = crowd(room, 2)
        loop = asyncio.get_running_loop()

        before = loop.time()
        first.send(TAKE)
        timer = rooms._pen_timers.get(DIAGRAM_SLOT)
        assert timer is not None
        # Set for the whole time, from the take.
        assert before + 0.05 <= timer.when() <= loop.time() + 0.05
        # One timer at most: a give-back and another take keep it.
        first.send(GIVE_BACK)
        second.send(TAKE)
        assert rooms._pen_timers.get(DIAGRAM_SLOT) is timer
        # The new holder acts before the timer fires, so it fires early.
        clock.at(0.025)
        second.send(ACTS["cursor"])
        clock.at(0.05)
        await until(lambda: rooms._pen_timers.get(DIAGRAM_SLOT) is not timer)
        again = rooms._pen_timers.get(DIAGRAM_SLOT)
        assert again is not None
        assert room.pen is second.connection
        # Set again, once the first fired, for what the room says is left:
        # 0.025 seconds, not the whole time.
        assert timer.when() + 0.024 <= again.when() <= loop.time() + 0.025

        clock.at(10)
        await until(lambda: room.pen is None)
        assert not rooms._pen_timers
        await asyncio.wait_for(rooms.close(), 10)
        return pen_messages(first)

    told = asyncio.run(main())

    assert told[-1] == FREED
    assert told.count(FREED) == 1


def test_the_pens_of_two_slots_free_themselves_each_on_its_own_time(
    repository: Repository, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(diagram, "PEN_IDLE_SECONDS", 0.05)

    async def main() -> None:
        rooms = Rooms(repository, make_settings(), AssetStore(tmp_path / "assets"))

        async def holding(slot: int) -> tuple[DiagramRoom, Clock, Browser]:
            room, clock = await rooms.room(slot), Clock()
            assert isinstance(room, DiagramRoom)
            room._clock = clock
            (holder,) = crowd(room, 1)
            taken(room, holder)
            return room, clock, holder

        # The timer of slot 8 waits as the pen of slot 9 is taken.
        eight, clock_8, holder_8 = await holding(8)
        nine, clock_9, holder_9 = await holding(9)

        # Time passes for slot 9 alone, and then for slot 8.
        clock_9.at(10)
        await until(lambda: nine.pen is None)
        assert eight.pen is holder_8.connection
        assert (pen_messages(holder_8), pen_messages(holder_9)) == ([], [FREED])
        clock_8.at(10)
        await until(lambda: eight.pen is None)
        assert (pen_messages(holder_8), pen_messages(holder_9)) == ([FREED], [])
        await asyncio.wait_for(rooms.close(), 10)

    asyncio.run(main())


def test_closing_the_rooms_stops_the_pen_timers(repository: Repository, tmp_path: Path) -> None:
    async def main() -> None:
        rooms = Rooms(repository, make_settings(), AssetStore(tmp_path / "assets"))
        for slot in (8, 9):
            room = await rooms.room(slot)
            assert isinstance(room, DiagramRoom)
            (holder,) = crowd(room, 1)
            holder.send(TAKE)
        timers = list(rooms._pen_timers.values())
        assert len(timers) == 2

        await asyncio.wait_for(rooms.close(), 10)

        assert all(timer.cancelled() for timer in timers)
        assert not rooms._pen_timers

    asyncio.run(main())


def test_the_pen_frees_itself_at_the_socket(
    repository: Repository, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(diagram, "PEN_IDLE_SECONDS", 0.2)
    with (
        TestClient(create_app(make_settings(), repository)) as client,
        client.websocket_connect("/collab?slot=9") as holder,
        client.websocket_connect("/collab?slot=9") as other,
    ):
        holder_id = joined(holder, "a")
        joined(other, "b")
        assert received(holder)["type"] == "presence"

        holder.send_json(TAKE)
        assert received(holder) == received(other) == {"type": "pen", "holder": holder_id}
        assert received(holder) == received(other) == FREED

        other.send_json(numbered_patch("o1", 0, ONE, 1))
        assert received(other)["n"] == received(holder)["n"] == 1
