# Architecture

How the MVP processes run together. Contracts are in `API.md` and `DATA-MODEL.md`. Host paths and units are in `DEPLOY.md`.

## Processes

| Piece | Role |
|---|---|
| Browser | React application. segl provides the canvas: Excalidraw on slots 1–8, the whiteboards, and drawio's editor on slot 9, Diagram mode (D2-039). A segl bar handles slots, title, presence, history, the pen on slot 9, and the shared-workspace notice. |
| nginx | TLS termination and reverse proxy. Gives segl a host name of its own or a path on an existing site, such as `/board/`, which it strips before forwarding (`deploy/nginx/`). |
| `segl` Python process | FastAPI on `127.0.0.1`. Serves the built web assets, drawio's web files, REST, and the WebSocket at its own root. Owns SQLite, uploaded files, and the display-name file. It runs none of drawio's Java. |
| SQLite | Head scene, revisions, each slot's file list, name counter. One file, WAL mode. |
| Uploaded files | The bytes of the images on the canvases, one file to a SHA-256 under `assets_dir`. |
| Display-name file | Plain text list on disk. Sites replace the file to change future labels. |

Node runs in the build environment and in the dev container's frontend build. systemd does not start Node.

In-memory room state (who is connected, cursors, the scene as edited, dirty heads waiting to flush) lives in the one Python process. A stop writes every dirty head first. A restart drops presence and reloads each slot from its head row.

## Mount and navigation

segl serves at its own root and has no setting for the path it is mounted under (D2-007). nginx can give it a host name of its own (`https://board.example.com/s/1`) or a path on an existing site (`https://dev.example.com/board/s/1`). In the second case nginx strips `/board` and segl sees `/s/1`. Every URL the page uses is relative to the page, so the browser stays under `/board/`. This follows Sunstone.

Routes at segl's root:

- `/` serves the app, which opens the last slot in `localStorage`, or `s/1` when none is stored.
- `/s/1` … `/s/9` are the slots. The app sends any other `/s/...` value to slot 1.
- `/access` is the access page, where a person enters an access code (edit gate, below).
- `/api/v1/...` is HTTP.
- `/collab` is the WebSocket.
- `/assets/...`, `/fonts/...` (the editor's canvas fonts), and `/favicon.svg` are the Vite build output.

Python reads the build from `web_dir` (`DEPLOY.md`) when it starts: `web/dist` in a checkout. Vite builds with `base: './'`, so the built `index.html` names its files `./assets/...` and code-split chunks find each other relative to themselves. Python serves `index.html` for `/`, for `/access`, and for `/s/{n}`. A slot page is one level down, so for it Python rewrites those `./` URLs to `../`. The access page is at the root's own level, and is served as `/` is. Any one segment after `/s/` gets the slot page, and so does `/s/` itself, because sending a wrong slot to slot 1 is the app's job. `/s` gets the root page. Pages are sent with `Cache-Control: no-cache`, since they name the other files by content hash. After the page routes, Python registers only the folders and files the build holds, so a build cannot shadow `/api`, `/s`, or `/collab`. Without a build, segl serves the API alone and says so when it starts.

Both pages get, at the end of `<head>`:

```html
<script>window.SEGL_CONFIG = { "root": "../", "editRequired": false };</script>
```

`root` is the path from this page to segl's root: `./` on `/` and on `/access`, `../` on `/s/N`. A later, deeper route gets the matching number of `../`. The app resolves it once, `new URL(SEGL_CONFIG.root, location.href)`, to get its root URL, such as `https://dev.example.com/board/`. Everything else comes from that URL:

- `basePath` is its path: `/board/`, or `/` at a host root. It is the React Router basename.
- API calls are `new URL("api/v1/...", root)`.
- The WebSocket is `new URL("collab?slot=N", root)` with `ws:` or `wss:` to match the page, so TLS follows the page.
- `window.EXCALIDRAW_ASSET_PATH` is the root URL, so the editor loads its fonts from `fonts/` under segl's root and not from a public CDN (D2-026).

`editRequired` is true when `access_codes` has a code. No code, no pass, and no secret is ever injected. In the Vite dev server, which serves the page itself at the host root, a missing `SEGL_CONFIG` means `root` is the host root, and `editRequired` comes from `GET api/v1/config`.

segl's own redirects are relative. It sends none today: the framework's trailing-slash redirect is absolute and is turned off, so `/api/v1/health/` is a `404`. nginx's `/board` to `/board/` redirect is in `deploy/nginx/segl-board.conf`, and is relative too.

`localStorage` keys include `basePath` so two mounts on one origin stay separate:

- `segl:{basePath}:lastSlot`, such as `segl:/board/:lastSlot`
- `segl:{basePath}:displayName`
- `segl:{basePath}:editToken`, which holds the pass. The key's name is from an earlier build, in which it held a token.
- `segl:{basePath}:clientId`

## Request path

1. The browser requests `https://dev.example.com/board/s/1`.
2. nginx terminates TLS, strips `/board`, and proxies `/s/1` to `127.0.0.1:8888`, with the client's address in `X-Forwarded-For`.
3. Python returns `index.html` with `../` asset URLs and `SEGL_CONFIG`.
4. The app stores last-slot `1`, loads the head scene from `api/v1/slots/1/scene` under its root, and mounts Excalidraw. The scene comes with its file list, and the app fetches the file of each image from `api/v1/assets/{hash}`.
5. If `displayName` is missing, the app asks the server for the next label (`POST api/v1/display-name`) and stores it.
6. Once the canvas is mounted with that scene, the app opens the WebSocket and sends `hello` with `clientId`, the display name, and the pass when the browser has one.
7. The server joins the connection to the in-memory room for slot 1 and sends `welcome`, with the epoch, the title, and the participant list, and then `scene`, the room's elements. The app merges them into the canvas.
8. An edit in the canvas sends the changed elements, with a number. The server reconciles them into the room scene, broadcasts the winners, and writes the head within `head_flush_seconds`. It then answers `saved` with that number, and the bar goes from `Saving…` to `Saved`.
9. Other browsers on slot 1 apply those elements. Slot 2 is a different room and a different SQLite head.

## Collaboration

segl owns the wire protocol (`API.md`, WebSocket). The canvas adapter, `web/src/canvas/`, is the only module that imports Excalidraw.

The server side is six modules. `src/segl/reconcile.py` is the rule for which copy of an element is kept. `src/segl/room.py` is one slot's room: its connections and its scene, with no I/O. `src/segl/collab.py` is the socket around a room. `src/segl/saver.py` writes a room's scene to its head (`DATA-MODEL.md`, flush rules), and puts a restored or an imported scene in the room's place. `src/segl/assets.py` is the store of uploaded files. `src/segl/importing.py` reads a scene document that is handed in. A room is made from the slot's head and file list the first time someone opens the slot, and stays for the life of the process. Everything a room does runs on the event loop. The repository and the file store block, and are called from worker threads: a flush turns the scene into JSON there too, from a list of elements that nothing changes afterwards.

- Element messages carry the element records the editor produces (`id`, `version`, `versionNonce`, and `isDeleted`, the deletion flag the pinned package uses). The server reads those fields and `index`, and stores and sends the rest as it arrived.
- The server keeps the element with the greater `version`. On a tie, it keeps the lower `versionNonce`. That is the rule of `reconcileElements`, the helper the pinned package exports, which the client calls (D2-025). One table of cases, `tests/reconcile_cases.json`, holds the server's rule (pytest), the editor's helper (a browser test), and the client's own rule for what to send (Vitest) to the same answers.
- The editor's helper also keeps this browser's copy of an element it is editing, resizing, or creating, whatever arrives. Only the client can know that.
- Deleted elements stay in the scene as tombstones so an older copy cannot resurrect them. A deletion made at the same moment as another edit is settled by the same rule as any two edits.
- The scene is ordered by each element's fractional `index`, as text, and then by `id`, which is the editor's order.
- A full-scene replace happens when the epoch changes (restore or import). On join the client is sent what changed since the head it loaded over HTTP, and merges it into the canvas, which holds that head.
- A scene is sent once (D2-037). The room counts each change it takes: an `elements` batch with a winner, a `files` message with a new file, and a restore or an import. It notes the count at each element's and each file's last change. A mark is a value picked for the slot when segl starts, the epoch, and that count. The scene route's answer carries the mark of the head it returns, `hello` hands it back, and the `scene` after `welcome` holds only what changed since: for a quiet slot, nothing. A mark from before a restart, a restore, or an import gets the whole scene. The rule is that a mark never says a copy holds more than it does, since that would lose a drawing. A flush writes the head in a worker thread, so the route takes the mark of the newest write that finished before it reads the head. All of it is in memory. Nothing joins the database.
- Each head has an integer `epoch`, starting at 1. Ordinary element messages must name the current epoch. A stale epoch gets the current scene back, which the client puts in place of its own, and the stale elements are not applied.
- A restore (`POST api/v1/slots/{n}/restore`) puts one of the slot's revisions in place of its scene (D2-030). The slot's saver does it, under the lock its head flushes take, so a flush and a restore never cross: the slot is written by one of them at a time, and no flush names an epoch the slot has left. In order: the room's scene is written to the head and kept as a revision, so that the restore can be undone. The revision's scene becomes the head at the next epoch, with a revision of its own. The room takes that scene and that epoch, and every connection is sent `scene`. The revision is read before anything is written, because keeping the scene that is going may drop the oldest revision, which may be the one being restored.
- An import (`POST api/v1/slots/{n}/import`) puts the elements of an exported file in place of the slot's scene (D2-031), in the same steps and under the same lock. The document is read first, off the event loop: its elements, and the bytes of the files they name, which the document carries as `data:` URLs. The bytes are stored as uploads are, before the database is written. The file ids the slot does not have yet join its file list in the transaction that starts the new epoch, so the `scene` every connection is then sent names only files the server holds. The stored scene is the slot's own document with the imported elements, in drawing order.
- A browser puts a `scene` of another epoch in place of its canvas, empties its undo history, and stops waiting for `saved`. What it drew for the old scene and had not sent goes with it. An `elements` message that names the old epoch is answered with the scene and is not applied. A browser that was away over a restore learns the new epoch when it reconnects, and replaces its canvas the same way. An edit that reaches the server during the few milliseconds a restore or an import is being written is dropped with the scene it was made on.
- A title change (`PATCH` on the slot) is broadcast to the room as a `slot` message, so every open bar shows the new title. Two changes at once are stored and sent in one order.
- Images are files, not elements (D2-028). The editor keeps an image's bytes under a file id of its own, which the image element names. The element goes to the room as soon as it is placed, like any element. The browser that placed it uploads the bytes (`POST api/v1/slots/{n}/assets`), then says which hash that file id means in a `files` message. The server checks that it has those bytes, keeps the pair in the slot's file list, writes it with the next head flush, and tells the other connections. Each of them fetches `api/v1/assets/{hash}` and hands the file to its editor, which until then draws a placeholder. A new load gets the file list with the scene, over HTTP and again in `scene`. The browser side is `web/src/collab/files.ts`: whatever the canvas holds that the list lacks is uploaded, and whatever the list names that the canvas lacks is fetched, each once, and again after five seconds when a transfer fails. A file uploaded while the socket was down is named when the scene is back.
- Cursors and the participant list are presence. They are not written to SQLite and they are not part of the scene. The editor draws each cursor, with its label, in a color it derives from the connection id, so the protocol carries no color. The editor's own row of avatars is hidden: the bar has the list.
- The others' selections are presence too (T20, S-023). The canvas adapter sends what its person has selected, the ids of the elements, at most every 200 ms, and only when it changed. The room passes it to the others, keeps the newest of each connection for a page that joins later, and forgets it when the connection leaves. Each page hands a peer's selection to the editor as that collaborator's `selectedElementIds`, and the editor outlines the elements, dashed, in the color of that person's cursor. A selection of more than 50 elements is sent as none. The protocol carries no color, and a selection changes no scene.
- Follow mode (T18, D2-041) is presence too. A person presses another's name in the bar's list, and the page sends `follow`. The room tells the one followed how many follow it (`followers`). Only while someone does is that page's `view` sent, the area of the scene its canvas shows: at once when one more starts, and then as it changes, at most five times a second. The room sends a `view` to the sender's followers and to nobody else, and keeps none. The follower's canvas fits the leader's area, centred, whatever the two screens' sizes (`web/src/canvas/fit.ts`), set straight into the editor's scroll and zoom. The editor's own follow state holds the follow and shows its own `Following` sign with a stop. The editor ends a follow on the follower's own scroll, zoom, or press on the canvas, and when the one followed leaves, and says so, and the page then sends `follow` with null. A follow also ends with either socket. The room refuses a follow that would close a loop, since two browsers that fit each other's view in turn would zoom out without end when their screens differ.
- The client shows one of: connecting, live, saving, saved, disconnected. It is live once `welcome` arrives. It numbers each `elements` and `files` message it sends, and the server answers `saved` with the number of the newest one that is in the head on its disk (D2-029). The bar says `Saving…` from the moment the canvas holds an edit the server has not seen, before the edit is even sent, until that answer covers everything sent, the file of a placed image included. Then it says `Saved`, until the next edit. A viewer is never saving. After a reconnect, a browser that never heard `saved` for something it sent asks again, with an empty numbered batch.
- The client keeps no queue of edits. It keeps the copy of each element the server is known to hold, and whatever the canvas holds that beats that copy is what it sends, at most once every 30 ms. That list starts with the scene the page loaded over HTTP, which the server sent, so a page never sends the loaded scene back. The client also keeps a base: what the newest scene the server sent says it holds, with that scene's mark. At first it is the HTTP copy. A whole `scene` replaces the base, and one that is not whole is laid over it. After each `scene` the list of copies starts again from the base, and never from what the client sent, so a batch the socket lost before the server took it is sent again. Cursor messages go at most once every 50 ms.
- While the socket is down the canvas stays usable, and the client tries again after 0.5, 1, 2, and then every 5 seconds. On reconnect it says `hello` again with its base's mark, merges what changed since, and sends the elements it holds that beat the server's copies: the edits made while it was down, and any batch the last socket lost. It does not replace the server head with a blind full-scene upload, and an element the server holds a newer copy of is not sent.
- The update notice (T19, S-022). `welcome` carries the server's version. A page compares it with the version it was built with, and when the two differ the bar says `segl updated`, with a `Reload` button. So a page left open across `segl update`, which reconnects and would go on running its old code, says so. The page never reloads by itself, since a person may be typing. A follow the server refuses as a loop ends, and the bar says `Can't follow: they follow you` for five seconds.
- A broadcast never waits for a slow browser. Each connection has an outbox, and a browser that stops reading is disconnected (`API.md`, limits).

A room's scene is in memory, and its head on the disk follows it. `GET api/v1/slots/{n}/scene` returns the head with its mark, and a browser that loads it then joins the room and is sent what changed in the room since that mark, which may be one flush interval of edits.

The acknowledged-save boundary is the head flush. A crash can lose edits that were broadcast to peers but not flushed. Peers that are still open resend on reconnect. The flush interval default is 200 ms, and a flush also runs when the last client leaves the slot and on process shutdown. History rows are a coarser sample of that head (default 1 second, plus last-leave, shutdown, restore, and import), capped at 50 per slot. A stored head keeps its deleted elements, so a browser that was away across a restart cannot bring one back.

The appearance of the canvas that the editor keeps outside the elements, such as the background color and the grid, is not shared live. Upstream's own collaboration does not share it either.

## History

The server keeps the newest `history_limit` revisions of each slot, and older ones by the minute, the hour, and the day for a week. It also keeps the board as it was before a flush that left fewer than 90% of its live elements, and before a restore or an import, for a week (`DATA-MODEL.md`, which revisions stay). The bar's History control lists them, newest first: when each was made, the display name behind it, a `replacement` mark on a row that a restore or an import wrote, and `Before delete`, `Before restore`, or `Before import` on a row the server kept for that. The `replacement` mark is worked out in the browser: each of the two writes the first revision of a new epoch, so a row whose epoch is higher than that of the row under it is one. Nothing stored says which of the two wrote it (D2-030). The server's mark is on the row under it, and says which came next.

The control reads `api/v1/slots/{n}/revisions` each time it is opened, after a restore of its own, and when the epoch of the canvas moves, which is how a list open in another browser follows a restore. It is not live otherwise: a row made while the list is open shows at the next opening.

Restore takes two presses, because it replaces the canvas of everyone on the slot. The page sends the revision's number and this browser's display name, and changes nothing itself: the restored scene arrives on the socket, as it does in every other browser. The buttons wait while the page is not in the slot's room, where it would not see the result. A view-only browser sees the list without them.

`web/src/history.ts` is the rows and their words. `web/src/bar/HistoryControl.tsx` is the control. `web/src/bar/inView.ts` keeps the list inside the page: it hangs from its button, and moves left where the button is too far right for that, on a narrow screen or after a long title.

## Export and import

Export is the editor's own (S-011). In its menu, "Save to…" and then "Save to file" write the scene as an Excalidraw JSON document, a `.excalidraw` file, with the files of its images inside it. segl changes one thing: the file is named after the slot's title, where the editor's default is `Untitled` and the date for every slot (`exportName` in `web/src/importing.ts`). The document's `source` is `segl` (D2-025).

Import is segl's, because the editor's would be wrong on a shared slot. The editor opens a file by putting it in this browser's canvas, in place of what was there. On a slot, that browser is then left with the file's drawing and without most of the shared one, while the file's elements go to the server as edits and are added to what everyone else still has. So the canvas adapter closes the editor's ways to open a scene file (D2-031):

- The menu's "Open", and its shortcut Ctrl+O, are off (`UIOptions.canvasActions.loadScene`).
- A file dropped on the canvas is looked at before the editor is given it. An image goes on to the editor, which places it, and so does a library of shapes. Any other file is taken for a scene and handed to the page (`goesToImport`).

The bar's Import control (`web/src/bar/ImportControl.tsx`) takes a file from the browser's file dialog, or the one that was dropped, and asks before anything happens: an import replaces the canvas of everyone on the slot, so it takes a second press, as a restore does. The page then posts the file as it is to `api/v1/slots/{n}/import`, with this browser's display name in a header, and changes nothing itself. The imported scene arrives on the socket, as it does in every other browser, and each browser fetches the files of its images from `api/v1/assets/{hash}`. The scene that was replaced is in the history, one row under the import's.

The control waits while the page is not in the slot's room, where it would not see the result, and tells a view-only browser that importing needs an access code. A file the server refuses is answered in words: it is not an Excalidraw file, or it is larger than this segl takes.

One of the editor's ways in is still open. The editor can export an image, a PNG or an SVG, with the scene embedded in it, and it opens that scene when such an image is dropped on the canvas, in that browser alone. Telling such an image from any other takes reading the file, and a drop has to be decided before that.

## Network objects

P1's devices and links are elements of the scene with a record in `customData` (`DATA-MODEL.md`, network objects; D2-038). segl adds no process, table, route, or message for them. Live sync, saving, history, restore, export, and import carry a record as they carry a color.

- `web/src/network/` describes the symbols as plain shapes and holds the rules: reading a record, the tags, which copies get a new id, and which object a selection is. It imports nothing from the editor. `web/src/canvas/network.ts` turns the symbols into the editor's elements, and makes each change the panel asks for as one edit of this browser's, which the session sends and undo takes back.
- The canvas adapter hands the editor segl's library at load, through `initialData.libraryItems`, and the editor merges it with the person's own. A device is its card, with its name as the label, a glyph drawn with lines, and its tag, in one group. The editor binds a link's end to a shape near the shape's outline, and never to a line, so a link drawn to a device ends on its card. When the group moves, the link's end follows.
- The editor keeps `customData` on every copy it makes. It hands each copy this browser places to the page before the copy reaches the canvas (`onDuplicate`): from the library, a paste, its duplicate, and Alt-drag. A copy that came from the library, or whose source is still on the canvas, gets a new object id there, in the same undo step. A cut and a paste keeps the id. An element from the socket never passes through it, so it keeps the id it came with.
- segl's panel shows for one selected object: its kind, its name, and its state, which it sets, and a link's kind. A state change touches only the record and the tag. A kind change sets the line's style, width, and ends. Neither touches a color: the team colors links by speed and devices by owner or vendor, and red means trouble to them. A device's tag is drawn under its card, so a link's end near the corner still finds the card. A viewer selects nothing, so the panel never shows for one.
- The panel floats over the canvas, clear of the editor's tools: at the top right on a wide page, left of the library while it is open, and under the editor's top row, on the left, in its narrow layout.

## Diagram mode

Slot 9 is drawio's editor (`jgraph/drawio`), for formal diagrams and planning (D2-039). The build fetches drawio's pinned release, checks it by its SHA-256, and unpacks its web files into the build as `drawio/`, as released, but for its two settings files (`web/scripts/drawio.ts`). segl serves them from its own origin, under its own root, so Diagram mode works at a host root and under any path a proxy strips, and asks no other host for anything (S-014). The page passes `stealth=1` and `lockdown=1`, so drawio offers nothing that reaches another site, and `pwa=0`, so it registers no service worker.

- The slot page shows drawio's page in a frame under the bar, in embed mode with its JSON protocol. Every message to and from the frame goes through one adapter, `web/src/diagram/frame.ts`, which takes a message only from its own frame and from segl's origin, and posts one action at a time (rule 5). drawio's diff sync is on: an edit comes out as an `autosave` with a patch, a checksum, and the whole diagram.
- segl's two settings files, `web/drawio/js/PreConfig.js` and `PostConfig.js`, keep what drawio's set. `PreConfig.js` shows the Network and Cisco sets at first. `PostConfig.js` tells the page what drawio's messages do not: when the read-only view turns on or off, when a label editor opens and closes, and where the diagram is scrolled. For follow mode and the cursors (T18) it also reports the area of the diagram the frame shows, with its page, as it scrolls, zooms, resizes, or turns the page; the pointer, as a point on the diagram with its page; and the person's own wheel, press, or Ctrl, Cmd, or Alt key in the frame, which ends a follow. It takes segl's own messages too, objects with a `segl` field from the page on segl's origin, and stops them before drawio's handler, which would answer `unknownMessage`: a view to show, which turns to its page and fits its area at the exact scale, and the others' cursors to draw. A view whose page comes in a patch after it is turned to once the patch is applied (drawio's `embedLoaded`). Since T19 it also names the page the frame shows in the answers that carry the view, says when a press starts and ends anywhere in drawio's page, and reports this browser's selection, the page and the selected cells' ids. It takes two more of segl's messages: a page and view to come back to after the next load, with the cells to select again, and the others' selections to outline.
- The cursors on slot 9 are drawn in drawio's own scrolling container, so each stays on its point of the diagram as the frame scrolls and zooms, and shows only on its own page. Each is the whiteboards' editor's arrow and name box, in the color that editor gives the same connection id (`web/src/diagram/cursors.ts`, held to the editor's build by a Vitest test). drawio draws others' cursors itself only in its own real-time sessions, through its relay server, which segl does not use.
- The others' selections on slot 9 (T19): each page sends what its person has selected, at most every 200 ms, and the server passes it to the others, and keeps the newest for a page that joins later. `PostConfig.js` outlines each selected cell of the page shown, in its person's cursor color, with drawio's own `mxCellHighlight`, as drawio's sessions do. drawio's outline fades after the time given, and segl's lasts while the cell stays selected. An outline follows its cell, and is drawn again after each patch, load, and page turn. It is drawn over the diagram, and is never part of it.
- The server cannot read a patch. `src/segl/diagram.py`, slot 9's room, numbers each patch it takes and sends it to every connection, the sender too (`API.md`, Diagram mode). Each page applies the others' patches in that order, and knows its own by the id it gave it. A page also sends its whole diagram with each patch, and the number of the newest patch it held. The room keeps that copy only when its sender held every patch before it. The copy is slot 9's head, and the saver writes it as it writes a whiteboard's scene.
- Two people who draw at once can leave the new shapes in another order in each browser: drawio's insert names the shape it goes after, and each browser applied its own first. The next patch whose checksum is the whole diagram's shows it, and that page loads the whole diagram again: the copy, and the patches after it. It waits until no label is being typed and no press is held, so a drag under way ends first (T19). After the load `PostConfig.js` turns quietly to the person's page, with no undo step and no patch, sets the scale and the scroll on it, and selects again the cells that were selected and are still there. A page another browser deleted is gone, and the person stays on the first page. A turn to a page sends no `copy`: `PostConfig.js` marks drawio's autosave of a turn, and the page drops it when it has no patch (T21).
- The pen: anyone who may edit can take it, even from its holder. While someone holds it, the room takes changes from the holder alone, and every other page turns drawio's read-only view on. The pen sets who edits. Follow mode sets where people look: a page that learns of a new holder follows them, once, unless it is the holder, and the bar says `Following` and the name, with a stop. A page that takes the pen ends its own follow first. When the pen is given back, the follow it started ends.
- The pen frees itself (T20, D-004). The room notes the time of the holder's take, and of each `patch`, cursor, `view`, and `selection` it takes from the holder since, on a monotonic clock. Ten minutes after the newest, the room gives the pen back for the holder, and says why: `pen` with no holder and `"reason": "idle"`. The room has no I/O, so `src/segl/collab.py` keeps one timer on the event loop for slot 9's room, set for the time the pen would free itself. When it fires early, because the holder did something since, it is set again for the new time. The others' frames turn editable and the follows the take started end, as at any give-back. The holder's bar says `Pen freed: you were idle` until the pen next changes. It does not time out, since the person may have been away.
- drawio's read-only view is a view, not access control. The server refuses a viewer's changes with `view_only`, and a change from anyone but the pen's holder with `pen_held`, and the page then loads the whole diagram, so it never keeps what the server did not take.
- drawio keeps its own settings in `localStorage` on segl's origin, under `.drawio-config`, apart from segl's keys. It sets no cookie.
- History is on slot 9, as on the whiteboards (T19). A restore keeps the diagram that goes, starts a new epoch with the revision's diagram, and the room sends every page the whole of it, which each loads as after a drift, keeping its view and page. While someone holds the pen, only the holder restores: the others' History shows no Restore, and the route refuses anyone else with `pen_held`. Import comes to Diagram mode later: the bar hides it on slot 9, and the import route answers `diagram_mode`. drawio's own menu exports `.drawio`, PNG, and SVG, and PDF goes through the browser's print dialog.

D2-040 records how well co-editing works, from the measures of T17.

## Edit gate

Viewing, cursors, and receiving elements need nothing: a browser that can open the page watches live.

When `access_codes` is empty, every connection may mutate the scene, the title, the history (restore and import), and uploaded files.

When `access_codes` has one or more codes, editing needs a pass (S-008, D2-033). This is texas2step's access code in its simplest form, and it is not authentication: there are no users and no accounts, and a pass says only that someone knew a code. It keeps honest people on an internal network from changing a board by mistake.

- **A code** is a word or a phrase the site lists in the TOML file, with at least 8 letters and digits. It is compared in a normal form, lowercase letters and digits with any run of other characters as one separator, so `Maple River 42` and `maple.river.42` are one code. The comparison is constant-time, against every code in the list.
- **A pass** is what a right code buys from `POST api/v1/access`: the Unix second it was issued at, and a signature over that second and the code under `access_secret`, as `<issued>.<signature>`. The code goes into what is signed, so taking a code out of the list ends the passes it bought. The pass holds neither the code nor the secret.
- **The server keeps no list of passes.** It takes one when the signature fits a code that is in the list, when the pass was issued at or after `access_passes_after`, when it is not from more than five minutes ahead of the server's clock, and when it is younger than `access_pass_hours` as that is set now. So a restart with a shorter limit shortens the passes already issued, a new `access_passes_after` ends every pass issued before it while the codes still work, and a new secret ends them all.
- **Where a pass is checked.** In the HTTP header `X-Segl-Edit-Token` of a title change, a restore, an import, and an upload, and in the `editToken` field of the WebSocket's `hello`. Both names are from an earlier build, in which they carried a token. The server reads the pass in `hello` alone (D2-027), which settles the connection as an editor or a viewer.
- **A pass can end while its socket is open.** The connection keeps the time its pass ends, from `hello`. The first `elements` or `files` message after that time is answered `view_only`, and the connection is a viewer from then on.
- **The page stops first.** `welcome` says how long the connection's pass has, in `editEndsIn`: seconds, not a time of day, so the browser's clock does not come into it. The page sets a timer, and a second before the pass ends it sends what is still waiting to be sent and turns view-only: the tools go, and the bar says `Editing locked: access expired`, with the link to the access page. So nothing is drawn after the end that the server would refuse and only that browser would see. The timer is not the socket's: it runs out while the connection is down too, and a new `welcome` sets it again. The server's own refusal stays, for a page that is not segl's, and for a browser whose timers were held back, as a sleeping laptop's are.
- A missing pass, or one the server does not take, joins as view-only. The server drops scene, title, restore, import, and file mutations: `elements` gets an `error` with `view_only`, and a `PATCH`, a restore, an import, or an upload gets `403` with `view_only`. Presence and rename still work, and so does reading the history.
- **Wrong codes are counted** per client address, in memory. After five in a row, every code from that address is `429` with `rate_limited` for fifteen minutes, and a right code starts the count again (`SECURITY.md`).
- Logs record the slot and the byte size, not a code, the secret, a pass, or the scene body. A code goes to the server in the body of one `POST`, and a pass in the header and in `hello`: neither is in a URL, in the page Python serves, or in a log.

The access page is where a person enters a code. It is `access` under segl's root, and Python serves it as it serves `/`. It is called the access page and not a login: a login has a user, and that name is kept for the later phase (`ROADMAP.md`).

- A browser that may not edit has a link by the notice in the bar, `Enter access code`. It goes to the access page without a page load, and takes along the slot the person is on.
- The page has one field. A right code stores the pass in `localStorage`, under the `basePath` key, and goes back to that slot, where the page says `hello` with the pass and may edit. Opened by its address, the page goes back to the last slot the browser used, or to slot 1.
- A wrong code is answered in words, and the field is emptied. An address that has to wait is told for how long. On a segl without codes the page says that everyone can edit, and has no field.
- A pass stored by another tab of the same browser arrives as a `storage` event. The page then says `hello` again, on a new socket, and that tab may edit too.
- Nothing hands a pass from one browser to another. An earlier build had a link that carried a token in its fragment, `#e=`. It is gone: the page reads no fragment, and an address that ends in `#e=` and something opens the slot as any address does.

The server is the gate. What the page does for a view-only browser is so that nobody draws something only they can see:

- The editor runs in its view mode, the title in the bar is text, not a button, the history list has no restore buttons, and the Import control says that importing needs an access code. The server says whether a connection is view-only in `welcome`. Until it has, a browser may edit unless codes are set.
- Nothing dropped on a viewer's canvas reaches the editor. The pinned editor's drop handler does not ask about its view mode, and would place a dropped image, or embed a dropped link, on that one canvas. The canvas adapter decides a drop before the editor is given it (`dropGoesTo` in `web/src/importing.ts`). A scene file still goes to the Import control, which says what importing needs.

The segl bar always states that the slot is a shared workspace that anyone who can open the page can see (S-016). The rest of the notice says where this browser stands with the gate:

| State | When | The notice goes on | Link to the access page |
|---|---|---|---|
| `open` | No access codes are set. | "…can see it and edit it." | No |
| `unlocked` | The server took this browser's pass. | "This browser entered an access code and can edit." | No |
| `locked` | Codes are set, and this browser has no pass. | "Editing is locked: it needs an access code." | Yes |
| `refused` | The server did not take this browser's pass: it has ended, or the site ended it. | "Editing locked: access expired" | Yes |
| `waiting` | This browser has a pass, and the server has not answered yet. | "Editing needs an access code." | No |

The server's answer in `welcome` comes before the page's own `editRequired`, which is from when the page loaded: the site may have set codes, or taken them away, since. A view-only browser shows the sentence about editing in the bar's amber.

`src/segl/access.py` is the codes, the pass, and the count of wrong codes. `web/src/pass.ts` is the stored pass, and `web/src/usePass.ts` is its React state, above the routes, since the pass belongs to the browser and not to a slot. `web/src/access.ts` and `web/src/AccessPage.tsx` are the access page. `web/src/bar/notice.ts` is the notice.

### Internal networks

`internal_networks` is a second thing, apart from the codes (S-018). The codes decide who edits. The networks decide who is answered at all. With the list set, a request or a WebSocket handshake from an address outside it is `403` with `outside_network`: the pages and the health route among them, before the Origin check and before any route (`src/segl/networks.py`). Loopback is always inside, and an IPv4 address written as IPv6 is read as IPv4. The address is the one segl already believes, which is the `X-Forwarded-For` value only from `trusted_proxies` (`SECURITY.md`). A firewall, or nginx's `allow` and `deny`, can do the same, and this is the second check behind them.

## Display names

The packaged list is `deploy/display-names.txt`, copied in T05 from `draft2/display-names.txt`. The `.deb` installs it at `/opt/segl/etc/display-names.txt`. A site may replace that file. Lines that are blank or start with `#` are ignored, and so are spaces around a word. Every remaining line is 1–10 ASCII letters. segl reads the file once, when it starts, so a changed file takes a restart. Startup fails, with exit status 1 and a message that names the file, if the file is missing, has a line that is not such a word, or has no words left.

The counter is one row in SQLite. It starts at 1 and survives restarts. Assignment is a single transaction: read `next_value`, increment it, commit, then choose `word = lines[(value - 1) % len(lines)]` and return `f"{word}{value}"`. The first three packaged assignments are `Alpha1`, `Bravo2`, `Charlie3`.

The browser calls assignment (`POST api/v1/display-name`) only when it has no stored label, then stores the result under `segl:{basePath}:displayName`. A reload, another slot, and another tab of the same browser all show the stored label and do not ask again. One client address is given at most 30 names a minute (`SECURITY.md`). A browser that is refused, or cannot reach the server, shows `Set your name` in place of a label, stays usable, and asks again later: after the `Retry-After` time of a refusal, and otherwise after half a minute.

A person may replace the label: the label in the segl bar is a button that opens a field. Enter, or leaving the field, keeps the new name. Escape keeps the old one. The client and the server title-case a manual name: split on whitespace, join the words with one space, uppercase the first character of each word, lowercase the rest (`john smith` becomes `John Smith`, and `NASA` becomes `Nasa`). Where the uppercase of that first character is more than one character, only the first of them stays uppercase (`ßeta` becomes `Sseta`), so title-casing a name twice gives the same name. Automatic names skip that transform so file spellings such as `McKinley` stay as written, and a field that is closed without a change renames nothing. Manual names are 1–40 characters after that transform. One that is not is refused, and the field says so. Duplicate manual names are allowed. The menu count is connections, so two tabs can show the same label twice.

The label reaches the other browsers on the socket. `hello` carries the stored label, which the server takes as written, so a name from the word file keeps its spelling. A name the person types afterwards goes as `rename`, from the tab it was typed in and from every other tab of that browser, which hear of it through `localStorage`. The server title-cases it again and sends it to everyone on the slot. A browser that had no label when its socket opened says `hello` again, on a new socket, once the server has assigned one, because `rename` would title-case it. The socket never allocates a name. The two implementations of the title case, `src/segl/names.py` and `web/src/names.ts`, are held to one table of cases, `tests/display_name_cases.json`.

## Data the MVP stores

SQLite holds slots, the head scene, revisions, each slot's file list, and the name counter. The scene document is the editor's own, with every element, up to `max_scene_bytes` of elements. The editor's image model is binary files outside the scene JSON, so those bytes go under `assets_dir` named by SHA-256, each at most `max_asset_bytes`. An image placed on the canvas is still there after a process restart and a browser reload. Details are in `DATA-MODEL.md`.

## What is intentionally absent

No second collaboration process, no Redis, no PostgreSQL, no cookie session, no user accounts, no login, no board create/delete, no inventory tables, no base-path setting, and no route under `/{team}/{project}/{board}`. The repository interface is the seam those later stores will implement. Slot handlers do not call a protected-data function, because that function does not exist in this phase.
