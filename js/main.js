// js/main.js - Application entry point
import { state, dom, initDomReferences, APP_VERSION } from './state.js';
import { initScene, initControls, addGrid, onWindowResize } from './core/scene.js';
import { initCameras, initViewHelper, updateViewHelperLabels, updateViewHelper } from './core/camera.js';
import { initLighting, updateLightFromCamera, setBackgroundColor, setMeasurementUnit, setScreenshotQuality, setPlatePngWidth, setPlatePdfDpi, setPlateCellShape, setPlateProjection, setCalloutEnabled, restoreSurveySettings } from './core/lighting.js';
import { setUpdateModelInfoDisplay, onceModelSetupComplete, setModelHashReadyCallback, setModelReplacedCallback, loadModel, loadOBJModel, loadPLYModel, loadSTLModel } from './core/model-loader.js';
import { createDefaultGroup, updateGroupsList, setGroupCallbacks, initGroupsEventDelegation, deselectAnnotation } from './annotation-tools/groups.js';
import { updateModelInfoDisplay, openAnnotationPopup, openAnnotationPopupForEdit } from './annotation-tools/data.js';
import { setEditingCallbacks, setSurveyPickCallbacks, renderMeasurements } from './annotation-tools/editing.js';
import { updateMeasurementsDisplay } from './annotation-tools/editing.js';
import { renderAnnotations, setRenderCallbacks } from './annotation-tools/render.js';
import { setRenderAnnotations } from './annotation-tools/projection.js';
import { setupEventListeners, setTool, warnOnUpAxisMismatch, handleModelLoad, handleModelWithMaterials } from './ui/event-listeners.js';
import { openGroupPopup } from './annotation-tools/groups.js';
import { initLabelOcclusionUpdates } from './utils/label-occlusion.js';
import { showStatus, toDisplayCoords } from './utils/helpers.js';
import { importAnnotations, readStoredUpAxis } from './export/import-json.js';
import { applyViewState } from './export/view-state.js';
import { openAnnotationShareDialog } from './export/share.js';
import { openAnnotationViewer, initAnnotationViewer } from './annotation-tools/annotation-viewer.js';
import { initSelectionCallout, setCalloutCallbacks, showSelectionCallout, updateSelectionCallout } from './annotation-tools/selection-callout.js';
import { applySelectionHighlight } from './annotation-tools/selection-highlight.js';
import { initMetadata, updateMetadataDisplay } from './metadata/metadata-ui.js';
import { parseUrlParams, loadShareFiles, loadDirectFiles, isShareExpired, daysUntilExpiry } from './core/url-params.js';
import * as THREE from 'three';
import { loadIcons, initIcons } from './ui/icons.js';
import { setOnAnnotationsExported } from './export/export-json.js';
import { initSessionPersistence, maybeOfferRestore, clearSavedSession, setUpAxisCheck } from './core/session-persistence.js';
import { initFileLaunch } from './core/file-launch.js';
import { setSurveyMappingCallbacks, refreshSurveyMappingBinding } from './survey/ui-mapping.js';
import { initSurveyUI, setSurveyManagerCallbacks, startSurveySelection, refreshSurveyChip, closeAlignmentManager } from './survey/ui-manager.js';
import {
    initSurveyPicking, setSurveyPickingCallbacks, startAlignmentPicking, closeSurveyPicking,
    handleSurveyPick, isSurveyPickArmed, SURVEY_OVERLAY_LAYER
} from './survey/ui-alignment.js';

// Wire up late-bound references to break circular dependencies
setUpdateModelInfoDisplay(updateModelInfoDisplay);
setRenderAnnotations(renderAnnotations);
setEditingCallbacks({
    openAnnotationPopup,
    setTool
});
setGroupCallbacks({
    openGroupPopup,
    openAnnotationPopupForEdit,
    openAnnotationShare: openAnnotationShareDialog,
    // Every change to the annotations or alignments (imports, merges, the
    // autosave restore, clearing, deletions) ends with a sidebar rebuild: the
    // survey status chip and an open Alignment Manager follow it.
    onListUpdated: refreshSurveyChip
});
setRenderCallbacks({
    renderMeasurements
});
setCalloutCallbacks({
    openAnnotationPopupForEdit,
    deselectAnnotation
});

// Survey CSV import: the mapping dialog hands an import job to the selection
// step (existing alignment) or to the picking panel of a new alignment, which
// the selection dialog's "New alignment" button opens too. Once a new
// alignment is accepted, the picking panel hands the job on to the selection
// step. Taps on the model reach the panel through editing.js while its
// 'survey-pick' tool is active, and a new model ends a picking session and
// closes the Alignment Manager (with its refine preview and control-point
// view, whose markers belong to the old model).
setSurveyMappingCallbacks({
    importIntoAlignment: startSurveySelection,
    startNewAlignment: startAlignmentPicking
});
setSurveyManagerCallbacks({
    startNewAlignment: startAlignmentPicking
});
setSurveyPickingCallbacks({
    setTool,
    importIntoAlignment: startSurveySelection,
    onAlignmentsChanged: refreshSurveyChip
});
setSurveyPickCallbacks({
    onPick: handleSurveyPick,
    isArmed: isSurveyPickArmed
});
setModelReplacedCallback(() => {
    closeSurveyPicking({ reason: 'model' });
    closeAlignmentManager();
});

// Session persistence (offline + crash recovery). The hash-ready hook offers a
// restore once a reopened model is identified; a successful export clears the
// autosave slot so recovered work never prompts twice. The hook is a single
// slot, so it also redraws the binding warnings of the survey mapping dialog
// and of an open Alignment Manager (the model hash is null until hashing
// finishes).
setModelHashReadyCallback(() => {
    maybeOfferRestore();
    refreshSurveyMappingBinding();
    refreshSurveyChip();
});
setOnAnnotationsExported(clearSavedSession);
// A restore of a session saved under the other up-axis warns first.
setUpAxisCheck(warnOnUpAxisMismatch);

function init() {
    // Initialize DOM references
    initDomReferences();

    // Display app version in About modal
    const versionEl = document.getElementById('app-version');
    if (versionEl) versionEl.textContent = 'v' + APP_VERSION;

    // Scene setup
    initScene();
    // Survey picking overlays: a group of their own beside the annotation
    // objects, so renderAnnotations() never clears them.
    state.scene.add(state.surveyOverlay);
    initCameras();
    initControls();
    initLighting();
    addGrid();
    initViewHelper();
    updateViewHelperLabels();

    // Set up label occlusion updates (hides labels when annotations are behind the model)
    initLabelOcclusionUpdates();

    // Default data
    createDefaultGroup();
    updateGroupsList();
    updateMeasurementsDisplay();
    initMetadata();
    updateMetadataDisplay();

    // Event listeners
    setupEventListeners();
    initGroupsEventDelegation(); // Set up delegated click/dblclick for annotation items
    initAnnotationViewer(); // Read-only "Shared Annotation View" panel (drag + close wiring)
    initSurveyUI(); // Survey CSV import dialogs (mapping, selection, summary)
    initSurveyPicking(); // Survey control-point picking panel and review
    window.addEventListener('resize', onWindowResize);

    // Session persistence: auto-save the working set when the app is hidden and
    // offer to restore it when the same model is reopened (offline / crash safety).
    initSessionPersistence();

    // Models opened from the operating system (double-click or "Open with" on
    // the installed app in Chromium desktop browsers) take the way of Load
    // Model; an OBJ or PLY opened together with its materials loads without
    // the dialog. The launch queue holds a launch until this consumer is set.
    initFileLaunch({
        openModel: handleModelLoad,
        openModelWithMaterials: handleModelWithMaterials,
        notify: (message) => showStatus(message, 8)
    });

    initSelectionCallout();

    // Load SVG icons and inject into DOM (non-blocking). The sidebar list was
    // first built before the icons arrived (getIcon returns '' until then), so
    // rebuild it to show the group chevrons and buttons.
    loadIcons().then(() => {
        initIcons();
        updateGroupsList();
    });

    // Start render loop
    animate();
}

// Set once a frame has thrown. requestAnimationFrame is re-armed at the top of
// animate(), so without this an exception raised inside renderer.render() would
// be re-thrown every frame forever: the viewport freezes on the last good frame
// while the console fills with an ever-lengthening async stack, which is enough
// to take the whole tab down. Stopping the loop turns any such failure into a
// single reported error instead. (Observed with the wireframe line-index
// overflow on a 27M-face model; the guard in model-loader.js prevents that
// specific case, this catches the class.)
let _renderLoopHalted = false;

function animate() {
    if (_renderLoopHalted) return;

    requestAnimationFrame(animate);

    try {
        state.controls.update();

        // Update light to follow camera if in that mode
        if (state.lightFollowsCamera) {
            updateLightFromCamera();
        }

        // Keep the selection callout pinned to its annotation. Returns on the
        // first line when nothing is selected, which is the normal case.
        updateSelectionCallout();

        // Render main scene. The survey picking overlays are on a layer of
        // their own that only this on-screen render enables: screenshots, the
        // six-view plate and the PDF report render without them.
        state.camera.layers.enable(SURVEY_OVERLAY_LAYER);
        state.renderer.render(state.scene, state.camera);
        state.camera.layers.disable(SURVEY_OVERLAY_LAYER);

        // Render ViewHelper
        if (state.viewHelper && state.viewHelperRenderer) {
            state.viewHelper.render(state.viewHelperRenderer);
        }

        // Update ViewHelper animation
        if (state.viewHelper) {
            const delta = state.clock.getDelta();
            updateViewHelper(delta);
        }
    } catch (error) {
        _renderLoopHalted = true;
        console.error('Render loop halted after an error during frame render:', error);
        showStatus('Rendering stopped due to an error — please reload the page.');
    }
}

// ============ URL Parameter Auto-Loading ============

/**
 * Check URL parameters and auto-load shared model + annotations.
 * Called after init() and loadSavedSettings().
 */
async function loadFromUrlParams() {
    const config = parseUrlParams();

    if (config.mode === 'local') return; // No URL params — normal editor usage

    dom.loading.classList.add('visible');

    try {
        let shareData;

        if (config.mode === 'share') {
            shareData = await loadShareFiles(config.shareId);

            // Check expiry
            if (shareData.manifest && isShareExpired(shareData.manifest)) {
                dom.loading.classList.remove('visible');
                showStatus('This share has expired (90-day limit reached)');
                return;
            }

            // Show expiry info (hold for 10 seconds so it's readable)
            if (shareData.manifest) {
                const days = daysUntilExpiry(shareData.manifest);
                showStatus(`Shared model loaded · expires in ${days} day${days !== 1 ? 's' : ''}`, 10);
            }
        } else if (config.mode === 'direct') {
            shareData = await loadDirectFiles(config.modelUrl, config.annotationsUrl);
        }

        const { modelFile, materialFiles, annotationFile, format } = shareData;
        const ext = modelFile.name.split('.').pop().toLowerCase();

        // OBJ, PLY and STL open with the up-axis the author loaded them with,
        // which the annotation file records (glTF is always Y-up); Z-up when
        // the file does not say or there is none, as before.
        const upAxis = (annotationFile && await readStoredUpAxis(annotationFile)) || 'z-up';

        // Load model using existing loaders, bypassing file-input dialogs
        if (format === 'glb' || ext === 'glb' || ext === 'gltf') {
            // loadModel handles GLB directly without showing a dialog
            loadModel(modelFile);
        } else if (format === 'obj' || ext === 'obj') {
            // Call loadOBJModel directly with materials, skipping the OBJ dialog
            loadOBJModel(modelFile, materialFiles, upAxis);
        } else if (format === 'ply' || ext === 'ply') {
            // Find texture file among materials
            const textureFile = materialFiles.find(f => {
                const e = f.name.split('.').pop().toLowerCase();
                return ['jpg', 'jpeg', 'png', 'tif', 'tiff'].includes(e);
            }) || null;
            loadPLYModel(modelFile, textureFile, upAxis);
        } else if (format === 'stl' || ext === 'stl') {
            loadSTLModel(modelFile, upAxis);
        } else {
            throw new Error(`Unsupported format: ${ext}`);
        }

        // Import annotations once the model finishes loading (the hook fires
        // when setupLoadedModel completes — however long download, parse, and
        // BVH build take — replacing the old 10s poll that silently gave up
        // on large models).
        if (annotationFile) {
            onceModelSetupComplete(() => {
                // Run focus / view restore only after the import completes, so
                // the annotation exists by the time we look it up.
                importAnnotations(annotationFile, ({ viewState }) => {
                    if (viewState) {
                        // "See what I see": restore the author's exact view, then
                        // select/open the focused annotation without moving the camera.
                        applyViewState(viewState);
                        if (config.focusAnnotation) {
                            focusOnAnnotation(config.focusAnnotation, { moveCamera: false });
                        }
                    } else if (config.focusAnnotation) {
                        // No saved view — fall back to auto-framing the annotation.
                        focusOnAnnotation(config.focusAnnotation);
                    }
                });
            });
        } else if (config.focusAnnotation) {
            onceModelSetupComplete(() => {
                focusOnAnnotation(config.focusAnnotation);
            });
        }

    } catch (error) {
        console.error('URL parameter loading failed:', error);
        dom.loading.classList.remove('visible');

        if (error.message === 'expired') {
            showStatus('This share has expired (90-day limit reached)');
        } else {
            showStatus('Failed to load shared model: ' + error.message);
        }
    }
}

/**
 * Navigate camera to focus on a specific annotation by UUID, select it, and
 * open its detail popup. Pass { moveCamera: false } when a restored view has
 * already positioned the camera ("see what I see").
 */
function focusOnAnnotation(uuid, { moveCamera = true } = {}) {
    const ann = state.annotations.find(a => a.uuid === uuid);
    if (!ann) {
        showStatus('The highlighted annotation is no longer available');
        return;
    }

    if (moveCamera && ann.points && ann.points.length > 0) {
        const center = new THREE.Vector3();
        ann.points.forEach(p => {
            const dp = toDisplayCoords(p);
            center.add(new THREE.Vector3(dp.x, dp.y, dp.z));
        });
        center.divideScalar(ann.points.length);

        state.controls.target.copy(center);
        state.camera.position.set(
            center.x + state.modelBoundingSize * 0.8,
            center.y + state.modelBoundingSize * 0.8,
            center.z + state.modelBoundingSize * 0.8
        );
        state.controls.update();
    }

    // Select it and open the read-only viewer so the shared annotation "pops
    // up" without exposing the editable fields. The callout comes up alongside
    // it, so the anchor is visible in the model as well; the viewer closes
    // itself on the first sidebar click and the callout carries on from there.
    state.selectedAnnotation = ann.id;
    updateGroupsList();
    applySelectionHighlight();
    showSelectionCallout(ann);
    openAnnotationViewer(ann);
}

// ============ Slider Utilities ============

/**
 * Converts slider value (25-600) to multiplier using exponential scaling.
 * Must match the formula in lighting.js for consistency.
 */
function sliderToMultiplier(sliderValue) {
    if (sliderValue <= 100) {
        return 0.25 * Math.pow(4, (sliderValue - 25) / 75);
    } else {
        return Math.pow(50, (sliderValue - 100) / 500);
    }
}

/**
 * Formats multiplier for display (e.g., "×2.5" or "×50").
 */
function formatMultiplier(multiplier) {
    if (multiplier < 10) {
        return `×${multiplier.toFixed(1)}`;
    } else {
        return `×${Math.round(multiplier)}`;
    }
}

/**
 * Restores one size slider from localStorage.
 *
 * @param {string} storageKey  localStorage key holding the raw slider value.
 * @param {string} stateKey    Property on `state` to receive the multiplier.
 * @param {string} sliderKey   Property on `dom` for the range input.
 * @param {string} valueKey    Property on `dom` for the numeric readout span.
 * @param {?string} fallbackValue Raw slider value to use when the key is
 *        absent. Used to seed the marker sliders introduced in the point-size
 *        split from the single 'meshnotes_pointSize' key they replaced, so a
 *        user's existing preference carries over instead of silently
 *        resetting to ×1.0. Pass null for sliders with no predecessor.
 */
function restoreSizeSlider(storageKey, stateKey, sliderKey, valueKey, fallbackValue = null) {
    const saved = localStorage.getItem(storageKey) ?? fallbackValue;
    if (!saved) return;
    const sliderValue = parseInt(saved);
    if (!Number.isFinite(sliderValue)) return;
    dom[sliderKey].value = sliderValue;
    state[stateKey] = sliderToMultiplier(sliderValue);
    dom[valueKey].textContent = formatMultiplier(state[stateKey]);
}

// Load saved settings
function loadSavedSettings() {
    // Marker sizes. Point size keeps the original key; the other three fall
    // back to it so a pre-split preference applies to all marker classes.
    const savedPointSize = localStorage.getItem('meshnotes_pointSize');
    restoreSizeSlider('meshnotes_pointSize', 'pointSizeMultiplier',
        'pointSizeSlider', 'pointSizeValue');
    restoreSizeSlider('meshnotes_vertexSize', 'vertexSizeMultiplier',
        'vertexSizeSlider', 'vertexSizeValue', savedPointSize);
    restoreSizeSlider('meshnotes_boxHandleSize', 'boxHandleSizeMultiplier',
        'boxHandleSizeSlider', 'boxHandleSizeValue', savedPointSize);
    restoreSizeSlider('meshnotes_measureMarkerSize', 'measureMarkerSizeMultiplier',
        'measureMarkerSizeSlider', 'measureMarkerSizeValue', savedPointSize);

    // Text size
    restoreSizeSlider('meshnotes_textSize', 'textSizeMultiplier',
        'textSizeSlider', 'textSizeValue');

    // Selection callout on/off. Restored before the opacity below, because the
    // setter disables the opacity slider when the callout is off and the
    // opacity restore only writes that slider's value.
    const savedCalloutEnabled = localStorage.getItem('meshnotes_calloutEnabled');
    if (savedCalloutEnabled !== null) {
        setCalloutEnabled(savedCalloutEnabled === 'true');
    }

    // Selection callout opacity
    const savedCalloutOpacity = localStorage.getItem('meshnotes_calloutOpacity');
    if (savedCalloutOpacity) {
        const sliderValue = parseInt(savedCalloutOpacity);
        dom.calloutOpacitySlider.value = sliderValue;
        state.calloutOpacity = sliderValue / 100;
        dom.calloutOpacityValue.textContent = `${sliderValue}%`;
        document.documentElement.style.setProperty('--ac-opacity', state.calloutOpacity);
    }
    
    // Background color
    const savedBackgroundColor = localStorage.getItem('meshnotes_backgroundColor');
    if (savedBackgroundColor) {
        setBackgroundColor(savedBackgroundColor);
    }
    
    // Default author
    const savedDefaultAuthor = localStorage.getItem('meshnotes_defaultAuthor');
    if (savedDefaultAuthor) {
        state.defaultAuthor = savedDefaultAuthor;
        dom.settingsDefaultAuthor.value = savedDefaultAuthor;
    }
    
    // Default author ORCID
    const savedDefaultAuthorOrcid = localStorage.getItem('meshnotes_defaultAuthorOrcid');
    if (savedDefaultAuthorOrcid) {
        state.defaultAuthorOrcid = savedDefaultAuthorOrcid;
        dom.settingsDefaultAuthorOrcid.value = savedDefaultAuthorOrcid;
    }
    
    // Default annotation language ('' = browser default)
    const savedDefaultLanguage = localStorage.getItem('meshnotes_defaultLanguage');
    if (savedDefaultLanguage) {
        state.defaultLanguage = savedDefaultLanguage;
        dom.settingsDefaultLanguage.value = savedDefaultLanguage;
    }
    
    // Measurement unit
    const savedMeasurementUnit = localStorage.getItem('meshnotes_measurementUnit');
    if (savedMeasurementUnit) {
        state.measurementUnit = savedMeasurementUnit;
        // Use setMeasurementUnit to properly update the UI (handles custom values)
        setMeasurementUnit(savedMeasurementUnit);
    }
    
    // Measurement colors
    const savedMeasurementLineColor = localStorage.getItem('meshnotes_measurementLineColor');
    if (savedMeasurementLineColor) {
        state.measurementLineColor = savedMeasurementLineColor;
        dom.settingsMeasurementLineColor.value = savedMeasurementLineColor;
    }
    
    const savedMeasurementPointColor = localStorage.getItem('meshnotes_measurementPointColor');
    if (savedMeasurementPointColor) {
        state.measurementPointColor = savedMeasurementPointColor;
        dom.settingsMeasurementPointColor.value = savedMeasurementPointColor;
    }
    
    // Model display colors
    const savedMeshColor = localStorage.getItem('meshnotes_meshColor');
    if (savedMeshColor) {
        state.meshColor = savedMeshColor;
        dom.settingsMeshColor.value = savedMeshColor;
    }
    
    const savedWireframeColor = localStorage.getItem('meshnotes_wireframeColor');
    if (savedWireframeColor) {
        state.wireframeColor = savedWireframeColor;
        dom.settingsWireframeColor.value = savedWireframeColor;
    }
    
    // PDF export settings
    const savedPdfTitle = localStorage.getItem('meshnotes_pdfTitle');
    if (savedPdfTitle) {
        state.pdfTitle = savedPdfTitle;
        dom.settingsPdfTitle.value = savedPdfTitle;
    }
    
    const savedPdfInstitution = localStorage.getItem('meshnotes_pdfInstitution');
    if (savedPdfInstitution) {
        state.pdfInstitution = savedPdfInstitution;
        dom.settingsPdfInstitution.value = savedPdfInstitution;
    }
    
    const savedPdfProject = localStorage.getItem('meshnotes_pdfProject');
    if (savedPdfProject) {
        state.pdfProject = savedPdfProject;
        dom.settingsPdfProject.value = savedPdfProject;
    }
    
    const savedPdfAccentColor = localStorage.getItem('meshnotes_pdfAccentColor');
    if (savedPdfAccentColor) {
        state.pdfAccentColor = savedPdfAccentColor;
        dom.settingsPdfAccentColor.value = savedPdfAccentColor;
    }
    
    const savedPdfPageSize = localStorage.getItem('meshnotes_pdfPageSize');
    if (savedPdfPageSize) {
        state.pdfPageSize = savedPdfPageSize;
        dom.settingsPdfPageSize.value = savedPdfPageSize;
    }
    
    const savedPdfOrientation = localStorage.getItem('meshnotes_pdfOrientation');
    if (savedPdfOrientation) {
        state.pdfOrientation = savedPdfOrientation;
        dom.settingsPdfOrientation.value = savedPdfOrientation;
    }
    
    const savedPdfDpi = localStorage.getItem('meshnotes_pdfDpi');
    if (savedPdfDpi) {
        state.pdfDpi = parseInt(savedPdfDpi);
        dom.settingsPdfDpi.value = savedPdfDpi;
    }
    
    const savedPdfCameraDistance = localStorage.getItem('meshnotes_pdfCameraDistance');
    if (savedPdfCameraDistance) {
        state.pdfCameraDistance = parseFloat(savedPdfCameraDistance);
        dom.settingsPdfCameraDistance.value = savedPdfCameraDistance;
        dom.settingsPdfCameraDistanceValue.textContent = `×${parseFloat(savedPdfCameraDistance).toFixed(1)}`;
    }
    
    const savedPdfCameraAngle = localStorage.getItem('meshnotes_pdfCameraAngle');
    if (savedPdfCameraAngle) {
        state.pdfCameraAngle = parseInt(savedPdfCameraAngle);
        dom.settingsPdfCameraAngle.value = savedPdfCameraAngle;
        dom.settingsPdfCameraAngleValue.textContent = `${savedPdfCameraAngle}°`;
    }
    
    // Screenshot quality
    const savedScreenshotQuality = localStorage.getItem('meshnotes_screenshotQuality');
    if (savedScreenshotQuality) {
        setScreenshotQuality(savedScreenshotQuality);
    }

    // Six-view plate
    const savedPlatePngWidth = localStorage.getItem('meshnotes_platePngWidth');
    if (savedPlatePngWidth) {
        setPlatePngWidth(savedPlatePngWidth);
    }

    const savedPlateCellShape = localStorage.getItem('meshnotes_plateCellShape');
    if (savedPlateCellShape) {
        setPlateCellShape(savedPlateCellShape);
    }

    const savedPlateProjection = localStorage.getItem('meshnotes_plateProjection');
    if (savedPlateProjection) {
        setPlateProjection(savedPlateProjection);
    }

    const savedPlatePdfDpi = localStorage.getItem('meshnotes_platePdfDpi');
    if (savedPlatePdfDpi) {
        setPlatePdfDpi(savedPlatePdfDpi);
    }

    // Survey import (the six visible options; the remembered column mappings
    // are read from storage when a CSV is opened, see getSurveyMappings)
    restoreSurveySettings();
}

// Expose key variables for console debugging
window.meshnotesDebug = {
    getScene: () => state.scene,
    getModel: () => state.currentModel,
    getState: () => state,
    checkColors: () => {
        if (!state.currentModel) {
            console.log('No model loaded');
            return;
        }
        let report = { vertexColorsAttribute: [], vertexColorsWithData: [], materialColors: [], textures: [] };
        state.currentModel.traverse((child) => {
            if (child.isMesh) {
                const name = child.name || 'unnamed mesh';
                if (child.geometry.attributes.color) {
                    report.vertexColorsAttribute.push(name);
                    const colorAttr = child.geometry.attributes.color;
                    const count = colorAttr.count;
                    let hasRealColors = false;
                    const samplesToCheck = Math.min(50, count);
                    for (let i = 0; i < samplesToCheck; i++) {
                        const idx = Math.floor(i * count / samplesToCheck);
                        const r = colorAttr.getX(idx);
                        const g = colorAttr.getY(idx);
                        const b = colorAttr.getZ(idx);
                        if (r < 0.99 || g < 0.99 || b < 0.99) {
                            hasRealColors = true;
                            break;
                        }
                    }
                    if (hasRealColors) {
                        report.vertexColorsWithData.push(name);
                    }
                }
                const materials = Array.isArray(child.material) ? child.material : [child.material];
                materials.forEach((mat, i) => {
                    if (mat.color && (mat.color.r !== 1 || mat.color.g !== 1 || mat.color.b !== 1)) {
                        report.materialColors.push(`${name}: rgb(${mat.color.r.toFixed(2)}, ${mat.color.g.toFixed(2)}, ${mat.color.b.toFixed(2)})`);
                    }
                    if (mat.map) {
                        report.textures.push(`${name}: has texture map`);
                    }
                });
            }
        });
        console.log('=== Model Color Report ===');
        console.log('Vertex color attribute exists:', report.vertexColorsAttribute.length > 0 ? report.vertexColorsAttribute : 'NONE');
        console.log('Vertex colors with actual data:', report.vertexColorsWithData.length > 0 ? report.vertexColorsWithData : 'NONE (all white)');
        console.log('Material Colors found:', report.materialColors.length > 0 ? report.materialColors : 'NONE');
        console.log('Textures found:', report.textures.length > 0 ? report.textures : 'NONE');
        console.log('hasVertexColors flag (enables Colors mode):', state.hasVertexColors);
        return report;
    }
};

// Start the application
init();
loadSavedSettings();
loadFromUrlParams();
