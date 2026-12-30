# Changelog

Summarized history of changes to source and documents. Newest release first. The release script turns `Unreleased` into the next release note. Keep the one-to-three sentence summary, then only the topic headings that have bullets: New, Changed, Fixed, Additional Notes.

## Unreleased

## 0.21.0 — 2026-12-30

Slots open faster, most of all slots 8 and 9.

### Changed

- A slot opens sooner. The page asks for the editor together with the slot's data, and no longer waits 0.3 seconds for nothing when it opens or reloads. T-039 in the test plan holds it.
- A browser keeps drawio's files until they change. Before, it asked segl about 14 of them each time slot 8 or 9 opened. Now it asks for one, drawio's own page. After an update that changes drawio, it fetches the files once. A site that puts a settings file of its own in drawio's place must restart segl for browsers to take it.
- fastapi 0.170.8, moved by `scripts/release.py upgrade` after the whole suite passed with it. Nothing is held.

### Fixed

- An editor that does not load says so, and says to reload the page. Before, the page went blank.

## 0.20.1 — 2026-12-30

In dark, the screen no longer turns white while a slot loads.

### Fixed

- In dark, the page stays dark on a move to another slot. On a reload it does too, but for one frame. Before, the page was white until the editor was there: for up to a second on slots 8 and 9, and longer on a slow network. drawio now shows once it is ready, and `Loading the editor…` shows until then, in light too. T-038 in the test plan holds it.

## 0.20.0 — 2026-12-30

segl remembers each person's choice of light or dark, on every slot, and drawio's menu has it too. A new page shows segl in screenshots. The documentation site shows its long tables as one column, with a row for each item.

### New

- drawio's Settings menu has `Dark`, beside Theme, on slots 8 and 9. In dark, it says `Light`. T-038 in the test plan holds it.
- `docs/SCREENSHOTS.md` shows a sample network on a whiteboard, in drawio's Sketch theme, and in Diagram mode, each in light and dark.

### Changed

- The documentation site no longer has a table that scrolls sideways on a computer's screen, or squeezes long text beside narrow columns. Such a table is one column, with a row for each item. An ID such as S-001 stays on one line.
- The documentation site copies the pictures that its pages show, not all of `images/`. The check of HTML pictures is in `tools/md2html` now, and covers `srcset` too.
- fastapi 0.170.6 and httpx2 2.18.4, moved after the whole suite passed with them. With this fastapi, every path that takes `GET` answers `HEAD` too. Nothing is held.

### Fixed

- segl remembers dark mode. A person's choice of light or dark is there after a reload, and holds for all nine slots, in their browser alone. Before, each reload and each move to another slot was light again. T-038 in the test plan holds it.

## 0.19.0 — 2026-12-25

The whiteboards move to Excalidraw's newer builds, with sticky notes, a minimap, and more tools. The words a person types in a text now stay when another person moves it, in most cases.

### New

- The whiteboards have the newer editor's tools: sticky notes, draw to shape, a bucket fill, a lasso, a minimap, and a zoom menu. A label can be moved along its arrow. An ellipse can become a pie slice.

### Changed

- Excalidraw 0.18.0-6917251, the newest build under npm's `next` tag, in place of 0.18.1. segl follows these builds from now on (D2-025). A board drawn before opens with its elements and its arrows' ties. T-009 and T-011 in the test plan hold it.
- A line or an arrow has a maximum length: 75,000 pixels wide or high. A person who draws a longer one sees it shortened as they let go. A longer one that is already on a board no longer shows, since Excalidraw takes it off. The server keeps it. T-009 in the test plan holds it.
- A pasted or a dropped link to Google Drive, Microsoft Forms, or Instagram becomes a web page on the whiteboard. Before, it stayed text or did nothing.
- Pasted lines become one text, with an offer to split them. Before, each line was a text of its own.
- The release script follows Excalidraw's builds. `check` lists a newer build and does not fail the gate for it. `upgrade` tries it with the whole suite. `check` also says when a stable release newer than 0.18.1 is out.
- The pins of KaTeX and lodash-es are gone from `[web.overrides]`, since neither is under Excalidraw any more.
- fastapi 0.168.5, moved by `scripts/release.py upgrade` after the whole suite passed with it. Nothing is held.

### Fixed

- A person can type in a text on a whiteboard while another moves it, or changes its color or size. The words and the change both stay. Words can still be lost when the typist leaves the text while the drag goes on, or when the network is slow or gone. If two people type in one text, the words of the one who leaves it last stand. T-002 in the test plan holds it.
- One person types in the label of a shape while another deletes the shape. When the typist leaves the label, the shape comes back with it. On a slow or lost network the label can still come back alone.
- A person who may only look sees no panel for a network object. Where the menu opens after the release, a right-click on one showed the panel, and its buttons changed the drawing in that browser alone. T-022 in the test plan holds it.
- The panel for a network object moves beside the editor's Properties. Before, Properties covered it.
- With `embed_sites` set, a link such as `https://youtube.com/@someone` names the entry that is missing. Before, the box could stay empty.
- `segl update` says so when an answer from GitHub is not HTTP, or when its content stops before the end. Before, the first ended in a traceback, and a package that came in part was said not to match its checksum. An update also goes back to the version before when the new segl's own answer is not HTTP.
- The package carries the license texts of the projects compiled into Excalidraw's font code. They are subset-font, harfbuzzjs, and fonteditor-core, with HarfBuzz, WOFF2, Brotli, and the libraries they are built with. `web/licenses/README.md` lists them.

### Additional Notes

- In the image export, `Include drawing data` says to import the file later to edit it. segl's Import takes `.excalidraw` files and no image. To keep a drawing you can edit, use `Save to...` in the menu.

## 0.18.0 — 2026-12-25

Each person can pick drawio's theme in Diagram mode. Classic stays the default.

### New

- Diagram mode has drawio's themes: Classic, Simple, Minimal, Sketch, and Atlas. A person picks one in drawio's menu, under `Settings`, `Theme`. When drawio then asks for a restart, reload the page to see the theme. The choice is that person's own, in their browser, for slots 8 and 9. People on different themes work on one diagram together. What a person draws takes the style of their theme, and everyone sees it so. In Sketch, that is a hand-drawn font and curved links. In Simple, it is curved links. A person who picks no theme stays on Classic (D-008). T-037 in the test plan runs it in the Sketch theme.

## 0.17.0 — 2026-12-24

Slot 8 is a second diagram slot, and both diagram slots import `.drawio` files. drawio moves to 33.0.9, and fourteen more components to their newest releases. The update empties slot 8, so export what you want to keep from it first.

### New

- Slot 8 is Diagram mode, as slot 9 is: drawio's editor, with a diagram, a History, and a pen of its own. Slots 1 to 7 are whiteboards. T-035 in the test plan holds it.
- Import takes a `.drawio` file on a diagram slot. After a second press, the file's diagram replaces the one there for everyone, and each browser opens its first page. The diagram before it stays in History, marked `Before import`. While someone holds the pen, only the holder imports. The import route's refusal `diagram_mode` is gone (D-007, D2-044). T-036 in the test plan holds it.

### Changed

- Breaking: migration `0005` drops slot 8's whiteboard, its revisions, and its file rows, and gives it the empty diagram at a new epoch. Its title stays. No file under `assets_dir` is removed.
- The whiteboard editor's Help dialog has its keyboard shortcuts and no links to Excalidraw's documentation, blog, GitHub, and YouTube. The editor's library panel still links to Excalidraw's sites. T-009 in the test plan holds it.
- drawio 33.0.9, the editor of Diagram mode. Its labels are in sentence case, such as `Insert page`. The menu `Extras` is now `Settings`, and the toolbar's `Freehand` is now `Draw`.
- The web build takes drawio's web files from the source archive of its release's tag, since drawio's releases carry no `draw.war` from 33.0.3 on. It checks them by git's hash of `src/main/webapp`, which `versions.toml` holds beside the version. `release.py upgrade` reads that hash from GitHub.
- The web build takes newer releases of three packages under Excalidraw: KaTeX 0.19.1, lodash-es 4.18.1, and nanoid 6.0.2. `npm audit` reports nothing. The table `[web.overrides]` in `versions.toml` pins them, and `release.py check` and `upgrade` follow them.
- Node 26.15.1, fastapi 0.168.4, uvicorn 0.58.0, react-router 8.5.5, `@playwright/test` 1.66.1, `@vitejs/plugin-react` 6.4.0, and vite 8.4.6, moved by `scripts/release.py upgrade` after the whole suite passed with them. So did the uv image 0.14.0 in the container files, with the install test. httpx2 2.18.2, markdown-it-py 4.4.0, and mdit-py-plugins 0.8.0 moved after pytest passed with each, ruff 0.17.8 after `ruff check` and `ruff format --check`, ty 1.5.0 after `ty check`, and TypeScript 7.1.2 after the web type check. Both lock files were refreshed. Below the pins, starlette moved to 1.11.2, rolldown to 1.6.0, and dompurify to 3.5.2. Nothing is held.
- `scripts/suite.py` judges the test plan's rows at the end of a whole run, with the code CI uses. A test that a row names and that skips on the host now fails the suite there, before the push. `release.py upgrade` judges them when it runs the whole suite. `--changed` judges no rows when it runs a part of the tests.

### Fixed

- What a person types in a text on a whiteboard stays when another person moved that text past the bound meanwhile. Once the move has ended and the person leaves the text, it is back at its old place with their words, for everyone. That holds for a label too, and its shape comes back with it. If the other person also changed the words, the newer copy stands. T-009 in the test plan holds it.
- Diagram mode: Ctrl+Z and Ctrl+Y go past a step that has nothing left to do, such as a step on a page that another browser deleted. One press almost always reaches the next step that does something. An undo that brings back a shape stops there, also when another browser deleted the group the shape was in. No undo or redo puts back a page that another browser deleted. A person's own delete of a page can still be undone. T-027 in the test plan holds it.
- Diagram mode: the undo of a page's move moves that page and no other, also after another browser added or deleted a page. The undo of an added page leaves the diagram's only page in place, and what is drawn on it is shared and saved.
- Follow mode in Diagram mode fits the leader's view to a pixel when the two windows differ in size. drawio's zoom rounds to a whole percent, and segl sets the exact scale. T-025 in the test plan holds it.

### Additional Notes

- Before you update, export from slot 8 anything you want to keep, as an Excalidraw file or an image: the update empties slot 8 for Diagram mode. `segl update` saves a copy of the database first, and keeps it until the next update.

## 0.16.0 — 2026-12-15

Fixes for elements a whiteboard cannot show, and for an empty Web Embed box after an undo. The editor's main menu has no links to Excalidraw's sites.

### Changed

- The whiteboard editor's main menu has no group of links to Excalidraw's GitHub, X, and Discord. Its other items stay, in their order. The editor's Help dialog and library panel still link to Excalidraw's sites. T-009 in the test plan holds it.
- shellcheck-py 0.12.0.1, a test dependency, moved by `scripts/release.py upgrade` after the whole suite passed with it. It runs shellcheck 0.12.0 on the shell scripts. Below the pins, `@babel/runtime` moved to 7.29.20. Nothing is held.

### Fixed

- A browser keeps each tie to an element it does not show. Such an element may be a shape past the bound, or a Web Embed box that waits for its address. An arrow keeps its end on that shape, and a label keeps its shape, when a person there deletes or moves something. T-009 in the test plan holds it.
- A browser sends no copy of an element it leaves out, so the server and the other browsers keep that element as it is. Another browser's edit can make this browser leave out an element, such as a shape moved past the bound. Then the person's undo and redo lists are cleared, as after a restore. T-009 in the test plan holds it.
- A browser leaves out a newer copy of an element of a type the editor does not know, or of no size. Open browsers then show the same drawing as one that opens the slot later. T-009 in the test plan holds it.
- A Web Embed box with no address that is deleted and brought back with undo waits for its address, also after a lost connection. Other browsers then show its page with no reload. T-033 in the test plan holds it.
- When the push of the tag fails, `release.py publish` says that the tag is left here, prints the command that removes it, and exits 1.
- `scripts/build_docs.py` refuses an empty `OUT_DIR` with its usage and a reason, and exits 2.
- Tests: `tests/test_stops.py` passes when a process ends and is reaped between its look and its kill. `tests/test_build_docs.py` fails a test in which `build_docs.py` removes a folder. Four browser tests run the page's timers a second ahead after a press, a drop, or Ctrl+O. A file dialog, or an open of the file, on a timer that the action starts then fails them.

## 0.15.3 — 2026-12-15

A bound on how far a shape on a whiteboard may reach, and a clean-up message for a release that GitHub does not create.

### Fixed

- A whiteboard takes a shape that stays within 1,000,000 pixels of the canvas's origin, the top left corner of a new canvas. The editor itself calls a new shape past that too large. A shape that reaches past it is left out, and the rest of the drawing shows. A pattern fill of more than about 25,000 lines shows as a solid fill. With the editor's thinnest pen, that is a shape whose width and height add up to more than 100,000. A pen width, roughness, text size, or line height far past the editor's own is left off, and the shape gets the editor's own. T-009 in the test plan holds it.
- The package's install test and `publish`'s update checks take their package lists from Ubuntu's `main` component alone, which has all they need. The lists are 5 MB, not 29, so a slow Ubuntu server holds a test up for less time.
- When `gh release create` fails, `release.py publish` says what is left behind and prints the commands that remove it. It asks GitHub first. It prints no such command for a release that is out all the same.

### Additional Notes

- vite 8.4.4, which builds the web page, moved by `scripts/release.py upgrade` after the whole suite passed with it. Below it, rolldown moved to 1.5.0 and magic-string to 1.5.0. Nothing is held.

## 0.15.2 — 2026-12-15

A check of each element a whiteboard takes, made with the editor's own code.

### Fixed

- A whiteboard checks each element it takes. It leaves off a field of the wrong kind that the editor can do without, such as a frame's name that is a number, and keeps the element. A text with no size gets the size of a new text. It leaves out an element the editor cannot read, such as a line whose points are null, and the rest of the drawing shows. T-009 in the test plan holds it.

## 0.15.1 — 2026-12-14

A fix for the links of elements on the whiteboards.

### Fixed

- A whiteboard takes an element's `link` only as text. A link of another kind, such as a number or a list, is left off, and the element shows with no link. T-009 in the test plan holds it.

## 0.15.0 — 2026-12-14

A list of the sites whose web pages a whiteboard may show, and a fix for posts on X, Reddit, and GitHub Gist. The list is empty as installed, which takes any site, as before.

### New

- `embed_sites` in `segl.toml` lists the sites whose pages the Web Embed tool may show on slots 1–8, such as `["*.gov", "*.mil", "wiki.example.com:8443"]` (S-025, D2-043). Empty, as installed, it takes any site but segl's own, as before. With one or more entries, a box shows pages of those sites alone, and names the entry that is missing for any other: `No page shown; www.youtube.com is not a permitted site.` YouTube and the editor's other sites need an entry too. The browser holds each box to the list, also when a page sends its frame on to another site (`docs/DEPLOY.md`, web pages on the whiteboards). T-034 in the test plan holds it.

### Fixed

- A post on X, Reddit, or GitHub Gist in a Web Embed box shows in the page its site makes for a frame (D2-042, amended). Before, the editor drew a page of its own with the site's script in it. The box keeps its link, and takes the canvas's light or dark theme on X and Reddit. T-033 in the test plan holds it.
- A link to `val.town` without `www.` in a Web Embed box asks for val.town's own page. Before, the editor put another host's name in the address.

## 0.14.0 — 2026-12-14

Fixes and upgrades for web pages on the whiteboards, and twelve components at their newest releases. The Web Embed tool takes any web address but segl's own, and everyone on the slot sees the page at once.

### Changed

- The Web Embed tool on slots 1–8 takes any `http` or `https` address but segl's own (S-024, D2-042). Before, it took the 14 sites on the editor's own list, and showed a message for any other. A page in the box can use its own storage, cookies, and server, and it scrolls. An address segl shows no page for gets a notice in the box. One typed without `https://` gets `No page shown; address needs https:// or http://.` A pasted or a dropped link does what it did before. A box left without an address is no longer sent to the slot, and is gone after a reload or a slot switch. A site can still refuse to be framed. A browser still blocks an `http` page inside segl on `https` (`docs/DEPLOY.md`, web pages on the whiteboards). T-033 in the test plan holds it.
- Python 3.15.3, fastapi 0.168.1, uvicorn 0.57.0, `@playwright/test` 1.66.0, vite 8.4.3, and drawio 32.8.8, moved by `scripts/release.py upgrade` after the whole suite passed with them. So did the uv image 0.13.15 and nfpm v2.49.2 in the container files, with the install test. pytest-xdist 3.9.0 moved after pytest passed with it, ty 1.4.0 after `ty check`, `@types/react` 19.3.4 after the web type check, and Prettier 3.10.3 after `format:check`. `uv lock --upgrade` and `npm update` refreshed both lock files. Below the pins, idna moved to 3.22, es-toolkit to 1.54.0, postcss to 8.5.35, and `@babel/runtime` to 7.29.19. Nothing is held.

### Fixed

- A whiteboard no longer shows an element of the editor's type `iframe`, a box that holds HTML of its own (D2-042). The editor's AI tools make one, and segl has none of them. A scene file with one is still imported, and that one element does not show.
- A page added with the Web Embed tool shows for everyone on the slot at once. Before, the others saw an empty box with the address until they reloaded, for YouTube and the editor's other sites too.

## 0.13.0 — 2026-12-10

T19's test gaps, a segl bar with a menu, shorter notices, and a steady status, and fixes to the test and documentation tooling. On slot 9, turning to a page sends no copy of the diagram, and a press in drawio's frame closes the bar's open lists. The Import panel closes by itself, other browsers get the file of an image placed again, and thirteen components move to their newest releases.

### Changed

- The segl bar no longer starts with `segl`, and shows no version. A menu button after the name opens About, which reads `segl` and the version, such as `segl v0.12.0`. The button is no larger than a slot button, shows three lines, and stays on the name's row. On slot 9, a press anywhere in drawio's frame closes About. Before, the version at the bar's right end read `segl 0.12.0`, and took a row of its own where it did not fit.
- The notice in the bar is shorter, one phrase for each state, such as `Shared workspace; open access.` or `Edits locked; code required.` It reads in one plain color, and only its link is amber. It takes one or two lines, and the bar hides it where it would need three. Before, it took up to five lines at some widths, with the tests' font.
- `scripts/suite.py --changed` counts a file name that starts with a dot, such as `.dockerignore` or `.gitignore`. A change to one now runs the tests that name it: `tests/test_ignore_files.py` for both.
- `tests/test_shell_scripts.py` runs shellcheck on every shell script that git tracks or would add, in any folder, not only under `deploy/`, `scripts/`, `tests/`, and `tools/`. In the dev image, which has no `.git`, git lists the files a new repository would add, so `.gitignore` still keeps files out.
- Tests: selections with three people, on a whiteboard and on slot 9 on one page and on two, in pytest and in the browser. Slot 9's report of an open label editor has a browser test that reaches it through drawio's own `startEditing`. A browser test holds which of slot 9's undo steps are marked as a turn. A page added or deleted, or a turn and a label in one step, is not. The test plan lists 13 more browser tests of the slot page and the access codes: T-008, T-013, T-016, T-019, and T-030 name them. Then 19 more tests and two loops of tests went into rows, and 5 tests under `[outside]`. Six tests that repeated other tests are removed: two from `names.spec.ts`, and one each from `history.spec.ts`, `collab.spec.ts`, `saving.spec.ts`, and `fixture.spec.ts`. Rows T-005, T-007, T-013, T-014, T-016, and T-020 also name nine pytest tests of the server's slots, uploads, pages, labels, and proxy headers. The access page's last-slot test now uses slot 2, not slot 1, so it catches a page that forgets the last slot. Four browser tests now fail on faults they could miss: a label with storage blocked, an import before the server's welcome, and two History restores. Three fixed waits in `import.spec.ts` now wait for a later event, and two test titles now say only what their tests check. Of five wrong `s/...` addresses, the browser tests keep `s/10` and `s/`, and Vitest and pytest hold the other three. `fixture.spec.ts` drops its check that the scene holds no elements, which a pytest test already makes. In `access.spec.ts`, the check that a viewer's Import press opens no file dialog no longer waits a fixed 300 ms. A dialog that a script opens next marks when to check. The test of an image that only an imported file holds now gives that image new bytes on each run. With the fix for an image placed again, a retry on one server passes.
- Every browser test now has a place in `tests/testplan.toml`: in a row, or under `[outside]` with the reason it proves no row. A new browser test fails `tests/test_testplan.py` until it has one. `scripts/testplan.py` fails for a test that ran with none, and lists it. A title built in a loop is named as the spec writes it, with its `${...}`. It stands for every test built from it. Every pytest file has a place too: a row names a test of it, or `[outside]` says what the file holds. The same two checks fail for a pytest file that has none. CI now runs `scripts/testplan.py` on the reports of its pytest and browser jobs. A named test that skipped or did not run there now fails CI.
- Node 26.15.0, fastapi 0.166.0, uvicorn 0.56.0, react-router 8.5.4, vite 8.4.2, and drawio 32.8.3, moved by `scripts/release.py upgrade`, each after the whole suite passed with it. So did the Go image 1.27.5, the uv image 0.13.14, and nfpm v2.49.1 in the container files, with the install test. httpx2 2.18.1 moved after pytest passed with it, `@types/node` 26.6.12 after the web type check, and ruff 0.17.7 after `ruff check` and `ruff format --check`. ty 1.3.0 moved by hand: its check could not prove that a stored time in `src/segl/repository.py` has a time zone. The code now reads that time as UTC, as segl stores every time, so the result is the same. `uv lock --upgrade` and `npm update` refreshed both lock files. Below the pins, httpcore2 2.18.1 came with httpx2, and rolldown 1.4.0 with vite. The refresh moved three web packages inside their ranges, react-remove-scroll-bar 2.3.9 among them. That version ships its license text, so `web/licenses/` no longer keeps a copy. Nothing is held.

### Fixed

- Slot 9: turning to a page no longer sends the whole diagram to the server as a `copy`. Before, the first turn to each page after a load sent one, and so did a turn away from and back to a page that a patch had changed. While another person held the pen, the server refused a watcher's copy, and the watcher loaded the whole diagram again: at each of its own turns by a tab, and at some turns it followed.
- Slot 9: back on a page last shown at another window size, the frame told the page a view drawio did not show. A follower then saw the diagram shifted by the change in height. The frame now tells the view once drawio has fitted it.
- Slot 9: an undo or redo of a turn to a page no longer sends the whole diagram as a `copy`. Before, Ctrl+Z, Ctrl+Y, or Ctrl+Shift+Z sent one when a patch had changed the page it turned to or from.
- Slot 9: a press anywhere in drawio's frame closes History and the list of who is here. Before, both stayed open until Escape, a second press on their button, or a press on the bar.
- The stop tests that run `scripts/e2e.py` hold their group's ports while they run. Before, such a test sometimes found a port busy and failed: once in 18 runs, and once in 540. Either another process took the port first, or the script's own check connected to itself. Both failures fit the second cause, which was not proven.
- The segl bar holds still while a slot saves. The status keeps one width for `Live`, `Saving…`, and `Saved`. Its own box fits its text, and space after it makes up the widest one's width. So no part after it moves, and the bar keeps its height. Before, a new page on slot 9 at 1280 pixels pushed the version to a row of its own. With the tests' font, the bar grew from 56.75 to 61.5 pixels, and drawio's frame lost 4.75.
- At a terminal, a SIGINT sent to `scripts/suite.py`, `scripts/release.py`, or `scripts/e2e.py` alone now reaches the short command it runs, once. Before, the command was not told, and the script killed it after 30 seconds. A SIGTERM to the script's whole group gave such a command two signals, and now gives it one.
- A short command of `scripts/release.py`, such as `ssh-keygen` asking for the passphrase, can ask on the terminal after `fg` when the script was started as a shell background job. Before, the command kept a process group of its own and stopped. It now shares the job's group, so the whole job waits for `fg`, as any job does. The script ignores a second stop, but a second Ctrl+C or `kill %1` still reaches such a command, as it would without the script.
- Two browser runs at once in the dev container no longer lose each other's image. Each run gives its image a name of its own beside `segl-dev`, and removes that name after. Before, a build in another tree moved `segl-dev`, Docker's containerd image store then deleted the earlier image, and its run failed with `No such image`. A run killed before its end left its name and its container, which kept its image: hundreds of megabytes of its own. After its build, each run now removes the name, and the stopped container, of a run whose process is gone.
- The tests that hold ports for `scripts/e2e.py` no longer fail on a host that hands out ports up to 65535, as macOS does. Before, a first port from 65530 up made a group of seven pass 65535, and `bind` raised `OverflowError`. The harness now tries another first port.
- A browser run in the dev container no longer fails on its container's name when a killed run had the same process id. Before, `docker run` failed on the name, and the run then removed that container by force, even a running one. The run now removes the container only if it has stopped. A running one stays, and the run does not start.
- `python3 scripts/build_docs.py --help`, or `-h`, prints the usage and builds nothing. Before, it built the whole documentation site into a folder named `--help`. The script now refuses any other option, or more than one folder, with the usage and the reason.
- The Import panel closes once importing is possible, after a press on Import said why it was not. A file dropped meanwhile keeps the panel open, with its question. Before, the panel stayed open and empty once importing was possible, or after that file's import, until Escape or another press. The fault was in every release since 0.1.0.
- An image placed again, of a picture the slot already had, now reaches the other browsers with its file. Before, after an import or a restore, a browser that loaded the slot later drew a placeholder until a reload. The fault was in every release since 0.1.0.

## 0.12.0 — 2026-12-06

Test tooling. The browser tests run in the dev container with no setting, shellcheck joins the tests, and two drawio builds or a stop away from a terminal no longer go wrong.

### Changed

- `scripts/e2e.py` runs the browser tests in the dev container by default, and so do `scripts/suite.py`, `scripts/release.py upgrade` and `cut`, and `scripts/testplan.py` on a host. `SEGL_E2E_CONTAINER=1` is no longer needed. `SEGL_E2E_CONTAINER=0` runs them on the host, and CI and the dev container set it. `--report` now works with the container: the report is copied out, so `scripts/testplan.py` runs on a host too. A host with no `docker` command is told to install Docker or set `SEGL_E2E_CONTAINER=0` (`docs/DEVELOPMENT.md`, the browser tests in the dev container).
- `tests/test_shell_scripts.py` runs shellcheck 0.11.0 on every shell script, so pytest, the suite, and CI keep them clean. It comes from `shellcheck-py` 0.11.0.1, a new dev dependency pinned in `versions.toml`.
- `scripts/e2e.py` runs its container with no network (`--network=none`). The tests need none, and such a container adds no interface to the host, so it no longer upsets browser tests that other work runs there.
- `scripts/suite.py --changed` runs every browser test for a change to `deploy/Containerfile` or `.dockerignore`: the browser tests run in the image they make.
- pytest runs 11 workers at most for an `-n` on the command line too (`--maxprocesses` in `pyproject.toml`). No more have ports of their own.

### Fixed

- Two web builds at once on one drawio cache no longer break each other. Each unpacks drawio's release into a folder of its own, and the one that finishes second keeps the first one's folder. Before, they shared one `.partial` folder: four builds at once on an empty cache failed three of four. A half that a stopped build left goes when a later build finds it an hour old.
- The dev image starts with no network (`docker run --network none segl-dev`). A start no longer builds segl again, which fetched hatchling.
- Away from a terminal, a short command that a script runs, such as `git push` or `uv lock`, has a process group of its own, and the script tells it to stop once. Before, a SIGINT sent to the script alone, as from an editor's stop button, did not reach the command, and the script killed it after 30 seconds. A SIGTERM to the script's whole group gave it two signals. At a terminal, Ctrl+C reaches it once, as before. `scripts/e2e.py`'s `docker build` and `docker run` now stop the same way. The suite's kill of a command ends its whole session, so a short command that it ran in a group of its own goes too.

## 0.11.0 — 2026-12-06

Test and release tooling, and drawio 32.8.2 on slot 9. The browser tests can run in the dev container, which now builds faster after a version move, and SIGTERM stops the suite and its commands. `upgrade` refreshes the lock files and keeps its pass, pytest workers no longer share ports, and seven components move to their newest releases.

### Changed

- `SEGL_E2E_CONTAINER=1` runs the browser tests in the dev container: `scripts/e2e.py` builds the image of `deploy/Containerfile` from the tree and runs itself in a container of it, which publishes no port, and copies the traces of a failure to `web/test-results/`. It is for a host where other work starts and stops containers. Each one changes the host's network, Chromium then ends its requests in flight with `net::ERR_NETWORK_CHANGED`, and tests fail at random. `scripts/suite.py`, and so `upgrade` and `cut`, run the browser tests that way with the setting, and fetch no browser for the host. The Playwright config still has no `retries` (`docs/DEVELOPMENT.md`, the browser tests in the dev container).
- drawio 32.8.2, fastapi 0.165.2, and uv 0.13.13 in the container files, moved by `scripts/release.py upgrade` after the suite passed with them, the browser tests in the dev container and the install test among it. drawio's `ChangeLog` for 32.8.1 says that in a read-only window, drops from the sidebar and the hover arrows now change nothing (`jgraph/drawio#5865`), as Shapes and Table of its toolbar since 32.8.0. ty 1.2.0, moved after its own check passed with no finding in segl's code, httpx2 2.18.0 after pytest passed with it, and Prettier 3.10.2 after `format:check`. `astral-sh/setup-uv` v10.4.2 in the workflows, whose test is CI. Both lock files were refreshed too (`uv lock --upgrade` and `npm update`): eight Python packages moved inside their ranges, pydantic 2.14.4 among them, and ten web packages, dompurify 3.5.1 among them. Nothing is held.
- `scripts/release.py upgrade` refreshes both lock files each time, with `uv lock --upgrade` and `npm update` in `web/`, so the suite's one run covers the packages below the pins too. The direct pins are exact, so only those packages move. When the run with the refresh fails, `upgrade` puts the lock files back and goes on without the refresh, and the next `upgrade` tries it again (`docs/RELEASING.md`). A stop, Ctrl+C or SIGTERM, puts back every file `upgrade` changed.
- `.gitignore` keeps out the whole `.claude/` folder, as `.dockerignore` does, not only `.claude/settings.local.json`. A fresh clone no longer shows the worktrees that Claude Code makes there as untracked. `tests/test_ignore_files.py` holds both files to the four private names: it asks git about `.gitignore`, and it reads `.dockerignore`.
- `docs/DEVELOPMENT.md` describes today's development host: 64 cores, six browser groups and 8 pytest workers when idle. Times measured on the earlier 4-core host say so.
- The dev image builds faster after a version move (`deploy/Containerfile`). Chromium and its system libraries now come before the pins and take only Playwright's own package, so a pin move, a uv move, or a `cut` keeps them. Only a move of Playwright or Node fetches them again. drawio's release stays in a build cache, so a source change no longer fetches its 50 MiB. On a 64-core host, a build after a changed `versions.toml` took 96 seconds, down from 144, and after a source change 77, down from 97. The image is 2.8 GB, down from 3.3 GB. The build now needs BuildKit, Docker's builder since version 23.
- `shellcheck` finds nothing in the repository's shell scripts. In `deploy/debian/systemd-test.sh`, three checks that read `ls` output now use `find` or a glob, and pass or fail as before. Where single quotes or a sourced file are meant, the scripts now say so to shellcheck. The install test still passes all 234 checks.

### Fixed

- A stop reaches a command when the suite runs as a shell background job (`python3 scripts/suite.py &` in a script). A shell starts such a job with interrupts ignored, every command it starts ignores them too, and the suite's interrupt did nothing: a failure beside a command left it running for 30 seconds, until the kill, with nothing cleaned up. Where interrupts are ignored, the suite now follows its interrupt with one SIGTERM after two seconds, and `scripts/e2e.py` stops its groups on SIGTERM as it does on Ctrl+C. In the foreground nothing changes: a second signal there would cut short a clean-up the first one started.
- Two tests failed now and then when pytest ran in six or more workers. `tests/test_capacity.py` took the ports of worker `gw5` for a test of its own, while a real `gw5` ran servers there: it now takes a spare range, 31000 to 31999, that no worker has. `tests/test_e2e_nginx.py` started `tests/e2e_nginx.py` as the worker it ran in, so the script could hand nginx the test's own two ports again as its redirect ports, and nginx did not start: the script now starts outside a worker, as Playwright starts it, and a failure shows what the script said.
- SIGTERM stops `scripts/suite.py` and `scripts/release.py` as Ctrl+C does. A shell background job can be sent only SIGTERM, and before, it ended the script at once and left the commands it had started running. Now the script tells its commands to stop and waits for their clean-up. Each script, `scripts/e2e.py` too, takes only the first stop: a second SIGTERM or Ctrl+C during the clean-up changes nothing, where before it could cut the clean-up short. This holds for every command the release script runs, `git push` and `uv lock` among them: each gets the interrupt and time to clean up, and is killed only after 30 seconds. Before, Ctrl+C killed such a command a quarter of a second after the interrupt, and SIGTERM killed it with no interrupt.
- `tests/e2e_nginx.py`, the browser tests' nginx, no longer hangs when two stop signals come microseconds apart. Its handler took a lock, and a second signal inside the first one's handler waited on that lock for ever, until Playwright killed the script after 10 seconds with nothing cleaned up. The handler now writes to a pipe, which takes no lock.
- `scripts/release.py upgrade` keeps the pass of its suite. The suite took the tree's hash before its own `uv sync` and `npm install`, which rewrite a lock file after a pin moved. So the tree had changed when the suite ended, no pass was kept, and the next `suite.py --changed` ran everything again. The suite, whole or `--changed`, now lets the kept tree take in the lock files those two write. A change to any other file after the suite chose its commands still keeps no pass. A hold that a move removes now goes before the run, not after it.
- `SEGL_TEST_GROUPS=10` or more started a real pytest worker `gw9`, whose servers could hold the ports that a test borrowed, and 13 or more gave a worker ports at 32768 and above, where the system hands out its own. pytest now runs 11 workers at most, whatever `SEGL_TEST_GROUPS` says, and says so. Only `gw0` to `gw10` have ports of their own. A worker after them, such as one pytest-xdist starts after a crash, asks the system for its ports.

## 0.10.0 — 2026-12-02

Everyone on a whiteboard sees what the others have selected, as on slot 9. Slot 9's pen frees itself when its holder has left it alone for 10 minutes. drawio 32.8.0 keeps a watcher's or a viewer's toolbar from inserting shapes.

### New

- The others' selections on the whiteboards (S-023, T-031). Each browser on slots 1–8 outlines the elements each other person has selected, dashed, in that person's cursor color. A browser that comes later sees the selections already made, and an outline goes when its person selects nothing or leaves. A selection of more than 50 elements shows as none.
- The pen frees itself (D-004, T-032). When the holder has changed nothing, moved no pointer, scrolled or zoomed nothing, and selected nothing for 10 minutes, the pen is free again, as after a give-back, and anyone who may edit can change the diagram. The holder's bar says `Pen freed: you were idle` until the pen next changes.

### Changed

- drawio 32.8.0, Node 26.14.0, uvicorn 0.55.0, `@playwright/test` 1.65.2, `@vitejs/plugin-react` 6.3.1, vite 8.4.1, and uv 0.13.12 in the container files, moved by `scripts/release.py upgrade` after the suite passed with them, the install test among it. ty 1.0.0, moved first after its own check passed with no finding in segl's code, and httpx2 2.17.0 after pytest passed with it. `astral-sh/setup-uv` v10.4.1 in the workflows, whose test is CI.
- The protocol: `selection` on every slot, with `elementIds` on slots 1–8, and `pen` with `"reason": "idle"` when the pen frees itself (`docs/API.md`).

### Fixed

- On slot 9, Shapes and Table in drawio's toolbar no longer insert a shape in a watcher's or a viewer's frame, which segl's server refused and the frame took back a moment later. drawio 32.8.0 greys them in a read-only frame (`jgraph/drawio#5865`).

## 0.9.0 — 2026-11-28

Slot 9 gets History and restore, and each person sees what the others have selected. A browser that loads the whole diagram again keeps its page, its view, and its selection, and waits for a drag to end. A page left open while segl is updated says to reload.

### New

- History on slot 9 (D-001, T-028). The bar's History lists the diagram's revisions with their marks, and any of them can be put back for everyone, which can itself be undone. Before it does, it asks `Replace the diagram for everyone?`. While someone holds the pen, only the holder restores: the others' History shows no Restore, and the server refuses a restore from anyone else with `pen_held`. The diagram as it was before a big delete, one that leaves fewer than 90% of its shapes and links, is kept, as on the whiteboards.
- The others' selections on slot 9 (D-006, T-029). Each browser outlines the shapes and links each other person has selected, in that person's cursor color, on the page of the diagram they are on. An outline follows its shape, and is never part of the diagram. A browser that comes later sees the selections already made.
- The update notice (S-022, T-030). A page open while segl is updated says `segl updated`, with a `Reload` button, on every slot. The page never reloads by itself. A page has to know the notice to show it, so it shows from the update after this release on.

### Changed

- A whole-diagram load on slot 9, to put a drifted browser right or after a restore, waits until no label is being typed and no press is held (D-003, T-027). It then keeps the person's page of the diagram, as well as the scale and the scroll, and the shapes they had selected. Before, a load during a drag dropped the drag, and the shape stayed where it was, and a load returned to the first page.
- A follow the server refuses because it would close a loop now says so in the bar, `Can't follow: they follow you`, for five seconds (S-021, T-025).
- The protocol: `welcome` carries the server's `version`, a restore of slot 9 names the sender's `connectionId`, and slot 9 has a new socket message, `selection` (`docs/API.md`).

### Fixed

- On slot 9, a label editor did not open on a new shape when a whole-diagram load came during drawio's short insert animation: the selection then held a shape the diagram no longer had. segl's `PostConfig.js` now swaps such a shape for the diagram's own.
- segl's `PostConfig.js` said a label editor was open when drawio had opened none, which could hold a whole-diagram load until the next label edit.

## 0.8.0 — 2026-11-27

Follow mode: press a name in the bar and follow that person's view, on every slot, and on slot 9 the others follow whoever takes the pen. Slot 9 shows each person's cursor, as the whiteboards do. Behind nginx, a POST no longer gets an occasional 502.

### New

- Follow mode, on every slot (S-021; D2-041). A name pressed in the bar's list of who is here follows that person's view: the canvas, or drawio's frame on slot 9, shows all of the area theirs shows, centred, whatever the two screens' sizes, and on slot 9 their page of the diagram. A whiteboard shows the editor's own `Following` sign with a stop. On slot 9 the bar says `Following` and the name, with a stop. The follow ends when the follower scrolls, zooms, or clicks on the canvas or in the frame, presses the name again, or when either person leaves. It locks no one, and a viewer may follow and be followed.
- On slot 9, each take of the pen starts every other browser following the holder, once. One who looks away stays away until they press the holder's name or the pen moves, and giving the pen back ends the follow. The one who takes the pen stops following first.
- The cursors on slot 9 (S-002, T-026). Each person's pointer shows in the others' drawio frames, with their name, on its point of the diagram and only on its page, in the color the whiteboards give the same connection.

### Changed

- The socket has `follow`, `view`, and `followers`, and the error `cannot_follow` for a follow of a connection not on the slot, of itself, or of one that would close a loop (`docs/API.md`). On slot 9 a cursor and a view name their page of the diagram, and one with a page is `bad_message` on slots 1–8.
- segl's `web/drawio/js/PostConfig.js` reports the frame's view, with its page, the pointer, and the person's own wheel, press, or modifier key, takes segl's own messages ahead of drawio's handler, and draws the others' cursors (D2-039).
- `window.SEGL_CANVAS.view()` gives the canvas's `width` and `height` too, and `window.SEGL_DIAGRAM.view()` the area of the diagram the frame shows, for the browser tests.

### Fixed

- Behind nginx, a POST could now and then get `502 Bad Gateway`: an access code, a title, a restore, an import, or an upload. nginx keeps idle connections to segl for its next requests, for 60 seconds, and segl closed one after 5, so a request nginx sent as segl closed it was reset, and nginx does not send a POST again. segl now keeps an idle connection 75 seconds, and nginx closes it first (`docs/DEPLOY.md`, the nginx files). The nginx files are unchanged, so an update merges nothing new into a site's.

## 0.7.0 — 2026-11-27

Slot 9 is Diagram mode: drawio's editor, which several people edit at once, or one at a time with the pen. Slot 9's whiteboard goes, and the package carries drawio. Release and test tooling: a stopped install test cleans up, and `upgrade` leaves `cut` nothing to run again.

### New

- Slot 9 is Diagram mode, drawio's editor (`jgraph/drawio` 32.7.7, Apache-2.0) under the segl bar, for formal diagrams and planning, with drawio's Network and Cisco sets shown at first. segl serves drawio from its own origin, at a host root and under `/board/`, and the page asks no other host for anything. People on slot 9 edit one diagram at the same time and see each other's changes as they are made. The server numbers each patch and keeps a browser's whole diagram as the head when that browser held every patch before it, and a browser whose diagram drifts loads the whole of it again, after any label being typed and keeping its view. The diagram is saved, with history rows, as the whiteboards are (S-001, D-001 to D-005; `docs/ARCHITECTURE.md`, Diagram mode; D2-040).
- The pen, on slot 9. Anyone who may edit can take it, even from its holder, to edit alone while the others watch the diagram change. It is free again when its holder gives it back or leaves. A viewer never gets it (D-003; `docs/API.md`, Diagram mode).

### Changed

- Breaking: migration `0004` drops slot 9's whiteboard, its revisions, and its file rows, and gives it the empty diagram at a new epoch. Its title stays. No file under `assets_dir` is removed. History and Import are hidden on slot 9 until a later task, and its restore and import routes answer `409` with `diagram_mode`.
- The web build fetches drawio's release, checks its `draw.war` by the SHA-256 in `versions.toml`, and unpacks its web files into the build, as released, but for drawio's two settings files, which are segl's (`web/drawio/`). The cache is `~/.cache/segl/drawio`. The `.deb` grows by drawio's 121 MiB of web files, and carries drawio's license files, libavoid's LGPL 2.1 text among them (`web/licenses/README.md`). drawio's files are served with `Cache-Control: no-cache`.
- `scripts/release.py check` checks drawio's GitHub releases, and `upgrade` moves its version and its war's hash together.

- `scripts/release.py upgrade` moves the tools that only their own check covers before the components the whole suite covers, and checks each once with its move. The suite's one run then covers every move, and `cut` has nothing to run again: after 0.6.0's upgrade, `cut` ran all of the suite and the install test again, 11 minutes (`docs/RELEASING.md`).
- A stopped install test, by Ctrl+C or by the suite when a check beside it fails, ends at once and removes its containers and its folders under `/tmp`. Before, `docker run` held the stop, and the script was killed 30 seconds later with its container still running and its folder left behind.

### Fixed

- Outside a pytest worker, `free_port` in `tests/harness.py` could hand out the same port twice, and two sites of one test's nginx then shared it.

### Additional Notes

- Before you update, export from slot 9 anything you want to keep, as an Excalidraw file or an image: the update empties slot 9 for Diagram mode.
- In Diagram mode, when several people add shapes at the same moment, a browser now and then loads the whole diagram again to match the others. It keeps your zoom and scroll, and waits while you type a label, but goes back to the first page of a diagram with several pages. To avoid it, take the pen: one person edits and the others watch.

## 0.6.0 — 2026-11-27

History lasts a week: the newest 50 revisions, then one a minute, an hour, and a day as they age, and the board as it was before a big delete, a restore, or an import. `segl slot clear N` empties a slot for good.

### New

- A slot's history keeps its newest 50 revisions, and older ones as the newest of each clock minute for an hour, of each clock hour for a day, and of each clock day for a week. The board as it was before a flush that leaves fewer than 90% of its live elements, and the board a restore or an import replaced, is kept a week, at most 20 a slot. The History control marks those rows `Before delete`, `Before restore`, or `Before import`, and the revision list names the reason in `kept` (S-005; `docs/DATA-MODEL.md`, which revisions stay; D2-011).
- `segl slot clear N` empties one or more slots for good: the scene, the title, the history, the files, and the image files no other slot names. It asks for each number to be typed back unless `--yes` is given. With the package's settings it stops segl's unit, clears, and starts it again. A browser that was open on the slot takes the empty board when it reconnects (S-020; `docs/DEPLOY.md`, clearing a slot).

### Changed

- Revision scenes are stored compressed with zstd, from Python's own library. Migration `0003` compresses the revisions that exist and adds the mark, so a database from 0.5.0 opens and reads back the same scenes. It is the first migration a `segl update` runs. The database file keeps its size until a `VACUUM` (`docs/DATA-MODEL.md`).
- fastapi 0.165.0, react-router 8.5.3, vite 8.4.0, vitest 5.1.2, and uv 0.13.10 in the container files, moved by `scripts/release.py upgrade` after the suite passed with them, the install test among it. ruff 0.17.6, ty 0.0.112, `@types/node` 26.6.11, and `@types/react` 19.3.3, each moved after its own check passed, and `astral-sh/setup-uv` v10.4.0 in the workflows, whose test is CI.
- `scripts/release.py check` also checks the container images `deploy/` pins by digest, uv's and Go's, and nfpm, which the builder image makes with `go install`. `upgrade` moves each with the new tag's digest, a Node move now takes Node's image lines with it, and the install test runs with the suite whenever a move changes a container file (`docs/RELEASING.md`).
- The install test, given no package, builds one in a folder of its own, and leaves `dist/` alone. A test run is of the same version as the release whose package `dist/` may hold, and replaced it. CI and `publish` build into `dist/` on purpose and give the test that file (`docs/DEVELOPMENT.md`, the package).

## 0.5.0 — 2026-11-16

segl's network library puts devices and links on any slot, and a small panel marks each as planned or to remove. `publish` keeps a log of each run and checks the release as GitHub serves it.

### New

- The editor's library panel holds segl's network library: 12 kinds of device (router, switch, firewall, Wi-Fi AP, server, workstation, printer, VoIP phone, mobile, host, cloud, and other) and 5 kinds of link (cable, circuit, neighbor, relationship, and connector), each link kind a line style. Each object placed gets an id of its own, and a copy gets a new one (`docs/REQUIREMENTS.md`, N-001 to N-003; D2-038).
- A panel for one selected device or link sets its state, Existing, Planned, or To remove, which shows as a letter tag, `P` or `R`, and a link's kind. segl never sets a color. The record rides in the element's `customData`, so live sync, saving, history, restore, export, and import carry it (N-004, N-005; `docs/DATA-MODEL.md`).

### Changed

- `publish` writes all it prints to `dist/publish-<version>.log`, each run after the last. After the release it checks that tag `v<version>` on `origin` is `HEAD`, that `releases/latest` is this tag, that GitHub's SHA-256 of each file is that of the file in `dist/`, and that GitHub serves the notes sent. Each check after the release runs even when one before it failed, and the last line counts them (`docs/RELEASING.md`).
- The browser tests run on the host's own Chromium once its system libraries are installed (`docs/DEVELOPMENT.md`, browsers for the tests), and `scripts/suite.py` fetches the pinned Playwright's browser before them, so a moved pin gets its build. The Playwright image is for a host without the libraries.

## 0.4.0 — 2026-11-16

A page that opens a slot gets its scene once: the socket sends only what changed since the copy the page loaded.

### Changed

- The scene route's answer carries a mark of its head, `hello` hands it back, and the socket's `scene` after `welcome` holds only what changed since. For a quiet slot that is nothing. `scene` says whether it is `whole` and carries the room's `mark`. A mark from before a restart, a restore, or an import gets the whole scene. A new browser on a slot of 1,024 elements got a socket `scene` of 92 characters, where the stored scene had 464,739 (`docs/API.md`, D2-037).
- A page that reconnects hands back the mark of its last `scene`, so it too gets only what changed. A batch its last socket lost before the server took it is sent again (`web/src/collab/session.ts`).

## 0.3.0 — 2026-11-16

`publish` checks that the last release updates to the new one and no longer repeats CI's install test, and a pytest run of a part of the suite no longer waits for a busy machine.

### New

- `publish` checks the update from the newest earlier release, as a server would have it. In a container that boots systemd, `deploy/debian/real-update-test.sh` installs that release from GitHub, sets it up as its `deploy/OPERATOR.md` says, with a board and edits of the site's own, and runs its own `segl update`: before the tag on the signed files, and after the release from GitHub. A failure before the tag publishes nothing. v0.1.0 to 0.2.0 passed both ways, in 35 and 39 seconds (`docs/RELEASING.md`, D2-035).

### Changed

- `publish` builds the package and compares it with the one CI built, installed, and tested for `HEAD`. When they are the same bytes it does not run the install test again. The step took 3 minutes 40 seconds for 0.2.0, and the build alone takes about a minute. Otherwise it runs it as before (`docs/RELEASING.md`).
- A pytest run of named files with at most a quarter of the suite's tests, as `scripts/suite.py --changed` runs, takes the workers there is room for and does not wait for a busy machine. The whole suite still waits, up to ten minutes (`conftest.py`, `docs/DEVELOPMENT.md`).
- The package build says that the paths it prints, `/opt/segl` among them, are inside its container.
- httpx2 2.16.2, a test dependency, moved by `scripts/release.py upgrade` after pytest passed with it.

## 0.2.0 — 2026-11-15

Checks wait less, since the suite runs side by side and only for what changed and CI splits the browser tests in two, and the release script says what it is doing and counts segl's own lines of code.

### New

- `scripts/suite.py` runs CI's checks in three stages: both environments, then the quick checks side by side, then the long ones, longest first, with the next beside it when `scripts/capacity.py` finds room. A failure stops the rest. `--changed` runs only what covers the files changed since a tree known to be good: the one the suite last passed on here, or a commit CI passed on. It finds a file's tests by import and by the paths and file names they write out, and says what it runs and why. `--plan` runs nothing (`docs/DEVELOPMENT.md`, D2-036).

### Changed

- The release notes close with two tables, where they had one. Lines of code is first: `cloc`'s count of the files git tracks, a row for each language, with its code lines split into Product, Tests, and Tooling. A statement under it says that the lines are segl's own and do not count the dependencies. Versions is the second table. The count no longer mixes Markdown in: the documentation is a sentence under the table (`scripts/release_lines.py`, `docs/RELEASING.md`).
- `scripts/release.py` no longer goes silent for minutes. `cut` and `upgrade` name each command of the suite as it starts and say how it ended, with its time. `publish` says each step of the install test as it comes. A command that has said nothing for 30 seconds gets a `still running` line with the last line of its output (`scripts/release_progress.py`, `docs/RELEASING.md`).
- fastapi 0.163.1, moved by `scripts/release.py upgrade` after the suite passed with it.
- `cut` runs the suite only for what changed since a tree known to be good. After CI passed on a clean `HEAD`, that is nothing. It then checks the version change itself, with pytest, the documentation site, and the browser test that reads the version, and puts the files back if that fails. `upgrade` no longer runs the suite again on a tree known to be good.
- CI runs the browser tests in a job of their own, in two parts on two runners (`scripts/e2e.py --part`), beside `checks` and `package`. The package job keeps its two images between runs, for a week at most, and `deploy/debian/image.sh` builds an image only when its Containerfile changed.
- A command the suite runs has a process group of its own. A failure beside it, or Ctrl+C, stops it and what it started, with SIGINT and then SIGKILL after 30 seconds.

### Fixed

- A browser test that drops an image no longer fails now and then on a busy machine. `dropImage` returned the image once the editor held its file, which can be before the editor gives it its own size and moves it to its final place. It now waits for the size the PNG holds (`web/e2e/pages.ts`).
- `tests/test_e2e_groups.py` no longer looks for real listeners on the ports its stand-in groups name, which a server of another pytest worker could hold.
- pytest's workers no longer disagree, now and then, on the names of the tests. Two parametrized tests in `tests/test_sweep.py` took their names from a pass, which holds the second of its issue. Two workers that started in different seconds collected different names, and pytest-xdist stopped the run. The names are fixed now, and a test in `tests/test_capacity.py` collects the suite twice, in two seconds and with two hash seeds, and compares.

## 0.1.0 — 2026-11-13

segl is nine shared Excalidraw boards on one server: people on a board draw together live, and their work is saved, with a history to restore from and export and import as Excalidraw files. Access codes can limit who edits, and a list of internal networks can limit who reaches it. A `.deb` installs it on Ubuntu 26.04, with a Python of its own and a systemd unit, behind nginx at a host root or under a path such as `/board/`, and `segl update` moves it to each newer signed release, by hand or every night.

### New

- Apache License 2.0 and the nine-slot MVP specification.
- One version manifest (`versions.toml`), a release script, this changelog, and `journal/` for the project narrative.
- The public repository <https://github.com/robert-patrick-texas/segl>, with GitHub private vulnerability reporting.
- nginx files in `deploy/nginx/`. They hold an upstream and WebSocket map, proxy settings (forwarded client address, a body limit above segl's own, timeouts, gzip), a `/board/` mount, and two example sites.
- `docs/DEVELOPMENT.md` lists the development host's tools, the checks, and the dev loop.
- The documentation site at <https://robert-patrick-texas.github.io/segl/>: every Markdown file as a page, with an index of all pages that opens with a link to the repository. `scripts/build_docs.py` builds it with `tools/md2html`, copied from vakr. Pictures go in `images/`. A broken link, anchor, or image stops the publish (D2-024).
- The Python project: package `segl` under `src/segl`, built with hatchling, with FastAPI and uvicorn. `uv run segl` serves `GET /api/v1/health` on `bind` (default `127.0.0.1:8888`), and `segl --version` prints the application version from `versions.toml`, a copy of which the wheel carries.
- The checks: `uv run pytest`, `uv run ruff check .`, `uv run ruff format --check .`, and `uv run ty check`. Tests hold `pyproject.toml`, `.python-version`, and md2html's inline metadata to `versions.toml`, and check every source file for the license header.
- The release command (`scripts/release.py`, `docs/RELEASING.md`): `check --gate` covers Python, every direct dependency, and the pinned GitHub Actions. `upgrade` moves one component at a time and holds one that fails the suite. `cut` writes the version and the changelog section. `publish` runs its preflight, tags, and creates the GitHub Release.
- CI (`.github/workflows/ci.yml`) runs those checks on pushes to `main` and on pull requests.
- The dev container, `deploy/Containerfile`: Ubuntu 26.04 and uv, running the suite with uv's Python.
- Every setting in `docs/DEPLOY.md`, with `deploy/segl.toml.example` as the file the package will install. Without `--config`, segl uses the development defaults and reads a local `segl.toml` when one exists. A key segl does not know, or a value it cannot use, stops it at startup with a message that names the key.
- `GET /api/v1/config` returns `{ "editRequired" }`.
- segl believes `X-Forwarded-For` and `X-Forwarded-Proto` only from `trusted_proxies`, which takes addresses and networks. It sends no redirect of its own, so a trailing slash on an API path is a `404`.
- Mount tests: `uv run pytest` runs nginx with the `deploy/nginx/` files in front of a real segl process, at `/board/` and at a host root (`tests/test_mount.py`, `tests/harness.py`). They skip without nginx or openssl. The dev container and CI install nginx and set `SEGL_REQUIRE_NGINX=1`, which turns the skip into a failure.
- SQLite storage (`src/segl/repository.py`, `docs/DATA-MODEL.md`). segl creates the `database` file at startup, in WAL mode, applies the numbered SQL files in `src/segl/migrations/`, and adds slots 1–9 as `Workspace 1` to `Workspace 9`. A database it cannot open, or one from a newer segl, stops it with exit status 1.
- `GET /api/v1/slots`, `GET /api/v1/slots/{n}`, and `GET /api/v1/slots/{n}/scene`. Anything but `1` to `9` for `{n}` is a `404` with `invalid_slot`.
- A new slot's scene is the editor's own empty scene, `src/segl/empty_scene.json`, captured from the running editor. A browser test compares the file with what the pinned editor produces. A head that still holds the earlier placeholder `{"elements":[]}` gets the empty scene at startup.
- Every error has the `{ "error", "message" }` shape, including an unknown path (`not_found`), a method a path does not take (`method_not_allowed`), and a failure inside segl (`internal_error`).
- The web application, `web/`: Vite, React, TypeScript, and React Router, embedding `@excalidraw/excalidraw` 0.18.1 unmodified (D2-025). The segl bar sits above the canvas with slot buttons 1–9, the slot's title, room for the presence count, the notice that the workspace is shared, and the application version from `versions.toml`. Only `web/src/canvas/` imports Excalidraw.
- Navigation: segl's root opens the last slot this browser used, kept in `localStorage` under a key that carries the mount path, or slot 1. `s/N` opens slot N, and any other `s/...` goes to slot 1.
- Python serves the build. `web_dir` is a new setting: `/opt/segl/app/web/dist` in production, `web/dist` in a checkout. `/` and `/s/{n}` return the page with file URLs relative to that page and `window.SEGL_CONFIG = { root, editRequired }`, so one build works at a host root and under `/board/`. Without a build, segl serves the API alone and says so when it starts.
- The page asks for nothing outside segl (S-014, D2-026). The build copies the editor's canvas fonts into `web/dist/fonts/`, and the page points the editor at them in place of its public CDN.
- Web checks: `npm --prefix web run check` (`tsc --noEmit`), `test` (Vitest), `format:check` (Prettier), `build`, and `e2e` (Playwright). The browser tests run against Python serving the build, directly and behind nginx with the `deploy/nginx/` files, at a host root and at `/board/`. They refuse every request to another origin and fail if the page attempted one. `PW_WS_ENDPOINT` uses a browser running elsewhere.
- CI runs the web checks, the build, and the browser tests. The dev container has Node and runs the web checks and the build. `scripts/release.py upgrade` and `cut` run them too.
- `versions.toml` lists Node 26.13.1 and every direct web dependency. `web/package.json`, `web/package-lock.json`, and `web/.node-version` mirror it, and a test holds them to it. `scripts/release.py check` covers them.
- Display names (S-009). `deploy/display-names.txt` is the packaged word list, 190 words. `POST /api/v1/display-name` returns the next name, such as `Alpha1`, then `Bravo2`, from the word file and a counter in SQLite that never repeats. One client address gets 30 names a minute. The next call is a `429` with `rate_limited` and `Retry-After`.
- segl reads the `display_names` file when it starts. A file that is missing, has a line that is not a word of 1–10 letters, or has no words stops it with exit status 1.
- The segl bar shows this browser's name after `You:`. A new browser asks the server once and keeps the answer in `localStorage`, across reloads, slots, and tabs. The name is a button: a typed name is title-cased (`john smith` becomes `John Smith`), kept the same way, and shown only in that browser until live collaboration exists.
- `tests/display_name_cases.json` holds the browser's title case and the server's to one table of cases.
- Live collaboration (S-002). `/collab?slot=N` is a WebSocket, and each slot has a room in the server. An edit in one browser reaches the others on the slot, with each person's cursor and name. Two edits to one element are settled as the pinned editor settles them: the higher `version` wins, then the lower `versionNonce`. A deleted element stays deleted. `tests/reconcile_cases.json` holds the server, the editor's `reconcileElements`, and the browser's own rule to one table.
- The segl bar shows who is on the slot: the number of connections, which opens a list of their names (S-010), and the state of the connection, `Connecting…`, `Live`, or `Disconnected` (S-013). With the socket down the canvas stays usable. The page reconnects by itself and sends what was drawn meanwhile, without overwriting a newer edit.
- The slot's title is a button in the bar. `PATCH /api/v1/slots/{n}` stores a new one, 1–80 characters, and every browser on the slot shows it at once.
- A rename reaches everyone on the slot, title-cased by the server as well.
- The edit gate on the server (S-008). With `access_codes` set, a connection whose `hello` carries no pass watches live and cannot change elements, and a `PATCH` without a pass in the `X-Segl-Edit-Token` header is a `403` with `view_only`. The page puts the editor in view mode for such a connection.
- The Origin check. A mutation, or a WebSocket handshake, whose `Origin` does not match `Host` is refused with `403` and `bad_origin`.
- `websockets` 17.4 is a dependency: uvicorn serves the socket with it, and the tests connect with its client (D2-027).
- Saving (S-004). segl writes a slot's scene to its head 0.2 seconds after an edit (`head_flush_seconds`), when the last browser leaves the slot, and when it is stopped with SIGTERM. `src/segl/saver.py` is the flush, and `docs/DATA-MODEL.md` has its rules. A stored scene keeps its deleted elements, so a restart does not forget a deletion (D2-029).
- `saved`. A browser numbers the messages it sends (`seq`), and the server answers `saved` with the number of the newest one that is on its disk. The bar says `Saving…` from an edit until that answer, and then `Saved` (S-013).
- History rows (the storage of S-005). A flush adds a revision at most once a second while people draw (`history_interval_seconds`), and always when the last browser leaves and when segl stops. The newest 50 per slot are kept (`history_limit`). No route lists them yet.
- Images (S-012, D2-028). The bytes of an image are a file under `assets_dir`, named by their SHA-256. `POST /api/v1/slots/{n}/assets` stores them, `GET /api/v1/assets/{hash}` returns them, and a `files` message on the socket says which file id they are. The other browsers on the slot fetch the file and draw the image, and a browser that loads the slot later gets the file list with the scene. Migration `0002_slot_files.sql` adds the list to the database.
- An uploaded file is served as `application/octet-stream` with `nosniff` and a sandboxing `Content-Security-Policy`, whatever was uploaded. An upload needs a pass when access codes are set, and names one of the editor's image types (`unsupported_media_type` otherwise).
- The elements of one slot are limited to `max_scene_bytes` together. An edit that would go over is refused with `scene_too_large`.
- segl makes `assets_dir` when it starts, and stops with exit status 1 when it cannot write there. A backup is the database file and that folder together.
- Browser tests for all of it: `saving.spec.ts`, `images.spec.ts`, and `durability.spec.ts`, which kills a segl of its own with SIGKILL and starts it again (T-005, T-006, T-007).
- History (S-005, D2-030). `GET /api/v1/slots/{n}/revisions` lists a slot's revisions, newest first, and `GET /api/v1/slots/{n}/revisions/{revision}` returns one with its scene and its files. Neither needs a pass.
- Restore. `POST /api/v1/slots/{n}/restore` with `{ "revision", "displayName" }` puts a revision's scene in place of the slot's, at the next epoch, and every browser on the slot is sent it. The scene that was replaced is kept as a revision first, so a restore can be undone by restoring that one. It needs a pass when access codes are set. New error codes: `revision_not_found` (404) and `invalid_revision` (422).
- The History control in the bar lists the revisions with the time and the display name of each, marks the ones a restore wrote, and restores one in two presses. A browser without a pass sees the list without the restore buttons. The list stays inside the page on a narrow screen.
- Tests for it: `tests/test_history.py`, more of `tests/test_saver.py` and `tests/test_room.py`, and `web/e2e/history.spec.ts` (T-011, and the history part of T-008).
- JSON import (S-011, D2-031). `POST /api/v1/slots/{n}/import` takes the file the editor's export writes, of at most `max_scene_bytes`, and puts its elements in place of the slot's scene at the next epoch, for every browser on the slot. The files of its images come out of the document and are stored as uploads are. The scene that was replaced is kept as a revision first, as with a restore, so an import can be undone. Who imported comes in the `X-Segl-Display-Name` header. It needs a pass when access codes are set. New error code: `invalid_document` (422).
- The Import control in the bar takes a file from the browser's file dialog, or one dropped on the canvas, and imports it after a second press. A browser without a pass is told that importing needs an access code.
- JSON export is the editor's own, in its menu under "Save to…". The file is named after the slot's title.
- Tests for it: `tests/test_import.py`, more of `tests/test_saver.py`, `tests/test_room.py`, and `tests/test_repository.py`, `web/src/importing.test.ts`, and `web/e2e/import.spec.ts` (T-009, and the import part of T-008).
- Access codes (S-008, D2-033), after texas2step's, in their simplest form. `access_codes` lists words or phrases, each with at least 8 letters and digits, beside `access_secret`. `POST /api/v1/access` takes a code, typed in any case and with any separators, and answers a pass: the second of its issue, and a signature over that second and the code. A browser keeps the pass in `localStorage` and sends it in the `X-Segl-Edit-Token` header and in `hello`. The server keeps no list of passes. New error codes: `wrong_code` (403) and `no_access_codes` (404).
- What ends a pass: `access_pass_hours` after its issue (12, and `0` for no limit), a code taken out of the list, a new `access_passes_after`, which ends every pass issued before that time while the codes still work, and a new secret. A pass that ends while its socket is open leaves that connection a viewer, and the person enters a code again. `welcome` says how long the pass has, in `editEndsIn`, and the page stops taking edits a second before it ends, so nothing can be drawn that the server would refuse.
- Five wrong codes in a row from one client address, and every code from it is `429` with `rate_limited` for fifteen minutes. A right code starts the count again.
- The access page, `access` under segl's root. A browser that may not edit has a link by the notice in the bar, `Enter access code`. The page has one field. A right code sends the person back to the slot they came from, as an editor, and a wrong one is answered in words. It is not a login: it takes a code, knows no user, and keeps no account. `docs/DEPLOY.md` says how to set codes.
- `internal_networks` (S-018). With the list set, a request or a WebSocket handshake from an address outside those IPv4 and IPv6 networks is `403` with `outside_network`, the pages and the health route among them. Loopback is always inside. It is a second check behind a firewall, and `docs/DEPLOY.md` says what `trusted_proxies` has to hold for it to see a client's own address.
- The notice in the bar says where this browser stands with the edit gate (S-016): that it entered an access code and can edit, that editing is locked for want of a code, or that its access expired.
- Tests for the edit gate in a browser: `web/e2e/access.spec.ts` (T-008, T-019), against a second test server that has an access code, directly and through nginx at `/board/` and at a host root, and `web/e2e/expiry.spec.ts`, against a server whose passes last seconds. `web/e2e/origin.spec.ts` shows a page of another site refused by the Origin check, for a request and for the collaboration socket (T-012).
- `tests/test_sweep.py` is T-012 as one walk over every route: no answer sets a cookie or carries a CORS header, a mutation or a WebSocket upgrade from another site is `bad_origin`, and a mutation without a pass is `view_only`, in process and through nginx. `tests/test_networks.py` walks the same table from an address outside `internal_networks` (T-020), and `tests/test_access.py` holds the codes, the passes, and the count of wrong codes (T-019). A route that is added and is not in the walk fails a test.
- The dev container has Chromium, from the pinned `@playwright/test`, and runs the browser tests in its own image (S-017). `docker run --rm --init segl-dev` runs the rows of `docs/TEST-PLAN.md`, under rootful and under rootless Docker.
- `scripts/testplan.py` runs pytest and the browser tests and prints one line for each row of the test plan. `tests/testplan.toml` names the tests of each row. A row passes when every test it names ran and passed, in every Playwright project it belongs to. A skipped test fails its row.
- `npm --prefix web run stretch` runs ten editors on one slot and a slot of 1,024 elements, and prints what it measured (`web/stretch/`). It is not part of the gate.
- The Debian package. `deploy/debian/build-deb.sh` builds `dist/segl_<version>_amd64.deb` with nfpm in a clean `ubuntu:26.04` container, from `uv.lock` and `web/package-lock.json`, as Sunstone builds its own (D2-034). It installs CPython under `/opt/segl/python`, a virtualenv with the `segl` package, the web build, the nginx files, and `deploy/systemd/segl.service`. lintian reads the package, and an error fails the build.
- The package creates user `segl`, `/opt/segl/etc/segl.toml` (mode `0640`, group `segl`) and `display-names.txt` when they are missing, and `/opt/segl/var`. It enables and starts nothing. An upgrade keeps the settings and the boards and restarts segl if it was running. Remove keeps both. Purge removes the settings and keeps the boards.
- The unit runs segl as user `segl` with the system read-only but `/opt/segl/var`. A setting segl cannot use stops it without a restart loop. A stop writes every unsaved slot.
- `deploy/debian/package-test.sh` is T-017: it installs the package in an `ubuntu:26.04` container that booted with systemd, puts nginx in front with the `deploy/nginx/` files and the snakeoil certificate, draws through it, and then upgrades, removes, and purges. CI runs it as a second job.
- `deploy/OPERATOR.md`, the operator notes, which the package installs in `/usr/share/doc/segl`.
- The package carries the license text of every part it bundles. `web/scripts/bundled-packages.ts` lists the npm packages in the web build, `web/scripts/collect-licenses.ts` copies their license texts, and `web/licenses/` keeps the texts of the nine fonts and of the npm packages that ship none. A part without a text fails the package build and pytest.
- `scripts/e2e.py` runs the browser tests in several groups side by side, each a `playwright test` with servers and ports of its own. `scripts/capacity.py` picks how many from the idle cores and the free memory at that moment, runs fewer on a busy machine, and waits when there is no room. `SEGL_TEST_GROUPS` sets the number and `SEGL_TEST_WAIT` the longest wait. Three groups ran the 240 tests in 4.2 minutes on the development host, where one process takes ten. CI, `scripts/testplan.py`, and `scripts/release.py upgrade` run them this way. `npm --prefix web run e2e` is still one process.
- `tests/test_package.py` holds the unit, the nfpm spec, the maintainer scripts, the copyright file, and the operator notes to the rest of the tree.
- `segl update` installs a newer release on an installed package (S-019, D2-035, `docs/DEPLOY.md`, updates). `--check` says whether one is out, with exit status 100 when one is. `--yes` does not ask. `--version` names a release. `--from <folder>` installs from files, for a server that cannot reach GitHub. `--proxy=http://HOST:PORT/` goes through a proxy.
- An update installs only a signed release. `SHA256SUMS` must carry an SSH signature from a key in `/opt/segl/share/release-signers`, and the package must match its line. A package changed after signing, or signed by another key, is refused before anything changes.
- An update goes back when it fails. It stops segl, saves the settings, the nginx files, and the database under `/opt/segl/update`, installs with apt, runs `segl check` and `nginx -t`, starts segl, and waits for it to answer as the new version. If a step fails, the previous package and the saved files go back.
- `segl config merge` adds a new version's settings to `segl.toml`, each with its note, and merges what the version changed in its nginx files into the site's copies in `/etc/nginx`, with `diff3`. Every line the site wrote stays. A clash, or a failed `nginx -t`, changes no nginx file. The package runs it on every install and upgrade.
- `segl check` reads the settings, the display names, and the web application as the server does at its start, and says what is wrong. It opens no database.
- The nightly update: `segl-update.timer` runs `segl update --auto` once a night, at a random time from 21:00 to 03:00 in the server's time. The package leaves it off. `sudo systemctl enable --now segl-update.timer` turns it on. It does not try again a release that failed to install.
- Two settings, `update_url` and `update_proxy`. And `GET /api/v1/version`, which says which release is serving.
- `/usr/bin/segl` is a link to the command. The package depends on `openssh-client`, for `ssh-keygen`.
- `scripts/release.py publish` writes `SHA256SUMS`, signs it with the release key, checks the signature against `deploy/release-signers`, and attaches all three files. It refuses until that file lists a key (`docs/RELEASING.md`, the release key).
- The install test updates the package it installed (T-021): from a stand-in for GitHub behind a CA of the test's own, through a proxy, with a tampered release, a release that does not start, and one that clashes with the site's nginx edit.

### Changed

- The MVP gate passed (T13): every row of `docs/TEST-PLAN.md`, T-001 through T-021, on commit `00ea07f`, in the dev container under rootful and rootless Docker and in the install test. `draft2/STATUS.md` has the evidence, and its next task is `NONE`. `docs/ROADMAP.md` names T-021 in the gate line, where it said T-020.
- An upgrade of the package adds new settings to `segl.toml` and merges nginx changes into the site's files. It still never replaces a file in `/opt/segl/etc`. D2-034 said an upgrade never changes one.
- `uv run pytest` runs the suite in worker processes side by side (pytest-xdist 3.8.0). `conftest.py` at the root takes the number from `scripts/capacity.py`: the idle cores less one. On a machine that is busy with other work it waits, and goes ahead after ten minutes. A run of up to three named files stays in one process. `-n 0` is one process, as before. Each worker has a port range of its own (`tests/harness.py`).
- The package build and the install test wait for a busy machine the same way (`python3 scripts/capacity.py --wait`). The install test builds its image while the package builds, and packs its test releases fast and side by side. It prints how long each section took.
- `segl update` goes back from a new version as soon as systemd has started it again twice without an answer. It waited for systemd's start limit before.
- The dev container's command is `scripts/testplan.py`. It was `uv run pytest`.
- `scripts/release.py upgrade` no longer runs the whole suite once for each component. The components that can break anything move together and the suite runs once. Only when that fails does it run the suite on the tree as it stands and then for each component alone. A tool that can only break its own check gets that check: ruff, ty, pytest, httpx2, md2html's packages, Prettier, TypeScript, and the `@types` packages. A GitHub Action moves without a run, since only CI runs it.
- fastapi 0.162.7, ruff 0.17.5, ty 0.0.104, and `@playwright/test` 1.65.1, each moved by `scripts/release.py upgrade` after the suite passed with it.
- `scripts/release.py publish` ends its preflight with `deploy/debian/package-test.sh`, and attaches the package that test built and installed. It attached every `.deb` in `dist/` before.
- `pyproject.toml` has a `build` dependency group, the same line as `[build-system] requires`, so that `uv.lock` holds hatchling and its dependencies with hashes for the package build. `uv sync` does not install it.
- `NOTICE` names the license of each font in the web build.
- The web build ships Liberation Sans 2.1.5, under the SIL Open Font License, in place of the editor's Liberation Sans 1.05, which is under the GNU General Public License version 2 with a font exception. The file is `web/fonts/Liberation/LiberationSans-Regular.woff2`, and the build lays it over the editor's at the same path, so the editor's code is unchanged (D2-026). `web/licenses/README.md` says where the file comes from and what differs. No font in the build or in the `.deb` is under the GPL.
- `/opt/segl/app` holds the web build alone (`/opt/segl/app/web/dist`). The server's code is the `segl` package in the virtualenv. `docs/DEPLOY.md` said the folder also held the application source.

- The packaged nginx site examples are hardened: TLS 1.2 and 1.3 only, forward-secret AEAD ciphers under 1.2, no session tickets, no nginx version, and `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options` beside HSTS, on nginx's own answers too. `docs/SECURITY.md` has a section on hardening nginx, which says that ports, TLS, and headers are the site's, and that the MVP is for an internal network. `tests/test_mount.py` holds the examples to it, each in an nginx of its own for the TLS settings.
- `edit_token`, the one static token of an earlier build, and the link that carried it in `#e=`, are gone before any release shipped with them. Access codes take their place: where a site limits editing, an editor enters a code. A file that still has `edit_token` stops segl with exit status 2, and the message points at `access_codes`. The page reads no fragment, so an address that ends in `#e=` and something opens the slot as any address does.
- The Python pin is exactly 3.15.2 and follows the newest stable CPython uv offers. GitHub Releases are the publish destination. PyPI stays off until there is a demoable build.
- The contributor manual lives in `docs/`. `draft1/` and `draft2/` stay in the repository: frozen history, and the agent workbook.
- segl no longer has a `base_path` setting. It serves at its own root and works under any path nginx strips, such as `/board/` (D2-007).
- The web package uses npm, the newest Node LTS release, Vitest, Playwright Test, and Prettier (D2-023).
- Releases follow vakr's and Sunstone's policy. Every component moves to its newest release, a release that fails the tests is held with the reason, and currency is checked again at publish (D2-020). The release command is now task T01b.
- Development containers may run under rootful Docker (D2-015, S-017).
- The WebSocket carries title changes and newly placed images. Uploaded files are served at `/api/v1/assets/{hash}`. `trusted_proxies` decides whose `X-Forwarded-For` segl believes.
- segl's default address is `127.0.0.1:8888`, not port 8000, which other development servers commonly use. The upstream in `deploy/nginx/segl-http.conf`, `deploy/segl.toml.example`, and the Vite dev server's proxy follow. The mount tests take the upstream to replace from the default, so the nginx file cannot fall out of step with it.
- The default display names no longer include Bush, Clinton, Obama, Trump, or Biden.
- The test client's transport is httpx2, not httpx, which Starlette deprecates there. `versions.toml` gains `[python.build]` for the build backend.
- The browser tests run one at a time, and no longer expect an empty slot: the slots are shared, and a room keeps what a test drew. `web/e2e/pages.ts` says which slot each kind of test may change.
- A participant has no `color` in the WebSocket messages. The pinned editor colors a cursor from the connection id and takes no other. `welcome` gained `connectionId`, and the client's `presence` is a cursor alone.
- `GET` and `PATCH` of `/api/v1/slots/{n}` are one route, so a `405` there names both in `Allow`.
- `GET /api/v1/slots/{n}/scene` returns the head as of the last flush, with the deleted elements and the files its images name. Before, the head never changed after startup.
- The `elements` message takes an optional `seq`, and may be an empty list. `scene` carries the slot's files.
- A history row for a head that an earlier flush wrote, as after a restart, carries that head's label and not `System`.
- The test harness (`tests/harness.py`) quotes the servers' logs when it gives up on one. A WebSocket handshake that is not answered fails with the end of segl's log, and through nginx of nginx's two logs as well. A server that had to be killed after SIGTERM is named in a warning with its log. `tests/test_harness.py` covers both.
- `Room.restore`, which took back a snapshot that was not written, is `Room.take_back`. A restore is now something else.
- The bar's connection state has five values: connecting, live, saving, saved, and disconnected. The browser tests wait for "in the room", which is any of the middle three, where they used to wait for `Live`.
- The editor's own way to open a scene file is off: its menu's Open, Ctrl+O, and a scene file dropped on the canvas. Each put the file in one browser's canvas and not in the slot. A dropped scene file is now offered for import.
- The History control marks the first row of an epoch `replacement`, where it said `restore`: a restore or an import wrote it, and nothing stored says which.
- `Repository.replace_head` takes `files=`, for the files an import brings. `Room.put` puts elements and files in place of a room's scene, and `Room.replace` reads a stored scene and calls it. `Saver.put` is the import beside `Saver.replace`.
- The test harness's client speaks TLS 1.2 to the test nginx. Under TLS 1.3 its WebSocket client sometimes lost its request on a busy machine, which failed a test through nginx about once in a thousand handshakes, and twice in CI.
- The license header moved from the agent rules to `CONTRIBUTING.md`. The rule to comment out superseded code was removed.

### Fixed

- A browser that opens a slot no longer sends the scene it loaded back to the server. The page's list of what the server holds started empty, so a change the canvas reported between `welcome` and `scene` made every loaded element look unsent: 462,000 characters for a slot of 1,024 elements, in 5 loads of 12. The list now starts with the loaded scene. Nothing was lost before, and nothing changes on the server.
- The segl bar wraps when its parts do not fit on one line, at any width. It used to wrap only below 720 pixels. Between there and about 1,100 pixels the notice was squeezed into a column a word wide: at 800 pixels the bar of an open slot was 203 pixels tall, and the slot's title was cut to its first letter. It is 70 pixels tall there now, with the title whole.
- A viewer's canvas takes nothing that is dropped on it. The editor's view mode does not cover a drop, so an image dragged onto the canvas of a browser that may not edit was placed there, for that browser alone. The server had refused it all along.
- A hand-made `elements` message with a number too large to hold, such as `1e999`, is `bad_message`. It used to be taken: Python read it as infinity, the other browsers were sent `Infinity`, which is not JSON, and the slot's stored scene could then not be loaded by any browser. No browser sends such a number.
