// tests/file-launch.test.js - Models opened from the operating system
// What a launch opens (one model, nothing else), the hand-over to Load Model
// with the file handle kept for the material picker, and that the manifest
// registers exactly the formats of the 3D Model file input.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    LAUNCH_MODEL_EXTENSIONS, classifyLaunchFiles, launchRefusal, pickerTypesFor,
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

test('one model of each format opens, whatever the case of its extension', () => {
    for (const name of ['a.glb', 'b.GLTF', 'c.Obj', 'd.ply', 'e.STL']) {
        const sorted = classifyLaunchFiles([file(name)]);
        assert.equal(sorted.models.length, 1, name);
        assert.equal(launchRefusal(sorted), null, name);
    }
});

test('two models are refused', () => {
    const sorted = classifyLaunchFiles([file('a.glb'), file('b.obj')]);
    assert.equal(sorted.models.length, 2);
    assert.match(launchRefusal(sorted), /one model at a time \(2 models/);
});

test('a model with other files is refused', () => {
    const sorted = classifyLaunchFiles([file('m.obj'), file('m.mtl'), file('t.jpg')]);
    assert.deepEqual(sorted.rejected.map((f) => f.name), ['m.mtl', 't.jpg']);
    assert.match(launchRefusal(sorted), /on its own/);
});

test('annotation files and files of other kinds are refused', () => {
    for (const name of ['notes.jsonld', 'points.csv', 'README', 'model.glb.zip']) {
        const sorted = classifyLaunchFiles([file(name)]);
        assert.equal(sorted.models.length, 0, name);
        assert.match(launchRefusal(sorted), /Import/, name);
    }
});

test('no files sort into nothing', () => {
    assert.deepEqual(classifyLaunchFiles([]), { models: [], rejected: [] });
    assert.deepEqual(classifyLaunchFiles(undefined), { models: [], rejected: [] });
});

test('the manifest registers exactly the formats of the 3D Model input, in one handler', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    assert.equal(manifest.file_handlers.length, 1, 'one handler, so one launch carries every file');
    const [handler] = manifest.file_handlers;
    assert.equal(handler.action, './');
    const registered = Object.values(handler.accept).flat().map((e) => e.slice(1)).sort();
    const loadModel = inputAccept('file-input').split(',').map((e) => e.trim().slice(1)).sort();
    assert.deepEqual(registered, loadModel);
    assert.deepEqual([...LAUNCH_MODEL_EXTENSIONS].sort(), registered);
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
    assert.equal(initFileLaunch({ openModel: () => {}, notify: () => {} }), false);
});

test('a launched model goes to Load Model and keeps its handle', async () => {
    const getConsumer = fakeLaunchBrowser({ showOpenFilePicker: async () => [] });
    try {
        const opened = [];
        const notes = [];
        assert.equal(initFileLaunch({ openModel: (f) => opened.push(f), notify: (m) => notes.push(m) }), true);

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
    } finally {
        clearFakeBrowser();
    }
});

test('the picker starts at the launched model; cancel gives [], a failure null', async () => {
    const getConsumer = fakeLaunchBrowser();
    try {
        initFileLaunch({ openModel: () => {}, notify: () => {} });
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
