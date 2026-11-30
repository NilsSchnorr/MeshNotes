// tests/views-plate.test.js - Six-view plate: the six cameras and the two projections
// The cameras must be the standard views (Front from display -Y, as in
// Blender; Top and Bottom with X running left to right, as in Front), and the
// cells must follow third-angle or first-angle projection. Both the plate
// export and the PDF report's Axis Views page take their views from
// getPlateFraming(), so these checks cover all three outputs. Loads the
// browser modules through tests/support/app-env.js and calls only the data
// functions, never the renderer. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/app-env.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) { this.map.set(key, String(value)); }
    removeItem(key) { this.map.delete(key); }
    get length() { return this.map.size; }
    key(i) { return [...this.map.keys()][i] ?? null; }
}
globalThis.localStorage = new MemoryStorage();

const THREE = await import('three');
const { PLATE_VIEWS, PLATE_LAYOUTS, PLATE_COLS, PLATE_ROWS, getPlateViews, getPlateFraming } =
    await import('../js/export/views-plate.js');
const { setPlateProjection } = await import('../js/core/lighting.js');
const { state, dom } = await import('../js/state.js');

const PROJECTIONS = ['third', 'first'];

// Internal Three.js Y-up to MeshNotes' Z-up display space (a Z-up model is
// loaded with rotation.x = -PI/2): display = (x, -z, y).
const toDisplay = v => new THREE.Vector3(v.x, -v.z, v.y);

/** Rounded components, with -0 folded into 0 so deepEqual compares cleanly. */
const axis = v => [v.x, v.y, v.z].map(n => Math.round(n) + 0);

/**
 * Where a view's camera sits and which way its image points, in display
 * space: `from` is the side the camera looks from, `right` and `up` the
 * directions of the image's right edge and top edge.
 */
function viewBasis(view) {
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.up.copy(view.up);
    cam.position.copy(view.dir).multiplyScalar(3);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    return {
        from: toDisplay(view.dir),
        right: toDisplay(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion)),
        up: toDisplay(new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion))
    };
}

test('each camera is the standard view, as in Blender', () => {
    const expected = {
        Front:  { from: [0, -1, 0], right: [1, 0, 0],  up: [0, 0, 1] },
        Back:   { from: [0, 1, 0],  right: [-1, 0, 0], up: [0, 0, 1] },
        Left:   { from: [-1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] },
        Right:  { from: [1, 0, 0],  right: [0, 1, 0],  up: [0, 0, 1] },
        Top:    { from: [0, 0, 1],  right: [1, 0, 0],  up: [0, 1, 0] },
        Bottom: { from: [0, 0, -1], right: [1, 0, 0],  up: [0, -1, 0] }
    };
    assert.deepEqual(PLATE_VIEWS.map(v => v.name).sort(), Object.keys(expected).sort());
    for (const view of PLATE_VIEWS) {
        const b = viewBasis(view);
        assert.deepEqual(
            { from: axis(b.from), right: axis(b.right), up: axis(b.up) },
            expected[view.name],
            view.name
        );
    }
});

test('wAxis and hAxis name the axes across and up each image', () => {
    // In internal space, which is what the bounding box is measured in.
    const name = v => ['x', 'y', 'z'][axis(v).findIndex(n => n !== 0)];
    for (const view of PLATE_VIEWS) {
        const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
        cam.up.copy(view.up);
        cam.position.copy(view.dir).multiplyScalar(3);
        cam.lookAt(0, 0, 0);
        assert.equal(name(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion)), view.wAxis, `${view.name} wAxis`);
        assert.equal(name(new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion)), view.hAxis, `${view.name} hAxis`);
    }
});

test('both projections fill the cross with Front at its centre', () => {
    for (const projection of PROJECTIONS) {
        const views = getPlateViews(projection);
        const cells = views.map(v => `${v.col},${v.row}`).sort();
        assert.deepEqual(cells, ['0,1', '1,0', '1,1', '1,2', '2,1', '3,1'], projection);
        assert.ok(views.every(v => v.col < PLATE_COLS && v.row < PLATE_ROWS), projection);
        const front = views.find(v => v.name === 'Front');
        assert.deepEqual([front.col, front.row], [1, 1], projection);
    }
    assert.deepEqual(Object.keys(PLATE_LAYOUTS).sort(), ['first', 'third']);
});

// Third-angle places each view on the side it is seen from: the cell to the
// right of a view shows the object from that view's right-hand side, the cell
// above Front from Front's top. First-angle places it on the opposite side.
for (const [projection, sign] of [['third', 1], ['first', -1]]) {
    test(`${projection}-angle: every neighbour sits on the ${sign > 0 ? 'side it is seen from' : 'opposite side'}`, () => {
        const views = getPlateViews(projection);
        const at = (col, row) => views.find(v => v.col === col && v.row === row);
        const pairs = [];
        for (let c = 0; c < PLATE_COLS - 1; c++) pairs.push([at(c, 1), at(c + 1, 1), 'right']);
        pairs.push([at(1, 1), at(1, 0), 'up'], [at(1, 1), at(1, 2), 'down']);

        for (const [view, neighbour, side] of pairs) {
            const b = viewBasis(view);
            const towards = side === 'right' ? b.right : side === 'up' ? b.up : b.up.clone().negate();
            assert.deepEqual(
                axis(viewBasis(neighbour).from),
                axis(towards.multiplyScalar(sign)),
                `${neighbour.name} ${side} of ${view.name}`
            );
        }
    });
}

test('third-angle folds the box open to the right of Front, first-angle mirrors it', () => {
    // Third-angle: walking round the object to the right of Front meets Right,
    // then Back. First-angle swaps the sides around Front; Back stays at the
    // right-hand end in both.
    const order = projection => {
        const views = getPlateViews(projection);
        const strip = views.filter(v => v.row === 1).sort((a, b) => a.col - b.col).map(v => v.name);
        const column = views.filter(v => v.col === 1).sort((a, b) => a.row - b.row).map(v => v.name);
        return { strip, column };
    };
    assert.deepEqual(order('third'), {
        strip: ['Left', 'Front', 'Right', 'Back'],
        column: ['Top', 'Front', 'Bottom']
    });
    assert.deepEqual(order('first'), {
        strip: ['Right', 'Front', 'Left', 'Back'],
        column: ['Bottom', 'Front', 'Top']
    });
    // Anything unknown is the third-angle default.
    assert.deepEqual(getPlateViews(undefined), getPlateViews('third'));
    assert.deepEqual(getPlateViews('bogus'), getPlateViews('third'));
});

test('getPlateFraming tiles the net in both projections and follows the setting', () => {
    const saved = { model: state.currentModel, projection: state.plateProjection };
    // Internal extents 1 x 2 x 3, so every axis is distinguishable.
    state.currentModel = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3));
    const dims = { x: 1, y: 2, z: 3 };
    const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

    try {
        for (const projection of PROJECTIONS) {
            const framing = getPlateFraming({ projection });
            const margin = framing.cols[1] - dims.x; // twice the pad around Front
            assert.ok(margin > 0, projection);

            // Columns sz | sx | sz | sx and rows sz | sy | sz in either projection.
            [dims.z, dims.x, dims.z, dims.x].forEach((d, c) => near(framing.cols[c], d + margin, `${projection} col ${c}`));
            [dims.z, dims.y, dims.z].forEach((d, r) => near(framing.rows[r], d + margin, `${projection} row ${r}`));

            // Every view fills its cell exactly: the net packs without slack.
            for (const v of framing.views) {
                near(v.halfW * 2, framing.cols[v.col], `${projection} ${v.name} width`);
                near(v.halfH * 2, framing.rows[v.row], `${projection} ${v.name} height`);
            }
        }

        // Without an override the Settings choice decides, for the plate and
        // the report's square grid alike.
        const cells = framing => Object.fromEntries(framing.views.map(v => [v.name, [v.col, v.row]]));
        for (const projection of PROJECTIONS) {
            state.plateProjection = projection;
            assert.deepEqual(cells(getPlateFraming()), PLATE_LAYOUTS[projection], `net, ${projection}`);
            assert.deepEqual(cells(getPlateFraming({ mode: 'square' })), PLATE_LAYOUTS[projection], `square, ${projection}`);
        }
    } finally {
        state.currentModel = saved.model;
        state.plateProjection = saved.projection;
    }
});

test('setPlateProjection stores the choice and falls back to third-angle', () => {
    dom.settingsPlateProjection = { value: '' };
    const saved = state.plateProjection;
    try {
        assert.equal(saved, 'third', 'state default');

        setPlateProjection('first');
        assert.equal(state.plateProjection, 'first');
        assert.equal(localStorage.getItem('meshnotes_plateProjection'), 'first');
        assert.equal(dom.settingsPlateProjection.value, 'first');

        setPlateProjection('something-else');
        assert.equal(state.plateProjection, 'third');
        assert.equal(localStorage.getItem('meshnotes_plateProjection'), 'third');
        assert.equal(dom.settingsPlateProjection.value, 'third');
    } finally {
        state.plateProjection = saved;
        localStorage.removeItem('meshnotes_plateProjection');
    }
});
