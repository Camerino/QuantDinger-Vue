<template>
  <div class="regime-card" :class="{ 'theme-dark': isDarkTheme }">
    <div class="panel-header">
      <div class="panel-title">
        <a-icon type="radar-chart" />
        <span>{{ $t('dashboard.regime.title') }}</span>
      </div>
      <span v-if="regimeState === 'success' && data.determined_at" class="regime-asof">
        {{ $t('dashboard.regime.asOf', { time: formatTime(data.determined_at) }) }}
      </span>
    </div>

    <a-spin :spinning="loadingRegime">
      <div class="regime-body">
        <!-- Override banner (M11 / N3) — always full-width, never collapsed/truncated -->
        <a-alert
          v-if="regimeState === 'success' && data.override_active"
          type="error"
          show-icon
          banner
          class="regime-override-alert"
          :message="$t('dashboard.regime.override.title')"
        >
          <template slot="description">
            <a-tag v-for="r in overrideReasonLabels" :key="r.code" color="red">{{ r.label }}</a-tag>
          </template>
        </a-alert>

        <!-- Error note + retry (state D) -->
        <a-alert
          v-if="regimeState === 'error'"
          type="warning"
          show-icon
          class="regime-error-alert"
          :message="$t('dashboard.regime.loadError')"
        >
          <template slot="description">
            <a-button size="small" icon="reload" @click="loadRegime">
              {{ $t('dashboard.regime.retry') }}
            </a-button>
          </template>
        </a-alert>

        <!-- Unknown hint (state C) -->
        <div v-if="regimeState === 'unknown'" class="regime-unknown-hint">
          <a-icon type="info-circle" />
          <span>{{ $t('dashboard.regime.unknown.hint') }}</span>
        </div>

        <!-- Posture / gates split -->
        <div class="regime-top">
          <div class="regime-posture-block">
            <span class="regime-block-label">{{ $t('dashboard.regime.posture') }}</span>
            <a-tag class="posture-chip" :color="postureColor">{{ postureLabel }}</a-tag>
            <div class="regime-confidence">
              {{ $t('dashboard.regime.confidence') }} {{ confidenceText }}
            </div>
            <div class="regime-tag-row">
              <a-tag :color="directionalColor">
                {{ $t('dashboard.regime.directional') }}: {{ directionalLabel }}
              </a-tag>
              <a-tag :color="volColor">
                {{ $t('dashboard.regime.vol') }}: {{ volLabel }}
              </a-tag>
            </div>
          </div>

          <div class="regime-gates-block">
            <div class="regime-gate-row">
              <span class="regime-gate-label">{{ $t('dashboard.regime.swingEntries') }}</span>
              <a-tag :color="gateColor(swingGate)">{{ gateLabel(swingGate) }}</a-tag>
            </div>
            <div class="regime-gate-row">
              <span class="regime-gate-label">{{ $t('dashboard.regime.dayEntries') }}</span>
              <a-tag :color="gateColor(dayGate)">{{ gateLabel(dayGate) }}</a-tag>
            </div>
          </div>
        </div>

        <!-- Metric grid -->
        <div class="regime-metric-grid">
          <div class="regime-metric">
            <span class="regime-metric-label">{{ $t('dashboard.regime.exposureCeiling') }}</span>
            <span class="regime-metric-value">{{ exposureCeilingText }}</span>
          </div>
          <div class="regime-metric">
            <span class="regime-metric-label">{{ $t('dashboard.regime.sizingMultiplier') }}</span>
            <span class="regime-metric-value">{{ sizingMultiplierText }}</span>
          </div>
          <div class="regime-metric">
            <span class="regime-metric-label">{{ $t('dashboard.regime.breadth') }}</span>
            <span class="regime-metric-value">{{ breadthText }}</span>
          </div>
          <div class="regime-metric">
            <span class="regime-metric-label">{{ daysInRegimeLabel }}</span>
            <span class="regime-metric-value">{{ daysInRegimeValue }}</span>
          </div>
        </div>
      </div>
    </a-spin>
  </div>
</template>

<script>
import { mapState } from 'vuex'
import { getAccountRegimePosture } from '@/api/strategy'
import { formatUserDateTime } from '@/utils/userTime'

const DASH = '—'

const POSTURE_COLOR = {
  aggressive: 'green',
  moderate_bull: 'green',
  moderate: 'blue',
  cautious: 'orange',
  defensive: 'red',
  cash_priority: 'red'
}

const DIRECTIONAL_COLOR = {
  RISK_ON: 'green',
  NEUTRAL: 'blue',
  CAUTIOUS: 'orange',
  RISK_OFF: 'red'
}

const VOL_COLOR = {
  low_vol: 'blue',
  medium_vol: 'blue',
  high_vol: 'orange'
}

export default {
  name: 'RegimePostureCard',
  data () {
    return {
      // 'loading' | 'success' | 'unknown' | 'error'
      regimeState: 'loading',
      loadingRegime: false,
      data: {}
    }
  },
  computed: {
    ...mapState({
      navTheme: state => state.app.theme
    }),
    isDarkTheme () {
      return this.navTheme === 'dark' || this.navTheme === 'realdark'
    },
    isSuccess () {
      return this.regimeState === 'success'
    },
    // --- Posture (M1 / N1): only success + known positive value can be green ---
    postureLabel () {
      if (!this.isSuccess || !this.data.posture) {
        return this.$t('dashboard.regime.posture.unknown')
      }
      const key = `dashboard.regime.posture.${this.data.posture}`
      const label = this.$t(key)
      // Unknown / unmapped posture code: fall back to neutral "Unknown", never raw-green
      return label === key ? this.$t('dashboard.regime.posture.unknown') : label
    },
    postureColor () {
      if (!this.isSuccess) return ''
      return POSTURE_COLOR[this.data.posture] || ''
    },
    // --- Directional regime (M2) ---
    directionalLabel () {
      if (!this.isSuccess || !this.data.directional_regime) {
        return this.$t('dashboard.regime.posture.unknown')
      }
      const key = `dashboard.regime.directional.${this.data.directional_regime}`
      const label = this.$t(key)
      return label === key ? this.data.directional_regime : label
    },
    directionalColor () {
      if (!this.isSuccess) return ''
      return DIRECTIONAL_COLOR[this.data.directional_regime] || ''
    },
    // --- Volatility regime (M3) ---
    volLabel () {
      if (!this.isSuccess || !this.data.vol_regime) {
        return this.$t('dashboard.regime.posture.unknown')
      }
      const key = `dashboard.regime.vol.${this.data.vol_regime}`
      const label = this.$t(key)
      return label === key ? this.data.vol_regime : label
    },
    volColor () {
      if (!this.isSuccess) return ''
      return VOL_COLOR[this.data.vol_regime] || ''
    },
    // --- Entry gates (M6 / N1): green ALLOWED only when boolean === true ---
    swingGate () {
      return this.gateState(this.isSuccess ? this.data.swing_entries_allowed : undefined)
    },
    dayGate () {
      return this.gateState(this.isSuccess ? this.data.day_entries_allowed : undefined)
    },
    // --- Numeric metrics (display-only, em-dash when not success) ---
    confidenceText () {
      if (!this.isSuccess || this.data.confidence == null) return DASH
      const n = Number(this.data.confidence)
      if (!isFinite(n)) return DASH
      return `${(n * 100).toFixed(0)}%`
    },
    exposureCeilingText () {
      if (!this.isSuccess || this.data.exposure_ceiling_pct == null) return DASH
      const n = Number(this.data.exposure_ceiling_pct)
      if (!isFinite(n)) return DASH
      return `${n}%`
    },
    sizingMultiplierText () {
      if (!this.isSuccess || this.data.sizing_multiplier == null) return DASH
      const n = Number(this.data.sizing_multiplier)
      if (!isFinite(n)) return DASH
      return `× ${n.toFixed(2)}`
    },
    breadthText () {
      if (!this.isSuccess || this.data.breadth_score == null) return DASH
      const score = this.data.breadth_score
      const posture = this.data.breadth_posture
      return posture ? `${score} · ${posture}` : `${score}`
    },
    daysInRegimeLabel () {
      // Localized phrase with the count token stripped, e.g. "days in regime"
      return this.$t('dashboard.regime.daysInRegime', { count: '' }).trim()
    },
    daysInRegimeValue () {
      if (!this.isSuccess || this.data.days_in_current_regime == null) return DASH
      return String(this.data.days_in_current_regime)
    },
    // --- Override reasons (M11): known code → localized, unknown → raw code ---
    overrideReasonLabels () {
      const reasons = Array.isArray(this.data.override_reasons) ? this.data.override_reasons : []
      return reasons.map(code => {
        const key = `dashboard.regime.override.reason.${code}`
        const label = this.$t(key)
        return { code, label: label === key ? code : label }
      })
    }
  },
  mounted () {
    this.loadRegime()
  },
  methods: {
    // Fail-safe gate resolver: only a literal true is permissive (N1/N2)
    gateState (v) {
      if (v === true) return 'allowed'
      if (v === false) return 'blocked'
      return 'unknown'
    },
    gateColor (state) {
      if (state === 'allowed') return 'green'
      if (state === 'blocked') return 'red'
      return ''
    },
    gateLabel (state) {
      if (state === 'allowed') return this.$t('dashboard.regime.allowed')
      if (state === 'blocked') return this.$t('dashboard.regime.blocked')
      return this.$t('dashboard.regime.gateUnknown')
    },
    formatTime (timestamp) {
      if (!timestamp) return DASH
      const loc = (this.$i18n && this.$i18n.locale) ? this.$i18n.locale : 'zh-CN'
      return formatUserDateTime(timestamp, { locale: loc, fallback: DASH }) || DASH
    },
    async loadRegime () {
      this.loadingRegime = true
      try {
        const res = await getAccountRegimePosture()
        if (res && res.code === 1 && res.data) {
          this.data = res.data
          this.regimeState = 'success'
        } else {
          // code:0 / data:null — fresh account or degraded backend (state C)
          this.data = {}
          this.regimeState = 'unknown'
        }
      } catch (e) {
        // Background-load: swallow to console, never a blocking toast (N4)
        console.error('Failed to fetch regime posture:', e)
        this.data = {}
        this.regimeState = 'error'
      } finally {
        this.loadingRegime = false
      }
    }
  }
}
</script>

<style lang="less" scoped>
@bg-card-dark: #1c1c1c;
@border-dark: #2a2a2a;
@text-primary-dark: #f1f5f9;
@text-secondary-dark: #888888;

@bg-card-light: #ffffff;
@border-light: #e2e8f0;
@text-primary-light: #1e293b;
@text-secondary-light: #64748b;

@blue: #3b82f6;

.regime-card {
  background: @bg-card-light;
  border: 1px solid @border-light;
  border-radius: 16px;
  overflow: hidden;
  margin-bottom: 16px;

  .panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid @border-light;
  }

  .panel-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    color: @text-primary-light;

    .anticon { color: @blue; }
  }

  .regime-asof {
    font-size: 12px;
    color: @text-secondary-light;
  }

  .regime-body {
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .regime-override-alert,
  .regime-error-alert {
    .ant-tag { margin-top: 6px; margin-inline-end: 6px; }
  }

  .regime-unknown-hint {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: @text-secondary-light;

    .anticon { color: @blue; }
  }

  .regime-top {
    display: flex;
    flex-wrap: wrap;
    gap: 24px;
    justify-content: space-between;
  }

  .regime-posture-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .regime-block-label {
    font-size: 12px;
    color: @text-secondary-light;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .posture-chip {
    align-self: flex-start;
    font-size: 16px;
    font-weight: 700;
    padding: 4px 14px;
    line-height: 1.6;
  }

  .regime-confidence {
    font-size: 13px;
    color: @text-secondary-light;
  }

  .regime-tag-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
  }

  .regime-gates-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 180px;
  }

  .regime-gate-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .regime-gate-label {
    font-size: 13px;
    color: @text-primary-light;
  }

  .regime-metric-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 16px;
    padding-top: 16px;
    border-top: 1px solid @border-light;
  }

  .regime-metric {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .regime-metric-label {
    font-size: 12px;
    color: @text-secondary-light;
  }

  .regime-metric-value {
    font-size: 18px;
    font-weight: 600;
    color: @text-primary-light;
    font-variant-numeric: tabular-nums;
  }

  // Dark mode
  &.theme-dark {
    background: @bg-card-dark;
    border-color: @border-dark;

    .panel-header { border-color: @border-dark; }
    .panel-title { color: @text-primary-dark; }
    .regime-asof { color: @text-secondary-dark; }
    .regime-block-label { color: @text-secondary-dark; }
    .regime-confidence { color: @text-secondary-dark; }
    .regime-unknown-hint { color: @text-secondary-dark; }
    .regime-gate-label { color: @text-primary-dark; }
    .regime-metric-grid { border-color: @border-dark; }
    .regime-metric-label { color: @text-secondary-dark; }
    .regime-metric-value { color: @text-primary-dark; }
  }
}
</style>
