// js/metadata/metadata-io.js - Metadata JSON and PDF export/import
import { state, APP_VERSION } from '../state.js';
import { showStatus } from '../utils/helpers.js';
import { TEMPLATES, DATA_MANAGEMENT_GUIDELINE, createEmptyMetadata, getMetadataStats, normalizeMetadata, SUBJECT_KINDS, DEFAULT_SUBJECT_KIND, METADATA_SPEC } from './templates.js';
import { updateMetadataDisplay, openMetadataPopup } from './metadata-ui.js';

// ============ JSON Export ============

/**
 * Exports metadata as a JSON file for re-importing.
 * If metadata is empty, exports the empty template.
 * The wrapper (metadata specification §3) names the producer with its version,
 * like the annotation collection's generator, and binds the report to the
 * loaded model by file name and SHA-256 (each left out when not known).
 */
export function downloadMetadataJSON() {
    const metadata = state.modelInfo.metadata || createEmptyMetadata();
    const exportObj = {
        generator: {
            type: 'Software',
            name: 'MeshNotes',
            'schema:version': APP_VERSION,
            homepage: 'https://meshnotes.org'
        },
        type: 'MetadataReport',
        exported: new Date().toISOString(),
        model: state.modelFileName || undefined,
        'meshnotes:modelSha256': state.modelHash || undefined,
        metadata: metadata
    };

    const json = JSON.stringify(exportObj, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    const baseName = state.modelFileName
        ? state.modelFileName.replace(/\.[^.]+$/, '')
        : 'metadata';
    link.download = `${baseName}-metadata.json`;
    link.href = url;
    link.click();

    URL.revokeObjectURL(url);
    showStatus('Metadata JSON exported');
}

// ============ JSON Import ============

/**
 * Imports metadata from a JSON file.
 * Replaces current metadata after user confirmation.
 * @param {File} file
 */
export function importMetadataJSON(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);

            // Validate structure
            if (!data.metadata || !data.metadata.sections || !Array.isArray(data.metadata.sections)) {
                showStatus('Invalid metadata file: missing sections');
                return;
            }

            // A report made for another model file (both checksums known and
            // different): ask first, but allow it, as for survey alignments.
            const fileHash = data['meshnotes:modelSha256'];
            if (fileHash && state.modelHash && fileHash !== state.modelHash) {
                const name = data.model ? ` (${data.model})` : '';
                if (!confirm(`This metadata report was exported for a different model file${name}. Import it anyway?`)) {
                    return;
                }
            }

            // Check if current metadata has any filled fields
            const { filled } = getMetadataStats(state.modelInfo.metadata);
            if (filled > 0) {
                if (!confirm('This will replace the current metadata. Continue?')) {
                    return;
                }
            }

            // Apply imported metadata (normalized: legacy label-keyed files are
            // mapped to the current id-keyed structure, all values preserved).
            state.modelInfo.metadata = normalizeMetadata(data.metadata);
            updateMetadataDisplay();
            showStatus('Metadata imported successfully');

            // Re-open popup to show updated data
            openMetadataPopup();
        } catch (err) {
            console.error('Metadata import error:', err);
            showStatus('Failed to import metadata: invalid JSON');
        }
    };
    reader.readAsText(file);
}

// ============ Fillable PDF Export (pdf-lib) ============

// Layout constants in PDF points (1pt = 1/72 inch, A4 = 595.28 x 841.89)
const PT = {
    pageWidth: 595.28,
    pageHeight: 841.89,
    margin: 42.52,         // ~15mm
    labelWidth: 170,       // ~60mm
    lineHeight: 20,        // single-line field height
    multilineHeight: 54,   // multiline field height (3 lines)
    sectionGap: 14,
    fieldGap: 3,           // vertical gap between fields
    labelFieldGap: 6,      // horizontal gap between label and field box
    fontSize: 9,
    sectionFontSize: 12,
    titleFontSize: 16,
    guidelineFontSize: 7,
    hintFontSize: 6.5,     // field hint printed beneath its label
    hintLineHeight: 8,
    footerFontSize: 7
};
PT.contentWidth = PT.pageWidth - 2 * PT.margin;
PT.fieldWidth = PT.contentWidth - PT.labelWidth - PT.labelFieldGap;
PT.fieldX = PT.margin + PT.labelWidth + PT.labelFieldGap;

/**
 * Exports metadata as a fillable PDF form using pdf-lib.
 * All fields are always present. Pre-populated if values exist.
 */
export async function downloadMetadataPDF() {
    if (!window.PDFLib) {
        showStatus('pdf-lib not loaded');
        return;
    }

    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;

    const metadata = state.modelInfo.metadata || createEmptyMetadata();
    const templateId = metadata.template || '3d-documentation';
    const template = TEMPLATES[templateId];
    if (!template) {
        showStatus('Unknown template');
        return;
    }

    try {
        const pdfDoc = await PDFDocument.create();
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
        const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
        const form = pdfDoc.getForm();

        const gold = rgb(170 / 255, 129 / 255, 1 / 255);
        const black = rgb(0, 0, 0);
        const gray = rgb(0.47, 0.47, 0.47);
        const lightGray = rgb(0.7, 0.7, 0.7);
        const hintGray = rgb(0.63, 0.63, 0.63);

        // cursorY tracks position from the TOP of the page (increases downward)
        let page = pdfDoc.addPage([PT.pageWidth, PT.pageHeight]);
        let cursorY = PT.margin;
        let fieldCounter = 0;

        // Convert top-down cursorY to pdf-lib y (from bottom)
        const fromTop = (topY) => PT.pageHeight - topY;

        // Get a new page if not enough space remaining
        const ensureSpace = (needed) => {
            if (cursorY + needed > PT.pageHeight - PT.margin - 30) { // 30pt reserved for footer
                page = pdfDoc.addPage([PT.pageWidth, PT.pageHeight]);
                cursorY = PT.margin;
            }
        };

        // Breaks text into lines no wider than maxWidth (a single word longer
        // than that keeps a line of its own).
        const wrapText = (text, f, size, maxWidth) => {
            const lines = [];
            let line = '';
            for (const word of String(text).split(/\s+/).filter(Boolean)) {
                const candidate = line ? `${line} ${word}` : word;
                if (!line || f.widthOfTextAtSize(candidate, size) <= maxWidth) {
                    line = candidate;
                } else {
                    lines.push(line);
                    line = word;
                }
            }
            if (line) lines.push(line);
            return lines;
        };

        // Draws a label + fillable form field and advances cursorY. The hint is
        // printed in small grey type beneath the label; the field itself is
        // filled only with a real value, so an unfilled field stays empty
        // instead of carrying the hint as its content. When an authority `uri`
        // is present, prints it as a small read-only line below the field.
        const drawFormField = (key, value, hint, multiline, uri) => {
            const fieldHeight = multiline ? PT.multilineHeight : PT.lineHeight;
            const hasUri = uri && uri.trim();
            const hintLines = hint ? wrapText(hint, font, PT.hintFontSize, PT.labelWidth - 4) : [];

            // Height of the row: the field (and its URI line) on the right,
            // the label and its hint lines on the left.
            const rightHeight = fieldHeight + PT.fieldGap + (hasUri ? 11 : 0);
            const leftHeight = hintLines.length
                ? PT.fontSize + 3 + hintLines.length * PT.hintLineHeight + 2 + PT.fieldGap
                : 0;
            const rowHeight = Math.max(rightHeight, leftHeight);

            ensureSpace(rowHeight);
            const rowTop = cursorY;

            // Label — baseline aligned near the top of the field
            page.drawText(key, {
                x: PT.margin,
                y: fromTop(rowTop + PT.fontSize + 3),
                size: PT.fontSize,
                font: fontBold,
                color: black
            });

            // Hint lines beneath the label
            hintLines.forEach((line, i) => {
                page.drawText(line, {
                    x: PT.margin,
                    y: fromTop(rowTop + PT.fontSize + 3 + (i + 1) * PT.hintLineHeight),
                    size: PT.hintFontSize,
                    font: font,
                    color: gray
                });
            });

            // Fillable text field — positioned with bottom-left in pdf-lib coords
            const fieldBottomY = fromTop(rowTop + fieldHeight);
            const uniqueName = `field_${fieldCounter++}`;

            const textField = form.createTextField(uniqueName);
            textField.addToPage(page, {
                x: PT.fieldX,
                y: fieldBottomY,
                width: PT.fieldWidth,
                height: fieldHeight,
                borderWidth: 0.5,
                borderColor: lightGray
            });

            textField.setFontSize(PT.fontSize);
            if (multiline) {
                textField.enableMultiline();
            }

            if (value && value.trim()) {
                textField.setText(value);
            }

            // Authority URI (read-only display, when present)
            if (hasUri) {
                page.drawText(uri.trim(), {
                    x: PT.fieldX,
                    y: fromTop(rowTop + fieldHeight + PT.fieldGap + 7),
                    size: 7,
                    font: fontMono,
                    color: gray
                });
            }

            cursorY = rowTop + rowHeight;
        };

        // ---- Title ----
        page.drawText('3D Documentation \u2014 Metadata Report', {
            x: PT.margin,
            y: fromTop(cursorY + PT.titleFontSize),
            size: PT.titleFontSize,
            font: fontBold,
            color: black
        });
        cursorY += PT.titleFontSize + 8;

        // Model filename
        if (state.modelFileName) {
            page.drawText(`Model: ${state.modelFileName}`, {
                x: PT.margin,
                y: fromTop(cursorY + 10),
                size: 10,
                font: font,
                color: gray
            });
            cursorY += 18;
        }

        // Subject kind (document-level): an interactive dropdown that sets the
        // CIDOC CRM root class. Defaults to the E24 umbrella on an empty form.
        {
            const kindId = metadata.subjectKind || DEFAULT_SUBJECT_KIND;
            const kindOptions = SUBJECT_KINDS.map(k => `${k.label} \u2014 ${k.crm}`);
            let kindIdx = SUBJECT_KINDS.findIndex(k => k.id === kindId);
            if (kindIdx < 0) kindIdx = SUBJECT_KINDS.findIndex(k => k.id === DEFAULT_SUBJECT_KIND);
            if (kindIdx < 0) kindIdx = 0;

            ensureSpace(PT.lineHeight + PT.fieldGap);
            page.drawText('Subject kind', {
                x: PT.margin,
                y: fromTop(cursorY + PT.fontSize + 3),
                size: PT.fontSize,
                font: fontBold,
                color: black
            });
            const ddBottomY = fromTop(cursorY + PT.lineHeight);
            const dropdown = form.createDropdown('subject_kind');
            dropdown.setOptions(kindOptions);
            dropdown.select(kindOptions[kindIdx]);
            dropdown.addToPage(page, {
                x: PT.fieldX,
                y: ddBottomY,
                width: PT.fieldWidth,
                height: PT.lineHeight,
                borderWidth: 0.5,
                borderColor: lightGray,
                font: font
            });
            // setFontSize needs the field's /DA entry, which addToPage creates;
            // call it afterwards (guarded so a stray build can't abort export).
            try { dropdown.setFontSize(PT.fontSize); } catch (e) { /* keep auto size */ }
            cursorY += PT.lineHeight + PT.fieldGap;
        }

        // Conformance note (document-level, fine print)
        page.drawText(
            `Conforms to MeshNotes Metadata Format v1 \u2014 ${METADATA_SPEC.replace(/^https?:\/\//, '')}`,
            {
                x: PT.margin,
                y: fromTop(cursorY + 8),
                size: 8,
                font: fontItalic,
                color: gray
            }
        );
        cursorY += 16;

        // Gold separator line
        page.drawLine({
            start: { x: PT.margin, y: fromTop(cursorY) },
            end: { x: PT.margin + PT.contentWidth, y: fromTop(cursorY) },
            thickness: 1.5,
            color: gold
        });
        cursorY += PT.sectionGap;

        // ---- Sections ----
        for (let si = 0; si < metadata.sections.length; si++) {
            const section = metadata.sections[si];
            const templateSection = template.sections.find(s => s.id === section.id);

            ensureSpace(30);

            // Section header
            page.drawText(section.title, {
                x: PT.margin,
                y: fromTop(cursorY + PT.sectionFontSize),
                size: PT.sectionFontSize,
                font: fontBold,
                color: gold
            });
            cursorY += PT.sectionFontSize + 3;

            // Section underline
            page.drawLine({
                start: { x: PT.margin, y: fromTop(cursorY) },
                end: { x: PT.margin + PT.contentWidth, y: fromTop(cursorY) },
                thickness: 0.75,
                color: gold
            });
            cursorY += PT.sectionGap;

            // Template fields
            for (let fi = 0; fi < section.fields.length; fi++) {
                const field = section.fields[fi];
                const def = templateSection
                    ? templateSection.fields.find(f => f.id === field.id)
                    : null;
                const hint = def ? def.hint : '';
                const multiline = def ? def.multiline : false;
                const label = def ? def.label : (field.label || field.id);

                drawFormField(label, field.value, hint, multiline, field.uri);
            }

            // Custom fields
            if (section.customFields) {
                for (const field of section.customFields) {
                    drawFormField(field.label || 'Custom', field.value, '', false, field.uri);
                }
            }

            cursorY += PT.sectionGap;
        }

        // ---- Data Management guideline ----
        ensureSpace(60);

        page.drawText('Data Management', {
            x: PT.margin,
            y: fromTop(cursorY + PT.sectionFontSize),
            size: PT.sectionFontSize,
            font: fontBold,
            color: gold
        });
        cursorY += PT.sectionFontSize + 3;

        page.drawLine({
            start: { x: PT.margin, y: fromTop(cursorY) },
            end: { x: PT.margin + PT.contentWidth, y: fromTop(cursorY) },
            thickness: 0.75,
            color: gold
        });
        cursorY += PT.sectionGap;

        const guidelineLines = DATA_MANAGEMENT_GUIDELINE.split('\n');
        for (const line of guidelineLines) {
            ensureSpace(12);
            page.drawText(line.replace(/\t/g, '    '), {
                x: PT.margin,
                y: fromTop(cursorY + PT.guidelineFontSize),
                size: PT.guidelineFontSize,
                font: fontMono,
                color: gray
            });
            cursorY += PT.guidelineFontSize + 3;
        }

        // ---- Footer on every page ----
        const pages = pdfDoc.getPages();
        for (const p of pages) {
            p.drawText(
                'Generated by MeshNotes \u2014 https://github.com/NilsSchnorr/MeshNotes',
                { x: PT.margin, y: 22, size: PT.footerFontSize, font: fontItalic, color: hintGray }
            );
            p.drawText(
                'For questions about the report, please contact: Nils Schnorr, nils.schnorr@uni-saarland.de',
                { x: PT.margin, y: 13, size: PT.footerFontSize, font: fontItalic, color: hintGray }
            );
        }

        // ---- Save ----
        const pdfBytes = await pdfDoc.save();
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        const baseName = state.modelFileName
            ? state.modelFileName.replace(/\.[^.]+$/, '')
            : 'metadata';
        link.download = `${baseName}-metadata-report.pdf`;
        link.href = url;
        link.click();
        URL.revokeObjectURL(url);

        showStatus('Metadata PDF exported');

    } catch (err) {
        console.error('PDF export error:', err);
        showStatus('PDF export failed: ' + err.message);
    }
}
