import './webpackShim.js';
import { createFromFetch, encodeReply } from 'react-server-dom-webpack/client.browser';

export async function callServer(id, args) {
  const body = await encodeReply(args);
  const headers = { 'rsc-action': id };
  if (typeof body === 'string') {
    headers['Content-Type'] = 'text/plain;charset=UTF-8';
  }
  const res = await createFromFetch(
    fetch('/rsc', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body,
    }),
    { callServer }
  );
  if (!res?.ok) {
    throw new Error(res?.error || 'Server action failed');
  }
  return res.result;
}

export async function fetchRsc(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  return await createFromFetch(
    fetch(`/rsc?${qs.toString()}`, { credentials: 'same-origin' }),
    { callServer }
  );
}
