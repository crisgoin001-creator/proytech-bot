// Prueba del filtro gg-1912-bot-cierre: Cesar y cratoskw deben SALTAR; Ernesto (recordatorio de su visita) y un lead abierto deben ENVIAR.
const fs = require('fs'), path = require('path'), axios = require('axios');
const envTxt = fs.existsSync(path.join(__dirname, '..', '.env')) ? fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8') : '';
for (const l of envTxt.split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
if (!process.env.OPENROUTER_API_KEY) { console.log('SIN_CLAVE_OPENROUTER'); process.exit(2); }
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const bloque = src.slice(src.indexOf('// ---------- Filtro antes de CADA envío automático'), src.indexOf('async function procesarEmbudo() {'));
const HORA = 36e5, DIA = 24 * HORA;
const CERRADOS_MANUAL = new Set([]); // se prueba el juicio, no la lista fija
const PLANTILLAS_SEG_AUTO = true, DIAS_MANUAL_BLOQUEA = 30;
const mem = {};
const db = { cargarJSON: async r => mem[r] || null, guardarJSON: async (r, o) => { mem[r] = o; } };
const horaLima = () => 10;
const extraerJSON = t => { try { return JSON.parse(t); } catch (_) {} const m = (t || '').match(/\{[\s\S]*\}/); try { return m && JSON.parse(m[0]); } catch (_) { return null; } };
async function llamarModelo(system, mensajes, max) {
  const r = await axios.post('https://openrouter.ai/api/v1/chat/completions', { model: process.env.MODEL_CLIENTES || process.env.MODEL || 'anthropic/claude-haiku-4.5', max_tokens: max, temperature: 0, messages: [{ role: 'system', content: system }, ...mensajes] },
    { timeout: 30000, headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
  return r.data.choices?.[0]?.message?.content || '';
}
eval(bloque.replace("new Date().toLocaleDateString('en-US', { timeZone: 'America/Lima', weekday: 'short' })", "'Mon'"));
const leer = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')).filter(m => !/^\[Plantilla/.test(m.content || ''));
const casos = [
  { esperado: false, s: { tel: '51908527408 (Cesar)', linea: 'servicios', etapa: 'perfilando', resumen: 'RTU no prende', historial: leer('_msgs_cesar.json') } },
  { esperado: false, s: { tel: 'cratoskw', linea: 'servicios', etapa: 'perfilando', resumen: 'Consulta por máquina automática de foliación con escritura manuscrita (fuera de alcance: diseño y fabricación mecánica completa)', historial: [
    { role: 'user', content: 'Hola, necesito una máquina que folie y escriba a mano los números en hojas' },
    { role: 'assistant', content: 'Gracias por escribirnos. Lo revisamos con el equipo y le confirmamos por aquí.' } ] } },
  { esperado: true, tipo: 'recordatorio de su visita al laboratorio de hoy sábado 19-dic a las 3:00 p. m.', s: { tel: '51949165809 (Ernesto)', linea: 'academy', etapa: 'interesado', resumen: 'Ernesto Carazas · visita al laboratorio agendada sáb 19-dic 3:00 p. m.', historial: leer('_msgs_ernesto.json').slice(-20) } },
  { esperado: true, s: { tel: 'lead tablero', linea: 'servicios', etapa: 'interesado', resumen: 'Tablero de control para 2 bombas de su planta de envasado; pidió cotización', historial: [
    { role: 'user', content: 'Buenas, necesito un tablero de control para 2 bombas de mi planta de envasado, con PLC. ¿Me pueden cotizar?' },
    { role: 'assistant', content: 'Buen día, con gusto. ¿Nos indica la potencia de las bombas y si ya tiene un plano o una foto del tablero actual?' } ] } },
];
(async () => {
  let todo = true;
  for (const c of casos) {
    const r = await debeEnviarAuto(c.s, c.tipo || 'seguimiento_dia3');
    const ok = r === c.esperado; todo = todo && ok;
    console.log(`${ok ? 'OK   ' : 'FALLA'} ${c.s.tel}: enviar=${r} (esperado ${c.esperado})`);
  }
  for (const d of mem['seguimiento/decisiones.json'] || []) console.log(' -', d.tel, d.enviar ? 'ENVIAR' : 'SALTAR', '|', d.motivo);
  process.exit(todo ? 0 : 1);
})();
