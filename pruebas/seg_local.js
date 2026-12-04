// Prueba local del agente de seguimiento (no envía nada, no toca HubSpot ni Supabase)
// Uso: node pruebas/seg_local.js [AAAA-MM-DD simulada]
const fs = require('fs'), path = require('path'), axios = require('axios');
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).filter(l => /^\w+=/.test(l)).map(l => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
const SEG = require('../seguimiento');
const deals = JSON.parse(fs.readFileSync(path.join(__dirname, '_deals.json'), 'utf8'));
const msgs = JSON.parse(fs.readFileSync(path.join(__dirname, '_msgs.json'), 'utf8').replace(/^﻿/, ''));
let costo = 0;
const hs = {
  async buscar(filters) {
    return deals.filter(d => filters.every(f => f.propertyName === 'pipeline' ? true : f.operator === 'IN' ? f.values.includes(d[f.propertyName]) : d[f.propertyName] === f.value));
  },
  async actualizar(id, p) { console.log('  (HubSpot no tocado) actualizaría', id, p); }, async crear() { return '0'; }, async nota() {}
};
const db = {
  mensajesConFecha: async (tel, n) => msgs.filter(m => m.tel === tel).slice(-n),
  cargarJSON: async () => null, guardarJSON: async () => true, guardarMensaje: async () => {}, plazoProcesado: async () => false, marcarCorreo: async () => {}
};
async function llamarModelo(system, mensajes, max) {
  const r = await axios.post('https://openrouter.ai/api/v1/chat/completions', { model: 'anthropic/claude-haiku-4.5', max_tokens: max, messages: [{ role: 'system', content: system }, ...mensajes], usage: { include: true } },
    { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, timeout: 90000 });
  costo += r.data.usage?.cost || 0;
  return r.data.choices[0].message.content;
}
function extraerJSON(t) { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
const seg = SEG.crear({ db, correo: { contextoCotizaciones: async () => ({}) }, llamarModelo, extraerJSON, hs, ADMIN_PHONE: 'admin',
  enviarWhatsApp: async (to, t) => { console.log('\n===== A CHRISTIAN =====\n' + t); return true; }, enviarPlantilla: async () => false,
  aprobados: new Set(), limpiarTexto: t => t, obtenerSesion: async tel => ({ tel }), guardarSesion: async () => {} });
(async () => { const r = await seg.ciclo('ensayo'); console.log(`\nCosto IA: US$ ${costo.toFixed(4)}`); fs.writeFileSync(path.join(__dirname, '_seg_informe.json'), JSON.stringify(r, null, 1)); })();
