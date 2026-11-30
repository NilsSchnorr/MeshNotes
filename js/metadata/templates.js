// js/metadata/templates.js - Metadata report templates

/**
 * URL of the published MeshNotes Metadata Format specification that the
 * metadata block declares conformance to (see createEmptyMetadata).
 */
export const METADATA_SPEC = 'https://meshnotes.org/spec/metadata/v1/';

/**
 * Subject kinds. The chosen kind only determines the CIDOC CRM root class the
 * documented subject is declared to be when the metadata is interpreted as CRM;
 * it does NOT change which fields appear (all sections/fields always show, all
 * optional). The default is the safe umbrella E24, so nothing is ever
 * mis-asserted when the user does not choose.
 * See https://meshnotes.org/spec/metadata/v1/ section "Subject kind".
 */
export const SUBJECT_KINDS = [
    { id: 'object', label: 'Movable object', crm: 'E22 Human-Made Object' },
    { id: 'feature', label: 'Architectural feature / installation', crm: 'E25 Human-Made Feature' },
    { id: 'building', label: 'Building / monument', crm: 'E25 Human-Made Feature' },
    { id: 'site', label: 'Site / excavation area / city', crm: 'E27 Site' },
    { id: 'landscape', label: 'Natural feature / landscape', crm: 'E26 Physical Feature' },
    { id: 'mixed', label: 'Mixed / unspecified', crm: 'E24 Physical Human-Made Thing' }
];

export const DEFAULT_SUBJECT_KIND = 'mixed';

/** Returns the CRM root class for a subject-kind id, defaulting to the E24 umbrella. */
export function getSubjectKindCrm(kindId) {
    const k = SUBJECT_KINDS.find(s => s.id === kindId);
    return k ? k.crm : 'E24 Physical Human-Made Thing';
}

/**
 * 3D Documentation metadata template.
 * Covers photogrammetry, structured light, LiDAR, and TLS workflows.
 *
 * Each field has a stable `id` (the permanent machine identifier, never
 * changed once published) and a `label` (the human-readable display name,
 * freely editable/translatable). Storage and export key on `id`; the label
 * travels alongside for readability. `hint` is shown as a placeholder, and
 * fields with `multiline: true` render as <textarea> instead of <input>.
 *
 * Optional descriptors:
 *  - `authority`: drives the optional authority-URI input ({ kind, label, placeholder }).
 *  - `crm`: the CIDOC CRM property path this field maps to, as written in the
 *    crosswalk of https://meshnotes.org/spec/metadata/v1/ (§6), for a future
 *    RDF exporter. No code reads it yet, and nothing is exported from it.
 *    Fields without a `crm` default to P3 has note. tests/metadata-spec.test.js
 *    keeps these paths, the subject kinds and the authority fields in step
 *    with the specification.
 *
 * All fields are optional — a blank field simply carries an empty value.
 */
export const TEMPLATES = {
    '3d-documentation': {
        name: '3D Documentation',
        sections: [
            {
                id: 'general',
                title: 'General Information',
                fields: [
                    { id: 'project_title', label: 'Project Title', hint: '' },
                    { id: 'project_description', label: 'Project Description', hint: '', multiline: true },
                    { id: 'documentation_purpose', label: 'Documentation Purpose', hint: 'e.g., as part of a larger project, conservation, research' },
                    { id: 'fieldwork_timeline', label: 'Fieldwork Timeline', hint: 'Dates and times of documentation', crm: 'digitization event → P4 has time-span → E52 Time-Span' },
                    { id: 'location', label: 'Location', hint: 'Country, city, building, coordinates', authority: { kind: 'gazetteer', label: 'Gazetteer URI', placeholder: 'https://gazetteer.dainst.org/place/...' }, crm: 'digitization event → P7 took place at → E53 Place' },
                    { id: 'object', label: 'Object', hint: 'Name and/or short description', crm: 'subject → P1 is identified by → E41 Appellation' },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'object_context',
                title: 'Object Context',
                fields: [
                    { id: 'object_type', label: 'Object Type / Classification', hint: 'e.g., vessel, coin, sculpture, architectural element', authority: { kind: 'aat', label: 'Getty AAT URI', placeholder: 'http://vocab.getty.edu/aat/...' }, crm: 'subject → P2 has type → E55 Type' },
                    { id: 'material', label: 'Material', hint: 'e.g., marble, bronze, ceramic, mixed', authority: { kind: 'aat', label: 'Getty AAT URI', placeholder: 'http://vocab.getty.edu/aat/...' }, crm: 'subject → P45 consists of → E57 Material' },
                    { id: 'dimensions', label: 'Dimensions', hint: 'Physical dimensions of the object (L × W × H), units', crm: 'subject → P43 has dimension → E54 Dimension' },
                    { id: 'dating_period', label: 'Dating / Period', hint: 'e.g., 2nd c. BCE, La Tène D1, Augustan', authority: { kind: 'period', label: 'PeriodO URI', placeholder: 'http://n2t.net/ark:/99152/p0...' }, crm: 'subject → P108i was produced by → E12 Production → P4 has time-span → E52 Time-Span' },
                    { id: 'find_spot', label: 'Find Spot / Provenance', hint: 'Site name or place', authority: { kind: 'gazetteer', label: 'Gazetteer URI', placeholder: 'https://gazetteer.dainst.org/place/...' }, crm: 'subject → P53 has former or current location → E53 Place' },
                    { id: 'stratigraphic_context', label: 'Stratigraphic Context', hint: 'Excavation unit, SU number, trench, grid square', crm: 'P3 has note (future CRMarchaeo target)' },
                    { id: 'excavation_reference', label: 'Excavation / Project Reference', hint: 'Project name, campaign year, director' },
                    { id: 'current_location', label: 'Current Location', hint: 'Repository, museum, storeroom', crm: 'subject → P55 has current location → E53 Place' },
                    { id: 'inventory_number', label: 'Inventory Number', hint: 'Collection or accession number', crm: 'subject → P1 is identified by → E42 Identifier' },
                    { id: 'conservation_state', label: 'Conservation State', hint: 'e.g., intact, fragmentary, restored, surface corrosion', crm: 'subject → P44 has condition → E3 Condition State' },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'capture',
                title: 'Capture Metadata',
                fields: [
                    { id: 'documentation_method', label: 'Documentation Method', hint: 'e.g., photogrammetry, structured light, LiDAR, TLS', crm: 'digitization event → P32 used general technique → E55 Type' },
                    { id: 'capture_operator', label: 'Capture Operator', hint: 'Name(s), role(s), contact if needed', crm: 'digitization event → P14 carried out by → E21 Person' },
                    { id: 'instrument', label: 'Instrument/Device', hint: 'Camera model or scanner model/brand', crm: 'digitization event → P16 used specific object → D8 Digital Device' },
                    { id: 'lens', label: 'Lens', hint: 'If applicable' },
                    { id: 'iso', label: 'ISO', hint: 'If applicable' },
                    { id: 'aperture', label: 'f/', hint: 'If applicable' },
                    { id: 'focal_length', label: 'mm', hint: 'If applicable' },
                    { id: 'filter', label: 'Filter', hint: 'If applicable' },
                    { id: 'color_card', label: 'Color Card', hint: 'If applicable' },
                    { id: 'scan_resolution', label: 'Scan Resolution / Point Spacing', hint: 'If applicable' },
                    { id: 'working_distance', label: 'Working Distance', hint: 'If applicable' },
                    { id: 'calibration', label: 'Calibration', hint: 'e.g., lens calibration, scanner calibration before session' },
                    { id: 'number_of_captures', label: 'Number of Captures', hint: 'Images, scans, or stations' },
                    { id: 'registration_method', label: 'Registration Method', hint: 'e.g., target-based, cloud-to-cloud, chunk alignment', crm: 'digitization event → P32 used general technique → E55 Type' },
                    { id: 'lighting_conditions', label: 'Sun / Weather / Lighting', hint: 'e.g., high noon, indoor, overcast' },
                    { id: 'technical_notes', label: 'Technical Notes', hint: 'e.g., rotary table, fixed angles, scan overlap', multiline: true },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'reference',
                title: 'Reference Metadata',
                fields: [
                    { id: 'referenced_by', label: 'Referenced by', hint: 'GPS, scalebars, GCPs, total station, etc.' },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'processing',
                title: 'Processing Metadata',
                fields: [
                    { id: 'image_preprocessing', label: 'Image Preprocessing', hint: 'Only in exceptional cases' },
                    { id: 'processing_operator', label: 'Processing Operator', hint: 'Name(s), role(s), contact if needed', crm: 'processing event → P14 carried out by → E21 Person' },
                    { id: 'software', label: 'Software(s)', hint: '', crm: 'processing event → L23 used software or firmware → D14 Software' },
                    { id: 'versions', label: 'Version(s)', hint: '' },
                    { id: 'algorithm_parameters', label: 'Algorithm Parameters', hint: 'Not needed if processing report is available', multiline: true },
                    { id: 'workflow_description', label: 'Workflow Description', hint: 'Not needed if processing report is available', multiline: true },
                    { id: 'model_details', label: 'Model Details', hint: 'Coordinate system, scale, units, mesh density, texture resolution, file formats', multiline: true, crm: 'P3 has note (on the D9 Data Object)' },
                    { id: 'postprocessing_information', label: 'Postprocessing Information', hint: 'Versions, iterations, changes during/after processing', multiline: true },
                    { id: 'quality_summary', label: 'Quality Summary', hint: 'e.g., polygon count, RMS error, completeness estimate, texture resolution', multiline: true },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'paradata',
                title: 'Paradata',
                fields: [
                    { id: 'method_rationale', label: 'Method Rationale', hint: 'Why was this capture method chosen? (e.g., object size, surface properties, time/budget, accuracy requirements)', multiline: true, crm: 'P3 has note (paradata; future CRMinf)' },
                    { id: 'sources_consulted', label: 'Sources Consulted', hint: 'Publications, reports, excavation records, comparanda that informed decisions', multiline: true, crm: 'P3 has note (paradata; future CRMinf)' },
                    { id: 'interpretive_decisions', label: 'Interpretive Decisions', hint: 'What is evidenced vs. hypothesised? Were conflicting sources resolved?', multiline: true, crm: 'P3 has note (paradata; future CRMinf)' },
                    { id: 'known_limitations', label: 'Known Limitations', hint: 'e.g., inaccessible areas, reflective surfaces, time constraints, incomplete coverage', multiline: true, crm: 'P3 has note (paradata; future CRMinf)' },
                    { id: 'uncertainty_notes', label: 'Uncertainty Notes', hint: 'Per-region or general assessment of reliability and completeness', multiline: true, crm: 'P3 has note (paradata; future CRMinf)' },
                    { id: 'additional_notes', label: 'Additional Notes', hint: '', multiline: true }
                ]
            },
            {
                id: 'legal',
                title: 'Legal',
                fields: [
                    { id: 'project_lead', label: 'Project Lead', hint: 'Name(s), role(s), contact if needed', crm: 'project activity → P14 carried out by → E21 Person' },
                    { id: 'funding', label: 'Funding', hint: 'If applicable' },
                    { id: 'copyright', label: 'Copyright', hint: 'If applicable', crm: 'subject → P104 is subject to → E30 Right' },
                    { id: 'acknowledgments', label: 'Acknowledgments', hint: 'If applicable', multiline: true }
                ]
            }
        ]
    }
};

/**
 * The Data Management guideline text.
 * Static, non-editable — included in PDF downloads and displayed in MeshNotes.
 */
export const DATA_MANAGEMENT_GUIDELINE = `Project File Management Structure:
(Needs to be executed at the beginning of the project since relocating folders later on is not recommended)

YYYY-MM-DD_Project (folder)
\t- 01_Processing (folder)
\t\t- software data (e.g. .psx and .files; saved as "YYYY-MM-DD_Project")
\t- 02_Images (folder)
\t\t- images (Usually .jpg, if needed also raw)
\t- 03_Data (folder)
\t\t- external data (GPS-references, etc.)
\t\t- metadata-report (this document)
\t\t- processing-report (e.g. Agisoft report)
\t- 04_Exports (folder)
\t\t- final models
\t\t- other exported data`;

/**
 * Creates an empty metadata object from a template.
 * Carries the format conformance target and the default subject kind; fields
 * carry their stable id and current display label; values start empty.
 * @param {string} templateId - Template identifier
 * @returns {object|null} Metadata object with empty values, or null if template not found
 */
export function createEmptyMetadata(templateId = '3d-documentation') {
    const template = TEMPLATES[templateId];
    if (!template) return null;

    return {
        'dcterms:conformsTo': METADATA_SPEC,
        template: templateId,
        subjectKind: DEFAULT_SUBJECT_KIND,
        sections: template.sections.map(section => ({
            id: section.id,
            title: section.title,
            fields: section.fields.map(f => ({
                id: f.id,
                label: f.label,
                value: ''
            })),
            customFields: []
        }))
    };
}

/**
 * Looks up the template definition for a field by stable ids, returning its
 * current label, hint, multiline flag, authority and crm descriptors.
 * @param {string} templateId
 * @param {string} sectionId
 * @param {string} fieldId
 * @returns {object|null} field definition or null
 */
export function getFieldDefinition(templateId, sectionId, fieldId) {
    const template = TEMPLATES[templateId];
    if (!template) return null;
    const section = template.sections.find(s => s.id === sectionId);
    if (!section) return null;
    const field = section.fields.find(f => f.id === fieldId);
    return field || null;
}

// Members normalizeMetadata reads itself, per level. Every other member is
// carried over unchanged, as the metadata specification asks of a consumer
// (§2, §8: preserve unknown members on round-trip), so a block written by a
// later MeshNotes, or extended by another tool, loses nothing here.
const KNOWN_BLOCK_KEYS = new Set(['dcterms:conformsTo', 'template', 'subjectKind', 'meshnotes:subjectKind', 'sections']);
const KNOWN_SECTION_KEYS = new Set(['id', 'title', 'label', 'fields', 'customFields']);
const KNOWN_FIELD_KEYS = new Set(['id', 'label', 'key', 'value', 'uri']);

// Copies the members of `from` that are not in `known` onto `to`, without
// overwriting anything `to` already has.
function copyUnknownMembers(from, to, known) {
    if (!from || typeof from !== 'object') return;
    for (const [key, value] of Object.entries(from)) {
        if (known.has(key) || Object.prototype.hasOwnProperty.call(to, key)) continue;
        to[key] = (value !== null && typeof value === 'object') ? JSON.parse(JSON.stringify(value)) : value;
    }
}

/**
 * Normalizes any metadata object (current or legacy) into the current
 * id-keyed structure, preserving all values.
 *
 * Legacy files (pre-2a) keyed sections by their English title and fields by
 * their English label (the old `key`). This maps those back to stable ids via
 * the template; a legacy field that cannot be matched is preserved as a
 * custom field. A field that carries an `id` this template does not know (a
 * field added by a later version, spec §8) stays a field with that id. An
 * unknown section is kept as a section of its own. Members this function does
 * not know, at every level, are carried over unchanged, so no user data is
 * ever lost. New (id-keyed) files pass through unchanged apart from being
 * completed against the current template. The conformance target and subject
 * kind are preserved when present and defaulted otherwise.
 *
 * @param {object} raw - A metadata object in any version's shape
 * @returns {object} A metadata object in the current structure
 */
export function normalizeMetadata(raw) {
    const templateId = (raw && raw.template) || '3d-documentation';
    const result = createEmptyMetadata(templateId);
    if (!result) return raw || null;
    if (!raw || !Array.isArray(raw.sections)) return result;

    // Preserve a declared conformance target if present (else keep the default).
    if (raw['dcterms:conformsTo']) result['dcterms:conformsTo'] = raw['dcterms:conformsTo'];

    // Preserve a declared subject kind if it is a known kind (else keep default).
    const rawKind = raw.subjectKind || raw['meshnotes:subjectKind'];
    if (rawKind && SUBJECT_KINDS.some(k => k.id === rawKind)) result.subjectKind = rawKind;

    const template = TEMPLATES[templateId];

    const pushCustom = (targetSection, label, value, uri, rawEntry) => {
        if (!targetSection.customFields) targetSection.customFields = [];
        const entry = { label: label || 'Field', value: value || '' };
        if (uri) entry.uri = uri;
        copyUnknownMembers(rawEntry, entry, KNOWN_FIELD_KEYS);
        targetSection.customFields.push(entry);
    };

    // Places one raw field into a result section: onto the matching template
    // field; as a field of its own when it carries an id the template does not
    // know; as a custom field when it is a legacy label-keyed field without a
    // match.
    const placeField = (target, tplSection, rawField) => {
        let fieldId = rawField.id;
        if (!fieldId && tplSection) {
            const label = rawField.label || rawField.key;
            const tplField = tplSection.fields.find(f => f.label === label || f.id === label);
            fieldId = tplField ? tplField.id : null;
        }

        const value = rawField.value || '';
        const uri = rawField.uri;

        const tf = fieldId ? target.fields.find(f => f.id === fieldId) : null;
        if (tf) {
            tf.value = value;
            if (uri) tf.uri = uri;
            copyUnknownMembers(rawField, tf, KNOWN_FIELD_KEYS);
        } else if (rawField.id) {
            const kept = { id: rawField.id, label: rawField.label || rawField.id, value };
            if (uri) kept.uri = uri;
            copyUnknownMembers(rawField, kept, KNOWN_FIELD_KEYS);
            target.fields.push(kept);
        } else {
            pushCustom(target, rawField.label || rawField.key, value, uri, rawField);
        }
    };

    for (const rawSection of raw.sections) {
        // Match section by stable id first, then by title/label (legacy).
        const target = result.sections.find(s =>
            (rawSection.id && s.id === rawSection.id) ||
            (rawSection.title && s.title === rawSection.title) ||
            (rawSection.label && s.title === rawSection.label)
        );

        if (!target) {
            // Unknown section: keep it as a section of its own so nothing is lost.
            const preserved = {
                id: rawSection.id || 'imported_' + (rawSection.title || rawSection.label || 'section')
                    .toString().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
                title: rawSection.title || rawSection.label || 'Imported Section',
                fields: [],
                customFields: []
            };
            for (const rf of (rawSection.fields || [])) placeField(preserved, null, rf);
            for (const cf of (rawSection.customFields || [])) {
                pushCustom(preserved, cf.label || cf.key, cf.value, cf.uri, cf);
            }
            copyUnknownMembers(rawSection, preserved, KNOWN_SECTION_KEYS);
            result.sections.push(preserved);
            continue;
        }

        const tplSection = template.sections.find(s => s.id === target.id) || null;

        for (const rawField of (rawSection.fields || [])) placeField(target, tplSection, rawField);

        // Carry custom fields (legacy `key` -> `label`).
        for (const cf of (rawSection.customFields || [])) {
            pushCustom(target, cf.label || cf.key, cf.value, cf.uri, cf);
        }

        copyUnknownMembers(rawSection, target, KNOWN_SECTION_KEYS);
    }

    copyUnknownMembers(raw, result, KNOWN_BLOCK_KEYS);
    return result;
}

/**
 * Returns the total number of fields and the number of filled fields.
 * @param {object} metadata - The metadata object from state
 * @returns {{ total: number, filled: number }}
 */
export function getMetadataStats(metadata) {
    if (!metadata || !metadata.sections) return { total: 0, filled: 0 };
    let total = 0;
    let filled = 0;
    for (const section of metadata.sections) {
        for (const field of section.fields) {
            total++;
            if (field.value && field.value.trim()) filled++;
        }
        if (section.customFields) {
            for (const field of section.customFields) {
                total++;
                if (field.value && field.value.trim()) filled++;
            }
        }
    }
    return { total, filled };
}
