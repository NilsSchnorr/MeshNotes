// tests/metadata-normalize.test.js - normalizeMetadata keeps what it does not know
// The metadata specification asks a consumer to preserve unknown members on
// round-trip (§2, §8). normalizeMetadata runs on every import (annotation
// file, metadata JSON, autosave, share link), so whatever it drops is lost at
// the next export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMetadata, normalizeMetadata } from '../js/metadata/templates.js';

const section = (md, id) => md.sections.find(s => s.id === id);
const field = (md, sectionId, fieldId) => section(md, sectionId).fields.find(f => f.id === fieldId);

// A current block with members MeshNotes does not know at every level.
function extendedBlock() {
    const md = createEmptyMetadata();
    md.subjectKind = 'object';
    md['x:recordedBy'] = { name: 'A. Person', orcid: 'https://orcid.org/0000-0000-0000-0000' };
    const context = section(md, 'object_context');
    context['x:sectionNote'] = 'checked';
    const type = field(md, 'object_context', 'object_type');
    type.value = 'skyphos';
    type.uri = 'http://vocab.getty.edu/aat/300043171';
    type['x:sameAs'] = ['http://www.wikidata.org/entity/Q1'];
    context.fields.push({ id: 'future_field', label: 'Future Field', value: 'later', uri: 'http://example.org/f', 'x:extra': 1 });
    context.customFields.push({ label: 'Ware', value: 'ESA', uri: 'http://example.org/ware', 'x:match': 'exact' });
    md.sections.push({ id: 'future_section', title: 'Future Section', fields: [{ id: 'f1', label: 'F1', value: 'v' }], customFields: [], 'x:order': 9 });
    return md;
}

test('unknown members survive at every level', () => {
    const out = normalizeMetadata(structuredClone(extendedBlock()));
    assert.deepEqual(out['x:recordedBy'], { name: 'A. Person', orcid: 'https://orcid.org/0000-0000-0000-0000' });
    assert.equal(section(out, 'object_context')['x:sectionNote'], 'checked');
    const type = field(out, 'object_context', 'object_type');
    assert.equal(type.value, 'skyphos');
    assert.equal(type.uri, 'http://vocab.getty.edu/aat/300043171');
    assert.deepEqual(type['x:sameAs'], ['http://www.wikidata.org/entity/Q1']);
    assert.deepEqual(section(out, 'object_context').customFields[0],
        { label: 'Ware', value: 'ESA', uri: 'http://example.org/ware', 'x:match': 'exact' });
    const future = section(out, 'future_section');
    assert.equal(future['x:order'], 9);
    assert.deepEqual(future.fields, [{ id: 'f1', label: 'F1', value: 'v' }]);
});

test('a field with an id the template does not know stays a field with that id', () => {
    const out = normalizeMetadata(structuredClone(extendedBlock()));
    assert.deepEqual(field(out, 'object_context', 'future_field'),
        { id: 'future_field', label: 'Future Field', value: 'later', uri: 'http://example.org/f', 'x:extra': 1 });
    assert.equal(section(out, 'object_context').customFields.length, 1);
});

test('normalizing twice changes nothing, and copies are independent', () => {
    const raw = extendedBlock();
    const once = normalizeMetadata(raw);
    assert.deepEqual(normalizeMetadata(structuredClone(once)), once);
    raw['x:recordedBy'].name = 'changed';
    raw.sections.find(s => s.id === 'object_context').fields.find(f => f.id === 'object_type')['x:sameAs'].push('x');
    assert.equal(once['x:recordedBy'].name, 'A. Person');
    assert.equal(field(once, 'object_context', 'object_type')['x:sameAs'].length, 1);
});

test('members the normalizer reads are not copied twice', () => {
    const out = normalizeMetadata({
        'dcterms:conformsTo': 'https://meshnotes.org/spec/metadata/v1/',
        'meshnotes:subjectKind': 'site',
        sections: [{ id: 'general', title: 'General Information', fields: [{ id: 'project_title', label: 'Old label', value: 'P' }] }]
    });
    assert.equal(out.subjectKind, 'site');
    assert.equal(out['meshnotes:subjectKind'], undefined);
    const title = field(out, 'general', 'project_title');
    assert.deepEqual(title, { id: 'project_title', label: 'Project Title', value: 'P' });
});

test('legacy label-keyed blocks still map onto the template', () => {
    const out = normalizeMetadata({
        template: '3d-documentation',
        sections: [{
            title: 'Object Context',
            fields: [
                { key: 'Material', value: 'marble' },
                { key: 'Unknown Old Field', value: 'kept', 'x:legacy': true }
            ],
            customFields: [{ key: 'Ware', value: 'ESA' }]
        }]
    });
    assert.equal(field(out, 'object_context', 'material').value, 'marble');
    assert.deepEqual(section(out, 'object_context').customFields, [
        { label: 'Unknown Old Field', value: 'kept', 'x:legacy': true },
        { label: 'Ware', value: 'ESA' }
    ]);
    assert.equal(out.subjectKind, 'mixed');
    assert.equal(out['dcterms:conformsTo'], 'https://meshnotes.org/spec/metadata/v1/');
});
