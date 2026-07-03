import * as THREE from 'three';
import { FilesetResolver, HandLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.9/vision_bundle.mjs';

// ---- DOM Elements ----
const video = document.getElementById('webcam');
const canvasThree = document.getElementById('three-canvas');
const canvasTracking = document.getElementById('tracking-canvas');
const ctxTracking = canvasTracking.getContext('2d');
const uiContainer = document.getElementById('ui-container');
const cameraPrompt = document.getElementById('camera-prompt');
const btnEnableCamera = document.getElementById('btn-enable-camera');
const gestureStatus = document.getElementById('gesture-status');
const chargeStatus = document.getElementById('charge-status');
const themeStatus = document.getElementById('theme-status');

// ---- State ----
let handLandmarker = undefined;
let webcamRunning = false;
let lastVideoTime = -1;

const numParticles = 8000;
let particlesGeometry, particlesMaterial, particleSystem;
let targetPositions = new Float32Array(numParticles * 3);
let currentColors = new Float32Array(numParticles * 3);
let targetColors = new Float32Array(numParticles * 3);
let currentShape = 'sphere';
let particleBaseColor = new THREE.Color(0x00f0ff);

let isPinching = false;
let pinchCharge = 0; // 0 to 1
let isCollapsing = false;
let targetCollapse = 0;
let currentCollapse = 0;
let collapseDebounce = 0;

// Zoom state
let cameraZ = 1200;
const minZoom = 400;
const maxZoom = 2500;
const targetCameraZ = { value: 1200 };

// Smoothing state for hand gestures
const smoothedHand = { x: 0, y: 0, z: 0 };
let smoothedScale = 1.0;
let targetScale = 1.0;

// ---- Three.js Setup ----
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 1, 10000);
camera.position.z = cameraZ;

const renderer = new THREE.WebGLRenderer({ canvas: canvasThree, alpha: true, antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);

// Initialize Particles
function initParticles() {
    particlesGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array(numParticles * 3);
    const sizes = new Float32Array(numParticles);

    for (let i = 0; i < numParticles; i++) {
        sizes[i] = Math.random() * 2 + 1.5;
        // Init colors to white initially before first theme applied
        currentColors[i*3] = 1.0;
        currentColors[i*3+1] = 1.0;
        currentColors[i*3+2] = 1.0;
    }

    particlesGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particlesGeometry.setAttribute('color', new THREE.BufferAttribute(currentColors, 3));
    particlesGeometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

    particlesMaterial = new THREE.ShaderMaterial({
        uniforms: {
            time: { value: 0 },
            baseColor: { value: particleBaseColor },
            pinchCharge: { value: 0 },
            collapseFactor: { value: 0 }
        },
        vertexShader: `
            uniform float time;
            uniform float pinchCharge;
            uniform float collapseFactor;
            attribute float size;
            attribute vec3 color;
            varying vec3 vColor;
            void main() {
                vColor = color;
                
                // Additive noise/pulsing based on pinch charge
                vec3 pos = position;
                float noise = sin(pos.x * 0.05 + time * 5.0) * sin(pos.y * 0.05 + time * 5.0) * sin(pos.z * 0.05 + time * 5.0);
                pos += normal * noise * pinchCharge * 60.0;
                
                // Collapse towards center dramatically
                pos = mix(pos, vec3(0.0), collapseFactor);

                vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
                // Size pulsing with pinch
                gl_PointSize = size * (1.0 + pinchCharge * 2.0) * (300.0 / -mvPosition.z);
                gl_Position = projectionMatrix * mvPosition;
            }
        `,
        fragmentShader: `
            uniform vec3 baseColor;
            uniform float pinchCharge;
            uniform float collapseFactor;
            varying vec3 vColor;
            void main() {
                // Circular soft particle
                vec2 xy = gl_PointCoord.xy - vec2(0.5);
                float ll = length(xy);
                if (ll > 0.5) discard;
                
                // Glow effect
                float alpha = smoothstep(0.5, 0.1, ll);
                
                // Mix base color with white during high pinch or collapse
                float intensity = max(pinchCharge * 0.8, collapseFactor);
                vec3 finalColor = mix(vColor, vec3(1.0), intensity);
                
                gl_FragColor = vec4(finalColor, alpha * (0.6 + intensity * 0.4));
            }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });

    particleSystem = new THREE.Points(particlesGeometry, particlesMaterial);
    scene.add(particleSystem);

    updateShape(currentShape);
}

// Shape Generators
const shapes = {
    sphere: (i, num) => {
        const phi = Math.acos(-1 + (2 * i) / num);
        const theta = Math.sqrt(num * Math.PI) * phi;
        const r = 300 + (Math.random() - 0.5) * 50;
        return {
            x: r * Math.cos(theta) * Math.sin(phi),
            y: r * Math.sin(theta) * Math.sin(phi),
            z: r * Math.cos(phi)
        };
    },
    heart: (i, num) => {
        const t = Math.random() * Math.PI * 2;
        let x = 16 * Math.pow(Math.sin(t), 3);
        let y = 13 * Math.cos(t) - 5 * Math.cos(2*t) - 2 * Math.cos(3*t) - Math.cos(4*t);
        const scale = 18;
        x *= scale;
        y *= scale;
        const z = (Math.random() - 0.5) * 80;
        const spread = Math.random() * 40;
        const angle = Math.random() * Math.PI * 2;
        return { x: x + Math.cos(angle)*spread, y: y + Math.sin(angle)*spread, z: z };
    },
    flower: (i, num) => {
        const t = Math.random() * Math.PI * 2;
        const r = 200 + Math.sin(t * 5) * 100; // 5 petals
        const spread = (Math.random() - 0.5) * 40;
        return {
            x: (r + spread) * Math.cos(t),
            y: (r + spread) * Math.sin(t),
            z: (Math.random() - 0.5) * 50
        };
    },
    saturn: (i, num) => {
        if (i < num * 0.4) {
            const phi = Math.acos(-1 + (2 * i) / (num * 0.4));
            const theta = Math.sqrt((num * 0.4) * Math.PI) * phi;
            const r = 150;
            return {
                x: r * Math.cos(theta) * Math.sin(phi),
                y: r * Math.sin(theta) * Math.sin(phi),
                z: r * Math.cos(phi)
            };
        } else {
            const t = Math.random() * Math.PI * 2;
            const r = 220 + Math.random() * 120;
            return { x: r * Math.cos(t), y: (Math.random() - 0.5) * 20, z: r * Math.sin(t) };
        }
    },
    fireworks: (i, num) => {
        const u = Math.random();
        const v = Math.random();
        const theta = 2 * Math.PI * u;
        const phi = Math.acos(2 * v - 1);
        const r = Math.pow(Math.random(), 0.5) * 400;
        return {
            x: r * Math.sin(phi) * Math.cos(theta),
            y: r * Math.sin(phi) * Math.sin(theta),
            z: r * Math.cos(phi)
        };
    }
};

function updateShape(shapeName) {
    const generator = shapes[shapeName];
    if (!generator) return;
    for (let i = 0; i < numParticles; i++) {
        const pos = generator(i, numParticles);
        targetPositions[i * 3] = pos.x;
        targetPositions[i * 3 + 1] = pos.y;
        targetPositions[i * 3 + 2] = pos.z;
    }
}

// Premium Themes
const themes = {
    neonBlue: { name: "Neon Blue", base: 0x00f0ff, variance: [0x00ffff, 0x00aaff, 0x5555ff] },
    cyan: { name: "Cyan", base: 0x00ffff, variance: [0x00ffff, 0x00ffcc, 0xaaffff] },
    purple: { name: "Purple", base: 0xaa00ff, variance: [0xff00ff, 0x8800ff, 0x5500aa] },
    gold: { name: "Premium Gold", base: 0xffd700, variance: [0xffaa00, 0xffffaa, 0xffcc00] },
    pink: { name: "Vivid Pink", base: 0xff007f, variance: [0xff00aa, 0xff55aa, 0xff0055] },
    emerald: { name: "Emerald", base: 0x00ff55, variance: [0x00ff88, 0x00aa44, 0x55ffaa] },
    multicolor: { name: "Multicolor", base: 0xffffff, variance: [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff, 0x00ffff] }
};

const themeNames = Object.keys(themes);
let currentThemeIndex = 0;
let lastThemeChangeTime = 0;

function updateColors(themeName) {
    const t = themes[themeName] || themes.neonBlue;
    particleBaseColor.setHex(t.base);
    themeStatus.innerText = `Theme: ${t.name}`;
    
    const color = new THREE.Color();
    for(let i = 0; i < numParticles; i++) {
        const hex = t.variance[Math.floor(Math.random() * t.variance.length)];
        color.setHex(hex);
        targetColors[i*3] = color.r;
        targetColors[i*3+1] = color.g;
        targetColors[i*3+2] = color.b;
    }
    document.documentElement.style.setProperty('--accent-color', '#' + t.base.toString(16).padStart(6, '0'));
}

// ---- UI Listeners ----
document.querySelectorAll('.btn-shape').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.btn-shape').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        currentShape = e.target.dataset.shape;
        updateShape(currentShape);
    });
});

document.getElementById('btn-zoom-in').addEventListener('click', () => {
    targetCameraZ.value = Math.max(minZoom, targetCameraZ.value - 200);
});
document.getElementById('btn-zoom-out').addEventListener('click', () => {
    targetCameraZ.value = Math.min(maxZoom, targetCameraZ.value + 200);
});

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    canvasTracking.width = window.innerWidth;
    canvasTracking.height = window.innerHeight;
});


// ---- MediaPipe Hand Tracking Setup ----
async function initHandTracking() {
    gestureStatus.innerText = "Loading AI models...";
    const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.9/wasm"
    );
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
            modelAssetPath: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
            delegate: "GPU"
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.7,
        minHandPresenceConfidence: 0.7,
        minTrackingConfidence: 0.7
    });
    gestureStatus.innerText = "Ready";
}

// ---- Camera Setup ----
let isAppInitialized = false;

function startCamera() {
    const errorEl = document.getElementById('camera-error');
    errorEl.style.display = 'none';
    btnEnableCamera.innerText = "Requesting...";

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        errorEl.style.display = 'block';
        errorEl.innerText = "Camera API is not supported in your browser. Please try using a modern browser or ensure you are on localhost/HTTPS.";
        btnEnableCamera.innerText = "Retry Camera Access";
        return;
    }

    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
        .then(stream => {
            video.srcObject = stream;
            video.play().catch(e => console.error("Error playing video:", e));
            
            video.addEventListener('loadeddata', () => {
                if (isAppInitialized) return; // Prevent duplicate initialization
                isAppInitialized = true;

                webcamRunning = true;
                cameraPrompt.classList.add('hidden');
                uiContainer.classList.remove('hidden');
                
                canvasTracking.width = window.innerWidth;
                canvasTracking.height = window.innerHeight;
                
                initParticles();
                updateColors('neonBlue');
                
                // Init hand tracking only after camera is granted
                if (!handLandmarker) {
                    initHandTracking();
                }
                requestAnimationFrame(animate);
            }, { once: true });
        })
        .catch(err => {
            console.error("Camera access denied or error:", err);
            cameraPrompt.classList.remove('hidden');
            uiContainer.classList.add('hidden');
            errorEl.style.display = 'block';
            errorEl.innerText = "Permission denied or camera not found. Please allow camera access in your browser settings and try again. (" + err.message + ")";
            btnEnableCamera.innerText = "Retry Camera Access";
        });
}

btnEnableCamera.addEventListener('click', startCamera);

// ---- Gesture Math & Logic ----
function calculateDistance(p1, p2) {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
}

function getCenter(p1, p2) {
    return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}

function isSingleFingerPoke(landmarks) {
    const indexUp = landmarks[8].y < landmarks[6].y;
    const middleDown = landmarks[12].y > landmarks[10].y;
    const ringDown = landmarks[16].y > landmarks[14].y;
    const pinkyDown = landmarks[20].y > landmarks[18].y;
    return indexUp && middleDown && ringDown && pinkyDown;
}

// ---- Main Render Loop ----
const clock = new THREE.Clock();

function animate() {
    requestAnimationFrame(animate);
    
    const delta = clock.getDelta();
    const time = clock.getElapsedTime();

    // Auto theme cycle every 5 seconds
    if (time - lastThemeChangeTime > 5.0) {
        lastThemeChangeTime = time;
        currentThemeIndex = (currentThemeIndex + 1) % themeNames.length;
        updateColors(themeNames[currentThemeIndex]);
    }

    let handsDetected = 0;
    
    if (webcamRunning && handLandmarker) {
        if (video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime;
            const results = handLandmarker.detectForVideo(video, performance.now());
            
            ctxTracking.clearRect(0, 0, canvasTracking.width, canvasTracking.height);
            
            if (collapseDebounce > 0) {
                collapseDebounce -= delta;
            }
            
            if (results.landmarks && results.landmarks.length > 0) {
                handsDetected = results.landmarks.length;
                
                for (const landmarks of results.landmarks) {
                    drawHandOverlay(landmarks);
                }

                // 1. Two-hand scale
                if (handsDetected === 2) {
                    const leftHandCenter = landmarksCenter(results.landmarks[0]);
                    const rightHandCenter = landmarksCenter(results.landmarks[1]);
                    
                    const dist = calculateDistance(leftHandCenter, rightHandCenter);
                    targetScale = THREE.MathUtils.clamp((dist - 0.1) * 3 + 0.5, 0.5, 2.5);
                    
                    const center = getCenter(leftHandCenter, rightHandCenter);
                    targetRotation(center);
                    
                    gestureStatus.innerText = "Two Hands: Scaling";
                    isPinching = false;
                    targetCollapse = 0.0;
                } 
                // 2. Single Hand
                else if (handsDetected === 1) {
                    const landmarks = results.landmarks[0];
                    const center = landmarksCenter(landmarks);
                    
                    const thumbTip = landmarks[4];
                    const indexTip = landmarks[8];
                    const pinchDist = calculateDistance(thumbTip, indexTip);
                    
                    // Pinch Interaction redesign
                    // < 0.03 = Full Pinch (Collapse)
                    // < 0.08 = Light Pinch (Charge)
                    
                    if (pinchDist < 0.03 && collapseDebounce <= 0) {
                        // Pinch Collapse
                        isPinching = false;
                        targetCollapse = 1.0;
                        gestureStatus.innerText = "Pinch: COLLAPSE!";
                        collapseDebounce = 2.0; // Prevent spamming
                    } else if (pinchDist < 0.08 && targetCollapse < 0.5) {
                        // Pinch Charge Tension
                        isPinching = true;
                        gestureStatus.innerText = "Pinch: Charging Energy";
                    } else {
                        // Normal Movement
                        isPinching = false;
                        if (collapseDebounce <= 1.0) { // Keep collapsed for a brief moment after release
                            targetCollapse = 0.0;
                        }
                        
                        // Check single finger poke (Alternative collapse)
                        if (isSingleFingerPoke(landmarks) && collapseDebounce <= 0) {
                            targetCollapse = 1.0;
                            gestureStatus.innerText = "One Finger: Collapse!";
                            collapseDebounce = 2.0;
                        } else {
                            if (targetCollapse < 0.5) {
                                gestureStatus.innerText = "One Hand: Moving";
                            }
                            targetRotation(center);
                            targetScale = 1.0;
                        }
                    }
                }
            } else {
                targetCollapse = 0.0;
                isPinching = false;
                gestureStatus.innerText = "Ready";
                targetScale = 1.0;
            }
        }
    }

    // 2. Interpolate state (Smoothing)
    smoothedScale = THREE.MathUtils.lerp(smoothedScale, targetScale, delta * 5.0);
    particleSystem.scale.set(smoothedScale, smoothedScale, smoothedScale);

    if (isPinching) {
        pinchCharge = THREE.MathUtils.lerp(pinchCharge, 1.0, delta * 3.0);
    } else {
        pinchCharge = THREE.MathUtils.lerp(pinchCharge, 0.0, delta * 5.0);
    }
    chargeStatus.innerText = `Charge: ${Math.round(pinchCharge * 100)}%`;
    
    currentCollapse = THREE.MathUtils.lerp(currentCollapse, targetCollapse, delta * (targetCollapse > 0 ? 12.0 : 3.0));

    // Smooth camera zoom
    cameraZ = THREE.MathUtils.lerp(cameraZ, targetCameraZ.value, delta * 4.0);
    camera.position.z = cameraZ;

    // Smooth sphere rotation
    particleSystem.rotation.x = THREE.MathUtils.lerp(particleSystem.rotation.x, smoothedHand.y * Math.PI, delta * 5.0);
    particleSystem.rotation.y = THREE.MathUtils.lerp(particleSystem.rotation.y, smoothedHand.x * Math.PI, delta * 5.0);

    // 3. Update Particles
    if (particlesGeometry) {
        const positions = particlesGeometry.attributes.position.array;
        
        // Morph interpolation & Color Lerping
        for (let i = 0; i < numParticles * 3; i++) {
            // Position
            positions[i] = THREE.MathUtils.lerp(positions[i], targetPositions[i], delta * 3.0);
            
            // Color
            currentColors[i] = THREE.MathUtils.lerp(currentColors[i], targetColors[i], delta * 2.0);
        }
        
        particlesGeometry.attributes.position.needsUpdate = true;
        particlesGeometry.attributes.color.needsUpdate = true;
        
        // Update shader uniforms
        particlesMaterial.uniforms.time.value = time;
        particlesMaterial.uniforms.pinchCharge.value = pinchCharge;
        particlesMaterial.uniforms.collapseFactor.value = currentCollapse;
    }

    // 4. Render
    renderer.render(scene, camera);
}

// Helpers
function landmarksCenter(landmarks) {
    let x = 0, y = 0, z = 0;
    for (let l of landmarks) {
        x += l.x;
        y += l.y;
        z += l.z;
    }
    return { x: x / landmarks.length, y: y / landmarks.length, z: z / landmarks.length };
}

function targetRotation(center) {
    const mappedX = (center.x - 0.5) * 2.0; 
    const mappedY = (center.y - 0.5) * 2.0;
    
    smoothedHand.x = mappedX;
    smoothedHand.y = mappedY;
}

// Draw premium hand tracking overlay
function drawHandOverlay(landmarks) {
    const w = canvasTracking.width;
    const h = canvasTracking.height;

    ctxTracking.lineWidth = 5;
    ctxTracking.strokeStyle = "rgba(0, 255, 255, 1.0)";
    ctxTracking.fillStyle = "rgba(255, 255, 255, 1.0)";
    ctxTracking.shadowBlur = 20;
    ctxTracking.shadowColor = "rgba(0, 255, 255, 1.0)";

    // Connections
    const connections = HandLandmarker.HAND_CONNECTIONS;
    for (let c of connections) {
        const p1 = landmarks[c.start];
        const p2 = landmarks[c.end];
        
        ctxTracking.beginPath();
        ctxTracking.moveTo(p1.x * w, p1.y * h);
        ctxTracking.lineTo(p2.x * w, p2.y * h);
        ctxTracking.stroke();
    }

    // Landmarks
    for (let i = 0; i < landmarks.length; i++) {
        const p = landmarks[i];
        ctxTracking.beginPath();
        // Make fingertips bigger
        const radius = [4, 8, 12, 16, 20].includes(i) ? 10 : 6;
        ctxTracking.arc(p.x * w, p.y * h, radius, 0, 2 * Math.PI);
        ctxTracking.fill();
    }
    
    ctxTracking.shadowBlur = 0;
}

// Start
startCamera();
