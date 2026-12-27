// Utilidades comuns: limite de requisições por servidor e leitura de JSON com novas tentativas.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Janela deslizante: no máximo `n` chamadas a cada `ms` milissegundos para cada servidor.
export class Limiter {
  constructor(windows) { this.windows = windows; this.calls = []; this.queue = Promise.resolve(); }
  wait() {
    this.queue = this.queue.then(async () => {
      for (;;) {
        const now = Date.now();
        let delay = 0;
        for (const [n, ms] of this.windows) {
          const recent = this.calls.filter((t) => now - t < ms);
          if (recent.length >= n) delay = Math.max(delay, ms - (now - recent[recent.length - n]) + 25);
        }
        if (!delay) { this.calls.push(now); this.calls = this.calls.filter((t) => now - t < 130000); return; }
        await sleep(delay);
      }
    });
    return this.queue;
  }
}

export async function getJson(url, { headers = {}, limiter, tries = 5 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (limiter) await limiter.wait();
    let r;
    try { r = await fetch(url, { headers }); } catch (e) { await sleep(2000 * (i + 1)); continue; }
    if (r.status === 429) { await sleep((Number(r.headers.get('retry-after')) || 10) * 1000); continue; }
    if (r.status >= 500) { await sleep(2000 * (i + 1)); continue; }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status} em ${url.replace(/api_key=[^&]+/, 'api_key=***')}`);
    return r.json();
  }
  throw new Error('Desisti depois de várias tentativas: ' + url.split('?')[0]);
}

// Contador: chave -> [partidas, vitórias]
export function bump(map, key, win, n = 1) {
  if (key == null || key === '') return;
  const v = map[key] || (map[key] = [0, 0]);
  v[0] += n; v[1] += win ? n : 0;
}
export function mergeCounts(dst, src) {
  for (const [k, [g, w]] of Object.entries(src || {})) { const v = dst[k] || (dst[k] = [0, 0]); v[0] += g; v[1] += w; }
  return dst;
}
// mais escolhido (desempate pela taxa de vitória)
export function top(map, minGames = 1, skip = []) {
  return Object.entries(map || {}).filter(([k, [g]]) => g >= minGames && !skip.includes(k))
    .sort((a, b) => b[1][0] - a[1][0] || b[1][1] / b[1][0] - a[1][1] / a[1][0]);
}
