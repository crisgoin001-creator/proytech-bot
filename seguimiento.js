// Ejecutor de seguimientos de cotizaciones (cola en HubSpot)
// El cerebro es el "Agente Comercial ProyTech" (Claude, tarea programada diaria): decide qué toca y lo deja en HubSpot.
// Este módulo SOLO ejecuta esa cola con candados, para que el bot nunca improvise con clientes.
// Manual: Obsidian 02_Wiki/Ventas_y_Clientes/Agente_Comercial_ProyTech.md
//
// Interruptores (Render), todos apagados por defecto:
//   HUBSPOT_TOKEN        token de la app privada de HubSpot
//   SEG_ACTIVO=no        apaga el envío (por defecto ENCENDIDO: revisa la cola y envía entre 9:30 y 12:00, L–V hábiles)
//   SEG_APROBACION=si    espera el /seg ok de Christian antes de enviar (por defecto AUTOMÁTICO, decisión de Christian 04-dic-2026)
//   SEG_TEXTO_LIBRE=si   permite el texto libre del agente si la ventana de 24 h está abierta y pasa el validador (por defecto solo plantillas)
//   SEG_PLANTILLAS=no    no manda a revisión de Meta las 4 plantillas (por defecto sí las manda)
const axios = require('axios');

const TOKEN = process.env.HUBSPOT_TOKEN || '';
const ACTIVO = process.env.SEG_ACTIVO !== 'no';
const APROBACION = process.env.SEG_APROBACION === 'si';
const TEXTO_LIBRE = process.env.SEG_TEXTO_LIBRE === 'si';
const PORTAL = '52415252';
const MODO_COTIZACION_DIAS = 14;

const ETAPA = { interesado: '1507278479', cita: '1507278480', visita: '1507278481', enviada: '1507278482', negociacion: '1507278483', ganado: '1507278484', perdido: '1507278485' };
const ETAPAS_SEGUIMIENTO = [ETAPA.visita, ETAPA.enviada, ETAPA.negociacion];
const ETAPAS_ABIERTAS = [ETAPA.interesado, ETAPA.cita, ...ETAPAS_SEGUIMIENTO];
const PROPS = ['dealname', 'dealstage', 'amount', 'codigo_cotizacion', 'whatsapp_cliente', 'nombre_contacto', 'fecha_envio_cotizacion', 'seguimiento_automatico',
  'toques_seguimiento', 'whatsapp_pendiente', 'whatsapp_pendiente_fecha', 'whatsapp_pendiente_plantilla', 'fecha_acordada_cliente'];
const PLANTILLAS_VALIDAS = ['seguimiento_cotizacion_1', 'seguimiento_cotizacion_2', 'seguimiento_cotizacion_2b', 'seguimiento_cotizacion_cierre', 'seguimiento_cotizacion_mensual',
  'consulta_tecnica_cotizacion', 'datos_cliente_cotizacion', 'envio_cotizacion',
  'seguimiento_cotizacion_1_v2', 'seguimiento_cotizacion_2_v2', 'seguimiento_cotizacion_2b_v2', 'seguimiento_cotizacion_cierre_v2', 'seguimiento_cotizacion_mensual_v2'];
// Paso 2 (11-dic-2026, Meta aprobó las _v2): el seguimiento sale con las plantillas SIN botones. SEG_V2=no vuelve a las viejas.
const USAR_V2 = process.env.SEG_V2 !== 'no';
const A_V2 = { seguimiento_cotizacion_1: 'seguimiento_cotizacion_1_v2', seguimiento_cotizacion_2: 'seguimiento_cotizacion_2_v2', seguimiento_cotizacion_2b: 'seguimiento_cotizacion_2b_v2',
  seguimiento_cotizacion_cierre: 'seguimiento_cotizacion_cierre_v2', seguimiento_cotizacion_mensual: 'seguimiento_cotizacion_mensual_v2' };
const aV2 = p => (USAR_V2 && A_V2[p]) || p;
const BOTONES = { revision: 'Sigue en revisión', llamar: 'Llámenme', no: 'Ya no lo necesito' };

// Plantillas de Meta: texto FIJO (no puede decir tonterías). Se crean solo con SEG_PLANTILLAS=si.
const PLANTILLAS_SEG = [
  ['seguimiento_cotizacion_1', 'Hola {{1}}, le saluda Christian Gordillo de ProyTech Automatización. Le escribo por la cotización de {{2}} que le enviamos el {{3}}. ¿Pudo revisarla? Si tiene alguna duda o quiere ajustar el alcance, lo vemos juntos.', ['Diego', 'los tableros de Morropón', '3 de diciembre']],
  ['seguimiento_cotizacion_2', 'Hola {{1}}, retomo la cotización de {{2}}. Para reservarle fecha y precio, ¿qué le falta para darnos la orden? Si es el precio o el alcance, lo ajustamos.', ['Diego', 'los tableros de Morropón']],
  ['seguimiento_cotizacion_cierre', 'Hola {{1}}, ¿seguimos con la cotización de {{2}} o la dejamos en pausa por ahora? Si ya no la necesita, indíquenos y no volveremos a escribirle.', ['Diego', 'los tableros de Morropón']],
  ['seguimiento_cotizacion_mensual', 'Hola {{1}}, ¿salió el proyecto de {{2}}? Si se reactiva, con gusto actualizamos la cotización.', ['Diego', 'los tableros de Morropón']]
].map(([name, text, ej]) => ({ name, category: 'UTILITY', language: 'es', components: [
  { type: 'BODY', text, example: { body_text: [ej] } },
  { type: 'BUTTONS', buttons: Object.values(BOTONES).map(t => ({ type: 'QUICK_REPLY', text: t })) }] }));

// Plantillas estándar del ciclo de cotización y Academy (Christian, 09-dic-2026). Se mandan solas a revisión de Meta al arrancar el bot.
const PLANTILLAS_EXTRA_DEF = [
  ['datos_cliente_cotizacion', 'UTILITY', 'Hola {{1}}, le saluda Christian Gordillo de ProyTech Automatización. Para preparar la cotización de {{2}} necesitamos confirmar sus datos: razón social y RUC, correo y teléfono de contacto. ¿Nos los puede compartir por aquí?', ['Wilder', 'los tableros de Uchiza'], false],
  ['consulta_tecnica_cotizacion', 'UTILITY', 'Hola {{1}}, le saluda Christian Gordillo de ProyTech Automatización. Revisamos su solicitud de {{2}} y tenemos algunas consultas técnicas para cotizarle con precisión. ¿Se las podemos enviar por este medio?', ['Wilder', 'los tableros de Uchiza'], false],
  ['envio_cotizacion', 'UTILITY', 'Hola {{1}}, le enviamos a su correo la cotización de {{2}}. Si tiene alguna consulta sobre el alcance, con gusto la revisamos juntos.', ['Wilder', 'los tableros de Uchiza'], false],
  ['seguimiento_cotizacion_2b', 'UTILITY', 'Hola {{1}}, ¿hay algo que podamos aclarar o ajustar en la cotización de {{2}} para ayudarle a avanzar? Quedamos atentos.', ['Diego', 'los tableros de Morropón'], true],
  ['academy_nuevo_grupo', 'MARKETING', 'Hola {{1}}, le escribe Christian de ProyTech Academy. Estamos abriendo un nuevo grupo del curso de PLC Siemens con práctica en tablero real. ¿Le comparto las fechas y el horario?', ['Walter'], false],
  // Academy · captación y reactivación (Christian, 09-dic-2026): sin precios ni fechas en el texto fijo
  ['academy_reactivacion', 'MARKETING', 'Hola {{1}}, le escribe Christian de ProyTech Academy. Hace unas semanas nos consultó por el curso de PLC Siemens con TIA Portal. Estamos armando el próximo grupo, con práctica en tablero real y pocos cupos. ¿Le gustaría que le reserve un lugar?', ['Walter'], false],
  ['academy_visita_laboratorio', 'MARKETING', 'Hola {{1}}, le invitamos a conocer sin costo el laboratorio de ProyTech Academy en Surquillo. Verá los tableros, el PLC Siemens y la pantalla HMI con los que va a practicar, y le explicamos qué aprenderá en el curso. ¿Qué día le acomoda venir?', ['Walter'], false],
  // 2.o y ultimo intento Academy (Christian 12-dic-2026 13:06, aca-1212-plantilla-ultimo-intento): HubSpot la programa para el mar 15-dic
  ['academy_visita_ultimo_intento', 'MARKETING', 'Hola, {{1}}. Le escribimos de ProyTech Academy por el curso de PLC Siemens que nos consultó. Le invitamos a una visita gratuita a nuestro laboratorio en Surquillo para que vea los tableros con PLC y pantalla HMI donde se practica, 2 personas por estación. ¿Le gustaría coordinar una visita? Respóndanos Sí o No.', ['Walter'], false],
  ['academy_separa_vacante', 'MARKETING', 'Hola {{1}}, quedan pocos cupos para el próximo grupo del curso de PLC Siemens: trabajamos con máximo 2 personas por estación para que todos practiquen. Si desea asegurar su lugar, puede separar su vacante por este medio. ¿Le enviamos los datos?', ['Walter'], false],
  // Seguimiento SIN botones (Christian, 11-dic-2026: "se nota muy bot, que sea solo mensajes"). Paso 1: solo se mandan a revisión de Meta.
  // Paso 2 (cuando Meta las apruebe): usar las _v2 en lugar de las viejas; las respuestas en texto libre (sí/llamar/no) ya se detectan.
  ['seguimiento_cotizacion_1_v2', 'UTILITY', 'Hola {{1}}, le saluda Christian Gordillo de ProyTech Automatización. Le escribo por la cotización de {{2}} que le enviamos el {{3}}. ¿Pudo revisarla? ¿Sigue en revisión o le parece si le llamo unos minutos?', ['Diego', 'los tableros de Morropón', '3 de diciembre'], false],
  ['seguimiento_cotizacion_2_v2', 'UTILITY', 'Hola {{1}}, retomo la cotización de {{2}}. Si hay algo del precio o del alcance que quiera ajustar, lo vemos juntos. ¿Qué le falta para darnos la orden?', ['Diego', 'los tableros de Morropón'], false],
  ['seguimiento_cotizacion_2b_v2', 'UTILITY', 'Hola {{1}}, ¿hay algo que podamos aclarar o ajustar en la cotización de {{2}} para ayudarle a avanzar? ¿O prefiere que le llame unos minutos?', ['Diego', 'los tableros de Morropón'], false],
  ['seguimiento_cotizacion_cierre_v2', 'UTILITY', 'Hola {{1}}, si ya no necesita la cotización de {{2}}, indíquenos y no volveremos a escribirle. ¿La seguimos o la dejamos en pausa por ahora?', ['Diego', 'los tableros de Morropón'], false],
  ['seguimiento_cotizacion_mensual_v2', 'UTILITY', 'Hola {{1}}, ¿salió el proyecto de {{2}}? Si se reactiva, con gusto actualizamos la cotización. ¿Cómo va el tema por su lado?', ['Diego', 'los tableros de Morropón'], false]
];
const ACADEMY_PLANTILLAS = ['academy_nuevo_grupo', 'academy_reactivacion', 'academy_visita_laboratorio', 'academy_separa_vacante', 'academy_visita_ultimo_intento'];
const PLANTILLAS_EXTRA = PLANTILLAS_EXTRA_DEF.map(([name, category, text, ej, botones]) => ({ name, category, language: 'es', components: [
  { type: 'BODY', text, example: { body_text: [ej] } },
  ...(botones ? [{ type: 'BUTTONS', buttons: Object.values(BOTONES).map(t => ({ type: 'QUICK_REPLY', text: t })) }] : [])] }));
const PRECOT = ['datos_cliente_cotizacion', 'consulta_tecnica_cotizacion'];  // antes de cotizar: el texto aprobado sale solo cuando el cliente responde
const N_PARAMS = Object.fromEntries([...PLANTILLAS_SEG, ...PLANTILLAS_EXTRA].map(t => [t.name, (t.components[0].text.match(/\{\{\d\}\}/g) || []).length]));

// Respuestas FIJAS del bot (nunca generadas por IA)
const TXT = {
  acuse: n => `Gracias, ${n}. Lo revisamos y le respondemos a la brevedad.`,
  revision: n => `Gracias por confirmarnos, ${n}. ¿Para qué fecha aproximada estarían tomando la decisión? Así le escribimos en el momento oportuno.`,
  llamar: n => `Gracias, ${n}. Lo coordinamos y le llamamos.`,
  no: n => `Entendido, ${n}. Gracias por avisarnos. Quedamos a su disposición para lo que necesite más adelante.`
};

const FERIADOS = new Set(['2026-12-08', '2026-12-09', '2026-12-25', '2027-01-01', '2027-03-25', '2027-03-26', '2027-05-01', '2027-06-07', '2027-06-29',
  '2027-07-23', '2027-07-28', '2027-07-29', '2027-08-06', '2027-08-30', '2027-10-08', '2027-11-01', '2027-12-08', '2027-12-09', '2027-12-25',
  ...(process.env.FERIADOS_EXTRA || '').split(',').map(x => x.trim()).filter(Boolean)]);
const fechaLima = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const minutoLima = () => { const p = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Lima', hour12: false }).split(':'); return Number(p[0]) * 60 + Number(p[1]); };
const esHabil = f => { const w = new Date(f + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !FERIADOS.has(f); };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = f => f ? `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}` : '';

// ---------- Validador de texto libre (si SEG_TEXTO_LIBRE=si) ----------
const RX_PROHIBIDO = [
  [/\bS\/|soles|precio|descuento|\bplazo|validez|vigencia|condiciones|mantener (el|las|los)|garant[ií]a|adelanto|\bpago|factur/i, 'precio, plazo o condiciones'],
  [/\d+(?:[.,]\d+)?\s*(?:A|kA|kW|W|V|kV|mA|Hz|HP|kVA|mm2?|m|kg|%|°C)\b/, 'dato técnico con unidades'],
  [/\b(t[uú]|te|tu|tus|tienes|puedes|quieres|necesitas|revisaste|pudiste)\b/i, 'tuteo'],
  [/tenemos (listo|stock|experiencia)|ya (est[aá]|tenemos) (listo|fabricad)|le (garantizamos|aseguramos)/i, 'promesa o afirmación sin respaldo'],
  [/https?:\/\/(?!proytechautomation\.com)/i, 'enlace externo'],
  [/^\s*[{\[]|"\w+"\s*:|instrucci[oó]n|como (modelo|asistente)|NO_ENVIAR|consulta #/i, 'texto interno'],
  [/993\s*186\s*475|993186475/, 'número privado']
];
function validarTexto(t) {
  const s = String(t || '').trim();
  if (!s) return 'vacío';
  if (s.length > 450) return 'muy largo';
  if (s.split('\n').filter(x => x.trim()).length > 5) return 'demasiadas líneas';
  if ((s.match(/\?/g) || []).length > 1) return 'más de una pregunta';
  for (const [rx, motivo] of RX_PROHIBIDO) if (rx.test(s)) return motivo;
  return null;
}

function clienteHubSpot() {
  const hs = axios.create({ baseURL: 'https://api.hubapi.com', timeout: 20000, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } });
  const plano = d => ({ id: String(d.id), ...d.properties });
  return {
    async buscar(filters) {
      try { const r = await hs.post('/crm/v3/objects/deals/search', { filterGroups: [{ filters }], properties: PROPS, limit: 100 }); return r.data.results.map(plano); }
      catch (e) { const m = e.response?.data?.message || e.message; console.error('HubSpot buscar:', e.response?.status, m); throw new Error(`HubSpot ${e.response?.status || ''}: ${String(m).slice(0, 200)}`); }
    },
    async actualizar(id, properties) { await hs.patch(`/crm/v3/objects/deals/${id}`, { properties }); },
    async contactosAcademy(hastaMs) {
      const r = await hs.post('/crm/v3/objects/contacts/search', { filterGroups: [{ filters: [{ propertyName: 'academy_wa_plantilla', operator: 'HAS_PROPERTY' }, { propertyName: 'academy_wa_fecha', operator: 'LTE', value: String(hastaMs) }] }],
        properties: ['firstname', 'academy_wa_tel', 'academy_wa_plantilla', 'academy_wa_fecha', 'academy_wa_toques', 'etapa_academy', 'phone', 'mobilephone'], limit: 100 });
      return r.data.results.map(plano);
    },
    async actualizarContacto(id, properties) { await hs.patch(`/crm/v3/objects/contacts/${id}`, { properties }); },
    async notaContacto(id, texto) {
      try { await hs.post('/crm/v3/objects/notes', { properties: { hs_note_body: texto, hs_timestamp: new Date().toISOString() }, associations: [{ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); }
      catch (e) { console.error('HubSpot nota contacto:', JSON.stringify(e.response?.data?.message || e.message).slice(0, 200)); }
    },
    async nota(id, texto) {
      try { await hs.post('/crm/v3/objects/notes', { properties: { hs_note_body: texto, hs_timestamp: new Date().toISOString() }, associations: [{ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 214 }] }] }); }
      catch (e) { console.error('HubSpot nota:', JSON.stringify(e.response?.data?.message || e.message).slice(0, 200)); }
    }
  };
}
const urlNegocio = id => `https://app.hubspot.com/contacts/${PORTAL}/record/0-3/${id}`;

// deps: { db, enviarWhatsApp, enviarPlantilla, aprobados, obtenerSesion, guardarSesion, ADMIN_PHONE, hs? }
function crear(deps) {
  const { db, ADMIN_PHONE } = deps;
  const hs = deps.hs || (TOKEN ? clienteHubSpot() : null);
  const avisar = t => deps.enviarWhatsApp(ADMIN_PHONE, t);
  const telValido = t => /^\d{9,15}$/.test(String(t || '')) || /^[A-Z]{2}\.[A-Za-z0-9.]{6,}$/.test(String(t || '')); // número o usuario de WhatsApp (BSUID)
  const primerNombre = n => String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || 'estimado(a)';
  const nombreCorto = d => String(d.dealname || '').split(/\s+[–-]\s+/).slice(1).join(' – ').replace(/\s*\(.*?\)\s*/g, ' ').trim() || d.codigo_cotizacion || 'su proyecto';
  const unir = xs => xs.length <= 1 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];
  let corriendo = false;

  async function estado() { return (await db.cargarJSON('seguimiento/estado.json')) || { aprobados: {}, enviados: {} }; }
  const guardarEstado = e => db.guardarJSON('seguimiento/estado.json', e);
  const deTel = tel => hs.buscar([{ propertyName: 'whatsapp_cliente', operator: 'EQ', value: tel }, { propertyName: 'dealstage', operator: 'IN', values: ETAPAS_ABIERTAS }]);

  // Cola de hoy agrupada por cliente (un mensaje por WhatsApp)
  async function colaDeHoy() {
    const hoy = fechaLima();
    const lista = (await hs.buscar([{ propertyName: 'dealstage', operator: 'IN', values: ETAPAS_ABIERTAS }, { propertyName: 'whatsapp_pendiente_fecha', operator: 'LTE', value: String(Date.parse(hoy + 'T00:00:00Z')) }]))
      .filter(d => ETAPAS_SEGUIMIENTO.includes(d.dealstage) || PRECOT.includes(d.whatsapp_pendiente_plantilla));
    const g = new Map();
    for (const d of lista) {
      if (!d.whatsapp_pendiente_plantilla && !d.whatsapp_pendiente) continue;
      const k = telValido(d.whatsapp_cliente) ? d.whatsapp_cliente : null;
      if (!k) continue;
      if (!g.has(k)) g.set(k, []); g.get(k).push(d);
    }
    return [...g.entries()].map(([tel, negocios]) => {
      const pl = aV2(negocios.map(d => d.whatsapp_pendiente_plantilla).find(p => PLANTILLAS_VALIDAS.includes(p)) || 'seguimiento_cotizacion_1');
      const envio = negocios.map(d => d.fecha_envio_cotizacion).filter(Boolean).sort().pop();
      return { tel, negocios, nombre: primerNombre(negocios[0].nombre_contacto), proyecto: unir(negocios.map(nombreCorto)), plantilla: pl,
        fechaEnvio: fechaLarga(envio) || 'días pasados', texto: negocios.map(d => d.whatsapp_pendiente).find(Boolean) || '',
        bloqueado: negocios.some(d => d.seguimiento_automatico !== 'si') ? 'seguimiento automático apagado' : null };
    });
  }

  async function enviarUno(item, est) {
    const hoy = fechaLima();
    if (item.bloqueado) return { ok: false, motivo: item.bloqueado };
    if (est.enviados[item.tel] === hoy) return { ok: false, motivo: 'ya se le escribió hoy' };
    const s = await deps.obtenerSesion(item.tel);
    if (s.pausadoHasta && s.pausadoHasta > Date.now()) return { ok: false, motivo: 'Christian está atendiendo el chat' };
    if (deps.bloqueoDuro) { const m = await deps.bloqueoDuro(s); if (m) { if (deps.registrarDecision) await deps.registrarDecision(item.tel, item.plantilla, false, m); return { ok: false, motivo: m }; } } // gg-1912-bot-cierre
    const msgs = await db.mensajesConFecha(item.tel, 20);
    const ultCliente = Math.max(0, ...msgs.filter(m => m.rol === 'user').map(m => Date.parse(m.creado) || 0));
    const ultNuestro = Math.max(0, ...msgs.filter(m => m.rol !== 'user').map(m => Date.parse(m.creado) || 0));
    if (ultCliente && ultCliente > ultNuestro) return { ok: false, motivo: 'el cliente escribió y nadie le respondió: le toca a Christian' };
    if (ultNuestro && Date.now() - ultNuestro < 36 * 36e5) return { ok: false, motivo: 'se le escribió hace menos de 36 h' };
    const ventana = ultCliente && Date.now() - ultCliente < 23 * 36e5;
    let modo = 'plantilla', registro, ok = false;
    const errTexto = item.texto ? validarTexto(item.texto) : 'sin texto';
    deps.aprobados.add(item.tel);
    try {
      if (PRECOT.includes(item.plantilla) && ventana && item.texto) { modo = 'texto'; ok = !!(await deps.enviarWhatsApp(item.tel, item.texto.trim())); registro = item.texto.trim(); }
      else if (TEXTO_LIBRE && ventana && !errTexto) { modo = 'texto'; ok = !!(await deps.enviarWhatsApp(item.tel, item.texto.trim())); registro = item.texto.trim(); }
      else {
        const extras = [item.proyecto, item.fechaEnvio].slice(0, Math.max(0, (N_PARAMS[item.plantilla] || 2) - 1));
        ok = await deps.enviarPlantilla(item.tel, item.plantilla, item.nombre, extras);
        registro = `[Plantilla ${item.plantilla} · ${item.proyecto}]`;
      }
    } finally { deps.aprobados.delete(item.tel); }
    if (!ok) return { ok: false, motivo: 'error de envío (ver logs)' };
    est.enviados[item.tel] = hoy;
    await db.guardarMensaje(item.tel, 'assistant', registro);
    s.historial = [...(s.historial || []), { role: 'assistant', content: registro }].slice(-30);
    await deps.guardarSesion(s);
    const esperaRespuesta = PRECOT.includes(item.plantilla) && modo === 'plantilla' && !!item.texto;
    if (esperaRespuesta) { est.pendTexto = est.pendTexto || {}; est.pendTexto[item.tel] = { texto: item.texto.trim(), ids: item.negocios.map(d => d.id), nombre: item.nombre, hasta: Date.now() + 10 * 864e5 }; cacheEst = null; }
    else { est.modoCot = est.modoCot || {}; est.modoCot[item.tel] = { hasta: Date.now() + MODO_COTIZACION_DIAS * 864e5, acuse: 0, nombre: item.nombre }; }
    for (const d of item.negocios) {
      try {
        await hs.actualizar(d.id, { whatsapp_pendiente: esperaRespuesta ? d.whatsapp_pendiente : '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '',
          toques_seguimiento: String((Number(d.toques_seguimiento) || 0) + 1), ultimo_contacto: `${hoy} WhatsApp (bot): ${modo === 'texto' ? 'seguimiento en texto' : 'plantilla ' + item.plantilla}` });
        await hs.nota(d.id, `Seguimiento por WhatsApp (bot 972, ${modo}):\n${registro}`);
      } catch (e) { console.error('HubSpot tras envío', d.id, e.message); }
    }
    return { ok: true, modo };
  }

  async function despachar() {
    if (!hs) return { enviados: 0 };
    const hoy = fechaLima(); const min = minutoLima();
    if (!esHabil(hoy) || min < 9 * 60 + 30 || min >= 12 * 60) return { enviados: 0 };
    const est = await estado(); est.aprobados = est.aprobados || {}; est.enviados = est.enviados || {};
    const cola = await colaDeHoy();
    const informe = [];
    for (const item of cola) {
      if (est.enviados[item.tel] === hoy) continue;
      if (APROBACION && est.aprobados[item.tel] !== hoy && est.aprobados['*'] !== hoy) continue; // espera /seg ok
      const r = await enviarUno(item, est);
      if (!r.ok) { est.enviados[item.tel] = hoy; } // no reintentar hoy
      informe.push(`${r.ok ? '✅' : '⛔'} ${item.nombre} (+${item.tel}) — ${item.proyecto}${r.ok ? ' · ' + (r.modo === 'texto' ? 'texto' : item.plantilla) : ' · NO enviado: ' + r.motivo}`);
      await new Promise(res => setTimeout(res, 2000));
    }
    // Academy: plantillas que Alma dejó programadas en el contacto (Christian aprueba, el bot envía)
    const infAca = [];
    if (hs.contactosAcademy) {
      let lista = [];
      try { lista = await hs.contactosAcademy(Date.parse(hoy + 'T00:00:00Z')); } catch (e) { console.error('Academy cola:', e.response?.status, e.message); }
      for (const c of lista.slice(0, 15)) {
        const pl = String(c.academy_wa_plantilla || '').trim();
        const tel = String(c.academy_wa_tel || c.mobilephone || c.phone || '').replace(/[^\dA-Za-z.]/g, '');
        if (!ACADEMY_PLANTILLAS.includes(pl) || !telValido(tel)) { infAca.push(`⛔ ${c.firstname || 'contacto ' + c.id} — plantilla o número no válido (${pl || 'vacía'} · ${tel || 'sin número'})`); continue; }
        if (est.enviados[tel] === hoy) continue;
        const s = await deps.obtenerSesion(tel);
        if (s.pausadoHasta && s.pausadoHasta > Date.now()) { infAca.push(`⛔ ${c.firstname || tel} — Christian está atendiendo el chat`); continue; }
        if (deps.bloqueoDuro) { const m = await deps.bloqueoDuro(s); if (m) { infAca.push(`⛔ ${c.firstname || tel} — ${m}`); if (deps.registrarDecision) await deps.registrarDecision(tel, pl, false, m); continue; } } // gg-1912-bot-cierre
        const msgs = await db.mensajesConFecha(tel, 20);
        const ultNuestro = Math.max(0, ...msgs.filter(m => m.rol !== 'user').map(m => Date.parse(m.creado) || 0));
        if (ultNuestro && Date.now() - ultNuestro < 36 * 36e5) { infAca.push(`⛔ ${c.firstname || tel} — se le escribió hace menos de 36 h`); continue; }
        const nombre = primerNombre(c.firstname);
        deps.aprobados.add(tel);
        let ok = false;
        try { ok = await deps.enviarPlantilla(tel, pl, nombre, []); } finally { deps.aprobados.delete(tel); }
        est.enviados[tel] = hoy;
        if (!ok) { infAca.push(`⛔ ${nombre} (+${tel}) — ${pl}: error de envío (¿plantilla aún en revisión de Meta?)`); continue; }
        const registro = `[Plantilla ${pl} · Academy]`;
        await db.guardarMensaje(tel, 'assistant', registro);
        s.historial = [...(s.historial || []), { role: 'assistant', content: registro }].slice(-30); await deps.guardarSesion(s);
        try {
          await hs.actualizarContacto(c.id, { academy_wa_plantilla: '', academy_wa_fecha: '', academy_wa_toques: String((Number(c.academy_wa_toques) || 0) + 1), proximo_paso_academy: `${hoy}: bot envió ${pl}; esperar respuesta` });
          await hs.notaContacto(c.id, `Academy por WhatsApp (bot 972): plantilla ${pl}`);
        } catch (e) { console.error('HubSpot Academy tras envío', c.id, e.message); }
        infAca.push(`✅ ${nombre} (+${tel}) — ${pl}`);
        await new Promise(res => setTimeout(res, 2000));
      }
    }
    for (const k of Object.keys(est.modoCot || {})) if (est.modoCot[k].hasta < Date.now()) delete est.modoCot[k];
    await guardarEstado(est); cacheEst = null;
    if (informe.length) await avisar(`🤝 *Seguimientos de hoy*\n${informe.join('\n')}`);
    if (infAca.length) await avisar(`🎓 *Academy por WhatsApp*\n${infAca.join('\n')}`);
    return { enviados: informe.filter(x => x.startsWith('✅')).length + infAca.filter(x => x.startsWith('✅')).length };
  }

  // A las 9:00 le muestra a Christian la cola del día (si hace falta su aprobación)
  async function avisoCola() {
    const hoy = fechaLima(); const est = await estado();
    if (est.avisoCola === hoy) return;
    est.avisoCola = hoy; await guardarEstado(est);
    const cola = await colaDeHoy();
    if (!cola.length) return;
    await avisar(`🤝 *Cola de WhatsApp de hoy* (plantillas de texto fijo)\n${cola.map(c => `• ${c.nombre} +${c.tel} — ${c.proyecto} · ${c.plantilla}${c.bloqueado ? ' (⛔ ' + c.bloqueado + ')' : ''}`).join('\n')}\n\n${APROBACION ? 'Para soltar todo: */seg ok* · uno solo: */seg ok 51XXXXXXXXX* · quitar uno: */seg off 51XXXXXXXXX*\nSin tu OK no sale nada.' : 'Salen entre 9:30 y 12:00. Para frenar uno: */seg off 51XXXXXXXXX*'}`);
  }

  async function tick() {
    if (!ACTIVO || !hs || corriendo) return;
    corriendo = true;
    try {
      const hoy = fechaLima(); const min = minutoLima();
      if (esHabil(hoy) && min >= 9 * 60 && min < 12 * 60) await avisoCola();
      await despachar();
    } catch (e) { console.error('Seguimiento tick:', e.message); }
    finally { corriendo = false; }
  }

  // ---------- Respuestas del cliente: el bot NO improvisa ----------
  const esBoton = t => Object.values(BOTONES).some(b => b.toLowerCase() === String(t || '').trim().toLowerCase());
  async function responderFijo(tel, texto, respuesta, s, conUsuario = true) {
    deps.aprobados.add(tel);
    try { await deps.enviarWhatsApp(tel, respuesta); } finally { deps.aprobados.delete(tel); }
    if (conUsuario) await db.guardarMensaje(tel, 'user', texto);
    await db.guardarMensaje(tel, 'assistant', respuesta);
    s.historial = [...(s.historial || []), ...(conUsuario ? [{ role: 'user', content: texto }] : []), { role: 'assistant', content: respuesta }].slice(-30);
    await deps.guardarSesion(s);
  }
  async function boton(tel, texto) {
    if (!hs) return false;
    const negs = (await deTel(tel)).filter(d => ETAPAS_SEGUIMIENTO.includes(d.dealstage));
    if (!negs.length) return false;
    const s = await deps.obtenerSesion(tel);
    const n = primerNombre(negs[0].nombre_contacto); const proyecto = unir(negs.map(nombreCorto)); const t = texto.trim().toLowerCase();
    if (t === BOTONES.no.toLowerCase()) {
      for (const d of negs) await hs.actualizar(d.id, { dealstage: ETAPA.perdido, closed_lost_reason: 'El cliente respondió "Ya no lo necesito" al seguimiento', seguimiento_automatico: 'no', whatsapp_pendiente: '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '' }).catch(e => console.error(e.message));
      await responderFijo(tel, texto, TXT.no(n), s);
      await avisar(`❌ ${n} (+${tel}) respondió "Ya no lo necesito" a ${proyecto}. Lo pasé a Perdido.`);
    } else if (t === BOTONES.llamar.toLowerCase()) {
      await responderFijo(tel, texto, TXT.llamar(n), s);
      for (const d of negs) await hs.actualizar(d.id, { proximo_paso: `LLAMAR HOY: el cliente pidió llamada (${fechaLima()})` }).catch(() => {});
      await avisar(`📞 *URGENTE: ${n} (+${tel}) pide que le llames* por ${proyecto}.\nhttps://wa.me/${tel}`);
    } else {
      await responderFijo(tel, texto, TXT.revision(n), s);
      await avisar(`🤝 ${n} (+${tel}) respondió "Sigue en revisión" a ${proyecto}. Le pregunté la fecha de decisión; cuando la diga, guárdala con */fecha ${tel} dd-mm*.`);
      const est = await estado(); est.modoCot = est.modoCot || {}; est.modoCot[tel] = { hasta: Date.now() + MODO_COTIZACION_DIAS * 864e5, acuse: Date.now(), nombre: n }; await guardarEstado(est); cacheEst = null;
    }
    return true;
  }
  // Cliente en "modo cotización" (14 días después de un seguimiento): acuse fijo una vez al día y todo a Christian.
  // El mensaje del cliente ya fue guardado por server.js antes de llamar aquí.
  let cacheEst = null, cacheTs = 0;
  async function modoCotizacion(tel, texto, s) {
    if (!cacheEst || Date.now() - cacheTs > 60000) { cacheEst = await estado(); cacheTs = Date.now(); }
    const pt = cacheEst.pendTexto?.[tel];
    if (pt && pt.hasta > Date.now()) {
      const est = await estado(); delete est.pendTexto[tel]; await guardarEstado(est); cacheEst = null;
      await responderFijo(tel, texto, pt.texto, s, false);
      for (const id of pt.ids || []) { try { await hs.actualizar(id, { whatsapp_pendiente: '', ultimo_contacto: `${fechaLima()} WhatsApp (bot): texto aprobado enviado tras respuesta del cliente` }); await hs.nota(id, `Texto aprobado enviado por el bot 972 al responder el cliente:\n${pt.texto}`); } catch (e) { console.error('HubSpot pendTexto', e.message); } }
      await avisar(`✅ ${pt.nombre || tel} (+${tel}) respondió y le envié el texto aprobado:\n"${pt.texto.slice(0, 300)}${pt.texto.length > 300 ? '…' : ''}"\nSus respuestas te llegan aquí.`);
      const est2 = await estado(); est2.modoCot = est2.modoCot || {}; est2.modoCot[tel] = { hasta: Date.now() + MODO_COTIZACION_DIAS * 864e5, acuse: Date.now(), nombre: pt.nombre }; await guardarEstado(est2); cacheEst = null;
      return true;
    }
    const mc = cacheEst.modoCot?.[tel];
    if (!mc || mc.hasta < Date.now()) return false;
    if (!mc.acuse || Date.now() - mc.acuse > 24 * 36e5) {
      await responderFijo(tel, texto, TXT.acuse(mc.nombre || primerNombre(s.nombre)), s, false);
      const est = await estado(); est.modoCot[tel] = { ...mc, acuse: Date.now() }; await guardarEstado(est); cacheEst = est; cacheTs = Date.now();
    }
    await avisar(`💬 *Cliente con cotización respondió* +${tel}${mc.nombre ? ' (' + mc.nombre + ')' : ''}:\n"${String(texto).slice(0, 800)}"\nEl bot no responde por su cuenta. Contesta con */r ${tel} tu mensaje* o desde la app.`);
    return true;
  }

  // ---------- Comandos de Christian ----------
  async function comando(texto) {
    const t = texto.trim(); let m;
    if (!/^\/(seg|ganado|perdido|fecha|plantilla)\b/i.test(t)) return false;
    // /plantilla <nombre> 51XXXXXXXXX <Nombre> [proyecto]  → envía una plantilla aprobada a un número (solo Christian)
    if ((m = t.match(/^\/plantilla\s+([a-z0-9_]+)\s+\+?(\d{9,15})\s+(\S+)(?:\s+(.+))?$/i))) {
      const nm = m[1].toLowerCase(), n = N_PARAMS[nm];
      if (!n) { await avisar(`No existe la plantilla ${nm}. Opciones: ${Object.keys(N_PARAMS).join(', ')}`); return true; }
      const extras = [m[4] || 'su proyecto'].slice(0, Math.max(0, n - 1));
      let ok = false; deps.aprobados.add(m[2]);
      try { ok = await deps.enviarPlantilla(m[2], nm, m[3], extras); } finally { deps.aprobados.delete(m[2]); }
      await avisar(ok ? `✅ Plantilla ${nm} enviada a +${m[2]}.` : `⛔ No se pudo enviar ${nm} a +${m[2]} (¿aprobada por Meta?). Revisa /salud/plantillas.`);
      return true;
    }
    if (/^\/plantilla\b/i.test(t)) { await avisar('Uso: /plantilla <nombre> 51XXXXXXXXX <Nombre> [proyecto]'); return true; }
    if (!hs) { await avisar('El seguimiento aún no tiene acceso a HubSpot: falta HUBSPOT_TOKEN en Render.'); return true; }
    const hoy = fechaLima();
    if (/^\/seg$/i.test(t)) {
      const cola = await colaDeHoy();
      await avisar(cola.length ? `🤝 *Cola de WhatsApp de hoy*\n${cola.map(c => `• ${c.nombre} +${c.tel} — ${c.proyecto} · ${c.plantilla}${c.bloqueado ? ' (⛔ ' + c.bloqueado + ')' : ''}`).join('\n')}\nEstado: ${ACTIVO ? 'activo' : 'APAGADO (SEG_ACTIVO)'} · ${APROBACION ? 'espera tu /seg ok' : 'automático'} · ${TEXTO_LIBRE ? 'texto libre permitido' : 'solo plantillas'}` : '🤝 No hay seguimientos por WhatsApp en cola para hoy.');
      return true;
    }
    if ((m = t.match(/^\/seg\s+ok(?:\s+\+?(\d{9,15}|[A-Z]{2}\.[A-Za-z0-9.]{6,}))?$/i))) {
      const est = await estado(); est.aprobados = est.aprobados || {}; est.aprobados[m[1] || '*'] = hoy; await guardarEstado(est);
      await avisar(`👍 Aprobado${m[1] ? ' para +' + m[1] : ' todo lo de hoy'}. Sale entre 9:30 y 12:00${minutoLima() >= 12 * 60 ? ' (hoy ya pasó la hora: aplica solo a hoy, mañana se vuelve a pedir)' : ''}.`);
      if (ACTIVO) despachar().catch(e => console.error(e.message));
      return true;
    }
    if ((m = t.match(/^\/seg\s+(on|off)\s+\+?(\d{9,15}|[A-Z]{2}\.[A-Za-z0-9.]{6,})$/i))) {
      const negs = await deTel(m[2]);
      if (!negs.length) { await avisar(`No encuentro negocios abiertos con WhatsApp ${m[2]} en HubSpot.`); return true; }
      const on = m[1].toLowerCase() === 'on';
      for (const d of negs) await hs.actualizar(d.id, on ? { seguimiento_automatico: 'si' } : { seguimiento_automatico: 'no', whatsapp_pendiente: '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '' });
      await avisar(`🤝 Seguimiento automático ${on ? 'ENCENDIDO' : 'APAGADO (y cola borrada)'} para +${m[2]}: ${negs.map(d => d.dealname).join(' · ')}`);
      return true;
    }
    if ((m = t.match(/^\/ganado\s+\+?(\d{9,15}|[A-Z]{2}\.[A-Za-z0-9.]{6,})(?:\s+(.+))?$/i))) {
      const negs = await deTel(m[1]); const q = (m[2] || '').trim().toLowerCase();
      const f = q ? negs.filter(d => d.id === q || (d.codigo_cotizacion || '').toLowerCase().includes(q) || (d.dealname || '').toLowerCase().includes(q)) : negs;
      if (!f.length) { await avisar(`No encuentro negocios abiertos de +${m[1]}${q ? ' con "' + q + '"' : ''}.`); return true; }
      if (f.length > 1) { await avisar(`+${m[1]} tiene ${f.length} negocios abiertos. ¿Cuál ganaste? */ganado ${m[1]} <palabra>*\n${f.map(d => `• ${d.dealname}`).join('\n')}`); return true; }
      await hs.actualizar(f[0].id, { dealstage: ETAPA.ganado, seguimiento_automatico: 'no', closedate: new Date().toISOString(), whatsapp_pendiente: '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '' });
      const s = await deps.obtenerSesion(m[1]); s.etapa = 'ganado'; s.proximoSeguimiento = null; await deps.guardarSesion(s);
      await avisar(`🏆 ¡Ganado! ${f[0].dealname}${f[0].amount ? ' · S/ ' + Number(f[0].amount).toLocaleString('es-PE') : ''}\n${urlNegocio(f[0].id)}`);
      return true;
    }
    if ((m = t.match(/^\/perdido\s+\+?(\d{9,15}|[A-Z]{2}\.[A-Za-z0-9.]{6,})\s+([\s\S]+)$/i))) {
      const negs = await deTel(m[1]);
      if (!negs.length) { await avisar(`No encuentro negocios abiertos de +${m[1]}.`); return true; }
      for (const d of negs) await hs.actualizar(d.id, { dealstage: ETAPA.perdido, closed_lost_reason: m[2].trim().slice(0, 250), seguimiento_automatico: 'no', whatsapp_pendiente: '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '' });
      await avisar(`❌ Perdido (${m[2].trim()}): ${negs.map(d => d.dealname).join(' · ')}`);
      return true;
    }
    if ((m = t.match(/^\/fecha\s+\+?(\d{9,15}|[A-Z]{2}\.[A-Za-z0-9.]{6,})\s+(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/i))) {
      const negs = (await deTel(m[1])).filter(d => ETAPAS_SEGUIMIENTO.includes(d.dealstage));
      if (!negs.length) { await avisar(`No encuentro cotizaciones abiertas de +${m[1]}.`); return true; }
      const anio = m[4] ? (m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4])) : Number(hoy.slice(0, 4));
      let f = `${anio}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (!m[4] && f < hoy) f = `${anio + 1}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (isNaN(Date.parse(f))) { await avisar('Fecha no válida. Usa */fecha 51XXXXXXXXX dd-mm*'); return true; }
      for (const d of negs) await hs.actualizar(d.id, { fecha_acordada_cliente: f, whatsapp_pendiente: '', whatsapp_pendiente_fecha: '', whatsapp_pendiente_plantilla: '' });
      await avisar(`📅 Fecha acordada ${fechaLarga(f)} guardada: ${negs.map(d => d.dealname).join(' · ')}. El agente retoma el día hábil siguiente.`);
      return true;
    }
    await avisar(AYUDA);
    return true;
  }

  // ¿El cliente tiene un negocio abierto en HubSpot? (lo maneja el Agente Comercial; el embudo genérico no le escribe)
  const cacheNeg = new Map();
  async function tieneNegocioAbierto(tel) {
    if (!hs) return null;
    const c = cacheNeg.get(tel); if (c && Date.now() - c.ts < 30 * 60000) return c.v;
    let v = null; try { v = (await deTel(tel)).length > 0; } catch (e) { console.error('HubSpot tieneNegocio:', e.message); }
    cacheNeg.set(tel, { v, ts: Date.now() }); return v;
  }

  return { tick, despachar, tieneNegocioAbierto, colaDeHoy, esBoton, boton, modoCotizacion, comando, validarTexto, activo: ACTIVO, conHubSpot: !!hs };
}

const AYUDA = 'Seguimiento de cotizaciones (cola del Agente Comercial):\n• /seg — cola de hoy\n• /seg ok · /seg ok 51XXXXXXXXX — aprobar envío\n• /seg off 51XXXXXXXXX · /seg on 51XXXXXXXXX\n• /ganado 51XXXXXXXXX [palabra]\n• /perdido 51XXXXXXXXX motivo\n• /fecha 51XXXXXXXXX dd-mm\n• /plantilla <nombre> 51XXXXXXXXX <Nombre> [proyecto]';

module.exports = { crear, PLANTILLAS_SEG, PLANTILLAS_EXTRA, BOTONES, AYUDA, validarTexto, TXT };
