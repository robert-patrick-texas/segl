# Development

What a development host needs, the checks a change runs, and the dev loop. Product behavior is in the rest of `docs/`. The task queue is [`draft2/STATUS.md`](../draft2/STATUS.md).

## Host tools

These versions were verified on the development host, Ubuntu 26.04.1 LTS on amd64, on 2026-12-06. It has 64 cores and 377 GiB of memory, and other projects share it. Until 2026-12-03, development ran on a host with 4 cores and 10 GB. A time this page gives from that host calls it the earlier 4-core host. Newer releases are fine. The "From" column is the first task that needs the tool.

| Tool | Verified | Used for | From |
|---|---|---|---|
| git | 2.53.0 | Version control. Commits are signed off with `git commit -s` (D2-022). | T00 |
| GitHub CLI (`gh`) | 2.106.1 | CI status, GitHub Releases, and the newest release of each pinned action (`release.py check`). Log in with the `repo` and `workflow` scopes (`gh auth status`). | T01 |
| uv | 0.14.0 | Python and every Python command (`uv sync`, `uv run`). It installs the pinned CPython, 3.15.3, so the app never uses the system Python. | T01 |
| python3 | 3.14.4 (system) | Only `scripts/release.py`, which needs Python 3.11 or newer and the standard library. | T00 |
| cloc | 2.06 | The line count in release notes (`RELEASING.md`). | T00 |
| Docker | 29.10.1, rootful | The dev container, `FROM ubuntu:26.04`. T11 ran it under rootful and rootless Docker. Rootless Podman is allowed too (D2-015) and was not tried. | T01 |
| Node.js and npm | 26.15.1 and 11.21.3 | Building and testing `web/`. The version is `web/.node-version`, the newest LTS release (D2-023). npm refuses another major (`engine-strict`), so put this Node first on `PATH` when the host's default is a different one. | T04 |
| nginx | 1.28.3 | The mount tests, which run it without root on loopback ports with the `deploy/nginx/` files. They need 1.25.1 or newer. The dev container installs its own. | T02 |
| openssl | 3.5.5 | The mount tests' certificate, and the certificates of the update tests. | T02 |
| ssh-keygen | OpenSSH 10.2p1 | The update tests sign test releases and check them, as a server does. `release.py publish` signs a release with it. Package `openssh-client`. | D2-035 |
| diff3 | GNU diffutils 3.12 | The tests of the nginx merge. Every Ubuntu has it. | D2-035 |
| Docker, again | 29.10.1, rootful | Building the `.deb` and installing it in a container that boots systemd, which needs a privileged container. nfpm, lintian, and `dpkg-deb` are in the build's image, not on the host. | T12 |

Python-side tools come from `uv.lock`, not the host: ruff, ty, pytest, pytest-xdist, and httpx2 (T01). pytest-xdist runs the tests in several processes (checks, below). httpx2 is the transport of the FastAPI test client. Starlette deprecates plain httpx there. `websockets` (T06) is a dependency of segl itself, the WebSocket protocol uvicorn serves `/collab` with (D2-027), and the tests that need a real socket use its client. Web-side tools come from `web/package-lock.json`: Vite, TypeScript, Vitest, Playwright, and Prettier (T04).

Do not use pip, poetry, pnpm, yarn, a virtualenv made by hand, or a Playwright installed system-wide.

## Browsers for the tests

`@playwright/test` drives Chromium. In `web/`, `npx playwright install chromium` fetches the browser into the user's cache, and `npx playwright install-deps chromium` installs its system libraries through `sudo`, as CI's `--with-deps` does. The tests then start the browser on the host, headless, with no container. Each Playwright release has its own browser build. `scripts/suite.py` runs the first command before any browser test it runs on the host (`SEGL_E2E_CONTAINER=0`), so a moved pin gets its build. By hand, run it again after the pin moves. Where the libraries cannot be installed, run the browser from the Playwright image and point the tests at it, as Sunstone does:

```console
$ docker run --rm --network host --init mcr.microsoft.com/playwright:v<version>-noble \
    /bin/sh -c "cd /tmp && npx -y playwright@<version> run-server --port 3124 --host 127.0.0.1" &
$ PW_WS_ENDPOINT=ws://127.0.0.1:3124/ npm --prefix web run e2e
```

`<version>` is the `@playwright/test` version in `versions.toml`, 1.66.1 today. The browser server refuses a client of another minor release. A patch apart works: on 2026-11-13 the 1.65.1 tests ran against the 1.65.0 image. `web/playwright.config.ts` reads `PW_WS_ENDPOINT`. The container shares the host's network, so its browser reaches the test servers on `127.0.0.1`. The tests pass the browser no launch arguments, which that server would drop unless started with `--unsafe`.

CI installs the browser with `npx playwright install --with-deps chromium`, which also installs its system libraries. The dev container's image has both, installed the same way, so the browser tests run in it with no second container.

## What the browser tests start

`npm --prefix web run e2e` runs `web/e2e/` against the production build, so build first. Playwright starts four things and stops them afterwards:

- `uv run segl --config <temporary TOML>` on `127.0.0.1:18950`, with its database and its uploaded files in a fresh folder under the system's temporary directory and `web_dir` pointing at `web/dist`.
- `uv run python tests/e2e_nginx.py`, which puts nginx in front of that server with the `deploy/nginx/` files, through the same harness as the mount tests. Each site example gets an nginx of its own: segl at `/board/` on port 18951, and segl at a host root on port 18952.
- A second segl on port 18954, the same but for `access_codes` and `access_secret` in its TOML, with a folder of its own beside the first one's.
- A second `tests/e2e_nginx.py` in front of that one: `/board/` on port 18955, and a host root on port 18956.

`web/e2e/sites.ts` has the ports, each project's base URL, and the access code, for the config and the specs alike. `SEGL_E2E_PORT` moves the ports.

Every spec but five runs three times, as the projects `direct` (Python alone), `root` (nginx at a host root), and `board` (nginx at `/board/`). The specs open paths relative to the project's base URL, so the same test covers each mount.

`web/e2e/access.spec.ts` is one of the five apart. It runs three times against the segl that has an access code, as `access-direct`, `access-root`, and `access-board`, and is T-008 and T-019 in a browser. A test's own page there has no pass: a viewer. An editor is a second context with a pass already stored, `person(name, { editor: true })`, which buys one from the server as the access page does, or a page on which a code is entered. The spec shows what a viewer sees and cannot do, on the canvas, the title, the history, the import, and an upload, and that a script on a viewer's page is answered `view_only`. It opens the editor's menu with a pass and without, and finds no link to another site. It follows the bar's link to the access page, enters the code, and edits on the slot it came from, also from another tab and after a wrong code. It shows that an address ending in `#e=` is an address like any other. It also reads every address both browsers asked for, and fails if one carries a code or a pass or if any answer set a cookie (T-012). Five wrong codes in a row make an address wait fifteen minutes, and every test comes from `127.0.0.1`, so a test that enters a wrong code enters a right one afterwards, and the wait itself is shown with an answer the test puts in the server's place.

The other four are the `restart` project. Each of their tests starts a segl of its own with `uv run segl --config`, on port 18953 and in a new folder under the system's temporary directory (`web/e2e/server.ts`), and removes the folder afterwards. The tests of `web/e2e/durability.spec.ts` kill segl and start it again (T-006, and the restart of T-007), which cannot be done to the server the other tests share: they end it with SIGKILL and start it again over the same folder. `web/e2e/expiry.spec.ts` runs a segl whose passes last 14.4 seconds. It shows the page stopping by itself before its pass ends, with nothing drawn afterwards and no refusal from the server, and a code entered again (T-019). It reads the frames of the page's socket, each with its time. `web/e2e/lasting.spec.ts` runs one with a short history (T-023), and `web/e2e/permitted.spec.ts` one with `embed_sites` set (T-034).

The tests run one at a time (`workers: 1`). The three projects share the one server, and its slots are shared by design: a room keeps what was drawn on its slot until the server stops, and counts every connection. So a test asserts on what it drew itself, by element id, and never on a slot being empty. `SLOTS` in `web/e2e/pages.ts` says which slot each kind of test may change. Slot 1 is never drawn on, for the tests about an empty slot. The title test puts `Workspace 4` back when it ends, and slot 4 is where the image tests place their images, each project in a color and at a place of its own. On the earlier 4-core host, one process ran all 240 tests of 2026-11-13 in about ten minutes.

### The browser tests in groups

```bash
python3 scripts/e2e.py                 # every browser test, in groups side by side
SEGL_TEST_GROUPS=1 python3 scripts/e2e.py   # one group, as `npm run e2e` runs them
```

`scripts/e2e.py` runs the whole suite in less time. It splits the tests into groups with Playwright's `--shard` and runs the groups side by side. Each group is a `playwright test` of its own, with its own servers: every port follows `SEGL_E2E_PORT`, and each group gets a base ten above the last (18950, 18960, 18970). Inside a group nothing changes. The tests still run one at a time and share their slots. So no test had to change, and a test that passes in one group passes in three.

`npm --prefix web run e2e` stays as it is: one process on the host, and the way to run one spec there. Spec files named after `--` to `scripts/e2e.py` get no more groups than there are of them, so `python3 scripts/e2e.py -- slot.spec.ts` runs one spec in the dev container.

`--part N/M` runs part N of the tests, of M parts. CI runs two parts as jobs side by side. Every part must split the tests the same way, so `--part` needs `SEGL_TEST_GROUPS`: part N of M, with G groups, runs shards N×G−G+1 to N×G of M×G.

`scripts/capacity.py` picks the number of groups from what the machine has free at that moment:

- One group for each idle core, less one core kept for everything else. It measures the busy cores over one second, not the load average, which would count the test run that has just ended.
- One group for each 1.5 GiB of free memory. A group was seen to take 0.95 GiB.
- At most six groups. More gain little: each group starts its own servers.
- When there is no room for even one group, it waits and looks again every 15 seconds. It says once that it waits. After ten minutes it runs one group anyway.

So the development host, with 64 cores and 377 GiB, runs six groups, the limit. It runs fewer only when other work leaves fewer than about seven cores idle, and waits when it is full. The earlier 4-core host ran three groups when it was idle.

| Setting | What it does |
|---|---|
| `SEGL_TEST_GROUPS=3` | Run this many groups. Nothing is measured, and nothing waits. |
| `SEGL_TEST_WAIT=60` | Wait at most this many seconds for room. `0` does not wait. pytest, the package build, and the install test read it too. |
| `SEGL_E2E_PORT=19950` | The first group's port base. |
| `SEGL_E2E_CONTAINER=0` | Run the browser tests on this host, not in the dev container (below). |

Each group's lines are printed with its number in front, `[2]`. Its traces of a failure are in `web/test-results/group-2/`. The last line counts all groups together. `--report FILE` writes one Playwright JSON report for all of them, which `scripts/testplan.py` reads. Arguments after `--` go to every group's `playwright test`.

On the development host on 2026-12-06, six groups ran the 393 tests in 3.7 minutes in the dev container, with none failed and none flaky. `python3 scripts/e2e.py` took about 3.8 minutes with the image already built. On the earlier 4-core host, idle, three groups ran the 240 tests in 4.2 minutes on 2026-11-13, where one process took about ten. The three groups had 82, 79, and 79 tests and took 4.2, 3.9, and 4.0 minutes. The groups shared four cores, so each ran slower than it would alone: the load average reached 11.8. No test failed and none was retried. `scripts/testplan.py`, which is pytest and then these groups, took 5.5 minutes there, where it took 11.3 before.

The dev container (`scripts/testplan.py`) and `scripts/release.py` run the browser tests this way. CI runs them in two parts of three groups each.

### The browser tests in the dev container

```bash
python3 scripts/e2e.py                        # every browser test, in the dev container
SEGL_E2E_CONTAINER=0 python3 scripts/e2e.py   # every browser test, on this host
```

`scripts/e2e.py` runs the browser tests in the dev container. On a host where other work starts and stops containers while the tests run, the browser tests fail at random. Each container that starts or stops adds or takes away a network interface of the host, and Chromium then ends every request it has in flight with `net::ERR_NETWORK_CHANGED`. A page loses a script or a chunk, and its test times out waiting for the canvas or for drawio, or `page.goto` fails. The trace of such a failure holds that error. On 2026-12-03, on a development host that other projects' test containers shared, three runs on the host lost 7 of 393 tests, 5 of 393, and 10 of 210, different tests each time. The same tree passed 393 of 393 in the dev container in the same minutes. On 2026-12-06 one container started on a bridge network was enough: while 29 started and stopped, 12 of 210 tests on the host failed, each with that error. A quiet run passed all 393.

`SEGL_E2E_CONTAINER=0` runs the browser tests on the host. CI sets it, on a runner with no other work, and the dev container sets it for its own run. Set it on a host without Docker, or to use a browser through `PW_WS_ENDPOINT`. A host with no `docker` command is told so.

`scripts/e2e.py` builds the dev image from the tree as it is (`deploy/Containerfile`, tagged `segl-dev`) and runs itself in a container of that build, with the same arguments. The build also has a name of its own for the run, `segl-dev:segl-e2e-<pid>`, which goes when the run ends. So two trees can run the browser tests at once. Without it, another tree's build moves `segl-dev`, and Docker's containerd image store deletes the earlier image. A run killed before its end leaves its name and its container. After its build, each run removes those of runs whose process is gone. A later run may get a killed run's process id, and so its name. It then removes that run's container, if it has stopped. A running one stays, and the run does not start. The killed run's image needs no removal. Docker's containerd image store deletes it when the later run's build moves its tag, though the container still uses it. A container has a network of its own, which the host's other containers do not change.

- The container has no network but its own loopback (`--network=none`). The tests' servers and the browser are all inside it, so `SEGL_E2E_PORT` does not matter there, and two trees can run at once. It adds no network interface to the host, so it does not upset browser tests that other work runs on the host.
- `SEGL_TEST_GROUPS` and `SEGL_TEST_WAIT` go in with the run.
- After a failure, the container's traces are copied to `web/test-results/`, in place of what was there.
- The container is removed when the run ends, and after a stop.
- `--report` writes the report inside, and the script copies it out to the file named. So `scripts/testplan.py` runs on a host too.

The cost is the image's build, which runs the web checks, the web build, and pytest again (the dev container, below). After a pin moves, the build installs the Python packages or the web packages again. It fetches Chromium and its system libraries again only when Playwright or Node moves, and drawio's release only when drawio moves. On the development host on 2026-12-06, a build took 77 seconds after a source change, and 94 to 96 seconds after a change to `versions.toml` or `web/package-lock.json`. The Containerfile before that day took 97 seconds and 134 to 144 seconds. The image stays when the run ends, about 2.8 GB, and the next build starts from its layers. drawio's release is kept in Docker's build cache, not in the image: each drawio version adds about 135 MB there. `docker system df` counts it under the build cache, and `docker builder prune` removes it.

`scripts/suite.py` runs the browser tests through `scripts/e2e.py`, so the whole suite, `--changed`, and `scripts/release.py upgrade` and `cut` run them in the dev container too, and fetch no browser for the host. With `SEGL_E2E_CONTAINER=0` they run them on the host.

`web/playwright.config.ts` sets no `retries`, here or in CI: a test that fails once has failed. A second try would pass over these failures, and over a test that really fails now and then.

`web/e2e/menu-save.spec.ts` is about the Save item of the editor's menu. The editor shows it once the drawing has a file. The test answers the browser's save dialog with a file in the page's private file system, which it can read back. It saves a drawing, draws again, and presses Save. The same file then holds the whole drawing, and no dialog opened again. On another slot the menu has no Save item, so a drawing goes to its own file only.

`web/e2e/fonts.spec.ts` is about the one font file that is not the editor's own, Liberation Sans (`web/licenses/README.md`). A page fetches that file only when some text uses the face, so the test asks the page to load it, and checks that the browser took it as a font and that its bytes are the file in `web/fonts/`.

`web/e2e/history.spec.ts` is T-011 in two browsers, on slot 3, which the presence tests share and do not draw on. The server keeps at most one revision a second while people draw, so a test that needs two revisions waits a second before each drawing. It finds the revision from before a restore as a person does, as the row under the restore's. One of its tests opens the list at 390 pixels and checks that the page gained no sideways scroll.

`web/e2e/import.spec.ts` is T-009 in two browsers, on slot 7, which the tests about names and lost sockets share. The tests run one at a time, so an import takes nothing another test waits for. It exports through the editor's own menu. Chromium has a save dialog of its own there, which Playwright cannot drive, so the test takes that dialog away before the page loads (`withoutFilePickers` in `web/e2e/pages.ts`). The editor then saves the file as a download, as it does in Firefox and Safari, and the test reads it. The import goes through the bar's Import button and the browser's file dialog, which Playwright answers. One test drops a scene file on the canvas (`dropFile`), and one checks that the editor's own Open is gone.

`web/e2e/import-diagram.spec.ts` is T-036 in two browsers. An import replaces the whole diagram, so each test makes a file of its own. The pinned drawio compresses the file's second page itself, in its frame (`Graph.compress`). The slot is one constant at the top.

`web/e2e/saving.spec.ts` holds T-005, and reads the stored head over HTTP. `web/e2e/bar-steady.spec.ts` sees the bar say `Saving…` and then `Saved` through an edit. `web/e2e/durability.spec.ts` holds that "saved" means the disk: a killed server has the scene. `web/e2e/images.spec.ts` is T-007 up to the restart. A test places an image by dropping a PNG it made itself on the canvas (`png` and `dropImage` in `web/e2e/pages.ts`): the editor's own file dialog is the browser's file picker, which Playwright cannot drive. "The image renders" is checked on the canvas: the test reads the pixel in the middle of the image and expects the PNG's color (`expectPainted`). An image without its file is a gray placeholder. The editor stores its own encoding of an image, so the stored bytes are a PNG and not the dropped file byte for byte.

"Two browsers" in `TEST-PLAN.md` is two browser contexts against that server. The `person` fixture makes one: a page in a context of its own, with a display name already stored. `web/e2e/collab.spec.ts` holds T-001 to T-004, the broadcast of T-014, T-015, and T-016, and in the `board` project those tests are the WebSocket half of T-013, over `wss://…/board/collab`. T-004 takes the network away with `page.routeWebSocket`, which closes the page's socket and refuses the ones it tries next until the test restores it. One test holds the server's `scene` back for a second the same way, and fails if the page sends any of the drawing it loaded. Three hold the scene sent once (D2-037): a page that reloads a quiet slot gets a socket `scene` with no element, a page whose socket drops while another browser edits comes back to the same scene, and a batch the network loses with its socket reaches the other browser after the reconnect. `tapSockets` in `web/e2e/pages.ts` stands between the page and the server for those: it keeps what goes each way, can drop what the page sends, and can take the network away.

The browser reaches nginx by address, as `https://127.0.0.1:18951/board/`, and does not check the test certificate, which names the example sites. The mount tests in `tests/test_mount.py` cover the site names and verify the certificate.

`web/e2e/origin.spec.ts` is the Origin check of T-012 in a real browser, which writes the `Origin` header itself. The three projects reach one segl at three origins, so a page of one is a page of another site to the next. Such a page posts an import and asks for a display name, with requests a browser sends without asking leave, and each is answered `403` and changes nothing. It tries a `PATCH`, which the browser asks leave for first and never sends. It tries to read a slot, and to open the collaboration socket, which is refused in the handshake while the same address opens from the site's own page. A browser keeps the body of such an answer from the page and from the test, so the test reads the status off the wire, and reads the error code by sending the same request itself with the same `Origin`.

`web/e2e/network.spec.ts` is T-022, the network objects (D2-038), in two browser contexts at the three mounts. It shares slot 6 with the deleting tests, and each test scrolls to a region of the canvas of its own, far from the middle, before it places anything. `web/e2e/network.ts` has its helpers: the library's items, `place` and `drag` and `select` for an object, `attach` for a link's end, the panel, and `seen`, the records, tags, and labels a test compares across a reload, a restore, and an import. A click on the empty middle of a device that is already selected clears the selection, as the editor treats a click inside a selected group that hits none of its lines, so `select` clicks the device's name. `web/e2e/access.spec.ts` has the viewer's part.

`web/e2e/mount.spec.ts` is the page half of T-013 and T-010. It refuses every request to another origin, as with outbound network blocked, and fails if the page attempted one, asked for a path outside its mount, got an error status, or was sent a cookie.

A test's browser starts with a display name already in `localStorage` (`Tester`), as a returning visitor's does, and asks the server for none. segl gives one address 30 names a minute, and every browser test comes from `127.0.0.1`. The specs import `test` from `web/e2e/pages.ts`, which stores that name. The few tests about a new visitor opt out with `test.use({ storedName: null })`, and take 18 names in a run. The test server's word file is `Guest` and `Staff`.

The canvas is pixels, so the specs read the scene through `window.SEGL_CANVAS.document()`, a read-only handle the canvas adapter publishes (`web/src/canvas/handle.ts`). It returns the scene document as the editor serializes it for storage, which leaves deleted elements out. The head segl stores keeps them (D2-029). `peers()` returns the other connections the editor is drawing cursors for. `images()` returns the images on the canvas, each with the type of its file, or null while the canvas does not hold the file. `view()` returns the editor's scroll and zoom and the canvas's size, so a test can point at a scene point, and follow mode's tests can compare two browsers' views. `reconcile(local, remote)` runs the editor's own `reconcileElements` beside the canvas, and `web/e2e/reconcile.spec.ts` holds it to `tests/reconcile_cases.json`, the table the server's rule is held to. drawio has no such handle of its own, so Diagram mode publishes `window.SEGL_DIAGRAM` (`web/src/diagram/handle.ts`): `xml()` is the frame's whole diagram, `counts()` how often the page found its diagram had drifted, and `view()` the area of the diagram the frame shows, with its page.

## The empty scene

`src/segl/empty_scene.json` is the scene a new slot starts with (`DATA-MODEL.md`). `web/e2e/fixture.spec.ts` compares it with what the pinned editor produces for an empty canvas. When a new Excalidraw release changes that document, the test fails. Capture it again, and review the difference before committing it:

```bash
SEGL_UPDATE_FIXTURE=1 npm --prefix web run e2e -- fixture.spec.ts --project direct
```

## Checks

Python, from T01:

```bash
uv run pytest
uv run ruff check .
uv run ruff format --check .
uv run ty check
```

`uv run pytest` covers `tests/` and `tools/md2html`. The page tests (`tests/test_web.py`) use a small stand-in for `web/dist`, so pytest needs no web build. One of them holds the stand-in to the real build when `web/dist` exists, and skips when it does not. Some tests start a real `segl` process on a free loopback port. The mount tests (`tests/test_mount.py`) also start nginx in front of it, from a temporary copy of the `deploy/nginx/` files (`tests/harness.py`), and so does the display-name limit's test (`tests/test_names.py`). A test server's word file is `Guest` and `Staff`. On a host without nginx or openssl they skip, and the summary line says why. With `SEGL_REQUIRE_NGINX=1` they fail instead. The dev container and CI set it. The harness's own client is held at TLS 1.2 (`running_mount`). Under TLS 1.3 its WebSocket client, the `websockets` package, sometimes lost its request on a busy machine, and a test then failed with a handshake that was not answered. nginx runs the shipped files either way and still offers TLS 1.3, which the browser tests use. `uv run python tests/handshake_loop.py 3000 --busy 8` repeats the measurement, and with `--tls13` it runs without the hold, which is how to find out whether a newer `websockets` lets it go (`ROADMAP.md`, held until a dependency moves). When a server keeps a test waiting, the harness says what the server had written. A WebSocket handshake that is not answered in ten seconds fails the test with the last 40 lines of segl's log, and through nginx also of nginx's `error.log` and `access.log`, where the client's bare timeout used to be. Through nginx that failure comes when the connection ends, which may be later than the ten seconds: the client waits for nginx to let go. A server that has not stopped ten seconds after SIGTERM is killed, as before, and is now named in a warning in pytest's summary with the end of its log. `tests/test_harness.py` holds both, with a segl that is stopped where it stands (SIGSTOP) to stand in for a host that stalls. The release script's tests use fakes for the network, `gh`, and `git push`, and real `git` in a temporary repository. One test builds the wheel with `uv build` to confirm it carries `versions.toml` and the SQL migrations, so it needs the network the first time. The repository and slot tests each use a SQLite file in pytest's temporary folder. The room tests (`tests/test_room.py`) need no socket: a test's browser is a list of the messages the room delivered. The socket tests (`tests/test_collab.py`) use the FastAPI test client entered as a context manager, so that every socket of a test shares one event loop as in the server, then a real `segl` process, and then nginx in front of one, with the `websockets` client. The saver's tests (`tests/test_saver.py`) run a room over a real database with flush intervals of a hundredth of a second, or of an hour where only a leave or a stop may be the reason for a write, and with a clock the test moves for the history interval. `tests/test_durability.py` is T-005, T-006, and T-007 at the socket: it kills a `segl` process with SIGKILL, or stops it with SIGTERM, and starts another over the same folder. `tests/test_assets.py` covers the file store and its two routes, through nginx too. `tests/test_marks.py` is the scene sent once (D2-037): the scene route's mark while a flush's write, the route's own read of the head, and a restore's head write are each held in their worker thread, then a real process across a restart, and nginx in front of one. The room's count and what it sends for a mark are in `tests/test_room.py`. `tests/test_history.py` is the revision routes and restore: T-011 and the history part of T-008 at the socket, the 51st revision as the list route shows it, a restore across two kills of a `segl` process, and both through nginx. How a restore takes its turn with the head flushes is in `tests/test_saver.py`, where a test holds a write open in its worker thread. `tests/test_sweep.py` is T-012 as one walk: a table of one request for every route, asked as segl's own page asks, as a page of another site asks, and as a browser without a pass asks, in process and through nginx in front of a real process that has access codes. No answer may set a cookie or carry a CORS header, a refusal among them. One of its tests compares the table with the routes the application registers, so a new route has to join the walk. `tests/reconcile_cases.json` is one table of which copy of an element is kept. pytest, Vitest, and a browser test all read it. `tests/test_access.py` is the access codes: a code's normal form, the pass and each reason to refuse one with a clock the test moves, the count of wrong codes, the route, and each gate, then a real process with codes in its TOML, and nginx in front of one. `tests/test_networks.py` is `internal_networks`: in process, where the test says which address the client has, and against a real process that is sent `X-Forwarded-For`. `tests/harness.py` has a code, a secret, and `issue_pass` for the tests of the other routes. `tests/header_value_cases.json` is one table of what a page can, and cannot, send in a request header, which Vitest holds the page's stored pass to and pytest holds an issued pass to. ruff's settings are in `pyproject.toml`: 100-character lines, Markdown left alone, and `scripts/` kept to Python 3.11 syntax because the host's `python3` runs them. `tests/test_shell_scripts.py` runs shellcheck on every shell script that git tracks or would add, in any folder: a `.sh` or `.bash` file, or one whose first line runs sh, bash, or dash. The dev image has no `.git`. There git lists the files a new repository would add, so `.gitignore` still keeps files out (`tracked_files` in `scripts/suite.py`). `tests/test_suite.py` checks that both ways find the same files here. Its shellcheck is the one `versions.toml` pins, from the `shellcheck-py` package.

The dev container runs the same suite while it builds (below).

### pytest in several processes

`uv run pytest` runs the suite in worker processes side by side (pytest-xdist, `-n auto` in `pyproject.toml`). `conftest.py` at the repository root says how many, and asks `scripts/capacity.py`, as the browser tests do (the browser tests in groups, below):

- One worker for each core that is idle at that moment, less one, 8 at most, and no more than the free memory allows at 512 MiB a worker.
- When the machine is busy with other work and there is no room, it waits. It looks again every 15 seconds, and after ten minutes it goes ahead in one process.
- A run that names at most three test files, and no folder, stays in one process and does not wait. It is over before workers would have started.
- A run of named files that hold no more than a quarter of the suite's test functions, as `scripts/suite.py --changed` runs, does not wait either. It takes the workers there is room for now, and one process when there is none. The count is of `def test_` lines, before any parameters: 1,087 in the suite on 2026-11-15. On the earlier 4-core host, one such run waited 3 minutes 45 seconds for a busy machine, for 14 seconds of tests.

```bash
uv run pytest                        # the suite, in as many workers as there is room for
uv run pytest tests/test_health.py   # one file: one process, at once
uv run pytest -n 0                   # the suite in one process, as before
SEGL_TEST_GROUPS=2 uv run pytest     # this many workers, 11 at most. Nothing is measured, and nothing waits
SEGL_TEST_WAIT=0 uv run pytest       # do not wait for room
python3 scripts/capacity.py          # what there is room for now
```

The development host, with 64 cores, gets 8 workers, the limit, when it is idle. On the development host on 2026-12-06, 8 workers ran the 2,569 tests in 17 seconds, and the run took about 19. On the earlier 4-core host, idle, three workers ran the 1,924 tests in about 34 seconds on 2026-11-13, where one process took 79 to 92. With all four cores busy on purpose and `SEGL_TEST_WAIT=20`, a run there said `capacity: no room now (4.0 of 4 cores busy ...)`, waited 20 seconds, and ran in one process.

Each worker takes the ports for its servers from a range of its own (`free_port` in `tests/harness.py`: 1,000 ports a worker, from 20000). Two workers that asked the system for a free port could be handed the same one. Only `gw0` to `gw10` have a range, all below 32768, where the system's own ports start. So pytest runs 11 workers at most, whatever `SEGL_TEST_GROUPS` or `-n` says (`--maxprocesses` in `pyproject.toml`). A worker after them asks the system for its ports: a restart after a crash starts one. The range 31000 to 31999 is no worker's: the tests that stand in for a worker take it. Outside a worker the system picks the port, and `free_port` never hands out one it handed out before in that process: the system can pick the same port twice in a row. `scripts/e2e.py` refuses to start when something listens on one of its ports. Some tests replace that check with a stand-in. A test that keeps the real check takes its port base from an `e2e_port_base` fixture (`held_ports` in `tests/harness.py`). The fixture holds the group's seven ports, bound and not listened on, until the test ends. The script then finds them free, and no other process can take one first. A port that was only looked at could be taken in between. A look at a port the system hands out can also connect to itself, and find a server that is not there. A test must not use a fixed port or a fixed path outside its `tmp_path`.

The package build and the install test are one job each. They wait the same way before they start (`python3 scripts/capacity.py --wait`), and go ahead after ten minutes.

Web, from T04:

```bash
npm --prefix web ci --ignore-scripts   # the locked packages, into web/node_modules
npm --prefix web run check             # tsc --noEmit
npm --prefix web test                  # Vitest
npm --prefix web run format:check      # Prettier
npm --prefix web run build             # web/dist, which Python serves
npm --prefix web run e2e               # Playwright, against Python serving that build
python3 scripts/e2e.py                 # the same tests, in groups side by side (below)
```

The build also fetches the source archive of drawio's release from GitHub, the first time. It checks the archive's `src/main/webapp`, drawio's built editor, by git's hash of that folder, which `versions.toml` holds (`web/scripts/drawio.ts`, D2-039). It keeps the unpacked web files in `~/.cache/segl/drawio`, or the folder `SEGL_DRAWIO_CACHE` names, so a later build needs no network for it. Two builds at once may share the cache: each unpacks into a folder of its own and then moves it into place, and the one that finishes second keeps the first one's folder. It copies them into `web/dist/drawio/`, 3,300 files and 128 MiB, with segl's two settings files from `web/drawio/js/` over drawio's. The dev server serves the same files at `/drawio/`. An archive whose `src/main/webapp` has another hash than the pin stops the build.

`npm --prefix web run format` rewrites the files Prettier would complain about. Vitest covers the modules that need no browser: how the page finds segl's root, slot parsing and the last slot, display names, slot titles, the canvas adapter's reading of a stored scene, the collaboration session (against a socket, a canvas, and a file server the test supplies, with a clock it moves), the messages of the socket, the files of images (`web/src/collab/files.ts`, and the `data:` URL codec beside it), the stored pass (`web/src/pass.ts`), the access page's logic (`web/src/access.ts`: what the server's answer to a code means, and the words for it), the notice in the bar, and the build scripts. `tests/display_name_cases.json` is one table of typed names and what segl shows for each. Vitest and pytest both read it, so the browser's title case and the server's cannot drift apart. A test (`tests/test_pins.py`) holds `web/package.json`, `web/package-lock.json`, and `web/.node-version` to `versions.toml`.

CI runs the same commands (`.github/workflows/ci.yml`), in three jobs side by side, and then a fourth:

- `checks`: ruff, ty, the web checks, the build, and pytest, with nginx installed and `SEGL_REQUIRE_NGINX=1`. It keeps pytest's JUnit report when pytest passed.
- `browser`: the browser tests, in two parts, each on a runner of its own, with three groups each (`scripts/e2e.py --part`, below). Each part that passed keeps its report.
- `package`: the build of the `.deb` and the install test (the package, below).
- `testplan`: once `checks` and `browser` pass, `scripts/testplan.py` judges the test plan's rows from those three reports. It runs no test (the test plan as one command, below).

### The suite in one command

```bash
python3 scripts/suite.py                    # everything CI runs, side by side where it can
python3 scripts/suite.py --changed          # only what covers the files that changed
python3 scripts/suite.py --changed --plan   # say what that would run, and why; run nothing
python3 scripts/suite.py --changed --base origin/main   # start from this, taken as good
```

`scripts/suite.py` runs CI's checks in four stages. A stage starts when the one before it has ended.

1. `uv sync` and `npm install`, side by side.
2. The quick checks, side by side: `ruff check`, `ruff format --check`, ty, tsc, Vitest, Prettier, and the web build. Together they took about ten seconds on the earlier 4-core host. Before any browser test, the browser of the pinned Playwright joins them (`playwright install chromium`, under a second when the build is there), only when the browser tests run on the host (`SEGL_E2E_CONTAINER=0`) and `PW_WS_ENDPOINT` names no browser running elsewhere.
3. The long ones: the browser tests, the install test when a change reaches it, and pytest. The longest starts first. The next starts beside it when `scripts/capacity.py` finds room for one more on two looks in a row, five seconds apart, or else when it ends. On the earlier 4-core host the browser tests filled the machine, so pytest waited for them. The development host has 64 cores, so the long ones run side by side unless other work fills it.
4. The test plan's rows (the test plan as one command, below). pytest and the browser tests each leave a report. `scripts/testplan.py` judges the rows from the two, as CI's `testplan` job does. So a test that a row names and that skips on this host fails the suite here too. T-017, T-018, and T-021 are not judged, as in that job.

Each command is named as it starts. Each line it prints starts with its short name, such as `pytest:`. A failure stops the commands beside it, and no later stage starts. Ctrl+C stops every command, and what each started. The install test and the package build stop at once and clean up: their containers and their folders under `/tmp` go. A stop is an interrupt (SIGINT), and a kill 30 seconds later for a command that is still there. A shell script starts a background job (`python3 scripts/suite.py &`) with interrupts ignored, and so every command the suite starts there ignores them too. There the suite follows the interrupt with one SIGTERM after two seconds, which bash and Python both act on. SIGTERM stops the suite, `scripts/release.py`, and `scripts/e2e.py` as Ctrl+C does: this is how to stop a background job. In the foreground no SIGTERM follows: a second signal would cut short the clean-up the first one started. For the same reason each script takes only the first stop: it ignores a second Ctrl+C or SIGTERM during its clean-up (`stop_once` in `scripts/release_proc.py`). `scripts/release.py` stops each command it runs in the same way, those that ask on the terminal among them. At a terminal, a short command shares the script's process group, in the foreground and in a background job alike. So `fg` brings it back with the script, and it can ask on the terminal. In the background, a command that asks there stops the whole job until `fg`, as any job does. Ctrl+C, and `kill %1` at the shell, reach the whole group, the command among them, and the script does not tell the command again. A second Ctrl+C or `kill %1` reaches the command again, as it would without the script, and may cut its clean-up short. A signal to the script alone, such as `kill -INT` with its process ID, reaches the script only, and the script tells the command once. To tell the two apart, the script starts a witness beside each short command at a terminal: a `cat` in the same group that blocks SIGINT and SIGTERM. A signal to the group stays pending there, and `/proc` shows it. The sender's `si_code` cannot tell them apart: it is `SI_KERNEL` for Ctrl+C, but `SI_USER` for a `kill` of the script alone and of its whole group alike. Away from a terminal, a short command has a process group of its own, as a long one has a session of its own. A signal to the script's group then does not reach it, and the script tells it to stop once, whoever had the signal: the script alone, as from an editor's stop button, or its whole group. `scripts/e2e.py` stops its `docker build` and `docker run` the same way, and `docker run` hands the interrupt to the run inside. A kill of a long command ends its whole session, so what it ran in a group of its own goes too. A clean-up that hangs ends with the kill after 30 seconds. `Ctrl+\` (SIGQUIT) ends a script at once, but leaves its long commands running: each is a session of its own. Of two that fail side by side, the one first in the list above is reported.

A pass is kept in the git folder (`.git/segl-suite-passed`), against the tree as `git add --all` would commit it. That hash comes from an index of its own, which starts from `HEAD` with no stat data, so git hashes every file again: about a tenth of a second on the earlier 4-core host. A pass of `--changed` is kept too, and says so, so the next `--changed` starts from it. The pass may take in the lock file that `uv sync` or `npm install` writes when that file is behind its pins. A change to any other file after the suite chose its commands keeps no pass.

`--changed` starts from a tree known to be good: the one the suite last passed on here, whole or for what changed, or a commit that CI passed on, of its newest 20 (`gh run list`). It takes the one with the fewest changed files. Without `gh`, or offline, only the kept pass counts. With neither, it runs the whole suite, and judges the rows. Otherwise it runs a part of the tests and judges no rows: CI does on the push. For each file that differs, it adds what covers it:

| A change to | Runs |
|---|---|
| `pyproject.toml`, `uv.lock`, `.python-version` | `uv sync`, ruff, ty, and all of pytest |
| `web/package.json`, `web/package-lock.json`, `web/.node-version` | `npm install`, every web check, all of Vitest, and every browser test |
| a Python file | ruff and ty, and the tests that import it, start it, or name it |
| `src/segl/`, but `src/segl/update/`, and `deploy/nginx/` | every browser test, after the build |
| `deploy/`, but its `Containerfile`, and `src/segl/update/` and `src/segl/cli.py` | the install test |
| `deploy/Containerfile`, `.dockerignore` | every browser test, which run in the image they make |
| a file in `web/src/` | tsc, Prettier, the Vitest tests that import it (`vitest related`), the build, and every browser test |
| a spec in `web/e2e/` | tsc, Prettier, and that spec |
| another file in `web/e2e/`, or `web/playwright.config.ts` | every browser test |
| Markdown, `tools/md2html/`, `images/` | the documentation site's check (`scripts/build_docs.py`) |
| any file | the tests that name it, `tests/test_license_headers.py`, and `tests/test_shell_scripts.py` |

How it finds the tests of a file:

- By import, through any module of `scripts/`, `tests/`, and `tools/md2html/`, and the `segl` package as one. A module that starts segl as a process (`"-m", "segl"`) depends on all of `src/segl`. What a `conftest.py` imports is not followed, since it imports for many tests. A change to a `conftest.py` runs every test of its folder.
- By name: a test reaches a file when it, or a module it imports, builds the file's path (`ROOT / "deploy" / "nginx"`, or `DEBIAN / "build.sh"` after `DEBIAN = DEPLOY / "debian"`) or names the file (`"versions.toml"`, or `".dockerignore"`, which starts with a dot). A folder name alone, such as `"tests/"`, counts only when a path is built under it: elsewhere it is a label.
- A web test names a file in quotes. A spec that does runs alone. A helper in `web/e2e/` that does runs every spec.

The plan lists each file with what covers it, and says which files nothing covers. The rules err toward running more. They can still miss a file that a test reads by a path it computes. CI runs everything on every push, and a release is published only after CI passed on its commit.

`scripts/release.py upgrade` and `cut` run the suite this way (`RELEASING.md`).

## The dev container

The dev container is Ubuntu 26.04 with uv, Node, nginx, and Chromium (`deploy/Containerfile`). It needs Docker from the host, with BuildKit, the builder Docker uses since version 23, and nothing else. The old builder (`DOCKER_BUILDKIT=0`) cannot build it: the last step mounts a build cache. From the repository root:

```bash
docker build -f deploy/Containerfile -t segl-dev .   # the web checks, the web build, and pytest
docker run --rm --init segl-dev                      # the test plan's rows, one line each
```

The build stops at the first check that fails. The run is `scripts/testplan.py` (next section): pytest again, then the browser tests in groups (above). It took about ten minutes when the browser tests ran in one process. On the development host on 2026-12-06 it printed `All 29 rows passed.` after 284 seconds. It exits 0 when every row passed. `--init` gives the container a first process that cleans up after the processes the tests end. A start syncs nothing (`UV_NO_SYNC=1`), so the container needs no network: on 2026-12-06, `docker run --rm --init --network none segl-dev` printed `All 29 rows passed.` too.

Chromium runs in the Ubuntu 26.04 image itself. Playwright lists that Ubuntu, `playwright install-deps chromium` installs the libraries, and Playwright starts Chromium with `--no-sandbox` and `--disable-dev-shm-usage`, so `docker run` needs no extra flag. The Playwright image and `PW_WS_ENDPOINT` are for a host without the libraries, not for the container.

The tests run as the image's `ubuntu` account, on uv's Python. The image has no system Python for them to fall back on, and `UV_PYTHON_PREFERENCE=only-managed` would refuse one.

Rootless Docker takes the same two commands. T11 ran both under rootful Docker 29.8.2 and under rootless Docker 29.8.2, before the build cache was added (2026-12-06), which rootless Docker has not built since. The rootless daemon was started by hand with `dockerd-rootless.sh`, on rootlesskit's own network driver. Podman reads the same file and was not tried: the development host has none.

## The test plan as one command

```bash
uv run python scripts/testplan.py
```

It runs pytest whole, then the browser tests whole, and prints one line for each row of `TEST-PLAN.md`:

```text
  T-001  pass  2 pytest, 3 browser
  T-002  pass  1 pytest, 3 browser
```

`tests/testplan.toml` names the tests that run each row. A row passes when every test it names ran and passed. A skipped test fails its row. So does a browser test that missed one of its projects: the three mounts, the three `access-` projects, or `restart`. A failed row lists what failed under it. The command exits 0 when every row passed and both suites did.

Every browser test has a place in the table. Most are in a row. A test that proves no row is under `[outside]`, with its reason. A title that a spec builds in a loop is named as the spec writes it, with its `${...}`. It stands for every test built from it. A browser test that ran and has no place fails the command, which lists it. Every pytest file has a place too: a row names a test of it, or `[outside]` says what the file holds. A pytest file that ran and has none fails the command the same way.

Above the rows it prints what an evidence block needs (`TEST-PLAN.md`, evidence): the revision, the Python and where it came from, Node, nginx, Excalidraw, Playwright, and Chromium.

It needs what `npm --prefix web run e2e` needs: the build and a browser. T-017 is not run here: `deploy/debian/package-test.sh` installs the `.deb` (the package, below). T-018 is judged in the dev container alone, where it passes when the other rows did, on uv's Python.

Given reports, it runs no tests, and judges the rows from those files alone:

```bash
python3 scripts/testplan.py --pytest-report pytest.xml \
  --browser-report browser-1.json --browser-report browser-2.json
```

`uv run pytest --junitxml=FILE` writes the first, and `scripts/e2e.py --report FILE` writes the others. CI's `testplan` job runs it this way, once `checks` and `browser` pass, and so does `scripts/suite.py` at the end of a whole run. `--browser-report` comes once for each part. A test fails when it failed in any part. A report that is missing fails every row that needs it. It needs no pytest, no build, and no browser, so any `python3` from 3.11 runs it. Above the rows it prints only the revision and the tree's pins, and says that no test ran there. It does not judge the suites' exit status: the jobs that ran them do. It exits 0 when every row passed. T-018 is not judged this way, not even in the dev container.

`tests/test_testplan.py` holds the table to the test plan's rows and to the tests' names. A test that is renamed fails pytest until the table follows. So does a new browser test, until a row names it or `[outside]` says why none does. So does a new pytest file under `tests/` or `tools/`. That check reads each spec's `test('title', ...)` calls. It fails in words for a test whose title is not written out, and for a spec outside `web/e2e/*.spec.ts`. It holds the judging to made-up reports, and the command to stand-ins for the two suites. It holds the command given reports to made-up files of two parts, and CI's `testplan` job to one report for each part.

## Size runs

```bash
npm --prefix web run stretch
```

It runs the two sizes of `TEST-PLAN.md`: ten editors on one slot, and a slot of 1,024 elements. `web/stretch/sizes.stretch.ts` has both, and `web/playwright.stretch.config.ts` runs them against Python alone and through nginx at `/board/`. Each test prints what it measured, on lines that start with `stretch:`.

- Ten editors: ten browser contexts join one slot. All draw at once, three times, then all move a rectangle twenty steps at once. Every browser must end with the same scene, and the stored scene must have every rectangle.
- 1,024 elements: one rectangle, doubled ten times with select-all and duplicate, while a second browser watches. A third browser then loads the slot, draws one more rectangle, and the second moves all 1,025 at once. All three must end with the same scene.

The runs are not part of the gate and hold no time to a limit. They fail when the browsers end with different scenes, and when the new browser on the slot of 1,024 elements gets a socket `scene` of 1,000 characters or more: it should hold only what changed since the scene came over HTTP (D2-037). They use the browser tests' servers and ports, so run one or the other. In the dev container: `docker run --rm --init segl-dev npm --prefix web run stretch`. The times are those of the machine and of a browser that draws without a GPU. `draft2/STATUS.md` has the numbers of T11's run.

## The package

```bash
deploy/debian/build-deb.sh        # dist/segl_<version>_amd64.deb
deploy/debian/package-test.sh     # builds one of its own, installs it, and updates it (T-017, T-021)
deploy/debian/package-test.sh dist/segl_<version>_amd64.deb   # installs one already built
```

`build-deb.sh` builds the package in a clean `ubuntu:26.04` container, from the two lockfiles (`DEPLOY.md`, the package). It hands the container every tracked file and every untracked file git does not ignore, so work in progress builds too. The files in the package carry the last commit's time. The build ends with lintian, and a lintian error fails it. On the earlier 4-core host a build took 47 seconds, and 50 without the download caches (`SEGL_UV_CACHE=` and `SEGL_NPM_CACHE=`), once the builder image existed. Building that image the first time took 69 seconds. Three builds of one tree gave the same file, byte for byte.

`package-test.sh` is T-017. Given no package, it builds one in a folder of its own, which goes when the test ends, and leaves `dist/` alone: `dist/` holds what was built there on purpose, such as a release's package, and a test of the same version would put its own in that place. To keep the package, build it into `dist/` first and give the test its path. It boots an `ubuntu:26.04` container with systemd as PID 1 (`deploy/debian/Containerfile.systemd`), with nginx, Ubuntu's `ssl-cert`, and curl, and no Python. The container's host name is `dev.example.com`, the name in `site-board.example.conf`, so the snakeoil certificate Ubuntu makes there is for that name. Then `deploy/debian/systemd-test.sh` runs in it and prints one `PASS` or `FAIL` line for each check:

- The package installs with apt. The interpreter is under `/opt/segl/python` at the pin, the virtualenv runs it, and `segl --version` reads the packaged `versions.toml`. The settings are mode `0640` for root and segl's group, and user `segl` can write nothing but `/opt/segl/var`.
- Nothing starts on install. `systemctl enable --now segl` starts the unit, as user `segl`, on loopback alone.
- nginx gets the `deploy/nginx/` files and `site-board.example.conf`, with the commands `deploy/OPERATOR.md` gives. A TLS request, checked against the snakeoil certificate, gets the slot page, its script, and a font through `/board/`.
- The package's own Python draws an element over the WebSocket through nginx (`deploy/debian/socket_check.py`). The element is still there after a restart.
- A setting segl cannot use stops the unit, the journal names the key, and systemd does not start it again.
- With access codes in the file, a code buys a pass, and the journal has neither the code nor the secret.
- An upgrade with apt keeps the settings and the board and restarts segl. A stop is clean and leaves no write-ahead log. Remove keeps the settings and the board. Purge removes the settings and the update folder, keeps the board, and says so.

The same run is T-021, the update. `segl update` needs releases to install, so `package-test.sh` makes them from the package under test (`deploy/debian/test-releases.sh`): 9.0.1 to 9.0.5, each the same package with a few files changed, and each signed with a throwaway key that those packages trust. 9.0.2 adds a statement to the package's `segl-proxy.conf`. 9.0.3 does not start. 9.0.4 changes the line of `segl-proxy.conf` that the test's site edits. A stand-in for GitHub serves them over HTTPS (`deploy/debian/fake_github.py`), with a certificate from a CA the test makes, and a small CONNECT proxy logs what goes through it (`deploy/debian/connect_proxy.py`). Both run on the package's own Python. The checks:

- `segl update --check` refuses the stand-in's certificate until the test installs its CA with `update-ca-certificates`. Then it finds 9.0.2, with exit status 100, and `--proxy` sends the request through the proxy.
- A package changed after signing, and a release signed by another key, are refused. segl is not stopped, and nothing is saved.
- The site's `segl.toml` loses `update_proxy` and gets a value and a comment of its own, and its `segl-proxy.conf` gets an edit. The update to 9.0.2 puts `update_proxy` back with its note, keeps the site's lines, merges the release's statement into the nginx file beside the site's edit, passes `nginx -t`, reloads nginx, and answers as 9.0.2 with the board still there.
- 9.0.3, which does not start, and 9.0.4, which clashes with the site's edit, are taken out again. 9.0.2 answers, and the settings and the nginx file are as they were.
- The timer is not enabled. Turned on, its next run is from 21:00 to 03:00. A run leaves out 9.0.4, which failed, and the next run installs 9.0.5 through `update_proxy`.
- With the stand-in stopped, `--from` installs 9.0.2 from its folder.

On the development host on 2026-12-06, the whole run passed all 234 checks in 171 seconds, the package's build included. On the earlier 4-core host on 2026-11-13 it took 191 seconds, twice: about a minute for the build and the test releases, and 130 seconds in the container. It took 334 seconds there before three changes: the image the test boots is built while the package builds, the test releases are packed with fast compression and side by side, and `segl update` no longer waits for systemd's start limit on a release that keeps stopping. The test prints how long each section took, in brackets after it. The longest is the release that does not start, 29 seconds.

The test releases also carry the apt upgrade by hand: 9.0.1 over the package under test. Set `SEGL_KEEP_CONTAINER=1` to leave the container running afterwards and look around in it. The host needs `ssh-keygen` and `openssl` for the keys and the certificates.

The container is privileged, because systemd as PID 1 needs a cgroup tree of its own. The test was run under rootful Docker.

`deploy/debian/image.sh` makes both images: the builder and the one the test boots. It builds an image only when the image's label does not hold its Containerfile's hash, so a kept image is used as it is. CI keeps both between runs, and makes them again each week, for the base images' fixes, and when a Containerfile changes.

The update from a real release is `deploy/debian/real-update-test.sh`:

```bash
deploy/debian/real-update-test.sh v0.1.0 dist   # v0.1.0 from GitHub, then this version's signed files in dist/
deploy/debian/real-update-test.sh v0.1.0        # v0.1.0 from GitHub, then this version from GitHub
```

It downloads the earlier release's three files from GitHub and checks them against `deploy/release-signers`, then boots the image the install test boots, with `deploy/` and a folder of its own mounted read-only, and runs `deploy/debian/real-update.sh` in it. That installs the earlier release with apt, sets up nginx as that release's `deploy/OPERATOR.md` says, edits a setting and an nginx file as a site would, and draws on a board with the earlier release's own `socket_check.py`. Then it runs the earlier release's `segl update`, and checks the version, the unit, nginx, both boards, and that every line of the site's files is still there in order. From GitHub it also runs `--check` before and after, and the nightly timer. `publish` runs both (`RELEASING.md`). Without a signed `dist/` the first form fails at the signature: the earlier release trusts only the release key. On the earlier 4-core host on 2026-11-16, v0.1.0 to 0.2.0 took 35 seconds from the signed files, 39 checks, and 39 seconds from GitHub, 45 checks. `SEGL_KEEP_CONTAINER=1` leaves the container running.

`tests/test_package.py` reads the same files without building anything: the units, the nfpm spec, the maintainer scripts, the copyright file, and the operator notes. The update's own logic has pytest tests that need no container (`tests/test_update_*.py`): the merge of settings, the merge of nginx files with the real `diff3`, the signature check with the real `ssh-keygen`, the HTTPS client against a local server and a local proxy, and the update's order with apt, systemctl, and nginx played by a stand-in. It also runs `web/scripts/collect-licenses.ts` against the real web build, when there is one, so a bundled package or a font without a license text fails pytest.

## Dev loop

Two processes, each in its own terminal:

```bash
uv run segl                 # Python on 127.0.0.1:8888, development defaults, data in var/
npm --prefix web run dev    # Vite on 127.0.0.1:5173, with hot reload
```

Open `http://127.0.0.1:5173/s/1`. Vite proxies `/api` and `/collab` (the WebSocket) to Python with `changeOrigin: false`, so the Origin check still matches. Two browser windows on that address collaborate as they do in production. `SEGL_API_URL` names a Python on another address. The dev server serves the editor's canvas fonts from the npm package at `/fonts/`, where the build puts a copy.

The dev server serves the page itself, at the host root, with no `SEGL_CONFIG`. The app then takes the host root as segl's root and asks `api/v1/config` whether an access code is needed (`ARCHITECTURE.md`). Mounting under a path such as `/board/` is tested through nginx and the production build, not the dev server (`TEST-PLAN.md` T-013).

Python serves the production build as well. After `npm --prefix web run build`, `uv run segl` serves it at `http://127.0.0.1:8888/s/1`, from `web/dist` (`web_dir` in `DEPLOY.md`). Without a build it says `no web application in web/dist` and serves the API alone, which is all the dev server needs. Python reads the build when it starts, so restart it after building again.

Everything that touches Excalidraw is in `web/src/canvas/`. The rest of the application imports that folder and never the package. The network objects' symbols and rules are plain code in `web/src/network/`, which Vitest runs, and `web/src/canvas/network.ts` turns them into the editor's elements. The collaboration code in `web/src/collab/` knows the canvas only as `SceneEditor`, six methods that `web/src/canvas/editor.ts` implements. In development React constructs the editor twice and mounts one, so `Canvas.tsx` waits for the editor's first change before it hands the editor on. The application version in the segl bar comes from `versions.toml` at build time (`web/scripts/app-version.ts`).

## Documentation site

Every Markdown file in the repository is published as HTML at <https://robert-patrick-texas.github.io/segl/> (D2-024). `README.md` is the index page. Every page carries the same left-hand index of all pages, and that index opens with the project name linking to the GitHub repository. `.md` links become links between pages.

```bash
python3 scripts/build_docs.py          # build _site/ and check every link, anchor, and image
python3 scripts/build_docs.py /tmp/x   # build somewhere else
```

Open `_site/index.html` in a browser to review it.

The script runs `tools/md2html`, copied from vakr, with segl's settings:

- the project name and repository from `versions.toml`
- the repository entry at the top of the index (`--repo-in-index`)
- `.github/` left out
- `--check`

It also copies `images/` into the site whole, and fails on a raw HTML `<img>` whose file is missing, which md2html does not check itself.

`.github/workflows/pages.yml` runs the same script on every push to `main` and deploys `_site/`. A broken link stops the deploy.

`tools/md2html` stays portable. It imports nothing from segl and hard-codes nothing about it, so it can go back to vakr unchanged. `uv run pytest` runs its tests with the rest of the suite. Its two packages are the `docs` dependency group, at the `[python.docs]` pins in `versions.toml`, and its inline script metadata mirrors them.

## Images

Pictures for any page go in `images/` at the repository root. The site build copies the folder whole, so one relative path works on GitHub and on the published site, from Markdown and from HTML.

From a file at the root, such as `README.md`:

```markdown
![Two slots open side by side](images/two-slots.png)
```

From a file one folder down, in `docs/`, `draft2/`, or `journal/`:

```markdown
![Two slots open side by side](../images/two-slots.png)
```

```html
<img src="../images/two-slots.png" alt="Two slots open side by side" width="1600" height="900">
```

- Use PNG, JPEG, GIF, SVG, or WebP, with lowercase hyphenated file names.
- Give every picture alt text. In HTML, `width` and `height` (the file's size in pixels) let the page reserve the space before the picture loads.
- Keep files small. Git keeps every version of every picture.

## Releases

`RELEASING.md`.
