// js/core/file-launch.js - Models opened from the operating system
//
// The installed app (Chromium desktop browsers: Chrome, Edge, Vivaldi)
// registers .glb, .gltf, .obj, .ply and .stl, and the material and texture
// files .mtl, .jpg, .jpeg, .png, .tif and .tiff, with the system through the
// file_handlers member of manifest.webmanifest. A double-click or "Open with →
// MeshNotes" starts the app and hands the files to window.launchQueue. The
// manifest sets no launch_handler on purpose: the browser picks the window
// (on the desktop usually a new one), so links such as share links keep
// opening in a window of their own and never replace the open one.
//
// A launch with exactly one model and nothing else goes the way of Load Model
// (main.js passes handleModelLoad from event-listeners.js): the unsaved-work
// prompt, the OBJ/PLY/STL up-axis dialogs and the autosave restore run as
// they do there. An OBJ with its MTL and/or texture files, or a PLY with one
// texture image, opened together, loads straight away without the dialog
// (handleModelWithMaterials, Z-up). Any other launch (two models, materials
// without a model or with GLB/glTF/STL, a file of another kind) loads nothing
// and says why (planLaunch()). Annotations are not opened this way; they come
// in through Import.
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

/** Texture images: with an OBJ (any number) or a PLY (one). */
export const LAUNCH_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'tif', 'tiff'];

/** Material and texture files the manifest registers (the OBJ dialog's list). */
export const LAUNCH_MATERIAL_EXTENSIONS = ['mtl', ...LAUNCH_IMAGE_EXTENSIONS];

const extensionOf = (name) => {
    const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
    return m ? m[1].toLowerCase() : '';
};

/**
 * Sorts launched files into models, material/texture files and everything
 * else.
 * @param {Array<{name: string}>} files
 * @returns {{models: Array, materials: Array, rejected: Array}}
 */
export function classifyLaunchFiles(files) {
    const models = [];
    const materials = [];
    const rejected = [];
    for (const file of files || []) {
        const ext = extensionOf(file && file.name);
        if (LAUNCH_MODEL_EXTENSIONS.includes(ext)) models.push(file);
        else if (LAUNCH_MATERIAL_EXTENSIONS.includes(ext)) materials.push(file);
        else rejected.push(file);
    }
    return { models, materials, rejected };
}

/**
 * What a launch opens: one model, with the materials that came along (empty
 * when the model came alone: the OBJ/PLY/STL dialog follows), or the status
 * message saying why nothing is opened.
 * @param {Array<{name: string}>} files
 * @returns {{model: Object|null, materials: Array, refusal: string|null}}
 */
export function planLaunch(files) {
    const { models, materials, rejected } = classifyLaunchFiles(files);
    const refuse = (refusal) => ({ model: null, materials: [], refusal });

    if (models.length > 1) {
        return refuse(`Open one model at a time (${models.length} models were selected)`);
    }
    if (models.length === 0) {
        return refuse(materials.length > 0
            ? 'Select the model (.obj, .ply) together with its materials and textures'
            : 'MeshNotes opens models (.glb, .gltf, .obj, .ply, .stl) this way; import annotations with Import');
    }
    if (rejected.length > 0) {
        return refuse(`MeshNotes cannot open ${rejected.map((f) => f.name).join(', ')} with a model`);
    }

    const model = models[0];
    const ext = extensionOf(model.name);
    if (materials.length > 0) {
        if (ext === 'ply') {
            const images = materials.filter((f) => LAUNCH_IMAGE_EXTENSIONS.includes(extensionOf(f.name)));
            if (images.length !== 1 || materials.length !== 1) {
                return refuse('A PLY opens with one texture image');
            }
        } else if (ext !== 'obj') {
            return refuse('GLB, glTF and STL files open on their own');
        }
    }
    return { model, materials, refusal: null };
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
 * @param {{openModel: function(File): void,
 *          openModelWithMaterials: function(File, File[]): void,
 *          notify: function(string): void}} hooks
 * @returns {boolean} whether the API is available
 */
export function initFileLaunch({ openModel, openModelWithMaterials, notify }) {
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

        const { model, materials, refusal } = planLaunch(files);
        if (refusal) {
            notify(refusal);
            return;
        }

        _launchHandles.set(model, handles[files.indexOf(model)]);
        if (materials.length > 0) openModelWithMaterials(model, materials);
        else openModel(model);
    });
    return true;
}
