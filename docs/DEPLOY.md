# Deployment

## Configuration

`/opt/segl/etc/segl.toml` on the server. `deploy/segl.toml.example` is that file as the `.deb` installs it, with a comment on each key. The package creates it with mode `0640`, owner `root`, group `segl`, and only when it is missing:

```toml
bind = "127.0.0.1:8888"
trusted_proxies = ["127.0.0.1", "::1"]
internal_networks = []
embed_sites = []
access_codes = []
access_secret = ""
access_pass_hours = 12
access_passes_after = ""
database = "/opt/segl/var/segl.sqlite"
assets_dir = "/opt/segl/var/assets"
display_names = "/opt/segl/etc/display-names.txt"
web_dir = "/opt/segl/app/web/dist"
max_asset_bytes = 10485760
max_scene_bytes = 52428800
history_limit = 50
history_interval_seconds = 1
head_flush_seconds = 0.2
update_url = "https://api.github.com/repos/robert-patrick-texas/segl"
update_proxy = ""
```

There is no base-path setting. segl serves at its root, and nginx strips the path it mounts segl under (`ARCHITECTURE.md`, mount and navigation).

`trusted_proxies` lists the addresses whose `X-Forwarded-For` and `X-Forwarded-Proto` headers segl believes. An entry is an IP address or a network such as `10.0.0.0/8`. Keep it to the nginx host. An empty list believes nobody. `*` is refused, because it would let any client choose the address segl records for it. That address is what `internal_networks`, the count of wrong access codes, and the display-name limit all go by.

`web_dir` is the folder that holds the built web application: `index.html`, Vite's `assets/`, the editor's `fonts/`, and the favicon. segl reads it once, when it starts, so a new build takes a restart. When the folder has no `index.html`, segl serves the API and no page, and says so on its first line of output. An `index.html` that is not a build of `web/` stops it with exit status 1.

`bind` is `host:port`. Write an IPv6 host in brackets, as in `[::1]:8888`. When the file `--config` names does not exist, segl starts with the defaults above.

segl checks the file when it starts. A key it does not know, such as a misspelled `access_codes` or the removed `base_path`, or a value it cannot use, stops it with exit status 2 and a message that names the key. The message never repeats a code or the secret. `edit_token`, the one static token of an earlier build, is such a key now: no release shipped with it, and the message points at `access_codes`. The sizes and `history_limit` are whole numbers, 1 or more. The two intervals are seconds above 0.

`max_scene_bytes` is the most the elements of one slot may come to, as JSON, and also the largest message the collaboration WebSocket takes. A longer message closes that connection, and an edit that would take a slot over is refused (`API.md`, WebSocket). It is the largest file an import takes too. An exported file holds its images as base64 text, a third larger than their bytes, and each image in it may be up to `max_asset_bytes`. The database holds each slot's head and its revisions, each revision compressed: up to `history_limit` + 91 of them, and 20 kept ones (`DATA-MODEL.md`, which revisions stay).

`head_flush_seconds` is how long after an edit segl writes the slot's head, and so how much a crash can lose. `history_interval_seconds` is the least time between two history rows of one slot while people draw (`DATA-MODEL.md`, flush rules). `history_limit` is how many of a slot's newest revisions stay whatever their age. Older ones thin out by the minute, the hour, and the day, for a week. segl also writes when the last browser leaves a slot and when it is stopped with SIGTERM, which is how systemd stops it.

`assets_dir` holds the bytes of the images on the canvases, one file to an image, each at most `max_asset_bytes`. segl makes the folder when it starts, and a folder it cannot write in stops it with exit status 1 and one line that names the folder. Nothing removes a file from it. Back up `database` and `assets_dir` together: a scene names its images by the files in that folder.

Without `--config`, segl runs with development defaults: the values above, except `database = "var/segl.sqlite"`, `assets_dir = "var/assets"`, `display_names = "deploy/display-names.txt"`, and `web_dir = "web/dist"`, relative to the working directory. Git ignores `var/`. Without `--config`, segl also reads `segl.toml` from the working directory when that file exists, so a local file, which git ignores too, can override any of them. With `--config`, only the named file is read. Tests point `database`, `assets_dir`, and `display_names` at temporary paths and may shorten the flush interval.

`display_names` is the word file new visitors are named from (`ARCHITECTURE.md`, display names): one word of 1–10 ASCII letters on a line, with blank lines and `#` comments skipped. segl reads it once, when it starts, so a changed file takes a restart. A file that is missing, has a line that is not such a word, or has no words stops segl with exit status 1 and one line that names the file, and the line number when a line is at fault.

`update_url` is the releases API that `segl update` asks, and `update_proxy` is the proxy it goes through, `""` for none (updates, below). `update_url` must be an `https://` address. `update_proxy` is `http://HOST:PORT`, and may carry a user name and a password, which no message repeats. The server itself uses neither.

After the settings, segl opens `database`, before it listens. It creates the file, and its folder, when they are missing, applies the migrations the file lacks, and adds the nine slots (`DATA-MODEL.md`). A database it cannot open, or one written by a newer segl, stops it with exit status 1 and one line that names the file.

### Access codes

The example file ships with `access_codes = []`: anyone who can open a slot can edit it. To limit editing, list one or more codes and set a secret (S-008, D2-033):

```toml
access_codes = ["maple river 42", "Night shift 1836"]
access_secret = "<what `openssl rand -base64 32` wrote>"
access_pass_hours = 12
```

Keep the file at mode `0640`, owner `root`, group `segl`, as the package made it, and restart segl.

- **A code** is a word or a phrase with at least 8 letters and digits, in ASCII, at most 256 characters as written. A person may type it in any case and with any spaces or punctuation: `Maple River 42`, `maple.river.42`, and `MAPLE-river 42` are one code. So two entries that differ only in that way are one code twice, and segl does not start. Give different groups different codes, and a group's access ends when its code is taken out of the list.
- **`access_secret`** signs the pass a code buys. It is at least 32 characters, and segl does not start with codes and no secret. It is never shown, logged, or sent. A new secret ends every pass.
- **`access_pass_hours`** is how long a pass lasts from the moment it was issued, after which the person enters a code again. It may be a fraction, and `0` is no limit. It is read when a pass is checked, so a restart with a shorter value shortens the passes already issued.
- **`access_passes_after`** is a time with its offset, such as `2026-11-12T15:00:00Z`, and `""` for none. A pass issued before it is refused. To end every pass issued so far while the codes still work, set it to the time now, which `date -u +%Y-%m-%dT%H:%M:%SZ` writes, and restart. A time more than five minutes ahead of the server's clock means that no pass lets a browser edit until then, and segl says so on a line of its output when it starts.

A value segl cannot use stops it with exit status 2: a list entry that is not text, a code that is too short, too long, or has a character outside ASCII, the same code twice, a secret shorter than 32 characters, codes without a secret, hours below 0, or a time without an offset. For a code, the message gives its place in the list, as in `access_codes entry 2 has fewer than 8 letters and digits`.

What people see: a browser without a pass watches live, and its bar says `Edits locked; code required.` with a link, `Enter access code`. The link opens the access page, `access` under segl's root, which has one field. A right code sends the person back to the slot as an editor, and the browser keeps the pass for that segl until it ends (`ARCHITECTURE.md`, edit gate). A wrong code is said in words. After five wrong codes in a row from one address, that address waits fifteen minutes, and the page says so. A second before a pass ends, the page stops taking edits: the tools go, and the bar says `Edits locked; access expired.` and offers the same link.

This is not a login, and it authenticates nobody. A code is shared by everyone who was given it, and segl does not know who entered it. It keeps honest people on an internal network from changing a board by mistake. Do not rely on it to keep a determined person out (`SECURITY.md`).

### Internal networks

`internal_networks` is empty in the example file: segl answers every address that reaches it. With one or more networks, it answers nobody outside them (S-018):

```toml
internal_networks = ["10.0.0.0/8", "192.168.4.0/24", "2001:db8::/32"]
```

An entry is an IPv4 or IPv6 network in CIDR form. One address, such as `203.0.113.9`, is a network of that address alone. An entry with host bits set, such as `10.0.0.1/8`, or one that is not a network at all, stops segl with exit status 2. A client outside the list gets `403` with `outside_network` for every page, every request, and the WebSocket. Loopback is always inside, so the host's own health check keeps working.

segl sees a client's own address only through a proxy it trusts. nginx sends the address in `X-Forwarded-For` (`deploy/nginx/segl-proxy.conf`), and segl believes that header only from an address in `trusted_proxies`. **A proxy that is missing from `trusted_proxies` makes every client look like the proxy.** If the proxy's address is inside `internal_networks`, or is loopback, as nginx on the same host is, then everyone it forwards is answered, whatever their own address. If it is outside, nobody is. With nginx on the same host and the shipped files, the defaults are right. With nginx on another host, list that host in `trusted_proxies`.

A firewall, or the `allow` and `deny` lines in `segl-board.conf`, can do the same job, and are the first place for it. `internal_networks` is a second check behind them.

## Process layout

| Path | Contents |
|---|---|
| `/opt/segl/python` | CPython installed by `uv python install` during package build, at the exact `runtime.python` in `versions.toml`. `.python-version` mirrors that pin. |
| `/opt/segl/venv` | Virtualenv created from `uv.lock` using that interpreter. It holds the `segl` package, which is the server's code. The package carries a copy of `versions.toml`, which `segl --version` reads. |
| `/opt/segl/app/web/dist` | The built web application. |
| `/opt/segl/share/nginx` | The files from `deploy/nginx/`. |
| `/opt/segl/share` | `segl.toml.example` and `display-names.txt`, the two files `/opt/segl/etc` starts from. `release-signers`, the keys a release may be signed with. |
| `/opt/segl/etc/segl.toml` | Site config. |
| `/opt/segl/etc/display-names.txt` | Copy of `deploy/display-names.txt`. Sites edit this copy. |
| `/opt/segl/var` | SQLite database, asset directory, writable by user `segl`. |
| `/opt/segl/update` | What `segl update` keeps: downloaded packages, and copies of the settings and the database. Root's alone. |
| `/usr/bin/segl` | A link to `/opt/segl/venv/bin/segl`, so that `sudo segl update` finds the command. |
| `/usr/lib/systemd/system/segl.service` | The unit, `deploy/systemd/segl.service`. |
| `/usr/lib/systemd/system/segl-update.service`, `segl-update.timer` | The nightly update, which the package leaves off. |
| `/usr/share/doc/segl` | `OPERATOR.md`, `LICENSE`, `NOTICE`, the copyright file, and the license texts of the bundled parts. |

The `.deb` creates system user `segl`, shell `nologin`, home `/opt/segl`. The unit runs as that user. The interpreter, the virtualenv, the web application, and `/opt/segl/etc` are owned by root and are not writable by `segl`. `/opt/segl/var` is mode `0750`, owner `segl`.

The unit, in part:

```ini
[Service]
ExecStart=/opt/segl/venv/bin/segl --config /opt/segl/etc/segl.toml
User=segl
Group=segl
Restart=on-failure
RestartPreventExitStatus=2
TimeoutStopSec=20
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/opt/segl/var
```

- `TimeoutStopSec` gives the process time to flush dirty heads on SIGTERM.
- `ProtectSystem=strict` makes the whole system read-only to segl. `ReadWritePaths` opens `/opt/segl/var` again. A site that moves `database` or `assets_dir` out of that folder must add the new folder there, with a drop-in (`systemctl edit segl`).
- `RestartPreventExitStatus=2`: exit status 2 is a setting segl cannot use. systemd does not start segl again, and `systemctl status segl` shows the line that names the key.
- The unit allows five starts in a minute. A sixth, by hand or not, is refused until `systemctl reset-failed segl`.

The package installs the unit disabled. `systemctl enable --now segl` starts it, now and at every boot.

## The package

`deploy/debian/` builds the `.deb`, in the form Sunstone builds its own (D2-034):

```bash
deploy/debian/build-deb.sh        # writes dist/segl_<version>_amd64.deb
deploy/debian/package-test.sh     # builds one of its own, installs it, and updates it: T-017, T-021
```

Both need Docker, git, and the host's `python3`, which reads the version. `DEVELOPMENT.md` (the package) says what each does and how long it takes.

The build runs in a clean `ubuntu:26.04` container (`deploy/debian/Containerfile`). Its inputs are pinned: uv and Node by image digest, nfpm by version, and everything else by the two lockfiles.

- uv installs the CPython of `.python-version` and checks its checksum.
- The virtualenv gets the packages `uv.lock` lists for segl, as wheels, each checked against its hash. No development tool is installed.
- The `segl` wheel is built there with hatchling. `uv.lock` holds hatchling and its own dependencies too, as the `build` dependency group in `pyproject.toml`, and the build checks their hashes.
- `npm ci --ignore-scripts` and `npm run build` make `web/dist` from `web/package-lock.json`. Node is not packaged.
- The web build fetches the source archive of drawio's release from GitHub. It checks the archive's `src/main/webapp`, drawio's built editor, by git's hash of that folder, which `versions.toml` holds (D2-039). The web files there, without `WEB-INF` and `META-INF`, go into `web/dist/drawio/` as released, but for drawio's two settings files, which are segl's (`web/drawio/`). That is 3,300 files and 128 MiB. The build keeps them in a docker volume, `segl-drawio-cache`, so the next build fetches nothing. segl runs none of drawio's server.
- nfpm writes the package (`deploy/debian/nfpm.yaml`), and lintian reads it. A lintian error fails the build. `deploy/debian/lintian-overrides` lists the findings that are meant, each with its reason.

What the package does on a machine:

- **Install.** It creates user `segl`, `/opt/segl/etc`, `/opt/segl/var`, and `/opt/segl/update`. It copies the two files into `/opt/segl/etc` when they are missing. It enables and starts nothing.
- **Upgrade.** It never replaces a file in `/opt/segl/etc`, and leaves `/opt/segl/var` as it is. Neither file in `/opt/segl/etc` is a dpkg conffile, so an upgrade never stops to ask about one. It adds the new version's settings to `segl.toml`, and merges what the new version changed in its nginx files into the site's copies (updates, below). It restarts segl if it was running.
- **Remove.** It stops the update timer and segl, and removes the program. The settings, the boards, and `/opt/segl/update` stay.
- **Purge.** It also removes `/opt/segl/etc` and `/opt/segl/update`. It keeps the boards in `/opt/segl/var`, and says so. User `segl` stays, so those files keep an owner.

The package depends on `systemd`, `libc6`, and `openssh-client`, whose `ssh-keygen` checks a release's signature. It suggests nginx, which may run on another host.

### License texts in the package

The package carries the license text of every part it bundles (`deploy/debian/copyright` says where):

- CPython's is in `/opt/segl/python`, and each Python package's is in its own `dist-info/licenses` folder. The build fails when one is missing.
- The web build is minified and keeps no license comments. The build lists the npm packages whose code is in it (`web/scripts/bundled-packages.ts`), and `web/scripts/collect-licenses.ts` copies each one's license text to `/usr/share/doc/segl/web-licenses/`. It also lists the packages whose code is inside Excalidraw's own files.
- The editor ships nine font families and no license text for any. `web/licenses/` keeps those texts, and the texts of the few npm packages that ship none, with the source of each (`web/licenses/README.md`). They go to `/usr/share/doc/segl/font-licenses/`.
- drawio's code is under the Apache License 2.0, and its web files carry no copy of it. segl ships the one in drawio's repository as `/usr/share/doc/segl/drawio-licenses/LICENSE`, and the license files the release carries beside it, at their paths: drawio's terms for its icon sets and stencils (no use in Atlassian products), the Creative Commons Attribution 4.0 license of its templates, and the GNU Lesser General Public License 2.1 of libavoid, which drawio compiles into its files. The owner chose on 2026-11-27 to ship libavoid with this notice (`web/licenses/README.md`, drawio).

The collector fails when a bundled package or a font has no license text. pytest runs it against the real build, so a new editor version that adds one fails the suite.

The LGPL 2.1 of libavoid is the one license in the package of the GNU family. All nine fonts in the package are under the SIL Open Font License or MIT. Eight are the editor's own files. The ninth is not: the editor ships Liberation Sans 1.05, which is under the GNU General Public License version 2 with a font exception, and segl ships Liberation Sans 2.1.5 in its place, under the Open Font License (`web/licenses/README.md`, the font segl replaces). No font in the package is under the GPL.

## nginx

`deploy/nginx/` holds the files a site includes. The examples mount segl at `/board/`, as in `https://dev.example.com/board/s/1`.

| File | Install as | Context | Contents |
|---|---|---|---|
| `segl-http.conf` | `/etc/nginx/conf.d/segl.conf` | `http` | The `segl` upstream (`127.0.0.1:8888`, with keepalive) and the `$segl_connection` WebSocket map. Changes nothing on its own. nginx keeps an idle connection to segl 60 seconds, its default, and segl keeps one 75, so nginx always closes it first: a `keepalive_timeout` set in this upstream must stay below 75 seconds. |
| `segl-proxy.conf` | `/etc/nginx/snippets/segl-proxy.conf` | `location` | Proxy settings: strip the location's prefix, forwarded headers, WebSocket upgrade, body limit, timeouts, and gzip. |
| `segl-board.conf` | `/etc/nginx/snippets/segl-board.conf` | `server` | The `/board` to `/board/` redirect, and `location ^~ /board/` including `segl-proxy.conf`. |
| `site-board.example.conf` | `/etc/nginx/sites-available/` | | A complete TLS site with segl at `/board/`. |
| `site-root.example.conf` | `/etc/nginx/sites-available/` | | A complete TLS site that gives segl a host name of its own. |

To add segl at `/board/` to an existing site (from a checkout, the same files are in `deploy/nginx/`):

```bash
sudo install -m 644 /opt/segl/share/nginx/segl-http.conf  /etc/nginx/conf.d/segl.conf
sudo install -m 644 /opt/segl/share/nginx/segl-proxy.conf /etc/nginx/snippets/segl-proxy.conf
sudo install -m 644 /opt/segl/share/nginx/segl-board.conf /etc/nginx/snippets/segl-board.conf
# then, inside the site's server { } block:  include snippets/segl-board.conf;
sudo nginx -t && sudo systemctl reload nginx
```

What the proxy settings do:

- `proxy_pass http://segl/;` has a trailing slash, which strips `/board`. Under `location /` it changes nothing.
- `Host $http_host` keeps the port, so segl's Origin check matches a site on a port other than 443.
- `X-Forwarded-For $remote_addr` replaces any value the client sent. segl believes it only from `trusted_proxies`, so a client cannot choose the address that `internal_networks`, the count of wrong access codes, and the display-name limit go by.
- `Upgrade` and `Connection $segl_connection` carry the WebSocket at `/collab`, and keep the upstream connection alive for everything else.
- `client_max_body_size 52m` sits above `max_scene_bytes` (50 MiB) and `max_asset_bytes` (10 MiB), so segl's own `payload_too_large` answers first. Raise it if you raise those.
- `proxy_read_timeout 120s` is well above segl's 20-second WebSocket ping.
- `gzip` covers CSS, JavaScript, JSON, and SVG. Ubuntu's `nginx.conf` turns gzip off.
- There is no `add_header`. One in a location would discard the server block's headers, HSTS included.
- The two site examples set the TLS versions and ciphers, turn session tickets off, and send HSTS, `nosniff`, a referrer policy, and a frame rule from the server block. They are a strong place to start, and the site's to keep or change: ports, TLS, and headers are nginx's, not segl's (`SECURITY.md`, hardening nginx).
- `segl-board.conf` has commented `allow`/`deny` and `auth_basic` lines for a site that wants to narrow who reaches the slots. Neither uses cookies.

To mount segl at another path, change `/board` in the three places in `segl-board.conf`. segl needs no change. TLS certificates are the site's. The examples include Ubuntu's `snippets/snakeoil.conf` as a placeholder.

T00 checked these files with nginx 1.28.3 on 2026-11-11. `nginx -t` passed for both site examples. A run in front of a stub backend showed the prefix stripped, the port kept in `Host`, a client-sent `X-Forwarded-For` replaced, the upgrade headers passed through, a 51 MiB body accepted and a 53 MiB body refused with 413, and the server block's HSTS header kept.

The test suite repeats the check against segl itself on every run (`tests/test_mount.py`, T02). It copies these files into a temporary folder laid out like `/etc/nginx`, and runs nginx there in front of a real segl process. The copies differ from the shipped files only in the upstream port, the listening ports, and a test certificate in place of snakeoil. The tests run `nginx -t` on each site example, then check the `/board` redirect, the health and config routes under `/board/` and at a host root, the path and client address segl sees, and that no response sets a cookie.

## Web pages on the whiteboards

A person can put a web page on a whiteboard, slots 1–7, with the editor's Web Embed tool (S-024). `embed_sites` says whose pages. It is empty in the example file: a whiteboard shows a page of any site but segl's own. With one or more entries, it shows pages of those sites alone (S-025):

```toml
embed_sites = ["*.gov", "*.mil", "wiki.example.com:8443"]
```

| An entry | What it takes |
|---|---|
| `wiki.example.com` | That name alone, on the usual port. An IPv4 address works the same way. |
| `*.gov` | Every name under gov, such as `www.example.gov` and `a.b.example.gov` |
| `*.example.com` | Every name under it, and not `example.com` itself. List both to have both. |
| `wiki.example.com:8443` | That port alone. `:*` is every port. |

An entry is a name, with no `https://` and no path. Where segl is on `https`, it takes `https` pages alone. Write a name with other letters in its `xn--` form. segl stops with exit status 2 on an entry that a browser would not take, such as an IPv6 address or a name with an underscore. Restart segl after a change. A page that is already open takes the new list when it is loaded again.

The list is the whole rule, so YouTube and the editor's other sites need an entry too. The entry is the name of the page in the box, which can differ from the link:

| A link to | Needs |
|---|---|
| YouTube | `www.youtube.com` |
| Vimeo | `player.vimeo.com` |
| Figma | `www.figma.com` |
| A file on Google Drive | `drive.google.com` |
| A form on Microsoft Forms | `forms.microsoft.com` |
| A post on Instagram | `www.instagram.com` |
| A post on X | `platform.twitter.com` |
| A post on Reddit | `embed.reddit.com` |
| GitHub Gist | `gist.github.com` |
| val.town | `www.val.town` |

A box whose site is not on the list says so, and names the entry that is missing: `No page shown; www.youtube.com is not a permitted site.` The box keeps its link, and shows the page once the site is on the list and the slot is loaded again. A pasted link to such a site stays text, and a dropped one does nothing.

segl also sends the list to the browser, as `frame-src` in a `Content-Security-Policy`. The browser then keeps the box on the list, and stops a page that sends its own frame on to another site. Two things follow:

- A sign-in page on another site needs an entry too, such as the site your wiki sends people to.
- A page inside a permitted page is that page's own matter, and loads from any site.

The list may be 3,000 characters long, about 100 names. nginx takes 4 KB of headers from segl by default, and answers `502` for every page with more. So segl stops with exit status 2 on a longer list.

Each person's browser loads the page, and a browser blocks some pages whatever segl does. The box is then empty, or holds the browser's own message. The browser's console, under F12, names the cause.

| What the person sees | Why | What helps |
|---|---|---|
| No page. The console says `Refused to display`, or names `frame-ancestors`. | The site sends `X-Frame-Options`, or a `Content-Security-Policy` whose `frame-ancestors` leaves segl out. | On a site you run, send `Content-Security-Policy: frame-ancestors 'self' https://dev.example.com` with segl's address, and no `X-Frame-Options`. |
| No page. The console says `Mixed Content`, or names `frame-src` and an `http://` address. | segl is on `https://`, and the page is on `http://`. | Serve the page over `https://`. |
| A sign-in page, or a page with nobody signed in | The browser keeps the site's login cookie from a frame on another site. | Give segl and the page names under one domain, such as `segl.example.com` and `wiki.example.com`, both on `https://`. |
| A button that asks first, such as Delete, does nothing | The frame lets no page open the browser's own question box. | Open the page in a tab of its own, with the link at the box's corner. |
| A post on X, Reddit, or GitHub Gist shows, and another page of that site does not | Each site makes a page of one post for a frame, and refuses to frame the rest. | Give the address of the post. |
| `No page shown; www.example.com is not a permitted site.` | `embed_sites` has entries, and none takes that name. | Add the name to the list and restart segl, if the site's pages belong on a whiteboard. |
| The browser's own message in place of a page. The console names `frame-src` and an `https://` address. | The page sent its frame on to a site that is not on the list. | Add the site that the console names. |
| `No page shown; this is segl’s own address.` | The address has segl's own host name and port. segl refuses it (`SECURITY.md`). | Give the other application, or segl, a host name of its own. |

## Updates

`segl update` installs a newer release on a server that runs the `.deb`. A person runs it, or a timer runs it once a night. The order of its steps follows Sunstone's updater, and its merge of settings follows texas2step's (D2-035).

```bash
segl update --check                         # is a newer release out? It changes nothing
sudo segl update                            # install the newest release, after asking
sudo segl update --yes                      # install it without asking
sudo segl update --version 0.2.0            # install that release, also an older one
sudo segl update --from /root/segl-0.2.0    # install the release whose files are in a folder
sudo segl update --proxy=http://proxy.example.com:3128/
```

`--check` asks for the newest release and compares it with the installed version. It reads the settings, so it needs root or membership of group `segl`. Its exit status says what it found:

| Exit status | Meaning |
|---|---|
| 0 | Up to date, or newer than the newest release |
| 100 | A newer release is out |
| 1 | It could not tell. The message says why |

Without a terminal and without `--yes`, `segl update` installs nothing.

### What an update does

1. It asks `update_url` for the newest release. Drafts and pre-releases are never offered.
2. It downloads three files to `/opt/segl/update/cache/<version>/`: `segl_<version>_amd64.deb`, `SHA256SUMS`, and `SHA256SUMS.sig`.
3. It checks the signature on `SHA256SUMS` against `/opt/segl/share/release-signers`, with `ssh-keygen -Y verify`. Then the package must match its line in `SHA256SUMS`. If either check fails, it stops. Nothing has changed.
4. It runs `nginx -t`, and asks apt whether it can install the package (`apt-get install --simulate`). If nginx fails its test as things are, or apt cannot install the package, such as when it needs another package that the server cannot fetch, it stops. Nothing has changed.
5. It makes sure it has a verified package of the installed version, to go back to. It downloads that release if the cache does not have it.
6. It stops segl, which writes every unsaved edit. Then it copies `/opt/segl/etc`, the three nginx files, and the database to `/opt/segl/update/backups/pre-update-<time>/`.
7. It installs the package with `apt-get install`. The package's `postinst` merges the new version's statements into the settings and the nginx files (below).
8. It runs the new version's `segl config merge --write`, which must find nothing left to merge. It runs the new version's `segl check`, and `nginx -t`.
9. It starts segl, and waits up to a minute for `/api/v1/version` to answer as the new version. It does not wait the minute out when systemd reports the unit failed, or has had to start it again twice with no answer.

If a step from 7 on fails, the update goes back. It installs the previous package again and puts back the settings and the nginx files, and it reloads nginx if an nginx file went back. It puts the database back only if step 9 started the new version: that version may have migrated the database, and an older segl does not open a database a newer one wrote. Then it starts the previous version and checks that it answers. The run ends with exit status 1 and says which step failed.

segl is down from step 6 to step 9. In the install test's container an update took 9 seconds, and segl gave no answer for 6 of them. A release that did not start was taken out again in 29 seconds, from its download to the previous version's answer. Browsers reconnect by themselves. A server that had segl stopped before the update is left stopped.

Only one update runs at a time. A second one stops with `another segl update is running`. `/opt/segl/update/last-update.json` records the last update: `updated`, `failed`, or `refused`, the two versions, the time, and the reason.

### What the merge does to the site's files

The package never replaces a file the site edits. `segl config merge --write` adds a new version's statements to those files and keeps every line the site wrote. The package's `postinst` runs it on every install and upgrade, also one done by hand with `apt install`. Without `--write` it only says what it would do.

- **`segl.toml`.** Each key the new version added goes in with its note, after the key that comes before it in the new example file. Every line already in the file stays as it is: the values, the order, and the site's own comments. A key the site commented out counts as there. The merged file must hold every value the old one held, or nothing is written.
- **The nginx files.** For each of `conf.d/segl.conf`, `snippets/segl-proxy.conf`, and `snippets/segl-board.conf` under `/etc/nginx`, the merge compares three files with `diff3`: the site's copy, the package's file as it was last merged, and the package's file now. What the release changed goes into the site's copy, and what the site changed stays. Then `nginx -t` must pass, and nginx is reloaded. The two site examples are never merged: a site's own server block is the site's.

If the site and the release changed the same lines of an nginx file, the merge changes no nginx file and exits with status 1. The same holds when `nginx -t` fails with the merged files: they go back as they were. Under `segl update` that is a failed step, and the update goes back to the previous version. After `apt install` by hand, the new version stays, with the site's nginx files as they were, and `sudo segl config merge` says which file to merge by hand.

The merge keeps a copy of each file it changes under `/opt/segl/update/backups/merge-<time>/`. It records the package's nginx files, as last merged, under `/opt/segl/update/merged/nginx/`. On a server without nginx it leaves `/etc/nginx` alone.

A key that a later version no longer knows is not handled by the merge today: no release has dropped one. segl still refuses a key it does not know, so a misspelled `access_codes` cannot be merged away.

### The nightly update

The package installs a timer, and leaves it off. A site turns it on:

```bash
sudo systemctl enable --now segl-update.timer
```

Each night the timer starts `segl update --auto` once, at a random moment from 21:00 to 03:00 in the server's own time zone. An update at night stops segl when few people draw, and the random moment keeps a group of servers from downloading in the same minute. A server that was off through those hours does not update when it boots. It waits for the next night.

`--auto` installs without asking, and has three rules of its own:

- It installs only a release newer than the installed one.
- It does not try again a release that failed to install last time. It waits for a newer one. So a bad release is not installed and taken out every night. `sudo segl update --version <version>` tries it by hand.
- It does not start without a verified package of the installed version to go back to.

```bash
systemctl list-timers segl-update.timer   # the next run and the last
journalctl -u segl-update                 # what each run did
systemctl --failed                        # a run that failed shows here
```

For other hours, run `sudo systemctl edit segl-update.timer` and set `OnCalendar=` (first empty, then the new time) and `RandomizedDelaySec=`. To turn the updates off again: `sudo systemctl disable --now segl-update.timer`.

### Behind a proxy, or a firewall that inspects TLS

`--proxy=http://HOST:PORT/` sends the requests through a proxy that takes `CONNECT`. `update_proxy` in `segl.toml` does the same for every run, the timer's too. Without either, `https_proxy` from the environment is used, which the timer does not have. A user name and password may be in the address (`http://user:password@proxy.example.com:3128`). They are never printed.

Certificates are checked against the system's CA store. A firewall that inspects HTTPS shows a certificate of its own, and `segl update` refuses it and says so. Install the firewall's CA once:

```bash
sudo cp organization-ca.crt /usr/local/share/ca-certificates/   # PEM, ending in .crt
sudo update-ca-certificates
```

There is no option to skip the certificate check. A CA that is trusted by mistake still cannot slip a release in: the package must carry a signature from a key in `release-signers`.

### Without access to GitHub

- **From files.** On a machine that reaches GitHub, download the release's three files into one folder. Copy the folder to the server, and run `sudo segl update --from <folder>`. The files are copied to root's own folder and checked there, as a download is.
- **From GitHub Enterprise or a mirror.** Set `update_url` to an address that answers `<update_url>/releases/latest` and `<update_url>/releases/tags/v<version>` in the shape of GitHub's API: `tag_name`, and `assets` with a `name` and a `browser_download_url` each. For GitHub Enterprise that is `https://HOST/api/v3/repos/OWNER/segl`. It must be an `https://` address.

### What the update keeps

`/opt/segl/update` is root's alone, mode `0700`: the settings in its backups hold the access codes, and nobody else may plant a package there.

| Path | Contents |
|---|---|
| `cache/<version>/` | The package, `SHA256SUMS`, and `SHA256SUMS.sig` of the installed version and of the one before it. |
| `backups/pre-update-<time>/` | What the last three updates saved: the settings, the nginx files, and the database. Only the newest keeps its copy of the database. |
| `backups/merge-<time>/` | The files the last three merges changed, as they were. |
| `merged/nginx/` | The package's nginx files as last merged into the site's. |
| `last-update.json` | The record of the last update. |

`apt remove` keeps the folder. `apt purge` removes it.

## Clearing a slot

`segl slot clear N` empties slots for good: the scene, the title, the whole history, and the slot's files, with the image files under `assets_dir` that no other slot names. Use it when a board was saved elsewhere, or holds images too heavy to keep. A clear cannot be undone. To get a slot back, restore a backup (`OPERATOR.md`, back up).

```bash
sudo segl slot clear 3             # one slot
sudo segl slot clear 3 5 --yes     # two, without the question
```

It says what goes: each slot's elements, revisions, and files, and the size of the image files only those slots name. Then it asks for each number to be typed back. `--yes` skips the question. Without a terminal and without `--yes`, it clears nothing.

A running segl holds each open slot's scene in memory and would write it back. So with the package's settings, the default `/opt/segl/etc/segl.toml`, and `segl.service` running, the command stops the unit, clears, starts the unit, and waits until segl answers. It says each step, and needs root for it. With another settings file, or with the unit stopped, it refuses while anything answers on segl's port, and leaves segl as it was.

The slot's epoch goes up, as after a restore. A browser that was open on the slot reconnects when segl is back and shows the empty board. It sends nothing of the old one.

Each clear is a line in the system log under `segl`, beside the unit's own lines: `journalctl -t segl`. The line has the counts, and nothing of the board.

## Dev container

`deploy/Containerfile` is based on Ubuntu 26.04 and installs uv, Node for the web build, nginx for the mount tests, and Chromium for the browser tests. It does not install the production `.deb` layout. Tests run with `uv sync` and `uv run` inside the container, using the project's pinned Python. Rootful Docker, rootless Docker, or rootless Podman can build and run it (D2-015). T01 created the file with uv alone, pinned by image digest, and its build runs `uv run pytest` as the image's unprivileged `ubuntu` account. T02 added nginx and openssl, and set `SEGL_REQUIRE_NGINX=1`, so the tests through nginx fail there instead of skipping. T04 added Node, at the version in `web/.node-version` and pinned by image digest, and the build now also runs `npm ci`, the web typecheck, Vitest, Prettier, and `vite build` before pytest. T11 added Chromium, from the pinned `@playwright/test`, with the system libraries Playwright lists for Ubuntu 26.04. The image's command is now `scripts/testplan.py`: `docker run --rm --init segl-dev` runs pytest and the browser tests and prints one line for each row of `TEST-PLAN.md`. It passed under rootful Docker and under rootless Docker. Podman was not tried. The host tools are in `DEVELOPMENT.md`.

## Production container

Not part of the MVP. After the gate, L-005 adds an image that runs the same `/opt/segl` layout. Do not add it in T12.

## Operator notes

[`deploy/OPERATOR.md`](../deploy/OPERATOR.md) is the short form of this page for the person who installs segl. The package installs it as `/usr/share/doc/segl/OPERATOR.md`. It covers: install the `.deb` and start the unit, install the nginx files and add the include line, leave `access_codes` empty or set codes with `access_secret`, end every pass with `access_passes_after`, set `internal_networks` where the site wants the second check, replace `display-names.txt`, back up, update with `segl update` or the nightly timer, clear a slot with `segl slot clear`, and remove. It says that the access page is not a login, that slots are shared, and that protected inventory is not available on them.

The install test runs the nginx commands of those notes as they are written, and pytest holds the two to each other (`tests/test_package.py`).
