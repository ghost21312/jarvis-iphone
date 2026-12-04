import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { decodeNucleusAtlas, NucleusMotion, MORPH_DURATION, SPHERE_COUNT, SPHERE_RADIUS, isOrbitShape, type NucleusShape } from './nucleus-geometry'
import type { VoiceController, VoiceState } from './voice'

const stateShape: Record<VoiceState, number> = { idle: 0, connecting: 7, listening: 1, thinking: 2, speaking: 3, muted: 0, error: 0 }
const atlasUrl = new URL('./assets/nucleus-atlas.bin', import.meta.url).href
let atlas: Promise<NucleusShape[]> | undefined
function loadAtlas() {
  return atlas ??= fetch(atlasUrl).then(response => {
    if (!response.ok) throw new Error('Nucleus geometry unavailable')
    return response.arrayBuffer()
  }).then(decodeNucleusAtlas).catch(error => { atlas = undefined; throw error })
}

// Analytic 3D spheres: ray/sphere depth and circular coverage, one shared radius.
// Two triangles per sphere avoid millions of tessellated triangles on the phone.
const vertexShader = `
  attribute vec3 offset;
  attribute vec3 radiance;
  uniform float radius;
  varying vec2 sphereUV;
  varying vec3 centerView;
  varying vec3 sphereColor;
  void main() {
    centerView = (modelViewMatrix * vec4(offset, 1.0)).xyz;
    sphereUV = position.xy;
    sphereColor = radiance;
    gl_Position = projectionMatrix * vec4(centerView + vec3(position.xy * radius, 0.0), 1.0);
  }
`
const fragmentShader = `
  uniform float radius;
  uniform mat4 projectionMatrix;
  varying vec2 sphereUV;
  varying vec3 centerView;
  varying vec3 sphereColor;
  void main() {
    float r2 = dot(sphereUV, sphereUV);
    if (r2 > 1.0) discard;
    float coverage = 1.0 - smoothstep(0.85, 1.0, r2);
    vec3 surface = centerView + vec3(sphereUV * radius, sqrt(1.0 - r2) * radius);
    vec4 clip = projectionMatrix * vec4(surface, 1.0);
    gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
    gl_FragColor = vec4(sphereColor, coverage);
    #include <colorspace_fragment>
  }
`

export function VoiceOrb({ state, identity = false, audio, variant }: {
  state: VoiceState; identity?: boolean; audio?: { current: VoiceController | null }; variant?: number
}) {
  const host = useRef<HTMLDivElement>(null), current = useRef({ state, variant })
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => { current.current = { state, variant } }, [state, variant])
  useEffect(() => {
    const element = host.current
    if (!element) return
    let disposed = false, release = () => {}
    loadAtlas().then(shapes => {
      if (disposed) return
      let renderer: THREE.WebGLRenderer
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' }) }
      catch { setUnavailable(true); return }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); element.appendChild(renderer.domElement)
      const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1.44, 1.44, 1.44, -1.44, .1, 30)
      camera.position.z = 5
      const controls = new OrbitControls(camera, renderer.domElement)
      controls.enablePan = false; controls.enableZoom = false
      controls.enableDamping = true; controls.dampingFactor = .08; controls.rotateSpeed = .45
      const motion = new NucleusMotion(shapes)
      const quad = new THREE.PlaneGeometry(2, 2), geometry = new THREE.InstancedBufferGeometry()
      geometry.setIndex(quad.index); geometry.setAttribute('position', quad.getAttribute('position'))
      const offsets = new THREE.InstancedBufferAttribute(motion.positions, 3).setUsage(THREE.DynamicDrawUsage)
      const colors = new THREE.InstancedBufferAttribute(motion.colors, 3).setUsage(THREE.DynamicDrawUsage)
      geometry.setAttribute('offset', offsets); geometry.setAttribute('radiance', colors); geometry.instanceCount = SPHERE_COUNT
      const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { radius: { value: SPHERE_RADIUS } }, transparent: true, depthWrite: true, toneMapped: false })
      const cloud = new THREE.Mesh(geometry, material); cloud.frustumCulled = false; scene.add(cloud)
      const reduced = matchMedia('(prefers-reduced-motion: reduce)')
      let frame = 0, previous = 0, phase = 0, energy = 0
      const render = (stamp: number) => {
        frame = 0
        const dt = Math.min(.05, (stamp - previous) / 1000 || .016); previous = stamp
        const { state: status, variant: preview } = current.current
        const paused = reduced.matches || preview === undefined && (status === 'muted' || status === 'error' || status === 'idle' && !identity)
        if (!paused) phase += dt
        const shape = preview === undefined ? stateShape[status] : Math.max(0, Math.min(7, Math.floor(preview)))
        motion.choose(shape, phase, paused)
        const microphone = status === 'listening' ? audio?.current?.microphoneLevel() || 0 : 0
        const demonstration = preview === 1 || preview === 3 ? (.5 + .5 * Math.sin(phase * 1.3)) * .35 : 0
        energy = paused ? 0 : THREE.MathUtils.damp(energy, preview === undefined ? microphone : demonstration, 5, dt)
        motion.update(phase, energy); offsets.needsUpdate = true; colors.needsUpdate = true
        const changed = controls.update()
        renderer.render(scene, camera)
        const moving = !paused && (isOrbitShape(shape) || phase - motion.changedAt < MORPH_DURATION || energy > .001)
        if (!document.hidden && (moving || changed) && !frame) frame = requestAnimationFrame(render)
      }
      const wake = () => { if (!disposed && !document.hidden && !frame) frame = requestAnimationFrame(render) }
      controls.addEventListener('change', wake)
      const resize = new ResizeObserver(() => {
        const { width, height } = element.getBoundingClientRect()
        if (!width || !height) return
        renderer.setSize(width, height)
        // A uniform sampling floor keeps subpixel spheres visible in short views.
        material.uniforms.radius.value = Math.max(SPHERE_RADIUS, .60 * 2.88 / Math.min(width, height))
        const aspect = width / height
        camera.left = -1.44 * Math.max(1, aspect); camera.right = -camera.left
        camera.top = 1.44 / Math.min(1, aspect); camera.bottom = -camera.top
        camera.updateProjectionMatrix(); wake()
      })
      resize.observe(element)
      const mutation = new MutationObserver(wake)
      mutation.observe(element, { attributes: true, attributeFilter: ['data-state', 'data-variant'] })
      document.addEventListener('visibilitychange', wake); reduced.addEventListener('change', wake)
      const lost = (event: Event) => { event.preventDefault(); cancelAnimationFrame(frame); frame = 0; setUnavailable(true) }
      renderer.domElement.addEventListener('webglcontextlost', lost); wake()
      release = () => {
        cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect()
        document.removeEventListener('visibilitychange', wake); reduced.removeEventListener('change', wake)
        controls.removeEventListener('change', wake); controls.dispose()
        renderer.domElement.removeEventListener('webglcontextlost', lost)
        geometry.dispose(); quad.dispose(); material.dispose(); renderer.dispose(); renderer.domElement.remove()
      }
    }).catch(() => { if (!disposed) setUnavailable(true) })
    return () => { disposed = true; release() }
  }, [identity, audio])
  return <div ref={host} className={'voice-orb' + (identity ? ' identity-reactor' : '') + (unavailable ? ' unavailable' : '')} data-state={state} data-variant={variant} aria-hidden="true"><span className="orb-fallback"/></div>
}
