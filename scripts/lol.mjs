// League of Legends: builds do dia calculadas a partir de partidas de Mestre+ e de ARAM,
// usando só a API oficial da Riot (chave em RIOT_API_KEY) e o Data Dragon.
//
// Cada execução junta as partidas novas num arquivo do dia (raw/lol/<patch>/<data>.json)
// e recalcula data/lol.json somando os últimos dias do patch atual.
import fs from 'node:fs';
import path from 'node:path';
import { Limiter, getJson, bump, mergeCounts, top, sleep } from './lib.mjs';

const DD = 'https://ddragon.leagueoflegends.com';
const ROLE_PT = { TOP: 'Topo', JUNGLE: 'Selva', MIDDLE: 'Meio', BOTTOM: 'Atirador', UTILITY: 'Suporte', ARAM: 'ARAM' };
const SKILL = ['', 'Q', 'W', 'E', 'R'];

// ---------- Data Dragon: classificação de itens, campeões e feitiços ----------
export function itemSets(itemJson) {
  const boots = new Set(), legend = new Set(), starter = new Set();
  for (const [id, it] of Object.entries(itemJson.data)) {
    const maps = it.maps || {};
    if (!(maps['11'] || maps['12'])) continue;
    if (it.gold?.purchasable === false || it.requiredChampion || it.requiredAlly) continue;
    const tags = it.tags || [];
    const into = (it.into || []).length;
    if (tags.includes('Boots') && (it.from || []).length && !into) boots.add(Number(id));
    else if (!into && (it.from || []).length && (it.gold?.total || 0) >= 2000 && !tags.includes('Consumable') && !tags.includes('Trinket')) legend.add(Number(id));
    else if (!(it.from || []).length && (it.gold?.total || 0) <= 500) starter.add(Number(id));
  }
  return { boots, legend, starter };
}

// ---------- Extração de uma partida ----------
// Devolve uma linha por jogador: campeão, rota, vitória, feitiços, runas, itens em ordem e ordem de habilidades.
export function extract(match, timeline, dd) {
  const info = match.info;
  const aram = info.queueId === 450;
  const rows = [];
  const buys = {}, skills = {};
  for (const fr of timeline?.info?.frames || []) {
    for (const ev of fr.events || []) {
      const p = ev.participantId;
      if (ev.type === 'ITEM_PURCHASED') (buys[p] ||= []).push([ev.itemId, ev.timestamp]);
      else if (ev.type === 'ITEM_UNDO' && buys[p]) {
        const i = buys[p].map((b) => b[0]).lastIndexOf(ev.beforeId);
        if (i >= 0) buys[p].splice(i, 1);
      } else if (ev.type === 'SKILL_LEVEL_UP' && ev.levelUpType === 'NORMAL') (skills[p] ||= []).push(ev.skillSlot);
    }
  }
  for (const pt of info.participants) {
    const champ = dd.champById[pt.championId];
    if (!champ) continue;
    const role = aram ? 'ARAM' : pt.teamPosition;
    if (!role) continue;
    const spells = [dd.spellByKey[pt.summoner1Id], dd.spellByKey[pt.summoner2Id]].filter(Boolean).sort();
    const st = pt.perks?.styles || [];
    const runes = [...(st[0]?.selections || []).map((s) => s.perk), ...(st[1]?.selections || []).map((s) => s.perk)];
    const shards = pt.perks?.statPerks ? [pt.perks.statPerks.offense, pt.perks.statPerks.flex, pt.perks.statPerks.defense] : [];
    const b = buys[pt.participantId] || [];
    const start = b.filter(([id, t]) => t < 60000 && dd.items.starter.has(id)).map(([id]) => id);
    const boots = b.find(([id]) => dd.items.boots.has(id))?.[0] || null;
    const done = [];
    for (const [id] of b) if (dd.items.legend.has(id) && !done.includes(id)) done.push(id);
    // ordem de habilidades: qual habilidade básica chega primeiro ao nível máximo
    const lv = { 1: 0, 2: 0, 3: 0 }, maxed = [];
    for (const s of skills[pt.participantId] || []) {
      if (s === 4) continue;
      lv[s]++;
      if (lv[s] === 5 && !maxed.includes(s)) maxed.push(s);
    }
    for (const s of [1, 2, 3].sort((a, c) => lv[c] - lv[a])) if (!maxed.includes(s)) maxed.push(s);
    const first3 = (skills[pt.participantId] || []).slice(0, 3).map((s) => SKILL[s]).join(' ');
    rows.push({
      champ, role, win: pt.win, spells: spells.join(','), runes: runes.length === 6 ? runes.join(',') : '',
      shards: shards.join(','), start: start.sort((x, y) => x - y).join(','), boots,
      core: done.length >= 3 ? done.slice(0, 3).join(',') : '', late: done.slice(3, 6), all: done,
      max: timeline ? maxed.map((s) => SKILL[s]).join(' > ') : '', first3,
    });
  }
  return rows;
}

// ---------- Contagens por campeão e rota ----------
function emptyAgg() { return { games: 0, wins: 0, spells: {}, runes: {}, shards: {}, start: {}, boots: {}, core: {}, late: {}, items: {}, max: {}, first3: {} }; }
export function addRows(agg, rows) {
  for (const r of rows) {
    const c = (agg.champs[r.champ] ||= {});
    const a = (c[r.role] ||= emptyAgg());
    a.games++; if (r.win) a.wins++;
    bump(a.spells, r.spells, r.win); bump(a.runes, r.runes, r.win); bump(a.shards, r.shards, r.win);
    bump(a.start, r.start, r.win); bump(a.boots, r.boots, r.win); bump(a.core, r.core, r.win);
    bump(a.max, r.max, r.win); bump(a.first3, r.first3, r.win);
    for (const id of r.late) bump(a.late, id, r.win);
    for (const id of r.all) bump(a.items, id, r.win);
  }
}
export function mergeAgg(dst, src) {
  dst.matches = (dst.matches || 0) + (src.matches || 0);
  dst.aram = (dst.aram || 0) + (src.aram || 0);
  dst.champs ||= {};
  for (const [ch, roles] of Object.entries(src.champs || {})) {
    for (const [role, a] of Object.entries(roles)) {
      const d = ((dst.champs[ch] ||= {})[role] ||= emptyAgg());
      d.games += a.games; d.wins += a.wins;
      for (const k of ['spells', 'runes', 'shards', 'start', 'boots', 'core', 'late', 'items', 'max', 'first3']) mergeCounts(d[k], a[k]);
    }
  }
  return dst;
}

// ---------- Builds finais ----------
const ids = (s) => (s ? String(s).split(',').map(Number) : []);
const wr = ([g, w]) => (g ? w / g : null);

function buildFrom(a, champName, role, core, mode, totalMatches) {
  const coreCount = a.core[core];
  const coreIds = ids(core);
  const boots = top(a.boots)[0]?.[0];
  const start = top(a.start)[0]?.[0];
  const late = top(a.late, Math.max(3, a.games * 0.05)).map(([k]) => Number(k)).filter((x) => !coreIds.includes(x)).slice(0, 3);
  const situ = top(a.items, Math.max(3, a.games * 0.04)).map(([k]) => Number(k))
    .filter((x) => !coreIds.includes(x) && !late.includes(x)).slice(0, 6);
  const max = top(a.max)[0]?.[0] || '';
  const first3 = top(a.first3)[0]?.[0] || '';
  const items = [...new Set([...ids(start), ...(boots ? [Number(boots)] : []), ...coreIds, ...late])];
  const where = role === 'ARAM' ? 'no ARAM' : `jogando de ${ROLE_PT[role]}`;
  const pctCore = Math.round((coreCount[0] / a.games) * 100);
  const notes = [
    `Núcleo de itens usado em ${pctCore}% das partidas de ${champName} ${where}.`,
    first3 ? `Primeiros níveis: ${first3.split(' ').join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  return {
    mode, title: role === 'ARAM' ? 'ARAM' : ROLE_PT[role], role,
    order: max, spells: (top(a.spells)[0]?.[0] || '').split(',').filter(Boolean),
    runes: ids(top(a.runes)[0]?.[0]), shards: ids(top(a.shards)[0]?.[0]),
    items, situational: situ, notes,
    stats: {
      games: coreCount[0], wr: wr(coreCount),
      pr: totalMatches ? a.games / totalMatches : null, prLabel: role === 'ARAM' ? 'escolha no ARAM' : 'escolha',
    },
  };
}

export function finalBuilds(agg, champNames, { minGames = 20 } = {}) {
  const heroes = {};
  for (const [ch, roles] of Object.entries(agg.champs || {})) {
    const out = [];
    const ranked = Object.entries(roles).filter(([r]) => r !== 'ARAM').sort((x, y) => y[1].games - x[1].games);
    const total = ranked.reduce((s, [, a]) => s + a.games, 0);
    ranked.forEach(([role, a], i) => {
      if (a.games < minGames || (i > 0 && a.games < total * 0.15) || i > 1) return;
      const cores = top(a.core, Math.max(5, a.games * 0.05));
      if (!cores.length) return;
      out.push(buildFrom(a, champNames[ch] || ch, role, cores[0][0], i === 0 ? 'Recomendada' : 'Outra rota', agg.matches));
      if (i === 0 && cores[1] && cores[1][1][0] >= a.games * 0.12) {
        out.push({ ...buildFrom(a, champNames[ch] || ch, role, cores[1][0], 'Alternativa', agg.matches), title: ROLE_PT[role] + ' · outro núcleo' });
      }
    });
    const ar = roles.ARAM;
    if (ar && ar.games >= Math.max(10, minGames / 2)) {
      const cores = top(ar.core, 3);
      if (cores.length) out.push(buildFrom(ar, champNames[ch] || ch, 'ARAM', cores[0][0], 'ARAM', agg.aram));
    }
    if (out.length) heroes[ch] = out;
  }
  return heroes;
}

// ---------- Coleta ----------
async function collect(platform, region, key, dd, patch, deadline, targets, log) {
  const plat = new Limiter([[18, 1000], [95, 120000]]);
  const reg = new Limiter([[18, 1000], [95, 120000]]);
  const H = { headers: { 'X-Riot-Token': key } };
  const P = (p) => `https://${platform}.api.riotgames.com${p}`;
  const R = (p) => `https://${region}.api.riotgames.com${p}`;
  const players = [];
  for (const tier of ['challengerleagues', 'grandmasterleagues', 'masterleagues']) {
    const l = await getJson(P(`/lol/league/v4/${tier}/by-queue/RANKED_SOLO_5x5`), { ...H, limiter: plat });
    for (const e of (l?.entries || []).sort((x, y) => y.leaguePoints - x.leaguePoints)) if (e.puuid) players.push(e.puuid);
    if (players.length >= targets.players) break;
  }
  log(`${platform}: ${players.length} jogadores de Mestre+`);
  const agg = { matches: 0, aram: 0, champs: {} };
  const seen = new Set();
  const since = Math.floor(Date.now() / 1000) - 3 * 86400;
  async function run(queue, want, perPlayer) {
    let got = 0;
    for (const pu of players.slice(0, targets.players)) {
      if (got >= want || Date.now() > deadline) break;
      const list = await getJson(R(`/lol/match/v5/matches/by-puuid/${pu}/ids?queue=${queue}&startTime=${since}&count=${perPlayer}`), { ...H, limiter: reg }) || [];
      for (const id of list) {
        if (got >= want || Date.now() > deadline) break;
        if (seen.has(id) || targets.done.has(id)) continue;
        seen.add(id);
        const m = await getJson(R(`/lol/match/v5/matches/${id}`), { ...H, limiter: reg });
        if (!m?.info || !String(m.info.gameVersion).startsWith(patch + '.')) continue;
        if (m.info.gameDuration < (queue === 450 ? 480 : 900)) continue;
        const tl = await getJson(R(`/lol/match/v5/matches/${id}/timeline`), { ...H, limiter: reg });
        addRows(agg, extract(m, tl, dd));
        if (queue === 450) agg.aram++; else agg.matches++;
        targets.newIds.push(id);
        got++;
      }
    }
    return got;
  }
  const ranked = await run(420, targets.ranked, 20);
  const aram = await run(450, targets.aram, 10);
  log(`${platform}: ${ranked} ranqueadas e ${aram} de ARAM no patch ${patch}`);
  return agg;
}

async function main() {
  const key = process.env.RIOT_API_KEY;
  if (!key) { console.log('RIOT_API_KEY não configurada: pulando LoL.'); return; }
  const minutes = Number(process.env.LOL_MINUTES || 75);
  const deadline = Date.now() + minutes * 60000;
  const plats = (process.env.LOL_PLATFORMS || 'kr:asia,euw1:europe,na1:americas').split(',').map((s) => s.split(':'));
  const root = process.cwd();
  const versions = await getJson(DD + '/api/versions.json');
  const v = versions[0];
  const patch = v.split('.').slice(0, 2).join('.');
  const [champ, item, summ] = await Promise.all([
    getJson(`${DD}/cdn/${v}/data/pt_BR/champion.json`), getJson(`${DD}/cdn/${v}/data/en_US/item.json`), getJson(`${DD}/cdn/${v}/data/en_US/summoner.json`)]);
  const dd = {
    champById: Object.fromEntries(Object.values(champ.data).map((c) => [Number(c.key), c.id])),
    spellByKey: Object.fromEntries(Object.values(summ.data).map((s) => [Number(s.key), s.id])),
    items: itemSets(item),
  };
  const names = Object.fromEntries(Object.values(champ.data).map((c) => [c.id, c.name]));

  // partidas já contadas neste patch, para não contar duas vezes
  const rawDir = path.join(root, 'raw', 'lol', patch);
  fs.mkdirSync(rawDir, { recursive: true });
  const doneFile = path.join(rawDir, 'ids.txt');
  const done = new Set(fs.existsSync(doneFile) ? fs.readFileSync(doneFile, 'utf8').split('\n').filter(Boolean) : []);
  const targets = {
    players: Number(process.env.LOL_PLAYERS || 300), ranked: Number(process.env.LOL_RANKED || 900),
    aram: Number(process.env.LOL_ARAM || 250), done, newIds: [],
  };
  const results = await Promise.all(plats.map(([p, r]) => collect(p, r, key, dd, patch, deadline, targets, console.log)
    .catch((e) => { console.log(`${p}: falhou (${e.message})`); return { matches: 0, aram: 0, champs: {} }; })));
  const today = results.reduce((acc, a) => mergeAgg(acc, a), { matches: 0, aram: 0, champs: {} });
  const day = new Date().toISOString().slice(0, 10);
  if (today.matches + today.aram > 0) {
    const f = path.join(rawDir, day + '.json');
    const prev = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { matches: 0, aram: 0, champs: {} };
    fs.writeFileSync(f, JSON.stringify(mergeAgg(prev, today)));
    fs.appendFileSync(doneFile, targets.newIds.map((x) => x + '\n').join(''));
  }
  // apaga patches antigos e dias com mais de 10 dias
  for (const d of fs.readdirSync(path.join(root, 'raw', 'lol'))) if (d !== patch) fs.rmSync(path.join(root, 'raw', 'lol', d), { recursive: true, force: true });
  const cutoff = new Date(Date.now() - 10 * 86400e3).toISOString().slice(0, 10);
  const all = { matches: 0, aram: 0, champs: {} };
  for (const f of fs.readdirSync(rawDir).filter((x) => x.endsWith('.json'))) {
    if (f.slice(0, 10) < cutoff) { fs.rmSync(path.join(rawDir, f)); continue; }
    mergeAgg(all, JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8')));
  }
  if (!all.matches && !all.aram) { console.log('Nenhuma partida do patch atual ainda.'); return; }
  const out = {
    updated: new Date().toISOString(), patch,
    source: `API da Riot: ${all.matches} partidas ranqueadas de Mestre+ e ${all.aram} de ARAM no patch ${patch}`,
    sample: { ranked: all.matches, aram: all.aram },
    heroes: finalBuilds(all, names, { minGames: Number(process.env.LOL_MIN_GAMES || 20) }),
  };
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'lol.json'), JSON.stringify(out));
  console.log(`lol.json: ${Object.keys(out.heroes).length} campeões com build, ${all.matches} ranqueadas, ${all.aram} ARAM`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
export { sleep };
