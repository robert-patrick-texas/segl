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

"""The others' selections on the whiteboards (T20, S-023; docs/API.md, "WebSocket").

A browser sends the ids of the elements it has selected, 1 to 50, or null. On
a whiteboard a selection names no page, as a cursor there names none. The server
keeps each connection's newest, sends it to the others, and sends a browser
that joins the ones already made, right after its scene. A selection is
presence, as a cursor is: anyone may send one, and it changes no scene. A
diagram slot's are ``tests/test_selection.py``'s. First the room alone, then the socket.
"""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from harness import make_settings
from test_follow import joined, received

from segl.app import create_app
from segl.repository import Repository
from segl.room import Connection, Hello, Room

PICKED = {"elementIds": ["rect-1", "arrow-2"]}
# The limits docs/API.md gives, written here and not read from segl, so that a
# change to segl's own constants fails a test.
MOST_IDS = 50
LONGEST_ID = 128


class Browser:
    """A connection on a whiteboard, and everything the room has sent it."""

    def __init__(self, room: Room, *, view_only: bool = False) -> None:
        self.room = room
        self.received: list[dict[str, Any]] = []
        self.connection = Connection(
            lambda text: self.received.append(json.loads(text)),
            Hello("client-1", "Guest1", ""),
            view_only=view_only,
        )
        room.join(self.connection)

    @property
    def id(self) -> str:
        return self.connection.id

    def take(self) -> list[dict[str, Any]]:
        """Return what arrived since the last call."""
        messages, self.received = self.received, []
        return messages

    def send(self, message: object) -> None:
        self.room.receive(self.connection, message)

    def select(self, selection: object) -> None:
        self.send({"type": "selection", "selection": selection})

    def selections(self) -> list[tuple[str, Any]]:
        """Return the selections sent since the last call: whose, and what."""
        return [
            (message["connectionId"], message["selection"])
            for message in self.take()
            if message["type"] == "selection"
        ]

    def errors(self) -> list[str]:
        return [message["error"] for message in self.take() if message["type"] == "error"]


@pytest.fixture
def room() -> Room:
    return Room(3, "Workspace 3", 1, [], start="s")


def crowd(room: Room, count: int, *, viewers: tuple[int, ...] = ()) -> list[Browser]:
    """Return ``count`` browsers on the room, with nothing waiting for any of them."""
    browsers = [Browser(room, view_only=place in viewers) for place in range(count)]
    for browser in browsers:
        browser.take()
    return browsers


# What the others are sent.


def test_a_whiteboard_selection_reaches_the_others_and_not_its_sender(room: Room) -> None:
    alpha, bravo, charlie = crowd(room, 3)

    alpha.select(PICKED)

    assert bravo.take() == [{"type": "selection", "connectionId": alpha.id, "selection": PICKED}]
    assert charlie.selections() == [(alpha.id, PICKED)]
    assert alpha.take() == []


def test_selecting_nothing_on_a_whiteboard_reaches_the_others_as_null(room: Room) -> None:
    alpha, bravo = crowd(room, 2)
    alpha.select(PICKED)

    alpha.select(None)

    assert bravo.selections() == [(alpha.id, PICKED), (alpha.id, None)]


def test_a_viewer_sends_a_selection_and_no_selection_changes_the_scene(room: Room) -> None:
    editor, viewer = crowd(room, 2, viewers=(1,))

    viewer.select(PICKED)
    editor.select({"elementIds": ["a"]})

    assert editor.selections() == [(viewer.id, PICKED)]
    assert viewer.selections() == [(editor.id, {"elementIds": ["a"]})]
    assert (room.count, room.dirty, room.elements) == (0, False, {})


def test_the_server_sends_the_element_ids_and_nothing_else(room: Room) -> None:
    alpha, bravo = crowd(room, 2)

    # A page of null is no page, and is dropped. Ids may repeat.
    alpha.select({"elementIds": ["a", "a"], "page": None, "cells": ["x"], "colour": "red"})

    assert bravo.selections() == [(alpha.id, {"elementIds": ["a", "a"]})]


def test_a_whiteboard_selection_at_the_limits_is_taken(room: Room) -> None:
    alpha, bravo = crowd(room, 2)
    widest = {"elementIds": [f"{n:03}".ljust(LONGEST_ID, "e") for n in range(MOST_IDS)]}

    alpha.select(widest)
    alpha.select({"elementIds": ["e"]})

    assert alpha.errors() == []
    assert bravo.selections() == [(alpha.id, widest), (alpha.id, {"elementIds": ["e"]})]


@pytest.mark.parametrize(
    "message",
    [
        {"type": "selection"},
        {"type": "selection", "selection": ["a"]},
        {"type": "selection", "selection": "a"},
        {"type": "selection", "selection": True},
        {"type": "selection", "selection": {}},
        # A page, as slot 9's names one.
        {"type": "selection", "selection": {"page": "segl-page-1", "elementIds": ["a"]}},
        {"type": "selection", "selection": {"page": "", "elementIds": ["a"]}},
        {"type": "selection", "selection": {"page": 3, "elementIds": ["a"]}},
        {"type": "selection", "selection": {"page": False, "elementIds": ["a"]}},
        {"type": "selection", "selection": {"page": "segl-page-1", "cells": ["2", "3"]}},
        {"type": "selection", "selection": {"cells": ["a"]}},
        {"type": "selection", "selection": {"elementIds": None}},
        {"type": "selection", "selection": {"elementIds": "ab"}},
        {"type": "selection", "selection": {"elementIds": {"a": True}}},
        {"type": "selection", "selection": {"elementIds": []}},
        {
            "type": "selection",
            "selection": {"elementIds": [str(n) for n in range(MOST_IDS + 1)]},
        },
        {"type": "selection", "selection": {"elementIds": ["a", ""]}},
        {"type": "selection", "selection": {"elementIds": ["a", 3]}},
        {"type": "selection", "selection": {"elementIds": [None]}},
        {"type": "selection", "selection": {"elementIds": [["a"]]}},
        {"type": "selection", "selection": {"elementIds": ["e" * (LONGEST_ID + 1)]}},
    ],
    ids=lambda message: repr(message.get("selection", "missing"))[:40],
)
def test_a_bad_whiteboard_selection_is_refused_and_reaches_nobody(
    room: Room, message: dict[str, Any]
) -> None:
    alpha, bravo = crowd(room, 2)
    alpha.select(PICKED)
    bravo.take()

    alpha.send(message)

    assert alpha.errors() == ["bad_message"]
    assert bravo.take() == []
    # The selection it had stays, and a browser that comes later is sent it.
    assert Browser(room).selections() == [(alpha.id, PICKED)]


# A browser that comes later.


def test_a_browser_that_joins_a_whiteboard_gets_the_selections_after_the_scene(
    room: Room,
) -> None:
    alpha, bravo, charlie = crowd(room, 3)
    alpha.select({"elementIds": ["old"]})
    alpha.select(PICKED)
    bravo.select(PICKED)
    bravo.select(None)
    charlie.select({"elementIds": ["c"]})
    alpha.take()

    late = Browser(room)

    told = late.take()
    assert [message["type"] for message in told] == ["welcome", "scene", "selection", "selection"]
    # The newest of each, in the order they joined. Bravo has nothing selected.
    assert [(message["connectionId"], message["selection"]) for message in told[2:]] == [
        (alpha.id, PICKED),
        (charlie.id, {"elementIds": ["c"]}),
    ]
    # The others are told only that it came.
    assert [message["type"] for message in alpha.take()] == ["presence"]


def test_a_whiteboard_selection_goes_with_its_connection(room: Room) -> None:
    alpha, bravo = crowd(room, 2)
    alpha.select(PICKED)
    bravo.take()

    room.leave(alpha.connection)

    # The others drop it on presence-end, and nothing more is sent.
    assert bravo.take() == [{"type": "presence-end", "connectionId": alpha.id}]
    assert Browser(room).selections() == []


# Three people (T21).


def test_three_on_a_whiteboard_each_selection_reaches_both_others_and_leaving_clears_only_its_own(
    room: Room,
) -> None:
    trio = alpha, bravo, charlie = crowd(room, 3)
    picked = {
        alpha.id: {"elementIds": ["a1", "a2"]},
        bravo.id: {"elementIds": ["b1"]},
        charlie.id: {"elementIds": ["c1"]},
    }

    for browser in trio:
        browser.select(picked[browser.id])

    # Each is sent the two others' selections, in the order they were made.
    for browser in trio:
        assert browser.selections() == [
            (other.id, picked[other.id]) for other in trio if other is not browser
        ]

    # One changes its selection: the two others are sent that, and nothing else.
    picked[bravo.id] = {"elementIds": ["b2"]}
    bravo.select(picked[bravo.id])
    told = [{"type": "selection", "connectionId": bravo.id, "selection": picked[bravo.id]}]
    assert (alpha.take(), bravo.take(), charlie.take()) == (told, [], told)

    room.leave(bravo.connection)

    # The two others are told only that it left.
    gone = [{"type": "presence-end", "connectionId": bravo.id}]
    assert (alpha.take(), charlie.take()) == (gone, gone)
    # Their selections stay: a browser that joins now is sent each of them.
    assert Browser(room).selections() == [
        (alpha.id, picked[alpha.id]),
        (charlie.id, picked[charlie.id]),
    ]


# The socket.


def test_whiteboard_selections_at_the_socket(repository: Repository) -> None:
    with (
        TestClient(create_app(make_settings(), repository)) as client,
        client.websocket_connect("/collab?slot=3") as bravo,
    ):
        joined(bravo, "b")
        with client.websocket_connect("/collab?slot=3") as alpha:
            alpha_id = joined(alpha, "a")
            assert received(bravo)["type"] == "presence"

            alpha.send_json({"type": "selection", "selection": PICKED})
            assert received(bravo) == {
                "type": "selection",
                "connectionId": alpha_id,
                "selection": PICKED,
            }
            bravo.send_json(
                {"type": "selection", "selection": {"page": "segl-page-1", "elementIds": ["a"]}}
            )
            assert received(bravo)["error"] == "bad_message"

            with client.websocket_connect("/collab?slot=3") as late:
                joined(late, "c")
                assert received(late) == {
                    "type": "selection",
                    "connectionId": alpha_id,
                    "selection": PICKED,
                }

        # Alpha has left, and its selection went with it: nothing comes
        # before the answer to this.
        with client.websocket_connect("/collab?slot=3") as later:
            joined(later, "d")
            later.send_json({"type": "selection"})
            assert received(later)["error"] == "bad_message"
