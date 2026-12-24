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

"""Import on a diagram slot: a drawio file (D2-044; docs/API.md, the import route).

First the reader alone: what it takes from a file, what it changes, and what it
refuses. Then the route and the socket. An import is a restore of a diagram
from a file, so what a restore does to a room is tests/test_diagram_history.py's.
``web/e2e/import-diagram.spec.ts`` runs it in two browsers.
"""

import base64
import json
import zlib
from itertools import islice
from typing import Any
from urllib.parse import quote
from xml.etree import ElementTree as ET

import pytest
from fastapi.testclient import TestClient
from harness import DIAGRAM_SLOT, GATED, PASS_HEADER, MarkOf, issue_pass
from test_diagram_history import application, drawn, hello, rows, send_patch, store
from test_follow import received

from segl.diagram import EMPTY_DIAGRAM, PEN_HELD, diagram_of, live_cells
from segl.drawio_file import _expanded, _new_ids, read_drawio
from segl.importing import InvalidDocument, TooLarge
from segl.repository import Repository

IMPORT = f"/api/v1/slots/{DIAGRAM_SLOT}/import"
SCENE = f"/api/v1/slots/{DIAGRAM_SLOT}/scene"
COLLAB = f"/collab?slot={DIAGRAM_SLOT}"
CONNECTION_HEADER = "X-Segl-Connection-Id"


def model(*names: str) -> str:
    """Return one page's model with a shape of each of these names, which are its label and id."""
    shapes = "".join(
        f'<mxCell id="{name}" value="{name}" vertex="1" parent="1" />' for name in names
    )
    return (
        '<mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" />'
        f"{shapes}</root></mxGraphModel>"
    )


def compressed(xml: str) -> str:
    """Return a page's XML as drawio compresses it: `Graph.compress` in its Graph.js."""
    # JavaScript's encodeURIComponent leaves these as they are.
    data = quote(xml, safe="!~*'()").encode()
    deflate = zlib.compressobj(wbits=-zlib.MAX_WBITS)
    return base64.b64encode(deflate.compress(data) + deflate.flush()).decode()


def page(content: str, attributes: str = 'id="p1" name="One"') -> str:
    return f"<diagram {attributes}>{content}</diagram>"


def file(*pages: str, attributes: str = "") -> str:
    return f"<mxfile{attributes}>{''.join(pages)}</mxfile>"


def read(text: str | bytes, limit: int = 100_000) -> str:
    """Return the diagram that an import of this file stores."""
    body = text if isinstance(text, bytes) else text.encode()
    return diagram_of(read_drawio(body, max_scene_bytes=limit))


# The reader.


def test_a_file_of_plain_pages_is_kept_as_it_is() -> None:
    xml = file(
        page(model("R1", "R2")),
        page(model("été", "line&#10;two &amp; &lt;b&gt;"), 'id="p2" name="Two"'),
        attributes=' host="app.diagrams.net" vars="{}"',
    )

    assert read(xml) == xml
    # As a file starts on some systems.
    assert read(b"\xef\xbb\xbf" + b'<?xml version="1.0" encoding="UTF-8"?>\n' + xml.encode()) == xml


def test_a_compressed_page_is_expanded_so_that_its_shapes_count() -> None:
    plain = file(page(model("été", "100%", "a b")), page(model("R2"), 'id="p2" name="Two"'))
    text = compressed(model("R2"))
    packed = file(
        page(compressed(model("été", "100%", "a b"))),
        # On lines of their own, as a tool may write it.
        page(f"\n  {text[:76]}\n  {text[76:]}\n", 'id="p2" name="Two"'),
    )

    assert live_cells(packed) is None
    assert read(packed) == plain
    assert live_cells(plain) == 4


def tags(xml: str) -> list[tuple[str, str]]:
    """Return the id and the name of each page."""
    return [(each.attrib["id"], each.attrib["name"]) for each in ET.fromstring(xml)]


def test_a_model_alone_becomes_a_diagram_of_one_page() -> None:
    xml = read(model("R1"))

    [(identifier, name)] = tags(xml)
    assert name == "Page-1"
    assert xml == file(page(model("R1"), f'id="{identifier}" name="Page-1"'))


def test_every_page_gets_an_id_of_its_own_and_a_name() -> None:
    pages = tags(
        read(
            file(
                page(model(), 'id="p1" name="One"'),
                page(model(), 'name="No id"'),
                page(model(), 'id="" name="An empty id"'),
                page(model(), 'id="p1" name="The first one\'s id"'),
                page(model(), 'id="p5"'),
                page("", 'id="p6" name="An empty page"'),
            )
        )
    )

    identifiers = [identifier for identifier, _ in pages]
    assert [name for _, name in pages] == [
        "One",
        "No id",
        "An empty id",
        "The first one's id",
        "Page-5",
        "An empty page",
    ]
    assert (identifiers[0], identifiers[4:]) == ("p1", ["p5", "p6"])
    assert all(identifiers) and len(set(identifiers)) == 6
    # A new id is random: no browser is on a page of that id.
    assert tags(read(model())) != tags(read(model()))


def test_every_cell_gets_an_id_of_its_own_on_its_page() -> None:
    # A patch names a cell by its id, and drawio would give one in each browser.
    cells = '<mxCell /><mxCell id="a" /><object><mxCell /></object><mxCell id="a" />'
    content = f"<mxGraphModel><root>{cells}</root></mxGraphModel>"
    xml = read(file(page(content), page(compressed(content), 'id="p2" name="Two"')))

    for each in ET.fromstring(xml):
        identifiers = [cell.get("id") for cell in each.iterfind("mxGraphModel/root/*")]
        assert identifiers[1] == "a"
        assert all(identifiers) and len(set(identifiers)) == 4


def test_drawios_own_lock_on_a_file_is_left_out() -> None:
    assert read(file(page(model("R1")), attributes=' locked="true"')) == file(page(model("R1")))


@pytest.mark.parametrize(
    "body",
    [
        b"",
        b"not xml",
        # An .excalidraw file, and the starts of a .vsdx and a .drawio.png.
        b'{"type": "excalidraw", "elements": []}',
        b"PK\x03\x04\x14\x00\x06\x00",
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR",
        # A .drawio.svg holds its diagram in an attribute.
        b'<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;"/>',
        b"<mxfile></mxfile>",
        b"<mxlibrary>[]</mxlibrary>",
        file(page(model("R1"))).encode()[:-1],
        file(page(model("R1"))).encode("utf-16"),
        # A DOCTYPE could declare entities. It is refused, even one that
        # declares none, and also inside a compressed page.
        b'<!DOCTYPE mxfile [<!ENTITY a "b">]>' + file(page(model("&a;"))).encode(),
        b"<!DOCTYPE mxfile>" + file(page(model("R1"))).encode(),
        file(page(compressed("<!DOCTYPE x>" + model("R1")))).encode(),
        # A page that holds something else.
        file(page("<svg/>")).encode(),
        file(page(compressed("<svg/>"))).encode(),
        file(page(compressed("not xml"))).encode(),
        file(page("not base64!")).encode(),
        file(page("AAAA")).encode(),
        # drawio opens no plain page with a text in it.
        file(page("<mxGraphModel>SECRET</mxGraphModel>")).encode(),
        file(page(compressed("<mxGraphModel>SECRET</mxGraphModel>"))).encode(),
        # Deeper than any diagram.
        file(page("<mxGraphModel>" + "<a>" * 5000 + "</a>" * 5000 + "</mxGraphModel>")).encode(),
    ],
)
def test_what_is_not_a_drawio_file_is_refused(body: bytes) -> None:
    with pytest.raises(InvalidDocument) as refused:
        read(body)

    assert "SECRET" not in str(refused.value)


def test_a_diagram_is_limited_as_the_head_stores_it() -> None:
    for xml in (file(page(model("é" * 100))), file(page(compressed(model("é" * 100))))):
        stored = read_drawio(xml.encode(), max_scene_bytes=100_000)

        assert read_drawio(xml.encode(), max_scene_bytes=len(stored)) == stored
        with pytest.raises(TooLarge):
            read_drawio(xml.encode(), max_scene_bytes=len(stored) - 1)


def test_no_more_of_a_page_is_unpacked_than_may_be_stored() -> None:
    # 10 MB in 13 kB of text. Three characters may be one byte.
    bomb = compressed("x" * 10_000_000)

    assert len(_expanded(bomb, 1000)) == 3001
    with pytest.raises(TooLarge):
        read(file(page(bomb)), 1000)


def test_the_pages_of_a_file_are_unpacked_within_one_limit() -> None:
    # The first two are under the limit alone, and over it together. The third
    # is never read: it would be refused as something else.
    one, two = (page(compressed(model(name * 250))) for name in "xy")

    with pytest.raises(TooLarge):
        read(file(one, two, page("not base64!")), 1000)


def test_no_more_new_ids_are_made_than_may_be_stored() -> None:
    with pytest.raises(TooLarge):
        list(islice(_new_ids(1000), 1000))


# The route and the socket.


def import_file(
    client: TestClient, body: str | bytes, connection_id: str | None = None, **headers: str
) -> Any:
    if connection_id is not None:
        headers[CONNECTION_HEADER] = connection_id
    return client.post(IMPORT, content=body, headers={"X-Segl-Display-Name": "Bravo2", **headers})


def test_an_import_sends_every_connection_the_diagram_and_keeps_the_one_before(
    repository: Repository,
) -> None:
    imported = file(page(model("R1")), page(model("R2"), 'id="p2" name="Two"'))
    with (
        application(repository) as client,
        client.websocket_connect(COLLAB) as alpha,
        client.websocket_connect(COLLAB) as bravo,
    ):
        hello(alpha, "Alpha1"), hello(bravo, "Bravo2")
        assert received(alpha)["type"] == "presence"
        send_patch(alpha, 1, 0, drawn(2))
        assert received(alpha)["n"] == received(bravo)["n"] == 1
        assert received(alpha)["type"] == "saved"

        # The pen is free, so the request need not name its connection.
        packed = file(page(compressed(model("R1"))), page(model("R2"), 'id="p2" name="Two"'))
        reply = import_file(client, packed)

        assert reply.status_code == 200
        assert reply.json() | {"savedAt": ""} == {"revision": 2, "epoch": 2, "savedAt": ""}
        for socket in (alpha, bravo):
            assert received(socket) == {
                "type": "diagram",
                "epoch": 2,
                "whole": True,
                "mark": MarkOf(2, 2),
                "count": 2,
                "patches": [],
                "xml": imported,
                "imported": True,
            }
        # The diagram that went is kept, and can be restored.
        assert rows(client) == [(2, 2, "Bravo2", None), (1, 1, "Alpha1", "import")]
        head = client.get(SCENE).json()
        assert (head["scene"], head["editorLabel"]) == ({"diagram": imported}, "Bravo2")


def test_a_delete_after_an_import_is_counted_against_the_file(repository: Repository) -> None:
    with (
        application(repository, history_interval_seconds=3600) as client,
        client.websocket_connect(COLLAB) as alpha,
    ):
        hello(alpha, "Alpha1")
        assert import_file(client, file(page(compressed(model(*"abcdefghij"))))).status_code == 200
        assert received(alpha)["type"] == "diagram"

        send_patch(alpha, 1, 1, drawn(1), epoch=2)

        assert received(alpha)["n"] == 2
        assert received(alpha)["type"] == "saved"
        assert (1, 2, "Bravo2", "delete") in rows(client)


def test_while_another_holds_the_pen_nobody_else_imports(repository: Repository) -> None:
    store(repository, drawn(1))
    with (
        application(repository) as client,
        client.websocket_connect(COLLAB) as alpha,
        client.websocket_connect(COLLAB) as bravo,
    ):
        alpha_id, bravo_id = hello(alpha, "Alpha1"), hello(bravo, "Bravo2")
        assert received(alpha)["type"] == "presence"
        alpha.send_json({"type": "pen", "take": True})
        assert received(alpha)["holder"] == received(bravo)["holder"] == alpha_id

        for connection_id in (bravo_id, "nobody", None):
            reply = import_file(client, file(page(model("R1"))), connection_id)
            assert (reply.status_code, reply.json()) == (
                409,
                {"error": "pen_held", "message": PEN_HELD},
            )
        assert client.get(SCENE).json()["scene"] == {"diagram": drawn(1)}
        assert rows(client) == [(1, 1, "Alpha1", None)]

        # The holder imports, and keeps the pen.
        assert import_file(client, file(page(model("R1"))), alpha_id).status_code == 200
        assert received(alpha)["epoch"] == received(bravo)["epoch"] == 2
        send_patch(bravo, 1, 2, drawn(4), epoch=2)
        assert received(bravo)["error"] == "pen_held"


def test_a_refused_import_changes_nothing_and_repeats_nothing(repository: Repository) -> None:
    large = file(page(compressed(model("SECRET" * 1000))))
    with application(repository, max_scene_bytes=2000) as client:
        for body, status, error in (
            (json.dumps({"type": "excalidraw", "elements": ["SECRET"]}), 422, "invalid_document"),
            (file(page("<SECRET/>")), 422, "invalid_document"),
            # Over the limit once it is expanded, and as it came.
            (large, 413, "payload_too_large"),
            ("SECRET" * 1000, 413, "payload_too_large"),
        ):
            reply = import_file(client, body)

            assert (reply.status_code, reply.json()["error"]) == (status, error)
            assert "SECRET" not in reply.text
        assert len(large) < 2000
        message = import_file(client, "x").json()["message"]
        assert message.startswith("That is not a drawio diagram: ")

        assert client.get(SCENE).json()["scene"] == {"diagram": EMPTY_DIAGRAM}
        assert (client.get(SCENE).json()["epoch"], rows(client)) == (1, [])


def test_with_access_codes_an_import_needs_a_pass(repository: Repository) -> None:
    with application(repository, **GATED) as client:
        body = file(page(model("R1")))

        refused = import_file(client, body)

        assert (refused.status_code, refused.json()["error"]) == (403, "view_only")
        assert client.get(SCENE).json()["epoch"] == 1
        assert import_file(client, body, **{PASS_HEADER: issue_pass()}).status_code == 200
        assert client.get(SCENE).json()["scene"] == {"diagram": body}
