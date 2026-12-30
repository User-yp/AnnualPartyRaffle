<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

interface Ball {
  number: number
  x: number
  y: number
  vx: number
  vy: number
  radius: number
}

const props = defineProps<{
  tables: number[]
  spinning: boolean
}>()

const host = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
let context: CanvasRenderingContext2D | null = null
let balls: Ball[] = []
let frame = 0
let lastTime = 0
let speedFactor = 0.28
let resizeObserver: ResizeObserver | undefined
let width = 0
let height = 0
let centerX = 0
let centerY = 0
let arenaRadius = 0
let ballRadius = 16

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function tableColor(number: number): { light: string; dark: string } {
  const palettes = [
    { light: '#fff0ad', dark: '#a51b24' },
    { light: '#ffd77c', dark: '#7e1119' },
    { light: '#fff8d8', dark: '#bc3030' },
    { light: '#f6c75c', dark: '#5d0a11' },
  ]
  return palettes[number % palettes.length]
}

function createBall(number: number, placed: Ball[]): Ball {
  const radius = ballRadius
  const maxDistance = Math.max(0, arenaRadius - radius - 4)
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const angle = randomBetween(0, Math.PI * 2)
    const distance = Math.sqrt(Math.random()) * maxDistance
    const x = centerX + Math.cos(angle) * distance
    const y = centerY + Math.sin(angle) * distance
    const overlaps = placed.some((ball) => Math.hypot(ball.x - x, ball.y - y) < radius * 2.05)
    if (!overlaps) {
      const speed = randomBetween(32, 86)
      const direction = randomBetween(0, Math.PI * 2)
      return {
        number,
        x,
        y,
        vx: Math.cos(direction) * speed,
        vy: Math.sin(direction) * speed,
        radius,
      }
    }
  }
  const angle = randomBetween(0, Math.PI * 2)
  const distance = Math.sqrt(Math.random()) * maxDistance
  return {
    number,
    x: centerX + Math.cos(angle) * distance,
    y: centerY + Math.sin(angle) * distance,
    vx: randomBetween(-75, 75),
    vy: randomBetween(-75, 75),
    radius,
  }
}

function updateArena(): void {
  if (!host.value || !canvas.value) return
  const oldCenterX = centerX
  const oldCenterY = centerY
  const oldRadius = arenaRadius
  width = host.value.clientWidth
  height = host.value.clientHeight
  const dpr = Math.min(window.devicePixelRatio, 2)
  canvas.value.width = Math.max(1, Math.floor(width * dpr))
  canvas.value.height = Math.max(1, Math.floor(height * dpr))
  canvas.value.style.width = `${width}px`
  canvas.value.style.height = `${height}px`
  context = canvas.value.getContext('2d')
  context?.setTransform(dpr, 0, 0, dpr, 0, 0)
  centerX = width / 2
  centerY = height * 0.49
  arenaRadius = Math.min(width * 0.39, height * 0.39)
  ballRadius = Math.max(12, Math.min(19, arenaRadius * 0.069))

  if (oldRadius > 0 && oldCenterX > 0) {
    for (const ball of balls) {
      const relativeX = (ball.x - oldCenterX) / oldRadius
      const relativeY = (ball.y - oldCenterY) / oldRadius
      ball.radius = ballRadius
      ball.x = centerX + relativeX * arenaRadius
      ball.y = centerY + relativeY * arenaRadius
      const dx = ball.x - centerX
      const dy = ball.y - centerY
      const distance = Math.hypot(dx, dy)
      const maximum = arenaRadius - ball.radius
      if (distance > maximum) {
        ball.x = centerX + (dx / distance) * maximum
        ball.y = centerY + (dy / distance) * maximum
      }
    }
  }
}

function rebuildBalls(): void {
  if (arenaRadius <= 0) return
  const existing = new Map(balls.map((ball) => [ball.number, ball]))
  const nextBalls: Ball[] = []
  for (const number of props.tables) {
    const current = existing.get(number)
    if (current) {
      current.radius = ballRadius
      nextBalls.push(current)
    } else {
      nextBalls.push(createBall(number, nextBalls))
    }
  }
  balls = nextBalls
}

function resolveBoundary(ball: Ball): void {
  const dx = ball.x - centerX
  const dy = ball.y - centerY
  const distance = Math.hypot(dx, dy)
  const maximum = arenaRadius - ball.radius
  if (distance <= maximum || distance === 0) return
  const nx = dx / distance
  const ny = dy / distance
  ball.x = centerX + nx * maximum
  ball.y = centerY + ny * maximum
  const normalVelocity = ball.vx * nx + ball.vy * ny
  if (normalVelocity > 0) {
    ball.vx -= 2 * normalVelocity * nx
    ball.vy -= 2 * normalVelocity * ny
  }
}

function resolveBallCollisions(): void {
  for (let leftIndex = 0; leftIndex < balls.length; leftIndex += 1) {
    const left = balls[leftIndex]
    for (let rightIndex = leftIndex + 1; rightIndex < balls.length; rightIndex += 1) {
      const right = balls[rightIndex]
      const dx = right.x - left.x
      const dy = right.y - left.y
      const minimumDistance = left.radius + right.radius
      const distanceSquared = dx * dx + dy * dy
      if (distanceSquared >= minimumDistance * minimumDistance || distanceSquared === 0) {
        continue
      }
      const distance = Math.sqrt(distanceSquared)
      const nx = dx / distance
      const ny = dy / distance
      const overlap = minimumDistance - distance
      left.x -= nx * overlap * 0.5
      left.y -= ny * overlap * 0.5
      right.x += nx * overlap * 0.5
      right.y += ny * overlap * 0.5

      const relativeVelocity = (right.vx - left.vx) * nx + (right.vy - left.vy) * ny
      if (relativeVelocity < 0) {
        const impulse = (-(1 + 0.86) * relativeVelocity) / 2
        left.vx -= impulse * nx
        left.vy -= impulse * ny
        right.vx += impulse * nx
        right.vy += impulse * ny
      }
    }
  }
}

function drawBall(ball: Ball): void {
  if (!context) return
  const color = tableColor(ball.number)
  const gradient = context.createRadialGradient(
    ball.x - ball.radius * 0.35,
    ball.y - ball.radius * 0.4,
    ball.radius * 0.08,
    ball.x,
    ball.y,
    ball.radius,
  )
  gradient.addColorStop(0, color.light)
  gradient.addColorStop(0.32, '#f1c85c')
  gradient.addColorStop(1, color.dark)

  context.save()
  context.shadowColor = 'rgba(255, 177, 61, 0.5)'
  context.shadowBlur = props.spinning ? 15 : 8
  context.fillStyle = gradient
  context.beginPath()
  context.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2)
  context.fill()
  context.restore()

  context.strokeStyle = 'rgba(255, 233, 169, 0.72)'
  context.lineWidth = 1.25
  context.beginPath()
  context.arc(ball.x, ball.y, ball.radius - 1, 0, Math.PI * 2)
  context.stroke()

  context.fillStyle = '#321006'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = `800 ${Math.max(13, Math.round(ball.radius * 0.82))}px "Microsoft YaHei", sans-serif`
  context.fillText(String(ball.number), ball.x, ball.y + 1)
}

function drawArena(): void {
  if (!context) return
  context.clearRect(0, 0, width, height)
  const glow = context.createRadialGradient(
    centerX,
    centerY,
    arenaRadius * 0.08,
    centerX,
    centerY,
    arenaRadius,
  )
  glow.addColorStop(0, 'rgba(180, 27, 37, 0.23)')
  glow.addColorStop(0.72, 'rgba(83, 8, 15, 0.18)')
  glow.addColorStop(1, 'rgba(22, 2, 4, 0.62)')
  context.fillStyle = glow
  context.beginPath()
  context.arc(centerX, centerY, arenaRadius, 0, Math.PI * 2)
  context.fill()

  context.strokeStyle = 'rgba(237, 196, 109, 0.42)'
  context.lineWidth = 2
  context.shadowColor = 'rgba(235, 172, 67, 0.45)'
  context.shadowBlur = 14
  context.beginPath()
  context.arc(centerX, centerY, arenaRadius, 0, Math.PI * 2)
  context.stroke()
  context.shadowBlur = 0

  for (const ball of balls) drawBall(ball)
}

function animate(time: number): void {
  const delta = Math.min((time - lastTime) / 1000 || 0, 0.035)
  lastTime = time
  const targetSpeed = props.spinning ? 6.1 : 0.3
  speedFactor += (targetSpeed - speedFactor) * Math.min(1, delta * 3.4)
  const motionScale = speedFactor

  for (const ball of balls) {
    ball.x += ball.vx * motionScale * delta
    ball.y += ball.vy * motionScale * delta
    resolveBoundary(ball)
  }
  resolveBallCollisions()
  for (const ball of balls) resolveBoundary(ball)
  drawArena()
  frame = requestAnimationFrame(animate)
}

onMounted(() => {
  if (!host.value) return
  updateArena()
  rebuildBalls()
  resizeObserver = new ResizeObserver(() => {
    updateArena()
    rebuildBalls()
  })
  resizeObserver.observe(host.value)
  frame = requestAnimationFrame(animate)
})

watch(
  () => props.tables,
  () => rebuildBalls(),
  { deep: false },
)

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  resizeObserver?.disconnect()
})
</script>

<template>
  <div ref="host" class="bounce-stage" :class="{ 'is-spinning': spinning }">
    <canvas ref="canvas"></canvas>
  </div>
</template>

<style scoped>
.bounce-stage {
  position: absolute;
  inset: 0;
}
.bounce-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.bounce-stage.is-spinning canvas {
  filter: saturate(1.12) brightness(1.04);
}
</style>
