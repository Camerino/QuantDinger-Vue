<template>
  <a-tooltip :title="tooltip" :overlay-style="tooltip ? {} : { display: 'none' }">
    <a-alert
      :type="alertType"
      banner
      show-icon
      class="trading-mode-banner"
      :class="'trading-mode-banner--' + bannerKind"
      :message="label"
      :description="description"
    />
  </a-tooltip>
</template>

<script>
import { getAccountTradingMode } from '@/api/strategy'

const POLL_INTERVAL_MS = 60000

export default {
  name: 'TradingModeBanner',
  data () {
    return {
      mode: null,
      isLive: null,
      paper: null,
      baseUrl: '',
      source: '',
      lastCode: null,
      loaded: false,
      _inFlight: false,
      _timer: null
    }
  },
  computed: {
    // ★ Never-false-safe gate (TS1): calm paper ONLY on the confirmed-paper triple.
    bannerKind () {
      if (
        this.loaded &&
        this.lastCode === 1 &&
        this.mode === 'paper' &&
        this.isLive === false &&
        this.paper === true
      ) {
        return 'paper'
      }
      if (
        this.loaded &&
        this.lastCode === 1 &&
        (this.mode === 'live' || this.isLive === true)
      ) {
        return 'live'
      }
      // Everything else (loading, unknown, error, code!==1, malformed/partial
      // data, mode:'paper' with is_live:true) defaults to caution — never calm.
      return 'caution'
    },
    alertType () {
      return { live: 'error', paper: 'info', caution: 'warning' }[this.bannerKind]
    },
    label () {
      if (this.bannerKind === 'live') return this.$t('tradingMode.live.label')
      if (this.bannerKind === 'paper') return this.$t('tradingMode.paper.label')
      // caution: loading window uses its own copy, otherwise unknown/treat-as-live
      if (!this.loaded) return this.$t('tradingMode.loading')
      return this.$t('tradingMode.unknown.label')
    },
    detail () {
      if (this.bannerKind === 'live') return this.$t('tradingMode.live.detail')
      if (this.bannerKind === 'paper') return this.$t('tradingMode.paper.detail')
      return this.$t('tradingMode.unknown.detail')
    },
    // No description during the pre-first-result loading window (message only).
    description () {
      if (this.bannerKind === 'caution' && !this.loaded) return null
      return this.detail
    },
    tooltip () {
      if (!this.baseUrl) return ''
      return this.$t('tradingMode.endpointTooltip', { host: this.baseUrl, source: this.source })
    }
  },
  mounted () {
    this.fetch()
    this._timer = setInterval(this.fetch, POLL_INTERVAL_MS)
  },
  beforeDestroy () {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  },
  methods: {
    async fetch () {
      if (this._inFlight) return
      this._inFlight = true
      try {
        const res = await getAccountTradingMode()
        const data = res && res.data
        if (res && res.code === 1 && data && typeof data === 'object') {
          this.lastCode = res.code
          this.mode = data.mode
          this.isLive = data.is_live
          this.paper = data.paper
          this.baseUrl = data.base_url || ''
          this.source = data.source || ''
        } else {
          // Non-1 code or malformed/missing data → caution.
          this.resetToCaution()
        }
      } catch (err) {
        // Error isolation (M8/MN4): never $message/throw into the shell; degrade to caution.
        // eslint-disable-next-line no-console
        console.error('TradingModeBanner: failed to load trading mode', err)
        this.resetToCaution()
      } finally {
        this.loaded = true
        this._inFlight = false
      }
    },
    // Drive the cautious state without ever satisfying the confirmed-paper triple.
    resetToCaution () {
      this.lastCode = null
      this.mode = 'unknown'
      this.isLive = true
      this.paper = false
      this.baseUrl = ''
      this.source = ''
    }
  }
}
</script>

<style lang="less" scoped>
@import '~ant-design-vue/es/style/themes/default.less';

// LIVE loudness enhancement (trading-safety): solid high-contrast red, bold uppercase.
.trading-mode-banner--live /deep/ .ant-alert {
  background: @red-6;
  border: 0;
}
.trading-mode-banner--live /deep/ .ant-alert-message,
.trading-mode-banner--live /deep/ .ant-alert-description,
.trading-mode-banner--live /deep/ .ant-alert-icon {
  color: #fff;
}
.trading-mode-banner--live /deep/ .ant-alert-message {
  font-weight: 700;
  letter-spacing: .04em;
  text-transform: uppercase;
}
</style>

<style lang="less">
@import '~ant-design-vue/es/style/themes/default.less';

// Dark-mode overrides (M10). Non-scoped + namespaced so the body.dark/.realdark
// ancestor selector is reachable (conventions §5 exception for body-level theme rules).
// LIVE: solid red is high-contrast on #141414 in both themes — pin it to be safe.
body.dark .trading-mode-banner--live .ant-alert,
body.realdark .trading-mode-banner--live .ant-alert {
  background: @red-6;
  border: 0;
}
body.dark .trading-mode-banner--live .ant-alert-message,
body.dark .trading-mode-banner--live .ant-alert-description,
body.dark .trading-mode-banner--live .ant-alert-icon,
body.realdark .trading-mode-banner--live .ant-alert-message,
body.realdark .trading-mode-banner--live .ant-alert-description,
body.realdark .trading-mode-banner--live .ant-alert-icon {
  color: #fff;
}

// CAUTION (warning): no existing dark override in global.less — add explicit
// amber-on-dark using the standard palette so it stays legible on #141414.
body.dark .trading-mode-banner--caution .ant-alert,
body.realdark .trading-mode-banner--caution .ant-alert {
  background: #141414;
  border-color: @gold-6;
}
body.dark .trading-mode-banner--caution .ant-alert-message,
body.dark .trading-mode-banner--caution .ant-alert-description,
body.dark .trading-mode-banner--caution .ant-alert-icon,
body.realdark .trading-mode-banner--caution .ant-alert-message,
body.realdark .trading-mode-banner--caution .ant-alert-description,
body.realdark .trading-mode-banner--caution .ant-alert-icon {
  color: @gold-6;
}
</style>
