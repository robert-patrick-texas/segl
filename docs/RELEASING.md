# Releasing

`versions.toml` at the repository root is the only list of versions. It holds the application version, the exact Python version, the Node version used to build the frontend, and the direct dependency versions. Lockfiles hold the transitive closure. Application code that displays or checks a version reads `versions.toml`. `.python-version`, `pyproject.toml`, `web/.node-version`, `web/package.json`, and the inline metadata of `tools/md2html/md2html.py` mirror the matching entries. A change that adds or upgrades a direct dependency updates `versions.toml` in the same change.

`0.0.0` means unpublished. Do not publish it.

## Policy

segl releases the way vakr and Sunstone do:

- Every component but Excalidraw moves to its newest stable release: Python (patch or minor, from what `uv python list` offers), each direct Python and web dependency, the packages under Excalidraw that `[web.overrides]` names, Node's newest LTS release, the GitHub Actions the workflows pin, the images and the Go tool the container files in `deploy/` pin, and drawio's release, which Diagram mode serves. A release's age is never a reason to wait. One published an hour ago counts.
- Excalidraw moves to the newest build that npm's `next` tag names, such as `0.18.0-6917251` (D2-025). `upgrade` tries it before each release. A newer build never stops a release: it waits for the next release's `upgrade`.
- Pre-releases (`a`, `b`, `rc`, `dev`, and SemVer suffixes such as `-beta.1`) never count as the newest release, but for Excalidraw's builds.
- A component is held back only after its newest release fails the tests and the fix is not a straightforward correction in this repository. The hold is a `[held.<name>]` entry in `versions.toml` (the version kept, the version skipped, the reason, the date) and an Additional Notes bullet in the release notes. Other components still move.
- A hold lasts until the component publishes a release newer than the one that failed. Then it is tried again.
- Currency is checked again when a release is published, not only when it was prepared.

When Excalidraw publishes a stable release newer than 0.18.1, `check` says so. The maintainer then chooses. To stay with the builds, put the new version in `EXCALIDRAW_STABLE` in `scripts/release_components.py`. Going back to stable releases is a change of code, with its tests and documents. Take Excalidraw's rules out of `scripts/release_components.py`, `scripts/release.py`, and the tests in `tests/`: each of these files names `EXCALIDRAW`. `upgrade` then moves the pin to the stable release.

## Commands

```bash
python3 scripts/release.py check          # each component beside its newest release; changes nothing
python3 scripts/release.py check --gate   # exit 1 unless every component but Excalidraw is current or held
python3 scripts/release.py upgrade        # move components, test what each can break, hold failures
python3 scripts/release.py notes          # print the release-note body
python3 scripts/release.py cut            # gate and suite, then the version bump and changelog section
python3 scripts/release.py publish        # preflight, tag, and GitHub Release
```

The script needs only the host's `python3` (3.11 or newer). It runs `uv`, `gh`, `git`, `cloc`, `ssh-keygen`, `npm`, and `docker`, with the Node of `web/.node-version` first on `PATH`.

- `check` lists every pinned component beside its newest release:
  - Python, from `uv python list`.
  - Each direct Python dependency in `versions.toml`, from PyPI. A release whose files are all yanked does not count.
  - Node's newest LTS release from nodejs.org, and each direct web dependency from npm, once `runtime.node` and the `[web.*]` tables are filled.
  - Excalidraw, from npm's `next` tag. The pin is current when it is the version that tag names. The script does not compare the two by number: by number a build is older than 0.18.1, and two builds have no order. `upgrade` moves it with the whole suite. A hold covers the one build that failed, and `upgrade` tries the next build the tag names. A second line comes when npm's `latest` tag names a stable release newer than 0.18.1, or when that lookup fails.
  - Each action the workflows in `.github/workflows/` pin, from `gh api`. A tag pin such as `actions/checkout@v7` is current while 7.y.z is the newest series. A commit pin is compared by the version in its trailing comment (`# v10.3.3`). A branch pin, or a commit pin without that comment, cannot be checked.
  - Each image a container file under `deploy/` pins by digest (`FROM name:tag@sha256:...`), by the version its tag starts with: uv's from PyPI, Go's from go.dev. Node's image carries `runtime.node` and is not listed on its own. An image named by tag alone, as the base `ubuntu:26.04` is, is not a pin. An image with no source in `IMAGE_RELEASES` (`scripts/release_components.py`), or a tag that does not start with a version, cannot be checked. A new build of the same tag is not a release, and is not reported.
  - Each Go tool a container file builds at an exact version (`go install github.com/...@vX.Y.Z`), nfpm among them, from its GitHub releases. A module that is not on GitHub cannot be checked.
  - drawio, `[drawio]` in `versions.toml`, from `jgraph/drawio`'s GitHub releases, without the tag's `v`. `upgrade` moves it with the whole suite, and writes git's hash of `src/main/webapp` at the new tag beside its version, as GitHub reports it. The web build checks the web files by that hash (D2-039). A tag with no `src/main/webapp` cannot be moved to. drawio may release several times in a week.
- `check --gate` exits 1 when a component has a newer release and no hold, when a component could not be checked, or when a hold is stale because a release newer than the skipped one exists. Excalidraw's builds never fail it: neither a newer build nor a failed lookup of the `next` tag. No answer from that tag could fail the gate, so a missing answer does not. The gate's last line then says `but for Excalidraw's build`. `upgrade` still exits 1 when that lookup fails. A pin of Excalidraw that is not an exact version fails the gate, as any other does.
- `upgrade` moves every outdated component and holds the one that fails. It does not run the whole suite for each:
  - The components that can break anything move together, and the suite runs once. A pass keeps them all. That is the usual case, and it costs one run.
  - When that run fails, `upgrade` restores the files and runs the suite on the tree as it stands. If that fails too, the tree is at fault: it changes nothing and exits 1. If it passes, it moves each of those components alone and runs the suite for each. One component alone is not run again: it is held with the failure already seen. The tree as it stands is not run again either when it is known to be good: the whole suite passed on it here, or CI passed on a commit with the same files (`DEVELOPMENT.md`, the suite in one command). A failed row of the test plan needs that run all the same. A test that a row names may skip on this host and not in CI. When the row fails before any move too, no component is held for it.
  - Each run also refreshes both lock files: `uv lock --upgrade`, and `npm update` in `web/`. The direct pins are exact, so only the packages below them move, each inside its range. The refresh goes into the suite's one run, with the components that can break anything. It runs when no component is behind too. When it changes neither lock file and no component is behind, nothing runs. The refresh also moves the packages of the `build` group, which only the package build uses. The install test runs only when a container file changed, so CI's package job, which `publish` requires, is their first test.
  - When the run with the refresh fails, `upgrade` puts the lock files back. Then it goes on as above, without the refresh: the tree as it stands, then each component alone. One component that failed beside the refresh runs alone too. The refresh is never held: the next `upgrade` tries it again. When a refresh command fails, `upgrade` puts the lock files back, brings the environments back to them, says so, and goes on.
  - A tool that can only break its own check gets that check, which takes seconds: ruff (`ruff check`, `ruff format --check`), ty (`ty check`), pytest, httpx2, and md2html's two packages (`pytest`), Prettier (`format:check`), and TypeScript and the `@types` packages (`check`). These tools move first, each checked once with its move. When the check fails, it runs on the tree as it was too, unless that tree is known to be good, and a tool whose check fails there as well is not held. The suite's one run for the other components then covers their moves too, and the pass it records is of the tree `upgrade` leaves, so `cut` has nothing to run again.
  - A GitHub Action is moved without a run. Nothing on the machine runs it, and CI on the push is its test.
  - An image or a Go tool moves with the components that can break anything, and so does Node. When a move changes a container file, the install test (`deploy/debian/package-test.sh`) runs with the suite, since the suite builds no image: the install test builds the package's builder image. So does the run before any move, and a tree known to be good gets the install test alone, since the suite it passed builds no image either. The move writes the new tag with the digest it points at now, from `docker buildx imagetools inspect`, in every container file that pins it, and keeps the tag's variant (`-trixie-slim`). A tag the registry does not have yet cannot be moved, nor a Go tool's new major version, whose module path changes: move that one by hand.
  - Everything else gets the whole suite, Vitest among it: `vite.config.ts` takes its `defineConfig` from Vitest, so the build does too.
- A move that fails is undone, and `upgrade` records `[held.<name>]` with `version`, `skipped`, `reason` (the first failing test, or the check that failed), and `since`. It updates `versions.toml` and the mirrors, including md2html's inline metadata for a `[python.docs]` package and the commit and comment of a commit-pinned action. When the Python minor moves, `requires-python` and the ruff and ty targets move with it. When Node moves, its image lines in the container files move with it, with the new tag's digest. A hold is removed when its component moves or is current again. It leaves the changes uncommitted, and it exits 1 when a component could not be checked. A stop (Ctrl+C, or SIGTERM) puts back every file `upgrade` changed. The environments stay as the stop left them, and the next run of the suite brings them back to the pins.
- The suite is what CI runs, in four stages (`scripts/suite.py`): `uv sync` and `npm install` in `web/`, which bring both environments to the pins; then side by side `uv run ruff check .`, `uv run ruff format --check .`, `uv run ty check`, and `check`, `test`, `format:check`, and `build` in `web/`; then `uv run pytest` and the browser tests, through `scripts/e2e.py`, which runs them in as many groups at once as the machine has room for (`DEVELOPMENT.md`, the browser tests in groups). Last, `scripts/testplan.py` judges the test plan's rows from the reports of those two, as CI does. The suite keeps its pass against the tree that `uv sync` and `npm install` leave: each writes its lock file when that file is behind its pins. A change to any other file after the suite chose its commands keeps no pass. pytest starts beside the browser tests only when the machine has room for it, and after them otherwise. pytest comes after `npm install` because it holds the web lockfile to `versions.toml`, and after the build because it compares its stand-in for the build with the real one. The browser tests need a browser of the pinned `@playwright/test` version (`DEVELOPMENT.md`, browsers for the tests). Before the browser tests the suite fetches that browser into the user's cache (`playwright install chromium`), so a move of `@playwright/test` gets the new version's build. With `PW_WS_ENDPOINT` set, the suite fetches nothing: start the browser server at the new version before `upgrade`, or the move fails the suite and is held. The browser tests run in the dev container, built from the tree with its own browser, since other containers on a host start and stop meanwhile; then the suite fetches no browser. `SEGL_E2E_CONTAINER=0` runs them on the host (`DEVELOPMENT.md`, the browser tests in the dev container).
- `notes` prints the notes for `Unreleased`, or for the current version's section when `Unreleased` is empty after a cut. Each hold adds an Additional Notes bullet.
- `cut` requires a summary of one to three sentences, at least one bullet, `check --gate`, and the suite. It runs the suite only for what changed since a tree known to be good (`scripts/suite.py --changed`): after CI passed on a clean `HEAD`, that is nothing. With no such tree it runs all of it. Then it writes the new application version into `versions.toml` and `pyproject.toml`, runs `uv lock`, turns `Unreleased` into `## <version> — <date>`, and opens a fresh `Unreleased`. Then it runs what covers those four files: `uv sync`, ruff, ty, all of pytest, the documentation site's check, and the browser test that reads the version. It leaves those files unchanged when a check fails, and puts them back when the last one fails. Commit and push the result, and CI runs all of the suite on it, which `publish` requires.
- `publish` runs a preflight and stops at the first failure. The tree must be clean, `HEAD` must be on `main`, `CHANGELOG.md` must have the version's section, the version must not be `0.0.0`, tag `v<version>` must exist neither locally nor on `origin`, every GitHub check run for `HEAD` must have passed, and `check --gate` must pass now. `deploy/release-signers` must list a key, and the release key must be where `publish` looks for it (the release key, below). Last, the package must build and install. `publish` downloads the package that CI's `package` job built, installed, and tested for `HEAD` (the `segl-deb` artifact, kept seven days), and builds `dist/segl_<version>_amd64.deb` itself with `deploy/debian/build-deb.sh`, in about a minute. The build repeats, so the two are the same bytes, and then CI's install test stands for this package. When they differ, `deploy/debian/package-test.sh` installs the one built here. When CI's package cannot be had, the package built here is installed in the same way. `package-test.sh` is always given that file: given none, it would build one in a folder of its own, and `dist/` would not have it. That test boots a container with systemd, installs the package there, and updates it with `segl update` (`TEST-PLAN.md` T-017 and T-021), which needs Docker, `ssh-keygen`, and `openssl`. Both run in containers: nothing is installed on the host, and a segl installed there under `/opt/segl` is not touched. Then `publish` writes `dist/SHA256SUMS` for that package, signs it with the release key, which asks for the key's passphrase, and checks the signature against `deploy/release-signers` as a server will. A signature that does not verify stops it, with nothing tagged. Then the newest earlier release on GitHub must update to this one, as a server would: `deploy/debian/real-update-test.sh <earlier tag> dist` installs that release from GitHub in a container that boots systemd, sets it up as its `deploy/OPERATOR.md` says, with a board and edits of the site's own, and runs its own `segl update --from` on the signed files in `dist/`. The board, the site's lines, nginx, and the unit must come through. A failure stops `publish` with nothing tagged. A first release has no earlier one, and the check is skipped. It takes about 35 seconds. CI cannot run it: only the release key signs what a release takes. Then it tags `v<version>`, pushes the tag, and runs `gh release create v<version> --verify-tag` with the notes and three files: that `.deb`, `SHA256SUMS`, and `SHA256SUMS.sig`. It attaches no other file from `dist/`. When the push of the tag fails, `publish` says that the tag is left here, prints the command that removes it, and exits 1. When `gh release create` fails, the tag is already on `origin`. `publish` then asks GitHub what is there, says what is left behind, and prints the commands that remove it. It removes nothing itself, and exits 1. Then it checks the release as a person gets it: tag `v<version>` on `origin` is `HEAD`, `releases/latest` is this tag, GitHub's SHA-256 of each file is that of the file in `dist/`, and the notes GitHub serves are the notes sent. Last, the same update check runs from GitHub, as a server takes the release: `real-update-test.sh <earlier tag>` has the earlier release ask GitHub, download, verify, and install this one, then run `--check` and the nightly timer, in about 40 seconds. The release is out by then, so each check after it runs, even when one before it failed. The last line counts them: `done: v<version> is published, and every check passed`, or how many failed, and then `publish` exits 1. It uploads to PyPI, with `uv build` and `uv publish`, only when `publish.pypi` is true.
- `publish` writes all it prints to `dist/publish-<version>.log` as well. Each run adds to the log, under a line with the version, the time, and `HEAD`, so a failed run stays beside the next. The passphrase prompt is `ssh-keygen`'s own and is not in the log. A run whose last line says every check passed needs no review.
- The long steps say what they are doing (`scripts/release_progress.py`). `cut` and `upgrade` name each command of the suite as it starts, and say `done`, `failed`, or `stopped` with its time. Each of its lines starts with the command's short name, such as `pytest:`, since commands run side by side. `publish` says each step of the install test as it comes: the build's `==>` lines, the test's `==` sections, and a failed check. Each line starts with the time so far, as minutes and seconds. A command that has said nothing for 30 seconds gets a `still running` line with the last line of its output. A wait for a busy machine is said as well. A command that fails still shows the last 15 lines of its output.

With no CI package, the build and the install test are two commands, and each counts its time from its own start. The times below are from the install test of 2026-11-26, which built its package first:

```text
ok   the release key is there: /home/you/.config/segl-release/release_ed25519
     the package builds and installs: no passed CI run for HEAD was found; building it, then running `deploy/debian/package-test.sh` on it
    0:01  ==> installing Python 3.15.2
    0:26  ==> lintian
    0:11  == install
    2:31  systemd-test: all 231 checks passed
ok   the package builds and installs: dist/segl_<version>_amd64.deb passed the install test
```

Before `1.0.0`, a release that contains New or Changed increments the minor number. A release that contains only Fixed increments the patch number.

Publish destinations are `[publish]` in `versions.toml`. GitHub Releases are enabled, to `publish.github_repo`. PyPI is off until there is a build worth demonstrating. A container registry waits for L-005. The script reads credentials from the environment (`GH_TOKEN` or an authenticated `gh`, and a PyPI token only after that destination is enabled). It does not store tokens in the repository.

## The release key

A server installs a release only when `SHA256SUMS` carries a signature from a key its installed package lists (`DEPLOY.md`, updates). So every release is signed, and the key outlives any one release.

- **The private half** is on the maintainer's development host, at `~/.config/segl-release/release_ed25519`, beside the release keys of vakr and Sunstone. It has a passphrase. It is never in the repository, in CI, or on GitHub. `SEGL_RELEASE_KEY` names another path.
- **The public half** is a line in `deploy/release-signers`, in ssh-keygen's allowed-signers form. The package installs that file as `/opt/segl/share/release-signers`. The principal and the namespace are both `segl-release`.

To make the key, once:

```bash
mkdir -p ~/.config/segl-release && chmod 700 ~/.config/segl-release
ssh-keygen -t ed25519 -C segl-release -f ~/.config/segl-release/release_ed25519
printf 'segl-release namespaces="segl-release" %s\n' \
    "$(cut -d' ' -f1,2 ~/.config/segl-release/release_ed25519.pub)" >>deploy/release-signers
ssh-keygen -lf ~/.config/segl-release/release_ed25519.pub   # the fingerprint, for the file's comment
```

Commit `deploy/release-signers` with the key's date and fingerprint in a comment. Keep a copy of the private key somewhere safe: a server that runs a release signed with it installs no release signed with another.

The file lists the key made on 2026-11-13. Its fingerprint is `SHA256:xdTzuCf5YQcG6uJe65s3QYZVQdqf3Np1PbFoS5u+kvo` (ED25519). A file with no key stops `publish` at `deploy/release-signers lists a key`, and a package built from such a tree refuses every update.

To change the key, add the new one to `deploy/release-signers` and publish that release signed with the old key. Servers that install it trust both. Sign later releases with the new key, and take the old key out in a release after that. A server that skipped the release with both keys must be upgraded by hand, with `apt install`.

The install test does not use the release key. It makes a throwaway key, and its test releases trust that one (`deploy/debian/package-test.sh`).

## Release note shape

The summary is one to three sentences. Then only the headings that have bullets, in this order: New, Changed, Fixed, Additional Notes. After those headings, two tables, each under a heading of its own. Lines of code comes first: segl's own lines by language, with a statement that they are this project's and do not count the dependencies (lines of code, below). Versions is the second table: the application, runtimes, drawio, and direct dependencies from `versions.toml`. Transitive dependencies, when a lockfile exists, follow it inside a collapsed details block.

```markdown
## 0.1.0 — 2026-11-11

Two or three sentences on what this release is for.

### New

- A user-visible addition.

### Additional Notes

- Kept example-package at 1.2.3. Version 1.3.0 failed tests/test_scene.py. Deferred to a later release of that package.

### Lines of code

| Language | Files | Code | Comments | Product | Tests | Tooling |
|---|--:|--:|--:|--:|--:|--:|
| Python | 98 | 20,488 | 5,026 | 3,766 | 14,590 | 2,132 |
| TypeScript | 93 | 11,059 | 3,162 | 3,003 | 7,609 | 447 |
| **All** | **191** | **31,547** | **8,188** | **6,769** | **22,199** | **2,579** |

These lines of code are segl's own. They do not count the dependencies listed below. Counted by cloc 2.06 in the files git tracks. Product is what the package installs and runs. Tests check it. Tooling builds and releases it. Lock files, word lists, and the license texts of other projects are left out. The documentation is another 4,041 lines of Markdown in 48 files.

### Versions

| Item | Version |
|---|---|
| Python | 3.15.2 |
| segl | 0.1.0 |
| fastapi | 0.115.6 |

<details>
<summary>Python sub-dependencies (40)</summary>

| Package | Version |
|---|---|
| starlette | 0.41.0 |

</details>
```

A Fixed-only release omits New, Changed, and Additional Notes. A release with no held packages omits Additional Notes unless some other note belongs there.

## Lines of code

The table counts segl's own work: the files git tracks, which is the work covered by `LICENSE`. No dependency is counted. Those are named in the Versions table and the blocks under it, and the sentence under the lines-of-code table says so. `scripts/release_lines.py` makes the table, in the shape hirdir's release notes have.

```bash
cloc --vcs=git --by-file --json --quiet .
```

- **A row for each language**, with its files, its code lines, and its comment lines. Python and TypeScript come first, and the others follow by code lines.
- **Three columns split the code lines by path.**
  - Product is what the package installs and runs: `src/`, `web/src/`, and the deploy files a server gets.
  - Tests is `tests/`, the browser tests, every `test_*` and `*.test.*` file, and the install test's files in `deploy/debian/`.
  - Tooling is `scripts/`, `tools/`, the CI files, the web package's settings and build scripts, and what builds the package and the dev container.
- **Left out:** `uv.lock` and `package-lock.json`, plain text (the word lists), and the license texts of other projects in `web/licenses/`. Whatever git does not track is not counted at all: `node_modules`, virtualenvs, build output, and the generated documentation site.
- **Markdown is the documentation.** It has no row. The last sentence under the table gives its lines and files.

A new file in `deploy/debian/` needs a column by name, in `scripts/release_lines.py`: a test fails until it has one. `cloc` is installed on the development host (`DEVELOPMENT.md`).

## Changelog and journal

`CHANGELOG.md` is the running summary. Add a bullet when source or documents change in a way a contributor or operator needs to know. `journal/YYYY-MM-DD-short-title.md` is the narrative: why a choice was made, what failed, what to remember. A task does not require a journal entry. A surprising outcome does.

## GitHub Actions

`.github/workflows/ci.yml` runs ruff, ty, and pytest (T01), and the web typecheck, Vitest, Prettier, the build, and the browser tests (T04). Its `testplan` job then judges the test plan's rows from the reports of pytest and the browser tests. `publish` requires those checks to pass for the release commit. CI does not publish.
