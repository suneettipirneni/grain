# Bundled browser assets

These files are bundled into the Graindoc binary and copied into static output. No CDN is contacted at runtime.

| Asset | Version and source | License |
| --- | --- | --- |
| `minisearch.mjs` | [MiniSearch 7.2.0, dist/es/index.js](https://cdn.jsdelivr.net/npm/minisearch@7.2.0/dist/es/index.js) | MIT, `minisearch.LICENSE` |
| `inter-latin.woff2` | [Inter Latin variable normal, @fontsource-variable/inter 5.2.5](https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5.2.5/files/inter-latin-wght-normal.woff2) | SIL OFL 1.1, `inter.LICENSE` |

SHA-256:

```text
0393b3ba253b809d5e55707c7b0875ef9b518a296a006c6739b28876e154edb3  minisearch.mjs
70d37354d6395629fb99edb28cb37a5d356ffa24a48cd02a5def5b83a300a899  minisearch.LICENSE
f052ee44c3728dfd23aba8a4567150bc314d23903026fbb6ad089422c2df56af  inter-latin.woff2
18aabf190848725e2576eefb5c29ba06aac1029d02132252a7f312eac2e50cf3  inter.LICENSE
```

Search and chevron SVG geometry in `page.html` follows Lucide icons. The Lucide ISC license is included as `lucide.LICENSE` and distributed with the theme. Syntax grammars and the base highlighting theme are provided by Syntect; rendered foreground colors are adjusted for contrast against the white code surface.
