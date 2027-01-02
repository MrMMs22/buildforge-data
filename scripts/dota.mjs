// Dota 2: itens que os profissionais estão comprando agora, pela API pública do OpenDota (sem chave).
// Gera data/dota.json com uma build "Profissionais" por herói, no formato das builds do app.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.opendota.com/api/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(p, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(API + p, { headers: { 'user-agent': 'buildforge-data' } });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) { await sleep(5000 * (i + 1)); continue; }
    throw new Error(`${p}: HTTP ${r.status}`);
  }
  throw new Error(`${p}: sem resposta`);
}

const BOOTS = new Set(['boots', 'power_treads', 'phase_boots', 'arcane_boots', 'tranquil_boots', 'travel_boots', 'travel_boots_2', 'guardian_greaves', 'boots_of_bearing']);
const SKIP = new Set(['tpscroll', 'ward_observer', 'ward_sentry', 'smoke_of_deceit', 'dust', 'tome_of_knowledge', 'clarity', 'flask', 'enchanted_mango', 'blood_grenade', 'aegis', 'cheese', 'refresher_shard']);

function top(obj, byId, n, { keep = () => true } = {}) {
  return Object.entries(obj || {}).map(([id, c]) => [byId[id], c]).filter(([k]) => k && keep(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

async function main() {
  const root = process.cwd();
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  const items = await get('constants/items');
  const heroesC = await get('constants/heroes');
  const stats = await get('heroStats');
  const byId = {}; const cost = {};
  for (const [k, v] of Object.entries(items)) { if (v?.id != null) { byId[v.id] = k; cost[k] = v.cost || 0; } }
  const real = (k) => !k.startsWith('recipe_') && cost[k] > 0;
  // itens que se compram prontos e contam como item final mesmo sem receita
  const SOLO = new Set(['blink', 'aghanims_shard', 'gem', 'rapier', 'moon_shard']);
  const isFinal = (k) => SOLO.has(k) || (Array.isArray(items[k]?.components) && items[k].components.length > 0);
  // tira o que já é peça de outro item da mesma lista (Yasha quando tem Manta)
  const noParts = (list) => list.filter((k) => !list.some((o) => o !== k && (items[o]?.components || []).includes(k)));
  const st = Object.fromEntries(stats.map((s) => [s.id, s]));
  const heroes = {};
  const counters = {};
  const nameOf = Object.fromEntries(Object.values(heroesC).map((x) => [x.id, x.name.replace('npc_dota_hero_', '')]));
  let ok = 0;
  for (const h of Object.values(heroesC)) {
    const id = h.name.replace('npc_dota_hero_', '');
    let pop;
    try { pop = await get(`heroes/${h.id}/itemPopularity`); } catch (e) { console.log(`${id}: ${e.message}`); continue; }
    await sleep(1100);
    // contra quem vai bem ou mal: vitórias contra cada herói nas partidas profissionais (só com 10 partidas ou mais)
    try {
      const mu = (await get(`heroes/${h.id}/matchups`)).filter((m) => m.games_played >= 10 && nameOf[m.hero_id])
        .map((m) => ({ id: nameOf[m.hero_id], wr: Math.round((m.wins / m.games_played) * 1000) / 1000, n: m.games_played }));
      const good = mu.filter((m) => m.wr > 0.55).sort((a, b) => b.wr - a.wr).slice(0, 6);
      const bad = mu.filter((m) => m.wr < 0.45).sort((a, b) => a.wr - b.wr).slice(0, 6);
      if (good.length || bad.length) counters[id] = { good, bad };
    } catch (e) { console.log(`${id} confrontos: ${e.message}`); }
    await sleep(1100);
    const start = top(pop.start_game_items, byId, 6, { keep: (k) => cost[k] > 0 && !k.startsWith('recipe_') });
    const early = top(pop.early_game_items, byId, 5, { keep: (k) => real(k) && !SKIP.has(k) });
    const used = new Set(early);
    const mid = noParts(top(pop.mid_game_items, byId, 12, { keep: (k) => real(k) && !SKIP.has(k) && !used.has(k) && isFinal(k) })).slice(0, 5);
    mid.forEach((k) => used.add(k));
    const late = noParts(top(pop.late_game_items, byId, 12, { keep: (k) => real(k) && !SKIP.has(k) && !used.has(k) && isFinal(k) })).slice(0, 4);
    const core = [];
    for (const k of noParts([...mid, ...late])) {
      if (BOOTS.has(k) && core.some((x) => BOOTS.has(x))) continue;
      if (cost[k] >= 1000 && core.length < 6) core.push(k);
    }
    if (!core.length) continue;
    const s = st[h.id] || {};
    const games = s.pro_pick || 0;
    heroes[id] = [{
      mode: 'Atualizada todo dia', title: 'Profissionais',
      source: 'OpenDota · partidas profissionais recentes',
      stats: games ? { games, wr: s.pro_win / games } : {},
      when: games ? `Itens mais comprados por ${h.localized_name} nas partidas profissionais recentes (${games} partidas no patch).` : `Itens mais comprados por ${h.localized_name} nas partidas profissionais recentes.`,
      tiers: {}, items: core,
      phases: [
        { title: 'Início', note: 'Compra inicial mais comum.', items: start },
        { title: 'Começo do jogo', items: early },
        { title: 'Meio do jogo', items: mid },
        { title: 'Final do jogo', items: late },
      ].filter((p) => p.items.length),
      situational: [],
    }];
    ok++;
  }
  console.log(`Dota 2: ${ok} heróis com build dos profissionais`);
  if (ok < 50) { console.log('Poucos heróis: mantendo o arquivo de ontem.'); return; }
  fs.writeFileSync(path.join(root, 'data', 'dota.json'), JSON.stringify({
    updated: new Date().toISOString(), source: 'OpenDota · partidas profissionais recentes', heroes,
    counters, countersSource: 'partidas profissionais recentes (OpenDota, só confrontos com 10 partidas ou mais)',
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
