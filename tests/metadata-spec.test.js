// tests/metadata-spec.test.js - templates.js and the metadata specification say the same
// The CIDOC CRM paths, subject kinds and authority fields live twice: as
// descriptors in js/metadata/templates.js and as the crosswalk of
// spec/metadata/v1/index.html (§5-§7). Nothing reads the field paths at run
// time, so only this test notices when the two drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEMPLATES, SUBJECT_KINDS } from '../js/metadata/templates.js';

const SPEC = readFileSync(new URL('../spec/metadata/v1/index.html', import.meta.url), 'utf8');

const decode = (html) => html
    .replace(/<[^>]+>/g, '')
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

// The part of the specification between two headings.
function part(from, to) {
    const start = SPEC.indexOf(from);
    const end = SPEC.indexOf(to, start + 1);
    assert.ok(start >= 0 && end > start, `spec part ${from}`);
    return SPEC.slice(start, end);
}

// Table rows of a part as arrays of decoded cells, header rows left out.
function rows(html) {
    return [...html.matchAll(/<tr>(.*?)<\/tr>/gs)]
        .filter(m => !m[1].includes('<th>'))
        .map(m => [...m[1].matchAll(/<td>(.*?)<\/td>/gs)].map(c => decode(c[1])));
}

// Every template field, with the id of its section.
const FIELDS = TEMPLATES['3d-documentation'].sections
    .flatMap(s => s.fields.map(f => ({ ...f, section: s.id })));

const objectTier = rows(part('<h3>6.1', '<h3>6.2'));
const digitizationTier = rows(part('<h3>6.2', '<h3>6.3'));
const tierPaths = new Map([
    ...objectTier.map(([id, path]) => [id, path]),
    ...digitizationTier.map(([id, event, path]) => [id, event === '—' ? path : `${event} ${path}`])
]);

test('every subject kind has the CRM class of §5', () => {
    const kinds = new Map(rows(part('<h2>5.', '<h2>6.')).map(([id, cls]) => [id.replace(/ \(default\)$/, ''), cls]));
    assert.deepEqual([...kinds.keys()].sort(), SUBJECT_KINDS.map(k => k.id).sort());
    for (const k of SUBJECT_KINDS) assert.equal(k.crm, kinds.get(k.id), k.id);
});

test('every field path of §6.1 and §6.2 is the field\'s crm descriptor', () => {
    for (const [id, path] of tierPaths) {
        const defs = FIELDS.filter(f => f.id === id);
        assert.equal(defs.length, 1, `${id} is one template field`);
        assert.equal(defs[0].crm, path, id);
    }
});

test('a field outside the §6.1/§6.2 tables maps to P3 and is named in §6', () => {
    const section6 = part('<h2>6.', '<h2>7.');
    for (const f of FIELDS) {
        if (tierPaths.has(f.id)) continue;
        if (f.crm) assert.match(f.crm, /^P3 has note/, `${f.id}: ${f.crm}`);
        assert.ok(section6.includes(`<code>${f.id}</code>`), `${f.id} is named in §6`);
    }
});

test('the authority fields are those of §7, with the recommended vocabulary', () => {
    const vocab = { aat: 'Getty AAT', period: 'PeriodO', gazetteer: 'Gazetteer' };
    const section7 = new Map(rows(part('<h2>7.', '<h2>8.')).map(([id, recommended]) => [id, recommended]));
    const withAuthority = FIELDS.filter(f => f.authority);
    assert.deepEqual(withAuthority.map(f => f.id).sort(), [...section7.keys()].sort());
    for (const f of withAuthority) assert.equal(vocab[f.authority.kind], section7.get(f.id), f.id);
});

test('§6.1 names a vocabulary only for fields with an authority URI', () => {
    for (const [id, , , vocabulary] of objectTier) {
        const field = FIELDS.find(f => f.id === id);
        assert.equal(vocabulary !== '—', Boolean(field.authority), `${id}: ${vocabulary}`);
    }
});
