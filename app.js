import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CITIES } from './cities.js';

// ─── Constants ───
const EARTH_RADIUS = 5;
const AXIAL_TILT_DEG = 23.44;
const AXIAL_TILT_RAD = THREE.MathUtils.degToRad(AXIAL_TILT_DEG);
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// ─── Scene Setup ───
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 5, 14);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.getElementById('canvas-container').appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.minDistance = 7;
controls.maxDistance = 30;

// ─── Starfield ───
(function createStarfield() {
    const geo = new THREE.BufferGeometry();
    const positions = [];
    for (let i = 0; i < 6000; i++) {
        const r = 200 + Math.random() * 300;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        positions.push(
            r * Math.sin(phi) * Math.cos(theta),
            r * Math.sin(phi) * Math.sin(theta),
            r * Math.cos(phi)
        );
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.5, sizeAttenuation: true })));
})();

// ─── Texture Loading ───
const textureLoader = new THREE.TextureLoader();
const TEX_BASE = 'https://unpkg.com/three-globe@2.31.1/example/img/';

const earthDayTex = textureLoader.load(TEX_BASE + 'earth-blue-marble.jpg');
const earthNightTex = textureLoader.load(TEX_BASE + 'earth-night.jpg');
const earthBumpTex = textureLoader.load(TEX_BASE + 'earth-topology.png');

[earthDayTex, earthNightTex, earthBumpTex].forEach(t => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
});

// ─── Earth Group (handles axial tilt) ───
const earthGroup = new THREE.Group();
scene.add(earthGroup);

// ─── Earth Mesh with Day/Night Shader ───
const earthGeometry = new THREE.SphereGeometry(EARTH_RADIUS, 128, 64);
const earthMaterial = new THREE.ShaderMaterial({
    uniforms: {
        dayMap: { value: earthDayTex },
        nightMap: { value: earthNightTex },
        bumpMap: { value: earthBumpTex },
        sunDirection: { value: new THREE.Vector3(1, 0, 0) },
        showHeatmap: { value: 1.0 },
    },
    vertexShader: `
        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vPosition;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        void main() {
            vUv = uv;
            vNormal = normalize(normalMatrix * normal);
            vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
            vPosition = (modelViewMatrix * vec4(position, 1.0)).xyz;
            vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: `
        uniform sampler2D dayMap;
        uniform sampler2D nightMap;
        uniform sampler2D bumpMap;
        uniform vec3 sunDirection;
        uniform float showHeatmap;

        varying vec3 vNormal;
        varying vec3 vWorldNormal;
        varying vec3 vPosition;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        // Color ramp: dark blue → blue → cyan → green → yellow → orange → red → white-hot
        vec3 heatColor(float t) {
            t = clamp(t, 0.0, 1.0);
            if (t < 0.15) return mix(vec3(0.05, 0.0, 0.2), vec3(0.0, 0.1, 0.5), t / 0.15);
            if (t < 0.30) return mix(vec3(0.0, 0.1, 0.5), vec3(0.0, 0.4, 0.7), (t - 0.15) / 0.15);
            if (t < 0.45) return mix(vec3(0.0, 0.4, 0.7), vec3(0.1, 0.7, 0.3), (t - 0.30) / 0.15);
            if (t < 0.60) return mix(vec3(0.1, 0.7, 0.3), vec3(0.9, 0.9, 0.1), (t - 0.45) / 0.15);
            if (t < 0.75) return mix(vec3(0.9, 0.9, 0.1), vec3(1.0, 0.55, 0.0), (t - 0.60) / 0.15);
            if (t < 0.90) return mix(vec3(1.0, 0.55, 0.0), vec3(1.0, 0.15, 0.0), (t - 0.75) / 0.15);
            return mix(vec3(1.0, 0.15, 0.0), vec3(1.0, 0.6, 0.5), (t - 0.90) / 0.10);
        }

        void main() {
            vec3 dayColor = texture2D(dayMap, vUv).rgb;
            vec3 nightColor = texture2D(nightMap, vUv).rgb;
            float bump = texture2D(bumpMap, vUv).r;

            vec3 sunDir = normalize(sunDirection);
            vec3 normal = normalize(vWorldNormal);
            vec3 viewDir = normalize(-vPosition);
            float NdotL = dot(normal, sunDir);

            // ── Sunlight intensity at this point ──
            // Direct illumination factor (cosine law)
            float directLight = max(NdotL, 0.0);

            // Atmospheric extinction: light near horizon travels through more air
            // Approximate air mass factor
            float sinElevation = NdotL; // sun elevation sine at this surface point
            float airMass = sinElevation > 0.01 ? 1.0 / sinElevation : 100.0;
            float atmosphericTransmission = sinElevation > 0.0 ? pow(0.7, pow(0.678, min(airMass, 40.0))) : 0.0;

            // Combined solar irradiance (0 = no light, 1 = maximum direct overhead sun)
            float solarIntensity = directLight * atmosphericTransmission;

            // ── Day/night base rendering ──
            float dayFactor = smoothstep(-0.15, 0.2, NdotL);
            float twilightFactor = smoothstep(-0.25, -0.05, NdotL); // civil twilight zone

            // Bump shading
            float bumpShading = 1.0 + (bump - 0.5) * 0.18;

            // Day side: vary brightness strongly with sun angle
            // Areas with sun directly overhead are much brighter than areas near terminator
            float dayBrightness = 0.15 + 0.85 * pow(directLight, 0.7);
            vec3 litDay = dayColor * dayBrightness * bumpShading;

            // Twilight: warm orange tones at the terminator
            vec3 twilightTint = vec3(1.0, 0.6, 0.3);
            float twilightBand = smoothstep(-0.05, 0.05, NdotL) * smoothstep(0.15, 0.05, NdotL);
            litDay = mix(litDay, litDay * twilightTint * 1.3, twilightBand * 0.4);

            // Night side: city lights, dimmer in deep night
            vec3 litNight = nightColor * 1.8;
            float deepNight = smoothstep(0.0, -0.3, NdotL);
            litNight *= 0.5 + 0.5 * deepNight;

            // Blend day and night
            vec3 baseColor = mix(litNight, litDay, dayFactor);

            // ── Sunlight density heatmap overlay ──
            vec3 heat = heatColor(solarIntensity);

            // On night side, show cold blue tones proportional to how far from sun
            float nightCold = (1.0 - dayFactor) * 0.4;
            vec3 coldOverlay = vec3(0.05, 0.08, 0.3) * nightCold;

            // Blend heatmap with base texture
            float heatAlpha = showHeatmap * 0.45;
            vec3 color = mix(baseColor, baseColor * 0.5 + heat * 0.7, heatAlpha * dayFactor);
            // Add cold tint on night side
            color += coldOverlay * showHeatmap;

            // For night side, keep it dark but tint with deep blue for cold
            color = mix(color, baseColor, 1.0 - showHeatmap);
            color = mix(baseColor, mix(baseColor, baseColor * 0.5 + heat * 0.7, dayFactor * 0.45) + coldOverlay, showHeatmap);

            // ── Atmosphere rim ──
            float rim = pow(1.0 - max(dot(viewDir, normalize(vNormal)), 0.0), 3.5);
            vec3 atmosColor = mix(vec3(0.05, 0.1, 0.25), vec3(0.3, 0.6, 1.0), dayFactor);
            // Sunset rim at terminator
            vec3 sunsetRim = vec3(1.0, 0.4, 0.15) * twilightBand;
            color += (atmosColor + sunsetRim) * rim * 0.5;

            // ── Ocean specular ──
            if (bump < 0.3 && dayFactor > 0.1) {
                vec3 halfVec = normalize(sunDir + viewDir);
                float spec = pow(max(dot(normalize(vNormal), halfVec), 0.0), 80.0);
                color += vec3(0.5, 0.55, 0.6) * spec * 0.3 * dayFactor;
            }

            gl_FragColor = vec4(color, 1.0);
        }
    `
});
const earth = new THREE.Mesh(earthGeometry, earthMaterial);
earthGroup.add(earth);

// ─── Atmosphere shell ───
const atmosGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.015, 64, 32);
const atmosMat = new THREE.ShaderMaterial({
    uniforms: { sunDirection: { value: new THREE.Vector3(1, 0, 0) } },
    vertexShader: `
        varying vec3 vNormal; varying vec3 vPosition; varying vec3 vWorldNormal;
        void main() {
            vNormal = normalize(normalMatrix * normal);
            vWorldNormal = normalize((modelMatrix * vec4(normal,0.0)).xyz);
            vPosition = (modelViewMatrix * vec4(position,1.0)).xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }
    `,
    fragmentShader: `
        uniform vec3 sunDirection; varying vec3 vNormal; varying vec3 vPosition; varying vec3 vWorldNormal;
        void main() {
            vec3 viewDir = normalize(-vPosition);
            float rim = pow(1.0 - max(dot(viewDir, normalize(vNormal)), 0.0), 4.0);
            float sunFacing = max(dot(normalize(vWorldNormal), normalize(sunDirection)), 0.0)*0.6+0.4;
            vec3 c = mix(vec3(0.05,0.12,0.35), vec3(0.3,0.6,1.0), sunFacing);
            gl_FragColor = vec4(c, rim * 0.3);
        }
    `,
    transparent: true, side: THREE.FrontSide, depthWrite: false
});
earthGroup.add(new THREE.Mesh(atmosGeo, atmosMat));

// ─── Grid Lines ───
(function createGridLines() {
    const gridGroup = new THREE.Group();
    const lineMat = new THREE.LineBasicMaterial({ color: 0x335577, transparent: true, opacity: 0.12 });
    const eqMat = new THREE.LineBasicMaterial({ color: 0x4488aa, transparent: true, opacity: 0.22 });
    const specialMat = new THREE.LineBasicMaterial({ color: 0x667799, transparent: true, opacity: 0.15 });
    const r = EARTH_RADIUS * 1.002;

    function makeLatCircle(lat, mat) {
        const phi = (90 - lat) * DEG2RAD;
        const pts = [];
        for (let i = 0; i <= 128; i++) {
            const theta = (i / 128) * Math.PI * 2;
            pts.push(new THREE.Vector3(
                r * Math.sin(phi) * Math.cos(theta),
                r * Math.cos(phi),
                r * Math.sin(phi) * Math.sin(theta)
            ));
        }
        gridGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }

    for (let lat = -60; lat <= 60; lat += 30) makeLatCircle(lat, lineMat);
    makeLatCircle(0, eqMat);
    [23.44, -23.44, 66.56, -66.56].forEach(l => makeLatCircle(l, specialMat));

    for (let lon = 0; lon < 360; lon += 30) {
        const pts = [];
        for (let i = 0; i <= 128; i++) {
            const phi = (i / 128) * Math.PI;
            const theta = lon * DEG2RAD;
            pts.push(new THREE.Vector3(
                r * Math.sin(phi) * Math.cos(theta),
                r * Math.cos(phi),
                r * Math.sin(phi) * Math.sin(theta)
            ));
        }
        gridGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    }
    earthGroup.add(gridGroup);
})();

// ─── Terminator Line (day/night boundary on globe) ───
const TERM_SEGMENTS = 256;
const terminatorGeo = new THREE.BufferGeometry();
const terminatorPositions = new Float32Array((TERM_SEGMENTS + 1) * 3);
terminatorGeo.setAttribute('position', new THREE.BufferAttribute(terminatorPositions, 3));
const terminatorLine = new THREE.Line(terminatorGeo, new THREE.LineBasicMaterial({
    color: 0xff6633, transparent: true, opacity: 0.7
}));
scene.add(terminatorLine);

// Terminator glow band
const termGlowGeo = new THREE.BufferGeometry();
const termGlowPos = new Float32Array((TERM_SEGMENTS + 1) * 3);
termGlowGeo.setAttribute('position', new THREE.BufferAttribute(termGlowPos, 3));
const termGlow = new THREE.Line(termGlowGeo, new THREE.LineBasicMaterial({
    color: 0xff4400, transparent: true, opacity: 0.25
}));
scene.add(termGlow);

// ─── Sunlight Rays Visual ───
const sunVisual = new THREE.Mesh(
    new THREE.SphereGeometry(1.5, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0xffdd44 })
);
sunVisual.position.set(50, 0, 0);
scene.add(sunVisual);

// Sun glow
const sunGlow = new THREE.Mesh(
    new THREE.SphereGeometry(3.5, 32, 16),
    new THREE.ShaderMaterial({
        vertexShader: `varying vec3 vN; varying vec3 vP;
            void main(){ vN=normalize(normalMatrix*normal); vP=(modelViewMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vN; varying vec3 vP;
            void main(){ float i=pow(max(dot(normalize(-vP),normalize(vN)),0.0),1.5); gl_FragColor=vec4(1.0,0.9,0.5,i*0.35); }`,
        transparent: true, side: THREE.BackSide, depthWrite: false
    })
);
sunGlow.position.copy(sunVisual.position);
scene.add(sunGlow);

// Sun rays from sun toward earth
function createSunRays() {
    const rays = new THREE.Group();
    const mat = new THREE.LineBasicMaterial({ color: 0xffdd66, transparent: true, opacity: 0.12 });
    for (let i = 0; i < 16; i++) {
        const angle = (i / 16) * Math.PI * 2;
        const spread = 3.5;
        const pts = [
            new THREE.Vector3(44, Math.cos(angle) * spread, Math.sin(angle) * spread),
            new THREE.Vector3(EARTH_RADIUS + 0.8, Math.cos(angle) * spread * 0.12, Math.sin(angle) * spread * 0.12)
        ];
        rays.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }
    // Central strong ray
    rays.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(44, 0, 0),
            new THREE.Vector3(EARTH_RADIUS + 0.5, 0, 0)
        ]),
        new THREE.LineBasicMaterial({ color: 0xffcc44, transparent: true, opacity: 0.3 })
    ));
    return rays;
}
scene.add(createSunRays());

// Sun direction arrow on the globe
const sunArrow = new THREE.ArrowHelper(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(EARTH_RADIUS + 0.4, 0, 0),
    1.2, 0xffaa00, 0.35, 0.2
);
scene.add(sunArrow);

// Sunlight
scene.add(new THREE.DirectionalLight(0xffffff, 2.0).translateX(50));
scene.add(new THREE.AmbientLight(0x112244, 0.1));

// ─── Coordinate Conversion ───
function latLonToVec3(lat, lon, radius) {
    const phi = (90 - lat) * DEG2RAD;
    const theta = (lon + 180) * DEG2RAD;
    return new THREE.Vector3(
        -radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta)
    );
}

function vec3ToLatLon(pos) {
    const r = pos.length();
    const lat = 90 - Math.acos(pos.y / r) * RAD2DEG;
    const lon = -(Math.atan2(pos.z, -pos.x) * RAD2DEG) - 180;
    return { lat, lon: ((lon + 540) % 360) - 180 };
}

// ─── Markers ───
const markerGroup = new THREE.Group();
earthGroup.add(markerGroup);

let cityMarker = null;
let cityLabelSprite = null;
let subSolarMarker = null;
let subSolarLabel = null;

function createMarker(color, size = 0.08) {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(
        new THREE.SphereGeometry(size, 16, 8),
        new THREE.MeshBasicMaterial({ color, depthTest: false })
    ));
    const spike = new THREE.Mesh(
        new THREE.ConeGeometry(size * 0.4, size * 5, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 })
    );
    spike.position.y = size * 2.5;
    group.add(spike);
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(size * 1.8, size * 2.8, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
    );
    group.add(ring);
    return group;
}

// Rich multi-line info card rendered as a sprite on the globe
function createInfoSprite(lines, accentColor = '#ff6666') {
    const canvas = document.createElement('canvas');
    const W = 640, H = 40 + lines.length * 34;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = 'rgba(8, 14, 28, 0.88)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, W - 8, H - 8, 14);
    ctx.fill(); ctx.stroke();

    // Render lines
    let y = 32;
    for (const line of lines) {
        ctx.font = line.bold ? 'bold 26px Segoe UI, sans-serif' : '22px Segoe UI, sans-serif';
        ctx.fillStyle = line.color || '#ccddff';
        ctx.textAlign = 'left';
        ctx.fillText(line.text, 20, y);
        if (line.right) {
            ctx.textAlign = 'right';
            ctx.fillStyle = line.rightColor || '#ffffff';
            ctx.font = line.bold ? 'bold 26px Segoe UI, sans-serif' : 'bold 22px Segoe UI, sans-serif';
            ctx.fillText(line.right, W - 20, y);
        }
        y += 34;
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    const aspect = W / H;
    const scale = 3.5;
    sprite.scale.set(scale * aspect, scale, 1);
    return sprite;
}

function createSmallLabel(text, color = '#ffcc44') {
    const canvas = document.createElement('canvas');
    canvas.width = 400; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(8, 14, 28, 0.75)';
    ctx.beginPath();
    ctx.roundRect(2, 2, 396, 60, 10);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = 'bold 28px Segoe UI, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 200, 32);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.5, 0.4, 1);
    return sprite;
}

function placeMarkerOnEarth(marker, lat, lon) {
    const pos = latLonToVec3(lat, lon, EARTH_RADIUS * 1.005);
    marker.position.copy(pos);
    marker.lookAt(0, 0, 0);
    marker.rotateX(Math.PI / 2);
}

subSolarMarker = createMarker(0xffcc00, 0.07);
markerGroup.add(subSolarMarker);

// ─── State ───
let currentDate = new Date();
let selectedCity = null;

// ─── Astronomical Calculations ───
function getDayOfYear(date) {
    const start = new Date(date.getFullYear(), 0, 0);
    return Math.floor((date - start) / 86400000);
}

function getSolarDeclination(doy) {
    return AXIAL_TILT_DEG * Math.sin(DEG2RAD * (360 / 365) * (doy - 81));
}

function getEquationOfTime(doy) {
    const B = DEG2RAD * (360 / 365) * (doy - 81);
    return 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
}

function getSeason(doy) {
    if (doy >= 80 && doy < 172) return "Spring 🌱";
    if (doy >= 172 && doy < 266) return "Summer ☀️";
    if (doy >= 266 && doy < 355) return "Autumn 🍂";
    return "Winter ❄️";
}

function getSubSolarPoint(date) {
    const doy = getDayOfYear(date);
    const decl = getSolarDeclination(doy);
    const h = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const eot = getEquationOfTime(doy);
    const lon = -(h - 12 + eot / 60) * 15;
    return { lat: decl, lon: ((lon + 540) % 360) - 180 };
}

function getLocalSolarTime(date, lon) {
    const doy = getDayOfYear(date);
    const eot = getEquationOfTime(doy);
    const utcH = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    return ((utcH + lon / 15 + eot / 60) % 24 + 24) % 24;
}

function isDaytime(date, lat, lon) {
    const doy = getDayOfYear(date);
    const decl = getSolarDeclination(doy) * DEG2RAD;
    const lr = lat * DEG2RAD;
    const cosHA = -Math.tan(lr) * Math.tan(decl);
    if (cosHA < -1) return true;
    if (cosHA > 1) return false;
    const ha = Math.acos(cosHA) * RAD2DEG;
    return Math.abs(getLocalSolarTime(date, lon) - 12) * 15 < ha;
}

// ─── Terminator Computation ───
function updateTerminator() {
    const worldSunDir = new THREE.Vector3(1, 0, 0);
    const r = EARTH_RADIUS * 1.003;

    const u = new THREE.Vector3();
    const v = new THREE.Vector3();
    if (Math.abs(worldSunDir.y) < 0.9)
        u.crossVectors(worldSunDir, new THREE.Vector3(0, 1, 0)).normalize();
    else
        u.crossVectors(worldSunDir, new THREE.Vector3(1, 0, 0)).normalize();
    v.crossVectors(worldSunDir, u).normalize();

    const posAttr = terminatorGeo.getAttribute('position');
    const glowAttr = termGlowGeo.getAttribute('position');
    for (let i = 0; i <= TERM_SEGMENTS; i++) {
        const a = (i / TERM_SEGMENTS) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const x = r * (ca * u.x + sa * v.x);
        const y = r * (ca * u.y + sa * v.y);
        const z = r * (ca * u.z + sa * v.z);
        posAttr.setXYZ(i, x, y, z);
        glowAttr.setXYZ(i, x - worldSunDir.x * 0.08, y, z);
    }
    posAttr.needsUpdate = true;
    glowAttr.needsUpdate = true;
}

// ─── Update Earth ───
function updateEarth() {
    const doy = getDayOfYear(currentDate);
    const utcH = currentDate.getUTCHours() + currentDate.getUTCMinutes() / 60 + currentDate.getUTCSeconds() / 3600;

    // Earth rotation: at UTC 12:00, lon=0 faces +X (sun)
    const rotAngle = -((utcH - 12) / 24) * Math.PI * 2;
    earth.rotation.y = rotAngle;
    markerGroup.rotation.y = rotAngle;

    // Axial tilt varies through the year
    const orbAngle = ((doy - 172) / 365) * Math.PI * 2;
    earthGroup.rotation.set(
        AXIAL_TILT_RAD * Math.sin(orbAngle),
        0,
        AXIAL_TILT_RAD * Math.cos(orbAngle)
    );

    // Sun direction for shaders (transform world +X into earth local space)
    const worldSunDir = new THREE.Vector3(1, 0, 0);
    earth.updateMatrixWorld(true);
    const localSunDir = worldSunDir.clone().transformDirection(
        new THREE.Matrix4().copy(earth.matrixWorld).invert()
    );
    earthMaterial.uniforms.sunDirection.value.copy(localSunDir);
    atmosMat.uniforms.sunDirection.value.copy(worldSunDir);

    // Sub-solar point marker
    const ss = getSubSolarPoint(currentDate);
    placeMarkerOnEarth(subSolarMarker, ss.lat, ss.lon);

    // Sub-solar label on globe
    if (subSolarLabel) markerGroup.remove(subSolarLabel);
    subSolarLabel = createSmallLabel(`☀ Sub-solar ${Math.abs(ss.lat).toFixed(0)}°${ss.lat>=0?'N':'S'}`, '#ffcc44');
    subSolarLabel.position.copy(latLonToVec3(ss.lat, ss.lon, EARTH_RADIUS * 1.12));
    markerGroup.add(subSolarLabel);

    // Terminator
    updateTerminator();

    // Sun arrow points from globe surface toward sun
    sunArrow.position.set(EARTH_RADIUS + 0.4, 0, 0);

    // ─── Info Panel ───
    const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    document.getElementById('info-date').textContent =
        `${M[currentDate.getUTCMonth()]} ${currentDate.getUTCDate()}, ${currentDate.getUTCFullYear()}`;
    document.getElementById('info-time').textContent =
        `${String(currentDate.getUTCHours()).padStart(2,'0')}:${String(currentDate.getUTCMinutes()).padStart(2,'0')} UTC`;
    document.getElementById('info-doy').textContent = `${doy} / 365`;
    document.getElementById('info-rotation').textContent = `${((rotAngle * RAD2DEG % 360) + 360).toFixed(1)}°`;
    document.getElementById('info-tilt').textContent = `${AXIAL_TILT_DEG.toFixed(2)}°`;
    document.getElementById('info-season').textContent = getSeason(doy);
    document.getElementById('info-subsolar').textContent =
        `${Math.abs(ss.lat).toFixed(1)}°${ss.lat >= 0 ? 'N' : 'S'}, ${Math.abs(ss.lon).toFixed(1)}°${ss.lon >= 0 ? 'E' : 'W'}`;

    if (selectedCity) updateCityInfo(selectedCity);
}

// ─── Slider Controls ───
const dateSlider = document.getElementById('date-slider');
const timeSlider = document.getElementById('time-slider');
const dateValue = document.getElementById('date-value');
const timeValue = document.getElementById('time-value');

function updateSliders() {
    dateSlider.value = getDayOfYear(currentDate);
    timeSlider.value = currentDate.getUTCHours() * 60 + currentDate.getUTCMinutes();
    updateSliderLabels();
}

function updateSliderLabels() {
    const doy = parseInt(dateSlider.value);
    const d = new Date(currentDate.getFullYear(), 0, doy);
    const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    dateValue.textContent = `${M[d.getMonth()]} ${d.getDate()}`;
    const m = parseInt(timeSlider.value);
    timeValue.textContent = `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')} UTC`;
}

dateSlider.addEventListener('input', () => {
    const d = new Date(currentDate.getFullYear(), 0, parseInt(dateSlider.value));
    currentDate.setUTCMonth(d.getMonth(), d.getDate());
    updateSliderLabels(); updateEarth();
});

timeSlider.addEventListener('input', () => {
    const m = parseInt(timeSlider.value);
    currentDate.setUTCHours(Math.floor(m / 60), m % 60, 0, 0);
    updateSliderLabels(); updateEarth();
});

document.getElementById('btn-now').addEventListener('click', () => {
    currentDate = new Date();
    updateSliders(); updateEarth();
});

// ─── Heatmap Toggle ───
document.getElementById('heatmap-toggle').addEventListener('change', (e) => {
    earthMaterial.uniforms.showHeatmap.value = e.target.checked ? 1.0 : 0.0;
});

// ─── City Search ───
const searchInput = document.getElementById('city-search');
const searchResults = document.getElementById('search-results');
const cityInfoDiv = document.getElementById('city-info');

searchInput.addEventListener('input', () => {
    const q = searchInput.value.toLowerCase().trim();
    searchResults.innerHTML = '';
    // Unhide panels when searching
    document.getElementById('search-panel').classList.remove('auto-hide');
    document.getElementById('info-panel').classList.remove('auto-hide');
    if (q.length < 2) return;
    CITIES.filter(c =>
        c.name.toLowerCase().includes(q) || c.country.toLowerCase().includes(q)
    ).slice(0, 8).forEach(city => {
        const div = document.createElement('div');
        div.className = 'search-item';
        div.textContent = `${city.name}, ${city.country}`;
        div.addEventListener('click', () => selectCity(city));
        searchResults.appendChild(div);
    });
});

function selectCity(city) {
    selectedCity = city;
    searchResults.innerHTML = '';
    searchInput.value = `${city.name}, ${city.country}`;

    if (cityMarker) markerGroup.remove(cityMarker);
    if (cityLabelSprite) markerGroup.remove(cityLabelSprite);

    cityMarker = createMarker(0xff4444, 0.1);
    placeMarkerOnEarth(cityMarker, city.lat, city.lon);
    markerGroup.add(cityMarker);

    // Build on-globe label (will be updated with solar data)
    updateCityInfo(city);

    rotateToCityView(city.lat, city.lon);

    // Auto-hide panels after a short delay
    setTimeout(() => {
        document.getElementById('search-panel').classList.add('auto-hide');
        document.getElementById('solar-panel').classList.remove('visible');
        document.getElementById('info-panel').classList.add('auto-hide');
    }, 2000);
}

function updateCityInfo(city) {
    const solarTime = getLocalSolarTime(currentDate, city.lon);
    const sH = Math.floor(solarTime), sM = Math.floor((solarTime - sH) * 60);
    const daytime = isDaytime(currentDate, city.lat, city.lon);

    const doy = getDayOfYear(currentDate);
    const decl = getSolarDeclination(doy) * DEG2RAD;
    const lr = city.lat * DEG2RAD;
    const cosHA = -Math.tan(lr) * Math.tan(decl);

    let dayLenStr, dayLenHours = 0;
    if (cosHA < -1) { dayLenStr = "24h (Midnight Sun)"; dayLenHours = 24; }
    else if (cosHA > 1) { dayLenStr = "0h (Polar Night)"; dayLenHours = 0; }
    else {
        dayLenHours = 2 * Math.acos(cosHA) / (15 * DEG2RAD);
        dayLenStr = `${Math.floor(dayLenHours)}h ${Math.floor((dayLenHours % 1) * 60)}m`;
    }

    // Sun elevation & azimuth
    const ha = (solarTime - 12) * 15 * DEG2RAD;
    const sinEl = Math.sin(lr) * Math.sin(decl) + Math.cos(lr) * Math.cos(decl) * Math.cos(ha);
    const elev = Math.asin(Math.max(-1, Math.min(1, sinEl))) * RAD2DEG;
    const cosAz = (Math.sin(decl) - Math.sin(lr) * sinEl) / (Math.cos(lr) * Math.cos(Math.asin(sinEl)));
    let az = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD2DEG;
    if (solarTime > 12) az = 360 - az;

    // Max elevation today
    const sinMaxEl = Math.sin(lr) * Math.sin(decl) + Math.cos(lr) * Math.cos(decl);
    const maxElev = Math.asin(Math.max(-1, Math.min(1, sinMaxEl))) * RAD2DEG;

    // Solar irradiance
    const airMass = elev > 1 ? 1 / Math.sin(elev * DEG2RAD) : 0;
    const intensity = elev > 0 ? Math.round(1361 * 0.7 * Math.pow(0.678, airMass)) : 0;
    const uvIndex = elev > 0 ? Math.max(0, (elev / 90) * 12) : 0;

    // Timezone
    const tz = Math.round(city.lon / 15);
    const lH = ((currentDate.getUTCHours() + tz) % 24 + 24) % 24;
    const localTimeStr = `${String(lH).padStart(2,'0')}:${String(currentDate.getUTCMinutes()).padStart(2,'0')}`;

    // Season
    const isNorth = city.lat >= 0;
    const seasonLabel = getSeason(isNorth ? doy : ((doy + 182) % 365));

    // Heat assessment
    const { shortAssessment, assessColor } = getHeatAssessment(elev, maxElev, dayLenHours, city.lat, doy);

    // Compass direction
    const compassDirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
    const compass = compassDirs[Math.round(az / 22.5) % 16];

    // Remove old label
    if (cityLabelSprite) markerGroup.remove(cityLabelSprite);

    // Build on-globe info card
    const lines = [
        { text: `📍 ${city.name}, ${city.country}`, bold: true, color: '#7eb8ff' },
        { text: `🕐 Local`, right: `${localTimeStr} (UTC${tz>=0?'+':''}${tz})`, color: '#8899bb', rightColor: '#ddeeff' },
        { text: daytime ? '☀️ Daytime' : '🌙 Night', right: seasonLabel, color: daytime ? '#ffcc44' : '#6688bb', rightColor: '#bbccdd' },
        { text: `Sun Elev`, right: `${elev.toFixed(1)}° ${compass}`, color: '#8899bb', rightColor: elev > 0 ? '#ffaa44' : '#5577aa' },
        { text: `Irradiance`, right: `${intensity} W/m²`, color: '#8899bb', rightColor: intensity > 500 ? '#ff8844' : '#88aacc' },
        { text: `UV Index`, right: `${uvIndex.toFixed(1)} ${getUVLabel(uvIndex)}`, color: '#8899bb', rightColor: getUVColor(uvIndex) },
        { text: `Day Length`, right: dayLenStr, color: '#8899bb', rightColor: '#bbccdd' },
        { text: `Max Sun`, right: `${maxElev.toFixed(1)}° at noon`, color: '#8899bb', rightColor: '#ddbb66' },
        { text: shortAssessment, bold: true, color: assessColor },
    ];

    cityLabelSprite = createInfoSprite(lines, assessColor);
    const labelPos = latLonToVec3(city.lat, city.lon, EARTH_RADIUS * 1.25);
    cityLabelSprite.position.copy(labelPos);
    markerGroup.add(cityLabelSprite);

    // Also update the small city-info area (minimal)
    cityInfoDiv.innerHTML = '';
}

function getUVColor(uv) {
    if (uv < 3) return '#44cc44';
    if (uv < 6) return '#ffcc00';
    if (uv < 8) return '#ff8800';
    if (uv < 11) return '#ff2200';
    return '#cc00cc';
}

function getUVLabel(uv) {
    if (uv < 1) return 'None';
    if (uv < 3) return 'Low';
    if (uv < 6) return 'Moderate';
    if (uv < 8) return 'High';
    if (uv < 11) return 'Very High';
    return 'Extreme';
}

function getHeatAssessment(elev, maxElev, dayLen, lat, doy) {
    const absLat = Math.abs(lat);
    const isNorth = lat >= 0;
    const summerDoy = isNorth ? doy : ((doy + 182) % 365);
    const isSummerHalf = summerDoy >= 80 && summerDoy < 266;

    let score = 0;
    if (elev > 60) score += 4;
    else if (elev > 40) score += 3;
    else if (elev > 20) score += 2;
    else if (elev > 5) score += 1;
    if (maxElev > 70) score += 3;
    else if (maxElev > 50) score += 2;
    else if (maxElev > 30) score += 1;
    if (dayLen > 14) score += 2;
    else if (dayLen > 12) score += 1;
    if (absLat < 23.5) score += 2;
    else if (absLat < 40) score += 1;
    if (isSummerHalf) score += 1;

    let shortAssessment, assessColor;
    if (elev < 0) {
        shortAssessment = '🌙 Night — Cooling';
        assessColor = '#8899cc';
    } else if (score >= 11) {
        shortAssessment = '🔥 Extreme — Dangerously Hot';
        assessColor = '#ff2200';
    } else if (score >= 9) {
        shortAssessment = '🌡️ Very Warm — Hot';
        assessColor = '#ff6600';
    } else if (score >= 7) {
        shortAssessment = '☀️ Warm — Pleasant';
        assessColor = '#ffaa33';
    } else if (score >= 5) {
        shortAssessment = '🌤️ Mild — Comfortable';
        assessColor = '#ddcc44';
    } else if (score >= 3) {
        shortAssessment = '⛅ Cool — Chilly';
        assessColor = '#88aacc';
    } else {
        shortAssessment = '❄️ Cold — Minimal Heating';
        assessColor = '#6699cc';
    }

    return { shortAssessment, assessColor };
}

function rotateToCityView(lat, lon) {
    // Get the city world position accounting for earth transforms
    const localPos = latLonToVec3(lat, lon, EARTH_RADIUS);
    const helper = new THREE.Object3D();
    earthGroup.add(helper);
    helper.rotation.y = markerGroup.rotation.y;
    helper.updateMatrixWorld(true);
    const worldPos = localPos.clone().applyMatrix4(helper.matrixWorld);
    earthGroup.remove(helper);

    const camDist = camera.position.length();
    const target = worldPos.normalize().multiplyScalar(camDist);
    const start = camera.position.clone();
    const t0 = performance.now();

    function anim(now) {
        const t = Math.min((now - t0) / 1200, 1);
        const e = t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2;
        camera.position.lerpVectors(start, target, e);
        camera.lookAt(0, 0, 0);
        controls.update();
        if (t < 1) requestAnimationFrame(anim);
    }
    requestAnimationFrame(anim);
}

// ─── Hover Tooltip ───
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const tooltip = document.getElementById('marker-tooltip');

renderer.domElement.addEventListener('mousemove', (e) => {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObject(earth, false);
    if (hits.length > 0) {
        const ll = vec3ToLatLon(earth.worldToLocal(hits[0].point.clone()));
        tooltip.style.display = 'block';
        tooltip.style.left = (e.clientX + 15) + 'px';
        tooltip.style.top = (e.clientY + 15) + 'px';
        // Compute solar data at hover point
        const hovDoy = getDayOfYear(currentDate);
        const hovDecl = getSolarDeclination(hovDoy) * DEG2RAD;
        const hovST = getLocalSolarTime(currentDate, ll.lon);
        const hovHA = (hovST - 12) * 15 * DEG2RAD;
        const hovSinEl = Math.sin(ll.lat * DEG2RAD) * Math.sin(hovDecl) + Math.cos(ll.lat * DEG2RAD) * Math.cos(hovDecl) * Math.cos(hovHA);
        const hovElev = Math.asin(Math.max(-1, Math.min(1, hovSinEl))) * RAD2DEG;
        const hovAirMass = hovElev > 1 ? 1 / Math.sin(hovElev * DEG2RAD) : 0;
        const hovIrradiance = hovElev > 0 ? Math.round(1361 * 0.7 * Math.pow(0.678, hovAirMass)) : 0;

        tooltip.innerHTML = `
            <div style="color:#8899bb;font-size:11px;">Position</div>
            <div>${Math.abs(ll.lat).toFixed(1)}°${ll.lat>=0?'N':'S'}, ${Math.abs(ll.lon).toFixed(1)}°${ll.lon>=0?'E':'W'}</div>
            <div style="color:#ffaa44;font-size:11px;margin-top:3px;">☀️ Elev: ${hovElev.toFixed(1)}° | ${hovIrradiance} W/m²</div>
            <div style="color:#667;font-size:11px;">${isDaytime(currentDate,ll.lat,ll.lon)?'☀️ Daytime':'🌙 Night'}</div>
        `;
    } else {
        tooltip.style.display = 'none';
    }
});

// ─── Resize ───
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

// ─── Animation Loop ───
function animate() {
    requestAnimationFrame(animate);
    controls.update();
    const t = performance.now();
    if (cityMarker) cityMarker.scale.setScalar(1 + Math.sin(t * 0.004) * 0.2);
    if (subSolarMarker) subSolarMarker.scale.setScalar(1 + Math.sin(t * 0.003) * 0.15);
    renderer.render(scene, camera);
}

// ─── Init ───
currentDate = new Date();
updateSliders();
updateEarth();
animate();
