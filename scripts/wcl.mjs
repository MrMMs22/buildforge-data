// WoW (atual) e MoP Classic: talentos e equipamentos dos melhores registros do Warcraft Logs,
// pela API v2 oficial (cliente em WCL_CLIENT_ID e WCL_CLIENT_SECRET).
import fs from 'node:fs';
import path from 'node:path';
import { bump, top, sleep } from './lib.mjs';

const SLOT = ['Cabeça', 'Pescoço', 'Ombros', 'Camisa', 'Peito', 'Cintura', 'Pernas', 'Pés', 'Pulsos', 'Mãos', 'Anel', 'Anel', 'Berloque', 'Berloque', 'Costas', 'Mão principal', 'Mão secundária', 'Tabardo'];

// ids das especializações no app -> nomes no Warcraft Logs
const WOW = {
  warrior: ['Warrior', { arms: ['Arms', 'dps'], fury: ['Fury', 'dps'], prot: ['Protection', 'dps'] }],
  paladin: ['Paladin', { holy: ['Holy', 'hps'], prot: ['Protection', 'dps'], ret: ['Retribution', 'dps'] }],
  hunter: ['Hunter', { bm: ['BeastMastery', 'dps'], mm: ['Marksmanship', 'dps'], sv: ['Survival', 'dps'] }],
  rogue: ['Rogue', { assa: ['Assassination', 'dps'], outlaw: ['Outlaw', 'dps'], sub: ['Subtlety', 'dps'] }],
  priest: ['Priest', { disc: ['Discipline', 'hps'], holy: ['Holy', 'hps'], shadow: ['Shadow', 'dps'] }],
  deathknight: ['DeathKnight', { blood: ['Blood', 'dps'], frost: ['Frost', 'dps'], unholy: ['Unholy', 'dps'] }],
  shaman: ['Shaman', { ele: ['Elemental', 'dps'], enh: ['Enhancement', 'dps'], resto: ['Restoration', 'hps'] }],
  mage: ['Mage', { arcane: ['Arcane', 'dps'], fire: ['Fire', 'dps'], frost: ['Frost', 'dps'] }],
  warlock: ['Warlock', { aff: ['Affliction', 'dps'], demo: ['Demonology', 'dps'], destro: ['Destruction', 'dps'] }],
  monk: ['Monk', { brew: ['Brewmaster', 'dps'], mw: ['Mistweaver', 'hps'], ww: ['Windwalker', 'dps'] }],
  druid: ['Druid', { balance: ['Balance', 'dps'], feral: ['Feral', 'dps'], guardian: ['Guardian', 'dps'], resto: ['Restoration', 'hps'] }],
  demonhunter: ['DemonHunter', { havoc: ['Havoc', 'dps'], veng: ['Vengeance', 'dps'] }],
  evoker: ['Evoker', { dev: ['Devastation', 'dps'], pres: ['Preservation', 'hps'], aug: ['Augmentation', 'dps'] }],
};
// MoP Classic: o app tem uma página por classe; uma build por especialização
const MOP = {
  warrior: ['Warrior', [['Arms', 'Armas', 'dps'], ['Fury', 'Fúria', 'dps'], ['Protection', 'Proteção', 'dps']]],
  paladin: ['Paladin', [['Holy', 'Sagrado', 'hps'], ['Protection', 'Proteção', 'dps'], ['Retribution', 'Retribuição', 'dps']]],
  hunter: ['Hunter', [['BeastMastery', 'Domínio das Feras', 'dps'], ['Marksmanship', 'Precisão', 'dps'], ['Survival', 'Sobrevivência', 'dps']]],
  rogue: ['Rogue', [['Assassination', 'Assassinato', 'dps'], ['Combat', 'Combate', 'dps'], ['Subtlety', 'Subterfúgio', 'dps']]],
  priest: ['Priest', [['Discipline', 'Disciplina', 'hps'], ['Holy', 'Sagrado', 'hps'], ['Shadow', 'Sombra', 'dps']]],
  deathknight: ['DeathKnight', [['Blood', 'Sangue', 'dps'], ['Frost', 'Gélido', 'dps'], ['Unholy', 'Profano', 'dps']]],
  shaman: ['Shaman', [['Elemental', 'Elemental', 'dps'], ['Enhancement', 'Aperfeiçoamento', 'dps'], ['Restoration', 'Restauração', 'hps']]],
  mage: ['Mage', [['Arcane', 'Arcano', 'dps'], ['Fire', 'Fogo', 'dps'], ['Frost', 'Gelo', 'dps']]],
  warlock: ['Warlock', [['Affliction', 'Suplício', 'dps'], ['Demonology', 'Demonologia', 'dps'], ['Destruction', 'Destruição', 'dps']]],
  monk: ['Monk', [['Brewmaster', 'Mestre Cervejeiro', 'dps'], ['Mistweaver', 'Tecelão da Névoa', 'hps'], ['Windwalker', 'Andarilho do Vento', 'dps']]],
  druid: ['Druid', [['Balance', 'Equilíbrio', 'dps'], ['Feral', 'Feral', 'dps'], ['Guardian', 'Guardião', 'dps'], ['Restoration', 'Restauração', 'hps']]],
};

async function token(site, id, secret) {
  const r = await fetch(`https://${site}/oauth/token`, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials' }),
    headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64') },
  });
  if (!r.ok) throw new Error(`token ${site}: HTTP ${r.status}`);
  return (await r.json()).access_token;
}

function client(site, tok) {
  return async function gql(query, variables = {}) {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`https://${site}/api/v2/client`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      if (r.status === 429) { await sleep(60000); continue; }
      if (r.status >= 500) { await sleep(3000 * (i + 1)); continue; }
      const j = await r.json();
      if (j.errors?.length) throw new Error(j.errors.map((e) => e.message).join('; '));
      return j.data;
    }
    throw new Error('Warcraft Logs não respondeu');
  };
}

const Q_ZONES = `{ worldData { zones { id name frozen encounters { id name } difficulties { id name } } } rateLimitData { limitPerHour pointsSpentThisHour } }`;
const Q_RANK = `query($enc:Int!,$cls:String!,$spec:String!,$metric:CharacterRankingMetricType,$diff:Int){
  worldData { encounter(id:$enc) { characterRankings(className:$cls, specName:$spec, metric:$metric, difficulty:$diff, includeCombatantInfo:true) } } }`;
const Q_RANK_PLAIN = Q_RANK.replace(', includeCombatantInfo:true', '');
const Q_LIMIT = `{ rateLimitData { limitPerHour pointsSpentThisHour } }`;

function talentNames(t) {
  if (!Array.isArray(t)) return [];
  return t.map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean);
}

// Junta os rankings de uma especialização (vários chefes) em contagens.
function aggregate(rankings) {
  const a = { n: 0, talents: {}, gear: SLOT.map(() => ({})), names: {}, icons: {}, codes: {} };
  for (const r of rankings) {
    a.n++;
    for (const t of talentNames(r.talents)) bump(a.talents, t, true);
    const code = r.talentImportCode || r.talentCode || r.combatantInfo?.talentImportCode;
    if (code) bump(a.codes, code, true);
    (r.gear || r.combatantInfo?.gear || []).forEach((g, i) => {
      if (!g || !g.id || !SLOT[i] || i === 3 || i === 17) return;
      bump(a.gear[i], String(g.id), true);
      if (g.name) a.names[g.id] = g.name;
      if (g.icon) a.icons[g.id] = String(g.icon).replace(/\.(jpg|png)$/i, '');
    });
  }
  return a;
}

function gearLines(a) {
  const out = [];
  a.gear.forEach((m, i) => {
    const t = top(m, Math.max(2, a.n * 0.1))[0];
    if (!t) return;
    if (out.some((o) => o.id === Number(t[0]))) return;
    const icon = a.icons[t[0]];
    out.push({
      id: Number(t[0]), name: a.names[t[0]] || `Item ${t[0]}`, rarity: 'legendary', kind: undefined,
      type: `${SLOT[i]} · ${Math.round((t[1][0] / a.n) * 100)}% dos melhores`,
      img: icon ? `https://render.worldofwarcraft.com/us/icons/56/${icon}.jpg` : undefined,
    });
  });
  return out;
}

async function zonesOf(gql) {
  const d = await gql(Q_ZONES);
  console.log(`limite de pontos: ${d.rateLimitData.pointsSpentThisHour}/${d.rateLimitData.limitPerHour}`);
  return d.worldData.zones.filter((z) => !z.frozen && z.encounters?.length);
}

async function rankingsFor(gql, encs, cls, spec, metric, diff, sampleFile) {
  const all = [];
  for (const e of encs) {
    let d;
    try { d = await gql(Q_RANK, { enc: e.id, cls, spec, metric, diff }); } catch (err) {
      if (!/includeCombatantInfo/i.test(err.message)) { console.log(`  ${cls} ${spec} ${e.name}: ${err.message}`); continue; }
      d = await gql(Q_RANK_PLAIN, { enc: e.id, cls, spec, metric, diff });
    }
    let j = d?.worldData?.encounter?.characterRankings;
    if (typeof j === 'string') j = JSON.parse(j);
    const list = (j?.rankings || []).slice(0, 50);
    if (sampleFile && list[0] && !fs.existsSync(sampleFile)) {
      // amostra da estrutura (sem nomes de jogadores) para conferir os campos
      const { name, guild, server, report, ...rest } = list[0];
      fs.writeFileSync(sampleFile, JSON.stringify({ keys: Object.keys(list[0]), sample: rest }, null, 1));
    }
    all.push(...list);
  }
  return all;
}

async function retail(gql, root) {
  const zones = await zonesOf(gql);
  const raid = zones.filter((z) => !/mythic\+/i.test(z.name) && z.difficulties?.some((x) => x.id === 5)).sort((a, b) => b.id - a.id)[0];
  const mplus = zones.filter((z) => /mythic\+/i.test(z.name)).sort((a, b) => b.id - a.id)[0];
  console.log(`WoW: raide "${raid?.name}", Mítica+ "${mplus?.name}"`);
  const heroes = {};
  for (const [cid, [cls, specs]] of Object.entries(WOW)) {
    for (const [sid, [spec, metric]] of Object.entries(specs)) {
      const out = [];
      for (const [zone, diff, mode, encs] of [
        [raid, 5, 'Raide', raid?.encounters.slice(-3)],
        [mplus, 10, 'Mítica+', mplus?.encounters.slice(0, 3)],
      ]) {
        if (!zone) continue;
        const rk = await rankingsFor(gql, encs, cls, spec, metric === 'hps' ? 'hps' : 'dps', diff, path.join(root, 'raw', 'wcl-sample-retail.json'));
        if (!rk.length) continue;
        const a = aggregate(rk);
        const talents = top(a.talents, a.n * 0.5).map(([k]) => k);
        const code = top(a.codes)[0];
        out.push({
          mode, title: `${mode} · ${zone.name}`,
          picks: talents, talentCode: code ? code[0] : undefined,
          items: gearLines(a),
          notes: `Talentos e equipamentos mais usados entre os ${a.n} melhores registros de ${mode === 'Raide' ? 'raide mítica' : 'Mítica+'} no Warcraft Logs.` +
            (code ? ` O código de talentos foi usado por ${Math.round((code[1][0] / a.n) * 100)}% deles.` : ''),
          stats: { parses: a.n },
        });
      }
      if (out.length) heroes[`${cid}-${sid}`] = out;
    }
  }
  return { zone: [raid?.name, mplus?.name].filter(Boolean).join(' e '), heroes };
}

async function mop(gql, root, tiers) {
  const zones = await zonesOf(gql);
  const raid = zones.filter((z) => z.encounters.length >= 3).sort((a, b) => b.id - a.id)[0];
  if (!raid) return { heroes: {} };
  const diff = Math.max(...(raid.difficulties || [{ id: 3 }]).map((x) => x.id));
  console.log(`MoP: raide "${raid.name}", dificuldade ${diff}`);
  const heroes = {};
  for (const [cid, [cls, specs]] of Object.entries(MOP)) {
    const out = [];
    for (const [spec, pt, metric] of specs) {
      const rk = await rankingsFor(gql, raid.encounters.slice(-3), cls, spec, metric, diff, path.join(root, 'raw', 'wcl-sample-mop.json'));
      if (!rk.length) continue;
      const a = aggregate(rk);
      // escolhe, em cada linha de talentos do app, o nome mais usado
      const t = {};
      for (const row of tiers[cid] || []) {
        const best = row.choices.map((c) => [c, a.talents[c]?.[0] || 0]).sort((x, y) => y[1] - x[1])[0];
        if (best && best[1] > 0) t[row.level] = best[0];
      }
      out.push({
        mode: `Raide · ${pt}`, title: `${pt} · ${raid.name}`, tiers: t, items: gearLines(a),
        notes: `Talentos e equipamentos mais usados entre os ${a.n} melhores registros de ${pt} em ${raid.name} no Warcraft Logs.`,
        stats: { parses: a.n },
      });
    }
    if (out.length) heroes[cid] = out;
  }
  return { zone: raid.name, heroes };
}

async function main() {
  const id = process.env.WCL_CLIENT_ID, secret = process.env.WCL_CLIENT_SECRET;
  if (!id || !secret) { console.log('WCL_CLIENT_ID/WCL_CLIENT_SECRET não configurados: pulando WoW e MoP.'); return; }
  const root = process.cwd();
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'raw'), { recursive: true });
  const tiers = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'mop-tiers.json'), 'utf8'));
  for (const [site, file, fn, label] of [
    ['www.warcraftlogs.com', 'wow.json', retail, 'World of Warcraft'],
    ['classic.warcraftlogs.com', 'mop.json', (g, r) => mop(g, r, tiers), 'MoP Classic'],
  ]) {
    try {
      const gql = client(site, await token(site, id, secret));
      const res = await fn(gql, root);
      const lim = await gql(Q_LIMIT);
      console.log(`${label}: ${Object.keys(res.heroes).length} páginas com build; pontos ${lim.rateLimitData.pointsSpentThisHour}/${lim.rateLimitData.limitPerHour}`);
      if (!Object.keys(res.heroes).length) continue;
      fs.writeFileSync(path.join(root, 'data', file), JSON.stringify({
        updated: new Date().toISOString(), source: `Warcraft Logs: melhores registros em ${res.zone}`, heroes: res.heroes,
      }));
    } catch (e) { console.log(`${label}: falhou (${e.message})`); }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
