import * as zip from '@zip.js/zip.js'

export const LUA_FOLDER = './assets/lua'

export const PACKAGES = {
    standard: 'expresslrs-lua.zip',
    legacy: 'expresslrs-lua-legacy.zip',
}

// Single-file scripts from before the ExpressLRS/Lua repository, all in SCRIPTS/TOOLS
const OLD_SCRIPTS = ['elrs', 'elrsV2', 'elrsV3'].flatMap(name => [`${name}.lua`, `${name}.luac`])

// Folders shared with other scripts: never cleaned out, only written into
const SHARED_FOLDERS = ['', 'SCRIPTS', 'SCRIPTS/TOOLS', 'SCRIPTS/TELEMETRY', 'SCRIPTS/FUNCTIONS', 'SCRIPTS/MIXES', 'WIDGETS']

// Top-level entries that show the selected folder is the root of a radio SD card
const SD_CARD_MARKERS = ['RADIO', 'MODELS', 'SCRIPTS', 'WIDGETS', 'FIRMWARE', 'SOUNDS', 'IMAGES', 'EEPROM']

const SCRIPT_FILE = /\.luac?$/i

export function canWriteToDisk() {
    return 'showDirectoryPicker' in window
}

export async function fetchLuaVersion() {
    const response = await fetch(`${LUA_FOLDER}/index.json`)
    if (!response.ok) throw new Error(`Unable to fetch Lua script information (${response.status})`)
    return (await response.json()).version
}

export async function pickSdCard() {
    return window.showDirectoryPicker({id: 'elrs-radio-sd', mode: 'readwrite'})
}

export async function looksLikeSdCard(root) {
    for await (const name of root.keys()) {
        if (SD_CARD_MARKERS.includes(name.toUpperCase())) return true
    }
    return false
}

async function readPackage(pkg) {
    const response = await fetch(`${LUA_FOLDER}/${PACKAGES[pkg]}`)
    if (!response.ok) throw new Error(`Unable to fetch Lua scripts (${response.status})`)
    const reader = new zip.ZipReader(new zip.BlobReader(await response.blob()))
    const entries = await reader.getEntries()
    const files = []
    for (const entry of entries) {
        if (!entry.directory) {
            files.push({path: entry.filename, data: await entry.getData(new zip.BlobWriter())})
        }
    }
    await reader.close()
    return files
}

// FAT is case-insensitive but the handle API is not, so match existing names ignoring case
async function findEntry(dir, name) {
    for await (const [entryName, handle] of dir.entries()) {
        if (entryName.toLowerCase() === name.toLowerCase()) return handle
    }
    return null
}

async function getFolder(root, path, create) {
    let dir = root
    for (const part of path.split('/').filter(p => p)) {
        const existing = await findEntry(dir, part)
        if (existing?.kind === 'directory') {
            dir = existing
        } else if (create) {
            dir = await dir.getDirectoryHandle(part, {create: true})
        } else {
            return null
        }
    }
    return dir
}

// The folder a file belongs to: its first parent below the shared folders, e.g. SCRIPTS/TOOLS/ExpressLRS
function ownedFolder(path) {
    const parts = path.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) {
        const folder = parts.slice(0, i).join('/')
        if (!SHARED_FOLDERS.includes(folder.toUpperCase())) return folder
    }
    return null
}

// macOS keeps "._name" metadata files on FAT cards and deletes them along with "name",
// so an entry listed a moment ago may already be gone: that is fine
async function removeEntry(dir, name) {
    try {
        await dir.removeEntry(name)
    } catch (e) {
        if (e.name !== 'NotFoundError') throw e
    }
}

// Removes old script files only, so user data the scripts keep next to them (bind history, VTX presets) survives
async function removeScriptFiles(dir) {
    const names = []
    for await (const [name, handle] of dir.entries()) names.push([name, handle])
    for (const [name, handle] of names) {
        if (handle.kind === 'directory') {
            await removeScriptFiles(handle)
            let empty = true
            for await (const _ of handle.keys()) {
                empty = false
                break
            }
            if (empty) await removeEntry(dir, name)
        } else if (SCRIPT_FILE.test(name)) {
            await removeEntry(dir, name)
        }
    }
}

async function writeFile(root, path, data) {
    const parts = path.split('/')
    const name = parts.pop()
    const dir = await getFolder(root, parts.join('/'), true)
    const existing = await findEntry(dir, name)
    const file = existing?.kind === 'file' ? existing : await dir.getFileHandle(name, {create: true})
    const writable = await file.createWritable()
    await writable.write(data)
    await writable.close()
}

/**
 * Installs a Lua script package onto the SD card folder.
 * @param root directory handle for the root of the radio's SD card
 * @param pkg 'standard' or 'legacy'
 * @param removeOld remove the old single-file elrs scripts from SCRIPTS/TOOLS
 * @param onProgress called with (done, total)
 */
async function step(description, action) {
    try {
        return await action()
    } catch (e) {
        console.error(`Lua install: ${description}`, e)
        throw new Error(`${description}: ${e.name}: ${e.message}`)
    }
}

export async function installLua(root, {pkg, removeOld, onProgress}) {
    const files = await step('Reading the script package', () => readPackage(pkg))

    if (removeOld) {
        const tools = await step('Opening SCRIPTS/TOOLS', () => getFolder(root, 'SCRIPTS/TOOLS', false))
        if (tools) {
            for (const name of OLD_SCRIPTS) {
                const existing = await findEntry(tools, name)
                if (existing?.kind === 'file') await step(`Removing SCRIPTS/TOOLS/${existing.name}`, () => removeEntry(tools, existing.name))
            }
        }
    }

    // Clear out script files from a previous install so renamed or deleted scripts don't linger
    const owned = new Set(files.map(f => ownedFolder(f.path)).filter(f => f))
    for (const folder of owned) {
        const dir = await step(`Opening ${folder}`, () => getFolder(root, folder, false))
        if (dir) await step(`Removing old scripts from ${folder}`, () => removeScriptFiles(dir))
    }

    let done = 0
    onProgress?.(done, files.length)
    for (const file of files) {
        await step(`Writing ${file.path}`, () => writeFile(root, file.path, file.data))
        onProgress?.(++done, files.length)
    }
    return files.length
}
