// Agente de seguimiento de cotizaciones (HubSpot + correo + WhatsApp)
// Especificación: Obsidian 02_Wiki/Ventas_y_Clientes/Bot_Agente_Seguimiento_Cotizaciones.md
//
// Interruptores (Render):
//   HUBSPOT_TOKEN      token de la app privada de HubSpot (sin él, el agente no hace nada)
//   SEG_ACTIVO=si      enciende el ciclo automático (L–V 8:30 Lima). Por defecto APAGADO.
//   SEG_ENSAYO=no      envía de verdad. Por defecto ENSAYO: arma el plan y se lo muestra a Christian, sin enviar ni escribir en HubSpot.
//   SEG_PLANTILLAS=si  manda a revisión de Meta las 4 plantillas nuevas (ver PLANTILLAS_SEG).
const axios = require('axios');

const TOKEN = process.env.HUBSPOT_TOKEN || '';
const ACTIVO = process.env.SEG_ACTIVO === 'si';
const ENSAYO = process.env.SEG_ENSAYO !== 'no';
const PORTAL = '52415252';

const ETAPA = {
  interesado: '1507278479', cita: '1507278480', visita: '1507278481', enviada: '1507278482',
  negociacion: '1507278483', ganado: '1507278484', perdido: '1507278485'
};
const NOMBRE_ETAPA = Object.fromEntries(Object.entries(ETAPA).map(([k, v]) => [v, k]));
const ETAPAS_SEGUIMIENTO = [ETAPA.visita, ETAPA.enviada, ETAPA.negociacion];
const ETAPAS_ABIERTAS = [ETAPA.interesado, ETAPA.cita, ETAPA.visita, ETAPA.enviada, ETAPA.negociacion];
const PROPS = ['dealname', 'dealstage', 'amount', 'frente', 'codigo_cotizacion', 'proximo_paso', 'ultimo_contacto', 'whatsapp_cliente',
  'nombre_contacto', 'correo_contacto', 'fecha_envio_cotizacion', 'tipo_cotizacion', 'seguimiento_automatico', 'toques_seguimiento',
  'fecha_acordada_cliente', 'closedate', 'description'];

// Cadencia en días hábiles (Regla_Seguimiento_Cotizaciones). Toques 1-3 por cadencia; desde el 4.º, uno al mes.
const CADENCIA = { normal: [3, 7, 12], licitacion: [5, 10, 20] };
const MAX_TOQUES = 4;
const DIAS_MENSUAL = 30; // días calendario entre toques mensuales
const PLANTILLA_TOQUE = ['seguimiento_cotizacion_1', 'seguimiento_cotizacion_2', 'seguimiento_cotizacion_cierre'];
const PLANTILLA_MENSUAL = 'seguimiento_cotizacion_mensual';
const BOTONES = { revision: 'Sigue en revisión', llamar: 'Llámenme', no: 'Ya no lo necesito' };

const PLANTILLAS_SEG = [
  ['seguimiento_cotizacion_1', 'Hola {{1}}, le saluda Christian Gordillo de ProyTech Automatización. Le escribo por la cotización de {{2}} que le enviamos el {{3}}. ¿Pudo revisarla? Si tiene alguna duda o quiere ajustar el alcance, lo vemos juntos.', ['Diego', 'los tableros de Morropón', '3 de diciembre']],
  ['seguimiento_cotizacion_2', 'Hola {{1}}, retomo la cotización de {{2}}. Para reservarle fecha y precio, ¿qué le falta para darnos la orden? Si es el precio o el alcance, lo ajustamos.', ['Diego', 'los tableros de Morropón']],
  ['seguimiento_cotizacion_cierre', 'Hola {{1}}, ¿seguimos con la cotización de {{2}} o la dejamos en pausa por ahora? Si ya no la necesita, indíquenos y no volveremos a escribirle.', ['Diego', 'los tableros de Morropón']],
  [PLANTILLA_MENSUAL, 'Hola {{1}}, ¿salió el proyecto de {{2}}? Si se reactiva, con gusto actualizamos la cotización.', ['Diego', 'los tableros de Morropón']]
].map(([name, text, ej]) => ({ name, category: 'UTILITY', language: 'es', components: [
  { type: 'BODY', text, example: { body_text: [ej] } },
  { type: 'BUTTONS', buttons: Object.values(BOTONES).map(t => ({ type: 'QUICK_REPLY', text: t })) }] }));

// Feriados nacionales de Perú (se pueden sumar con FERIADOS_EXTRA=AAAA-MM-DD,AAAA-MM-DD)
const FERIADOS = new Set([
  '2026-01-01', '2026-04-02', '2026-04-03', '2026-05-01', '2026-06-07', '2026-06-29', '2026-07-23', '2026-07-28', '2026-07-29',
  '2026-08-06', '2026-08-30', '2026-10-08', '2026-11-01', '2026-12-08', '2026-12-09', '2026-12-25',
  '2027-01-01', '2027-03-25', '2027-03-26', '2027-05-01', '2027-06-07', '2027-06-29', '2027-07-23', '2027-07-28', '2027-07-29',
  '2027-08-06', '2027-08-30', '2027-10-08', '2027-11-01', '2027-12-08', '2027-12-09', '2027-12-25',
  ...(process.env.FERIADOS_EXTRA || '').split(',').map(x => x.trim()).filter(Boolean)
]);

// Un mensaje automático nunca puede comprometer precio, descuento, plazo, validez ni condiciones
const RX_COMPROMISO = /\bS\/|soles|precio|descuento|\bplazo|validez|vigencia|condiciones|mantener (el|las|los)|garant[ií]a|\d+\s*%|adelanto|pago/i;

// "Gracias", "ok", "recibido" o un emoji no cuentan como respuesta a la cotización (no reinician la cadencia)
const RX_TRIVIAL = /^(muchas |mil )?(gracias|ok(ey|ay)?|recibido|perfecto|listo|de acuerdo|conforme|entendido|buen d[ií]a|buenas( tardes| noches)?|saludos)?[\s.,!¡👍🙏🙌✅👌😊]*(gracias|saludos)?[\s.,!👍🙏]*$/i;

// ---------- Fechas (Lima) ----------
const fechaLima = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const minutoLima = () => { const p = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Lima', hour12: false }).split(':'); return Number(p[0]) * 60 + Number(p[1]); };
const sumarDias = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const esHabil = f => { const w = new Date(f + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !FERIADOS.has(f); };
function habilesEntre(desde, hasta) { // días hábiles en (desde, hasta]
  if (!desde || !hasta || hasta <= desde) return 0;
  let n = 0; for (let f = sumarDias(desde, 1); f <= hasta; f = sumarDias(f, 1)) if (esHabil(f)) n++;
  return n;
}
function siguienteHabil(f) { let x = sumarDias(f, 1); while (!esHabil(x)) x = sumarDias(x, 1); return x; }
const diasCalendario = (desde, hasta) => Math.round((Date.parse(hasta + 'T12:00:00Z') - Date.parse(desde + 'T12:00:00Z')) / 864e5);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = f => f ? `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}` : '';
const fechaCorta = f => f ? `${f.slice(8, 10)}-${MESES[Number(f.slice(5, 7)) - 1].slice(0, 3)}` : '';
const maxFecha = (...xs) => xs.filter(Boolean).sort().pop() || null;

// ---------- HubSpot ----------
function clienteHubSpot() {
  const hs = axios.create({ baseURL: 'https://api.hubapi.com', timeout: 20000, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } });
  const plano = d => ({ id: String(d.id), ...d.properties });
  return {
    async buscar(filters) {
      const out = []; let after;
      do {
        const r = await hs.post('/crm/v3/objects/deals/search', { filterGroups: [{ filters }], properties: PROPS, limit: 100, after });
        out.push(...r.data.results.map(plano)); after = r.data.paging?.next?.after;
      } while (after && out.length < 500);
      return out;
    },
    async actualizar(id, properties) { await hs.patch(`/crm/v3/objects/deals/${id}`, { properties }); },
    async crear(properties) { const r = await hs.post('/crm/v3/objects/deals', { properties: { pipeline: 'default', ...properties } }); return String(r.data.id); },
    async nota(id, texto) {
      try {
        await hs.post('/crm/v3/objects/notes', { properties: { hs_note_body: texto, hs_timestamp: new Date().toISOString() },
          associations: [{ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 214 }] }] });
      } catch (e) { console.error('HubSpot nota:', JSON.stringify(e.response?.data?.message || e.message).slice(0, 200)); }
    }
  };
}
const urlNegocio = id => `https://app.hubspot.com/contacts/${PORTAL}/record/0-3/${id}`;

// ---------- Módulo ----------
// deps: { db, correo, llamarModelo, extraerJSON, enviarWhatsApp, enviarPlantilla, aprobados, obtenerSesion, guardarSesion, ADMIN_PHONE, leerPdfBuffer, hs? }
function crear(deps) {
  const { db, correo, ADMIN_PHONE } = deps;
  const hs = deps.hs || (TOKEN ? clienteHubSpot() : null);
  const avisar = t => deps.enviarWhatsApp(ADMIN_PHONE, t);
  let corriendo = false;

  const telValido = t => /^\d{9,15}$/.test(String(t || ''));
  const primerNombre = n => String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || 'estimado(a)';
  const nombreCorto = d => String(d.dealname || d.codigo_cotizacion || 'su proyecto').split(/\s+[–-]\s+/).slice(1).join(' – ').replace(/\s*\(.*?\)\s*/g, ' ').trim() || d.dealname;
  const unir = xs => xs.length <= 1 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];
  const codigoBase = c => (String(c || '').match(/COT[-_ ][A-Z0-9][A-Z0-9_-]*/i)?.[0] || '').replace(/[-_ ]R\d+$/i, '').toUpperCase();

  async function estado() { return (await db.cargarJSON('seguimiento/estado.json')) || { negocios: {}, enviadosHoy: {} }; }
  const guardarEstado = e => db.guardarJSON('seguimiento/estado.json', e);
  const rutaPlan = f => `seguimiento/plan-${f}.json`;

  async function abiertosConSeguimiento() {
    const lista = await hs.buscar([{ propertyName: 'pipeline', operator: 'EQ', value: 'default' }, { propertyName: 'dealstage', operator: 'IN', values: ETAPAS_SEGUIMIENTO }]);
    return lista.filter(d => d.seguimiento_automatico === 'si');
  }
  async function abiertosDeTel(tel) {
    return hs.buscar([{ propertyName: 'whatsapp_cliente', operator: 'EQ', value: tel }, { propertyName: 'dealstage', operator: 'IN', values: ETAPAS_ABIERTAS }]);
  }

  // Agrupa negocios por cliente: un solo mensaje por WhatsApp aunque tenga varias cotizaciones
  function agrupar(deals) {
    const g = new Map();
    for (const d of deals) { const k = telValido(d.whatsapp_cliente) ? d.whatsapp_cliente : `negocio:${d.id}`; if (!g.has(k)) g.set(k, []); g.get(k).push(d); }
    return [...g.entries()].map(([clave, negocios]) => ({ clave, tel: telValido(clave) ? clave : null, negocios }));
  }

  // ---------- Contexto: WhatsApp + correo ----------
  async function contextoWhatsApp(tel) {
    if (!tel) return { lineas: [], ultimoCliente: null, ultimoNuestro: null, ultimoClienteMs: 0 };
    const msgs = await db.mensajesConFecha(tel, 50);
    let ultimoCliente = null, ultimoNuestro = null, ultimoClienteMs = 0;
    const lineas = msgs.filter(m => m.creado && Date.now() - Date.parse(m.creado) < 60 * 864e5).map(m => {
      const f = fechaLima(Date.parse(m.creado));
      if (m.rol === 'user') { if (!RX_TRIVIAL.test(String(m.contenido || '').trim())) ultimoCliente = maxFecha(ultimoCliente, f); ultimoClienteMs = Math.max(ultimoClienteMs, Date.parse(m.creado)); }
      else ultimoNuestro = maxFecha(ultimoNuestro, f);
      return `[${f}] ${m.rol === 'user' ? 'Cliente' : 'ProyTech'}: ${String(m.contenido || '').replace(/\s+/g, ' ').slice(0, 300)}`;
    });
    return { lineas: lineas.slice(-25), ultimoCliente, ultimoNuestro, ultimoClienteMs };
  }
  function criterioCorreo(grupo) {
    const d = grupo.negocios.find(x => x.correo_contacto) || grupo.negocios[0];
    const mail = (d.correo_contacto || '').toLowerCase();
    return { clave: grupo.clave, correo: mail || null, dominio: mail.split('@')[1] || null, codigo: codigoBase(grupo.negocios.map(x => x.codigo_cotizacion).find(c => codigoBase(c))) || null };
  }
  function resumirCorreos(hilos, grupo) {
    const mails = new Set(grupo.negocios.map(d => (d.correo_contacto || '').toLowerCase()).filter(Boolean));
    let ultimoCliente = null, ultimoNuestro = null;
    const lineas = (hilos || []).map(h => {
      const f = h.fecha ? fechaLima(Date.parse(h.fecha)) : null;
      const delCliente = !h.enviado && (mails.has(h.de.toLowerCase()) || [...mails].some(m => h.de.toLowerCase().endsWith('@' + m.split('@')[1])));
      if (delCliente) ultimoCliente = maxFecha(ultimoCliente, f); else if (h.enviado) ultimoNuestro = maxFecha(ultimoNuestro, f);
      return `[${f}] ${h.enviado ? 'ENVIADO por ProyTech a ' + h.para : 'RECIBIDO de ' + h.de} · Asunto: ${h.asunto}${h.adjuntos?.length ? ' · Adjuntos: ' + h.adjuntos.join(', ') : ''}\n${String(h.texto || '').trim().slice(0, 700)}`;
    });
    return { lineas, ultimoCliente, ultimoNuestro };
  }

  // ---------- Cadencia (la calcula el código, no la IA) ----------
  function cadencia(grupo, ctx, est, hoy) {
    const negs = grupo.negocios;
    const tipo = negs.some(d => d.tipo_cotizacion === 'licitacion') ? 'licitacion' : 'normal';
    const envio = maxFecha(...negs.map(d => d.fecha_envio_cotizacion));
    const ultimaRespuesta = maxFecha(ctx.wa.ultimoCliente, ctx.mail.ultimoCliente);
    const ultimoNuestro = maxFecha(ctx.wa.ultimoNuestro, ctx.mail.ultimoNuestro);
    const ultimoToque = maxFecha(...negs.map(d => est.negocios[d.id]?.ultimoToque));
    // Si el cliente respondió después del último toque registrado, se reinicia el conteo
    let toques = Math.max(0, ...negs.map(d => Number(d.toques_seguimiento) || 0));
    if (ultimoToque && ultimaRespuesta && ultimaRespuesta > ultimoToque) toques = 0;
    const base = maxFecha(envio, ultimaRespuesta) || ultimoNuestro;
    const fechaAcordada = maxFecha(...negs.map(d => d.fecha_acordada_cliente));
    const habiles = base ? habilesEntre(base, hoy) : 0;
    const r = { tipo, envio, base, habiles, toques, ultimaRespuesta, ultimoNuestro, ultimoToque, fechaAcordada, toca: false, motivo: '', plantilla: null, numero: toques + 1 };
    const ultimaPlantilla = negs.map(d => est.negocios[d.id]?.ultimaPlantilla).find(Boolean) || null;
    if (!base) { r.motivo = 'sin fecha de envío ni conversación'; return r; }
    if (ultimoToque === hoy || est.enviadosHoy?.[grupo.clave] === hoy) { r.motivo = 'ya se le escribió hoy'; return r; }
    if (fechaAcordada && fechaAcordada >= base) {
      const dia = siguienteHabil(fechaAcordada);
      if (hoy < dia) { r.motivo = `fecha acordada con el cliente: ${fechaCorta(fechaAcordada)} → seguimiento el ${fechaCorta(dia)}`; return r; }
      if (ultimoToque && ultimoToque >= dia) { r.motivo = 'ya se hizo el seguimiento de la fecha acordada'; }
      else { r.toca = true; r.motivo = `pasó la fecha acordada (${fechaCorta(fechaAcordada)})`; }
    }
    if (!r.toca) {
      if (ultimoNuestro && habilesEntre(ultimoNuestro, hoy) < 2) { r.motivo = `le escribimos el ${fechaCorta(ultimoNuestro)} (hace menos de 2 días hábiles)`; return r; }
      const dias = CADENCIA[tipo];
      if (toques < dias.length) {
        if (habiles >= dias[toques]) { r.toca = true; r.motivo = `día hábil ${habiles} desde ${ultimaRespuesta && ultimaRespuesta >= (envio || '') ? 'la última respuesta' : 'el envío'} (toca el toque ${toques + 1}: día ${dias[toques]}, ${tipo})`; }
        else r.motivo = `día hábil ${habiles} de ${dias[toques]} para el toque ${toques + 1} (${tipo})`;
      } else {
        const desde = ultimoToque || base;
        const dc = diasCalendario(desde, hoy);
        if (dc >= DIAS_MENSUAL) { r.toca = true; r.motivo = `toque mensual (${dc} días desde el último)`; }
        else r.motivo = `ya van ${toques} toques sin respuesta: el próximo es mensual (faltan ${DIAS_MENSUAL - dc} días)`;
      }
    }
    if (r.toca) {
      let p = toques < PLANTILLA_TOQUE.length ? PLANTILLA_TOQUE[toques] : PLANTILLA_MENSUAL;
      if (p === ultimaPlantilla) p = p === PLANTILLA_MENSUAL ? PLANTILLA_TOQUE[1] : (PLANTILLA_TOQUE[PLANTILLA_TOQUE.indexOf(p) + 1] || PLANTILLA_MENSUAL);
      r.plantilla = p;
      if (toques >= MAX_TOQUES && !/mensual/.test(r.motivo)) r.motivo += ' (máximo de toques alcanzado: modo mensual)';
    }
    return r;
  }

  // ---------- La IA decide el estado real ----------
  async function decidir(grupo, ctx, cad, hoy) {
    const negs = grupo.negocios.map(d => `• ${d.dealname} | código ${d.codigo_cotizacion || '-'} | etapa ${NOMBRE_ETAPA[d.dealstage] || d.dealstage} | S/ ${d.amount || '-'} sin IGV | tipo ${d.tipo_cotizacion || 'normal'} | enviada ${d.fecha_envio_cotizacion || '-'} | fecha acordada ${d.fecha_acordada_cliente || '-'} | toques ${d.toques_seguimiento || 0}\n  Próximo paso (CRM): ${d.proximo_paso || '-'}\n  Último contacto (CRM): ${d.ultimo_contacto || '-'}`).join('\n');
    const system = `Hoy es ${hoy} (Lima). Eres el agente de seguimiento de cotizaciones de ProyTech Automatización (ingeniería eléctrica y automatización industrial, Lima). Christian Gordillo es el gerente.
Lees lo que pasó con una o varias cotizaciones de UN mismo cliente (CRM, WhatsApp y correo) y decides el ESTADO REAL. Reglas:
- "Gracias", "ok", "recibido" o un emoji NO son respuesta a la cotización: el estado sigue siendo esperando_cliente.
- cliente_respondio: el cliente escribió algo de fondo (pregunta, comentario, avance) y nadie de ProyTech le contestó después.
- cliente_dio_fecha: el cliente indicó cuándo decide o cuándo le escribamos (pon esa fecha en fecha_acordada, AAAA-MM-DD; si dice "febrero", el primer día hábil de ese mes).
- pidio_cambios: pidió ajustar precio, alcance, plazo o una nueva revisión.
- dijo_no: dijo claramente que no sigue, que eligió a otro o que el proyecto se canceló.
- requiere_christian: hay algo que solo Christian puede resolver (precio, descuento, plazo, condición, reclamo, una duda técnica de fondo) o el contexto es confuso.
- esperando_cliente: ProyTech fue el último en escribir algo de fondo y el cliente no ha contestado.
El campo "mensaje" es un borrador de WhatsApp para el cliente: trátelo SIEMPRE de usted (nunca "tú", "te", "tu", "tienes", "puedes"), máximo 3 líneas, sin precios, descuentos, plazos, validez ni condiciones (NO repitas ofertas que estén en el CRM como "mantener el precio" o "mantener condiciones": eso lo decide Christian), sin presionar, que aporte algo (un dato de su proyecto, una opción o una pregunta concreta sobre su fecha de decisión). Si son varias cotizaciones, nómbralas todas en un solo mensaje. No afirmes avances, stock, fabricación ni entregas ("tenemos listos…") y no metas datos técnicos (modelos, amperajes, marcas): el detalle técnico lo ve Christian. Si el negocio está en etapa "visita" (aún sin cotización), pide con amabilidad la información pendiente para poder cotizar, sin repetir las preguntas técnicas. No saludes con "Estimado". Termina con "Christian – ProyTech".
"proximo_paso": una línea para el CRM (qué hacer y cuándo).
"confianza": alta solo si el estado es claro con la información dada.
Devuelve SOLO JSON con este formato:
{"estado":"esperando_cliente|cliente_respondio|cliente_dio_fecha|pidio_cambios|dijo_no|requiere_christian","ultimo_contacto":{"fecha":"AAAA-MM-DD","canal":"correo|whatsapp","quien":"cliente|christian|bot","resumen":"máx. 120 caracteres"},"fecha_acordada":"AAAA-MM-DD o null","motivo":"por qué, en una línea","proximo_paso":"...","mensaje":"...","confianza":"alta|media|baja"}`;
    const user = `CLIENTE: ${grupo.negocios[0].nombre_contacto || '-'} · WhatsApp ${grupo.tel || 'NO REGISTRADO'} · correo ${grupo.negocios[0].correo_contacto || '-'}
NEGOCIOS EN EL CRM:
${negs}

CADENCIA (calculada): ${cad.motivo}. Último mensaje nuestro: ${cad.ultimoNuestro || '-'}. Última respuesta del cliente: ${cad.ultimaRespuesta || '-'}.

WHATSAPP (más antiguo primero; "ProyTech" incluye lo que Christian escribe desde la app y lo que envía el bot):
${ctx.wa.lineas.join('\n') || '(sin mensajes)'}

CORREO (último mensaje de cada hilo, más reciente primero):
${ctx.mail.lineas.join('\n---\n') || '(sin correos encontrados)'}`;
    try {
      const crudo = await deps.llamarModelo(system, [{ role: 'user', content: user }, { role: 'assistant', content: '{' }], 700, 1, { interna: true });
      const j = deps.extraerJSON('{' + crudo);
      if (!j || !j.estado) throw new Error('JSON sin estado');
      if (j.fecha_acordada && !/^\d{4}-\d{2}-\d{2}$/.test(j.fecha_acordada)) j.fecha_acordada = null;
      if (j.mensaje && deps.limpiarTexto) j.mensaje = deps.limpiarTexto(j.mensaje);
      return j;
    } catch (e) {
      console.error('Seguimiento IA:', e.message);
      return { estado: 'requiere_christian', motivo: 'la IA no pudo analizar este caso (' + e.message + ')', confianza: 'baja', mensaje: '', proximo_paso: '', ultimo_contacto: null, fecha_acordada: null };
    }
  }

  function decidirAccion(grupo, cad, ia) {
    if (ia.estado === 'dijo_no') return ia.confianza === 'alta' ? 'perdido' : 'avisar';
    if (['pidio_cambios', 'requiere_christian', 'cliente_respondio'].includes(ia.estado)) return 'avisar';
    if (ia.estado === 'cliente_dio_fecha' && ia.fecha_acordada && ia.fecha_acordada > fechaLima()) return 'fecha';
    if (!cad.toca) return 'nada';
    if (ia.confianza !== 'alta') return 'avisar';
    if (RX_COMPROMISO.test(ia.mensaje || '')) { ia.motivo = (ia.motivo || '') + ' · el borrador menciona precio, plazo o condiciones: lo revisas tú'; return 'avisar'; }
    if (!grupo.tel) return 'sin_whatsapp';
    return 'enviar';
  }

  // ---------- Ciclo diario ----------
  // modo: 'real' (escribe en HubSpot y deja el plan de envíos), 'ensayo' (no escribe ni envía; solo informa), 'vista' (igual que ensayo, para /seg)
  async function ciclo(modo = ENSAYO ? 'ensayo' : 'real') {
    if (!hs) return { error: 'falta HUBSPOT_TOKEN' };
    const hoy = process.env.SEG_HOY_PRUEBA || fechaLima();
    const est = await estado();
    const grupos = agrupar(await abiertosConSeguimiento());
    const hilos = await correo.contextoCotizaciones(grupos.map(criterioCorreo)).catch(e => { console.error('Correo seguimiento:', e.message); return {}; });
    const informe = [];
    const plan = (await db.cargarJSON(rutaPlan(hoy))) || [];
    for (const g of grupos) {
      const ctx = { wa: await contextoWhatsApp(g.tel), mail: resumirCorreos(hilos[g.clave], g) };
      const cad = cadencia(g, ctx, est, hoy);
      const ia = await decidir(g, ctx, cad, hoy);
      const accion = decidirAccion(g, cad, ia);
      const fila = { clave: g.clave, tel: g.tel, cliente: g.negocios[0].nombre_contacto, negocios: g.negocios.map(d => ({ id: d.id, nombre: d.dealname, codigo: d.codigo_cotizacion })), cadencia: cad, ia, accion };
      informe.push(fila);
      if (modo !== 'real') continue;
      // 1) HubSpot siempre
      for (const d of g.negocios) {
        const props = {};
        if (ia.ultimo_contacto?.fecha) props.ultimo_contacto = `${fechaCorta(ia.ultimo_contacto.fecha)} ${ia.ultimo_contacto.canal || ''} (${ia.ultimo_contacto.quien || ''}): ${ia.ultimo_contacto.resumen || ''}`.slice(0, 500);
        if (ia.proximo_paso) props.proximo_paso = (ia.estado === 'pidio_cambios' && !/^ajustar cotizaci/i.test(ia.proximo_paso) ? 'Ajustar cotización: ' : '') + ia.proximo_paso.slice(0, 400);
        if (ia.fecha_acordada) props.fecha_acordada_cliente = ia.fecha_acordada;
        if (cad.toques === 0 && Number(d.toques_seguimiento) > 0) props.toques_seguimiento = '0'; // el cliente respondió: se reinicia
        if (accion === 'perdido') Object.assign(props, { dealstage: ETAPA.perdido, closed_lost_reason: (ia.motivo || 'El cliente indicó que no sigue').slice(0, 250), seguimiento_automatico: 'no' });
        try { if (Object.keys(props).length) await hs.actualizar(d.id, props); } catch (e) { console.error('HubSpot actualizar', d.id, JSON.stringify(e.response?.data?.message || e.message)); }
      }
      // 2) Plan de envío (sale entre 9:30 y 12:00 si Christian no lo apaga)
      if (accion === 'enviar' && !plan.some(p => p.clave === g.clave)) {
        plan.push({ clave: g.clave, tel: g.tel, negocios: g.negocios.map(d => d.id), nombre: primerNombre(g.negocios[0].nombre_contacto),
          proyecto: unir(g.negocios.map(nombreCorto)), fechaEnvio: fechaLarga(cad.envio), plantilla: cad.plantilla, texto: ia.mensaje, numero: cad.numero,
          creado: Date.now(), estado: 'pendiente' });
      }
    }
    if (modo === 'real') await db.guardarJSON(rutaPlan(hoy), plan);
    if (modo !== 'vista') await avisar(textoInforme(informe, modo));
    console.log(JSON.stringify({ evento: 'seguimiento_ciclo', modo, grupos: grupos.length, enviar: informe.filter(f => f.accion === 'enviar').length }));
    return { modo, hoy, informe };
  }

  function textoInforme(informe, modo) {
    const ic = { enviar: '📤', avisar: '⚠️', perdido: '❌', fecha: '📅', sin_whatsapp: '📵', nada: '⏳' };
    const cab = modo === 'real' ? `🤝 *Seguimiento de cotizaciones* (${fechaCorta(fechaLima())})\nLos 📤 salen entre 9:30 y 12:00. Para frenar uno: */seg off <tel>*` :
      `🧪 *ENSAYO seguimiento de cotizaciones* (${fechaCorta(fechaLima())})\nNo se envía nada ni se escribe en HubSpot. Esto es lo que haría:`;
    const filas = informe.map(f => {
      const nombres = f.negocios.map(n => n.nombre.replace(/\s*\(.*?\)/g, '')).join(' · ');
      let t = `${ic[f.accion] || '•'} *${f.cliente || '-'}*${f.tel ? ' +' + f.tel : ''} — ${nombres}\n   Estado: ${f.ia.estado} (${f.ia.confianza}). ${f.ia.motivo || ''}\n   Cadencia: ${f.cadencia.motivo}`;
      if (f.accion === 'enviar') t += `\n   Enviaría: ${f.cadencia.plantilla} (si la ventana de 24 h está cerrada) o este texto:\n   "${(f.ia.mensaje || '').slice(0, 400)}"`;
      if (f.accion === 'avisar') t += `\n   👉 Te toca a ti. Borrador: "${(f.ia.mensaje || '-').slice(0, 300)}"`;
      if (f.accion === 'sin_whatsapp') t += `\n   👉 Toca seguimiento pero no hay WhatsApp en HubSpot: por correo o llamada. Borrador: "${(f.ia.mensaje || '-').slice(0, 300)}"`;
      if (f.accion === 'perdido') t += `\n   👉 ${modo === 'real' ? 'Lo moví a Perdido' : 'Lo movería a Perdido'}.`;
      if (f.accion === 'fecha') t += `\n   👉 Fecha acordada: ${f.ia.fecha_acordada}${modo === 'real' ? ' (guardada en HubSpot)' : ''}.`;
      return t;
    });
    return [cab, ...filas].join('\n\n').slice(0, 3900) || cab + '\nSin negocios con seguimiento automático.';
  }

  // ---------- Envío (9:30–12:00, solo modo real) ----------
  async function despachar() {
    if (!hs || ENSAYO) return { enviados: 0 };
    const hoy = fechaLima(); const m = minutoLima();
    if (!esHabil(hoy) || m < 9 * 60 + 30 || m >= 12 * 60) return { enviados: 0 };
    const plan = (await db.cargarJSON(rutaPlan(hoy))) || [];
    const est = await estado(); est.enviadosHoy = est.enviadosHoy || {};
    let enviados = 0;
    for (const p of plan.filter(x => x.estado === 'pendiente')) {
      try {
        // Re-verificar: seguimiento sigue encendido, el cliente no escribió desde que se armó el plan, Christian no está atendiendo el chat
        const vivos = (await abiertosDeTel(p.tel)).filter(d => p.negocios.includes(d.id) && d.seguimiento_automatico === 'si' && ETAPAS_SEGUIMIENTO.includes(d.dealstage));
        if (!vivos.length) { p.estado = 'cancelado'; p.motivo = 'seguimiento apagado o negocio cerrado'; continue; }
        if (est.enviadosHoy[p.clave] === hoy) { p.estado = 'cancelado'; p.motivo = 'ya se le escribió hoy'; continue; }
        const wa = await contextoWhatsApp(p.tel);
        if (wa.ultimoClienteMs > p.creado) { p.estado = 'cancelado'; p.motivo = 'el cliente escribió después del plan'; await avisar(`🤝 No envié el seguimiento a ${p.nombre} (+${p.tel}): escribió hoy. Revisa el chat.`); continue; }
        const s = await deps.obtenerSesion(p.tel);
        if (s.pausadoHasta && s.pausadoHasta > Date.now()) { p.estado = 'cancelado'; p.motivo = 'Christian está atendiendo el chat'; continue; }
        const ventanaAbierta = wa.ultimoClienteMs && Date.now() - wa.ultimoClienteMs < 23 * 36e5;
        let ok = false, registro;
        deps.aprobados.add(p.tel);
        try {
          if (ventanaAbierta && p.texto) { ok = !!(await deps.enviarWhatsApp(p.tel, p.texto)); registro = p.texto; }
          else {
            const extras = p.plantilla === 'seguimiento_cotizacion_1' ? [p.proyecto, p.fechaEnvio || 'días pasados'] : [p.proyecto];
            ok = await deps.enviarPlantilla(p.tel, p.plantilla, p.nombre, extras);
            registro = `[Plantilla ${p.plantilla} · ${p.proyecto}]`;
          }
        } finally { deps.aprobados.delete(p.tel); }
        if (!ok) { p.estado = 'error'; await avisar(`⚠️ No pude enviar el seguimiento a ${p.nombre} (+${p.tel}). Revisa los logs.`); continue; }
        p.estado = 'enviado'; p.enviado = Date.now(); enviados++;
        est.enviadosHoy[p.clave] = hoy;
        await db.guardarMensaje(p.tel, 'assistant', registro);
        s.historial = [...(s.historial || []), { role: 'assistant', content: registro }].slice(-30); await deps.guardarSesion(s);
        for (const d of vivos) {
          est.negocios[d.id] = { ...(est.negocios[d.id] || {}), ultimoToque: hoy, ultimaPlantilla: ventanaAbierta ? 'texto' : p.plantilla, ultimoTexto: registro.slice(0, 300) };
          try {
            await hs.actualizar(d.id, { toques_seguimiento: String((Number(d.toques_seguimiento) || 0) + 1), ultimo_contacto: `${fechaCorta(hoy)} WhatsApp (bot): seguimiento ${p.numero} enviado` });
            await hs.nota(d.id, `Seguimiento automático ${p.numero} por WhatsApp (${ventanaAbierta ? 'texto libre' : 'plantilla ' + p.plantilla}):\n${registro}`);
          } catch (e) { console.error('HubSpot tras envío', d.id, e.message); }
        }
        await new Promise(r => setTimeout(r, 2000));
      } catch (e) { p.estado = 'error'; console.error('Despachar', p.tel, e.message); }
    }
    for (const k of Object.keys(est.enviadosHoy)) if (est.enviadosHoy[k] < sumarDias(hoy, -7)) delete est.enviadosHoy[k];
    await db.guardarJSON(rutaPlan(hoy), plan); await guardarEstado(est);
    if (enviados) await avisar(`🤝 Seguimientos enviados hoy: ${plan.filter(p => p.estado === 'enviado').map(p => `${p.nombre} (+${p.tel})`).join(', ')}`);
    return { enviados };
  }

  // ---------- Cotización nueva: el bot se entera solo ----------
  async function registrarCotizacion({ codigo, fecha, correoContacto, nombreContacto, tel, monto, empresa, origen }) {
    const base = codigoBase(codigo);
    if (!base) return null;
    const todos = await hs.buscar([{ propertyName: 'pipeline', operator: 'EQ', value: 'default' }]);
    const existe = todos.find(d => codigoBase(d.codigo_cotizacion) === base);
    if (ENSAYO) {
      await avisar(`🧪 (ensayo) Detecté la cotización *${codigo}* (${origen}). ${existe ? `Actualizaría el negocio "${existe.dealname}": fecha de envío ${fecha} y toques a 0.` : `Crearía el negocio en "Cotización enviada"${empresa ? ' para ' + empresa : ''}${monto ? ' por S/ ' + monto : ''}.`}`);
      return null;
    }
    if (existe) {
      const props = { codigo_cotizacion: codigo, fecha_envio_cotizacion: fecha, toques_seguimiento: '0' };
      if (tel && !existe.whatsapp_cliente) props.whatsapp_cliente = tel;
      if (correoContacto && !existe.correo_contacto) props.correo_contacto = correoContacto;
      if ([ETAPA.interesado, ETAPA.cita, ETAPA.visita].includes(existe.dealstage)) props.dealstage = ETAPA.enviada;
      await hs.actualizar(existe.id, props);
      await avisar(`🤝 Actualicé *${existe.dealname}* con la nueva revisión ${codigo} (enviada ${fechaCorta(fecha)}). Reinicié los toques de seguimiento.\n${urlNegocio(existe.id)}`);
      return existe.id;
    }
    const props = { dealname: `${empresa || correoContacto?.split('@')[1] || 'Cliente'} – ${codigo}`, dealstage: ETAPA.enviada, codigo_cotizacion: codigo,
      fecha_envio_cotizacion: fecha, tipo_cotizacion: 'normal', seguimiento_automatico: 'si', toques_seguimiento: '0', frente: 'servicios' };
    if (monto) props.amount = String(monto);
    if (correoContacto) props.correo_contacto = correoContacto;
    if (nombreContacto) props.nombre_contacto = nombreContacto;
    if (tel) props.whatsapp_cliente = tel;
    const id = await hs.crear(props);
    await avisar(`🤝 Registré la *${codigo}* de ${empresa || correoContacto || 'un cliente'}${monto ? ' por S/ ' + Number(monto).toLocaleString('es-PE') : ''} en HubSpot (Cotización enviada).\n¿Es normal o licitación?${tel ? '' : ' ¿WhatsApp del contacto?'} Corrígelo en ${urlNegocio(id)}`);
    return id;
  }

  async function datosDePdf(pdf) {
    if (!deps.leerPdfBuffer) return {};
    try {
      const leido = await deps.leerPdfBuffer(pdf.contenido, pdf.nombre);
      const texto = String(leido?.texto || '').slice(0, 6000);
      if (!texto) return {};
      const crudo = await deps.llamarModelo('Extrae de esta cotización de ProyTech Automatización: razón social del CLIENTE (no ProyTech), nombre de la persona de contacto y el TOTAL SIN IGV en soles (número). Devuelve SOLO JSON {"empresa":"","contacto":"","monto":null}.',
        [{ role: 'user', content: texto }, { role: 'assistant', content: '{' }], 200, 1, { interna: true });
      const j = deps.extraerJSON('{' + crudo) || {};
      return { empresa: j.empresa || null, contacto: j.contacto || null, monto: Number(j.monto) > 0 ? Number(j.monto) : null };
    } catch (e) { console.error('PDF cotización:', e.message); return {}; }
  }

  async function detectarNuevas() {
    if (!hs) return 0;
    const lista = await correo.cotizacionesEnviadas(new Date(Date.now() - 2 * 864e5));
    let n = 0;
    for (const m of lista) {
      const clave = (ENSAYO ? 'cotens:' : 'cot:') + m.id;
      if (await db.plazoProcesado(clave)) continue;
      const codigo = (m.pdfs.map(p => p.nombre).concat(m.asunto).join(' ').match(/COT[-_ ][A-Z0-9][A-Z0-9_-]*(?:[ _-]R\d+)?/i)?.[0] || '').replace(/_/g, '-').replace(/\.pdf$/i, '');
      if (codigo) {
        const extra = await datosDePdf(m.pdfs[0]);
        await registrarCotizacion({ codigo, fecha: fechaLima(m.fecha ? m.fecha.getTime() : Date.now()), correoContacto: m.para[0] || null,
          nombreContacto: extra.contacto || m.nombrePara || null, monto: extra.monto, empresa: extra.empresa, origen: 'correo enviado' });
        n++;
      }
      await db.marcarCorreo(clave, codigo || 'sin código');
    }
    return n;
  }

  // Christian envía un PDF de cotización por WhatsApp desde la app (eco)
  async function ecoDocumento(tel, nombreArchivo) {
    if (!ACTIVO || !hs || !/COT[-_ ]/i.test(nombreArchivo || '')) return;
    const codigo = nombreArchivo.match(/COT[-_ ][A-Z0-9][A-Z0-9_-]*(?:[ _-]R\d+)?/i)[0].replace(/_/g, '-');
    const s = await deps.obtenerSesion(tel);
    await registrarCotizacion({ codigo, fecha: fechaLima(), tel, nombreContacto: s.nombre || null, origen: 'WhatsApp desde la app' }).catch(e => console.error('Eco cotización:', e.message));
  }

  // ---------- Botones de las plantillas ----------
  const esBoton = t => Object.values(BOTONES).some(b => b.toLowerCase() === String(t || '').trim().toLowerCase());
  async function boton(tel, texto) {
    if (!hs) return false;
    const negs = (await abiertosDeTel(tel)).filter(d => ETAPAS_SEGUIMIENTO.includes(d.dealstage));
    if (!negs.length) return false;
    const t = texto.trim().toLowerCase(); const nombre = primerNombre(negs[0].nombre_contacto);
    const proyecto = unir(negs.map(nombreCorto));
    let respuesta;
    if (t === BOTONES.no.toLowerCase()) {
      for (const d of negs) await hs.actualizar(d.id, { dealstage: ETAPA.perdido, closed_lost_reason: 'El cliente respondió "Ya no lo necesito" al seguimiento', seguimiento_automatico: 'no' }).catch(e => console.error(e.message));
      respuesta = `Entendido, ${nombre}. Gracias por avisarnos. Quedamos a su disposición para lo que necesite más adelante.`;
      await avisar(`❌ ${nombre} (+${tel}) respondió "Ya no lo necesito" a ${proyecto}. Lo pasé a Perdido.`);
    } else if (t === BOTONES.llamar.toLowerCase()) {
      respuesta = `Gracias, ${nombre}. Le avisamos a Christian para que le llame.`;
      await avisar(`📞 *URGENTE: ${nombre} (+${tel}) pide que le llames* por ${proyecto}.\nhttps://wa.me/${tel}`);
      for (const d of negs) await hs.actualizar(d.id, { proximo_paso: `LLAMAR HOY: el cliente pidió llamada (${fechaCorta(fechaLima())})` }).catch(() => {});
    } else {
      respuesta = `Gracias por confirmarnos, ${nombre}. ¿Para qué fecha aproximada estarían tomando la decisión? Así le escribimos en el momento oportuno.`;
      await avisar(`🤝 ${nombre} (+${tel}) respondió "Sigue en revisión" a ${proyecto}. Le pregunté la fecha de decisión.`);
    }
    deps.aprobados.add(tel);
    try { await deps.enviarWhatsApp(tel, respuesta); } finally { deps.aprobados.delete(tel); }
    await db.guardarMensaje(tel, 'assistant', respuesta);
    const s = await deps.obtenerSesion(tel); s.historial = [...(s.historial || []), { role: 'user', content: texto }, { role: 'assistant', content: respuesta }].slice(-30); await deps.guardarSesion(s);
    return true;
  }

  // ---------- Comandos de Christian (desde el 993) ----------
  async function comando(texto) {
    const t = texto.trim();
    if (!/^\/(seg|ganado|perdido|fecha)\b/i.test(t)) return false;
    if (!hs) { await avisar('El seguimiento de cotizaciones aún no tiene acceso a HubSpot: falta HUBSPOT_TOKEN en Render.'); return true; }
    let m;
    if (/^\/seg$/i.test(t)) {
      const hoy = fechaLima();
      const plan = (await db.cargarJSON(rutaPlan(hoy))) || [];
      if (plan.length) { await avisar(`🤝 *Plan de hoy*\n${plan.map(p => `• ${p.nombre} +${p.tel} — ${p.proyecto} · ${p.estado}${p.motivo ? ' (' + p.motivo + ')' : ''}\n  ${p.plantilla} / "${(p.texto || '').slice(0, 250)}"`).join('\n')}`); return true; }
      await avisar('Revisando las cotizaciones abiertas (tarda ~1 min)…');
      const r = await ciclo('vista');
      await avisar(textoInforme(r.informe || [], 'vista'));
      return true;
    }
    if ((m = t.match(/^\/seg\s+(on|off)\s+\+?(\d{9,15})$/i))) {
      const negs = await abiertosDeTel(m[2]);
      if (!negs.length) { await avisar(`No encuentro negocios abiertos con WhatsApp ${m[2]} en HubSpot.`); return true; }
      for (const d of negs) await hs.actualizar(d.id, { seguimiento_automatico: m[1].toLowerCase() === 'on' ? 'si' : 'no' });
      if (m[1].toLowerCase() === 'off') {
        const hoy = fechaLima(); const plan = (await db.cargarJSON(rutaPlan(hoy))) || [];
        plan.filter(p => p.tel === m[2] && p.estado === 'pendiente').forEach(p => { p.estado = 'cancelado'; p.motivo = '/seg off'; });
        await db.guardarJSON(rutaPlan(hoy), plan);
      }
      await avisar(`🤝 Seguimiento automático ${m[1].toLowerCase() === 'on' ? 'ENCENDIDO' : 'APAGADO'} para +${m[2]}: ${negs.map(d => d.dealname).join(' · ')}`);
      return true;
    }
    if ((m = t.match(/^\/ganado\s+\+?(\d{9,15})(?:\s+(.+))?$/i))) {
      const negs = await abiertosDeTel(m[1]);
      const filtro = m[2] ? negs.filter(d => d.id === m[2].trim() || (d.codigo_cotizacion || '').toLowerCase().includes(m[2].trim().toLowerCase()) || d.dealname.toLowerCase().includes(m[2].trim().toLowerCase())) : negs;
      if (!filtro.length) { await avisar(`No encuentro negocios abiertos de +${m[1]}${m[2] ? ' que coincidan con "' + m[2] + '"' : ''}.`); return true; }
      if (filtro.length > 1) { await avisar(`+${m[1]} tiene ${filtro.length} negocios abiertos. ¿Cuál ganaste? Escribe */ganado ${m[1]} <palabra>*:\n${filtro.map(d => `• ${d.dealname} (${d.codigo_cotizacion || d.id})`).join('\n')}`); return true; }
      await hs.actualizar(filtro[0].id, { dealstage: ETAPA.ganado, seguimiento_automatico: 'no', closedate: new Date().toISOString() });
      const s = await deps.obtenerSesion(m[1]); s.etapa = 'ganado'; s.proximoSeguimiento = null; await deps.guardarSesion(s);
      await avisar(`🏆 ¡Ganado! ${filtro[0].dealname}${filtro[0].amount ? ' · S/ ' + Number(filtro[0].amount).toLocaleString('es-PE') : ''}\n${urlNegocio(filtro[0].id)}`);
      return true;
    }
    if ((m = t.match(/^\/perdido\s+\+?(\d{9,15})\s+([\s\S]+)$/i))) {
      const negs = await abiertosDeTel(m[1]);
      if (!negs.length) { await avisar(`No encuentro negocios abiertos de +${m[1]}.`); return true; }
      for (const d of negs) await hs.actualizar(d.id, { dealstage: ETAPA.perdido, closed_lost_reason: m[2].trim().slice(0, 250), seguimiento_automatico: 'no' });
      await avisar(`❌ Marcado como perdido (${m[2].trim()}): ${negs.map(d => d.dealname).join(' · ')}`);
      return true;
    }
    if ((m = t.match(/^\/fecha\s+\+?(\d{9,15})\s+(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/i))) {
      const negs = (await abiertosDeTel(m[1])).filter(d => ETAPAS_SEGUIMIENTO.includes(d.dealstage));
      if (!negs.length) { await avisar(`No encuentro cotizaciones abiertas de +${m[1]}.`); return true; }
      const hoy = fechaLima(); let anio = m[4] ? (m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4])) : Number(hoy.slice(0, 4));
      let f = `${anio}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (!m[4] && f < hoy) f = `${anio + 1}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (isNaN(Date.parse(f))) { await avisar('Fecha no válida. Usa */fecha 51XXXXXXXXX dd-mm*'); return true; }
      for (const d of negs) await hs.actualizar(d.id, { fecha_acordada_cliente: f });
      await avisar(`📅 Fecha acordada ${fechaLarga(f)} guardada para ${negs.map(d => d.dealname).join(' · ')}. El seguimiento irá el ${fechaLarga(siguienteHabil(f))}.`);
      return true;
    }
    await avisar(AYUDA);
    return true;
  }

  // ---------- Reloj (cada 5 min desde server.js) ----------
  async function tick() {
    if (!ACTIVO || !hs || corriendo) return;
    corriendo = true;
    try {
      const hoy = fechaLima(); const min = minutoLima();
      const est = await estado();
      if (esHabil(hoy) && min >= 8 * 60 + 30 && min < 18 * 60 && est.ultimoCiclo !== hoy) {
        est.ultimoCiclo = hoy; await guardarEstado(est);
        await ciclo();
      }
      if (!ENSAYO) await despachar();
      if (min >= 8 * 60 && min < 21 * 60 && Date.now() - (est.ultimaDeteccion || 0) > 55 * 60000) {
        const e2 = await estado(); e2.ultimaDeteccion = Date.now(); await guardarEstado(e2);
        await detectarNuevas();
      }
    } catch (e) { console.error('Seguimiento tick:', e.message); }
    finally { corriendo = false; }
  }

  return { tick, ciclo, despachar, detectarNuevas, ecoDocumento, esBoton, boton, comando, cadencia, habilesEntre, agrupar, activo: ACTIVO, ensayo: ENSAYO, conHubSpot: !!hs };
}

const AYUDA = 'Seguimiento de cotizaciones:\n• /seg — lo que toca hoy, con borradores\n• /seg off 51XXXXXXXXX · /seg on 51XXXXXXXXX\n• /ganado 51XXXXXXXXX [palabra]\n• /perdido 51XXXXXXXXX motivo\n• /fecha 51XXXXXXXXX dd-mm';

module.exports = { crear, PLANTILLAS_SEG, BOTONES, AYUDA, habilesEntre, siguienteHabil, esHabil, ETAPA };
