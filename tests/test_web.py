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

"""The web application as Python serves it: the page for ``/`` and ``/s/N``
with URLs relative to that page, the injected config, and the build's files
(docs/ARCHITECTURE.md, "Mount and navigation").

These tests use a small stand-in for ``web/dist``, shaped as Vite writes it.
The browser tests in ``web/e2e`` run against the real build.
"""

import json
import os
import re
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from harness import (
    DISPLAY_NAMES_FILE,
    GATED,
    ROOT,
    assert_no_secrets,
    make_settings,
    running_segl,
)

from segl import cli
from segl.app import create_app
from segl.repository import Repository
from segl.web import WebBuildError, load_web_build, page_config, render_page

# index.html as `vite build` writes it with `base: './'`.
INDEX = """\
<!doctype html>
<html lang="en">
\t<head>
\t\t<meta charset="utf-8" />
\t\t<title>segl</title>
\t\t<link rel="icon" href="./favicon.svg" type="image/svg+xml" />
\t\t<script type="module" crossorigin src="./assets/index-Dw_CZwxO.js"></script>
\t\t<link rel="modulepreload" crossorigin href="./assets/react-dom-DhMY2cgr.js">
\t\t<link rel="stylesheet" crossorigin href="./assets/index-DJbIRlYD.css">
\t</head>
\t<body>
\t\t<div id="root"></div>
\t</body>
</html>
"""
SCRIPT = "export const segl = 1;\n"
CONFIG = re.compile(r"<script>window\.SEGL_CONFIG = (\{.*?\});</script>")
# Every URL an element of the page loads.
URLS = re.compile(r'\b(?:src|href)="([^"]*)"')


def make_build(folder: Path) -> Path:
    """Write a stand-in for web/dist and return it."""
    (folder / "assets").mkdir(parents=True)
    (folder / "fonts" / "Virgil").mkdir(parents=True)
    (folder / "index.html").write_text(INDEX, encoding="utf-8")
    (folder / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", "utf-8")
    (folder / "assets" / "index-Dw_CZwxO.js").write_text(SCRIPT, encoding="utf-8")
    (folder / "assets" / "index-DJbIRlYD.css").write_text("body { margin: 0 }\n", "utf-8")
    (folder / "fonts" / "Virgil" / "Virgil-Regular.woff2").write_bytes(b"wOF2 not a real font")
    return folder


@pytest.fixture
def web_dir(tmp_path: Path) -> Path:
    return make_build(tmp_path / "dist")


@pytest.fixture
def client(repository: Repository, web_dir: Path) -> TestClient:
    return TestClient(create_app(make_settings(web_dir=web_dir), repository))


def injected(page: str) -> dict[str, object]:
    """Return the one ``SEGL_CONFIG`` a page sets."""
    (found,) = CONFIG.findall(page)
    return json.loads(found)


def test_the_root_page_keeps_its_urls_and_gets_its_config() -> None:
    page = render_page(INDEX, root="./", edit_required=False)

    assert URLS.findall(page) == URLS.findall(INDEX)
    assert injected(page) == {
        "root": "./",
        "editRequired": False,
        "embedSites": [],
        "drawio": "drawio/",
    }
    assert page.replace(page_config("./", False) + "\n", "") == INDEX


def test_a_slot_page_names_its_files_one_level_up() -> None:
    page = render_page(INDEX, root="../", edit_required=True)

    assert URLS.findall(page) == [
        "../favicon.svg",
        "../assets/index-Dw_CZwxO.js",
        "../assets/react-dom-DhMY2cgr.js",
        "../assets/index-DJbIRlYD.css",
    ]
    assert injected(page) == {
        "root": "../",
        "editRequired": True,
        "embedSites": [],
        "drawio": "drawio/",
    }


def test_the_config_is_set_inside_head_before_the_page_body() -> None:
    page = render_page(INDEX, root="../", edit_required=False)

    assert page.index("window.SEGL_CONFIG") < page.index("</head>") < page.index("<body>")
    assert page.count("window.SEGL_CONFIG") == 1


def test_the_config_script_cannot_be_ended_from_inside() -> None:
    assert "<" not in page_config("</script><script>alert(1)", False).removeprefix(
        "<script>"
    ).removesuffix("</script>")


@pytest.mark.parametrize(
    ("path", "root"),
    [
        ("/", "./"),
        ("/s", "./"),
        # The access page is at segl's root, as `/` is.
        ("/access", "./"),
        ("/s/", "../"),
        ("/s/1", "../"),
        ("/s/9", "../"),
    ],
)
def test_a_page_knows_the_way_to_segls_root(client: TestClient, path: str, root: str) -> None:
    reply = client.get(path)

    assert reply.status_code == 200
    assert reply.headers["content-type"] == "text/html; charset=utf-8"
    assert injected(reply.text) == {
        "root": root,
        "editRequired": False,
        "embedSites": [],
        "drawio": "drawio/",
    }
    assert all(url.startswith(root) for url in URLS.findall(reply.text))


@pytest.mark.parametrize("path", ["/", "/s", "/s/1", "/s/9", "/access"])
def test_with_embed_sites_every_page_holds_its_frames_to_them(
    repository: Repository, web_dir: Path, path: str
) -> None:
    """`'self'` is slot 9's drawio, and the app may move from any page to any other."""
    settings = make_settings(web_dir=web_dir, embed_sites=("*.gov", "wiki.example.com:8443"))
    reply = TestClient(create_app(settings, repository)).get(path)

    assert injected(reply.text)["embedSites"] == ["*.gov", "wiki.example.com:8443"]
    assert reply.headers["content-security-policy"] == (
        "frame-src 'self' *.gov wiki.example.com:8443"
    )
    assert reply.headers["cache-control"] == "no-cache"


def test_without_embed_sites_a_page_limits_no_frame(client: TestClient) -> None:
    assert "content-security-policy" not in client.get("/s/1").headers


@pytest.mark.parametrize("path", ["/", "/s/1", "/access"])
def test_no_url_in_a_page_starts_at_the_host_root(client: TestClient, path: str) -> None:
    """One build serves every mount point: nothing names a path from ``/`` (D2-007)."""
    urls = URLS.findall(client.get(path).text)

    assert urls
    assert not [url for url in urls if url.startswith("/") or "://" in url]


@pytest.mark.parametrize("path", ["/s/0", "/s/10", "/s/abc", "/s/01"])
def test_a_slot_that_does_not_exist_still_gets_the_page(client: TestClient, path: str) -> None:
    """The page sends it to slot 1. The API, not the page route, says invalid_slot."""
    reply = client.get(path)

    assert reply.status_code == 200
    assert injected(reply.text)["root"] == "../"


@pytest.mark.parametrize(
    "path",
    ["/s/1/", "/s/1/history", "/t/1", "/index.html", "/board/s/1", "/access/", "/access/1"],
)
def test_other_paths_are_not_pages(client: TestClient, path: str) -> None:
    reply = client.get(path)

    assert (reply.status_code, reply.json()["error"]) == (404, "not_found")


def test_the_page_says_a_code_is_needed_and_holds_none(
    repository: Repository, web_dir: Path
) -> None:
    settings = make_settings(web_dir=web_dir, **GATED)
    client = TestClient(create_app(settings, repository))

    for path in ("/", "/s/1", "/access"):
        page = client.get(path).text
        assert injected(page)["editRequired"] is True
        assert_no_secrets(page, path)


@pytest.mark.parametrize(
    "path", ["/", "/s/1", "/access", "/favicon.svg", "/assets/index-Dw_CZwxO.js"]
)
def test_the_web_application_sets_no_cookie(client: TestClient, path: str) -> None:
    assert "set-cookie" not in client.get(path).headers


def test_a_page_is_checked_again_after_an_upgrade(client: TestClient) -> None:
    assert client.get("/s/1").headers["cache-control"] == "no-cache"


@pytest.mark.parametrize(
    ("path", "media_type"),
    [
        ("/assets/index-Dw_CZwxO.js", "text/javascript"),
        ("/assets/index-DJbIRlYD.css", "text/css"),
        ("/fonts/Virgil/Virgil-Regular.woff2", "font/woff2"),
        ("/favicon.svg", "image/svg+xml"),
    ],
)
def test_the_builds_files_are_served_with_their_types(
    client: TestClient, path: str, media_type: str
) -> None:
    reply = client.get(path)

    assert reply.status_code == 200
    # A browser refuses a module script that is not served as JavaScript.
    assert reply.headers["content-type"].split(";")[0] == media_type


@pytest.mark.parametrize(
    "path",
    ["/assets/absent.js", "/assets/", "/assets", "/fonts/Virgil/", "/assets/../index.html"],
)
def test_a_file_the_build_lacks_is_an_error_in_the_api_shape(client: TestClient, path: str) -> None:
    reply = client.get(path)

    assert (reply.status_code, reply.json()["error"]) == (404, "not_found")


def test_a_build_cannot_reach_outside_its_folder(
    repository: Repository, web_dir: Path, tmp_path: Path
) -> None:
    (tmp_path / "secret.toml").write_text('access_secret = "correct-horse"\n', encoding="utf-8")
    (web_dir / "assets" / "link.toml").symlink_to(tmp_path / "secret.toml")
    (web_dir / "linked").symlink_to(tmp_path)
    client = TestClient(create_app(make_settings(web_dir=web_dir), repository))

    for path in ("/assets/link.toml", "/linked/secret.toml", "/assets/%2e%2e/%2e%2e/secret.toml"):
        reply = client.get(path)
        assert reply.status_code == 404, path
        assert "correct-horse" not in reply.text


def test_a_build_cannot_shadow_the_api_or_the_slots(repository: Repository, web_dir: Path) -> None:
    for name in ("api", "s"):
        (web_dir / name / "v1").mkdir(parents=True)
        (web_dir / name / "v1" / "health").write_text("shadowed", encoding="utf-8")
        (web_dir / name / "1").write_text("shadowed", encoding="utf-8")
    client = TestClient(create_app(make_settings(web_dir=web_dir), repository))

    assert client.get("/api/v1/health").json() == {"status": "ok"}
    assert "SEGL_CONFIG" in client.get("/s/1").text


def test_the_build_is_listed_without_its_index_and_hidden_entries(web_dir: Path) -> None:
    (web_dir / ".vite").mkdir()
    (web_dir / ".DS_Store").write_text("", encoding="utf-8")

    build = load_web_build(web_dir)

    assert build is not None
    assert (build.folders, build.files) == (("assets", "fonts"), ("favicon.svg",))
    assert build.index == INDEX


def test_a_folder_without_a_build_serves_the_api_alone(
    repository: Repository, tmp_path: Path
) -> None:
    assert load_web_build(tmp_path / "absent") is None
    (tmp_path / "empty").mkdir()
    assert load_web_build(tmp_path / "empty") is None
    client = TestClient(create_app(make_settings(web_dir=tmp_path / "absent"), repository))

    assert client.get("/api/v1/health").json() == {"status": "ok"}
    for path in ("/", "/s/1", "/access", "/assets/index.js"):
        reply = client.get(path)
        assert (reply.status_code, reply.json()["error"]) == (404, "not_found")


def test_an_index_that_is_not_a_build_stops_the_application(
    repository: Repository, tmp_path: Path
) -> None:
    (tmp_path / "index.html").write_text("<p>not a build</p>", encoding="utf-8")

    with pytest.raises(WebBuildError, match="has no </head>"):
        create_app(make_settings(web_dir=tmp_path), repository)


def test_the_command_refuses_an_index_that_is_not_a_build(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "index.html").write_text("<p>not a build</p>", encoding="utf-8")
    config = tmp_path / "segl.toml"
    config.write_text(
        f'database = "{tmp_path / "segl.sqlite"}"\nweb_dir = "{tmp_path / "web"}"\n'
        f'display_names = "{DISPLAY_NAMES_FILE}"\n',
        encoding="utf-8",
    )

    assert cli.main(["--config", str(config)]) == 1
    assert "has no </head>" in capsys.readouterr().err


def test_the_process_serves_the_page_and_its_files(tmp_path: Path) -> None:
    web_dir = make_build(tmp_path / "dist")

    with running_segl(tmp_path / "segl", f'web_dir = "{web_dir}"\n') as server:
        page = server.get("/s/2")
        script = server.get("/assets/index-Dw_CZwxO.js")

        assert (page.status, injected(page.body.decode())) == (
            200,
            {"root": "../", "editRequired": False, "embedSites": [], "drawio": "drawio/"},
        )
        assert (script.status, script.body.decode()) == (200, SCRIPT)
        assert page.headers["Set-Cookie"] is None
        assert "no web application" not in server.log()


def test_the_process_says_when_it_has_no_web_application(tmp_path: Path) -> None:
    with running_segl(tmp_path / "segl", f'web_dir = "{tmp_path / "absent"}"\n') as server:
        assert server.get("/api/v1/health").status == 200
        assert server.get("/").status == 404
        line = server.logged_line("no web application")

    assert str(tmp_path / "absent") in line
    assert "serving the API only" in line


def test_the_stand_in_matches_what_vite_writes() -> None:
    """Hold the stand-in to the real build when there is one in web/dist."""
    built = ROOT / "web" / "dist" / "index.html"
    if not built.is_file():
        pytest.skip("web/dist is not built: `npm --prefix web run build`")
    urls = URLS.findall(built.read_text(encoding="utf-8"))

    assert urls
    assert all(url.startswith("./") for url in urls), urls
    assert "</head>" in built.read_text(encoding="utf-8")


KEPT = "max-age=31536000, immutable"


def drawio_build(web_dir: Path, app_js: str = "var app;\n") -> Path:
    """Put a small drawio in a build, and return its folder."""
    folder = web_dir / "drawio"
    (folder / "js").mkdir(parents=True, exist_ok=True)
    (folder / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (folder / "js" / "app.min.js").write_text(app_js, encoding="utf-8")
    return folder


def web_client(repository: Repository, web_dir: Path) -> TestClient:
    return TestClient(create_app(make_settings(web_dir=web_dir), repository))


def drawio_of(client: TestClient) -> str:
    """Return where a page says drawio is."""
    return str(injected(client.get("/s/9").text)["drawio"])


def test_a_browser_keeps_drawio_under_the_name_of_its_files(
    repository: Repository, web_dir: Path
) -> None:
    drawio_build(web_dir)
    client = web_client(repository, web_dir)
    where = drawio_of(client)

    assert re.fullmatch(r"drawio/[0-9a-f]{16}/", where)
    kept = client.get(f"/{where}js/app.min.js")
    again = client.get(f"/{where}js/app.min.js", headers={"If-None-Match": kept.headers["ETag"]})
    assert (kept.status_code, kept.text) == (200, "var app;\n")
    assert kept.headers["Cache-Control"] == KEPT
    assert (again.status_code, again.headers["Cache-Control"]) == (304, KEPT)
    # Every page says the same, whatever its depth.
    assert injected(client.get("/").text)["drawio"] == where
    # drawio's own page is asked for each time. Kept, it would start files that
    # an update took away, and the browser would never ask where to go instead.
    page = client.get(f"/{where}index.html")
    assert (page.status_code, page.headers["Cache-Control"]) == (200, "no-cache")
    # A file that is not there is not kept as missing.
    for path in ("js/absent.js", "js/app.min.js%00"):
        missing = client.get(f"/{where}{path}")
        assert missing.status_code == 404
        assert "immutable" not in missing.headers.get("Cache-Control", "")


@pytest.mark.parametrize("path", ["index.html", "js/PostConfig.js", "img/lib/azure2/x.svg"])
def test_the_name_changes_with_what_any_file_of_drawios_holds(
    repository: Repository, web_dir: Path, path: str
) -> None:
    file = drawio_build(web_dir) / path
    file.parent.mkdir(parents=True, exist_ok=True)
    names = []
    for text in ("one", "two"):
        file.write_text(text, encoding="utf-8")
        names.append(drawio_of(web_client(repository, web_dir)))
    assert names[0] != names[1]
    # A restart changes nothing, and neither does the same file written again.
    os.utime(file, (1, 1))
    assert drawio_of(web_client(repository, web_dir)) == names[1]
    # The same bytes under another name are another drawio.
    file.rename(file.with_name("moved"))
    assert drawio_of(web_client(repository, web_dir)) not in names


def test_a_page_from_before_an_update_gets_the_drawio_that_is_there_and_no_mix(
    repository: Repository, web_dir: Path
) -> None:
    folder = drawio_build(web_dir)
    old = drawio_of(web_client(repository, web_dir))
    drawio_build(web_dir, "var newer;\n")
    apart = ("img/lib/x.svg", "images/x.gif", "styles/fonts/x.ttf", "math4/es5/x.js")
    for path in (*apart, "styles/x.css", "extra.js"):
        (folder / path).parent.mkdir(parents=True, exist_ok=True)
        (folder / path).write_text(path, encoding="utf-8")
    client = web_client(repository, web_dir)
    new = drawio_of(client)
    assert old != new

    # Its frame goes to the new page, by a relative address, with all it asked for.
    sent = client.get(f"/{old}index.html?embed=1&dark=1", follow_redirects=False)
    assert sent.status_code == 307
    assert sent.headers["Location"] == f"../{new.split('/')[1]}/index.html?embed=1&dark=1"
    assert sent.headers["Cache-Control"] == "no-cache"
    # drawio's own code under the old name is gone, and not the new code in its place.
    for path in ("js/app.min.js", "styles/x.css", "extra.js", "img/../js/app.min.js"):
        gone = client.get(f"/{old}{path.replace('..', '%2e%2e')}")
        assert (gone.status_code, gone.json()["error"]) == (404, "not_found"), path
    # A picture, a font, and the math script are no part of that code. An open
    # diagram and an exported drawing name them, so they are there, and not kept.
    for path in apart:
        there = client.get(f"/{old}{path}")
        assert (there.status_code, there.text) == (200, path)
        assert there.headers["Cache-Control"] == "no-cache"
    # A page of 0.20.1 and before names no build. Its files are asked for each time.
    plain = client.get("/drawio/js/app.min.js")
    again = client.get("/drawio/js/app.min.js", headers={"If-None-Match": plain.headers["ETag"]})
    assert (plain.text, plain.headers["Cache-Control"]) == ("var newer;\n", "no-cache")
    assert (again.status_code, again.headers["Cache-Control"]) == (304, "no-cache")


def test_a_file_replaced_under_a_running_segl_is_not_kept(
    repository: Repository, web_dir: Path
) -> None:
    # A package installed by hand puts its files there before segl restarts.
    folder = drawio_build(web_dir)
    file = folder / "js" / "app.min.js"
    os.utime(file, (1, 1))
    client = web_client(repository, web_dir)
    address = f"/{drawio_of(client)}js/"
    assert client.get(f"{address}app.min.js").headers["Cache-Control"] == KEPT

    # Another file of the same length, then one of another length with the old time.
    for text, time in (("var apq;\n", 2), ("var newer;\n", 1)):
        file.write_text(text, encoding="utf-8")
        os.utime(file, (time, time))
        assert client.get(f"{address}app.min.js").headers["Cache-Control"] == "no-cache"
    (folder / "js" / "added.js").write_text("var added;\n", encoding="utf-8")
    assert client.get(f"{address}added.js").headers["Cache-Control"] == "no-cache"


def test_a_drawio_file_segl_cannot_read_stops_nothing_else(
    repository: Repository,
    web_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    # As a settings file that root put there for itself alone. The tests may
    # run as root, which reads any file, so the refusal is made here.
    folder = drawio_build(web_dir)
    (folder / "js" / "PostConfig.js").write_text("// the site's own\n", encoding="utf-8")
    opened = Path.open

    def refuse(path: Path, *args: Any, **more: Any) -> Any:
        if path.name == "PostConfig.js":
            raise PermissionError(13, "Permission denied", str(path))
        return opened(path, *args, **more)

    monkeypatch.setattr(Path, "open", refuse)
    client = web_client(repository, web_dir)

    where = drawio_of(client)
    assert client.get("/s/1").status_code == 200
    assert client.get(f"/{where}js/app.min.js").headers["Cache-Control"] == KEPT
    assert client.get(f"/{where}js/PostConfig.js").headers["Cache-Control"] == "no-cache"
    assert "js/PostConfig.js" in caplog.text


def test_a_build_without_drawio_names_the_plain_folder(
    repository: Repository, web_dir: Path
) -> None:
    assert drawio_of(web_client(repository, web_dir)) == "drawio/"


def test_a_browser_keeps_the_files_vite_names_by_their_hash(
    repository: Repository, web_dir: Path
) -> None:
    client = web_client(repository, web_dir)

    assert client.get("/assets/index-Dw_CZwxO.js").headers["Cache-Control"] == KEPT
    # The page names them, so it is asked for each time. A font's name has no hash.
    assert client.get("/s/1").headers["Cache-Control"] == "no-cache"
    assert "Cache-Control" not in client.get("/fonts/Virgil/Virgil-Regular.woff2").headers
