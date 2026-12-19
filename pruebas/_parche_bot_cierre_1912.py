# Parche gg-1912-bot-cierre (19-dic-2026, despacho :07). Reemplazos exactos; falla si un ancla no calza.
import io, sys, shutil, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
for f in ('server.js', 'conocimiento.js', 'seguimiento.js'):
    shutil.copyfile(f, f'pruebas/_respaldo_1912_{f}')

def rep(txt, old, new, n=1, nombre=''):
    c = txt.count(old)
    if c != n:
        sys.exit(f'ANCLA {nombre!r}: esperaba {n}, hay {c}')
    return txt.replace(old, new)

S = io.open('server.js', encoding='utf-8').read()

S = rep(S, "const ETAPAS_ACTIVAS = ['perfilando', 'interesado', 'pensando', 'objecion', 'listo'];",
"""const ETAPAS_ACTIVAS = ['perfilando', 'interesado', 'pensando', 'objecion', 'listo'];
// 19-dic-2026 (gg-1912-bot-cierre): chats cerrados a mano por Christian. El bot no les vuelve a escribir solo.
const CERRADOS_MANUAL = new Set(String(process.env.CERRADOS_MANUAL || '').split(',').map(x => x.trim()).filter(Boolean).concat(['51908527408', 'PE.1165777355941256']));
const PLANTILLAS_SEG_AUTO = process.env.PLANTILLAS_SEG_AUTO !== 'no'; // 'no' = ninguna plantilla/recordatorio automático del embudo
const DIAS_MANUAL_BLOQUEA = Number(process.env.DIAS_MANUAL_BLOQUEA || 30);""", nombre='etapas')

S = rep(S, "nuestro equipo avanza con la propuesta y le confirmamos por aquí.", "lo revisamos con el equipo y le confirmamos por aquí.", n=2, nombre='avanza')

S = rep(S, "    .replace(/\\be (Dotec|beRobox)\\b/g, 'y $1')",
"""    .replace(/\\be (Dotec|beRobox)\\b/g, 'y $1')
    .replace(/nuestro equipo (?:ya )?avanza con (?:la|su) propuesta/gi, 'lo revisamos con el equipo')
    .replace(/(^|[.!?]\\s+)(?:S[ií],?\\s+)?(?:s[ií]\\s+)?(?:podemos|podr[ií]amos)\\s+(?:modificar|cambiar|hacer|reparar|programar|implementar|adaptar|ajustar|instalar)\\b[^.!?\\n]*[.!]/gi, '$1Lo revisamos con el equipo y le confirmamos por aquí.')""", nombre='sinPromesas')

S = rep(S, "const ESPERA_AGRUPAR_MS = Number(process.env.ESPERA_AGRUPAR_MS || 6000);",
           "const ESPERA_AGRUPAR_MS = Number(process.env.ESPERA_AGRUPAR_MS || 12000); // 19-dic: 12 s para juntar foto + texto en UNA respuesta", nombre='agrupar')

S = rep(S, """  if (!s.proximoSeguimiento && ETAPAS_ACTIVAS.includes(s.etapa)) s.proximoSeguimiento = Date.now() + PRIMER_SEG_MIN * 60000;
  const yaPausado""", """  s.proximoSeguimiento = null; // 19-dic (gg-1912-bot-cierre): si Christian escribe a mano, el bot NO programa recordatorios solo
  await marcarCierre(tel, 'manual', 'Christian escribió a mano');
  const yaPausado""", nombre='eco')

S = rep(S, "pendientes.delete(id); await db.cerrarConsulta(id);\n    const sx = await obtenerSesion(p.tel); sx.pendiente = null; sx.pausadoHasta = Date.now() + PAUSA_HORAS * HORA; await guardarSesion(sx);",
           "pendientes.delete(id); await db.cerrarConsulta(id);\n    const sx = await obtenerSesion(p.tel); sx.pendiente = null; sx.pausadoHasta = Date.now() + PAUSA_HORAS * HORA; sx.proximoSeguimiento = null; await guardarSesion(sx); await marcarCierre(p.tel, 'cerrado', 'Christian: yo me encargo / no enviar');", n=2, nombre='yo me encargo')

S = rep(S, "  s.inicioRespuesta = null;\n  return okTodo;\n}",
"""  // Proveedor/spam: tras el acuse a contacto@, el bot no sigue conversando (gg-1912-bot-cierre)
  if (okTodo && s.tel !== ADMIN_PHONE && /env[ií]en?\\s+su\\s+(propuesta|informaci[oó]n|cat[aá]logo|oferta)[^\\n]*contacto@proytechautomation\\.com/i.test(texto)) await marcarCierre(s.tel, 'proveedor', 'acuse a proveedor/spam');
  s.inicioRespuesta = null;
  return okTodo;
}""", nombre='enviarYRegistrar')

S = rep(S, "  // Imán CHECKLIST (Reels FB/IG)",
"""  // Proveedor/spam que ya recibió el acuse: no se sigue conversando (gg-1912-bot-cierre)
  { const cz = (await cierres())[String(tel)]; if (cz && cz.tipo === 'proveedor') { await guardarSesion(s); console.log(JSON.stringify({ evento: 'proveedor_sin_respuesta', tel })); return; } }

  // Imán CHECKLIST (Reels FB/IG)""", nombre='checklist')

GUARD = r"""// ---------- Filtro antes de CADA envío automático (gg-1912-bot-cierre, 19-dic-2026) ----------
// Regla de Christian: chat cerrado = el bot NO vuelve a escribir solo (ni recordatorios ni seguimiento) salvo que el cliente escriba primero.
// Nada de madrugada. Si hay duda, NO se envía. Cada decisión queda en seguimiento/decisiones.json (/lectura/decisiones).
const RX_NO_CLIENTE = /\b(no (me |nos )?interesa|no,? gracias|ya no (lo |la )?(necesito|necesitamos|requiero|requerimos)|ya (lo |la )?(solucion|resolv|consegu|compr|repar)|no por ahora|no estamos interesad|no me escriban|no nos escriban|ya tenemos proveedor)/i;
const RX_NO_NOSOTROS = /(no vemos ese tipo|no vemos eso|no atendemos|no realizamos (ese|este|esas|esos)|no hacemos (ese|este|esas|esos)|no trabajamos (ese|este|con ese)|fuera de nuestro alcance|no podemos ayudarle|no lo atendemos|no es algo que hagamos)/i;
const RX_DESPEDIDA = /\b(le agradezco|muchas gracias|gracias por (la|su) (respuesta|atenci[oó]n|ayuda)|agradezco la respuesta|ok,? gracias)\b/i;
let cacheCierres = null;
async function cierres() { if (!cacheCierres) cacheCierres = (await db.cargarJSON('seguimiento/cerrados.json').catch(() => null)) || {}; return cacheCierres; }
async function marcarCierre(tel, tipo, motivo) {
  try { const c = await cierres(); c[String(tel)] = { tipo, motivo, ts: new Date().toISOString() }; await db.guardarJSON('seguimiento/cerrados.json', c); }
  catch (e) { console.error('marcarCierre:', e.message); }
}
async function registrarDecision(tel, tipo, enviar, motivo) {
  const ev = { evento: 'decision_envio_auto', tel, tipo, enviar, motivo: String(motivo || '').slice(0, 300), ts: new Date().toISOString() };
  console.log(JSON.stringify(ev));
  try { const log = (await db.cargarJSON('seguimiento/decisiones.json')) || []; log.push(ev); await db.guardarJSON('seguimiento/decisiones.json', log.slice(-300)); } catch (e) { console.error('Log decisión:', e.message); }
}
// Reglas duras (sin IA). Devuelve el motivo para NO enviar, o null. incluirManual: Christian escribió a mano hace < 30 días.
async function bloqueoDuro(s, incluirManual = false) {
  const tel = String(s.tel);
  if (CERRADOS_MANUAL.has(tel)) return 'chat cerrado a mano por Christian';
  const c = (await cierres())[tel];
  if (c && (c.tipo === 'cerrado' || c.tipo === 'proveedor')) return `chat cerrado (${c.motivo})`;
  if (c && c.tipo === 'manual' && incluirManual && Date.now() - Date.parse(c.ts) < DIAS_MANUAL_BLOQUEA * DIA) return `Christian escribió a mano el ${String(c.ts).slice(0, 10)} (menos de ${DIAS_MANUAL_BLOQUEA} días)`;
  if (['perdido', 'no_interesado', 'cerrado', 'ganado', 'descartado'].includes(s.etapa)) return `etapa ${s.etapa}`;
  const h = s.historial || [];
  if (RX_NO_CLIENTE.test(h.filter(x => x.role === 'user').map(x => x.content || '').join('\n'))) return 'el cliente dijo que no';
  if (RX_NO_NOSOTROS.test(h.filter(x => x.role === 'assistant').map(x => x.content || '').join('\n'))) return 'ya le dijimos que no lo atendemos';
  const ult = h[h.length - 1];
  if (ult && ult.role === 'user' && RX_DESPEDIDA.test(ult.content || '')) return 'el cliente agradeció y se despidió';
  return null;
}
const SYS_FILTRO = 'Eres el supervisor de seguimiento de ProyTech Automatización (Lima): tableros eléctricos y de control, automatización industrial (PLC, HMI, variadores), final de línea (paletizado, envoltura) y un curso presencial de PLC Siemens. Decides si tiene sentido enviar AHORA un recordatorio automático a este chat de WhatsApp. Responde SOLO un JSON: {"enviar":"SI" o "NO","motivo":"una línea"}. Responde NO si: el tema ya se cerró; se le dijo que no lo atendemos o "no vemos eso"; el cliente dijo que no o ya lo resolvió; el cliente agradeció y se despidió; alguien de ProyTech ya respondió a mano y quedó en algo; el pedido está fuera de lo que hacemos (reparar PC o electrónica, fabricar máquinas mecánicas, etc.); es un proveedor, spam o un mensaje sin pedido; o tienes cualquier duda. Responde SI solo si el cliente mostró interés real en algo que hacemos y la conversación quedó abierta esperando su respuesta.';
async function debeEnviarAuto(s, tipo) {
  const no = async m => { await registrarDecision(s.tel, tipo, false, m); return false; };
  if (!PLANTILLAS_SEG_AUTO) return no('envíos automáticos apagados (PLANTILLAS_SEG_AUTO=no)');
  if (s.pausadoHasta && s.pausadoHasta > Date.now()) return no('chat pausado: lo atiende Christian');
  const dia = new Date().toLocaleDateString('en-US', { timeZone: 'America/Lima', weekday: 'short' });
  const h = horaLima();
  if (['Sat', 'Sun'].includes(dia) || h < 9 || h >= 18) return no('fuera de horario (solo L-V 9:00-18:00)');
  const dura = await bloqueoDuro(s, true);
  if (dura) return no(dura);
  try {
    const hist = (s.historial || []).slice(-30).map(x => `${x.role === 'user' ? 'CLIENTE' : 'PROYTECH'}: ${String(x.content || '').slice(0, 400)}`).join('\n');
    const r = await llamarModelo(SYS_FILTRO, [{ role: 'user', content: `Envío propuesto: ${tipo}\nLínea: ${s.linea || '-'} · Etapa: ${s.etapa || '-'}\nResumen: ${s.resumen || '-'}\n\nHistorial del chat:\n${hist || '(vacío)'}` }], 150);
    const j = extraerJSON(r) || {};
    if (!/^s[ií]$/i.test(String(j.enviar || '').trim())) return no(`IA: ${j.motivo || 'respuesta no clara (por duda, no se envía)'}`);
    await registrarDecision(s.tel, tipo, true, `IA: ${j.motivo || 'sí'}`);
    return true;
  } catch (e) { return no('no se pudo consultar a la IA (por duda, no se envía): ' + e.message); }
}

async function procesarEmbudo() {"""
S = rep(S, "async function procesarEmbudo() {", GUARD, nombre='procesarEmbudo')

S = rep(S, "          plantillasRonda++;\n          let okTpl = false;",
           "          if (!(await debeEnviarAuto(s, tpl))) { s.seguimientos = 5; s.proximoSeguimiento = null; await guardarSesion(s); continue; }\n          plantillasRonda++;\n          let okTpl = false;", nombre='plantilla embudo')
S = rep(S, "if (await seguimientoLibre(s, paso)) enviados++;",
           "if ((await debeEnviarAuto(s, 'seguimiento_libre')) && await seguimientoLibre(s, paso)) enviados++;", nombre='libre')

S = rep(S, "const seg = SEG.crear({ db, enviarWhatsApp, enviarPlantilla, aprobados, obtenerSesion, guardarSesion, ADMIN_PHONE });",
           "const seg = SEG.crear({ db, enviarWhatsApp, enviarPlantilla, aprobados, obtenerSesion, guardarSesion, ADMIN_PHONE, bloqueoDuro, registrarDecision });", nombre='seg crear')

S = rep(S, "app.get('/lectura/consultas'",
           "app.get('/lectura/decisiones', async (req, res) => { if (!lecturaOk(req)) return res.sendStatus(403); res.json({ decisiones: (await db.cargarJSON('seguimiento/decisiones.json').catch(() => null)) || [], cerrados: await cierres() }); });\napp.get('/lectura/consultas'", nombre='lectura')
io.open('server.js', 'w', encoding='utf-8', newline='').write(S)

G = io.open('seguimiento.js', encoding='utf-8').read()
G = rep(G, "    if (s.pausadoHasta && s.pausadoHasta > Date.now()) return { ok: false, motivo: 'Christian está atendiendo el chat' };\n    const msgs = await db.mensajesConFecha(item.tel, 20);",
"""    if (s.pausadoHasta && s.pausadoHasta > Date.now()) return { ok: false, motivo: 'Christian está atendiendo el chat' };
    if (deps.bloqueoDuro) { const m = await deps.bloqueoDuro(s); if (m) { if (deps.registrarDecision) await deps.registrarDecision(item.tel, item.plantilla, false, m); return { ok: false, motivo: m }; } } // gg-1912-bot-cierre
    const msgs = await db.mensajesConFecha(item.tel, 20);""", nombre='enviarUno')
G = rep(G, "        if (s.pausadoHasta && s.pausadoHasta > Date.now()) { infAca.push(`⛔ ${c.firstname || tel} — Christian está atendiendo el chat`); continue; }",
"""        if (s.pausadoHasta && s.pausadoHasta > Date.now()) { infAca.push(`⛔ ${c.firstname || tel} — Christian está atendiendo el chat`); continue; }
        if (deps.bloqueoDuro) { const m = await deps.bloqueoDuro(s); if (m) { infAca.push(`⛔ ${c.firstname || tel} — ${m}`); if (deps.registrarDecision) await deps.registrarDecision(tel, pl, false, m); continue; } } // gg-1912-bot-cierre""", nombre='academy')
io.open('seguimiento.js', 'w', encoding='utf-8', newline='').write(G)

K = io.open('conocimiento.js', encoding='utf-8').read()
K = rep(K, '"Nuestro equipo de ingeniería revisa su requerimiento y le preparamos la propuesta."', '"Lo revisamos con el equipo y le confirmamos por aquí."', nombre='k25')
K = rep(K, "- Proveedores que ofrecen productos o servicios: agradece y pide que envíen su propuesta a contacto@proytechautomation.com.",
"""- Proveedores que ofrecen productos o servicios: agradece y pide que envíen su propuesta a contacto@proytechautomation.com. Es UN solo acuse corto: no hagas preguntas ni sigas conversando con proveedores, vendedores ni spam.
- NUNCA digas "nuestro equipo avanza con la propuesta", "le preparamos la propuesta" ni "podemos modificar/hacer/reparar X": nada técnico ni comercial prometido. Solo: "Lo revisamos con el equipo y le confirmamos por aquí".""", nombre='k191')
io.open('conocimiento.js', 'w', encoding='utf-8', newline='').write(K)
print('PARCHE OK')
