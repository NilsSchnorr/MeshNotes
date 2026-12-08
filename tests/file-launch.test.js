// tests/file-launch.test.js - Models opened from the operating system
// What a launch opens (one model, alone or an OBJ/PLY with its materials),
// the hand-over to Load Model or to the direct load with materials, the file
// handle kept for the material picker, and that the manifest registers
// exactly the formats of the 3D Model and OBJ material file inputs.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    LAUNCH_MODEL_EXTENSIONS, LAUNCH_MATERIAL_EXTENSIONS, LAUNCH_IMAGE_EXTENSIONS,
    classifyLaunchFiles, planLaunch, pickerTypesFor,
    launchHandleFor, canPickBeside, pickFilesBeside, initFileLaunch
} from '../js/core/file-launch.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const inputAccept = (id) => {
    const m = read('index.html').match(new RegExp(`id="${id}" accept="([^"]+)"`));
    assert.ok(m, `accept of #${id} not found`);
    return m[1];
};

const file = (name) => ({ name });
const handleFor = (f) => ({ kind: 'file', getFile: async () => f });

// A browser with the File Handling API; returns the launch consumer.
function fakeLaunchBrowser(extra = {}) {
    let consumer = null;
    globalThis.window = { launchQueue: { setConsumer: (fn) => { consumer = fn; } }, ...extra };
    globalThis.LaunchParams = class { get files() { return []; } };
    return () => consumer;
}
function clearFakeBrowser() {
    delete globalThis.window;
    delete globalThis.LaunchParams;
}

test('one model of each format opens on its own, whatever the case of its extension', () => {
    for (const name of ['a.glb', 'b.GLTF', 'c.Obj', 'd.ply', 'e.STL']) {
        const plan = planLaunch([file(name)]);
        assert.equal(plan.refusal, null, name);
        assert.equal(plan.model.name, name);
        assert.deepEqual(plan.materials, [], 'no materials: the dialog follows');
    }
});

test('an OBJ opens with its MTL and textures', () => {
    const obj = file('Wall.obj');
    const materials = [file('Wall.mtl'), file('Wall_0.JPG'), file('Wall_1.png')];
    const plan = planLaunch([materials[1], obj, materials[0], materials[2]]);
    assert.equal(plan.refusal, null);
    assert.equal(plan.model, obj);
    assert.deepEqual(plan.materials.map((f) => f.name), ['Wall_0.JPG', 'Wall.mtl', 'Wall_1.png']);
    assert.equal(planLaunch([obj, file('Wall.tif')]).refusal, null, 'textures without an MTL');
});

test('a PLY opens with one texture image, not more and not an MTL', () => {
    const ply = file('Scan.ply');
    const plan = planLaunch([ply, file('Scan.jpg')]);
    assert.equal(plan.refusal, null);
    assert.deepEqual(plan.materials.map((f) => f.name), ['Scan.jpg']);
    assert.match(planLaunch([ply, file('a.jpg'), file('b.jpg')]).refusal, /one texture image/);
    assert.match(planLaunch([ply, file('Scan.mtl')]).refusal, /one texture image/);
});

test('GLB, glTF and STL open only on their own', () => {
    for (const name of ['a.glb', 'b.gltf', 'c.stl']) {
        assert.match(planLaunch([file(name), file('tex.png')]).refusal, /on their own/, name);
    }
});

test('two models are refused', () => {
    const plan = planLaunch([file('a.glb'), file('b.obj'), file('b.mtl')]);
    assert.equal(plan.model, null);
    assert.match(plan.refusal, /one model at a time \(2 models/);
});

test('materials without a model are refused', () => {
    assert.match(planLaunch([file('Wall.mtl'), file('Wall.jpg')]).refusal, /together with its materials/);
    assert.match(planLaunch([file('photo.jpg')]).refusal, /together with its materials/);
});

test('a model with a file of another kind is refused', () => {
    assert.match(planLaunch([file('m.obj'), file('notes.txt')]).refusal, /cannot open notes\.txt/);
});

test('annotation files and files of other kinds are refused', () => {
    for (const name of ['notes.jsonld', 'points.csv', 'README', 'model.glb.zip']) {
        const plan = planLaunch([file(name)]);
        assert.equal(plan.model, null, name);
        assert.match(plan.refusal, /Import/, name);
    }
});

test('files sort into models, materials and the rest', () => {
    assert.deepEqual(classifyLaunchFiles([]), { models: [], materials: [], rejected: [] });
    assert.deepEqual(classifyLaunchFiles(undefined), { models: [], materials: [], rejected: [] });
    const sorted = classifyLaunchFiles([file('a.obj'), file('a.mtl'), file('a.jpeg'), file('a.csv')]);
    assert.deepEqual(sorted.models.map((f) => f.name), ['a.obj']);
    assert.deepEqual(sorted.materials.map((f) => f.name), ['a.mtl', 'a.jpeg']);
    assert.deepEqual(sorted.rejected.map((f) => f.name), ['a.csv']);
});

test('the manifest registers the 3D Model input and the OBJ material input, in one handler', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    assert.equal(manifest.file_handlers.length, 1, 'one handler, so one launch carries every file');
    const [handler] = manifest.file_handlers;
    assert.equal(handler.action, './');
    const registered = Object.values(handler.accept).flat().map((e) => e.slice(1)).sort();
    const extensions = (id) => inputAccept(id).split(',').map((e) => e.trim().slice(1));
    const inputs = [...new Set([...extensions('file-input'), ...extensions('obj-material-input')])].sort();
    assert.deepEqual(registered, inputs);
    assert.deepEqual([...LAUNCH_MODEL_EXTENSIONS, ...LAUNCH_MATERIAL_EXTENSIONS].sort(), registered);
    for (const ext of extensions('ply-texture-input')) {
        assert.ok(LAUNCH_IMAGE_EXTENSIONS.includes(ext), `PLY texture .${ext} counts as an image`);
    }
    assert.equal(manifest.launch_handler, undefined,
        'no launch_handler: links such as share links keep opening in a window of their own');
});

test('the material and texture pickers offer the files of the dialog inputs', () => {
    assert.deepEqual(pickerTypesFor(inputAccept('obj-material-input'), 'Materials and textures'), [{
        description: 'Materials and textures',
        accept: {
            'text/plain': ['.mtl'],
            'image/jpeg': ['.jpg', '.jpeg'],
            'image/png': ['.png'],
            'image/tiff': ['.tif', '.tiff']
        }
    }]);
    assert.deepEqual(pickerTypesFor(inputAccept('ply-texture-input'), 'Texture')[0].accept, {
        'image/jpeg': ['.jpg', '.jpeg'],
        'image/png': ['.png'],
        'image/tiff': ['.tif', '.tiff']
    });
    assert.deepEqual(pickerTypesFor('', 'Nothing'), []);
});

test('without the File Handling API nothing is set up', () => {
    clearFakeBrowser();
    assert.equal(initFileLaunch({ openModel: () => {}, openModelWithMaterials: () => {}, notify: () => {} }), false);
});

test('a launched model goes to Load Model and keeps its handle', async () => {
    const getConsumer = fakeLaunchBrowser({ showOpenFilePicker: async () => [] });
    try {
        const opened = [];
        const withMaterials = [];
        const notes = [];
        assert.equal(initFileLaunch({
            openModel: (f) => opened.push(f),
            openModelWithMaterials: (f, materials) => withMaterials.push([f, materials]),
            notify: (m) => notes.push(m)
        }), true);

        await getConsumer()({ files: [] });                     // a plain app start
        assert.deepEqual(opened, []);
        assert.deepEqual(notes, []);

        const model = file('Skyphos.obj');
        const handle = handleFor(model);
        await getConsumer()({ files: [handle] });
        assert.deepEqual(opened, [model]);
        assert.equal(launchHandleFor(model), handle);
        assert.equal(canPickBeside(model), true);
        assert.equal(canPickBeside(file('other.obj')), false, 'a model from Load Model has no handle');

        await getConsumer()({ files: [handleFor(file('a.glb')), handleFor(file('b.glb'))] });
        assert.equal(opened.length, 1, 'two models open nothing');
        assert.equal(notes.length, 1);

        const obj = file('Wall.obj');
        const mtl = file('Wall.mtl');
        const jpg = file('Wall.jpg');
        await getConsumer()({ files: [handleFor(mtl), handleFor(obj), handleFor(jpg)] });
        assert.deepEqual(withMaterials, [[obj, [mtl, jpg]]], 'an OBJ with its materials loads directly');
        assert.equal(opened.length, 1, 'and not through the dialog');
        assert.ok(launchHandleFor(obj));
    } finally {
        clearFakeBrowser();
    }
});

test('the picker starts at the launched model; cancel gives [], a failure null', async () => {
    const getConsumer = fakeLaunchBrowser();
    try {
        initFileLaunch({ openModel: () => {}, openModelWithMaterials: () => {}, notify: () => {} });
        const model = file('Wall.ply');
        const handle = handleFor(model);
        await getConsumer()({ files: [handle] });

        const texture = file('Wall.jpg');
        let options = null;
        window.showOpenFilePicker = async (opts) => { options = opts; return [handleFor(texture)]; };
        assert.deepEqual(await pickFilesBeside(model, { accept: '.jpg', description: 'Texture', multiple: false }), [texture]);
        assert.equal(options.startIn, handle);
        assert.equal(options.multiple, false);

        window.showOpenFilePicker = async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
        assert.deepEqual(await pickFilesBeside(model, { accept: '.jpg', description: 'Texture', multiple: false }), []);

        window.showOpenFilePicker = async () => { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); };
        const warn = console.warn;
        console.warn = () => {};
        try {
            assert.equal(await pickFilesBeside(model, { accept: '.jpg', description: 'Texture', multiple: false }), null);
        } finally {
            console.warn = warn;
        }

        assert.equal(await pickFilesBeside(file('loaded.ply'), { accept: '.jpg', description: 'Texture', multiple: false }), null,
            'no handle: the standard picker is used');
    } finally {
        clearFakeBrowser();
    }
});
