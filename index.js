/*
This program acts as a wrapper for various Sonolus chart editors.

Each editor retains its respective license.
*/

const { spawn, execFileSync } = require('child_process');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const ver = "1.0.0";

// SEA builds run from the executable's folder.
let packaged = Boolean(process.pkg);

try {
    if (require("node:sea").isSea()) {
        packaged = true;
    }
} catch (_) {
    // Older Node versions do not have node:sea.
}

const workingDir = packaged
    ? path.dirname(process.execPath)
    : __dirname;

process.chdir(workingDir);

const MENU_ITEMS = [
    '1. Miku Miku World',
    '2. Supernova',
    'Update All Subsystems',
    'Exit Sub Menu'
];

// Update configuration
const AUTO_UPDATE_ON_LAUNCH = true;
const UPDATE_INTERVAL = 24 * 60 * 60 * 1000;

const statePath = path.join(workingDir, '.sono-charts-versions.json');
const updateLock = path.join(workingDir, '.sono-charts-update.lock');

const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';

const ASSET_MANIFESTS = {
    'mmw': {
        repo: 'Sono-Suite/MikuMikuWorld-Archive',
        folder: 'MikuMikuWorld',
        binary: 'MikuMikuWorld.exe',
        archive: true,
        windowsOnly: true,
        assetPattern: /^MikuMikuWorld\..+\.zip$/i
    },
    'supernova': {
        repo: 'Purplaxo/SupernovaEditor',
        folder: 'Supernova-win64',
        binary: isWin ? 'Supernova.exe' : 'Supernova',
        archive: isWin,
        releaseHistory: true,
        assetPattern: isWin
            ? /-win64\.zip$/i
            : /-linux-x86_64\.AppImage$/i
    }
};

// Menu state and terminal controls
let selectedIndex = 0;
let busy = false;

const exitLauncher = function () {
    if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
    }

    process.stdin.pause();
    process.exit(0);
};

const onRawConsoleDataInput = function (chunk) {
    if (busy) return;

    const key = chunk.toString();

    if (key === '\u001b[A' || key === '\u001bOA') {
        selectedIndex = (selectedIndex - 1 + MENU_ITEMS.length) % MENU_ITEMS.length;
        renderMenu();
    } else if (key === '\u001b[B' || key === '\u001bOB') {
        selectedIndex = (selectedIndex + 1) % MENU_ITEMS.length;
        renderMenu();
    } else if (key === '\r' || key === '\n') {
        busy = true;

        process.stdin.removeListener('data', onRawConsoleDataInput);
        process.stdin.pause();

        handleSelection(MENU_ITEMS[selectedIndex]).catch(error => {
            console.error('\n[Error]:', error.message);
            returnToMenu();
        });
    } else if (key === '\u0003') {
        exitLauncher();
    }
};

const initMenuInputEngine = function () {
    busy = false;

    if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
    }

    process.stdin.removeListener('data', onRawConsoleDataInput);
    process.stdin.on('data', onRawConsoleDataInput);
    process.stdin.resume();
};

/**
 * Execute a child process without interfering with the launcher input.
 */
const executeIsolatedProcess = function (command, processArgs, label, options = {}) {
    console.log(`--- Starting ${label} ---\n`);

    if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
    }

    process.stdin.pause();

    return new Promise((resolve, reject) => {
        const child = spawn(command, processArgs, {
            stdio: 'inherit',
            ...options
        });

        child.once('error', reject);

        child.once('close', (code) => {
            if (code == null) {
                resolve(1);
            } else {
                resolve(code);
            }
        });
    });
};

const handleSelection = async function (label) {
    process.stdout.write('\x1b[2J\x1b[0;0H');

    if (label === 'Exit Sub Menu') {
        exitLauncher();
    }

    if (label === 'Update All Subsystems') {
        console.log('\x1b[95m--- Initializing Global System Update Loop ---\x1b[0m\n');

        let failed = 0;

        for (const [key, manifest] of Object.entries(ASSET_MANIFESTS)) {
            if (!supports(manifest)) {
                console.log(`Skipping ${key}: unsupported platform`);
                continue;
            }

            try {
                await verifyAssetDependency(key, true);
            } catch (error) {
                failed++;
                console.error(`[Update failed] ${key}: ${error.message}`);
            }
        }

        if (failed > 0) {
            console.log(`Update finished with ${failed} failure(s)`);
        } else {
            console.log('\x1b[32mAll supported subsystems checked successfully!\x1b[0m');
        }

        returnToMenu();
        return;
    }

    const launches = {
        '1. Miku Miku World': 'mmw',
        '2. Supernova': 'supernova'
    };

    const key = launches[label];

    if (key) {
        await verifyAssetDependency(key);

        const manifest = ASSET_MANIFESTS[key];
        const directory = path.join(workingDir, manifest.folder);
        const executable = path.join(directory, manifest.binary);

        const code = await executeIsolatedProcess(
            executable,
            [],
            label,
            { cwd: directory }
        );

        console.log(`\n${label} completed or closed (Code: ${code}).`);

        returnToMenu();
        return;
    }

    returnToMenu();
};

// Subsystem updater

/**
 * Read the local update history.
 */
const loadVersions = function () {
    try {
        const data = JSON.parse(fs.readFileSync(statePath, 'utf8'));

        return data && typeof data === 'object' && !Array.isArray(data)
            ? data
            : {};
    } catch (error) {
        if (error.code !== 'ENOENT') {
            console.warn('Could not read update state:', error.message);
        }

        return {};
    }
};

/**
 * Save an update record using a temporary file.
 */
const saveVersion = function (key, value) {
    const versions = loadVersions();

    versions[key] = value;

    const tmp = statePath + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';

    try {
        fs.writeFileSync(tmp, JSON.stringify(versions, null, 2));
        fs.renameSync(tmp, statePath);
    } finally {
        fs.rmSync(tmp, { force: true });
    }
};

/**
 * Check whether the current platform supports this subsystem.
 */
const supports = function (manifest) {
    if (manifest.windowsOnly && !isWin) return false;
    if (!isWin && !isLinux) return false;
    if (process.arch !== 'x64') return false;

    return true;
};

/**
 * Check that the required binary exists and is not empty.
 */
const isInstalled = function (manifest) {
    const directory = path.join(workingDir, manifest.folder);
    const executable = path.join(directory, manifest.binary);

    try {
        if (!fs.lstatSync(directory).isDirectory()) {
            return false;
        }

        const file = fs.lstatSync(executable);

        if (!file.isFile() || file.size <= 0) {
            return false;
        }

        if (!isWin) {
            fs.accessSync(executable, fs.constants.X_OK);
        }

        return true;
    } catch (_) {
        return false;
    }
};

/**
 * Get GitHub release information.
 */
const fetchRelease = async function (repo, route = 'latest') {
    const endpoint = route.startsWith('?')
        ? `releases${route}`
        : `releases/${route}`;

    const response = await fetch(
        `https://api.github.com/repos/${repo}/${endpoint}`,
        {
            headers: {
                'User-Agent': 'SonoCharts-Launcher-Client',
                'Accept': 'application/vnd.github+json'
            },
            signal: AbortSignal.timeout(30000)
        }
    );

    if (!response.ok) {
        const rateLimited = response.status === 429 ||
            (response.status === 403 &&
                response.headers.get('x-ratelimit-remaining') === '0');

        throw new Error(
            rateLimited
                ? 'GitHub API rate limit exceeded'
                : `${repo}: HTTP ${response.status}`
        );
    }

    return await response.json();
};

/**
 * Find a compatible asset in a release.
 * Return null if the release does not contain one.
 */
const selectAsset = function (info, manifest) {
    if (!info || !Array.isArray(info.assets)) {
        throw new Error('Invalid release metadata');
    }

    const assets = [];

    for (const asset of info.assets) {
        if (!asset || typeof asset.name !== 'string') {
            continue;
        }

        if (asset.state !== 'uploaded') {
            continue;
        }

        if (typeof asset.browser_download_url !== 'string') {
            continue;
        }

        if (!manifest.assetPattern.test(asset.name)) {
            continue;
        }

        assets.push(asset);
    }

    if (assets.length > 1) {
        throw new Error(`Found multiple compatible assets for ${info.tag_name}`);
    }

    return assets.length === 1 ? assets[0] : null;
};

/**
 * Find the newest release containing a compatible asset.
 *
 * Supernova may publish mobile-only releases after desktop releases.
 * Therefore, we cannot always use the latest release.
 */
const findCompatibleRelease = async function (manifest) {
    if (!manifest.releaseHistory) {
        const info = await fetchRelease(manifest.repo);
        const asset = selectAsset(info, manifest);

        if (!asset) {
            throw new Error('No compatible release asset found');
        }

        return { info, asset };
    }

    // Limit the number of requests to avoid exhausting the GitHub API.
    for (let page = 1; page <= 5; page++) {
        const releases = await fetchRelease(
            manifest.repo,
            `?per_page=30&page=${page}`
        );

        if (!Array.isArray(releases)) {
            throw new Error('Invalid release history');
        }

        for (const info of releases) {
            if (info.draft) {
                continue;
            }

            const asset = selectAsset(info, manifest);

            if (asset) {
                return { info, asset };
            }
        }

        if (releases.length < 30) {
            break;
        }
    }

    throw new Error('No compatible desktop release found');
};

/**
 * Download a release to a temporary file.
 * The progress bar and SHA-256 hash both use the same stream.
 */
const downloadAsset = async function (asset, dest) {
    let expected = null;

    if (typeof asset.digest === 'string' &&
        /^sha256:[0-9a-f]{64}$/i.test(asset.digest)) {
        expected = asset.digest.slice(7).toLowerCase();
    }

    const url = new URL(asset.browser_download_url);

    if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
        throw new Error('Unexpected release URL');
    }

    const response = await fetch(url, {
        headers: {
            'User-Agent': 'SonoCharts-Launcher'
        },
        signal: AbortSignal.timeout(600000)
    });

    if (!response.ok || !response.body) {
        throw new Error(`Download HTTP ${response.status}`);
    }

    if (new URL(response.url).protocol !== 'https:') {
        throw new Error('Unencrypted download redirect');
    }

    const total = Number(response.headers.get('content-length')) ||
        Number(asset.size) || 0;

    const hash = crypto.createHash('sha256');

    let bytes = 0;
    let last = 0;

    const start = Date.now();

    const meter = new Transform({
        transform(chunk, encoding, callback) {
            bytes += chunk.length;
            hash.update(chunk);

            if (process.stdout.isTTY && Date.now() - last >= 100) {
                last = Date.now();

                let progress = 0;
                let percent = "";

                if (total > 0) {
                    progress = Math.min(1, bytes / total);
                    percent = (progress * 100).toFixed(1) + "% ";
                }

                const filled = Math.floor(progress * 30);
                const bar = "█".repeat(filled) + "░".repeat(30 - filled);

                const elapsed = Math.max((Date.now() - start) / 1000, 0.001);
                const megabytes = bytes / 1048576;
                const speed = (megabytes / elapsed).toFixed(2);

                readline.clearLine(process.stdout, 0);
                readline.cursorTo(process.stdout, 0);

                process.stdout.write(
                    `[${bar}] ${percent}${megabytes.toFixed(2)} MB | ${speed} MB/s`
                );
            }

            callback(null, chunk);
        }
    });

    try {
        await pipeline(
            Readable.fromWeb(response.body),
            meter,
            fs.createWriteStream(dest, { flags: 'wx' })
        );
    } finally {
        if (process.stdout.isTTY) {
            process.stdout.write('\n');
        }
    }

    if (!bytes || (asset.size && bytes !== asset.size)) {
        throw new Error('Release size mismatch');
    }

    if (total && bytes !== total) {
        throw new Error('Incomplete download');
    }

    const digest = hash.digest('hex');

    if (expected && digest !== expected) {
        throw new Error('SHA-256 mismatch');
    }

    if (!expected) {
        console.warn('Release has no SHA-256 digest; HTTPS and size checked only');
    }

    return digest;
};

/**
 * Run PowerShell with paths passed through environment variables.
 */
const runPowerShell = function (command, env, options = {}) {
    return execFileSync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; " + command
    ], {
        ...options,
        env: {
            ...process.env,
            ...env
        }
    });
};

/**
 * Reject archive paths that could write outside the extraction folder.
 */
const validateArchiveEntries = function (names) {
    for (const entry of names.split(/\r?\n/)) {
        const normalized = entry.replace(/\\/g, '/');

        if (!normalized) continue;

        if (normalized.startsWith('/') ||
            /:/.test(normalized) ||
            normalized.split('/').includes('..')) {
            throw new Error('Unsafe archive entry: ' + entry);
        }
    }
};

/**
 * Extract a ZIP archive into an isolated staging directory.
 */
const extractArchive = function (archive, dest) {
    fs.mkdirSync(dest, { recursive: true });

    const opts = {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024
    };

    if (isWin) {
        const names = runPowerShell(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
            "$z = [IO.Compression.ZipFile]::OpenRead($env:SONO_ARCHIVE); " +
            "try { $z.Entries | ForEach-Object { $_.FullName } } " +
            "finally { $z.Dispose() }",
            { SONO_ARCHIVE: archive },
            opts
        );

        validateArchiveEntries(names);

        runPowerShell(
            'Expand-Archive -LiteralPath $env:SONO_ARCHIVE ' +
            '-DestinationPath $env:SONO_DEST -Force',
            {
                SONO_ARCHIVE: archive,
                SONO_DEST: dest
            },
            { stdio: 'inherit' }
        );
    } else {
        validateArchiveEntries(
            execFileSync('unzip', ['-Z1', archive], opts)
        );

        execFileSync('unzip', [
            '-q',
            archive,
            '-d',
            dest
        ], { stdio: 'inherit' });
    }
};

const listFiles = function (dir) {
    const files = [];

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);

        if (entry.isSymbolicLink()) {
            throw new Error('Symbolic links are not supported in release packages');
        }

        if (entry.isDirectory()) {
            files.push(...listFiles(file));
        } else if (entry.isFile()) {
            files.push(file);
        } else {
            throw new Error('Unsupported archive entry: ' + entry.name);
        }
    }

    return files;
};

const findBinary = function (files, name) {
    const matches = files.filter(file =>
        path.basename(file).toLowerCase() === name.toLowerCase()
    );

    if (matches.length !== 1 || fs.statSync(matches[0]).size === 0) {
        throw new Error('Missing or ambiguous binary: ' + name);
    }

    return matches[0];
};

/**
 * Verify the basic executable format before installing.
 */
const validateBinary = function (file) {
    const fd = fs.openSync(file, 'r');

    try {
        const header = Buffer.alloc(64);
        const bytes = fs.readSync(fd, header, 0, header.length, 0);

        if (isWin) {
            if (bytes !== 64 || header.toString('ascii', 0, 2) !== 'MZ') {
                throw new Error('Invalid Windows executable');
            }

            const offset = header.readUInt32LE(60);
            const pe = Buffer.alloc(6);

            if (offset < 64 ||
                fs.readSync(fd, pe, 0, 6, offset) !== 6 ||
                pe.readUInt32LE(0) !== 0x4550) {
                throw new Error('Invalid PE header');
            }

            if (pe.readUInt16LE(4) !== 0x8664) {
                throw new Error('Unsupported Windows executable architecture');
            }
        } else {
            if (bytes < 20 ||
                header[0] !== 0x7f ||
                header.toString('ascii', 1, 4) !== 'ELF') {
                throw new Error('Invalid Linux executable');
            }

            if (header[4] !== 2 ||
                header[5] !== 1 ||
                header.readUInt16LE(18) !== 62) {
                throw new Error('Unsupported Linux executable architecture');
            }
        }
    } finally {
        fs.closeSync(fd);
    }
};

/**
 * Extract the downloaded package and create a list of files to install.
 * No existing installation files are changed here.
 */
const prepareReleaseFiles = function (manifest, stage, archive) {
    // Linux Supernova is distributed as an AppImage, not a ZIP.
    if (!manifest.archive) {
        validateBinary(archive);

        if (!isWin) {
            fs.chmodSync(archive, 0o755);
        }

        return [{
            source: archive,
            relative: manifest.binary
        }];
    }

    const tree = path.join(stage, 'extracted');

    extractArchive(archive, tree);

    const extracted = listFiles(tree);
    const binary = findBinary(extracted, manifest.binary);

    validateBinary(binary);

    if (!isWin) {
        fs.chmodSync(binary, 0o755);
    }

    // Install the entire editor directory, not just the executable.
    const root = path.dirname(binary);
    const files = [];

    for (const source of listFiles(root)) {
        let relative = path.relative(root, source);

        // Normalize the executable name to the expected entry point.
        if (source === binary) {
            relative = manifest.binary;
        }

        files.push({
            source,
            relative
        });
    }

    return files;
};

/**
 * Copy staged files into the live installation.
 * Back up overwritten files and roll back if installation fails.
 */
const installFiles = function (files, dest, backup, verify) {
    const changes = [];

    fs.mkdirSync(dest, { recursive: true });

    if (fs.lstatSync(dest).isSymbolicLink()) {
        throw new Error('Refusing to update a linked installation directory');
    }

    try {
        for (const { source, relative } of files) {
            const target = path.resolve(dest, relative);
            const resolvedDest = path.resolve(dest);

            if (!target.startsWith(resolvedDest + path.sep)) {
                throw new Error('Unsafe installation path: ' + relative);
            }

            const parent = path.dirname(target);

            let current = dest;

            for (const part of path.relative(dest, parent).split(path.sep).filter(Boolean)) {
                current = path.join(current, part);

                if (fs.existsSync(current) &&
                    fs.lstatSync(current).isSymbolicLink()) {
                    throw new Error('Linked installation path');
                }
            }

            fs.mkdirSync(parent, { recursive: true });

            let saved = null;

            if (fs.existsSync(target)) {
                const stat = fs.lstatSync(target);

                if (!stat.isFile() || stat.isSymbolicLink()) {
                    throw new Error('Cannot replace: ' + target);
                }

                saved = path.join(backup, relative);

                fs.mkdirSync(path.dirname(saved), { recursive: true });
                fs.copyFileSync(target, saved);
            }

            const temporary = target + '.sono-' +
                crypto.randomBytes(6).toString('hex');

            try {
                fs.copyFileSync(source, temporary);
                fs.chmodSync(temporary, fs.statSync(source).mode & 0o777);
                fs.renameSync(temporary, target);

                changes.push({ target, saved });
            } finally {
                fs.rmSync(temporary, { force: true });
            }
        }

        if (verify && !verify()) {
            throw new Error('Installed entry point verification failed');
        }
    } catch (error) {
        for (const { target, saved } of changes.reverse()) {
            try {
                if (saved) {
                    fs.copyFileSync(saved, target);
                    fs.chmodSync(target, fs.statSync(saved).mode & 0o777);
                } else {
                    fs.rmSync(target, { force: true });
                }
            } catch (rollbackError) {
                error.rollbackFailed = true;

                console.error(
                    'Rollback failed:',
                    target,
                    rollbackError.message
                );
            }
        }

        throw error;
    }
};

/**
 * Main subsystem update flow:
 * check version, download, extract, install and save version information.
 */
const verifyAssetDependency = async function (key, force = false) {
    const manifest = ASSET_MANIFESTS[key];

    if (!manifest || !supports(manifest)) {
        throw new Error(`${key} is unsupported on this platform`);
    }

    let stage = null;
    let lock = null;
    let backup = null;
    let existing = false;

    try {
        try {
            lock = fs.openSync(updateLock, 'wx');
        } catch (error) {
            if (error.code === 'EEXIST') {
                error.message =
                    'Another update is active (or a previous update crashed). ' +
                    'Close all launchers before removing .sono-charts-update.lock.';
            }

            throw error;
        }

        fs.writeFileSync(lock, String(process.pid));

        existing = isInstalled(manifest);

        const previous = loadVersions()[key];

        if (existing && !force) {
            if (!AUTO_UPDATE_ON_LAUNCH) {
                return;
            }

            if (previous &&
                Date.now() - previous.checkedAt < UPDATE_INTERVAL) {
                return;
            }
        }

        console.log(`Checking ${key}...`);

        const { info, asset } = await findCompatibleRelease(manifest);

        // Some projects reuse the same release tag.
        const identity = String(asset.digest || asset.id) +
            ':' + String(asset.updated_at || '');

        if (existing && previous && previous.identity === identity) {
            saveVersion(key, {
                ...previous,
                checkedAt: Date.now()
            });

            console.log(`${key} is up to date`);
            return;
        }

        stage = fs.mkdtempSync(
            path.join(workingDir, '.sono-charts-stage-')
        );

        const archive = path.join(
            stage,
            manifest.archive ? 'asset.zip' : 'asset.AppImage'
        );

        console.log(`Downloading ${asset.name} (${info.tag_name})...`);

        const digest = await downloadAsset(asset, archive);

        const files = prepareReleaseFiles(
            manifest,
            stage,
            archive
        );

        backup = path.join(
            workingDir,
            '.sono-charts-update-backups',
            key + '-' + Date.now() + '-' +
            crypto.randomBytes(4).toString('hex')
        );

        installFiles(
            files,
            path.join(workingDir, manifest.folder),
            backup,
            () => isInstalled(manifest)
        );

        try {
            saveVersion(key, {
                identity,
                tag: info.tag_name,
                asset: asset.name,
                digest,
                checkedAt: Date.now()
            });
        } catch (error) {
            console.warn('Could not save update state:', error.message);
        }

        console.log(`\x1b[32m${key} installed successfully!\x1b[0m`);

        // Installation completed successfully.
        // The backup is no longer required for rollback.
        try {
            fs.rmSync(backup, {
                recursive: true,
                force: true,
                maxRetries: 3,
                retryDelay: 100
            });
        } catch (error) {
            console.warn('Could not remove update backup:', error.message);
        }
    } catch (error) {
        const anotherUpdate = lock === null && error.code === 'EEXIST';

        // An automatic update failure should not prevent an
        // already installed editor from launching.
        if (existing &&
            !force &&
            !anotherUpdate &&
            !error.rollbackFailed &&
            isInstalled(manifest)) {
            console.warn(
                `Update unavailable for ${key}: ${error.message}. ` +
                'Using installed version.'
            );

            return;
        }

        throw error;
    } finally {
        try {
            if (stage) {
                try {
                    fs.rmSync(stage, {
                        recursive: true,
                        force: true,
                        maxRetries: 3,
                        retryDelay: 100
                    });
                } catch (error) {
                    console.warn('Could not remove staging directory:', error.message);
                }
            }
        } finally {
            if (lock !== null) {
                fs.closeSync(lock);

                try {
                    fs.rmSync(updateLock, { force: true });
                } catch (error) {
                    console.warn('Could not remove update lock:', error.message);
                }
            }
        }
    }
};

// Menu rendering

const renderMenu = function () {
    process.stdout.write('\x1b[2J\x1b[0;0H');

    console.log(
        `--- \x1b[96mSono \x1b[95mCharts \x1b[0m(v${ver}) ---\n` +
        '(Use Arrow Keys, Press Enter to Select)\n'
    );

    for (let i = 0; i < MENU_ITEMS.length; i++) {
        const item = MENU_ITEMS[i];

        if (i == selectedIndex) {
            console.log(`\x1b[32m > [ ${item} ] \x1b[0m`);
        } else {
            console.log(`   [ ${item} ] `);
        }
    }
};

const returnToMenu = function (bypass) {
    if (bypass) {
        initMenuInputEngine();
        renderMenu();
        return;
    }

    process.stdout.write(
        '\n\x1b[33mPress any key to return to main menu...\x1b[0m'
    );

    if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
    }

    process.stdin.removeListener('data', onRawConsoleDataInput);

    process.stdin.once('data', () => {
        initMenuInputEngine();
        renderMenu();
    });

    process.stdin.resume();
};

// Global execution hooks
if (!process.stdin.isTTY) {
    console.error('Sono-Charts requires an interactive terminal');
    process.exitCode = 1;
} else {
    initMenuInputEngine();
    renderMenu();
}