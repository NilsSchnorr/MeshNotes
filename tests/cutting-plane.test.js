// tests/cutting-plane.test.js - Cutting plane orientation and the gizmo's axis views
// The plane takes the camera's orientation at spawn (no roll, normal towards
// the viewer), snaps onto a world axis when the view lies within 0.01° of one,
// and the profile is drawn as seen from the side the camera is on. A click on a
// view axis of the gizmo leaves the camera exactly on the axis: pending orbit
// inertia is dropped and the camera lands on the axis when the animation ends.
// Loads the browser modules through tests/support/app-env.js and calls only the
// data functions, never the renderer. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/app-env.js';

const THREE = await import('three');
const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
const { nearestWorldAxis, planeOrientationFromCamera, isViewingBackSide, profileAxes } =
    await import('../js/annotation-tools/cutting-plane.js');
const { flushOrbitInertia, landCameraOnAxis, updateViewHelper } = await import('../js/core/camera.js');
const { state } = await import('../js/state.js');

const rad = THREE.MathUtils.degToRad;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// atan2 form: accurate for tiny angles, where acos is not
const angle = (a, b) => Math.atan2(new THREE.Vector3().crossVectors(a, b).length(), a.dot(b));
const local = (q, x, y, z) => V(x, y, z).applyQuaternion(q);

// Perspective camera at `dir` from the origin, looking at it with Y up, as
// OrbitControls leaves it
function cameraFrom(dir, Camera = THREE.PerspectiveCamera) {
    const cam = Camera === THREE.PerspectiveCamera
        ? new THREE.PerspectiveCamera(60, 1.5, 0.01, 100)
        : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    cam.position.copy(dir).setLength(5);
    cam.lookAt(0, 0, 0);
    return cam;
}

// Unit vector `a` radians off `axis`, turned by `psi` around it
function offAxis(axis, a, psi) {
    const ref = Math.abs(axis.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
    const p = new THREE.Vector3().crossVectors(axis, ref).normalize();
    const q = new THREE.Vector3().crossVectors(axis, p);
    return axis.clone().multiplyScalar(Math.cos(a))
        .addScaledVector(p, Math.sin(a) * Math.cos(psi))
        .addScaledVector(q, Math.sin(a) * Math.sin(psi));
}

// The six gizmo views in Three.js coordinates (display Z-up: +Y up, -Z = +Y),
// with the plane frame expected after the snap: normal n towards the viewer,
// u = screen right, v = screen up. Top and Bottom sit 1e-6 rad off the
// vertical towards +Z, as OrbitControls leaves them.
const VIEWS = {
    Front:  { dir: V(0, 0, 1),  n: V(0, 0, 1),  u: V(1, 0, 0),  v: V(0, 1, 0) },
    Back:   { dir: V(0, 0, -1), n: V(0, 0, -1), u: V(-1, 0, 0), v: V(0, 1, 0) },
    Right:  { dir: V(1, 0, 0),  n: V(1, 0, 0),  u: V(0, 0, -1), v: V(0, 1, 0) },
    Left:   { dir: V(-1, 0, 0), n: V(-1, 0, 0), u: V(0, 0, 1),  v: V(0, 1, 0) },
    Top:    { dir: V(0, Math.cos(1e-6), Math.sin(1e-6)),  n: V(0, 1, 0),  u: V(1, 0, 0), v: V(0, 0, -1) },
    Bottom: { dir: V(0, -Math.cos(1e-6), Math.sin(1e-6)), n: V(0, -1, 0), u: V(1, 0, 0), v: V(0, 0, 1) },
};

test('nearestWorldAxis: signed axis within the tolerance, else null', () => {
    assert.deepEqual(nearestWorldAxis(offAxis(V(0, 0, -1), rad(0.005), 1), rad(0.01)).toArray(), [0, 0, -1]);
    assert.deepEqual(nearestWorldAxis(offAxis(V(0, 1, 0), rad(0.005), 2), rad(0.01)).toArray(), [0, 1, 0]);
    assert.equal(nearestWorldAxis(offAxis(V(1, 0, 0), rad(0.02), 3), rad(0.01)), null);
});

test('plane takes the camera orientation: normal towards the viewer, right and up of the screen', () => {
    const cam = cameraFrom(V(3, 2, 4));
    const q = planeOrientationFromCamera(cam.quaternion);
    assert.ok(angle(local(q, 1, 0, 0), local(cam.quaternion, 1, 0, 0)) < 1e-12, 'u = screen right');
    assert.ok(angle(local(q, 0, 1, 0), local(cam.quaternion, 0, 1, 0)) < 1e-12, 'v = screen up');
    assert.ok(angle(local(q, 0, 0, 1), cam.position.clone().normalize()) < 1e-12, 'normal towards the camera');
    assert.ok(Math.abs(local(q, 1, 0, 0).y) < 1e-12, 'u is horizontal');
});

test('Front view: the plane never turns by more than the view is off the axis (regression)', () => {
    // The former shortest-arc rotation from +Z was undefined for a normal along
    // -Z: deviations far below anything visible turned the plane by any angle.
    // Now the plane's right axis is the screen's, or the exact axis once the
    // view snaps, so it differs from the screen's by at most the deviation.
    for (const a of [1e-12, 1e-9, 1e-7, 1e-5, rad(0.05), rad(1)]) {
        for (let k = 0; k < 8; k++) {
            const cam = cameraFrom(offAxis(V(0, 0, 1), a, k * Math.PI / 4));
            const q = planeOrientationFromCamera(cam.quaternion);
            const turn = angle(local(q, 1, 0, 0), local(cam.quaternion, 1, 0, 0));
            assert.ok(turn <= a + 1e-12, `deviation ${a} rad, direction ${k}: turned by ${turn}`);
        }
    }
});

function assertFrame(q, view, what) {
    for (const [axis, want] of [[local(q, 0, 0, 1), view.n], [local(q, 1, 0, 0), view.u], [local(q, 0, 1, 0), view.v]]) {
        assert.ok(axis.distanceTo(want) < 1e-12, `${what}: ${axis.toArray()} vs ${want.toArray()}`);
    }
}

test('views within 0.01° of a gizmo axis snap exactly onto it', () => {
    for (const [name, view] of Object.entries(VIEWS)) {
        assertFrame(planeOrientationFromCamera(cameraFrom(view.dir).quaternion), view, `${name} as the gizmo leaves it`);
        if (name === 'Top' || name === 'Bottom') {
            // Straight down or up, the screen's right depends on the side the
            // camera leans to; the gizmo leaves it leaning towards +Z
            const dir = V(0, Math.sign(view.dir.y) * Math.cos(rad(0.005)), Math.sin(rad(0.005)));
            assertFrame(planeOrientationFromCamera(cameraFrom(dir).quaternion), view, `${name}, 0.005° off`);
            continue;
        }
        for (let k = 0; k < 4; k++) {
            const cam = cameraFrom(offAxis(view.dir, rad(0.005), k * Math.PI / 2));
            assertFrame(planeOrientationFromCamera(cam.quaternion), view, `${name}, 0.005° off, direction ${k}`);
        }
    }
});

test('a view straight down keeps the screen orientation it has: only the normal snaps', () => {
    // Orbited onto the top from the back (-Z side): the screen shows south up
    const cam = cameraFrom(V(0, Math.cos(1e-6), -Math.sin(1e-6)));
    const q = planeOrientationFromCamera(cam.quaternion);
    assertFrame(q, { n: V(0, 1, 0), u: V(-1, 0, 0), v: V(0, 0, 1) }, 'top seen from the back');
});

test('views more than 0.01° off an axis are left as they are', () => {
    const cam = cameraFrom(offAxis(V(1, 0, 0), rad(0.02), 0.7));
    const q = planeOrientationFromCamera(cam.quaternion);
    assert.ok(angle(local(q, 0, 0, 1), cam.position.clone().normalize()) < 1e-12);
    assert.ok(Math.abs(angle(local(q, 0, 0, 1), V(1, 0, 0)) - rad(0.02)) < 1e-12);
});

test('profile is drawn from the camera side: as on screen from the front, mirrored left-right from the back', () => {
    const front = cameraFrom(V(0, 0, 1));
    const q = planeOrientationFromCamera(front.quaternion);
    const n = local(q, 0, 0, 1);
    const origin = V(0, 0, 0);

    assert.equal(isViewingBackSide(front, origin, n), false);
    const a = profileAxes(q, false);
    assert.ok(a.uAxis.distanceTo(local(front.quaternion, 1, 0, 0)) < 1e-12, 'u = screen right');
    assert.ok(a.vAxis.distanceTo(local(front.quaternion, 0, 1, 0)) < 1e-12, 'v = screen up');

    const back = cameraFrom(V(0, 0, -1));
    assert.equal(isViewingBackSide(back, origin, n), true);
    const b = profileAxes(q, true);
    assert.ok(b.uAxis.distanceTo(local(back.quaternion, 1, 0, 0)) < 1e-12, 'from the back, u = that screen\'s right');
    assert.ok(b.vAxis.distanceTo(a.vAxis) < 1e-12, 'up stays up');

    // Orthographic cameras are judged by their viewing direction
    assert.equal(isViewingBackSide(cameraFrom(V(0, 0, 1), THREE.OrthographicCamera), origin, n), false);
    assert.equal(isViewingBackSide(cameraFrom(V(0, 0, -1), THREE.OrthographicCamera), origin, n), true);
});

// Minimal stand-in for the canvas OrbitControls listens on
class FakeElement {
    constructor() { this.listeners = {}; this.style = {}; this.clientHeight = 1000; this.clientWidth = 1500; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
    fire(type, e) {
        for (const fn of [...(this.listeners[type] || [])]) {
            fn({ preventDefault() {}, pointerId: 1, pointerType: 'mouse', button: 0, ctrlKey: false, metaKey: false, shiftKey: false, ...e });
        }
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    getRootNode() { return this; }
}

// Orbit drag released at speed, as before a quick click on the gizmo
function orbitWithInertia() {
    const camera = new THREE.PerspectiveCamera(60, 1.5, 0.01, 100);
    camera.position.set(3, 2, 4);
    const el = new FakeElement();
    const controls = new OrbitControls(camera, el);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.update();
    el.fire('pointerdown', { clientX: 500, clientY: 500 });
    for (let i = 1; i <= 20; i++) {
        el.fire('pointermove', { clientX: 500 + 8 * i, clientY: 500 + 2.4 * i });
        controls.update();
    }
    el.fire('pointerup', {});
    return { camera, controls };
}

test('flushOrbitInertia drops the pending orbit without moving the camera', () => {
    const drifting = orbitWithInertia();
    const before = drifting.camera.position.clone();
    for (let i = 0; i < 600; i++) drifting.controls.update();
    assert.ok(angle(before, drifting.camera.position) > rad(1), 'without the flush the camera keeps turning');

    const { camera, controls } = orbitWithInertia();
    const pose = camera.position.clone();
    flushOrbitInertia(controls);
    assert.ok(camera.position.equals(pose), 'the flush itself does not move the camera');
    for (let i = 0; i < 600; i++) controls.update();
    assert.ok(camera.position.distanceTo(pose) < 1e-12, 'nothing left to carry the camera on');
});

test('landCameraOnAxis puts the camera exactly on the nearest axis at the same distance', () => {
    const target = V(1, -2, 0.5);
    const camera = new THREE.PerspectiveCamera();
    camera.position.copy(target).add(V(3e-4, 5, -2e-4));
    const r = camera.position.distanceTo(target);
    landCameraOnAxis(camera, target);
    assert.deepEqual(camera.position.clone().sub(target).toArray(), [0, r, 0]);
});

test('updateViewHelper: the camera ends exactly on the axis when the gizmo animation stops', () => {
    const { camera, controls } = orbitWithInertia();
    flushOrbitInertia(controls);
    state.camera = camera;
    state.controls = controls;
    // Stand-in ViewHelper whose animation stops next to the +X axis
    state.viewHelper = {
        animating: true,
        update() {
            camera.position.copy(controls.target).add(V(5, 1e-4, -1e-4));
            this.animating = false;
        }
    };
    updateViewHelper(1 / 60);
    for (let i = 0; i < 600; i++) controls.update();
    const forward = V(0, 0, -1).applyQuaternion(camera.quaternion);
    assert.ok(angle(camera.position.clone().sub(controls.target), V(1, 0, 0)) < 1e-14, 'position on the axis');
    assert.ok(angle(forward, V(-1, 0, 0)) < 1e-14, 'looking along the axis');
    state.viewHelper = null;
});
