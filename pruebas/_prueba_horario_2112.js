// Prueba rev-1912-1945-bot-horario: fuera de horario -> próximo día hábil 9:30 Lima, sin apagar la secuencia.
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../server.js', 'utf8');
const pick = (re) => { const m = src.match(re); if (!m) throw new Error('no encontrado ' + re); return m[0]; };
const code = [
  'const HORA = 3600000, DIA = 24 * HORA;',
  pick(/const horaLima = [^\n]+/),
  pick(/function proximaHoraLima\([\s\S]*?\n}\n/),
  pick(/function fueraDeHorarioAuto\(\)[\s\S]*?\n}\n/),
  pick(/function proximoHabilLima\([\s\S]*?\n}\n/),
  'module.exports = { fueraDeHorarioAuto, proximoHabilLima };'
].join('\n');
const RealDate = Date;
function enFecha(iso, fn) {
  const fijo = new RealDate(iso).getTime();
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [fijo])); } static now() { return fijo; } };
  try { const m = { exports: {} }; new Function('module', code)(m); return fn(m.exports); } finally { global.Date = RealDate; }
}
const lima = t => new RealDate(t).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const casos = [
  ['sáb 26-dic 10:00 Lima', '2026-12-26T15:00:00Z', true],
  ['dom 27-dic 10:00 Lima', '2026-12-27T15:00:00Z', true],
  ['vie 18-dic 19:00 Lima', '2026-12-19T00:00:00Z', true],
  ['lun 21-dic 8:00 Lima', '2026-12-21T13:00:00Z', true],
  ['mar 22-dic 11:00 Lima', '2026-12-22T16:00:00Z', false],
];
let ok = 0;
for (const [n, iso, esperado] of casos) {
  enFecha(iso, ({ fueraDeHorarioAuto, proximoHabilLima }) => {
    const f = fueraDeHorarioAuto(); const p = proximoHabilLima(9, 30);
    const pasa = f === esperado;
    if (pasa) ok++;
    console.log(`${pasa ? 'OK ' : 'MAL'} ${n}: fuera=${f}${f ? ' -> se reprograma a ' + lima(p) : ' -> se evalúa (filtro + IA)'}`);
  });
}
console.log(`${ok}/${casos.length}`);
