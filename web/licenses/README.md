# License texts segl keeps

The web build bundles npm packages and carries the editor's fonts. Whoever passes the build on must pass their license texts on too. Most npm packages ship their own text, and `web/scripts/collect-licenses.ts` copies it. This folder holds the texts for what ships none.

`collect-licenses.ts` fails when a bundled package or a font has no text, and when a text in `packages/` or `fonts/` is for nothing in the build. pytest runs it against the real build (`tests/test_package.py`), and the package build runs it (`deploy/debian/build.sh`). The `.deb` installs the result under `/usr/share/doc/segl/`.

Each text is copied as its source has it. Fetched on 2026-11-13.

## Packages

These npm packages have no license file in their npm files. Each names MIT in its `package.json`.

| Package | File | Source of the text |
|---|---|---|
| each `@radix-ui/` package with no file of its own | `packages/radix-ui.txt` | `LICENSE` in <https://github.com/radix-ui/primitives> |

Some packages come inside another one's files. `@excalidraw/common` holds `tinycolor2`, for one. The web build sees the outer package alone. So `collect-licenses.ts` reads the inner names and versions from the source maps in the outer package's `dist/dev`, and copies each inner package's text too. It takes the text from the copy npm installed. That copy is of another version when `versions.toml` overrides it, as it does for `nanoid`. An override does not change the code inside.

`@excalidraw/fractional-indexing` names CC0-1.0 in its `package.json`, and its license file is Excalidraw's MIT text. segl copies that file. CC0 asks for no notice.

## Code compiled into Excalidraw

Excalidraw's font code makes a font smaller for an export. It holds a file from one project and WebAssembly from two more. Its own sources name them, and npm installs none of them. Their texts are in `compiled/`, and `COMPILED_IN` in `collect-licenses.ts` lists them. Fetched on 2026-12-25.

| Project | License | File in `compiled/` | Source of the text |
|---|---|---|---|
| `subset-font` 2.3.0 | BSD-3-Clause | `subset-font/LICENSE` | `LICENSE` in <https://github.com/papandreou/subset-font>, at the commit that Excalidraw's source names |
| `harfbuzzjs` 0.3.6 | MIT | `harfbuzzjs/LICENSE` | `LICENSE` in its npm files. It still names two files under Apache-2.0, which 0.3.6 no longer has. |
| HarfBuzz, in `harfbuzzjs` | MIT-Modern-Variant | `harfbuzzjs/COPYING-harfbuzz` | `COPYING` in <https://github.com/harfbuzz/harfbuzz>, at the commit that `harfbuzzjs` 0.3.6 names |
| `fonteditor-core` 2.4.0 | MIT | `fonteditor-core/LICENSE` | `LICENSE` in its npm files |
| woff2-wasm, in `fonteditor-core` | MIT | `fonteditor-core/LICENSE-woff2wasm` | `LICENSE` in <https://github.com/alimilhim/woff2-wasm> |
| WOFF2, in `fonteditor-core` | MIT | `fonteditor-core/LICENSE-woff2` | `LICENSE` in <https://github.com/google/woff2> |
| Brotli, in `fonteditor-core` | MIT | `fonteditor-core/LICENSE-brotli` | `LICENSE` in <https://github.com/google/brotli> |
| Emscripten, in both | MIT or NCSA | `LICENSE-emscripten` | `LICENSE` in <https://github.com/emscripten-core/emscripten>, at tag 1.38.48 |
| musl, in both | MIT | `COPYING-musl` | `system/lib/libc/musl/COPYRIGHT` there, and at tag 3.1.16 for `harfbuzzjs` |
| libc++ and libc++abi, in `fonteditor-core` | MIT or NCSA | `fonteditor-core/LICENSE-libcxx`, `fonteditor-core/LICENSE-libcxxabi` | `LICENSE.TXT` in `system/lib/libcxx` and `system/lib/libcxxabi` there |

The Readme in `woff2src/` of `fonteditor-core`'s repository says to build with Emscripten 1.38.48. The build file of `harfbuzzjs` 0.3.6 names 3.1.16, where Emscripten's own license is the same. Where a project offers a choice, segl takes MIT.

A Vitest test holds the three projects to the notices in the pinned build's sources, and `harfbuzzjs` and `fonteditor-core` to the versions there. Those sources do not name what is compiled into the two. So look again when a version or `subset-font`'s commit changes.

## Fonts

`@excalidraw/excalidraw` ships nine font families in `dist/prod/fonts` and no license text for any. The license of each was read from the font file segl ships (its `name` table) and checked against the font's own project.

| Font | License | Files | Source of the text |
|---|---|---|---|
| Assistant | OFL-1.1 | `fonts/Assistant/OFL.txt` | `ofl/assistant/OFL.txt` in <https://github.com/google/fonts> |
| Cascadia | OFL-1.1 | `fonts/Cascadia/LICENSE` | `LICENSE` in <https://github.com/microsoft/cascadia-code> |
| ComicShanns | MIT | `fonts/ComicShanns/LICENSE` | The copyright record of the shipped font file, which holds the whole text |
| Excalifont | OFL-1.1 | `fonts/Excalifont/OFL.txt` | The font's copyright, trademark, and license records, as Excalidraw's `packages/excalidraw/fonts/Excalifont/index.ts` lists them. The shipped file has the copyright record and no license record. |
| Liberation | OFL-1.1 | `fonts/Liberation/OFL.txt` | `LICENSE` in `liberation-fonts-ttf-2.1.5.tar.gz`, the same text as `LICENSE` in <https://github.com/liberationfonts/liberation-fonts>. This is the license of the file segl ships, not of the editor's (below). |
| Lilita | OFL-1.1 | `fonts/Lilita/OFL.txt` | `ofl/lilitaone/OFL.txt` in <https://github.com/google/fonts> |
| Nunito | OFL-1.1 | `fonts/Nunito/OFL.txt` | `ofl/nunito/OFL.txt` in <https://github.com/google/fonts> |
| Virgil | OFL-1.1 | `fonts/Virgil/OFL.txt` | `LICENSE.md` in <https://github.com/excalidraw/virgil> |
| Xiaolai | OFL-1.1 | `fonts/Xiaolai/OFL.txt` | `OFL.txt` in <https://github.com/lxgw/kose-font> |

## The font segl replaces

The editor's Liberation Sans is version 1.05, from 2009. That version is under Red Hat's license agreement: the GNU General Public License version 2, with an exception for a document that embeds the font. Liberation moved to the SIL Open Font License with version 2.

segl does not ship the editor's file. `web/fonts/Liberation/LiberationSans-Regular.woff2` is Liberation Sans 2.1.5, and the build lays it over the copy of the editor's fonts at the same path (`web/scripts/editor-fonts.ts`, D2-026). The editor's code is not changed: it asks for `fonts/Liberation/LiberationSans-Regular.woff2` and gets this file.

Where the file comes from:

| | |
|---|---|
| Release | Liberation Fonts 2.1.5, <https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5> |
| Archive | `liberation-fonts-ttf-2.1.5.tar.gz`, SHA-256 `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0` |
| Font | `LiberationSans-Regular.ttf` in it, SHA-256 `76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8` |
| Shipped file | `web/fonts/Liberation/LiberationSans-Regular.woff2`, SHA-256 `169d0ac29ae2d1073342aa0434d309043484bae4abd3f721ab4a04aebb8a2c0e` |

The shipped file is that font, compressed to WOFF2 and not changed otherwise, with fontTools 4.68.0 and brotli 1.2.1:

```python
from fontTools.ttLib import TTFont

font = TTFont("LiberationSans-Regular.ttf")
font.flavor = "woff2"
font.save("LiberationSans-Regular.woff2")
```

Its own records say `Version 2.1.5` and `Licensed under the SIL Open Font License, Version 1.1`.

What changes for a drawing:

- The metrics the editor works with are the same: 2048 units per em, ascender 1854, descender -434.
- The new file has 2,620 glyphs where the old had 675, and is 147 kB where the old was 71 kB.
- Two characters both files have differ in width: the middle dot (U+00B7) and the figure dash (U+2012).
- Four characters of the old file are not in the new one: the non-breaking hyphen (U+2011) and three private-use code points (U+F001, U+F002, U+F005). A browser draws a missing character in another font.
- The editor does not offer this family in its font list, and a page does not fetch the file until some text uses it. `web/e2e/fonts.spec.ts` asks the page to load it and compares the bytes.

`tests/test_package.py` holds the shipped file to the SHA-256 above and to the file in the real web build.

To move to a newer Liberation Sans: fetch the release, check the license record of the font (`name` record 13), compress it as above, replace the file, and put the new hashes here.

## When the editor moves

Each release's `upgrade` tries the newest build of `@excalidraw/excalidraw` (`docs/RELEASING.md`). It can bundle a package with no license file, put another package inside its own files, ship another font, or move the font segl replaces. The web build stops when `web/fonts/` holds a file the editor no longer ships. `collect-licenses.ts` fails and names each package or font with no text. Add the text here, with its source in the tables above. For a font, read the `name` table of the shipped file first: records 0 (copyright), 13 (license), and 14 (license address).

## drawio

Diagram mode serves the web files of drawio's release, as released, but for its two settings files (D2-039, `web/scripts/drawio.ts`). The web files carry no copy of the Apache License 2.0, under which drawio's code is. `drawio/LICENSE` is `LICENSE` in <https://github.com/jgraph/drawio> at tag `v32.7.7`, SHA-256 `43070e2d4e532684de521b885f385d0841030efa2b1a20bafb76133a5e1379c1`, fetched on 2026-11-27. The package build installs it as `/usr/share/doc/segl/drawio-licenses/LICENSE`, with the license files among the web files beside it, at their paths:

| Path among the web files | What it says |
|---|---|
| `img/LICENSE`, `shapes/LICENSE`, `stencils/LICENSE` | drawio's terms for its icon sets and stencils: no use in Atlassian products or the Atlassian marketplace without written permission. End-user diagram output is not restricted. |
| `templates/LICENSE` | The Creative Commons Attribution 4.0 International Public License, for drawio's templates. |
| `js/libavoid-js/LICENSE` | The GNU Lesser General Public License version 2.1, for libavoid (Adaptagrams), which drawio compiles to JavaScript. Its code is in `js/libavoid-js/libavoid.min.js`, which nothing loads, in `js/extensions.min.js`, which drawio loads at every start, and in `js/integrate.min.js`, which no page of the release loads. It routes connector lines around shapes (Arrange > Layout > Orthogonal Routing). segl cannot leave it out without changing drawio's files, and the owner chose on 2026-11-27 to ship it with this notice. |

drawio's bundles carry other libraries with their notices inside, as drawio ships them: DOMPurify (Apache-2.0 or MPL-2.0), pako (MIT and Zlib), and Bridge.NET (Apache-2.0), among others. A search of the release's JavaScript on 2026-11-27 found no GPL, AGPL, EPL, or other LGPL text in it.
