// tests/name-group-merge.test.js - Name and group of annotations, and groups, through export and merge
// (drives buildAnnotationJSON and mergeW3CCollection like tests/import-json.test.js, without a DOM)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/app-env.js';
import { plainAnnotation, group } from './support/survey-samples.js';
import { recordNameChange, recordGroupChange } from '../js/annotation-tools/history.js';

const { state } = await import('../js/state.js');
const { buildAnnotationJSON } = await import('../js/export/export-json.js');
const { mergeW3CCollection } = await import('../js/export/import-json.js');
const { newDefaultGroup } = await import('../js/annotation-tools/groups.js');

const T1 = '2026-11-01T09:00:00.000Z';
const T2 = '2026-11-02T09:00:00.000Z';
const T3 = '2026-11-03T09:00:00.000Z';
const T4 = '2026-11-04T09:00:00.000Z';
const clone = (v) => structuredClone(v);

function setSession({ groups, annotations }) {
    state.modelFileName = 'wall.glb';
    state.modelHash = 'abc123';
    state.modelFrameOrigin = null;
    state.modelInfo = { entries: [], metadata: null };
    state.groups = groups;
    state.annotations = annotations;
    state.alignments = [];
    state.defaultAlignmentId = null;
}

// The JSON-LD the session would export (the session is left in state).
function exportSession(session) {
    setSession(clone(session));
    return JSON.parse(buildAnnotationJSON());
}

// Imports a file into a fresh copy of a session; returns the merge result.
function importInto(session, file) {
    setSession(clone(session));
    return mergeW3CCollection(clone(file));
}

const wall = () => state.annotations.find(a => a.uuid === 'w3');
const wallOf = (session) => session.annotations.find(a => a.uuid === 'w3');
const groupUuid = () => state.groups.find(g => g.id === wall().groupId).uuid;

// Both sessions start from the same file: "Wall 3" in Phase I.
function base() {
    const ann = plainAnnotation({ id: 10, uuid: 'w3', groupId: 1, entryTime: T1 });
    ann.name = 'Wall 3';
    return { groups: [group(1, 'g1', 'Phase I'), group(2, 'g2', 'Phase II')], annotations: [ann] };
}

test('a move to another group reaches the other session, whoever imports whose file', () => {
    const a = base();
    const b = base();
    recordGroupChange(wallOf(b), 2, b.groups, { now: T2, changedBy: 'Bob' });
    wallOf(b).groupId = 2;
    const fileA = exportSession(a);
    const fileB = exportSession(b);

    // The file names the group left by uuid and name, with time and author.
    assert.deepEqual(fileB.first.items[0]['meshnotes:groupVersions'], [{
        'meshnotes:groupUuid': 'g1', 'meshnotes:groupName': 'Phase I', 'meshnotes:savedAt': T2,
        'meshnotes:changedBy': { type: 'Person', name: 'Bob' }
    }]);

    const r1 = importInto(a, fileB);
    assert.equal(groupUuid(), 'g2');
    assert.equal(r1.merged, 1);
    const historyInA = clone(wall().groupVersions);

    const r2 = importInto(b, fileA);
    assert.equal(groupUuid(), 'g2');
    assert.equal(r2.unchanged, 1);
    assert.deepEqual(wall().groupVersions, historyInA);

    // A newer entry in A's copy no longer undoes B's move (before 1.6.6 it did).
    const a2 = base();
    wallOf(a2).entries.push({ id: 99, uuid: 'w3-e2', description: 'Later note', author: 'Alice', timestamp: T3, links: [] });
    const fileA2 = exportSession(a2);
    importInto(b, fileA2);
    assert.equal(groupUuid(), 'g2');
    assert.equal(wall().entries.length, 2);
});

test('two renames: both sessions end with the later name, and the other name is kept', () => {
    const a = base();
    const b = base();
    recordNameChange(wallOf(a), 'Wall 3 (north)', { now: T2, changedBy: 'Alice' });
    wallOf(a).name = 'Wall 3 (north)';
    recordNameChange(wallOf(b), 'Wall 3a', { now: T3, changedBy: 'Bob' });
    wallOf(b).name = 'Wall 3a';
    const fileA = exportSession(a);
    const fileB = exportSession(b);

    importInto(a, fileB);
    const inA = clone(wall());
    importInto(b, fileA);
    const inB = clone(wall());
    assert.equal(inA.name, 'Wall 3a');
    assert.equal(inB.name, 'Wall 3a');
    assert.deepEqual(inA.nameVersions, inB.nameVersions);
    assert.deepEqual(inA.nameVersions.map(v => [v.value, v.savedAt, v.changedBy]), [
        ['Wall 3', T2, 'Alice'], ['Wall 3', T3, 'Bob'], ['Wall 3 (north)', T3, 'Bob']
    ]);

    // Exchanging the merged files again changes nothing.
    setSession({ groups: clone(a.groups), annotations: [clone(inA)] });
    const mergedA = JSON.parse(buildAnnotationJSON());
    importInto({ groups: clone(b.groups), annotations: [clone(inB)] }, mergedA);
    assert.deepEqual(wall().nameVersions, inB.nameVersions);
    assert.equal(wall().name, 'Wall 3a');
});

test('a group renamed and recoloured in one session reaches the other; visibility stays local', () => {
    const a = base();
    const b = base();
    Object.assign(b.groups[0], { name: 'Phase 1', color: '#ff0000', modified: T2, visible: false });
    const fileB = exportSession(b);
    assert.equal(fileB['meshnotes:groups'][0].id, 'urn:meshnotes:group:g1');
    assert.equal(fileB['meshnotes:groups'][0].modified, T2);
    assert.equal('modified' in fileB['meshnotes:groups'][1], false);

    importInto(a, fileB);
    const g1 = state.groups.find(g => g.uuid === 'g1');
    assert.deepEqual([g1.name, g1.color, g1.modified, g1.visible], ['Phase 1', '#ff0000', T2, true]);

    // The other way round, the unchanged copy does not undo the rename.
    const fileA = exportSession(a);
    importInto(b, fileA);
    const g1b = state.groups.find(g => g.uuid === 'g1');
    assert.deepEqual([g1b.name, g1b.color, g1b.visible], ['Phase 1', '#ff0000', false]);

    // A later local edit wins over an older one in the file.
    const c = base();
    Object.assign(c.groups[0], { name: 'Phase One', modified: T4 });
    importInto(c, fileB);
    assert.equal(state.groups.find(g => g.uuid === 'g1').name, 'Phase One');
});

test('a group history from before 1.6.6 reads as moves from an unknown group and is written without groupId', () => {
    const old = exportSession(base());
    old['meshnotes:groups'][0].id = 1;                       // numeric ids, as written before 1.6.6
    old['meshnotes:groups'][1].id = 2;
    old.first.items[0]['meshnotes:groupVersions'] = [{ groupId: 7, 'meshnotes:savedAt': T2 }];
    setSession({ groups: [], annotations: [] });
    mergeW3CCollection(clone(old));
    assert.deepEqual(wall().groupVersions, [{ groupUuid: null, groupName: null, savedAt: T2 }]);
    assert.equal(groupUuid(), 'g1');
    const again = JSON.parse(buildAnnotationJSON());
    assert.deepEqual(again.first.items[0]['meshnotes:groupVersions'], [{ 'meshnotes:savedAt': T2 }]);
});

// ============ The Default group a new session starts with ============

const SKYPHOS_DEFAULT = 'edb35332-6d02-4bec-bd45-da2d09446a7d';
const SKYPHOS_DAMAGES = 'f84b4b71-ca33-4081-9b15-be78013356fa';

// A file shaped like the skyphos example on Zenodo (MeshNotes 1.6.2): numeric
// group ids and classes, an annotation in the Default group and one in
// "damages".
function skyphos162() {
    const groups = [
        group(1791295972595, SKYPHOS_DEFAULT, 'Default', { color: '#EDC040' }),
        group(1791295972598, SKYPHOS_DAMAGES, 'damages', { color: '#b95750' })
    ];
    const file = exportSession({ groups, annotations: [
        plainAnnotation({ id: 1, uuid: 'rim', groupId: groups[0].id }),
        plainAnnotation({ id: 2, uuid: 'chip', groupId: groups[1].id })
    ] });
    file.generator['schema:version'] = '1.6.2';
    file['meshnotes:groups'].forEach((g, i) => { g.id = groups[i].id; });
    file.stylesheet.value = groups.map(g => `.group-${g.id} { color: ${g.color}; }`).join('\n');
    file.first.items.forEach(item => {
        const g = groups.find(x => x.uuid === item['meshnotes:groupUuid']);
        item.target.styleClass = `group-${g.id}`;
    });
    return file;
}

// A new session (start-up, Clear): only the Default group MeshNotes makes.
// Build the file to import first: exportSession() replaces the session.
function newSession() {
    setSession({ groups: [newDefaultGroup()], annotations: [] });
    return state.groups[0];
}

const ann = (uuid) => state.annotations.find(a => a.uuid === uuid);
const item = (file, uuid) => file.first.items.find(i => i.id === `urn:meshnotes:annotation:${uuid}`);

test('a new session\'s Default group takes the uuid of the file\'s Default group, so import and export keep it (skyphos, 1.6.2 file)', () => {
    const file = skyphos162();
    const local = newSession();
    assert.equal(local.autoCreated, true);
    assert.notEqual(local.uuid, SKYPHOS_DEFAULT);
    mergeW3CCollection(file);
    assert.equal(state.groups.filter(g => g.name === 'Default').length, 1);
    assert.equal(state.groups[0], local, 'the session\'s own group, not a second Default');
    assert.equal(local.uuid, SKYPHOS_DEFAULT);
    assert.equal('autoCreated' in local, false);
    assert.equal(ann('rim').groupId, local.id);

    const text = buildAnnotationJSON();
    assert.equal(text.includes('autoCreated'), false, 'the marker is never exported');
    const out = JSON.parse(text);
    const [def, damages] = out['meshnotes:groups'];
    assert.equal(def.id, `urn:meshnotes:group:${SKYPHOS_DEFAULT}`);
    assert.equal(def['meshnotes:uuid'], SKYPHOS_DEFAULT);
    assert.equal(damages['meshnotes:uuid'], SKYPHOS_DAMAGES);
    assert.ok(out.stylesheet.value.includes(`.group-${SKYPHOS_DEFAULT} { color: #EDC040; }`));
    assert.equal(item(out, 'rim')['meshnotes:groupUuid'], SKYPHOS_DEFAULT);
    assert.equal(item(out, 'rim').target.styleClass, `group-${SKYPHOS_DEFAULT}`);

    // The export opened in a new session again, as an autosave restore or a
    // share link does: the uuid stays.
    const again = newSession();
    mergeW3CCollection(clone(out));
    assert.equal(again.uuid, SKYPHOS_DEFAULT);
    assert.equal(JSON.parse(buildAnnotationJSON())['meshnotes:groups'][0]['meshnotes:uuid'], SKYPHOS_DEFAULT);
});

test('the session\'s Default group keeps its uuid once touched; visibility, opacity and the sidebar flags do not count', () => {
    const file = skyphos162();
    const keeps = (why, prepare) => {
        const local = newSession();
        const own = local.uuid;
        prepare(local);
        mergeW3CCollection(clone(file));
        assert.equal(local.uuid, own, why);
        assert.equal(ann('rim').groupId, local.id, `${why}: the file's Default group merges into it`);
        assert.equal('autoCreated' in local, false, why);
    };
    keeps('an annotation in it', local => {
        state.annotations.push(plainAnnotation({ id: 50, uuid: 'own', groupId: local.id }));
    });
    keeps('a group history naming it', local => {
        state.groups.push(group(51, 'finds', 'Finds'));
        const moved = plainAnnotation({ id: 52, uuid: 'moved', groupId: 51 });
        moved.groupVersions = [{ groupUuid: local.uuid, groupName: 'Default', savedAt: T1 }];
        state.annotations.push(moved);
    });
    keeps('its colour changed', local => {
        Object.assign(local, { color: '#123456', modified: T1 });
    });
    keeps('a group named Default made by hand', local => {
        delete local.autoCreated;
    });

    // Hidden, faded, labels off, collapsed: the uuid is taken, the view stays local.
    const local = newSession();
    Object.assign(local, { visible: false, opacity: 0.4, labelsVisible: false, collapsed: true });
    mergeW3CCollection(clone(file));
    assert.equal(local.uuid, SKYPHOS_DEFAULT);
    assert.deepEqual([local.visible, local.opacity, local.labelsVisible, local.collapsed], [false, 0.4, false, true]);
});

test('two files with a Default group each: the first file\'s uuid stays, also when its Default group is empty', () => {
    const fileB = exportSession({
        groups: [group(1, 'dddddddd-0000-4000-8000-00000000000b', 'Default')],
        annotations: [plainAnnotation({ id: 1, uuid: 'b1', groupId: 1 })]
    });
    for (const emptyDefault of [false, true]) {
        const fileA = skyphos162();
        if (emptyDefault) fileA.first.items = fileA.first.items.filter(i => i['meshnotes:groupUuid'] !== SKYPHOS_DEFAULT);
        const local = newSession();
        mergeW3CCollection(fileA);
        mergeW3CCollection(clone(fileB));
        const defaults = state.groups.filter(g => g.name === 'Default');
        assert.equal(defaults.length, 1);
        assert.equal(defaults[0], local);
        assert.equal(local.uuid, SKYPHOS_DEFAULT);
        assert.equal(ann('b1').groupId, local.id);
        assert.equal(item(JSON.parse(buildAnnotationJSON()), 'b1')['meshnotes:groupUuid'], SKYPHOS_DEFAULT);
    }
});
