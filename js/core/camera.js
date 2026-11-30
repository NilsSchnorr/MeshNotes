// js/core/camera.js - Camera initialization, toggling, and ViewHelper
import * as THREE from 'three';
import { ViewHelper } from 'three/addons/helpers/ViewHelper.js';
import { state, dom } from '../state.js';
import { scheduleOcclusionUpdate } from '../utils/label-occlusion.js';
import { getViewportWidth, getViewportHeight } from './scene.js';

// ============ Camera Initialization ============

export function initCameras() {
    const width = getViewportWidth();
    const height = getViewportHeight();

    // Create both cameras
    state.perspectiveCamera = new THREE.PerspectiveCamera(60, width / height, 0.001, 1000);
    state.perspectiveCamera.position.set(2, 2, 2);

    const frustumSize = 5;
    const aspect = width / height;
    state.orthographicCamera = new THREE.OrthographicCamera(
        -frustumSize * aspect / 2, frustumSize * aspect / 2,
        frustumSize / 2, -frustumSize / 2,
        0.001, 1000
    );
    state.orthographicCamera.position.set(2, 2, 2);

    // Start with perspective camera
    state.camera = state.perspectiveCamera;
}

// ============ ViewHelper ============

export function initViewHelper() {
    const vhCanvas = document.getElementById('viewhelper-canvas');
    state.viewHelperRenderer = new THREE.WebGLRenderer({ canvas: vhCanvas, alpha: true, antialias: true });
    state.viewHelperRenderer.setPixelRatio(window.devicePixelRatio);
    state.viewHelperRenderer.setSize(128, 128);

    state.viewHelper = new ViewHelper(state.camera, state.viewHelperRenderer.domElement);
    state.viewHelper.center = state.controls.target;

    // Click on ViewHelper axes to animate camera
    vhCanvas.addEventListener('pointerup', (event) => {
        if (state.viewHelper.handleClick(event)) {
            // ViewHelper handles the camera animation. Drop what is left of the
            // last orbit first, or the damping would carry the camera off the
            // axis again once the animation ends.
            flushOrbitInertia(state.controls);
        }
    });

    // When ViewHelper animation changes camera, update controls and label occlusion
    state.viewHelper.addEventListener('change', () => {
        state.controls.update();
        scheduleOcclusionUpdate();
    });
}

// ============ ViewHelper Relabeling ============
/**
 * Updates ViewHelper axis labels and colors to match the loaded model's
 * coordinate system. For Z-up models (rotated into Three.js Y-up space),
 * the internal Y-axis is relabeled as Z (blue) and the internal Z-axis
 * as Y (green), so users see their model's original coordinate axes.
 * Click navigation remains correct without changes because the model
 * rotation aligns the axes: clicking "Z" (at internal +Y) navigates
 * to the top-down view, which IS the Z-down view for a Z-up model.
 */
export function updateViewHelperLabels() {
    if (!state.viewHelper) return;

    const colorRed   = new THREE.Color('#ff3653');
    const colorGreen = new THREE.Color('#8adb00');
    const colorBlue  = new THREE.Color('#2c8fff');

    // Helper: create a sprite canvas texture matching ViewHelper's internal format
    function makeSpriteMaterial(color, text) {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.beginPath();
        ctx.arc(32, 32, 16, 0, 2 * Math.PI);
        ctx.closePath();
        ctx.fillStyle = color.getStyle();
        ctx.fill();
        if (text) {
            ctx.font = '24px Arial';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#000000';
            ctx.fillText(text, 32, 41);
        }
        const texture = new THREE.CanvasTexture(canvas);
        return new THREE.SpriteMaterial({ map: texture, toneMapped: false });
    }

    // Always show Z-up labels in ViewHelper for consistent UX.
    // Archaeological/heritage users universally work in Z-up coordinate systems
    // (Agisoft, CloudCompare, Blender), so the gizmo should always reflect that
    // convention regardless of the internal Three.js Y-up representation.
    // Mapping: Three.js +Y = Display +Z (up), Three.js -Z = Display +Y (front)
    const isZup = true;

    state.viewHelper.children.forEach(child => {
        if (child.isSprite && child.userData.type) {
            const type = child.userData.type;
            // Dispose old texture
            if (child.material.map) child.material.map.dispose();
            child.material.dispose();

            switch (type) {
                case 'posY':
                    // Internal +Y: in Z-up -> model +Z (blue "Z"), in Y-up -> green "Y"
                    child.material = isZup
                        ? makeSpriteMaterial(colorBlue, 'Z')
                        : makeSpriteMaterial(colorGreen, 'Y');
                    child.scale.setScalar(1); // positive axis = large
                    break;
                case 'negY':
                    // Internal -Y: in Z-up -> model -Z (blue dot), in Y-up -> green dot
                    child.material = isZup
                        ? makeSpriteMaterial(colorBlue)
                        : makeSpriteMaterial(colorGreen);
                    child.scale.setScalar(0.8); // negative axis = small
                    break;
                case 'posZ':
                    // Internal +Z: in Z-up -> model -Y (green dot), in Y-up -> blue "Z"
                    child.material = isZup
                        ? makeSpriteMaterial(colorGreen)
                        : makeSpriteMaterial(colorBlue, 'Z');
                    child.scale.setScalar(isZup ? 0.8 : 1);
                    break;
                case 'negZ':
                    // Internal -Z: in Z-up -> model +Y (green "Y"), in Y-up -> blue dot
                    child.material = isZup
                        ? makeSpriteMaterial(colorGreen, 'Y')
                        : makeSpriteMaterial(colorBlue);
                    child.scale.setScalar(isZup ? 1 : 0.8);
                    break;
                // posX, negX: always red, unchanged
            }
        } else if (child.isMesh && child.material) {
            // Axis line meshes: identify by rotation (stable across relabeling)
            // ViewHelper internals: yAxis.rotation.z = PI/2, zAxis.rotation.y = -PI/2
            const isYAxis = Math.abs(child.rotation.z - Math.PI / 2) < 0.01;
            const isZAxis = Math.abs(child.rotation.y + Math.PI / 2) < 0.01;
            if (isYAxis) {
                child.material.color.copy(isZup ? colorBlue : colorGreen);
            } else if (isZAxis) {
                child.material.color.copy(isZup ? colorGreen : colorBlue);
            }
        }
    });
}

// ============ ViewHelper Animation ============

/**
 * Advances a running ViewHelper animation by one frame (called from the render
 * loop). When it ends, the camera is put exactly onto the axis: the ViewHelper
 * stops about 0.006° short for Top and Bottom, and a cutting plane spawned from
 * the view is meant to lie exactly on the axis.
 * @param {number} delta seconds since the last frame
 */
export function updateViewHelper(delta) {
    const vh = state.viewHelper;
    if (!vh || !vh.animating) return;

    vh.update(delta);

    if (!vh.animating) {
        landCameraOnAxis(state.camera, state.controls.target);
        // Turn the camera back to the target right away, not only at the next
        // frame, so a plane spawned in between already sees the final view.
        state.controls.update();
    }
}

/**
 * Moves the camera onto the world axis nearest to its current direction from
 * the orbit target, keeping its distance. Meant only for the end of a
 * ViewHelper animation, which always stops next to an axis. The orientation
 * follows at the next controls.update(), which turns the camera to the target.
 * @param {THREE.Camera} camera
 * @param {THREE.Vector3} target
 */
export function landCameraOnAxis(camera, target) {
    const offset = new THREE.Vector3().subVectors(camera.position, target);
    const radius = offset.length();
    if (radius === 0) return;

    let i = 0;
    for (let k = 1; k < 3; k++) {
        if (Math.abs(offset.getComponent(k)) > Math.abs(offset.getComponent(i))) i = k;
    }
    const axis = new THREE.Vector3();
    axis.setComponent(i, offset.getComponent(i) < 0 ? -1 : 1);

    camera.position.copy(target).addScaledVector(axis, radius);
}

/**
 * Discards the orbit, pan and zoom still pending in OrbitControls' damping,
 * without moving the camera. With damping on, a drag keeps turning the camera
 * for a few seconds after release; OrbitControls has no call to stop that, so
 * one update() consumes it undamped and the pose is then restored.
 * @param {OrbitControls} controls
 */
export function flushOrbitInertia(controls) {
    const cam = controls.object;
    const position = cam.position.clone();
    const quaternion = cam.quaternion.clone();
    const target = controls.target.clone();
    const zoom = cam.zoom;
    const damping = controls.enableDamping;

    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;

    cam.position.copy(position);
    cam.quaternion.copy(quaternion);
    controls.target.copy(target);
    if (cam.zoom !== zoom) {
        cam.zoom = zoom;
        cam.updateProjectionMatrix();
    }
}

// ============ Camera Toggle ============

export function toggleCamera() {
    state.isOrthographic = !state.isOrthographic;

    if (state.isOrthographic) {
        // Switch to orthographic
        // Copy position and rotation from perspective camera
        state.orthographicCamera.position.copy(state.perspectiveCamera.position);
        state.orthographicCamera.quaternion.copy(state.perspectiveCamera.quaternion);

        // Calculate frustum size based on distance to target
        const distance = state.perspectiveCamera.position.distanceTo(state.controls.target);
        const fov = state.perspectiveCamera.fov * Math.PI / 180;
        const frustumHeight = 2 * distance * Math.tan(fov / 2);
        const aspect = getViewportWidth() / getViewportHeight();

        state.orthographicCamera.left = -frustumHeight * aspect / 2;
        state.orthographicCamera.right = frustumHeight * aspect / 2;
        state.orthographicCamera.top = frustumHeight / 2;
        state.orthographicCamera.bottom = -frustumHeight / 2;
        state.orthographicCamera.updateProjectionMatrix();

        state.camera = state.orthographicCamera;
        dom.cameraToggle.textContent = 'Orthographic';
        dom.cameraToggle.classList.add('active');
    } else {
        // Switch to perspective
        // Copy position and rotation from orthographic camera
        state.perspectiveCamera.position.copy(state.orthographicCamera.position);
        state.perspectiveCamera.quaternion.copy(state.orthographicCamera.quaternion);

        state.camera = state.perspectiveCamera;
        dom.cameraToggle.textContent = 'Perspective';
        dom.cameraToggle.classList.remove('active');
    }

    // Update controls to use new camera
    state.controls.object = state.camera;
    state.controls.update();

    // Recreate ViewHelper with new camera
    state.viewHelper.dispose();
    state.viewHelper = new ViewHelper(state.camera, state.viewHelperRenderer.domElement);
    state.viewHelper.center = state.controls.target;
    state.viewHelper.addEventListener('change', () => {
        state.controls.update();
        scheduleOcclusionUpdate();
    });
    updateViewHelperLabels();
}

// ============ Camera Pose Save / Restore ============

/**
 * Snapshots everything an export needs to put the camera back exactly as the
 * user left it: pose, orbit target, zoom, and the projection parameters of
 * whichever camera is active.
 *
 * Used by the PDF report and the six-view plate, both of which fly the camera
 * around the model and must leave the viewport untouched afterwards.
 *
 * @returns {Object} opaque snapshot for restoreCameraPose()
 */
export function saveCameraPose() {
    const cam = state.camera;
    return {
        camera: cam,
        position: cam.position.clone(),
        quaternion: cam.quaternion.clone(),
        up: cam.up.clone(),
        target: state.controls.target.clone(),
        zoom: cam.zoom,
        frustum: cam.isOrthographicCamera
            ? { left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom }
            : null,
        aspect: cam.isPerspectiveCamera ? cam.aspect : null
    };
}

/**
 * Restores a snapshot from saveCameraPose().
 * @param {Object} saved
 */
export function restoreCameraPose(saved) {
    if (!saved) return;

    const cam = saved.camera;
    cam.up.copy(saved.up);
    cam.position.copy(saved.position);
    cam.quaternion.copy(saved.quaternion);
    state.controls.target.copy(saved.target);
    cam.zoom = saved.zoom;

    if (saved.frustum && cam.isOrthographicCamera) {
        cam.left = saved.frustum.left;
        cam.right = saved.frustum.right;
        cam.top = saved.frustum.top;
        cam.bottom = saved.frustum.bottom;
    }
    if (saved.aspect !== null && cam.isPerspectiveCamera) {
        cam.aspect = saved.aspect;
    }

    cam.updateProjectionMatrix();
    state.controls.update();
}
