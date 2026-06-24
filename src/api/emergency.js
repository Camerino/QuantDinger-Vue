
import request from '@/utils/request'

// Emergency kill-switch API (V2 Rule #21).
// Mirrors src/api/dashboard.js. All calls return the { code, msg, data } envelope
// for 2xx; the response interceptor REJECTS 503/409/500 into .catch(err) with the
// parsed envelope at err.response.data and a human message at err.backendMessage.
const api = {
  status: '/api/dashboard/emergency',
  closeAll: '/api/dashboard/emergency/close-all',
  halt: '/api/dashboard/emergency/halt',
  resume: '/api/dashboard/emergency/resume'
}

export function getEmergencyStatus () {
  return request({
    url: api.status,
    method: 'get'
  })
}

// Server waits ~30s to confirm each close; the default 30s client timeout is too
// tight, so we override it here.
export function emergencyCloseAll () {
  return request({
    url: api.closeAll,
    method: 'post',
    timeout: 35000
  })
}

export function emergencyHalt () {
  return request({
    url: api.halt,
    method: 'post'
  })
}

// Can reject with HTTP 409 (fail-closed) — lands in .catch(err); the reason is at
// err.response.data.data.circuit_breaker_reason (and err.backendMessage).
export function emergencyResume () {
  return request({
    url: api.resume,
    method: 'post'
  })
}
