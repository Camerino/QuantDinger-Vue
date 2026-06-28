<template>
  <div class="bp-table-wrapper" :class="{ 'theme-dark': isDarkTheme }">
    <div class="bp-table-toolbar">
      <a-button size="small" :loading="loading" @click="load">
        <a-icon type="reload" /> {{ $t('brokerAccounts.refresh') }}
      </a-button>
      <span class="bp-table-count">
        {{ $t('brokerAccounts.positionsCount', { count: rows.length }) }}
      </span>
    </div>
    <a-table
      :columns="columns"
      :data-source="rows"
      :pagination="false"
      :loading="loading"
      :row-key="rowKey"
      size="small"
      :scroll="{ x: brokerId === 'alpaca' ? 840 : 720 }"
    >
      <template slot="protection" slot-scope="text, record">
        <a-tooltip :title="protectionFor(record).tip">
          <a-tag
            :color="protectionFor(record).color"
            :class="['bp-protection-tag', { 'bp-protection-naked': protectionFor(record).alarming }]"
          >
            <a-icon :type="protectionFor(record).icon" :spin="protectionFor(record).spin" />
            {{ protectionFor(record).label }}
          </a-tag>
        </a-tooltip>
      </template>
      <template slot="pnl" slot-scope="text, record">
        <span :class="pnlClass(record)">{{ formatMoney(record.unrealized_pnl || record.unrealizedPnl || record.profit) }}</span>
      </template>
      <template slot="qty" slot-scope="text, record">
        {{ Number(record.quantity || record.qty || record.position || 0).toLocaleString() }}
      </template>
      <template slot="value" slot-scope="text, record">
        {{ formatMoney(record.market_value || record.marketValue || record.value) }}
      </template>
      <template slot="avg" slot-scope="text, record">
        {{ formatMoney(record.avg_entry_price || record.avgPrice || record.avg_price) }}
      </template>
    </a-table>
  </div>
</template>

<script>
import { broker } from '@/api/broker'
import { getAccountPositionsProtection } from '@/api/strategy'

function money (v) {
  const n = Number(v)
  if (!isFinite(n)) return '--'
  const sign = n < 0 ? '-' : ''
  return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default {
  name: 'BrokerPositionsTable',
  props: {
    brokerId: { type: String, required: true },
    isDarkTheme: { type: Boolean, default: false }
  },
  data () {
    return {
      rows: [],
      loading: false,
      protectionBySymbol: {}, // { [symbol]: { stop_status, stop_price, ... } }
      loadingProtection: false // protection fetch in-flight (badges only)
    }
  },
  computed: {
    columns () {
      const cols = [
        { title: this.$t('brokerAccounts.col.symbol'), dataIndex: 'symbol', key: 'symbol', width: 120 },
        { title: this.$t('brokerAccounts.col.side'), dataIndex: 'side', key: 'side', width: 80 }
      ]
      // Alpaca-only: protection contract (V2 Rule #3 bracket) does not cover ibkr/mt5.
      if (this.brokerId === 'alpaca') {
        cols.push({ title: this.$t('brokerAccounts.col.protection'), key: 'protection', width: 120, scopedSlots: { customRender: 'protection' } })
      }
      cols.push(
        { title: this.$t('brokerAccounts.col.qty'), key: 'qty', width: 100, scopedSlots: { customRender: 'qty' }, align: 'right' },
        { title: this.$t('brokerAccounts.col.avgPrice'), key: 'avg', width: 110, scopedSlots: { customRender: 'avg' }, align: 'right' },
        { title: this.$t('brokerAccounts.col.marketValue'), key: 'value', width: 130, scopedSlots: { customRender: 'value' }, align: 'right' },
        { title: this.$t('brokerAccounts.col.pnl'), key: 'pnl', width: 130, scopedSlots: { customRender: 'pnl' }, align: 'right' }
      )
      return cols
    }
  },
  mounted () {
    this.load()
  },
  methods: {
    formatMoney: money,
    pnlClass (record) {
      const v = Number(record.unrealized_pnl || record.unrealizedPnl || record.profit || 0)
      if (v > 0) return 'pnl-positive'
      if (v < 0) return 'pnl-negative'
      return ''
    },
    rowKey (row) {
      return row.id || row.symbol || row.ticket || JSON.stringify(row).slice(0, 32)
    },
    // The ONLY path that can emit green. Green requires stop_status === 'protected'
    // straight from the endpoint; every uncertainty (unmatched / outage / error /
    // loading / stale) falls through to neutral gray. Never-false-green (S2/N1).
    // Displays backend stop_status/stop_price verbatim — no client-side risk math (S3/N4).
    protectionFor (record) {
      const p = this.protectionBySymbol[record.symbol]
      const status = p && p.stop_status
      if (status === 'protected') {
        const at = (p.stop_price !== undefined && p.stop_price !== null)
        return {
          color: 'green',
          icon: 'check-circle',
          spin: false,
          label: this.$t('brokerAccounts.col.protectionProtected'),
          tip: at
            ? this.$t('brokerAccounts.protection.tipProtectedAt', { price: this.formatMoney(p.stop_price) })
            : this.$t('brokerAccounts.protection.tipProtected')
        }
      }
      if (status === 'naked') {
        return {
          color: 'red',
          icon: 'warning',
          spin: false,
          label: this.$t('brokerAccounts.col.protectionNaked'),
          tip: this.$t('brokerAccounts.protection.tipNaked'),
          alarming: true
        }
      }
      if (status === 'repairing') {
        return {
          color: 'orange',
          icon: 'sync',
          spin: true,
          label: this.$t('brokerAccounts.col.protectionRepairing'),
          tip: this.$t('brokerAccounts.protection.tipRepairing')
        }
      }
      // unmatched / missing / outage(code:0) / error / loading / stale → NEVER green
      return {
        color: 'default',
        icon: 'minus-circle',
        spin: false,
        label: this.$t('brokerAccounts.col.protectionUnavailable'),
        tip: this.$t('brokerAccounts.protection.tipUnavailable')
      }
    },
    async load () {
      this.loading = true
      if (this.brokerId === 'alpaca') this.loadingProtection = true
      try {
        const posPromise = broker[this.brokerId].positions()
        // Isolate the protection fetch: a failed/degraded protection call must
        // NEVER reject the pair and blank the positions table (N3).
        const protPromise = this.brokerId === 'alpaca'
          ? getAccountPositionsProtection().catch(() => null)
          : Promise.resolve(null)

        const [res, prot] = await Promise.all([posPromise, protPromise])

        // ---- positions (unchanged contract) ----
        const payload = (res && (res.data || res)) || {}
        const list = Array.isArray(payload) ? payload : (Array.isArray(payload.data) ? payload.data : (payload.positions || []))
        this.rows = list || []

        // ---- protection: rebuild the map each load (default = clear to unavailable;
        // never keep a previous-success green as if fresh — stale/outage → neutral) ----
        const map = {}
        if (prot && prot.code === 1 && prot.data) {
          const items = prot.data.positions || prot.data.items || []
          items.forEach(it => { if (it && it.symbol) map[it.symbol] = it })
        }
        this.protectionBySymbol = map
      } catch (_) {
        this.rows = []
        this.protectionBySymbol = {}
      } finally {
        this.loading = false
        this.loadingProtection = false
      }
    }
  }
}
</script>

<style lang="less" scoped>
.bp-table-wrapper { display: flex; flex-direction: column; gap: 10px; }
.bp-table-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
}
.bp-table-count { font-size: 12px; color: #8c8c8c; }
.pnl-positive { color: #389e0d; font-weight: 600; font-variant-numeric: tabular-nums; }
.pnl-negative { color: #cf1322; font-weight: 600; font-variant-numeric: tabular-nums; }

.bp-protection-tag { font-variant-numeric: tabular-nums; }
// Naked = the danger state: must be the loudest cell (S1). Red + warning icon + bold
// + a subtle pulse. Reduced-motion users still get red + bold + icon (no pulse).
.bp-protection-naked {
  font-weight: 600;
  animation: bp-naked-pulse 1.6s ease-in-out infinite;
}
@keyframes bp-naked-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(207, 19, 34, 0); }
  50%      { box-shadow: 0 0 0 3px rgba(207, 19, 34, 0.25); } // antd @red-6
}
@media (prefers-reduced-motion: reduce) {
  .bp-protection-naked { animation: none; }
}

.bp-table-wrapper.theme-dark {
  .bp-table-count { color: rgba(255, 255, 255, 0.48); }

  // antd tag presets use light-tint backgrounds that wash out on #181818;
  // drop the tint and keep the preset hue as the border for >= 4.5:1 contrast (M9).
  ::v-deep .ant-tag {
    background: transparent;
    border-color: currentColor;
  }
  ::v-deep .bp-protection-naked {
    color: #ff4d4f; // antd @red-5 — high-contrast on dark
    border-color: #ff4d4f;
  }

  ::v-deep .ant-table {
    color: rgba(255, 255, 255, 0.82);
    background: #181818;
  }

  ::v-deep .ant-table-thead > tr > th {
    background: #111214;
    color: rgba(255, 255, 255, 0.78);
    border-bottom-color: #303030;
  }

  ::v-deep .ant-table-tbody > tr > td {
    background: #181818;
    color: rgba(255, 255, 255, 0.82);
    border-bottom-color: #2a2a2a;
  }

  ::v-deep .ant-table-tbody > tr:hover > td {
    background: #1f2630 !important;
  }

  ::v-deep .ant-table-placeholder {
    color: rgba(255, 255, 255, 0.45);
    background: #181818;
    border-color: #303030;
  }
}
</style>
