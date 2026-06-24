//
//   import { useTradingSSE } from '@/services/sse/useTradingSSE'
//   const { positions, portfolio, equity, alerts, health, isConnected, connectionState } = useTradingSSE()
//
// V3-M-006 — Vue 2.7 (Composition API, plain JS) SSE client composable.
//
// This is the **read-only** live-data counterpart to the axios layer in
// `src/utils/request.js`. It subscribes to the backend's Server-Sent-Events
// trading stream (`GET /api/sse/stream?token=<jwt>`) and exposes reactive
// portfolio / risk / order / alert / health state so dashboards reflect live
// trading without polling.
//
// TRADING-SAFETY / read-only (UI_KNOWLEDGE §A, V2 rails):
//   - This composable MUST NOT be used to *submit* anything — EventSource is a
//     one-way stream. It only relays backend-computed values.
//   - It COMPUTES NO risk-bearing numbers. `drawdown_pct`, `high_water_mark`,
//     `cumulative_pnl`, sizing, etc. are relayed verbatim as received from the
//     backend (the executor is the single source of truth; a UI-computed risk
//     number diverging from the executor is exactly the rail forbidden by
//     UI_KNOWLEDGE §A / V2 rule #2/#10).
//   - It is the live source of truth for the drawdown tier (`equity.drawdown_pct`,
//     V2 #10 tiered-halt), execution-monitor alerts (`alerts`, V2 #9) and
//     bracket/health (`health.execution_monitor`). Consuming screens render
//     those; this file only relays them.
//
// AUTH: EventSource cannot set custom headers, so the JWT is passed ONLY in the
// query string (`?token=`). The token is read from the SAME source the axios
// layer uses — `storage.get(ACCESS_TOKEN)` (the `store` lib). The token is
// NEVER logged.
//
// SINGLETON: the backend caps concurrent SSE connections at 6 (a 7th → HTTP
// 503). To avoid blowing that cap with multiple panels in one tab, there is ONE
// module-level EventSource per tab; every `useTradingSSE()` call shares it and
// ref-counts consumers. The underlying stream is opened on the first consumer
// and closed only when the last consumer unmounts.

import { ref, reactive, computed, onBeforeUnmount } from 'vue'
import storage from 'store'
import { ACCESS_TOKEN } from '@/store/mutation-types'

// ---------------------------------------------------------------------------
// Module-level singleton state (shared across all consumers in this tab)
// ---------------------------------------------------------------------------

const SSE_URL = '/api/sse/stream'

// Exponential backoff: 1 → 2 → 4 → 8 → 16 s, capped at 30 s. Reset to 1 s on a
// successful (re)connect.
const BACKOFF_BASE_MS = 1000
const BACKOFF_MAX_MS = 30000
// After this many *immediate* failures (open never reached OPEN), treat the
// stream as capped / unauthenticated and stop hammering the floor delay.
const CAP_FAILURE_THRESHOLD = 5

// The six REAL backend event types (from app/services/sse_publisher.py).
const EVENT_TYPES = ['positions', 'portfolio', 'orders', 'equity_curve', 'alerts', 'health']

// Reactive state — full snapshots (payloads are snapshots, not deltas, so a
// dropped intermediate event self-heals on the next).
const positions = ref([])
const orders = ref([])
const alerts = ref([])
const portfolio = reactive({
  equity: null,
  buying_power: null,
  cash: null,
  portfolio_value: null,
  timestamp: null
})
// `equity` holds the `equity_curve` event (NOTE: backend event is
// `equity_curve`, not `equity`). This is the low-latency drawdown channel.
const equity = reactive({
  cumulative_pnl: null,
  drawdown_pct: null,
  high_water_mark: null,
  equity: null,
  timestamp: null
})
const health = reactive({
  subscriber_count: null,
  dropped_count: null,
  poll_count: null,
  timestamp: null,
  execution_monitor: null
})

// 'connecting' | 'open' | 'reconnecting' | 'closed' | 'capped'
const connectionState = ref('closed')
const lastEventAt = ref(null)
const lastError = ref(null)

// Singleton plumbing
let source = null // the one EventSource
let refCount = 0
let reconnectTimer = null
let backoffMs = BACKOFF_BASE_MS
let consecutiveImmediateFailures = 0
// Map of eventType -> listener fn, so we can removeEventListener on teardown.
const listeners = {}

// `isConnected` is a module-level computed mirroring EventSource.readyState.
// We track readyState via `connectionState` (EventSource.OPEN === 1).
const isConnected = computed(() => connectionState.value === 'open')

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

function _resetState () {
  positions.value = []
  orders.value = []
  alerts.value = []
  Object.assign(portfolio, { equity: null, buying_power: null, cash: null, portfolio_value: null, timestamp: null })
  Object.assign(equity, { cumulative_pnl: null, drawdown_pct: null, high_water_mark: null, equity: null, timestamp: null })
  Object.assign(health, { subscriber_count: null, dropped_count: null, poll_count: null, timestamp: null, execution_monitor: null })
  lastEventAt.value = null
}

function _applyEvent (type, payload) {
  // Each payload is a FULL snapshot replace (MUST3 / backpressure edge case).
  switch (type) {
    case 'positions':
      positions.value = Array.isArray(payload && payload.positions) ? payload.positions : []
      break
    case 'orders':
      orders.value = Array.isArray(payload && payload.orders) ? payload.orders : []
      break
    case 'alerts':
      alerts.value = Array.isArray(payload && payload.alerts) ? payload.alerts : []
      break
    case 'portfolio':
      Object.assign(portfolio, payload || {})
      break
    case 'equity_curve':
      // No debounce/throttle: drawdown must flow through with sub-second latency
      // from receipt to reactive update (MUST7).
      Object.assign(equity, payload || {})
      break
    case 'health':
      Object.assign(health, payload || {})
      break
    default:
      break
  }
}

// ---------------------------------------------------------------------------
// Backoff / reconnect
// ---------------------------------------------------------------------------

function _clearReconnectTimer () {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function _scheduleReconnect () {
  // Guarded: only ever one pending reconnect timer, and never a parallel
  // EventSource (MUST5 / MUST NOT 2).
  if (reconnectTimer !== null) return
  if (refCount <= 0) return

  // If the stream keeps failing *immediately* (never reaches OPEN), assume the
  // server connection cap (503) or an auth failure (401). Surface a distinct,
  // non-spinning state and lengthen backoff instead of hammering (MUST6).
  if (consecutiveImmediateFailures >= CAP_FAILURE_THRESHOLD) {
    connectionState.value = 'capped'
  } else {
    connectionState.value = 'reconnecting'
  }

  const delay = backoffMs
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    _openSource()
  }, delay)

  // Advance backoff for the *next* attempt (1 → 2 → 4 → 8 → 16, capped 30s).
  backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS)
}

// ---------------------------------------------------------------------------
// EventSource lifecycle
// ---------------------------------------------------------------------------

function _teardownSource () {
  if (source) {
    for (const type of EVENT_TYPES) {
      if (listeners[type]) {
        try { source.removeEventListener(type, listeners[type]) } catch (e) { /* noop */ }
      }
    }
    try { source.onopen = null } catch (e) { /* noop */ }
    try { source.onerror = null } catch (e) { /* noop */ }
    try { source.close() } catch (e) { /* noop */ }
    source = null
  }
}

function _openSource () {
  // Never spawn a parallel EventSource — close any existing one first
  // (MUST NOT 2). We do NOT clear state here: a reconnect should keep the last
  // snapshot until fresh data arrives.
  _teardownSource()

  const token = getToken()
  if (!token) {
    // No token (logged out / expired): do not open, surface re-auth state.
    // NEVER log the token value (we never had one here anyway).
    lastError.value = 'no_token'
    connectionState.value = 'capped'
    return
  }

  connectionState.value = connectionState.value === 'reconnecting' || connectionState.value === 'capped'
    ? connectionState.value
    : 'connecting'

  // JWT ONLY in the query string for this endpoint (EventSource can't set
  // headers). NEVER log `token` (MUST NOT 3).
  const url = SSE_URL + '?token=' + encodeURIComponent(token)
  let es
  try {
    es = new EventSource(url)
  } catch (e) {
    lastError.value = 'eventsource_construct_failed'
    consecutiveImmediateFailures += 1
    _scheduleReconnect()
    return
  }
  source = es

  es.onopen = () => {
    connectionState.value = 'open'
    lastError.value = null
    // Successful (re)connect: reset backoff to the floor (MUST5) and clear the
    // immediate-failure cap counter (MUST6).
    backoffMs = BACKOFF_BASE_MS
    consecutiveImmediateFailures = 0
  }

  es.onerror = () => {
    // EventSource doesn't expose the HTTP status. If we never reached OPEN, this
    // is an immediate failure (likely 503 cap or 401 auth) — count it so we can
    // back off / cap instead of busy-reconnecting (MUST6).
    if (connectionState.value !== 'open') {
      consecutiveImmediateFailures += 1
    }
    // Tear down the failed source before scheduling a fresh one (no parallel
    // EventSources, MUST5 / MUST NOT 2).
    _teardownSource()
    if (refCount > 0) {
      _scheduleReconnect()
    } else {
      connectionState.value = 'closed'
    }
  }

  // One addEventListener per real event type; JSON.parse into matching state.
  for (const type of EVENT_TYPES) {
    const handler = (e) => {
      lastEventAt.value = Date.now()
      let payload = null
      try {
        payload = JSON.parse(e.data)
      } catch (err) {
        // Malformed frame — skip; snapshots self-heal on the next event.
        return
      }
      _applyEvent(type, payload)
    }
    listeners[type] = handler
    es.addEventListener(type, handler)
  }
}

// ---------------------------------------------------------------------------
// Token retrieval — SAME source/normalization as request.js getToken()
// ---------------------------------------------------------------------------

function getToken () {
  let token = storage.get(ACCESS_TOKEN)
  if (!token) return null
  if (typeof token !== 'string') {
    if (token && typeof token === 'object') {
      token = token.token || token.value || null
    } else {
      token = null
    }
  }
  return (typeof token === 'string' && token.length > 0) ? token : null
}

// ---------------------------------------------------------------------------
// Public connect / close (ref-counted singleton)
// ---------------------------------------------------------------------------

function _connect () {
  refCount += 1
  // Open the underlying stream only on the FIRST consumer; later consumers
  // share it (singleton, MUST2).
  if (refCount === 1) {
    backoffMs = BACKOFF_BASE_MS
    consecutiveImmediateFailures = 0
    _openSource()
  }
}

/**
 * Fully close the stream and clear all state. Used on the last consumer
 * unmounting, and on logout / 401 / auth change to avoid leaking a prior user's
 * positions across sessions (MUST NOT 5).
 */
function _hardClose () {
  _clearReconnectTimer()
  _teardownSource()
  backoffMs = BACKOFF_BASE_MS
  consecutiveImmediateFailures = 0
  connectionState.value = 'closed'
  _resetState()
}

/**
 * Decrement the consumer ref-count. Only when the LAST consumer goes away do we
 * actually close the EventSource + clear the reconnect timer (MUST8).
 */
function _release () {
  if (refCount > 0) refCount -= 1
  if (refCount <= 0) {
    refCount = 0
    _hardClose()
  }
}

// ---------------------------------------------------------------------------
// Composable
// ---------------------------------------------------------------------------

/**
 * useTradingSSE — read-only live trading event stream.
 *
 * Returns a flat object of reactive refs + methods (mirrors the shape of
 * `src/services/pyodide/usePyodide.js`). All consumers in a tab share ONE
 * underlying EventSource (singleton, ref-counted); the stream opens on the first
 * consumer and closes when the last unmounts.
 *
 * Drawdown-alert latency: an `equity_curve` event flows into `equity.drawdown_pct`
 * immediately on receipt (no debounce/throttle) so a tiered-halt breach renders
 * with sub-second latency from receipt to reactive update.
 *
 * @returns {{
 *   positions: import('vue').Ref<Array>,
 *   orders: import('vue').Ref<Array>,
 *   alerts: import('vue').Ref<Array>,
 *   portfolio: object,
 *   equity: object,
 *   health: object,
 *   isConnected: import('vue').ComputedRef<boolean>,
 *   connectionState: import('vue').Ref<string>,
 *   lastEventAt: import('vue').Ref<?number>,
 *   lastError: import('vue').Ref<?string>,
 *   close: () => void,
 *   reconnect: () => void
 * }}
 */
export function useTradingSSE () {
  let active = true

  _connect()

  /**
   * Explicit close for this consumer (decrements the singleton ref-count;
   * closes the underlying stream only if this was the last consumer). Safe to
   * call multiple times.
   */
  const close = () => {
    if (!active) return
    active = false
    _release()
  }

  /**
   * Force a full close + clear of the shared stream/state (e.g. on logout / 401
   * / auth change) so no stale cross-user state survives (MUST NOT 5). This
   * tears down regardless of ref-count; consumers will re-open on their next
   * mount.
   */
  const reconnect = () => {
    _clearReconnectTimer()
    _teardownSource()
    backoffMs = BACKOFF_BASE_MS
    consecutiveImmediateFailures = 0
    if (refCount > 0) {
      _openSource()
    }
  }

  // Lifecycle cleanup — mirror usePyodide.js's onBeforeUnmount(unsubscribe).
  onBeforeUnmount(() => {
    close()
  })

  return {
    // reactive state
    positions,
    orders,
    alerts,
    portfolio,
    equity,
    health,
    // connection state
    isConnected,
    connectionState,
    lastEventAt,
    lastError,
    // methods
    close,
    reconnect
  }
}

// Exported for logout flows that need to wipe the shared stream + state without
// holding a composable instance (MUST NOT 5).
export function closeTradingSSE () {
  refCount = 0
  _hardClose()
}

export default useTradingSSE
