# AI Games

The [game lobby](https://wuyi0126.github.io/AI-Games/) lists ten browser games. See each entry below for controls, credits and online requirements.

## Games and credits

The game titles below link to files or directories in this repository. The author links point to the original sites.

| Game | Author and source | Notes |
| --- | --- | --- |
| [几猫 3A 大作](./几猫国产3A大作_V1.html) | User-provided HTML, author unknown | WASD and mouse |
| [雾锁山门](./wusuo-shanmen/) | [歸藏](https://op7418.github.io/guizang-game-skill/) | See the [upstream terms](https://github.com/op7418/guizang-game-skill#许可) before sharing. |
| [Turbo Tails](./turbo-tails/) | [Peter Yang](https://turbo-tails.vercel.app/) | Multiplayer uses the original external peer service. |
| [MAAD MAXXING](./maad-maxxing/) | [Andrew Blumson](https://maad-maxxing.vercel.app/) | Desktop recommended |
| [Starry Nightrider](./starry-nightrider/) | [ebbyamir](https://starrynightrider.com/) | Online features use external services. |
| [What the Water Keeps](./water-keeps/) | [Kevin Ngo](https://what-the-water-keeps.vercel.app/) | Some scenes need model data from the original host. |
| [Evensong](./evensong/) | [Kevin Ngo](https://evensong-phi.vercel.app/) | Dark fantasy boss battle |
| [Cozy Lisbon](./cozy-lisbon/) | [Gonçalo Canhoto](https://cozylisbon.vercel.app/) | Fly a plane over Lisbon. |
| [Cozy Bakery](./cozy-bakery/) | [Gonçalo Canhoto](https://cozybakery.vercel.app/) | 1–4 players, mobile support. Online features use external services. |
| [Tennis](./tennis/) | [Richard Davey](https://tennis.sixfingerpunch.com/) | Paddle game |

The lobby credits the last six entries to the [Fable 5.2 game list](https://github.com/fengyiqicoder/awesome-fable-5.2/blob/main/all/games.md). [SOURCES-SIX.md](./SOURCES-SIX.md) records their original hosts and the changes made for GitHub Pages.

For **雾锁山门**, the [upstream project](https://github.com/op7418/guizang-game-skill#许可) applies [AGPL-3.0](./wusuo-shanmen/LICENSE) to the skill documents and scripts on `main`. 歸藏 reserves all rights to the demo artwork, models, voice acting, music and text on `gh-pages`. The author welcomes sharing the [original demo link](https://op7418.github.io/guizang-game-skill/) and requires permission for redistribution or commercial use of the demo content.

This collection retains the original credits and grants no new license for third-party works. [catalog.json](./catalog.json) records the available licensing information and known external dependencies for each entry. An empty dependency list means no external dependency has been documented.

## Deployment and checks

The [GitHub Pages workflow](./.github/workflows/deploy.yml) copies the lobby, the standalone HTML game and nine game directories into `_site`. The collection adds the lobby and adjusts paths for project hosting, including relative asset and audio paths for MAAD MAXXING. The initial import archives `games-01.zip` and `games-02.zip` stay in the repository.

When changing an entry, keep the catalog, lobby, table and deployment list in sync. From a checkout with all game entry files, run these checks at the repository root with Python 3.9 or newer. No additional packages are needed.

```sh
python3 -B -m unittest discover -s tests -v
python3 -B tools/check_catalog.py
```

The [catalog workflow](./.github/workflows/catalog.yml) runs both checks on pull requests and pushes to main. It compares titles, relative paths and the literal copy commands used by the deployment script. Test gameplay and external services separately in a browser.

What the Water Keeps reads 16 JSON tables directly from its original host over HTTPS. These tables are absent from the Pages bundle. The orchard and snow scenes share two of them. Other scene assets still try the local path first and can fall back to the original host on a 404. A local path check alone cannot verify the host's availability or cross-origin access.

Run `node --test tests/water-keeps.test.mjs` with Node.js 24 to check the table request retries offline. The test uses simulated responses and requires the Water Keeps source directory.

Updates limited to the catalog, documentation, checks or these workflow files do not redeploy the games. If a workflow-only change needs to go live, run the Pages workflow manually.
