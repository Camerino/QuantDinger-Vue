<template>
  <div class="emergency-panel" :class="{ 'theme-dark': isDarkTheme }">
    <a-spin :spinning="!firstLoaded" size="large">
      <!-- Title bar + staleness chip -->
      <div class="panel-titlebar">
        <div class="title-left">
          <a-icon type="alert" class="title-alert-icon" />
          <span class="panel-title">{{ $t('emergency.title') }}</span>
          <span v-if="firstLoaded" class="live-chip">
            <span class="live-dot"></span>{{ $t('emergency.live') }}
          </span>
        </div>
        <div class="title-right">
          <span class="stale-chip" :class="{ 'is-stale': isStale }">
            <a-icon :type="isStale ? 'warning' : 'clock-circle'" />
            {{ isStale ? $t('emergency.stale.badge', { age: ageText }) : $t('emergency.updatedAgo', { age: ageText }) }}
          </span>
          <span class="refresh-chip"><a-icon type="reload" /> {{ $t('emergency.autoRefresh') }}</span>
        </div>
      </div>

      <!-- ZONE A — global status banners (only when active) -->
      <div class="zone-a">
        <a-alert
          v-if="resumeBlocked"
          type="error"
          banner
          show-icon
          closable
          class="alarm-banner"
          :message="$t('emergency.resume.blocked.title')"
          :description="$t('emergency.resume.blocked.body', { reason: resumeBlocked.reason })"
          @close="resumeBlocked = null"
        />
        <a-alert
          v-if="isHalted"
          type="error"
          banner
          show-icon
          class="alarm-banner"
          :message="$t('emergency.banner.tradingHalted', { reason: haltReason })"
        />
        <a-alert
          v-if="monitorDegraded"
          type="error"
          banner
          show-icon
          class="alarm-banner"
          :message="$t('emergency.banner.degraded', { flags: degradedFlags })"
        />
        <a-alert
          v-if="marketHalted"
          type="warning"
          banner
          show-icon
          :message="$t('emergency.banner.marketHalt', { symbols: haltedSymbolsText })"
        />
        <a-alert
          v-if="statusError && statusError.http === 503"
          type="warning"
          banner
          show-icon
          :message="$t('emergency.banner.stale503', { age: ageText })"
        />
        <a-alert
          v-else-if="statusError"
          type="warning"
          banner
          show-icon
          :message="$t('emergency.banner.statusError', { age: ageText })"
        />
      </div>

      <!-- ZONE B — risk KPI cards -->
      <div class="kpi-grid">
        <div class="kpi-card kpi-primary">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="wallet" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.equity') }}</span>
            </div>
            <div class="kpi-value">
              <span class="currency">$</span>
              <span class="amount">{{ firstLoaded ? formatNumber(d.equity) : '—' }}</span>
            </div>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="pie-chart" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.exposure') }}</span>
            </div>
            <div class="kpi-value">
              <span class="amount">{{ firstLoaded ? formatNumber(exposure.total_pct, 1) : '—' }}</span>
              <span class="unit">%</span>
            </div>
            <div class="kpi-sub">${{ formatNumber(exposure.total_dollars) }}</div>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="fire" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.heat') }}</span>
            </div>
            <div class="kpi-value">
              <span class="amount">{{ firstLoaded ? formatNumber(d.portfolio_heat, 1) : '—' }}</span>
              <span class="unit">%</span>
            </div>
            <div class="kpi-sub">{{ $t('emergency.kpi.heatMax') }}</div>
          </div>
        </div>

        <!-- Drawdown tier band -->
        <div class="kpi-card kpi-tier" :class="{ 'kpi-alarm': drawdown.halted }">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="fall" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.drawdownTier') }}</span>
              <span class="tier-meta">
                {{ $t('emergency.tier.dd', { pct: formatNumber(drawdown.drawdown_pct, 1) }) }}
                <span class="tier-mult">{{ $t('emergency.tier.mult', { mult: drawdown.size_multiplier }) }}</span>
              </span>
            </div>
            <div class="tier-band">
              <span
                v-for="seg in tierSegments"
                :key="seg.key"
                class="tier-seg"
                :class="[`tier-${seg.key}`, { 'tier-active': seg.active }]"
              >{{ $t(seg.label) }}</span>
            </div>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="thunderbolt" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.strategies') }}</span>
            </div>
            <div class="kpi-value">
              <span class="amount">{{ firstLoaded ? (d.strategies_running || 0) : '—' }}</span>
            </div>
            <div class="kpi-sub">{{ $t('emergency.kpi.strategiesRunning') }}</div>
          </div>
        </div>

        <!-- Circuit breaker -->
        <div class="kpi-card kpi-circuit" :class="{ 'kpi-alarm': isHalted }">
          <div class="kpi-content">
            <div class="kpi-header">
              <span class="kpi-icon"><a-icon type="api" /></span>
              <span class="kpi-label">{{ $t('emergency.kpi.circuitBreaker') }}</span>
            </div>
            <div class="kpi-value">
              <span class="amount" :class="isHalted ? 'state-halted' : 'state-ok'">
                {{ isHalted ? $t('emergency.kpi.circuitHalted') : $t('emergency.kpi.circuitOk') }}
              </span>
            </div>
            <div v-if="isHalted && haltReason" class="kpi-sub state-halted-sub">{{ haltReason }}</div>
          </div>
        </div>
      </div>

      <!-- ZONE C — action bar -->
      <div class="action-bar">
        <a-tooltip :title="totalPositions === 0 ? $t('emergency.closeAll.noPositions') : ''">
          <a-button
            type="danger"
            icon="close-circle"
            :loading="actionInFlight === 'closeAll'"
            :disabled="!firstLoaded || actionInFlight !== null || totalPositions === 0"
            @click="onCloseAll"
          >{{ $t('emergency.action.closeAll') }}</a-button>
        </a-tooltip>
        <a-button
          type="danger"
          icon="stop"
          :loading="actionInFlight === 'halt'"
          :disabled="!firstLoaded || actionInFlight !== null"
          @click="onHalt"
        >{{ $t('emergency.action.halt') }}</a-button>
        <a-button
          type="primary"
          icon="play-circle"
          :loading="actionInFlight === 'resume'"
          :disabled="!firstLoaded || actionInFlight !== null || !isHalted"
          @click="onResume"
        >{{ $t('emergency.action.resume') }}</a-button>
      </div>

      <!-- ZONE D — monitor health strip -->
      <div class="monitor-strip">
        <a-tag :class="monitor.running ? 'mon-ok' : 'mon-bad'">
          <span class="mon-dot"></span>
          {{ monitor.running ? $t('emergency.monitor.running') : $t('emergency.monitor.stopped') }}
        </a-tag>
        <a-tag class="mon-info">{{ $t('emergency.monitor.cycles', { n: monitor.cycles_completed || 0 }) }}</a-tag>
        <a-tag class="mon-info">{{ $t('emergency.monitor.last', { age: monitorLastAgeText }) }}</a-tag>
        <a-tag :class="monitor.monitor_blind ? 'mon-bad' : 'mon-off'">
          {{ $t('emergency.monitor.blind') }}: {{ monitor.monitor_blind ? $t('emergency.monitor.on') : $t('emergency.monitor.off') }}
        </a-tag>
        <a-tag :class="monitor.market_data_blind ? 'mon-bad' : 'mon-off'">
          {{ $t('emergency.monitor.marketDataBlind') }}: {{ monitor.market_data_blind ? $t('emergency.monitor.on') : $t('emergency.monitor.off') }}
        </a-tag>
        <a-tag :class="monitor.entry_gate_engaged ? 'mon-bad' : 'mon-off'">
          {{ $t('emergency.monitor.entryGate') }}: {{ monitor.entry_gate_engaged ? $t('emergency.monitor.on') : $t('emergency.monitor.off') }}
        </a-tag>
      </div>

      <!-- Close-all / halt / resume result panel (persists until dismissed/replaced) -->
      <div v-if="closeAllResult" class="result-block">
        <a-alert
          :type="closeAllResult.fully_flat ? 'success' : 'error'"
          :banner="!closeAllResult.fully_flat"
          show-icon
          closable
          :message="closeAllResult.fully_flat
            ? $t('emergency.result.flat')
            : $t('emergency.result.notFlat', { n: atRiskCount })"
          @close="closeAllResult = null"
        />
        <div class="count-chips">
          <a-tag class="chip-green">{{ $t('emergency.count.closed') }}: {{ closeAllResult.closed || 0 }}</a-tag>
          <a-tag class="chip-amber">{{ $t('emergency.count.halted') }}: {{ closeAllResult.halted || 0 }}</a-tag>
          <a-tag class="chip-red">{{ $t('emergency.count.failed') }}: {{ closeAllResult.failed || 0 }}</a-tag>
          <a-tag class="chip-red">{{ $t('emergency.count.timeout') }}: {{ closeAllResult.timeout || 0 }}</a-tag>
          <a-tag class="chip-red">{{ $t('emergency.count.unconfirmed') }}: {{ derivedUnconfirmed }}</a-tag>
          <a-tag class="chip-red">{{ $t('emergency.count.partial') }}: {{ derivedPartial }}</a-tag>
          <a-tag class="chip-grey">{{ $t('emergency.result.ordersCancelled', { n: closeAllResult.orders_cancelled || 0 }) }}</a-tag>
          <a-tag class="chip-grey">{{ $t('emergency.result.elapsed', { sec: closeAllResult.elapsed_sec || 0 }) }}</a-tag>
        </div>
        <div v-if="atRiskPositions.length" class="result-table-wrap">
          <div class="result-table-title">{{ $t('emergency.result.atRiskTitle') }}</div>
          <a-table
            :columns="resultColumns"
            :data-source="atRiskPositions"
            rowKey="symbol"
            :pagination="false"
            size="small"
            :scroll="{ x: 'max-content' }"
            class="pro-table"
          >
            <template slot="status" slot-scope="text">
              <a-tag :class="statusClass(text)">{{ statusLabel(text) }}</a-tag>
            </template>
            <template slot="fill" slot-scope="text, record">
              {{ $t('emergency.table.filledOfRequested', { filled: record.filled || 0, requested: record.requested || 0 }) }}
            </template>
          </a-table>
        </div>
        <div v-if="haltedPositions.length" class="result-table-wrap halted-group">
          <div class="result-table-title amber">{{ $t('emergency.result.haltedGroupTitle') }}</div>
          <a-table
            :columns="resultColumns"
            :data-source="haltedPositions"
            rowKey="symbol"
            :pagination="false"
            size="small"
            :scroll="{ x: 'max-content' }"
            class="pro-table"
          >
            <template slot="status" slot-scope="text">
              <a-tag class="chip-amber">{{ statusLabel(text) }}</a-tag>
            </template>
            <template slot="fill" slot-scope="text, record">
              {{ $t('emergency.table.filledOfRequested', { filled: record.filled || 0, requested: record.requested || 0 }) }}
            </template>
          </a-table>
        </div>
      </div>

      <div v-if="haltResult" class="result-block">
        <a-alert
          type="info"
          show-icon
          closable
          :message="haltResult.message || $t('emergency.action.halt')"
          @close="haltResult = null"
        >
          <template slot="description">
            <span class="chip-grey-inline">{{ $t('emergency.result.strategiesStopped', { n: haltResult.strategies_stopped || 0 }) }}</span>
            <a-tag v-if="haltResult.forced_after_timeout" class="chip-amber">{{ $t('emergency.result.forced') }}</a-tag>
          </template>
        </a-alert>
      </div>

      <div v-if="resumeResult" class="result-block">
        <a-alert
          type="success"
          show-icon
          closable
          :message="resumeResult.message || $t('emergency.resume.cleared')"
          @close="resumeResult = null"
        >
          <template v-if="resumeResult.rebase_applied" slot="description">
            {{ $t('emergency.result.rebase', {
              before: formatNumber(resumeResult.hwm_before),
              after: formatNumber(resumeResult.hwm_after),
              dd: formatNumber(resumeResult.drawdown_pct, 1)
            }) }}
          </template>
        </a-alert>
      </div>

      <!-- ZONE E — positions table -->
      <div class="positions-panel">
        <div class="panel-header">
          <div class="panel-title">
            <a-icon type="stock" />
            <span>{{ $t('dashboard.currentPositions') }}</span>
          </div>
          <div class="panel-badge">{{ positions.length }}</div>
        </div>
        <a-table
          :columns="positionColumns"
          :data-source="positions"
          rowKey="symbol"
          :pagination="false"
          size="small"
          :scroll="{ x: 'max-content' }"
          :rowClassName="rowClassName"
          :locale="{ emptyText: $t('emergency.table.empty') }"
          class="pro-table"
        >
          <template slot="side" slot-scope="text">
            <span class="side-tag" :class="String(text).toLowerCase() === 'long' ? 'long' : 'short'">
              {{ String(text).toUpperCase() }}
            </span>
          </template>
          <template slot="upnl" slot-scope="text">
            <span :class="Number(text) >= 0 ? 'positive' : 'negative'">
              {{ Number(text) >= 0 ? '+' : '' }}${{ formatNumber(text) }}
            </span>
          </template>
          <template slot="bracket" slot-scope="text, record">
            <span class="bracket-badge" :class="`bb-${String(text || '').toLowerCase()}`">{{ text || '—' }}</span>
            <a-tag v-if="record.is_halted" class="chip-amber halt-tag">⛔ {{ $t('emergency.table.haltedTag') }}</a-tag>
          </template>
        </a-table>
      </div>
    </a-spin>
  </div>
</template>

<script>
import { mapState } from 'vuex'
import {
  getEmergencyStatus,
  emergencyCloseAll,
  emergencyHalt,
  emergencyResume
} from '@/api/emergency'

const POLL_MS = 3000
const STALE_MS = 10000

export default {
  name: 'Emergency',
  data () {
    return {
      d: {},
      lastGood: {},
      statusError: null,
      firstLoaded: false,
      actionInFlight: null,
      resumeBlocked: null,
      closeAllResult: null,
      haltResult: null,
      resumeResult: null,
      pollTimer: null,
      clockTimer: null,
      now: Date.now()
    }
  },
  computed: {
    ...mapState({
      navTheme: state => state.app.theme
    }),
    isDarkTheme () {
      return this.navTheme === 'dark' || this.navTheme === 'realdark'
    },
    // Render from lastGood so a failed poll keeps the last-known state on screen.
    view () {
      return Object.keys(this.d).length ? this.d : this.lastGood
    },
    exposure () {
      return this.view.exposure || {}
    },
    drawdown () {
      return this.view.drawdown || {}
    },
    circuitBreaker () {
      return this.view.circuit_breaker || {}
    },
    monitor () {
      return this.view.execution_monitor || {}
    },
    positions () {
      return Array.isArray(this.view.positions) ? this.view.positions : []
    },
    totalPositions () {
      return this.positions.length
    },
    isHalted () {
      return !!(this.view.trading_halted || this.circuitBreaker.is_halted)
    },
    haltReason () {
      return this.circuitBreaker.halt_reason || ''
    },
    marketHalted () {
      return !!(this.monitor.market_halted ||
        (Array.isArray(this.monitor.halted_symbols) && this.monitor.halted_symbols.length) ||
        this.positions.some(p => p.is_halted))
    },
    haltedSymbolsText () {
      const fromMonitor = Array.isArray(this.monitor.halted_symbols) ? this.monitor.halted_symbols : []
      const fromPositions = this.positions.filter(p => p.is_halted).map(p => p.symbol)
      return Array.from(new Set([...fromMonitor, ...fromPositions])).join(', ')
    },
    monitorDegraded () {
      const m = this.monitor
      if (!Object.keys(m).length) return false
      return !!(m.monitor_blind || m.market_data_blind || m.entry_gate_engaged || m.running === false)
    },
    degradedFlags () {
      const m = this.monitor
      const flags = []
      if (m.running === false) flags.push(this.$t('emergency.monitor.stopped'))
      if (m.monitor_blind) flags.push(this.$t('emergency.monitor.blind'))
      if (m.market_data_blind) flags.push(this.$t('emergency.monitor.marketDataBlind'))
      if (m.entry_gate_engaged) flags.push(this.$t('emergency.monitor.entryGate'))
      return flags.join(', ')
    },
    tierSegments () {
      const tier = String(this.drawdown.tier || '').toLowerCase()
      const match = key => tier.includes(key)
      return [
        { key: 'reduce', label: 'emergency.tier.reduce', active: match('3') || tier === 'reduce' },
        { key: 'dayonly', label: 'emergency.tier.dayOnly', active: match('5') || tier.includes('day') },
        { key: 'noentry', label: 'emergency.tier.noEntry', active: match('8') || tier.includes('entry') },
        { key: 'halt', label: 'emergency.tier.halt', active: match('10') || tier === 'halt' }
      ]
    },
    lastTimestamp () {
      return this.view.timestamp || null
    },
    ageMs () {
      if (!this.lastTimestamp) return 0
      const t = Date.parse(this.lastTimestamp)
      if (isNaN(t)) return 0
      return Math.max(0, this.now - t)
    },
    isStale () {
      return this.firstLoaded && this.ageMs > STALE_MS
    },
    ageText () {
      return this.formatAge(this.ageMs)
    },
    monitorLastAgeText () {
      const t = this.monitor.last_cycle_at ? Date.parse(this.monitor.last_cycle_at) : NaN
      if (isNaN(t)) return '—'
      return this.formatAge(Math.max(0, this.now - t))
    },
    derivedUnconfirmed () {
      return this.countByStatus('unconfirmed')
    },
    derivedPartial () {
      return this.countByStatus('partial')
    },
    atRiskPositions () {
      const risk = ['failed', 'timeout', 'unconfirmed', 'partial']
      const list = (this.closeAllResult && this.closeAllResult.positions) || []
      return list.filter(p => risk.includes(p.status))
    },
    haltedPositions () {
      const list = (this.closeAllResult && this.closeAllResult.positions) || []
      return list.filter(p => p.status === 'halted')
    },
    atRiskCount () {
      return this.atRiskPositions.length
    },
    positionColumns () {
      return [
        { title: this.$t('emergency.table.symbol'), dataIndex: 'symbol', width: 90 },
        { title: this.$t('emergency.table.type'), dataIndex: 'trade_type', width: 80 },
        { title: this.$t('emergency.table.side'), dataIndex: 'side', scopedSlots: { customRender: 'side' }, width: 80 },
        { title: this.$t('emergency.table.qty'), dataIndex: 'quantity', width: 80 },
        { title: this.$t('emergency.table.avgEntry'), dataIndex: 'avg_entry_price', customRender: t => this.formatNumber(t), width: 100 },
        { title: this.$t('emergency.table.curPrice'), dataIndex: 'current_price', customRender: t => this.formatNumber(t), width: 100 },
        { title: this.$t('emergency.table.marketValue'), dataIndex: 'market_value', customRender: t => '$' + this.formatNumber(t), width: 110 },
        { title: this.$t('emergency.table.unrealizedPnl'), dataIndex: 'unrealized_pnl', scopedSlots: { customRender: 'upnl' }, width: 110 },
        { title: this.$t('emergency.table.bracket'), dataIndex: 'bracket_status', scopedSlots: { customRender: 'bracket' }, width: 160 }
      ]
    },
    resultColumns () {
      return [
        { title: this.$t('emergency.table.symbol'), dataIndex: 'symbol', width: 90 },
        { title: this.$t('emergency.table.bracket'), dataIndex: 'status', scopedSlots: { customRender: 'status' }, width: 170 },
        { title: this.$t('emergency.table.qty'), scopedSlots: { customRender: 'fill' }, width: 110 },
        { title: this.$t('emergency.result.atRiskTitle'), dataIndex: 'message', ellipsis: true }
      ]
    }
  },
  mounted () {
    this.fetchStatus()
    this.pollTimer = setInterval(this.fetchStatus, POLL_MS)
    this.clockTimer = setInterval(() => { this.now = Date.now() }, 1000)
  },
  beforeDestroy () {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.clockTimer) {
      clearInterval(this.clockTimer)
      this.clockTimer = null
    }
  },
  methods: {
    formatNumber (num, digits = 2) {
      if (num === undefined || num === null || isNaN(Number(num))) return '0.00'
      return Number(num).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    },
    formatAge (ms) {
      const sec = Math.floor(ms / 1000)
      if (sec < 60) return `${sec}s`
      return `${Math.floor(sec / 60)}m`
    },
    countByStatus (status) {
      const list = (this.closeAllResult && this.closeAllResult.positions) || []
      return list.filter(p => p.status === status).length
    },
    statusLabel (status) {
      const map = {
        closed: 'emergency.status.closed',
        halted: 'emergency.status.halted',
        failed: 'emergency.status.failed',
        timeout: 'emergency.status.timeout',
        unconfirmed: 'emergency.status.unconfirmed',
        partial: 'emergency.status.partial'
      }
      return this.$t(map[status] || 'emergency.status.unconfirmed')
    },
    statusClass (status) {
      if (status === 'closed') return 'chip-green'
      if (status === 'halted') return 'chip-amber'
      return 'chip-red'
    },
    rowClassName (record) {
      const base = `bracket-${String(record.bracket_status || '').toLowerCase()}`
      return base + (record.is_halted ? ' is-halted' : '')
    },
    async fetchStatus () {
      try {
        const res = await getEmergencyStatus()
        if (res && res.code === 1) {
          this.d = res.data || {}
          this.lastGood = res.data || {}
          this.statusError = null
        }
      } catch (e) {
        // Keep rendering lastGood; never blank the screen (MUST 11 / MUST NOT 6).
        this.statusError = { http: e.response && e.response.status, msg: e.backendMessage }
      } finally {
        this.firstLoaded = true
        this.now = Date.now()
      }
    },
    // CLOSE ALL — double confirm with blast radius (MUST 6 / MUST NOT 2).
    onCloseAll () {
      if (this.totalPositions === 0 || this.actionInFlight) return
      const n = this.totalPositions
      const amount = this.formatNumber(this.exposure.total_dollars)
      const self = this
      this.$confirm({
        title: this.$t('emergency.confirm.closeAll.step1.title'),
        content: this.$t('emergency.confirm.closeAll.step1.body', { n, amount }),
        okText: this.$t('emergency.confirm.closeAll.step1.ok'),
        cancelText: this.$t('common.cancel'),
        okType: 'danger',
        onOk () {
          // Chain into the FINAL confirm. Step 1 closes; step 2 must be passed
          // before any order is sent (double-confirm — MUST 6 / MUST NOT 2).
          self.$confirm({
            title: self.$t('emergency.confirm.closeAll.step2.title', { n }),
            content: self.$t('emergency.confirm.closeAll.step2.body', { n, amount }),
            okText: self.$t('emergency.confirm.closeAll.step2.ok'),
            cancelText: self.$t('common.cancel'),
            okType: 'danger',
            onOk () {
              return self.runCloseAll()
            }
          })
        }
      })
    },
    async runCloseAll () {
      this.actionInFlight = 'closeAll'
      try {
        const res = await emergencyCloseAll()
        if (res && res.code === 1) {
          // No optimistic UI: the table/badges update on the next poll only.
          this.closeAllResult = res.data || {}
        } else {
          this.$message.error((res && res.msg) || this.$t('emergency.result.notFlat', { n: '?' }))
        }
      } catch (e) {
        this.$message.error(e.backendMessage || e.message)
      } finally {
        this.actionInFlight = null
      }
    },
    // HALT — single confirm (MUST 7).
    onHalt () {
      if (this.actionInFlight) return
      const self = this
      this.$confirm({
        title: this.$t('emergency.confirm.halt.title'),
        content: this.$t('emergency.confirm.halt.body'),
        okText: this.$t('emergency.confirm.halt.ok'),
        cancelText: this.$t('common.cancel'),
        okType: 'danger',
        onOk () {
          return self.runHalt()
        }
      })
    },
    async runHalt () {
      this.actionInFlight = 'halt'
      try {
        const res = await emergencyHalt()
        if (res && res.code === 1) {
          this.haltResult = res.data || {}
          this.$message.success(this.$t('emergency.action.halt'))
          // State flips to halted on next poll only (MUST NOT 1).
        } else {
          this.$message.error((res && res.msg) || this.$t('emergency.action.halt'))
        }
      } catch (e) {
        this.$message.error(e.backendMessage || e.message)
      } finally {
        this.actionInFlight = null
      }
    },
    // RESUME — confirm + 409 fail-closed blocking verdict (MUST 8 / MUST NOT 3).
    onResume () {
      if (this.actionInFlight || !this.isHalted) return
      const self = this
      this.$confirm({
        title: this.$t('emergency.confirm.resume.title'),
        content: this.$t('emergency.confirm.resume.body'),
        okText: this.$t('emergency.confirm.resume.ok'),
        cancelText: this.$t('common.cancel'),
        okType: 'primary',
        onOk () {
          return self.runResume()
        }
      })
    },
    async runResume () {
      this.actionInFlight = 'resume'
      try {
        const res = await emergencyResume()
        if (res && res.code === 1) {
          this.resumeBlocked = null
          this.resumeResult = res.data || {}
          this.$message.success(this.$t('emergency.resume.cleared'))
          // Halt state clears on next poll only.
        } else {
          this.$message.error((res && res.msg) || this.$t('emergency.resume.blocked.title'))
        }
      } catch (e) {
        const status = e.response && e.response.status
        if (status === 409) {
          // Fail-closed: no toast, no auto-retry. Persistent blocking verdict.
          const data = (e.response && e.response.data) || {}
          const reason = (data.data && data.data.circuit_breaker_reason) || e.backendMessage || data.msg || ''
          this.resumeBlocked = { reason }
          // Halt banner + Circuit KPI stay halted (reflect next poll, still halted).
        } else {
          this.$message.error(e.backendMessage || e.message)
        }
      } finally {
        this.actionInFlight = null
      }
    }
  }
}
</script>

<style lang="less" scoped>
// Design tokens (mirror dashboard/index.vue)
@bg-dark: #141414;
@bg-card-dark: #1c1c1c;
@border-dark: #2a2a2a;
@text-primary-dark: #f1f5f9;
@text-secondary-dark: #888888;

@bg-light: #f8fafc;
@bg-card-light: #ffffff;
@border-light: #e2e8f0;
@text-primary-light: #1e293b;
@text-secondary-light: #64748b;

@green: #10b981;
@green-light: #34d399;
@red: #ef4444;
@red-light: #f87171;
@amber: #f59e0b;
@amber-light: #fbbf24;
@blue: #3b82f6;
@deep-red: #b91c1c;

@keyframes alarm-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

.emergency-panel {
  min-height: 100vh;
  padding: 20px;
  background: @bg-light;
  transition: background 0.3s;

  .panel-titlebar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 16px;

    .title-left {
      display: flex;
      align-items: center;
      gap: 10px;

      .title-alert-icon {
        color: @red;
        font-size: 22px;
      }
      .panel-title {
        font-size: 20px;
        font-weight: 700;
        color: @text-primary-light;
      }
      .live-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        font-weight: 600;
        color: @green;
        .live-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: @green;
          animation: alarm-pulse 1.4s infinite;
        }
      }
    }

    .title-right {
      display: flex;
      align-items: center;
      gap: 10px;

      .stale-chip,
      .refresh-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        color: @text-secondary-light;
      }
      .stale-chip.is-stale {
        color: #fff;
        background: @red;
        padding: 2px 8px;
        border-radius: 10px;
        font-weight: 600;
      }
    }
  }

  .zone-a {
    .ant-alert {
      margin-bottom: 8px;
      border-radius: 8px;
    }
    .alarm-banner {
      animation: alarm-pulse 1.4s infinite;
    }
  }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 16px;
    margin: 16px 0 20px;
  }

  .kpi-card {
    position: relative;
    background: @bg-card-light;
    border: 1px solid @border-light;
    border-radius: 16px;
    padding: 20px;
    overflow: hidden;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);

    &.kpi-alarm {
      border: 2px solid @red;
      animation: alarm-pulse 1.4s infinite;
    }

    .kpi-header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .kpi-icon {
      width: 32px;
      height: 32px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 8px;
      background: rgba(59, 130, 246, 0.1);
      color: @blue;
      font-size: 16px;
    }
    .kpi-label {
      font-size: 12px;
      font-weight: 600;
      color: @text-secondary-light;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .kpi-value {
      display: flex;
      align-items: baseline;
      gap: 2px;
      .currency {
        font-size: 18px;
        font-weight: 500;
        color: @text-secondary-light;
      }
      .amount {
        font-size: 26px;
        font-weight: 700;
        color: @text-primary-light;
        font-feature-settings: 'tnum';
        &.state-halted { color: @red; }
        &.state-ok { color: @green; }
      }
      .unit {
        font-size: 14px;
        font-weight: 500;
        color: @text-secondary-light;
        margin-left: 4px;
      }
    }
    .kpi-sub {
      margin-top: 8px;
      font-size: 12px;
      color: @text-secondary-light;
      &.state-halted-sub { color: @red; font-weight: 600; }
    }
  }

  .kpi-tier {
    grid-column: span 2;

    .tier-meta {
      margin-left: auto;
      font-size: 12px;
      color: @text-secondary-light;
      .tier-mult { margin-left: 8px; font-weight: 600; }
    }
    .tier-band {
      display: flex;
      gap: 6px;
      margin-top: 6px;
    }
    .tier-seg {
      flex: 1;
      text-align: center;
      font-size: 11px;
      font-weight: 600;
      padding: 6px 4px;
      border-radius: 6px;
      background: rgba(100, 116, 139, 0.12);
      color: @text-secondary-light;
      opacity: 0.55;
      transition: all 0.3s;
    }
    .tier-seg.tier-active {
      opacity: 1;
      color: #fff;
    }
    .tier-active.tier-reduce { background: @amber; }
    .tier-active.tier-dayonly { background: #fb923c; }
    .tier-active.tier-noentry { background: @red; }
    .tier-active.tier-halt {
      background: @deep-red;
      animation: alarm-pulse 1.4s infinite;
    }
  }

  .action-bar {
    display: flex;
    gap: 16px;
    margin-bottom: 20px;
    flex-wrap: wrap;

    .ant-btn {
      min-width: 150px;
      height: 44px;
      font-weight: 600;
    }
  }

  .monitor-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 20px;

    .ant-tag {
      margin: 0;
      border-radius: 6px;
      font-size: 12px;
    }
    .mon-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      margin-right: 5px;
      vertical-align: middle;
      background: @green;
    }
    .mon-ok { color: @green; border-color: @green; }
    .mon-ok .mon-dot { background: @green; }
    .mon-bad {
      color: #fff;
      background: @red;
      border-color: @red;
      .mon-dot { background: #fff; }
    }
    .mon-info { color: @text-secondary-light; }
    .mon-off { color: @text-secondary-light; }
  }

  .result-block {
    margin-bottom: 20px;

    .count-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 10px 0;
    }
    .result-table-wrap {
      margin-top: 12px;
    }
    .result-table-title {
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 6px;
      color: @text-primary-light;
      &.amber { color: @amber; }
    }
    .chip-grey-inline { margin-right: 8px; color: @text-secondary-light; }
  }

  .chip-green { color: #fff; background: @green; border-color: @green; }
  .chip-amber { color: #fff; background: @amber; border-color: @amber; }
  .chip-red { color: #fff; background: @red; border-color: @red; }
  .chip-grey { color: @text-secondary-light; }

  .positions-panel {
    background: @bg-card-light;
    border: 1px solid @border-light;
    border-radius: 16px;
    padding: 16px 20px 20px;

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      .panel-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-weight: 600;
        color: @text-primary-light;
      }
      .panel-badge {
        background: rgba(59, 130, 246, 0.1);
        color: @blue;
        padding: 2px 10px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 600;
      }
    }
  }

  .side-tag {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    &.long { color: @green; background: rgba(16, 185, 129, 0.12); }
    &.short { color: @red; background: rgba(239, 68, 68, 0.12); }
  }
  .positive { color: @green; }
  .negative { color: @red; }

  .bracket-badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    &.bb-green { color: @green; background: rgba(16, 185, 129, 0.10); }
    &.bb-yellow { color: @amber; background: rgba(245, 158, 11, 0.12); }
    &.bb-red { color: @red; background: rgba(239, 68, 68, 0.12); }
  }
  .halt-tag { margin-left: 6px; }

  ::v-deep .pro-table {
    .bracket-red td:first-child {
      border-left: 3px solid @red;
    }

    .bracket-red {
      background: rgba(239, 68, 68, 0.06);
    }
  }
}

// ---- Dark mode parity ----
.emergency-panel.theme-dark {
  background: @bg-dark;

  .panel-titlebar .title-left .panel-title { color: @text-primary-dark; }
  .panel-titlebar .title-right .stale-chip,
  .panel-titlebar .title-right .refresh-chip { color: @text-secondary-dark; }

  .kpi-card {
    background: @bg-card-dark;
    border-color: @border-dark;
    .kpi-label { color: @text-secondary-dark; }
    .kpi-value .amount { color: @text-primary-dark; }
    .kpi-value .amount.state-halted { color: @red-light; }
    .kpi-value .amount.state-ok { color: @green-light; }
    .kpi-sub { color: @text-secondary-dark; }
    .kpi-sub.state-halted-sub { color: @red-light; }
    &.kpi-alarm { border-color: @red-light; }
  }

  .kpi-tier {
    .tier-meta { color: @text-secondary-dark; }
    .tier-seg {
      background: rgba(255, 255, 255, 0.06);
      color: @text-secondary-dark;
    }
    .tier-active.tier-reduce { background: @amber-light; color: #1c1c1c; }
    .tier-active.tier-noentry { background: @red-light; color: #1c1c1c; }
    .tier-active.tier-halt { background: #991b1b; color: #fff; }
  }

  .side-tag.long { color: @green-light; background: rgba(16, 185, 129, 0.18); }
  .side-tag.short { color: @red-light; background: rgba(239, 68, 68, 0.22); }
  .positive { color: @green-light; }
  .negative { color: @red-light; }

  .bracket-badge.bb-green { color: @green-light; background: rgba(16, 185, 129, 0.18); }
  .bracket-badge.bb-yellow { color: @amber-light; background: rgba(245, 158, 11, 0.20); }
  .bracket-badge.bb-red { color: @red-light; background: rgba(239, 68, 68, 0.22); }

  .monitor-strip {
    .mon-info, .mon-off { color: @text-secondary-dark; }
  }

  .result-block .result-table-title { color: @text-primary-dark; }
  .result-block .chip-grey-inline { color: @text-secondary-dark; }
  .chip-grey { color: @text-secondary-dark; }

  .positions-panel {
    background: @bg-card-dark;
    border-color: @border-dark;
    .panel-header .panel-title { color: @text-primary-dark; }
  }

  ::v-deep .pro-table .bracket-red {
    background: rgba(239, 68, 68, 0.10);
  }
}

// Responsive — sticky footer action bar on mobile so the kill switch is never
// pushed off-screen (Rule #21).
@media (max-width: 768px) {
  .emergency-panel {
    .kpi-tier { grid-column: span 1; }
    .action-bar {
      position: sticky;
      bottom: 0;
      z-index: 10;
      padding: 12px;
      margin: 0 -20px 20px;
      background: @bg-card-light;
      border-top: 1px solid @border-light;
      .ant-btn { flex: 1; min-width: 0; }
    }
  }
  .emergency-panel.theme-dark .action-bar {
    background: @bg-card-dark;
    border-top-color: @border-dark;
  }
}
</style>
