// js/core/file-launch.js - Models opened from the operating system
//
// The installed app (Chromium desktop browsers: Chrome, Edge, Vivaldi)
// registers .glb, .gltf, .obj, .ply and .stl with the system through the
// file_handlers member of manifest.webmanifest. A double-click or "Open with →
// MeshNotes" starts the app and hands the files to window.launchQueue. The
// manifest sets no launch_handler on purpose: the browser picks the window
// (on the desktop usually a new one), so links such as share links keep
// opening in a window of their own and never replace the open one.
//
// A launch with exactly one model goes the way of Load Model (main.js passes
// handleModelLoad from event-listeners.js): the unsaved-work prompt, the
// OBJ/PLY/STL up-axis dialogs and the autosave restore run as they do there.
// Any other launch (two models, a file of another kind) loads nothing and
// says why. Annotations are not opened this way; they come in through Import.
//
// The file handle of a launched model is kept, so the OBJ and PLY dialogs can
// open their material/texture picker in the model's folder
// (pickFilesBeside()). Models loaded with Load Model have no handle and keep
// the standard picker.
//
// No imports: what the module needs from the app is passed to
// initFileLaunch(), so the helpers load in Node for the tests.

/** The model formats the manifest registers (and Load Model accepts). */
export const LAUNCH_MODEL_EXTENSIONS = ['glb', 'gltf', 'obj', 'ply', 'stl'];

const extensionOf = (name) => {
    const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
    return m ? m[1].toLowerCase() : '';
};

/**
 * Sorts launched files into models and everything else.
 * @param {Array<{name: string}>} files
 * @returns {{models: Array, rejected: Array}}
 */
export function classifyLaunchFiles(files) {
    const models = [];
    const rejected = [];
    for (const file of files || []) {
        if (LAUNCH_MODEL_EXTENSIONS.includes(extensionOf(file && file.name))) models.push(file);
        else rejected.push(file);
    }
    return { models, rejected };
}

/**
 * The status message for a launch that does not hold exactly one model and
 * nothing else, or null when the launch can be opened.
 * @param {{models: Array, rejected: Array}} sorted - classifyLaunchFiles() result
 * @returns {string|null}
 */
export function launchRefusal({ models, rejected }) {
    if (models.length === 1 && rejected.length === 0) return null;
    if (models.length > 1) {
        return `Open one model at a time (${models.length} models were selected)`;
    }
    if (models.length === 0) {
        return 'MeshNotes opens models (.glb, .gltf, .obj, .ply, .stl) this way; import annotations with Import';
    }
    return 'Open the model on its own; materials and textures are added in the dialog that follows';
}

// Launched model File -> its FileSystemFileHandle. Keyed on the File object
// itself, so a handle never outlives its model or attaches to another one.
const _launchHandles = new WeakMap();

/**
 * The file handle a model was launched with, or null (e.g. Load Model).
 * @param {File|null} file
 * @returns {FileSystemFileHandle|null}
 */
export function launchHandleFor(file) {
    return (file && _launchHandles.get(file)) || null;
}

/**
 * Whether the material/texture picker for this model can start in the
 * model's folder (a launched model, in a browser with showOpenFilePicker).
 * Checked synchronously in the click handler, before the picker opens.
 * @param {File|null} file
 * @returns {boolean}
 */
export function canPickBeside(file) {
    return !!launchHandleFor(file)
        && typeof window !== 'undefined'
        && typeof window.showOpenFilePicker === 'function';
}

// MIME types for the picker's file-type filter, by extension. The picker
// filters by the extensions; the MIME keys only have to be valid.
const PICKER_MIME = {
    mtl: 'text/plain',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    tif: 'image/tiff',
    tiff: 'image/tiff'
};

/**
 * Turns an <input type=file> accept list (".mtl,.jpg,…") into the `types`
 * option of showOpenFilePicker(), so both pickers offer the same files.
 * @param {string} accept
 * @param {string} description
 * @returns {Array<{description: string, accept: Object<string, string[]>}>}
 */
export function pickerTypesFor(accept, description) {
    const groups = {};
    for (const raw of String(accept || '').split(',')) {
        const ext = raw.trim().toLowerCase();
        if (!/^\.[a-z0-9]+$/.test(ext)) continue;
        const mime = PICKER_MIME[ext.slice(1)] || 'application/octet-stream';
        (groups[mime] = groups[mime] || []).push(ext);
    }
    return Object.keys(groups).length > 0 ? [{ description, accept: groups }] : [];
}

/**
 * Opens the system file picker in the folder of a launched model. Call it
 * straight from a click handler: the picker needs the click's user
 * activation, and it opens before the first await.
 * @param {File} file - the launched model
 * @param {{accept: string, description: string, multiple: boolean}} options
 * @returns {Promise<File[]|null>} the chosen files ([] when cancelled), or
 *     null when this picker could not be used (the caller then opens its
 *     standard <input type=file>)
 */
export async function pickFilesBeside(file, { accept, description, multiple }) {
    const handle = launchHandleFor(file);
    if (!handle || typeof window === 'undefined' || typeof window.showOpenFilePicker !== 'function') return null;
    try {
        const handles = await window.showOpenFilePicker({
            startIn: handle,
            multiple: !!multiple,
            types: pickerTypesFor(accept, description)
        });
        return await Promise.all(handles.map((h) => h.getFile()));
    } catch (e) {
        if (e && e.name === 'AbortError') return [];   // the user cancelled
        console.warn('Picker in the model folder failed, using the standard picker:', e);
        return null;
    }
}

/**
 * Starts listening for models opened from the operating system. Does nothing
 * where the File Handling API is missing (Firefox, Safari); a normal browser
 * tab has the API but never receives a launch with files.
 * @param {{openModel: function(File): void, notify: function(string): void}} hooks
 * @returns {boolean} whether the API is available
 */
export function initFileLaunch({ openModel, notify }) {
    if (typeof window === 'undefined' || !('launchQueue' in window)) return false;
    if (typeof LaunchParams === 'undefined' || !('files' in LaunchParams.prototype)) return false;

    window.launchQueue.setConsumer(async (launchParams) => {
        const handles = ((launchParams && launchParams.files) || []).filter((h) => h && h.kind === 'file');
        // A plain app start, or a link opened in the app: nothing to do.
        if (handles.length === 0) return;

        let files;
        try {
            files = await Promise.all(handles.map((h) => h.getFile()));
        } catch (e) {
            console.warn('Could not read the opened file:', e);
            notify('Could not read the opened file');
            return;
        }

        const sorted = classifyLaunchFiles(files);
        const refusal = launchRefusal(sorted);
        if (refusal) {
            notify(refusal);
            return;
        }

        const model = sorted.models[0];
        _launchHandles.set(model, handles[files.indexOf(model)]);
        openModel(model);
    });
    return true;
}
