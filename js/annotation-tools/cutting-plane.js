// js/annotation-tools/cutting-plane.js — Cutting plane profile extraction tool
import * as THREE from 'three';
import { state, dom } from '../state.js';
import { showStatus } from '../utils/helpers.js';

// ============ Reusable Objects (avoid GC pressure) ============
const _planeNormal = new THREE.Vector3();
const _planePoint = new THREE.Vector3();
const _edge = new THREE.Vector3();
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _intersectPoint = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _mouse = new THREE.Vector2();

// ============ Constants ============
const PLANE_COLOR = 0x4A90D9;
const PLANE_OPACITY = 0.25;
const PLANE_EDGE_COLOR = 0x4A90D9;
const INTERSECTION_COLOR = 0xFF4444;
const INTERSECTION_LINE_WIDTH = 3;
const SNAP_ANGLE_DEG = 15;

// A plane spawned while the view lies within this angle of a world axis snaps
// onto that axis exactly. After a click on a view axis of the gizmo the camera
// is on the axis to within 1e-14° for the side views and 6e-5° for Top and
// Bottom (OrbitControls never looks exactly straight down); a view orbited by
// hand practically never comes this close.
const AXIS_SNAP_TOLERANCE_DEG = 0.01;

// Endpoint welding tolerance for contour chaining, expressed as a fraction of the
// model's largest absolute coordinate magnitude. Two intersection endpoints closer
// together than this are treated as the same contour node. See chainSegments2D().
const WELD_TOLERANCE_FACTOR = 1e-6;

// Offsets of the 3x3 spatial-hash neighbourhood searched when welding contour
// endpoints, as (dx, dy) pairs. The home cell (0, 0) comes first.
const NEIGHBOUR_CELLS = [0, 0, -1, -1, -1, 0, -1, 1, 0, -1, 0, 1, 1, -1, 1, 0, 1, 1];

// ============ Module State ============
let planeGroup = null;          // THREE.Group holding plane mesh + outline
let planeMesh = null;           // The semi-transparent plane mesh
let planeOutline = null;        // Wireframe outline of the plane
let intersectionLines = null;   // THREE.LineSegments showing the cut preview
// Full orientation of the plane. Local X and Y span the plane and are the right
// and up axes of the profile drawing; local Z is the normal, pointing to the
// side the plane was spawned from. Taken from the camera at spawn and only ever
// rotated as a whole afterwards, so the drawing axes never depend on how the
// normal happens to be parametrised.
let planeQuat = new THREE.Quaternion();
let planeNormal = new THREE.Vector3(0, 0, 1);  // Current plane normal (local Z of planeQuat)
let planeCenter = new THREE.Vector3(0, 0, 0);  // Current plane center position
let planeSize = 1;              // Plane size (based on model bounding box)
let weldTolerance = 1e-6;       // Absolute endpoint weld radius, in world units

// Drag/rotate state
let isDragging = false;
let isRotating = false;
let isSwinging = false;
let dragStartMouse = new THREE.Vector2();
let dragStartPlaneCenter = new THREE.Vector3();
let rotateStartMouse = new THREE.Vector2();
let rotateStartQuat = new THREE.Quaternion();
let rotateStartUp = new THREE.Vector3();
let rotateStartRight = new THREE.Vector3();
let swingStartMouse = new THREE.Vector2();
let swingStartQuat = new THREE.Quaternion();

// ============ Public API ============

/**
 * Spawn a cutting plane in the scene, aligned to the current camera view.
 * The plane takes the camera's orientation: it is perpendicular to the viewing
 * direction, and its right and up axes are the screen's. A view lying on a
 * world axis (as after a click on a view axis of the gizmo) is snapped exactly.
 */
export function spawnCuttingPlane() {
    if (planeGroup) {
        removeCuttingPlane();
    }

    if (!state.currentModel) {
        showStatus('Load a model first');
        return;
    }

    // Compute model bounding box
    const box = new THREE.Box3().setFromObject(state.currentModel);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    planeSize = Math.max(size.x, size.y, size.z) * 1.5;

    // Derive the contour-welding tolerance from the largest absolute coordinate
    // magnitude rather than from the model's extent: float32 vertex storage error
    // is proportional to coordinate magnitude, so a model sitting far from the
    // origin needs a proportionally larger weld radius.
    weldTolerance = Math.max(
        size.length(),
        Math.abs(box.min.x), Math.abs(box.max.x),
        Math.abs(box.min.y), Math.abs(box.max.y),
        Math.abs(box.min.z), Math.abs(box.max.z),
        1e-6
    ) * WELD_TOLERANCE_FACTOR;

    // Take the plane's orientation from the camera, snapped onto a world axis
    // when the view lies on one
    planeOrientationFromCamera(state.camera.quaternion, planeQuat);
    planeCenter.copy(center);

    // Create plane group
    planeGroup = new THREE.Group();
    planeGroup.name = 'CuttingPlane';

    // Create semi-transparent plane mesh
    const planeGeo = new THREE.PlaneGeometry(planeSize, planeSize);
    const planeMat = new THREE.MeshBasicMaterial({
        color: PLANE_COLOR,
        transparent: true,
        opacity: PLANE_OPACITY,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    planeMesh = new THREE.Mesh(planeGeo, planeMat);
    planeGroup.add(planeMesh);

    // Create wireframe outline
    const outlineGeo = new THREE.EdgesGeometry(planeGeo);
    const outlineMat = new THREE.LineBasicMaterial({
        color: PLANE_EDGE_COLOR,
        transparent: true,
        opacity: 0.6,
    });
    planeOutline = new THREE.LineSegments(outlineGeo, outlineMat);
    planeGroup.add(planeOutline);

    // Orient the plane perpendicular to camera
    _orientPlane();

    // Add to scene
    state.scene.add(planeGroup);
    state.cuttingPlaneActive = true;

    // Compute initial intersection preview
    updateIntersectionPreview();

    // Update button state
    _updateButtonStates();

    showStatus('Cutting plane spawned — drag to move, right-drag to rotate');
}

/**
 * Remove the cutting plane from the scene.
 */
export function removeCuttingPlane() {
    if (planeGroup) {
        // Dispose geometries and materials
        planeGroup.traverse(child => {
            if (child.geometry) child.geometry.dispose();
            if (child.material) child.material.dispose();
        });
        state.scene.remove(planeGroup);
        planeGroup = null;
        planeMesh = null;
        planeOutline = null;
    }

    if (intersectionLines) {
        if (intersectionLines.geometry) intersectionLines.geometry.dispose();
        if (intersectionLines.material) intersectionLines.material.dispose();
        state.scene.remove(intersectionLines);
        intersectionLines = null;
    }

    state.cuttingPlaneActive = false;
    isDragging = false;
    isRotating = false;
    isSwinging = false;

    _updateButtonStates();
}

/**
 * Toggle the cutting plane on/off.
 */
export function toggleCuttingPlane() {
    if (state.cuttingPlaneActive) {
        removeCuttingPlane();
        showStatus('Cutting plane removed');
    } else {
        spawnCuttingPlane();
    }
}

/**
 * Extract the profile: compute full intersection, show preview overlay.
 */
export function extractProfile() {
    if (!state.cuttingPlaneActive || !state.currentModel) {
        showStatus('Spawn a cutting plane first');
        return;
    }

    // Compute intersection segments
    const segments = computeIntersection();
    if (segments.length === 0) {
        showStatus('No intersection found — move the plane through the model');
        return;
    }

    // Project to 2D
    const { segments2D, width, height, minU, minV, maxU, maxV } = projectTo2D(segments);

    // Stitch the unordered segments into ordered polylines, so the exported SVG
    // carries real contours rather than a pile of isolated two-node subpaths.
    const chains = chainSegments2D(segments2D, weldTolerance);
    if (chains.length === 0) {
        showStatus('No intersection found — move the plane through the model');
        return;
    }

    // Show preview overlay
    showProfilePreview(chains, width, height, minU, minV, maxU, maxV);
}

// ============ Pointer Event Handlers ============

/**
 * Handle pointer down on canvas — check if clicking on the cutting plane.
 * @param {PointerEvent} e
 * @returns {boolean} true if the event was consumed (plane interaction started)
 */
export function onCuttingPlanePointerDown(e) {
    if (!state.cuttingPlaneActive || !planeMesh) return false;

    const rect = dom.canvas.getBoundingClientRect();
    _mouse.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    _raycaster.setFromCamera(_mouse, state.camera);
    const hits = _raycaster.intersectObject(planeMesh, false);

    if (hits.length === 0) return false;

    // Right button → rotate (tilt)
    if (e.button === 2) {
        isRotating = true;
        isDragging = false;
        isSwinging = false;
        rotateStartMouse.set(e.clientX, e.clientY);
        rotateStartQuat.copy(planeQuat);
        // Compute local axes for rotation
        const camera = state.camera;
        rotateStartUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
        rotateStartRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
        state.controls.enabled = false;
        e.preventDefault();
        return true;
    }

    // Ctrl/Cmd + left button → swing (rotate around the plane's own up axis)
    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
        isSwinging = true;
        isDragging = false;
        isRotating = false;
        swingStartMouse.set(e.clientX, e.clientY);
        swingStartQuat.copy(planeQuat);
        state.controls.enabled = false;
        e.preventDefault();
        return true;
    }

    // Left button → translate along normal
    if (e.button === 0) {
        isDragging = true;
        isRotating = false;
        isSwinging = false;
        dragStartMouse.set(e.clientX, e.clientY);
        dragStartPlaneCenter.copy(planeCenter);
        state.controls.enabled = false;
        e.preventDefault();
        return true;
    }

    return false;
}

/**
 * Handle pointer move during cutting plane interaction.
 * @param {PointerEvent} e
 * @returns {boolean} true if the event was consumed
 */
export function onCuttingPlanePointerMove(e) {
    if (!state.cuttingPlaneActive) return false;

    if (isDragging) {
        _handleDragMove(e);
        return true;
    }

    if (isRotating) {
        _handleRotateMove(e);
        return true;
    }

    if (isSwinging) {
        _handleSwingMove(e);
        return true;
    }

    return false;
}

/**
 * Handle pointer up — finish dragging/rotating.
 * @param {PointerEvent} e
 * @returns {boolean} true if the event was consumed
 */
export function onCuttingPlanePointerUp(e) {
    if (!state.cuttingPlaneActive) return false;

    if (isDragging || isRotating || isSwinging) {
        isDragging = false;
        isRotating = false;
        isSwinging = false;
        state.controls.enabled = true;
        return true;
    }

    return false;
}

// ============ Internal: Drag & Rotate ============

function _handleDragMove(e) {
    // Translate the plane along its normal based on mouse delta projected onto screen-space normal
    const camera = state.camera;
    const rect = dom.canvas.getBoundingClientRect();

    // Project plane normal to screen space to determine drag direction
    const screenCenter = planeCenter.clone().project(camera);
    const screenNormalTip = planeCenter.clone().add(planeNormal).project(camera);
    const screenDir = new THREE.Vector2(
        (screenNormalTip.x - screenCenter.x) * rect.width * 0.5,
        -(screenNormalTip.y - screenCenter.y) * rect.height * 0.5
    );
    const screenDirLen = screenDir.length();
    if (screenDirLen < 0.001) return;
    screenDir.normalize();

    // Mouse delta
    const dx = e.clientX - dragStartMouse.x;
    const dy = e.clientY - dragStartMouse.y;

    // Project mouse delta onto screen-space normal direction
    const projection = dx * screenDir.x + dy * screenDir.y;

    // Scale: how much world-space distance per pixel
    const worldPerPixel = planeSize / Math.max(rect.width, rect.height);
    const displacement = projection * worldPerPixel * 2;

    planeCenter.copy(dragStartPlaneCenter).addScaledVector(planeNormal, displacement);
    _orientPlane();
    updateIntersectionPreview();
}

function _handleRotateMove(e) {
    const dx = e.clientX - rotateStartMouse.x;
    const dy = e.clientY - rotateStartMouse.y;
    const sensitivity = 0.005;

    // Rotate the whole plane around the screen-space axes captured at drag start
    const rotY = new THREE.Quaternion().setFromAxisAngle(rotateStartUp, -dx * sensitivity);
    const rotX = new THREE.Quaternion().setFromAxisAngle(rotateStartRight, -dy * sensitivity);

    planeQuat.copy(rotateStartQuat).premultiply(rotY).premultiply(rotX).normalize();

    _orientPlane();
    updateIntersectionPreview();
}

function _handleSwingMove(e) {
    const dx = e.clientX - swingStartMouse.x;
    const sensitivity = 0.005;
    const angle = dx * sensitivity;

    // The plane's own up axis at drag start: the axis the left/right edges
    // pivot around.
    const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(swingStartQuat).normalize();

    const swingQuat = new THREE.Quaternion().setFromAxisAngle(localUp, angle);
    planeQuat.copy(swingStartQuat).premultiply(swingQuat).normalize();

    _orientPlane();
    updateIntersectionPreview();
}

// ============ Internal: Plane Geometry ============

function _orientPlane() {
    // The normal is the local Z of the plane's orientation
    planeNormal.set(0, 0, 1).applyQuaternion(planeQuat).normalize();

    if (!planeGroup) return;

    // Position the group at the plane center
    planeGroup.position.copy(planeCenter);

    // PlaneGeometry faces along +Z, so the orientation applies unchanged
    planeGroup.quaternion.copy(planeQuat);
}

// ============ Plane Orientation ============

/**
 * Returns the signed world axis nearest to a unit vector when the vector lies
 * within tolRad of it, otherwise null.
 * @param {THREE.Vector3} v unit vector
 * @param {number} tolRad
 * @returns {THREE.Vector3|null}
 */
export function nearestWorldAxis(v, tolRad) {
    let i = 0;
    for (let k = 1; k < 3; k++) {
        if (Math.abs(v.getComponent(k)) > Math.abs(v.getComponent(i))) i = k;
    }
    const axis = new THREE.Vector3();
    axis.setComponent(i, v.getComponent(i) < 0 ? -1 : 1);
    // atan2 of |cross| and dot stays accurate for tiny angles, where acos does not
    const angle = Math.atan2(new THREE.Vector3().crossVectors(v, axis).length(), v.dot(axis));
    return angle <= tolRad ? axis : null;
}

/**
 * Orientation of a newly spawned plane: the camera's own orientation. The
 * plane lies perpendicular to the view, its local X and Y are the screen's
 * right and up, and its local Z (the normal) points back at the viewer.
 *
 * The rotation within the plane is deliberately not derived from the normal
 * alone. The shortest-arc rotation from +Z to the normal used before is
 * undefined for a normal along -Z (the Front view): there the last decimals of
 * the view direction decided how far the plane, and with it every slope in the
 * exported profile, was turned.
 *
 * When the view lies within AXIS_SNAP_TOLERANCE_DEG of a world axis, the
 * normal is set to that axis exactly, and so is the right axis if it lies as
 * close to one; otherwise the right axis is only made perpendicular to the
 * snapped normal.
 *
 * @param {THREE.Quaternion} cameraQuaternion
 * @param {THREE.Quaternion} [target]
 * @returns {THREE.Quaternion}
 */
export function planeOrientationFromCamera(cameraQuaternion, target = new THREE.Quaternion()) {
    target.copy(cameraQuaternion).normalize();

    const tol = THREE.MathUtils.degToRad(AXIS_SNAP_TOLERANCE_DEG);
    const normal = nearestWorldAxis(new THREE.Vector3(0, 0, 1).applyQuaternion(target), tol);
    if (!normal) return target;

    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(target);
    right.addScaledVector(normal, -right.dot(normal)).normalize();
    const snappedRight = nearestWorldAxis(right, tol);
    if (snappedRight) right.copy(snappedRight);

    const up = new THREE.Vector3().crossVectors(normal, right);
    return target.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
}

/**
 * Whether the camera looks at the back of the plane, the side its normal points
 * away from. A perspective camera is judged by where it stands, an
 * orthographic one by its viewing direction.
 * @param {THREE.Camera} camera
 * @param {THREE.Vector3} planePoint any point on the plane
 * @param {THREE.Vector3} normal
 * @returns {boolean}
 */
export function isViewingBackSide(camera, planePoint, normal) {
    if (camera.isOrthographicCamera) {
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        return forward.dot(normal) > 0;
    }
    return new THREE.Vector3().subVectors(camera.position, planePoint).dot(normal) < 0;
}

/**
 * Right and up axes of the profile drawing. From the front these are the
 * plane's local X and Y. From the back the drawing is the mirror image, as
 * when looking at the other face of a section: right flips, up stays.
 * @param {THREE.Quaternion} planeQuaternion
 * @param {boolean} fromBack
 * @returns {{uAxis: THREE.Vector3, vAxis: THREE.Vector3}}
 */
export function profileAxes(planeQuaternion, fromBack) {
    const uAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(planeQuaternion).normalize();
    const vAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(planeQuaternion).normalize();
    if (fromBack) uAxis.negate();
    return { uAxis, vAxis };
}

// ============ Triangle-Plane Intersection ============

/**
 * Compute all intersection line segments between the cutting plane and the model.
 * @returns {Array<{start: THREE.Vector3, end: THREE.Vector3}>} Array of line segments
 */
function computeIntersection() {
    const segments = [];
    const plane = new THREE.Plane();
    plane.setFromNormalAndCoplanarPoint(planeNormal, planeCenter);

    state.modelMeshes.forEach(mesh => {
        const geometry = mesh.geometry;
        if (!geometry) return;

        const posAttr = geometry.attributes.position;
        if (!posAttr) return;

        const index = geometry.index;
        const matrixWorld = mesh.matrixWorld;

        const triCount = index ? index.count / 3 : posAttr.count / 3;

        for (let i = 0; i < triCount; i++) {
            // Get vertex indices
            let i0, i1, i2;
            if (index) {
                i0 = index.getX(i * 3);
                i1 = index.getX(i * 3 + 1);
                i2 = index.getX(i * 3 + 2);
            } else {
                i0 = i * 3;
                i1 = i * 3 + 1;
                i2 = i * 3 + 2;
            }

            // Get vertices in world space
            _v0.fromBufferAttribute(posAttr, i0).applyMatrix4(matrixWorld);
            _v1.fromBufferAttribute(posAttr, i1).applyMatrix4(matrixWorld);
            _v2.fromBufferAttribute(posAttr, i2).applyMatrix4(matrixWorld);

            // Signed distances from the plane
            const d0 = plane.distanceToPoint(_v0);
            const d1 = plane.distanceToPoint(_v1);
            const d2 = plane.distanceToPoint(_v2);

            // Classify vertices (true = front/on, false = behind)
            const eps = 1e-8;
            const s0 = d0 > eps ? 1 : (d0 < -eps ? -1 : 0);
            const s1 = d1 > eps ? 1 : (d1 < -eps ? -1 : 0);
            const s2 = d2 > eps ? 1 : (d2 < -eps ? -1 : 0);

            // Skip if all on same side
            if (s0 === s1 && s1 === s2 && s0 !== 0) continue;
            // Skip degenerate (all on plane)
            if (s0 === 0 && s1 === 0 && s2 === 0) continue;

            // Find intersection points on edges that cross the plane
            const intersectionPoints = [];

            _tryEdgeIntersection(_v0, _v1, d0, d1, s0, s1, intersectionPoints);
            _tryEdgeIntersection(_v1, _v2, d1, d2, s1, s2, intersectionPoints);
            _tryEdgeIntersection(_v2, _v0, d2, d0, s2, s0, intersectionPoints);

            if (intersectionPoints.length >= 2) {
                const pA = intersectionPoints[0];
                const pB = intersectionPoints[1];
                // Skip degenerate touches. A triangle with exactly one vertex on
                // the plane and the other two on the same side pushes that vertex
                // twice, once per incident edge, which would otherwise become a
                // zero-length segment and a self-loop during chaining.
                if (pA.distanceToSquared(pB) > weldTolerance * weldTolerance) {
                    segments.push({
                        start: pA.clone(),
                        end: pB.clone()
                    });
                }
            }
        }
    });

    return segments;
}

/**
 * Check if an edge crosses the plane, and if so, compute the intersection point.
 */
function _tryEdgeIntersection(vA, vB, dA, dB, sA, sB, result) {
    // Edge crosses if signs differ
    if (sA !== 0 && sB !== 0 && sA !== sB) {
        const t = dA / (dA - dB);
        const point = new THREE.Vector3().lerpVectors(vA, vB, t);
        result.push(point);
    }
    // Vertex on plane: include it if the other vertex is off-plane
    else if (sA === 0 && sB !== 0) {
        result.push(vA.clone());
    }
    else if (sB === 0 && sA !== 0) {
        result.push(vB.clone());
    }
}

// ============ Intersection Preview ============

/**
 * Update the real-time intersection preview lines in the 3D scene.
 */
export function updateIntersectionPreview() {
    // Remove old preview
    if (intersectionLines) {
        if (intersectionLines.geometry) intersectionLines.geometry.dispose();
        if (intersectionLines.material) intersectionLines.material.dispose();
        state.scene.remove(intersectionLines);
        intersectionLines = null;
    }

    if (!state.cuttingPlaneActive || !state.currentModel) return;

    const segments = computeIntersection();
    if (segments.length === 0) return;

    // Build geometry from segments
    const positions = [];
    for (const seg of segments) {
        positions.push(seg.start.x, seg.start.y, seg.start.z);
        positions.push(seg.end.x, seg.end.y, seg.end.z);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

    const mat = new THREE.LineBasicMaterial({
        color: INTERSECTION_COLOR,
        linewidth: INTERSECTION_LINE_WIDTH,
        depthTest: false,
        transparent: true,
        opacity: 0.9,
    });

    intersectionLines = new THREE.LineSegments(geo, mat);
    intersectionLines.renderOrder = 999;
    state.scene.add(intersectionLines);
}

// ============ 2D Projection ============

/**
 * Project 3D intersection segments onto the cutting plane's local 2D coordinate system.
 * Returns 2D segments plus bounding info.
 */
function projectTo2D(segments) {
    // Drawing axes: the plane's own right and up, as seen from the side the
    // camera is on at extraction (mirrored left-right when that is the back).
    const { uAxis, vAxis } = profileAxes(
        planeQuat,
        isViewingBackSide(state.camera, planeCenter, planeNormal)
    );

    let minU = Infinity, maxU = -Infinity;
    let minV = Infinity, maxV = -Infinity;

    const segments2D = [];

    for (const seg of segments) {
        const sOff = seg.start.clone().sub(planeCenter);
        const eOff = seg.end.clone().sub(planeCenter);

        const su = sOff.dot(uAxis);
        const sv = sOff.dot(vAxis);
        const eu = eOff.dot(uAxis);
        const ev = eOff.dot(vAxis);

        segments2D.push({ su, sv, eu, ev });

        minU = Math.min(minU, su, eu);
        maxU = Math.max(maxU, su, eu);
        minV = Math.min(minV, sv, ev);
        maxV = Math.max(maxV, sv, ev);
    }

    const width = maxU - minU;
    const height = maxV - minV;

    return { segments2D, width, height, minU, minV, maxU, maxV };
}

// ============ Contour Chaining ============

/**
 * Stitch the unordered triangle-plane intersection segments into ordered polylines.
 *
 * computeIntersection() emits one independent segment per intersected triangle, in
 * triangle-index order, with no record of which segment continues which. Written
 * straight to SVG that yields a "segment soup": N two-node subpaths that merely
 * look continuous. Vector editors then treat each segment as an isolated object,
 * so deleting a single node opens a gap instead of bridging its neighbours.
 *
 * This function rebuilds the missing adjacency by welding coincident endpoints and
 * walking the resulting graph. Endpoints are matched by position rather than by
 * mesh topology because three.js produces non-indexed geometry for STL and OBJ
 * (every triangle owns private vertices, so no mesh edge is ever shared), and
 * because index-based matching could not bridge separate meshes or material
 * islands within a single model.
 *
 * @param {Array<{su:number, sv:number, eu:number, ev:number}>} segments2D
 * @param {number} tolerance Weld radius, in the same units as the 2D coordinates.
 * @returns {Array<{points: Array<{u:number, v:number}>, closed: boolean}>}
 */
function chainSegments2D(segments2D, tolerance) {
    const tol = tolerance > 0 ? tolerance : 1e-9;
    const tolSq = tol * tol;
    const cell = tol * 2;

    const nodes = [];            // { u, v }
    const buckets = new Map();   // cellHash -> array of node indices

    // Numeric spatial hash. Collisions are harmless: they only add candidates to
    // the distance test below, never hide one, because a given (cx, cy) always
    // hashes to the same bucket on insert and on lookup.
    function cellHash(cx, cy) {
        return (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) | 0;
    }

    function nodeId(u, v) {
        const cx = Math.floor(u / cell);
        const cy = Math.floor(v / cell);

        // Search the 3x3 neighbourhood: two near-identical points can straddle a
        // cell boundary, so plain bucket equality would miss them. The home cell
        // is visited first, since a match is overwhelmingly likely to be there.
        for (let k = 0; k < NEIGHBOUR_CELLS.length; k += 2) {
            const list = buckets.get(cellHash(cx + NEIGHBOUR_CELLS[k], cy + NEIGHBOUR_CELLS[k + 1]));
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
                const n = nodes[list[i]];
                const du = n.u - u;
                const dv = n.v - v;
                if (du * du + dv * dv <= tolSq) return list[i];
            }
        }

        const id = nodes.length;
        nodes.push({ u, v });
        const key = cellHash(cx, cy);
        let list = buckets.get(key);
        if (!list) {
            list = [];
            buckets.set(key, list);
        }
        list.push(id);
        return id;
    }

    // Build the edge list, dropping zero-length segments and duplicates. A
    // duplicate arises wherever a mesh edge lies exactly in the cutting plane:
    // both adjacent triangles emit that same edge.
    const edges = [];
    const seenEdges = new Set();
    const incident = [];         // node id -> array of edge ids

    for (const seg of segments2D) {
        const a = nodeId(seg.su, seg.sv);
        const b = nodeId(seg.eu, seg.ev);
        if (a === b) continue;

        // Pair key as a single number. Node counts here are bounded by the
        // segment count, orders of magnitude below 2^26, so lo * 2^26 + hi stays
        // well inside Number.MAX_SAFE_INTEGER.
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        const key = lo * 67108864 + hi;
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);

        const id = edges.length;
        edges.push({ a, b });
        if (!incident[a]) incident[a] = [];
        if (!incident[b]) incident[b] = [];
        incident[a].push(id);
        incident[b].push(id);
    }

    const used = new Array(edges.length).fill(false);

    function nextEdge(node) {
        const list = incident[node];
        if (!list) return -1;
        for (let i = 0; i < list.length; i++) {
            if (!used[list[i]]) return list[i];
        }
        return -1;
    }

    function walk(startNode, startEdge) {
        const ids = [startNode];
        let current = startNode;
        let edgeId = startEdge;

        while (edgeId !== -1) {
            used[edgeId] = true;
            const e = edges[edgeId];
            const next = (e.a === current) ? e.b : e.a;
            ids.push(next);
            current = next;
            if (current === startNode) break;   // closed loop
            edgeId = nextEdge(current);
        }

        const closed = ids.length > 3 && ids[ids.length - 1] === ids[0];
        if (closed) ids.pop();   // Z re-joins the first node; do not repeat it

        return {
            points: ids.map(id => nodes[id]),
            closed
        };
    }

    const chains = [];

    // Pass 1: start at open ends (degree 1), so an open contour is traced from a
    // true endpoint rather than from somewhere in its middle.
    for (let n = 0; n < nodes.length; n++) {
        const list = incident[n];
        if (!list || list.length !== 1) continue;
        const edgeId = nextEdge(n);
        if (edgeId === -1) continue;
        chains.push(walk(n, edgeId));
    }

    // Pass 2: whatever remains is a closed loop, or a fragment reachable only
    // through a non-manifold junction. Junctions are left as chain breaks rather
    // than guessed at.
    for (let e = 0; e < edges.length; e++) {
        if (used[e]) continue;
        chains.push(walk(edges[e].a, e));
    }

    // Largest contour first, so the outline most likely to be edited sits at the
    // head of the path data.
    chains.sort((a, b) => b.points.length - a.points.length);

    return chains.filter(c => c.points.length >= 2);
}

// ============ SVG Generation ============

/**
 * Generate an SVG string of the profile with a scale bar.
 * @param {Array<{points: Array<{u:number, v:number}>, closed: boolean}>} chains
 */
function generateSVG(chains, width, height, minU, minV, maxU, maxV) {
    const unit = state.measurementUnit || 'units';
    const margin = 40;
    const scaleBarMargin = 30;

    // Target width for the SVG (in pixels)
    const targetWidth = 800;
    const scale = (targetWidth - 2 * margin) / (width || 1);
    const svgWidth = targetWidth;
    const svgHeight = Math.ceil(height * scale) + 2 * margin + scaleBarMargin;

    // Transform: flip V axis (SVG y grows downward)
    function toSVG(u, v) {
        const x = margin + (u - minU) * scale;
        const y = margin + (maxV - v) * scale;
        return { x, y };
    }

    // Build path data: one subpath per chained contour, closed loops terminated
    // with Z. Nodes that collapse onto their predecessor at output precision are
    // dropped, so dense meshes do not leave stacks of coincident nodes for the
    // user to pick apart in a vector editor.
    const subpaths = [];
    for (const chain of chains) {
        const coords = [];
        let prev = null;
        for (const p of chain.points) {
            const s = toSVG(p.u, p.v);
            const c = `${s.x.toFixed(3)},${s.y.toFixed(3)}`;
            if (c !== prev) {
                coords.push(c);
                prev = c;
            }
        }

        if (chain.closed) {
            while (coords.length > 1 && coords[coords.length - 1] === coords[0]) coords.pop();
            if (coords.length < 3) continue;
            subpaths.push(`M${coords[0]} L${coords.slice(1).join(' L')} Z`);
        } else {
            if (coords.length < 2) continue;
            subpaths.push(`M${coords[0]} L${coords.slice(1).join(' L')}`);
        }
    }
    const pathData = subpaths.join(' ');

    // Scale bar
    const scaleBarLength = _niceScaleBarLength(width);
    const scaleBarPx = scaleBarLength * scale;
    const scaleBarY = svgHeight - scaleBarMargin + 5;
    const scaleBarX = margin;

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}">
  <rect width="100%" height="100%" fill="white"/>
  
  <!-- Profile outline -->
  <path d="${pathData}" fill="none" stroke="#222222" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  
  <!-- Scale bar -->
  <line x1="${scaleBarX}" y1="${scaleBarY}" x2="${scaleBarX + scaleBarPx}" y2="${scaleBarY}" stroke="#333333" stroke-width="2"/>
  <line x1="${scaleBarX}" y1="${scaleBarY - 4}" x2="${scaleBarX}" y2="${scaleBarY + 4}" stroke="#333333" stroke-width="2"/>
  <line x1="${scaleBarX + scaleBarPx}" y1="${scaleBarY - 4}" x2="${scaleBarX + scaleBarPx}" y2="${scaleBarY + 4}" stroke="#333333" stroke-width="2"/>
  <text x="${scaleBarX + scaleBarPx / 2}" y="${scaleBarY + 16}" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" fill="#333333">${scaleBarLength} ${unit}</text>
  
  <!-- Model name -->
  <text x="${svgWidth - margin}" y="${svgHeight - scaleBarMargin + 18}" text-anchor="end" font-family="Arial, sans-serif" font-size="10" fill="#888888">${_escapeXml(state.modelFileName || 'Unknown model')}</text>
</svg>`;

    return svg;
}

/**
 * Compute a "nice" scale bar length (e.g., 1, 2, 5, 10, 20, 50, 100...).
 */
function _niceScaleBarLength(totalWidth) {
    // Target the scale bar to be roughly 1/4 to 1/3 of the profile width
    const target = totalWidth * 0.25;
    if (target <= 0) return 1;

    const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
    const normalized = target / magnitude;

    let nice;
    if (normalized < 1.5) nice = 1;
    else if (normalized < 3.5) nice = 2;
    else if (normalized < 7.5) nice = 5;
    else nice = 10;

    return nice * magnitude;
}

function _escapeXml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ============ Profile Preview Overlay ============

/**
 * Show the profile preview overlay with SVG/PNG download options.
 */
function showProfilePreview(chains, width, height, minU, minV, maxU, maxV) {
    const overlay = document.getElementById('profile-preview-overlay');
    const container = document.getElementById('profile-preview-container');
    const svgString = generateSVG(chains, width, height, minU, minV, maxU, maxV);

    // Display the SVG in the preview
    container.innerHTML = svgString;

    // Store data for download buttons
    overlay._svgString = svgString;
    overlay._chains = chains;
    overlay._dims = { width, height, minU, minV, maxU, maxV };

    overlay.classList.add('visible');
}

/**
 * Close the profile preview overlay.
 */
export function closeProfilePreview() {
    const overlay = document.getElementById('profile-preview-overlay');
    overlay.classList.remove('visible');
}

/**
 * Download the profile as SVG.
 */
export function downloadProfileSVG() {
    const overlay = document.getElementById('profile-preview-overlay');
    const svgString = overlay._svgString;
    if (!svgString) return;

    const filename = _profileFilename('svg');
    const blob = new Blob([svgString], { type: 'image/svg+xml' });
    _downloadBlob(blob, filename);
    showStatus(`Profile saved as ${filename}`);
}

/**
 * Download the profile as PNG.
 */
export function downloadProfilePNG() {
    const overlay = document.getElementById('profile-preview-overlay');
    const svgString = overlay._svgString;
    if (!svgString) return;

    // Parse SVG dimensions
    const widthMatch = svgString.match(/width="(\d+)"/);
    const heightMatch = svgString.match(/height="(\d+)"/);
    const svgWidth = widthMatch ? parseInt(widthMatch[1]) : 800;
    const svgHeight = heightMatch ? parseInt(heightMatch[1]) : 600;

    // Render SVG to canvas, then export as PNG
    const canvas = document.createElement('canvas');
    const dpr = 2; // High-res export
    canvas.width = svgWidth * dpr;
    canvas.height = svgHeight * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, svgWidth, svgHeight);
        ctx.drawImage(img, 0, 0, svgWidth, svgHeight);
        URL.revokeObjectURL(url);

        canvas.toBlob(blob => {
            const filename = _profileFilename('png');
            _downloadBlob(blob, filename);
            showStatus(`Profile saved as ${filename}`);
        }, 'image/png');
    };

    img.onerror = () => {
        URL.revokeObjectURL(url);
        showStatus('Error generating PNG');
    };

    img.src = url;
}

function _profileFilename(ext) {
    const modelName = state.modelFileName
        ? state.modelFileName.replace(/\.[^/.]+$/, '')
        : 'profile';
    return `${modelName}_profile.${ext}`;
}

function _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// ============ Button State Management ============

function _updateButtonStates() {
    const spawnBtn = document.getElementById('btn-spawn-plane');
    const extractBtn = document.getElementById('btn-extract-profile');

    if (spawnBtn) {
        spawnBtn.textContent = state.cuttingPlaneActive ? 'Remove Plane' : 'Spawn Plane';
    }
    if (extractBtn) {
        extractBtn.disabled = !state.cuttingPlaneActive;
    }
}

// ============ Cleanup ============

/**
 * Full cleanup — call when switching tools or clearing the scene.
 */
export function cleanupCuttingPlane() {
    removeCuttingPlane();
    closeProfilePreview();
}
