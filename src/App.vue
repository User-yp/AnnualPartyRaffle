<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EmployeeFlow from './components/EmployeeFlow.vue'
import TableBounce from './components/TableBounce.vue'
import type {
  AppState,
  EmployeeWinner,
  ImportResult,
  LogKind,
  PrizeLevel,
  TableWinner,
} from './types'
import {
  addLog,
  configValidation,
  createInitialState,
  currentLevel,
  employeePool,
  employeePrizeSummary as getEmployeePrizeSummary,
  employeeDrawSequenceError,
  groupEmployeeWinners,
  insertEmployeePrize,
  performEmployeeDraw,
  performTableDraw,
  resetEmployeePrizeConfiguration,
  resolveEmployeePrizeSummaryId,
  synchronizeEmployeeDrawState,
  tablePool,
  totalPlannedWinners,
  undoLastEmployeeBatch,
  undoLastTable,
} from './services/lottery'
import { decodeCsv, parseEmployeeCsv, sampleCsv } from './services/csv'
import {
  allWinnersCsv,
  employeeWinnersCsv,
  logsCsv,
  tableWinnersCsv,
} from './services/export'
import { downloadTextInBrowser, formatTime, loadState, saveState } from './services/storage'
import { createId } from './services/id'

type ViewName = 'home' | 'employees' | 'tables' | 'winners' | 'logs'
type Phase = 'idle' | 'spinning' | 'result'
type PlaybackPhase = Phase | 'summary'

const isPresentation = location.hash.includes('presentation')
const state = ref<AppState>(createInitialState())
const ready = ref(false)
const view = ref<ViewName>('home')
const employeePhase = ref<Phase>('idle')
const tablePhase = ref<Phase>('idle')
const lastEmployeeWinners = ref<EmployeeWinner[]>([])
const lastTableWinners = ref<TableWinner[]>([])
const presentationMode = ref<'employee' | 'table'>('employee')
const presentationPhase = ref<PlaybackPhase>('result')
const importReport = ref<ImportResult | null>(null)
const notice = ref('')
const noticeError = ref(false)
const showInsertPrize = ref(false)
const showPrizeWinners = ref(false)
const insertPrizeForm = ref({
  name: '加码奖',
  rounds: 1,
  winnersPerRound: 1,
})
const csvFile = ref<HTMLInputElement>()
const backgroundFile = ref<HTMLInputElement>()
const prizeNameInputs = ref<HTMLInputElement[]>([])
let removeStateListener: (() => void) | undefined
let removePlaybackListener: (() => void) | undefined
let audioContext: AudioContext | undefined
let noticeTimer = 0
let configSaveTimer = 0

const level = computed(() => currentLevel(state.value))
const remainingEmployees = computed(() => employeePool(state.value).length)
const plannedWinners = computed(() => totalPlannedWinners(state.value.config))
const tableNumbers = computed(() => {
  const values: number[] = []
  for (let value = state.value.config.tableStart; value <= state.value.config.tableEnd; value += 1) {
    values.push(value)
  }
  return values
})
const remainingTables = computed(() => tablePool(state.value))
const validationErrors = computed(() => configValidation(state.value))
const groupedWinners = computed(() => groupEmployeeWinners(state.value))
const employeeSequenceError = computed(() => employeeDrawSequenceError(state.value))
const backgroundIsVideo = computed(() => {
  const background = state.value.config.background
  return background.startsWith('data:video/') || /\.(mp4|webm|mov)([?#]|$)/i.test(background)
})
const hasCustomImageBackground = computed(
  () => Boolean(state.value.config.background) && !backgroundIsVideo.value,
)
const stageStyle = computed(() =>
  hasCustomImageBackground.value
    ? {
        backgroundImage: `url("${state.value.config.background}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }
    : {},
)
const currentEmployeeProgress = computed(() => {
  if (!level.value) return '所有奖项已完成'
  return `${level.value.name} · 第 ${Math.min(state.value.employeeCurrentRound, level.value.rounds)} / ${level.value.rounds} 轮`
})
const employeeStructureLocked = computed(
  () =>
    state.value.employeeDrawPlan.some(
      (task) => Boolean(task.completedBatchId) || task.inserted,
    ),
)
const insertPrizePosition = computed(() => {
  if (!level.value) return '当前所有奖项已完成，新奖项将追加到队尾'
  return `新奖项将插入到“${level.value.name}第 ${state.value.employeeCurrentRound} 轮”之前`
})
const activePrizeSummary = computed(() =>
  getEmployeePrizeSummary(state.value, resolveEmployeePrizeSummaryId(state.value)),
)

function showNotice(message: string, error = false): void {
  notice.value = message
  noticeError.value = error
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = ''
  }, 5000)
}

function playSound(win = false): void {
  try {
    audioContext ??= new AudioContext()
    const start = audioContext.currentTime
    const frequencies = win ? [523, 659, 784, 1047] : [180, 220]
    frequencies.forEach((frequency, index) => {
      const oscillator = audioContext!.createOscillator()
      const gain = audioContext!.createGain()
      oscillator.type = win ? 'sine' : 'triangle'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start + index * 0.09)
      gain.gain.exponentialRampToValueAtTime(0.12, start + index * 0.09 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + index * 0.09 + 0.25)
      oscillator.connect(gain).connect(audioContext!.destination)
      oscillator.start(start + index * 0.09)
      oscillator.stop(start + index * 0.09 + 0.28)
    })
  } catch {
    // Audio is optional; visual operation must continue.
  }
}

async function persist(): Promise<void> {
  try {
    await saveState(state.value)
  } catch (error) {
    showNotice(`保存失败：${error instanceof Error ? error.message : String(error)}`, true)
  }
}

function broadcast(mode: 'employee' | 'table', phase: PlaybackPhase): void {
  window.lottery?.broadcastPlayback({ mode, phase })
}

function setView(next: ViewName): void {
  view.value = next
  if (next === 'employees') broadcast('employee', 'idle')
  if (next === 'tables') broadcast('table', 'idle')
  if (next === 'winners') broadcast('employee', 'summary')
  if (next === 'employees' && employeePhase.value === 'result') {
    employeePhase.value = 'idle'
    lastEmployeeWinners.value = []
  }
  if (next === 'tables' && tablePhase.value === 'result') {
    tablePhase.value = 'idle'
    lastTableWinners.value = []
  }
}

async function addConfigLevel(): Promise<void> {
  if (employeeStructureLocked.value) {
    showNotice('已有员工中奖记录，请重置员工抽奖后再修改奖项结构', true)
    return
  }
  state.value.config.prizeLevels.push({
    id: createId('level'),
    name: `新奖项 ${state.value.config.prizeLevels.length + 1}`,
    rounds: 1,
    winnersPerRound: 1,
  })
  synchronizeEmployeeDrawState(state.value)
  await nextTick()
  const input = prizeNameInputs.value.at(-1)
  input?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  input?.focus()
  input?.select()
}

function removeConfigLevel(id: string): void {
  if (employeeStructureLocked.value) {
    showNotice('已有员工中奖记录，请先重置员工抽奖', true)
    return
  }
  if (state.value.config.prizeLevels.length <= 1) return
  state.value.config.prizeLevels = state.value.config.prizeLevels.filter((item) => item.id !== id)
  synchronizeEmployeeDrawState(state.value)
}

function moveLevel(index: number, delta: number): void {
  if (employeeStructureLocked.value) {
    showNotice('已有员工中奖记录，请先重置员工抽奖', true)
    return
  }
  const levels = state.value.config.prizeLevels
  const target = index + delta
  if (target < 0 || target >= levels.length) return
  ;[levels[index], levels[target]] = [levels[target], levels[index]]
  synchronizeEmployeeDrawState(state.value)
}

async function saveConfiguration(): Promise<void> {
  window.clearTimeout(configSaveTimer)
  if (validationErrors.value.length > 0) {
    showNotice(validationErrors.value[0], true)
    return
  }
  synchronizeEmployeeDrawState(state.value)
  addLog(state.value, 'config', '保存活动配置')
  await persist()
  showNotice('配置已保存')
}

watch(
  () => state.value.config,
  () => {
    if (!ready.value || isPresentation) return
    window.clearTimeout(configSaveTimer)
    configSaveTimer = window.setTimeout(async () => {
      addLog(state.value, 'config', '自动保存活动配置')
      await persist()
    }, 250)
  },
  { deep: true },
)

async function chooseBackground(): Promise<void> {
  if (window.lottery) {
    const background = await window.lottery.chooseBackground()
    if (background) state.value.config.background = background
    return
  }
  backgroundFile.value?.click()
}

function browserBackground(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    state.value.config.background = String(reader.result)
  }
  reader.readAsDataURL(file)
}

async function importEmployees(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const result = parseEmployeeCsv(decodeCsv(await file.arrayBuffer()))
    importReport.value = result
    if (result.errors.length > 0) {
      showNotice(`导入发现 ${result.errors.length} 个错误，请先修正 CSV`, true)
      return
    }
    if (state.value.employeeWinners.length > 0) {
      const confirmed = window.confirm('重新导入名单会清空员工中奖记录，是否继续？')
      if (!confirmed) return
    }
    state.value.employees = result.employees
    state.value.employeeWinners = []
    state.value.employeeDrawPlan = []
    state.value.employeeCurrentDrawId = ''
    synchronizeEmployeeDrawState(state.value)
    addLog(
      state.value,
      'import',
      `导入员工名单 ${result.employees.length} 人`,
      file.name,
    )
    await persist()
    showNotice(`成功导入 ${result.employees.length} 名员工`)
  } catch (error) {
    showNotice(`读取 CSV 失败：${error instanceof Error ? error.message : String(error)}`, true)
  } finally {
    input.value = ''
  }
}

function downloadSample(): void {
  downloadTextInBrowser('员工名单模板.csv', sampleCsv())
}

function openInsertPrizeDialog(): void {
  if (employeePhase.value === 'spinning') {
    showNotice('请先停止并揭晓当前轮，再插入新奖项', true)
    return
  }
  insertPrizeForm.value = { name: '加码奖', rounds: 1, winnersPerRound: 1 }
  showInsertPrize.value = true
}

async function confirmInsertPrize(): Promise<void> {
  try {
    state.value = insertEmployeePrize(state.value, insertPrizeForm.value)
    employeePhase.value = 'idle'
    lastEmployeeWinners.value = []
    broadcast('employee', 'idle')
    showInsertPrize.value = false
    await persist()
    showNotice(`“${insertPrizeForm.value.name.trim()}”已插入当前抽奖队列`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

function startEmployeeDraw(): void {
  if (employeePhase.value === 'spinning') return
  if (employeeSequenceError.value) {
    showNotice(employeeSequenceError.value, true)
    return
  }
  synchronizeEmployeeDrawState(state.value)
  if (remainingEmployees.value === 0) {
    showNotice('没有可参与抽奖的员工', true)
    return
  }
  if (!level.value || state.value.employeeCurrentRound > level.value.rounds) {
    showNotice('所有员工奖项已完成', true)
    return
  }
  lastEmployeeWinners.value = []
  employeePhase.value = 'spinning'
  playSound()
  broadcast('employee', 'spinning')
}

async function stopEmployeeDraw(): Promise<void> {
  if (employeePhase.value !== 'spinning') return
  try {
    const result = performEmployeeDraw(state.value)
    state.value = result.state
    lastEmployeeWinners.value = result.winners
    employeePhase.value = 'result'
    playSound(true)
    broadcast('employee', 'result')
    await persist()
  } catch (error) {
    employeePhase.value = 'idle'
    broadcast('employee', 'idle')
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

function nextEmployeeRound(): void {
  employeePhase.value = 'idle'
  lastEmployeeWinners.value = []
  broadcast('employee', 'idle')
  if (!level.value || state.value.employeeCurrentRound > level.value.rounds) {
    setView('winners')
  }
}

async function undoEmployeeDraw(): Promise<void> {
  if (!window.confirm('确定撤销上一轮员工抽奖吗？该操作会写入日志。')) return
  try {
    state.value = undoLastEmployeeBatch(state.value)
    employeePhase.value = 'idle'
    lastEmployeeWinners.value = []
    broadcast('employee', 'idle')
    await persist()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

function startTableDraw(): void {
  if (tablePhase.value === 'spinning') return
  if (remainingTables.value.length === 0) {
    showNotice('所有桌号均已抽取', true)
    return
  }
  if (state.value.tableWinners.length >= state.value.config.tableDrawCount) {
    showNotice('已达到配置的桌号抽取次数', true)
    return
  }
  lastTableWinners.value = []
  tablePhase.value = 'spinning'
  playSound()
  broadcast('table', 'spinning')
}

async function stopTableDraw(): Promise<void> {
  if (tablePhase.value !== 'spinning') return
  try {
    const result = performTableDraw(state.value)
    state.value = result.state
    lastTableWinners.value = result.winners
    tablePhase.value = 'result'
    playSound(true)
    broadcast('table', 'result')
    await persist()
  } catch (error) {
    tablePhase.value = 'idle'
    broadcast('table', 'idle')
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

function nextTableDraw(): void {
  tablePhase.value = 'idle'
  lastTableWinners.value = []
  broadcast('table', 'idle')
  if (state.value.tableWinners.length >= state.value.config.tableDrawCount) setView('winners')
}

async function undoTableDraw(): Promise<void> {
  if (!window.confirm('确定撤销上一次桌号抽取吗？该操作会写入日志。')) return
  try {
    state.value = undoLastTable(state.value)
    tablePhase.value = 'idle'
    lastTableWinners.value = []
    broadcast('table', 'idle')
    await persist()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error), true)
  }
}

async function resetEmployeeDraw(): Promise<void> {
  if (!window.confirm('确定清空全部员工中奖记录并重新开始吗？')) return
  state.value.employeeWinners = []
  state.value.employeeDrawPlan = []
  state.value.employeeCurrentDrawId = ''
  synchronizeEmployeeDrawState(state.value)
  employeePhase.value = 'idle'
  lastEmployeeWinners.value = []
  addLog(state.value, 'config', '重置员工抽奖进度')
  await persist()
}

async function resetPrizeConfiguration(): Promise<void> {
  const confirmed = window.confirm(
    '确定重置奖项配置吗？\n\n这会清空已配置的员工奖项和待抽队列，允许重新配置奖项。\n员工名单、历史中奖名单、桌号抽奖记录和操作日志都会保留；已中奖员工不会重新进入抽奖池。',
  )
  if (!confirmed) return
  state.value = resetEmployeePrizeConfiguration(state.value)
  employeePhase.value = 'idle'
  lastEmployeeWinners.value = []
  showInsertPrize.value = false
  showPrizeWinners.value = false
  broadcast('employee', 'idle')
  await persist()
  showNotice('奖项配置已重置，历史中奖名单已保留')
}

async function resetTableDraw(): Promise<void> {
  if (!window.confirm('确定清空全部桌号中奖记录并重新开始吗？')) return
  state.value.tableWinners = []
  tablePhase.value = 'idle'
  lastTableWinners.value = []
  addLog(state.value, 'config', '重置桌号抽奖进度')
  await persist()
}

async function exportFile(fileName: string, content: string): Promise<void> {
  try {
    if (window.lottery) {
      const saved = await window.lottery.exportCsv({ fileName, content })
      if (!saved) return
    } else {
      downloadTextInBrowser(fileName, content)
    }
    addLog(state.value, 'export', `导出 ${fileName}`)
    await persist()
    showNotice('导出完成')
  } catch (error) {
    showNotice(`导出失败：${error instanceof Error ? error.message : String(error)}`, true)
  }
}

function openPresentation(): void {
  window.lottery?.openPresentation()
}

function closePresentation(): void {
  window.lottery?.closePresentation()
}

function logKindLabel(kind: LogKind): string {
  return {
    system: '系统',
    config: '配置',
    import: '导入',
    draw: '抽奖',
    undo: '撤销',
    export: '导出',
  }[kind]
}

onMounted(async () => {
  state.value = await loadState()
  ready.value = true
  removeStateListener = window.lottery?.onStateUpdated((nextState) => {
    state.value = nextState
  })
  removePlaybackListener = window.lottery?.onPlayback((payload) => {
    presentationMode.value = payload.mode
    presentationPhase.value = payload.phase
  })
})

onBeforeUnmount(() => {
  window.clearTimeout(noticeTimer)
  window.clearTimeout(configSaveTimer)
  removeStateListener?.()
  removePlaybackListener?.()
})
</script>

<template>
  <div v-if="!ready" class="loading-screen">正在加载活动数据…</div>

  <main v-else-if="isPresentation" class="presentation-shell">
    <section
      class="presentation-stage"
      :class="{ 'custom-image-background': hasCustomImageBackground }"
      :style="stageStyle"
    >
      <video
        v-if="backgroundIsVideo"
        class="background-video"
        :src="state.config.background"
        autoplay
        muted
        loop
        playsinline
      ></video>
      <div class="presentation-company">{{ state.config.companyName }}</div>
      <div v-if="presentationPhase === 'summary'" class="presentation-summary">
        <p class="eyebrow">WINNERS OF THE NIGHT</p>
        <h1>全部中奖名单</h1>
        <div class="presentation-summary-grid">
          <section v-for="group in groupedWinners" :key="group.level.id">
            <h2>{{ group.level.name }}</h2>
            <div v-for="round in group.rounds" :key="round.round" class="summary-round">
              <span>第 {{ round.round }} 轮</span>
              <p>{{ round.winners.map((winner) => `${winner.name}（${winner.department}）`).join('、') }}</p>
            </div>
          </section>
          <section v-if="state.tableWinners.length">
            <h2>桌号抽奖</h2>
            <p class="summary-tables">{{ state.tableWinners.map((winner) => `${winner.tableNumber} 号桌`).join(' · ') }}</p>
          </section>
        </div>
      </div>
      <template v-else-if="presentationMode === 'employee'">
        <EmployeeFlow
          :employees="employeePool(state)"
          :spinning="presentationPhase === 'spinning'"
        />
        <div
          class="stage-caption employee-flow-caption"
          :class="{ 'employee-result-caption': presentationPhase === 'result' }"
        >
          <div v-if="presentationPhase === 'spinning'" class="spinning-title">幸运正在发生</div>
          <div
            v-else-if="state.employeeWinners.length"
            class="winner-display"
          >
            <div class="result-sparkles result-sparkles-left" aria-hidden="true">
              <span v-for="sparkle in 6" :key="sparkle"></span>
            </div>
            <div class="result-sparkles result-sparkles-right" aria-hidden="true">
              <span v-for="sparkle in 6" :key="sparkle"></span>
            </div>
            <p>恭喜中奖</p>
            <h2 class="winner-prize-name">
              {{ state.employeeWinners.at(-1)?.levelName }}
            </h2>
            <small>第 {{ state.employeeWinners.at(-1)?.round }} 轮</small>
            <div class="winner-card-row">
              <article
                v-for="winner in state.employeeWinners
                  .filter((item) => item.batchId === state.employeeWinners.at(-1)?.batchId)"
                :key="winner.recordId"
                class="winner-person"
              >
                <strong>{{ winner.name }}</strong>
                <span>{{ winner.department }}</span>
                <small>{{ winner.employeeNumber }}</small>
              </article>
            </div>
          </div>
          <div v-else class="spinning-title">等待开始抽奖</div>
        </div>
      </template>
      <template v-else>
        <TableBounce
          v-if="presentationPhase !== 'result'"
          :tables="remainingTables"
          :spinning="presentationPhase === 'spinning'"
        />
        <div
          class="stage-caption"
          :class="{ 'table-result-caption': presentationPhase === 'result' }"
        >
          <div v-if="presentationPhase === 'spinning'" class="spinning-title">桌号正在旋转</div>
          <div
            v-else-if="presentationPhase === 'result' && state.tableWinners.length"
            class="winner-display table-winner"
          >
            <p>恭喜中奖</p>
            <h2 class="table-prize-name">
              第 {{ state.tableWinners.at(-1)?.round }} 次桌号抽奖
            </h2>
            <strong>{{ state.tableWinners.at(-1)?.tableNumber }} 号桌</strong>
          </div>
          <div v-else class="spinning-title">等待开始抽奖</div>
        </div>
      </template>
    </section>
  </main>

  <div v-else class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <span class="brand-mark">禧</span>
        <div>
          <strong>年会抽奖</strong>
          <small>LUCKY MOMENT</small>
        </div>
      </div>
      <nav>
        <button :class="{ active: view === 'home' }" @click="setView('home')">活动配置</button>
        <button :class="{ active: view === 'employees' }" @click="setView('employees')">员工抽奖</button>
        <button :class="{ active: view === 'tables' }" @click="setView('tables')">桌号抽奖</button>
        <button :class="{ active: view === 'winners' }" @click="setView('winners')">中奖名单</button>
        <button :class="{ active: view === 'logs' }" @click="setView('logs')">操作日志</button>
      </nav>
      <div class="sidebar-footer">
        <button class="ghost wide" @click="openPresentation">打开投影大屏</button>
        <button class="ghost wide" @click="closePresentation">关闭投影大屏</button>
        <small>本地离线运行 · 数据自动保存</small>
      </div>
    </aside>

    <section class="workspace">
      <header class="topbar">
        <div>
          <p class="eyebrow">{{ state.config.companyName }} · ANNUAL CEREMONY</p>
          <h1>{{ { home: '活动配置', employees: '员工抽奖', tables: '桌号抽奖', winners: '中奖名单', logs: '操作日志' }[view] }}</h1>
        </div>
        <div class="top-status">
          <span>{{ state.employees.length }} 名员工</span>
          <span>{{ remainingEmployees }} 人待抽</span>
          <span>{{ remainingTables.length }} 桌待抽</span>
        </div>
      </header>

      <div v-if="notice" class="notice" :class="{ error: noticeError }">{{ notice }}</div>

      <section v-if="view === 'home'" class="content-grid config-page">
        <article class="panel hero-panel">
          <div>
            <p class="eyebrow">EVENT OVERVIEW</p>
            <h2>今晚，让幸运被看见</h2>
            <p class="muted">所有名单、配置、日志和中奖结果均保存在本机。开始活动前建议先完成员工导入与双屏预检。</p>
          </div>
          <div class="metric-row">
            <div><strong>{{ plannedWinners }}</strong><span>计划中奖人数</span></div>
            <div><strong>{{ remainingEmployees }}</strong><span>员工剩余池</span></div>
            <div><strong>{{ state.config.tableDrawCount }}</strong><span>桌号抽取次数</span></div>
          </div>
        </article>

        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">EVENT SETUP</p><h2>基础信息</h2></div>
            <button class="primary" @click="saveConfiguration">保存配置</button>
          </div>
          <label class="field">
            <span>公司名称</span>
            <input v-model="state.config.companyName" maxlength="40" />
          </label>
          <label class="field">
            <span>活动背景</span>
            <div class="inline-field">
              <input v-model="state.config.background" readonly placeholder="使用默认红色主题" />
              <button class="secondary" @click="chooseBackground">选择文件</button>
              <button class="ghost" @click="state.config.background = ''">清除</button>
            </div>
          </label>
          <input
            ref="backgroundFile"
            class="hidden-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,video/mp4"
            @change="browserBackground"
          />
        </article>

        <article class="panel prize-panel">
          <div class="panel-title">
            <div><p class="eyebrow">PRIZE LEVELS</p><h2>员工奖项</h2></div>
            <button class="secondary" @click="addConfigLevel">＋ 添加奖项</button>
          </div>
          <div class="prize-list">
            <div v-for="(item, index) in state.config.prizeLevels" :key="item.id" class="prize-row">
              <span class="order">{{ String(index + 1).padStart(2, '0') }}</span>
              <input
                ref="prizeNameInputs"
                v-model="item.name"
                type="text"
                aria-label="奖项名称"
                :disabled="employeeStructureLocked"
              />
              <label><span>轮数</span><input v-model.number="item.rounds" type="number" min="1" :disabled="employeeStructureLocked" /></label>
              <label><span>每轮人数</span><input v-model.number="item.winnersPerRound" type="number" min="1" :disabled="employeeStructureLocked" /></label>
              <span class="prize-total">{{ item.rounds * item.winnersPerRound }} 人</span>
              <div class="row-actions">
                <button class="icon-button" title="上移" @click="moveLevel(index, -1)">↑</button>
                <button class="icon-button" title="下移" @click="moveLevel(index, 1)">↓</button>
                <button class="icon-button danger" title="删除" @click="removeConfigLevel(item.id)">×</button>
              </div>
            </div>
          </div>
          <div class="config-summary">
            <span>计划抽取 <strong>{{ plannedWinners }}</strong> 人</span>
            <span>员工总计 <strong>{{ state.employees.length }}</strong> 人</span>
            <span v-if="plannedWinners > state.employees.length" class="danger-text">中奖配置超过员工总数</span>
          </div>
        </article>

        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">IMPORT & PREVIEW</p><h2>员工名单</h2></div>
            <div class="button-row">
              <button class="ghost" @click="downloadSample">下载模板</button>
              <button class="primary" @click="csvFile?.click()">导入 CSV</button>
            </div>
          </div>
          <input
            ref="csvFile"
            class="hidden-input"
            type="file"
            accept=".csv,text/csv"
            @change="importEmployees"
          />
          <div class="drop-hint" @click="csvFile?.click()">
            <strong>{{ state.employees.length ? `已载入 ${state.employees.length} 名员工` : '选择员工 CSV 文件' }}</strong>
            <span>必需列：姓名、部门、工号。支持 UTF-8 和 Excel 常见中文编码。</span>
          </div>
          <div v-if="importReport" class="import-report">
            <p>解析 {{ importReport.employees.length }} 人，错误 {{ importReport.errors.length }} 项，提醒 {{ importReport.warnings.length }} 项</p>
            <ul v-if="importReport.errors.length">
              <li v-for="error in importReport.errors.slice(0, 8)" :key="error">{{ error }}</li>
            </ul>
            <ul v-if="importReport.warnings.length" class="warning-list">
              <li v-for="warning in importReport.warnings.slice(0, 5)" :key="warning">{{ warning }}</li>
            </ul>
          </div>
        </article>

        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">TABLE DRAW</p><h2>桌号设置</h2></div>
          </div>
          <div class="three-fields">
            <label class="field"><span>起始桌号</span><input v-model.number="state.config.tableStart" type="number" min="1" /></label>
            <label class="field"><span>结束桌号</span><input v-model.number="state.config.tableEnd" type="number" min="1" /></label>
            <label class="field"><span>抽取次数</span><input v-model.number="state.config.tableDrawCount" type="number" min="0" /></label>
          </div>
          <p class="muted small">桌号默认不重复，抽取次数不能超过当前桌号总数。</p>
        </article>

        <article class="panel validation-panel">
          <div class="panel-title"><h2>活动预检</h2><span class="status-dot" :class="{ ok: validationErrors.length === 0 }"></span></div>
          <p v-if="validationErrors.length === 0" class="success-text">配置检查通过，可以开始活动。</p>
          <ul v-else class="error-list">
            <li v-for="error in validationErrors" :key="error">{{ error }}</li>
          </ul>
          <div class="button-row wrap">
            <button class="ghost" @click="resetPrizeConfiguration">重置奖项记录</button>
            <button class="ghost" @click="resetEmployeeDraw">重置员工中奖名单</button>
            <button class="ghost" @click="resetTableDraw">重置桌号记录</button>
            <button class="ghost" @click="exportFile('全部中奖名单.csv', allWinnersCsv(state))">导出全部结果</button>
          </div>
        </article>
      </section>

      <section v-else-if="view === 'employees'" class="draw-page">
        <div v-if="employeeSequenceError" class="sequence-warning">
          <span>{{ employeeSequenceError }}</span>
          <button class="secondary" @click="resetEmployeeDraw">重置员工抽奖</button>
        </div>
        <div
          class="draw-stage"
          :class="{ 'custom-image-background': hasCustomImageBackground }"
          :style="stageStyle"
        >
          <video
            v-if="backgroundIsVideo"
            class="background-video"
            :src="state.config.background"
            autoplay
            muted
            loop
            playsinline
          ></video>
          <EmployeeFlow :employees="employeePool(state)" :spinning="employeePhase === 'spinning'" />
          <div class="stage-company">{{ state.config.companyName }}</div>
          <div class="stage-progress">
            <span>{{ currentEmployeeProgress }}</span>
            <span>候选 {{ remainingEmployees }} 人</span>
          </div>
          <div
            class="stage-caption employee-flow-caption"
            :class="{ 'employee-result-caption': employeePhase === 'result' }"
          >
            <div v-if="employeePhase === 'idle'" class="stage-prompt">
              <p>点击开始，让幸运卡片滚动起来</p>
            </div>
            <div v-else-if="employeePhase === 'spinning'" class="spinning-title">幸运正在发生</div>
            <div v-else class="winner-display">
              <div class="result-sparkles result-sparkles-left" aria-hidden="true">
                <span v-for="sparkle in 6" :key="sparkle"></span>
              </div>
              <div class="result-sparkles result-sparkles-right" aria-hidden="true">
                <span v-for="sparkle in 6" :key="sparkle"></span>
              </div>
              <p>恭喜中奖</p>
              <h2 class="winner-prize-name">{{ lastEmployeeWinners[0]?.levelName }}</h2>
              <small>第 {{ lastEmployeeWinners[0]?.round }} 轮</small>
              <div class="winner-card-row">
                <article v-for="winner in lastEmployeeWinners" :key="winner.recordId" class="winner-person">
                  <strong>{{ winner.name }}</strong>
                  <span>{{ winner.department }}</span>
                  <small>{{ winner.employeeNumber }}</small>
                </article>
              </div>
            </div>
          </div>
        </div>
        <div class="draw-controls">
          <button
            class="draw-button start"
            :disabled="employeePhase !== 'idle' || !level || remainingEmployees === 0"
            @click="startEmployeeDraw"
          >开始抽奖</button>
          <button
            class="draw-button stop"
            :disabled="employeePhase !== 'spinning'"
            @click="stopEmployeeDraw"
          >停止并揭晓</button>
          <button
            v-if="employeePhase === 'result'"
            class="draw-button next"
            @click="nextEmployeeRound"
          >{{ !level || state.employeeCurrentRound > level.rounds ? '查看全部名单' : '下一轮' }}</button>
          <button
            class="ghost insert-prize-trigger"
            :disabled="employeePhase === 'spinning' || Boolean(employeeSequenceError)"
            @click="openInsertPrizeDialog"
          >＋ 插队加奖</button>
          <button
            class="ghost current-prize-winners"
            :disabled="employeePhase === 'spinning'"
            @click="showPrizeWinners = true"
          >当前奖项中奖名单</button>
          <button class="ghost" :disabled="state.employeeWinners.length === 0" @click="undoEmployeeDraw">撤销上一轮</button>
          <button class="ghost" @click="exportFile('员工中奖名单.csv', employeeWinnersCsv(state))">导出员工结果</button>
        </div>
      </section>

      <section v-else-if="view === 'tables'" class="draw-page">
        <div
          class="draw-stage"
          :class="{ 'custom-image-background': hasCustomImageBackground }"
          :style="stageStyle"
        >
          <video
            v-if="backgroundIsVideo"
            class="background-video"
            :src="state.config.background"
            autoplay
            muted
            loop
            playsinline
          ></video>
          <TableBounce
            v-if="tablePhase !== 'result'"
            :tables="remainingTables"
            :spinning="tablePhase === 'spinning'"
          />
          <div class="stage-company">{{ state.config.companyName }}</div>
          <div class="stage-progress">
            <span>第 {{ Math.min(state.tableWinners.length + 1, state.config.tableDrawCount) }} / {{ state.config.tableDrawCount }} 次</span>
            <span>剩余 {{ remainingTables.length }} 桌</span>
          </div>
          <div
            class="stage-caption"
            :class="{ 'table-result-caption': tablePhase === 'result' }"
          >
            <div v-if="tablePhase === 'idle'" class="stage-prompt"><p>点击开始，让幸运之球旋转</p></div>
            <div v-else-if="tablePhase === 'spinning'" class="spinning-title">桌号正在旋转</div>
            <div v-else class="winner-display table-winner">
              <p>恭喜中奖</p>
              <h2 class="table-prize-name">第 {{ lastTableWinners[0]?.round }} 次桌号抽奖</h2>
              <strong>{{ lastTableWinners[0]?.tableNumber }} 号桌</strong>
            </div>
          </div>
        </div>
        <div class="draw-controls">
          <button class="draw-button start" :disabled="tablePhase !== 'idle' || remainingTables.length === 0" @click="startTableDraw">开始抽桌号</button>
          <button class="draw-button stop" :disabled="tablePhase !== 'spinning'" @click="stopTableDraw">停止并揭晓</button>
          <button v-if="tablePhase === 'result'" class="draw-button next" @click="nextTableDraw">
            {{ state.tableWinners.length >= state.config.tableDrawCount ? '查看全部名单' : '下一次' }}
          </button>
          <button class="ghost" :disabled="state.tableWinners.length === 0" @click="undoTableDraw">撤销上一次</button>
          <button class="ghost" @click="exportFile('桌号中奖名单.csv', tableWinnersCsv(state))">导出桌号结果</button>
        </div>
      </section>

      <section v-else-if="view === 'winners'" class="content-page">
        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">WINNERS</p><h2>员工中奖名单</h2></div>
            <button class="secondary" @click="exportFile('员工中奖名单.csv', employeeWinnersCsv(state))">导出 CSV</button>
          </div>
          <div v-if="groupedWinners.length === 0" class="empty-state">还没有员工中奖记录</div>
          <div v-for="group in groupedWinners" :key="group.level.id" class="result-group">
            <h3>{{ group.level.name }} <small>共 {{ group.rounds.reduce((sum, item) => sum + item.winners.length, 0) }} 人</small></h3>
            <div v-for="round in group.rounds" :key="round.round" class="result-round">
              <span>第 {{ round.round }} 轮</span>
              <div class="chips">
                <span v-for="winner in round.winners" :key="winner.recordId">
                  {{ winner.name }} <small>{{ winner.department }} · {{ winner.employeeNumber }}</small>
                </span>
              </div>
            </div>
          </div>
        </article>
        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">TABLE WINNERS</p><h2>桌号中奖名单</h2></div>
            <button class="secondary" @click="exportFile('桌号中奖名单.csv', tableWinnersCsv(state))">导出 CSV</button>
          </div>
          <div v-if="state.tableWinners.length === 0" class="empty-state">还没有桌号中奖记录</div>
          <div v-else class="table-winner-grid">
            <div v-for="winner in state.tableWinners" :key="winner.recordId">
              <span>第 {{ winner.round }} 次</span>
              <strong>{{ winner.tableNumber }}</strong>
              <small>号桌</small>
            </div>
          </div>
        </article>
      </section>

      <section v-else class="content-page">
        <article class="panel">
          <div class="panel-title">
            <div><p class="eyebrow">AUDIT TRAIL</p><h2>操作日志</h2></div>
            <button class="secondary" @click="exportFile('操作日志.csv', logsCsv(state))">导出日志</button>
          </div>
          <div v-if="state.logs.length === 0" class="empty-state">暂无操作记录</div>
          <div v-else class="log-list">
            <div v-for="log in state.logs" :key="log.id" class="log-row">
              <time>{{ formatTime(log.time) }}</time>
              <span class="log-kind">{{ logKindLabel(log.kind) }}</span>
              <div><strong>{{ log.message }}</strong><small v-if="log.detail">{{ log.detail }}</small></div>
            </div>
          </div>
        </article>
      </section>
    </section>
  </div>

  <div
    v-if="!isPresentation && showInsertPrize"
    class="modal-backdrop"
    @mousedown.self="showInsertPrize = false"
  >
    <form class="insert-prize-modal" @submit.prevent="confirmInsertPrize">
      <p class="eyebrow">PRIZE OVERRIDE</p>
      <h2>插队新增奖项</h2>
      <p class="modal-description">{{ insertPrizePosition }}</p>
      <label class="field">
        <span>奖项名称</span>
        <input v-model="insertPrizeForm.name" maxlength="30" autofocus />
      </label>
      <div class="modal-number-grid">
        <label class="field">
          <span>抽取轮数</span>
          <input v-model.number="insertPrizeForm.rounds" type="number" min="1" />
        </label>
        <label class="field">
          <span>每轮人数</span>
          <input v-model.number="insertPrizeForm.winnersPerRound" type="number" min="1" />
        </label>
      </div>
      <div class="modal-total">
        共抽取 <strong>{{ insertPrizeForm.rounds * insertPrizeForm.winnersPerRound }}</strong> 人
      </div>
      <div class="modal-actions">
        <button type="button" class="ghost" @click="showInsertPrize = false">取消</button>
        <button type="submit" class="primary">确认插队</button>
      </div>
    </form>
  </div>

  <div
    v-if="!isPresentation && showPrizeWinners"
    class="modal-backdrop"
    @mousedown.self="showPrizeWinners = false"
  >
    <section class="prize-summary-modal">
      <div class="prize-summary-header">
        <div>
          <p class="eyebrow">CURRENT PRIZE WINNERS</p>
          <h2>{{ activePrizeSummary.levelName || '当前奖项' }}</h2>
        </div>
        <div class="summary-status">
          <span v-if="activePrizeSummary.inserted">插队奖项</span>
          <span>
            已完成 {{ activePrizeSummary.completedRounds }} /
            {{ activePrizeSummary.totalRounds || '-' }} 轮
          </span>
          <strong v-if="activePrizeSummary.isComplete">全部完成</strong>
        </div>
      </div>

      <div v-if="activePrizeSummary.rounds.length === 0" class="prize-summary-empty">
        当前奖项尚未抽出中奖者
      </div>
      <div v-else class="prize-summary-rounds">
        <article v-for="round in activePrizeSummary.rounds" :key="round.round">
          <div class="summary-round-title">
            <span>ROUND {{ String(round.round).padStart(2, '0') }}</span>
            <h3>第 {{ round.round }} 轮</h3>
            <small>{{ round.winners.length }} 人</small>
          </div>
          <div class="summary-winner-list">
            <div v-for="winner in round.winners" :key="winner.recordId">
              <strong>{{ winner.name }}</strong>
              <span>{{ winner.department }}</span>
              <small>{{ winner.employeeNumber }}</small>
            </div>
          </div>
        </article>
      </div>

      <div class="modal-actions">
        <button type="button" class="primary" @click="showPrizeWinners = false">关闭</button>
      </div>
    </section>
  </div>
</template>
