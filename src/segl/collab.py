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

"""The collaboration WebSocket, ``/collab?slot=N`` (docs/API.md, "WebSocket").

``Rooms`` holds the nine rooms and loads each from its head the first time it
is asked for, with the ``Saver`` that writes it back, and a diagram slot's with
the timer that frees an idle pen. It is also where the HTTP routes reach a room:
a title change, and a restore. ``serve`` runs one connection: it waits for
``hello``, joins the room, and then passes each message to ``Room.receive``
until the browser goes.

What the room has for a browser goes into that connection's outbox, and one
task per connection writes it to the socket. A broadcast therefore never waits
for a slow browser. A browser that falls too far behind is disconnected, and
gets what changed since its last scene when it reconnects.
"""

import asyncio
import contextlib
import functools
import json
import math
from collections import deque
from typing import Any

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse
from starlette.websockets import WebSocket, WebSocketDisconnect

from segl.access import Access
from segl.assets import AssetStore
from segl.config import Settings
from segl.diagram import DIAGRAM_SLOTS, DiagramRoom, PenHeld
from segl.origin import refuse_websocket
from segl.reconcile import Element
from segl.repository import SLOT_NUMBERS, Replacement, Repository, Slot
from segl.room import (
    Connection,
    FileEntry,
    Room,
    encode,
    make_mark,
    new_start,
    parse_files,
    parse_hello,
)
from segl.saver import Saver
from segl.versions import app_version

# How long a new connection has to say hello.
HELLO_SECONDS = 10.0

# What may wait for one browser before segl stops waiting for it. The text is
# ASCII (`room.encode`), so its length is its size in bytes.
OUTBOX_MESSAGES = 1024
OUTBOX_BYTES = 16 * 1024 * 1024

# Close codes (RFC 6455): the browser broke the protocol, or it should try again.
POLICY_VIOLATION = 1008
TRY_AGAIN_LATER = 1013

# A message this long is parsed off the event loop, in a worker thread.
_PARSE_INLINE_CHARACTERS = 64 * 1024

_SLOT_TEXTS = {str(number): number for number in SLOT_NUMBERS}


class Rooms:
    """The room of each slot, made from the slot's head when first needed.

    A room stays for the life of the process, so the nine of them are all
    there will ever be. Each has a saver, which writes its scene to the head.
    Each slot's marks begin with a value picked when segl starts, so a mark
    from before a restart names no scene of this process (D2-037).

    A diagram slot's room keeps the time its pen's holder has been idle, and has
    no I/O, so the timer that frees the pen is here, on the event loop (D-004).
    """

    def __init__(self, repository: Repository, settings: Settings, assets: AssetStore) -> None:
        self.assets = assets
        self._repository = repository
        self._settings = settings
        self._rooms: dict[int, Room] = {}
        self._savers: dict[int, Saver] = {}
        self._locks = {number: asyncio.Lock() for number in SLOT_NUMBERS}
        self._starts = {number: new_start() for number in SLOT_NUMBERS}
        # The version this process runs, which `welcome` carries, read once (T19).
        self._version = app_version()
        # By slot: a diagram slot's pen timer, while one waits. A slot has one at most.
        self._pen_timers: dict[int, asyncio.TimerHandle] = {}

    def written(self, slot: int) -> tuple[int, int] | None:
        """Return the epoch and count of a slot's newest head write that finished.

        None when the slot has no room yet. The scene route calls this from a
        worker thread, before it reads the head: the head is then at least as
        new as what this says.
        """
        room = self._rooms.get(slot)
        return None if room is None else room.written

    def head_mark(self, slot: int, epoch: int, written: tuple[int, int] | None) -> str:
        """Return the mark of a head of this epoch, read after ``written`` was.

        With no room, the room will start from this head at count 0. A write
        of another epoch is a restore or an import that the room has still to
        take, or one that came after ``written``. Either way count 0 of the
        head's epoch says no more than the head holds: every element of a new
        epoch has the count of the change that started it.
        """
        count = written[1] if written is not None and written[0] == epoch else 0
        return make_mark(self._starts[slot], epoch, count)

    async def room(self, slot: int) -> Room:
        """Return the room of slot 1 to 9."""
        async with self._locks[slot]:
            room = self._rooms.get(slot)
            if room is None:
                # The repository blocks, so it is called from a worker thread.
                room, saved_at = await run_in_threadpool(self._load, slot)
                self._rooms[slot] = room
                self._savers[slot] = Saver(
                    room,
                    self._repository,
                    head_flush_seconds=self._settings.head_flush_seconds,
                    history_interval_seconds=self._settings.history_interval_seconds,
                    saved_at=saved_at,
                )
                if isinstance(room, DiagramRoom):
                    room.on_take = functools.partial(self._pen_taken, room)
            return room

    async def close(self) -> None:
        """Stop the pen timers, and write every room's unwritten scene. segl is stopping."""
        for timer in self._pen_timers.values():
            timer.cancel()
        self._pen_timers.clear()
        for saver in self._savers.values():
            await saver.close()

    def _pen_taken(self, room: DiagramRoom) -> None:
        """Someone took a slot's pen: set its timer for when the pen frees itself.

        A timer that already waits is kept. A take only moves the time on, so
        that timer fires no later, and is then set again for what is left.
        """
        if room.slot not in self._pen_timers:
            self._wait_for_pen(room, room.pen_idle_in())

    def _pen_due(self, room: DiagramRoom) -> None:
        """The timer fired: the room frees the pen, or says how long is left."""
        del self._pen_timers[room.slot]
        self._wait_for_pen(room, room.free_idle_pen())

    def _wait_for_pen(self, room: DiagramRoom, seconds: float | None) -> None:
        # None: the pen is free, and nothing waits until the next take.
        if seconds is not None:
            loop = asyncio.get_running_loop()
            self._pen_timers[room.slot] = loop.call_later(seconds, self._pen_due, room)

    async def retitle(self, slot: int, title: str) -> Slot:
        """Store a slot's new title, and tell the slot's room.

        The lock keeps two changes in one order in the database and on the
        sockets, so the last title stored is the last one every browser shows.
        """
        async with self._locks[slot]:
            renamed = await run_in_threadpool(self._repository.rename_slot, slot, title)
            room = self._rooms.get(slot)
            if room is not None:
                room.retitle(renamed.title)
            return renamed

    async def restore(
        self, slot: int, revision: int, editor_label: str, connection_id: object = None
    ) -> Replacement:
        """Put one of a slot's revisions in place of its scene, at a new epoch.

        The scene that is replaced is written first, with a history row, so it
        can be restored in its turn. Every connection on the slot is then sent
        the restored scene (docs/ARCHITECTURE.md, collaboration).
        ``connection_id`` is the connection the request names, which only a
        diagram slot reads: while another connection holds its pen, only the
        holder restores.

        Raises:
            RevisionNotFound: When the slot has no such revision.
            PenHeld: When another connection holds the slot's pen. Nothing is written.
        """
        # Read before anything is written. Recording the scene that is going
        # may be the row that drops the oldest one, which may be this one.
        found = await run_in_threadpool(self._repository.get_revision, slot, revision)
        return await self._replace(
            slot, found.scene_json, editor_label, connection_id, kept="restore"
        )

    async def import_diagram(
        self, slot: int, scene_json: str, editor_label: str, connection_id: object
    ) -> Replacement:
        """Put a file's diagram in place of a diagram slot's, at a new epoch.

        This is a restore, of a diagram from a file (D2-044).

        Raises:
            PenHeld: When another connection holds the slot's pen. Nothing is written.
        """
        return await self._replace(slot, scene_json, editor_label, connection_id, kept="import")

    async def _replace(
        self, slot: int, scene_json: str, editor_label: str, connection_id: object, *, kept: str
    ) -> Replacement:
        """Put a stored scene in place of a slot's, unless another connection holds its pen."""
        # A slot nobody has opened since segl started has a room made for it:
        # one path, whoever is or is not connected.
        room = await self.room(slot)
        if not room.may_restore(connection_id):
            raise PenHeld
        work = asyncio.ensure_future(
            self._savers[slot].replace(scene_json, editor_label, kept=kept)
        )
        # Shielded: a request that is cancelled while the database is being
        # written must not leave the room on the old epoch.
        return await asyncio.shield(work)

    async def import_scene(
        self, slot: int, elements: list[Element], files: list[FileEntry], editor_label: str
    ) -> Replacement:
        """Put a document's elements in place of a whiteboard's scene, at a new epoch.

        The steps are a restore's (D2-031): the scene that is replaced is
        written first, with a history row, and every connection on the slot is
        then sent the imported one. ``files`` are the files the elements name,
        with their bytes already stored.
        """
        await self.room(slot)
        work = asyncio.ensure_future(self._savers[slot].put(elements, files, editor_label))
        # Shielded, as a restore is.
        return await asyncio.shield(work)

    def _load(self, slot: int) -> tuple[Room, str]:
        """Return the room of a slot as it is stored, and when its head was written.

        A diagram slot's is Diagram mode's room (D2-039).
        """
        found = self._repository.get_slot(slot)
        head = self._repository.get_head(slot)
        if slot in DIAGRAM_SLOTS:
            diagram = DiagramRoom.from_stored(
                slot,
                found.title,
                head.epoch,
                head.scene_json,
                max_scene_bytes=self._settings.max_scene_bytes,
                start=self._starts[slot],
                version=self._version,
            )
            return diagram, head.saved_at
        files = [
            {"id": file.file_id, "hash": file.hash, "mimeType": file.media_type}
            for file in self._repository.list_files(slot)
        ]
        room = Room.from_head(
            slot,
            found.title,
            head.epoch,
            head.scene_json,
            files=files,
            max_scene_bytes=self._settings.max_scene_bytes,
            start=self._starts[slot],
            version=self._version,
        )
        return room, head.saved_at


class _Outbox:
    """Text waiting to be written to one socket."""

    def __init__(self) -> None:
        self._texts: deque[str] = deque()
        self._bytes = 0
        self._ready = asyncio.Event()
        # Set when the browser fell too far behind. Nothing more is kept for it.
        self.overflowed = False

    def put(self, text: str) -> None:
        if self.overflowed:
            return
        # One message of any size is always taken: a scene may be larger than the limit.
        too_many = len(self._texts) >= OUTBOX_MESSAGES
        too_much = bool(self._texts) and self._bytes + len(text) > OUTBOX_BYTES
        if too_many or too_much:
            self.overflowed = True
            self._texts.clear()
        else:
            self._texts.append(text)
            self._bytes += len(text)
        self._ready.set()

    async def get(self) -> str | None:
        """Return the next text, or None once the outbox has overflowed."""
        while not self._texts and not self.overflowed:
            self._ready.clear()
            await self._ready.wait()
        if self.overflowed:
            return None
        text = self._texts.popleft()
        self._bytes -= len(text)
        return text


def _not_json(constant: str) -> None:
    # Python would read NaN and Infinity, and write them back out. They are
    # not JSON, and a browser that was sent one could not parse the message.
    raise ValueError(constant)


def _finite(number: str) -> float:
    # A number too large for a float, such as 1e999, is JSON. Python reads it
    # as infinity, and would then write `Infinity`, which is not: the other
    # browsers could not parse the message, nor any browser the stored scene.
    value = float(number)
    if not math.isfinite(value):
        raise ValueError(number)
    return value


def parse_message(text: str) -> object:
    """Return a message's JSON.

    Raises:
        ValueError: When the text is not JSON as a browser reads it, or holds
            a number the server could not write back as JSON.
    """
    return json.loads(text, parse_constant=_not_json, parse_float=_finite)


async def _read(websocket: WebSocket) -> object:
    """Return the next message as parsed JSON, or None when it is not JSON text.

    Raises:
        WebSocketDisconnect: When the browser has gone.
    """
    received = await websocket.receive()
    if received["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(received.get("code", 1005))
    text = received.get("text")
    if text is None:
        # A binary frame.
        return None
    try:
        if len(text) > _PARSE_INLINE_CHARACTERS:
            return await run_in_threadpool(parse_message, text)
        return parse_message(text)
    except ValueError, RecursionError:
        return None


async def _write(websocket: WebSocket, outbox: _Outbox) -> None:
    while True:
        text = await outbox.get()
        if text is None:
            await websocket.close(code=TRY_AGAIN_LATER)
            return
        await websocket.send_text(text)


async def _uploaded(assets: AssetStore, message: object) -> frozenset[str]:
    """Return the hashes a ``files`` message names whose bytes are stored.

    The room reads no disk, so the look is here, in a worker thread.
    """
    if not isinstance(message, dict) or message.get("type") != "files":
        return frozenset()
    files = parse_files(message.get("files"))
    if files is None:
        return frozenset()
    return await run_in_threadpool(assets.present, [entry["hash"] for entry in files])


async def _receive(
    websocket: WebSocket, room: Room, connection: Connection, assets: AssetStore
) -> None:
    while True:
        message = await _read(websocket)
        room.receive(connection, message, await _uploaded(assets, message))


async def serve(websocket: WebSocket, rooms: Rooms, access: Access) -> None:
    """Run one ``/collab`` connection from its handshake to its end.

    ``access`` reads the pass in ``hello``, once: it settles whether the
    connection may edit, and until when (D2-027, D2-033).
    """
    slot = _SLOT_TEXTS.get(websocket.query_params.get("slot", ""))
    if slot is None:
        refusal: dict[str, Any] = {"error": "invalid_slot", "message": "Slots are numbered 1 to 9."}
        await refuse_websocket(websocket, JSONResponse(refusal, status_code=404))
        return
    room = await rooms.room(slot)
    await websocket.accept()
    try:
        async with asyncio.timeout(HELLO_SECONDS):
            hello = parse_hello(await _read(websocket))
    except TimeoutError, WebSocketDisconnect:
        hello = None
    if hello is None:
        with contextlib.suppress(RuntimeError, WebSocketDisconnect):
            await websocket.send_text(
                encode(
                    {
                        "type": "error",
                        "error": "bad_message",
                        "message": "The first message is hello, with a clientId.",
                    }
                )
            )
            await websocket.close(code=POLICY_VIOLATION)
        return

    outbox = _Outbox()
    admission = access.admit(hello.edit_pass)
    connection = Connection(
        outbox.put,
        hello,
        view_only=not admission.may_edit,
        edit_until=admission.until,
        clock=access.clock,
    )
    room.join(connection, hello.mark)
    # Two tasks, so that a browser that stops reading does not stop segl
    # hearing that it left. The first to end ends the connection.
    tasks = {
        asyncio.create_task(_receive(websocket, room, connection, rooms.assets)),
        asyncio.create_task(_write(websocket, outbox)),
    }
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        room.leave(connection)
        for task in tasks:
            task.cancel()
        # Not gather: when this task is itself being cancelled, gather raises
        # a child's CancelledError in its place, which has lost the
        # canceller's message, and the canceller no longer knows it as its own.
        await asyncio.wait(tasks)
    for task in tasks:
        error = None if task.cancelled() else task.exception()
        # The browser going away is how a connection normally ends.
        if error is not None and not isinstance(error, WebSocketDisconnect | RuntimeError):
            raise error
    if outbox.overflowed:
        return
    with contextlib.suppress(RuntimeError, WebSocketDisconnect):
        await websocket.close()
