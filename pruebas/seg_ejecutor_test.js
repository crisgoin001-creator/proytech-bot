// Prueba del ejecutor de la cola (sin red: HubSpot, WhatsApp y Supabase simulados)
process.env.SEG_ACTIVO = 'no'; process.env.SEG_APROBACION = 'si';
const origTime = Date.prototype.toLocaleTimeString; Date.prototype.toLocaleTimeString = function (l, o) { return o?.timeZone === 'America/Lima' ? '10:00:00' : origTime.call(this, l, o); };
const origDate = Date.prototype.toLocaleDateString; Date.prototype.toLocaleDateString = function (l, o) { return o?.timeZone === 'America/Lima' ? '2026-12-14' : origDate.call(this, l, o); };
const S = require('../seguimiento');
const deals = [
  { id: '1', dealname: 'Estación BIM – Chocope (11 tableros)', dealstage: '1507278482', whatsapp_cliente: '51961632707', nombre_contacto: 'Diego', fecha_envio_cotizacion: '2026-12-03', seguimiento_automatico: 'si', toques_seguimiento: '0', whatsapp_pendiente_fecha: '2026-12-14', whatsapp_pendiente_plantilla: 'seguimiento_cotizacion_1', whatsapp_pendiente: 'Diego, ¿pudiste ver? Mantenemos el precio.' },
  { id: '2', dealname: 'Estación BIM – Morropón (5 tableros)', dealstage: '1507278482', whatsapp_cliente: '51961632707', nombre_contacto: 'Diego', fecha_envio_cotizacion: '2026-12-02', seguimiento_automatico: 'si', toques_seguimiento: '0', whatsapp_pendiente_fecha: '2026-12-14', whatsapp_pendiente_plantilla: 'seguimiento_cotizacion_1' },
  { id: '3', dealname: 'DPP – instalación eléctrica', dealstage: '1507278482', whatsapp_cliente: '51992292341', nombre_contacto: 'Andrés Fernández', seguimiento_automatico: 'no', whatsapp_pendiente_fecha: '2026-12-14', whatsapp_pendiente_plantilla: 'seguimiento_cotizacion_cierre' }
];
const store = {}; const enviados = [];
const hs = {
  async buscar(filters) { return deals.filter(d => filters.every(f => f.operator === 'IN' ? f.values.includes(d[f.propertyName]) : f.operator === 'LTE' ? (d[f.propertyName] ? Date.parse(d[f.propertyName] + 'T00:00:00Z') <= Number(f.value) : false) : d[f.propertyName] === f.value)); },
  async actualizar(id, p) { Object.assign(deals.find(d => d.id === id), p); console.log('  HubSpot', id, JSON.stringify(p)); }, async nota() {}
};
const db = { cargarJSON: async r => store[r] ? JSON.parse(store[r]) : null, guardarJSON: async (r, o) => { store[r] = JSON.stringify(o); }, mensajesConFecha: async () => [{ rol: 'assistant', creado: '2026-12-01T15:00:00Z' }], guardarMensaje: async () => {} };
const sesiones = {};
const seg = S.crear({ db, hs, ADMIN_PHONE: 'ADMIN', aprobados: new Set(),
  enviarWhatsApp: async (to, t) => { enviados.push([to, t]); console.log(`  → WA ${to}: ${t.replace(/\n/g, ' | ').slice(0, 220)}`); return true; },
  enviarPlantilla: async (to, p, n, ex) => { enviados.push([to, p]); console.log(`  → PLANTILLA ${p} a ${to}: {{1}}=${n} ${ex.map((x, i) => `{{${i + 2}}}=${x}`).join(' ')}`); return true; },
  obtenerSesion: async tel => (sesiones[tel] = sesiones[tel] || { tel, historial: [] }), guardarSesion: async () => {} });
(async () => {
  console.log('1) Sin /seg ok: no debe salir nada'); await seg.despachar();
  console.log('2) /seg ok + despacho'); await seg.comando('/seg ok'); await seg.despachar();
  console.log('3) Diego responde texto libre → acuse fijo + aviso'); await seg.modoCotizacion('51961632707', '¿Me pueden bajar el precio?', sesiones['51961632707']);
  console.log('4) Diego escribe otra vez el mismo día → sin acuse, solo aviso'); await seg.modoCotizacion('51961632707', 'Y el plazo?', sesiones['51961632707']);
  console.log('5) Botón "Ya no lo necesito"'); await seg.boton('51961632707', 'Ya no lo necesito');
  console.log('6) Cliente sin modo cotización → el bot normal sigue'); console.log('  modoCotizacion =', await seg.modoCotizacion('51900000000', 'hola', { historial: [] }));
})();
