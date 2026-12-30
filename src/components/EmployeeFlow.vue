<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import type { Employee } from '../types'

const props = defineProps<{
  employees: Employee[]
  spinning: boolean
}>()

interface FlowCard {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  lane: number
  x: number
  y: number
  speed: number
  delay: number
  visible: boolean
}

const host = ref<HTMLDivElement>()
const failed = ref(false)
const ready = ref(false)
const laneCount = 3
const laneY = [1.42, 0, -1.42]
const cardWorldWidth = 2.32
const cardWorldHeight = 1.02
const laneGap = 0.64
const cardCanvasWidth = 720
const cardCanvasHeight = 310

let renderer: THREE.WebGLRenderer | undefined
let scene: THREE.Scene | undefined
let camera: THREE.OrthographicCamera | undefined
let cards: FlowCard[] = []
let frame = 0
let resizeObserver: ResizeObserver | undefined
let halfWidth = 8
let lastTime = 0
let spinFactor = 0

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function randomEmployee(): Employee | undefined {
  if (props.employees.length === 0) return undefined
  return props.employees[Math.floor(Math.random() * props.employees.length)]
}

function drawCard(card: FlowCard, employee: Employee | undefined): void {
  const { canvas, context } = card
  context.clearRect(0, 0, canvas.width, canvas.height)
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height)
  gradient.addColorStop(0, '#87141d')
  gradient.addColorStop(0.58, '#3d080d')
  gradient.addColorStop(1, '#210506')
  context.fillStyle = gradient
  context.beginPath()
  context.roundRect(7, 7, canvas.width - 14, canvas.height - 14, 30)
  context.fill()

  context.strokeStyle = '#edc46d'
  context.lineWidth = 4
  context.beginPath()
  context.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 28)
  context.stroke()

  context.fillStyle = '#f4cb72'
  context.fillRect(31, 47, 6, canvas.height - 94)
  context.textAlign = 'center'
  context.fillStyle = '#fff0c7'
  context.font = '700 58px "Microsoft YaHei", sans-serif'
  context.fillText(employee?.name ?? '等待导入员工名单', canvas.width / 2, 118, 580)

  context.fillStyle = '#e5c6b2'
  context.font = '400 31px "Microsoft YaHei", sans-serif'
  context.fillText(employee?.department ?? '部门信息', canvas.width / 2, 190, 560)

  context.fillStyle = '#e6b85b'
  context.font = '500 27px "Microsoft YaHei", sans-serif'
  context.fillText(employee?.employeeNumber ?? '工号', canvas.width / 2, 252)
  card.texture.needsUpdate = true
}

function hideCards(): void {
  for (const card of cards) {
    card.visible = false
    card.delay = 0
    card.mesh.visible = false
  }
}

function prepareSpin(): void {
  for (const card of cards) {
    drawCard(card, randomEmployee())
    card.lane = Math.floor(Math.random() * laneCount)
    card.y = laneY[card.lane] + randomBetween(-0.035, 0.035)
    card.speed = randomBetween(1.05, 2.15)
    card.delay = randomBetween(0, 0.9)
    card.x = halfWidth + cardWorldWidth
    card.visible = false
    card.mesh.visible = false
    card.mesh.position.set(card.x, card.y, 0)
    card.mesh.scale.set(1, 1, 1)
    card.mesh.material.opacity = 1
  }
}

function laneRightmost(lane: number, ignored: FlowCard): number {
  let rightmost = -Infinity
  for (const card of cards) {
    if (card === ignored || !card.visible || card.lane !== lane) continue
    rightmost = Math.max(rightmost, card.x)
  }
  return rightmost
}

function chooseLane(card: FlowCard): number {
  const candidates = Array.from({ length: laneCount }, (_, lane) => ({
    lane,
    rightmost: laneRightmost(lane, card),
  })).sort((left, right) => left.rightmost - right.rightmost)
  const randomAmongFreest = Math.random() < 0.7 ? 0 : Math.min(1, candidates.length - 1)
  return candidates[randomAmongFreest].lane
}

function placeCard(card: FlowCard, initial = false, slot = 0): void {
  drawCard(card, randomEmployee())
  if (initial) {
    card.lane = slot % laneCount
    card.y = laneY[card.lane] + randomBetween(-0.035, 0.035)
    card.speed = randomBetween(1.05, 2.15)
    card.delay = randomBetween(0.08, 1.35)
    card.x = halfWidth + cardWorldWidth
    card.visible = false
    card.mesh.visible = false
    return
  }

  card.lane = chooseLane(card)
  card.y = laneY[card.lane] + randomBetween(-0.035, 0.035)
  card.speed = randomBetween(1.05, 2.15)
  card.delay = randomBetween(0.05, 0.3)
  const rightmost = laneRightmost(card.lane, card)
  card.x = Math.max(
    halfWidth + cardWorldWidth * 0.55,
    rightmost + cardWorldWidth + randomBetween(laneGap, laneGap + 0.45),
  )
  card.mesh.position.set(card.x, card.y, 0)
  card.mesh.scale.set(1, 1, 1)
  card.mesh.material.opacity = 1
  card.visible = true
  card.mesh.visible = true
}

function rebuildCards(): void {
  for (const card of cards) {
    scene?.remove(card.mesh)
    card.texture.dispose()
    card.mesh.material.dispose()
    card.mesh.geometry.dispose()
  }
  cards = []
  if (!scene) return

  for (let index = 0; index < 30; index += 1) {
    const canvas = document.createElement('canvas')
    canvas.width = cardCanvasWidth
    canvas.height = cardCanvasHeight
    const context = canvas.getContext('2d')!
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(cardWorldWidth, cardWorldHeight),
      material,
    )
    scene.add(mesh)
    const card: FlowCard = {
      mesh,
      canvas,
      context,
      texture,
      lane: 0,
      x: 0,
      y: 0,
      speed: 1,
      delay: 0,
      visible: true,
    }
    placeCard(card, true, index)
    cards.push(card)
  }
}

function resize(): void {
  if (!host.value || !renderer || !camera) return
  const width = host.value.clientWidth
  const height = host.value.clientHeight
  const viewHeight = 7.1
  const aspect = width / Math.max(height, 1)
  halfWidth = (viewHeight * aspect) / 2
  camera.left = -halfWidth
  camera.right = halfWidth
  camera.top = viewHeight / 2
  camera.bottom = -viewHeight / 2
  camera.updateProjectionMatrix()
  renderer.setSize(width, height, false)
}

function animate(time: number): void {
  if (!renderer || !scene || !camera) return
  const delta = Math.min((time - lastTime) / 1000 || 0, 0.05)
  lastTime = time
  if (!props.spinning) {
    hideCards()
    renderer.render(scene, camera)
    if (!ready.value) ready.value = true
    frame = requestAnimationFrame(animate)
    return
  }
  const targetSpin = props.spinning ? 1 : 0
  spinFactor += (targetSpin - spinFactor) * Math.min(1, delta * 2.8)
  const speedMultiplier = 0.82 + spinFactor * 3.35

  for (const card of cards) {
    if (!card.visible) {
      card.delay -= delta
      if (card.delay <= 0) placeCard(card)
      continue
    }

    card.x -= card.speed * speedMultiplier * delta
    if (card.x < -halfWidth - cardWorldWidth) {
      card.visible = false
      card.mesh.visible = false
      card.delay = randomBetween(0.08, props.spinning ? 0.36 : 0.8)
      continue
    }

    const edgeDistance = Math.min(1, Math.abs(card.x) / Math.max(halfWidth, 1))
    const easedEdge = edgeDistance * edgeDistance * (3 - 2 * edgeDistance)
    const widthFactor = 0.78 + easedEdge * 0.22
    const heightFactor = 0.92 + easedEdge * 0.08
    card.mesh.position.set(card.x, card.y, easedEdge * 0.24)
    card.mesh.rotation.y = (card.x / Math.max(halfWidth, 1)) * 0.055
    card.mesh.rotation.z = Math.sin(time * 0.0012 + card.lane) * 0.003
    card.mesh.scale.set(widthFactor, heightFactor, 1)
    card.mesh.material.opacity = 0.73 + easedEdge * 0.27
  }

  for (let lane = 0; lane < laneCount; lane += 1) {
    const laneCards = cards
      .filter((card) => card.visible && card.lane === lane)
      .sort((left, right) => right.x - left.x)
    for (let index = 1; index < laneCards.length; index += 1) {
      const rightCard = laneCards[index - 1]
      const leftCard = laneCards[index]
      const minimumGap = cardWorldWidth + laneGap
      if (rightCard.x - leftCard.x < minimumGap) {
        leftCard.x = rightCard.x - minimumGap
        leftCard.mesh.position.x = leftCard.x
      }
    }
  }

  renderer.render(scene, camera)
  if (!ready.value) ready.value = true
  frame = requestAnimationFrame(animate)
}

onMounted(() => {
  try {
    if (!host.value) return
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    host.value.appendChild(renderer.domElement)
    scene = new THREE.Scene()
    camera = new THREE.OrthographicCamera(-8, 8, 3.55, -3.55, 0.1, 100)
    camera.position.z = 10
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(host.value)
    resize()
    rebuildCards()
    frame = requestAnimationFrame(animate)
  } catch {
    failed.value = true
  }
})

watch(
  () => props.employees,
  () => cards.forEach((card) => drawCard(card, randomEmployee())),
  { deep: false },
)

watch(
  () => props.spinning,
  (spinning) => {
    if (spinning) prepareSpin()
    else hideCards()
  },
)

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  if (host.value) host.value.style.opacity = '0'
  resizeObserver?.disconnect()
  for (const card of cards) {
    card.texture.dispose()
    card.mesh.material.dispose()
    card.mesh.geometry.dispose()
  }
  renderer?.clear()
  renderer?.dispose()
  renderer?.domElement.remove()
})
</script>

<template>
  <div
    ref="host"
    class="flow-canvas"
    :class="{ 'is-spinning': spinning, 'is-ready': ready }"
  >
    <div v-if="failed" class="flow-fallback">
      <div
        v-for="lane in 3"
        :key="lane"
        class="fallback-lane"
        :style="{ '--lane': lane - 1, '--delay': `${lane * -0.83}s` }"
      >
        <div class="fallback-track">
          <span
            v-for="index in 16"
            :key="index"
            :class="{ compressed: index > 6 && index < 11 }"
          >
            {{ employees[(index + lane * 3) % Math.max(employees.length, 1)]?.name || `候选员工 ${index}` }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.flow-canvas {
  position: absolute;
  inset: 0;
  overflow: hidden;
  opacity: 0;
  transition: opacity 160ms ease;
}
.flow-canvas.is-ready {
  opacity: 1;
}
.flow-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
.flow-fallback {
  position: absolute;
  inset: 18% 0;
  display: grid;
  align-content: center;
  gap: 14px;
  overflow: hidden;
}
.fallback-lane {
  height: 74px;
  overflow: hidden;
}
.fallback-track {
  display: flex;
  width: max-content;
  gap: 18px;
  animation: flow-left 8s linear infinite;
  animation-delay: var(--delay);
}
.fallback-track span {
  width: 190px;
  padding: 15px 12px;
  border: 1px solid #d6a64f;
  border-radius: 12px;
  color: #ffe4aa;
  background: linear-gradient(120deg, #741119, #2b0709);
  text-align: center;
  transition: transform 180ms ease;
}
.fallback-track span.compressed {
  transform: scaleX(0.82);
}
.is-spinning .fallback-track {
  animation-duration: 2.2s;
}
@keyframes flow-left {
  to {
    transform: translateX(-50%);
  }
}
</style>
