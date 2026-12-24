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

"""Reading a drawio file that is handed in: the import on a diagram slot (D2-044).

The body of ``POST api/v1/slots/{n}/import`` is there the file drawio saves, a
``.drawio`` file: an ``mxfile`` with one page or more, or the ``mxGraphModel``
of one page alone. It becomes the slot's head, so every browser must read the
same diagram from it. Each page therefore gets a name and an id of its own,
and each shape an id of its own on its page. A page is plain XML, also one that
drawio wrote compressed. The server can then count its shapes and links.

Nothing here touches a database, a folder, or a socket.
"""

import base64
import secrets
import zlib
from collections.abc import Iterable, Iterator
from urllib.parse import unquote_to_bytes
from xml.etree import ElementTree as ET

from segl.diagram import diagram_document, read_xml
from segl.importing import InvalidDocument, TooLarge


def _tree(data: bytes) -> ET.Element:
    """Return the first element of an XML text, with all it holds."""
    builder = ET.TreeBuilder()
    try:
        read_xml(data.decode(), builder.start, builder.end, builder.data)
    except ValueError as exc:
        raise InvalidDocument("it is not XML, or it has a DOCTYPE") from exc
    return builder.close()


def _text(page: ET.Element) -> str:
    return "".join(page.itertext()).strip()


def _expanded(text: str, limit: int) -> bytes:
    """Return the XML of a page drawio compressed: base64, raw deflate, percent-encoding.

    However much the text holds, no more is unpacked than a page of ``limit``
    bytes needs, and a byte.
    """
    try:
        packed = base64.b64decode("".join(text.split()), validate=True)
        # The percent-encoding of a byte is three characters at most.
        encoded = zlib.decompressobj(-zlib.MAX_WBITS).decompress(packed, 3 * limit + 1)
    except (ValueError, zlib.error) as exc:
        raise InvalidDocument("a page of it is not one drawio wrote") from exc
    return unquote_to_bytes(encoded)


def _too_large(limit: int) -> TooLarge:
    return TooLarge(f"The diagram comes to more than {limit} bytes.")


def _new_ids(limit: int) -> Iterator[str]:
    """Yield new ids, but no more than fit in a diagram of ``limit`` bytes.

    They are random: a browser stays on its page across a restore, and must not
    take a page of the file for the one it was on.
    """
    start = secrets.token_hex(8)
    for number in range(limit // len(start)):
        yield f"{start}-{number}"
    raise _too_large(limit)


def _own_ids(elements: Iterable[ET.Element], new_ids: Iterator[str]) -> None:
    """Give each element that has no id, or an earlier one's, a new one."""
    seen: set[str] = set()
    for element in elements:
        identifier = element.get("id")
        if not identifier or identifier in seen:
            identifier = next(new_ids)
            element.set("id", identifier)
        seen.add(identifier)


def _name(pages: list[ET.Element], new_ids: Iterator[str]) -> None:
    """Give each page an id of its own, and a name, where it has none, and its shapes ids.

    A patch names a page and a shape by their ids. drawio opens no file with two
    pages of one id, and gives a shape without its own id one that differs from
    browser to browser. It would name a page without a name in each browser's
    own language.
    """
    _own_ids(pages, new_ids)
    for place, page in enumerate(pages, start=1):
        page.attrib.setdefault("name", f"Page-{place}")
        _own_ids(page.iterfind("mxGraphModel/root/*"), new_ids)


def read_drawio(body: bytes, *, max_scene_bytes: int) -> str:
    """Return the head an import stores, from a request's body.

    Raises:
        InvalidDocument: When the body is not a diagram as drawio saves one.
        TooLarge: When the diagram, with its pages expanded, comes to more
            than ``max_scene_bytes`` as the head stores it.
    """
    root = _tree(body)
    if root.tag == "mxGraphModel":
        model, root = root, ET.Element("mxfile")
        ET.SubElement(root, "diagram").append(model)
    pages = root.findall("diagram")
    if root.tag != "mxfile" or not pages:
        raise InvalidDocument("it has no page of a diagram")
    left = max_scene_bytes
    for page in pages:
        # drawio takes any text in a page for a compressed one.
        if text := _text(page):
            xml = _expanded(text, left)
            left -= len(xml)
            if left < 0:
                raise _too_large(max_scene_bytes)
            page.text = None
            page[:] = [_tree(xml)]
        if any(child.tag != "mxGraphModel" for child in page) or _text(page):
            raise InvalidDocument("a page of it is not one drawio wrote")
    _name(pages, _new_ids(max_scene_bytes))
    # drawio's own lock on a file would keep everyone on the slot from editing.
    root.attrib.pop("locked", None)
    try:
        document = diagram_document(ET.tostring(root, encoding="unicode"))
    except RecursionError as exc:
        raise InvalidDocument("its elements are nested too deep") from exc
    if len(document) > max_scene_bytes:
        raise _too_large(max_scene_bytes)
    return document
