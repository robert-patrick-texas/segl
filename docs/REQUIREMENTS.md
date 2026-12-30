# Requirements

Priority **M** is required for its phase's gate: P0's was the MVP gate. **L** is recorded so it is not built early. Draft1 ids are noted where the meaning changed.

## P0 — nine-slot collaborative whiteboard

| ID | Pri | Requirement | Acceptance |
|---|---|---|---|
| S-001 | M | Embedded editors | The slot page shows an upstream editor under the segl bar: Excalidraw on slots 1–7, and drawio on slots 8 and 9, Diagram mode (D2-039, D-001). Each editor's tools remain usable. |
| S-002 | M | Live collaboration | Two browsers on the same slot see each other's edits and cursors: element edits on the whiteboards, and diagram changes in Diagram mode (D-003). Each cursor has its person's name beside it, in a color worked out from the connection, the same in every browser. In Diagram mode a cursor shows only on the page of the diagram it is on (T18). |
| S-003 | M | Nine persistent slots | Slots 1–9 exist after first startup. Each has its own scene and title: slots 1–7 a whiteboard, and slots 8 and 9 a diagram. Users cannot create or delete slots. |
| S-004 | M | Restart recovery | After the process is killed once the UI says saved, the head scene returns on reload. |
| S-005 | M | History | A slot's history keeps its newest 50 revisions, and older ones as they age: the newest of each minute for an hour, of each hour for a day, and of each day for a week. The board as it was before a big delete, a restore, or an import is kept a week. Each can be listed and restored. Restore updates every connected browser and can itself be restored. |
| S-006 | M | Mount path | The same build works at a host root (`/s/1`) and under a path a proxy strips (`https://dev.example.com/board/s/1`). No setting names the path, and the page requests nothing outside it. |
| S-007 | M | No cookies | No MVP response sets `Set-Cookie`. Preferences and the pass an access code buys live in `localStorage`. |
| S-008 | M | Optional access codes | With no access codes, every viewer can edit. With one or more, viewers still follow live, and scene, title, restore, import, and asset writes need a pass. A browser is issued a pass when a person enters one of the codes on the access page, and enters a code again when the pass has ended. Nobody is authenticated: a pass says that someone knew a code (D2-033). |
| S-009 | M | Display labels | A new browser receives `WordN` from the name file and the server counter, keeps it, and can rename it with title case. |
| S-010 | M | Presence list | The menu count equals current WebSocket connections on this slot. Activating it lists their labels. |
| S-011 | M | JSON round-trip | A scene exported to Excalidraw JSON and imported back restores the drawing, bumps the epoch, and writes a revision. |
| S-012 | M | Embedded image | An image on the canvas appears in the other open browsers on the slot, and survives process restart and a new browser load. |
| S-013 | M | Connection state | The UI shows connecting, live, saving, saved, and disconnected. Reconnect reconciles without a blind overwrite. |
| S-014 | M | Self-hosted runtime | With outbound network blocked, a loaded slot still renders the editor and previously saved scene. Fonts and assets are local. |
| S-015 | M | Ubuntu install | A `.deb` installs uv-pinned CPython and the app under `/opt/segl`. systemd runs it. nginx proxies TLS to it. |
| S-016 | M | Shared notice | Every slot's bar says whether this browser may edit. Without access codes, it says the workspace is shared and open. View-only clients show that edits are locked. The bar may hide the notice where it would need three lines. |
| S-017 | M | Dev container | The dev container runs the automated test suite, including the two-browser cases, under rootful Docker, rootless Docker, or rootless Podman. |
| S-018 | M | Internal networks | With `internal_networks` set, segl answers no request and no WebSocket handshake from an address outside those networks. Loopback is inside. With the list empty, segl answers every address. |
| S-019 | M | Updates | `segl update` installs a newer release from GitHub on an installed `.deb`, by hand or from a nightly timer that is off until the site turns it on. It installs only a release whose signature verifies against the keys the installed package ships. It can go through a proxy. It adds a new version's statements to the site's settings and nginx files and keeps every line the site wrote. It checks the settings and `nginx -t` before it starts the new version, and goes back to the previous version when a check fails. |
| S-020 | M | Clearing a slot | `segl slot clear N` empties a slot for good: its scene, its title, its history, its files, and the image files no other slot names. It says what goes, and asks for the number to be typed back unless `--yes` is given. On the package it stops segl's unit first and starts it after. Elsewhere it refuses while segl answers on its port. A browser open on the slot gets the empty board when it reconnects. |
| S-021 | M | Follow mode | Pressing another person's name in the list of who is here follows their view, on every slot (T18). The follower's canvas, or drawio's frame in Diagram mode, shows all of the area theirs shows, centred, whatever the two screens' sizes, and in Diagram mode their page of the diagram. A whiteboard shows the editor's own sign of the follow, and in Diagram mode the bar says `Following` and the name. The follow ends when the follower scrolls, zooms, or clicks on the canvas or in the frame, presses the name again or the sign's stop, or when either browser leaves. In Diagram mode each take of the pen starts every other browser following the holder, and giving the pen back ends that follow. Following never locks anyone. A viewer may follow and be followed. A follow the server refuses, because it would close a loop, ends at once, and the bar says why (T19). |
| S-022 | M | The update notice | A page open while segl is updated says so in the bar, `segl updated`, with a `Reload` button, on every slot (T19). The page never reloads by itself. A page older than T19's release cannot tell. |
| S-023 | M | The others' selections on the whiteboards | Each browser on a whiteboard outlines the elements each other person has selected, dashed, in that person's cursor color, as the pinned editor draws them (T20). An outline goes when its person selects something else or leaves. A browser that comes later sees the selections already made. More than 50 selected elements show as none. The outline is not part of the scene. |
| S-024 | M | Web pages on the whiteboards | On a whiteboard, the editor's Web Embed tool takes any `http` or `https` address but segl's own (D2-042), where the site's list does not limit them (S-025). Everyone on the slot sees a new page in its box, with no reload. The page has its own storage, its cookies, and its requests to its own server. An address segl shows no page for gets a notice in the box that says why. A pasted or a dropped link does what it did before. A link to a site the pinned editor embeds by itself becomes an embed, and any other does not. An element of the editor's type `iframe`, a box of HTML, is not shown. |
| S-025 | M | Permitted sites | With `embed_sites` set, a whiteboard shows web pages of those sites alone (D2-043). An entry is a host name, or `*.` and a name for every name under it. It has a port where that is not the usual one. A box whose site is not on the list says which entry is missing. The browser keeps the box on the list, also when the page sends its frame on to another site. With the list empty, a whiteboard shows a page of any site but segl's own. |
| S-026 | M | Light and dark | A person picks light or dark in the whiteboards' menu, or in drawio's Settings menu, beside Theme. The menu names the one to change to. The choice is theirs alone, in their browser, for all nine slots, and is there after a reload. A browser is light until its person picks, whatever the computer's own setting. In dark, nothing light shows while a slot or an editor loads. The bar looks the same in both. |
| S-027 | M | How a slot opens | The page asks for a slot's editor together with the slot's data, and shows the slot when it has both. An editor that comes late, for a slot the person has left, changes nothing. A browser keeps the page's scripts and styles, and drawio's files, and asks for none of them again until they change. It asks for drawio's own page each time. After an update, a slot never opens with an old script of drawio's beside a new one. A page left open across an update opens a diagram slot, or says to reload the page. |

## P1 — network objects on a canvas

Draft1's N-001 to N-005, built in T15 (D2-038). A record rides in its element's `customData` (`DATA-MODEL.md`, network objects).

| ID | Pri | Requirement | Acceptance |
|---|---|---|---|
| N-001 | M | Device library | segl's library, in the editor's library panel, holds 12 device kinds: router, switch, firewall, Wi-Fi AP, server, workstation, printer, VoIP phone, mobile, host, cloud (a provider's transport), and other. Other is a device of none of the other kinds. Draft1's "unknown device" is gone. |
| N-002 | M | Typed links | The library holds 5 link kinds, each a line style: cable, circuit, neighbor, relationship, and connector. A link's ends are the editor's bindings to devices, and stay on them as they move. segl's panel sets a link's kind. |
| N-003 | M | Object id and name | Each object has a random UUID the page makes when it is placed. It is not an element id. A copy gets a new one, and a cut and a paste keeps it. A device's name is its label. |
| N-004 | M | Existing, planned, to remove | segl's panel sets the state. Planned shows `P` and To remove shows `R`, at a device's top right and at the start of a link's label. Existing shows none. segl never sets a color. Every browser on the slot sees the state, and it is kept. |
| N-005 | M | Drawing and data apart | A record is the drawing's own. Deleting a shape deletes only the drawing: no inventory record exists for it to change. |

## P1 — Diagram mode on slots 8 and 9

Built in T17 for slot 9 (D2-039, D2-040), and on 2026-12-24 for slot 8. drawio's editor on slots 8 and 9, for formal diagrams and planning, beside the whiteboards on slots 1–7.

| ID | Pri | Requirement | Acceptance |
|---|---|---|---|
| D-001 | M | drawio on slots 8 and 9 | Slots 8 and 9 each show drawio's editor under the segl bar, which says `Diagram mode`, with drawio's shape sets, the Network and Cisco sets among them. Each has a diagram, a History, and a pen of its own. While someone holds the pen only the holder restores (T19). Import takes a `.drawio` file (D-007). drawio's own menu exports `.drawio`, PNG, and SVG. |
| D-002 | M | drawio from segl | segl serves drawio's pinned release, checked by its hash, from its own origin under the same mount, as released but for its two settings files. The page itself asks no other host for anything, sets no cookie, and registers no service worker. A diagram can name images and fonts on other sites, and each browser that shows it asks those sites for them. segl does not use drawio's name or logo for the mode. |
| D-003 | M | Co-editing | Two or more browsers change one diagram at the same time, and each sees the others' changes as they are made. What each draws remains in every browser and in the stored diagram. A browser whose diagram drifts loads the whole of it again, once no label is being typed and no press is held, and keeps its view, its page of the diagram, and its selection (T19). |
| D-004 | M | The pen | Anyone who may edit can take the pen, even from its holder. While someone holds it, only the holder changes the diagram, every other browser's drawio is read-only, and they watch it change. The pen is free again when the holder gives it back or leaves, or has done nothing with it for 10 minutes: no change to the diagram, no pointer move, no scroll or zoom, and no selection (T20). The holder's bar then says why, `Pen freed: you were idle`, until the pen next changes. A viewer never gets it. |
| D-005 | M | The diagram is kept | The diagram is saved as it changes, with history rows by the rules of S-005, and is there after the browsers close and after a restart. `segl slot clear` empties it. |
| D-006 | M | The others' selections | Each browser on a diagram slot outlines the shapes and links each other person has selected, in that person's cursor color, on the page of the diagram they are on (T19). An outline follows its shape, and goes when its person selects something else or leaves. A browser that comes later sees the selections already made. The outline is not part of the diagram. |
| D-007 | M | Import of a diagram | A person chooses a `.drawio` file with the bar's Import control, and confirms it with a second press. It replaces the diagram for everyone on the slot, bumps the epoch, and writes a revision. The diagram it replaces is kept in History, and can be restored. While someone holds the pen, only the holder imports. A file that is not drawio's is refused in words, and nothing changes. |
| D-008 | M | drawio's themes | drawio's Settings menu has Theme: Automatic, Classic, Simple, Minimal, Sketch, and Atlas. The choice is one person's, in their browser, for both diagram slots. A person who picks none has Classic, and Automatic is Classic too. People on different themes work on one diagram together. What a person draws takes the look of their theme, and everyone sees it so. In Sketch, that is a hand-drawn font and curved links. In Simple, it is curved links. In Minimal and Atlas, it is Classic's look. In every theme, only the holder of the pen changes the diagram while someone holds it. |

## Later — do not implement in P0

| ID | Requirement |
|---|---|
| L-001 | Named interfaces at a link's ends, where the data has them (draft1 N-006). Draft1's N-001 to N-005 are P1, above (T15). |
| L-002 | CSV, JSON, and TOML inventory import. Slot APIs never read that data. |
| L-003 | PostgreSQL repository implementation, when a deployment outgrows SQLite. |
| L-004 | Login with a bearer token in `localStorage`, and protected boards at `/{team}/{project}/{board-slug}`. |
| L-005 | Production container image as a second install method beside the `.deb`. |
| L-006 | Enterprise SSO, encryption-at-rest policy, and external adapters (Nautobot, NetBox, Checkmk). |

Draft1 W-005 (arbitrary board CRUD) and W-008 (authentication required before any access) are not MVP requirements. D2-005 and D2-009 replace them.
