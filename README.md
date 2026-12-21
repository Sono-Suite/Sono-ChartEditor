# Sono-Charts

Sono-Charts is a lightweight launcher and updater for Sonolus chart editors. It is part of the [Sono-Suite](https://github.com/Sono-Suite) ecosystem and can also be used independently.

Rather than bundling editors, Sono-Charts downloads their release packages when needed, installs them in separate folders, and launches them through a single menu.

## Supported Editors

- **MikuMikuWorld (MMW)** — Windows x86-64. Downloaded from the [Sono-Suite MikuMikuWorld archive](https://github.com/Sono-Suite/MikuMikuWorld-Archive).
- **Supernova** — Windows x86-64 and Linux x86-64, subject to compatible upstream releases. Downloaded from [Purplaxo/SupernovaEditor](https://github.com/Purplaxo/SupernovaEditor).

Both editors are independent applications with their own development teams and licenses.

## Getting Started

1. Download Sono-Charts from the [releases page](https://github.com/Sono-Suite/Sono-ChartEditor/releases).
2. Launch `sono-charts.exe` on Windows, or run the Node.js source on a supported platform.
3. Select **Miku Miku World** or **Supernova** from the menu.
4. Sono-Charts checks for an installed copy, downloads a compatible release when necessary, and launches the selected editor.

Use **Update All Subsystems** to force an update check for every supported editor.

## Automatic Updates

Sono-Charts manages its downloaded applications automatically.

- Editors are installed on demand.
- Installed editors are checked for updates when launched, with a 24-hour interval between automatic checks.
- The **Update All Subsystems** option forces update checks.
- Supernova release history is searched for compatible desktop builds when the newest release does not include one.
- Downloads use HTTPS and verify release-provided SHA-256 digests when available.
- Updates are staged before installation, with backups and rollback attempts if installation fails.
- Local update information is stored in `.sono-charts-versions.json`.

Each editor is installed separately, allowing one editor to be updated without reinstalling the others.

An upstream release must contain a compatible executable for the selected platform.

## Running From Source

Sono-Charts is written in JavaScript and runs using Node.js.

```bash
node index.js
```

To build the Windows executable using the included build script:

```bash
npm install
npm run build
```

The build script uses Node.js's `--build-sea` feature, so a compatible Node.js version is required.

## Licensing

The Sono-Charts launcher is licensed under the [Apache License 2.0](LICENSE).

MikuMikuWorld and Supernova are independent third-party projects and retain their own licenses, copyrights, and attribution requirements.

Downloading or launching them through Sono-Charts does not change those terms.

The launcher is provided **AS IS**, without warranty, subject to the terms of its license.

Users remain responsible for obtaining any necessary permissions when using or distributing third-party charts, audio, video, game assets, and other materials.

## AI Disclosure

Sono-Charts was developed with AI-assisted coding tools.

AI assistance was used during software development, but the project remains under human direction and maintenance.

AI-generated or AI-assisted code is not guaranteed to be correct. Bugs and compatibility problems can be reported through the repository's [issue tracker](https://github.com/Sono-Suite/Sono-ChartEditor/issues).

## Credits

- **Nexint** — Sono-Charts launcher and integration.
- **MikuMikuWorld contributors** — Original MikuMikuWorld editor.
- **Supernova contributors** — Supernova editor.

For the broader Sonolus utility ecosystem, see [Sono-Utils](https://github.com/Sono-Suite/Sono-Utils).