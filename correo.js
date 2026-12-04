// Lectura del correo de la empresa (IMAP, solo lectura) para detectar plazos y compromisos
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

const HOST = process.env.IMAP_HOST || 'mail.proytechautomation.com';
const USER = process.env.IMAP_USER || '';
const PASS = process.env.IMAP_PASS || '';
const activo = !!(USER && PASS);
const BUZONES = (process.env.IMAP_BUZONES || 'INBOX,INBOX.Sent').split(',').map(s => s.trim());
const RUIDO = /\[BOT\]|no-?reply|newsletter|marketing|mailer-daemon|notifications?@|news@|promo|webinar/i;

// Devuelve correos recibidos/enviados desde `desde` (Date): [{id, buzon, de, para, asunto, fecha, texto}]
async function correosDesde(desde, max = 25) {
  if (!activo) return [];
  const cli = new ImapFlow({ host: HOST, port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  const out = [];
  try {
    await cli.connect();
    for (const buzon of BUZONES) {
      const lock = await cli.getMailboxLock(buzon);
      try {
        const uids = (await cli.search({ since: desde }, { uid: true })) || [];
        for (const uid of uids.slice(-max)) {
          const m = await cli.fetchOne(uid, { source: true, envelope: true }, { uid: true });
          if (!m?.source) continue;
          const de = m.envelope?.from?.[0]?.address || '';
          if (RUIDO.test(de) || RUIDO.test(m.envelope?.subject || '')) continue;
          const p = await simpleParser(m.source);
          if (p.date && p.date < desde) continue;
          const texto = (p.text || '').split(/\n\s*(De|From):\s/)[0].slice(0, 3500); // solo el último mensaje del hilo
          out.push({ id: p.messageId || `${buzon}:${uid}`, buzon, de, para: (m.envelope?.to || []).map(t => t.address).join(', '), asunto: p.subject || '', fecha: p.date, texto });
        }
      } finally { lock.release(); }
    }
  } catch (e) { console.error('IMAP:', e.message); }
  finally { try { await cli.logout(); } catch (_) {} }
  return out;
}

// Diagnóstico: solo conecta y cuenta (sin contenido)
async function probar() {
  if (!activo) return { ok: false, error: 'sin credenciales' };
  const cli = new ImapFlow({ host: HOST, port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  try { await cli.connect(); const st = await cli.status('INBOX', { messages: true }); return { ok: true, mensajes_inbox: st.messages }; }
  catch (e) { return { ok: false, error: e.authenticationFailed ? 'usuario o contraseña incorrectos' : e.message }; }
  finally { try { await cli.logout(); } catch (_) {} }
}

// Deja un reporte del bot como correo (IMAP APPEND, sin SMTP) en el buzón de la empresa, para que Claude lo lea
async function depositar(asunto, texto, buzon = process.env.IMAP_BUZON_REPORTES || 'INBOX') {
  if (!activo) return false;
  const cli = new ImapFlow({ host: HOST, port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  try {
    await cli.connect();
    const raw = [`From: ProyTech Bot <${USER}>`, `To: ${USER}`, `Subject: ${asunto}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <bot-${Date.now()}@proytechautomation.com>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', texto].join('\r\n');
    await cli.append(buzon, Buffer.from(raw, 'utf8'), ['\\Seen']);
    return true;
  } catch (e) { console.error('IMAP append:', e.message); return false; }
  finally { try { await cli.logout(); } catch (_) {} }
}

// ---------- Seguimiento de cotizaciones ----------
const normAsunto = a => String(a || '').replace(/^\s*((re|rv|fw|fwd|reenv[ií]o)\s*:\s*)+/i, '').trim().toLowerCase();
const DOMINIOS_PUBLICOS = /^(gmail|hotmail|outlook|yahoo|live|icloud|msn)\./i;

// Para cada criterio {clave, correo, codigo, dominio} devuelve los hilos de los últimos `dias` días
// (solo el último mensaje de cada hilo): { clave: [{buzon, enviado, de, para, asunto, fecha, texto}] }
async function contextoCotizaciones(criterios, dias = 60) {
  const out = {}; criterios.forEach(c => { out[c.clave] = []; });
  if (!activo || !criterios.length) return out;
  const desde = new Date(Date.now() - dias * 864e5);
  const cli = new ImapFlow({ host: HOST, port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  try {
    await cli.connect();
    for (const buzon of BUZONES) {
      const lock = await cli.getMailboxLock(buzon);
      try {
        for (const c of criterios) {
          const or = [];
          if (c.correo) { or.push({ from: c.correo }, { to: c.correo }, { cc: c.correo }); }
          if (c.dominio && !DOMINIOS_PUBLICOS.test(c.dominio)) { or.push({ from: '@' + c.dominio }, { to: '@' + c.dominio }); }
          if (c.codigo) or.push({ subject: c.codigo });
          if (!or.length) continue;
          let uids = [];
          try { uids = (await cli.search(or.length === 1 ? { since: desde, ...or[0] } : { since: desde, or }, { uid: true })) || []; } catch (e) { console.error('IMAP search', c.clave, e.message); continue; }
          for (const uid of uids.slice(-8)) {
            const m = await cli.fetchOne(uid, { source: true, envelope: true }, { uid: true });
            if (!m?.source) continue;
            const p = await simpleParser(m.source);
            const texto = (p.text || '').split(/\n\s*(De|From|El .{5,80} escribi[oó]|On .{5,80} wrote):?\s/)[0].replace(/\n{3,}/g, '\n\n').slice(0, 1200);
            out[c.clave].push({ buzon, enviado: /sent|enviad/i.test(buzon), de: m.envelope?.from?.[0]?.address || '', para: (m.envelope?.to || []).map(t => t.address).join(', '),
              asunto: p.subject || '', fecha: p.date ? p.date.toISOString() : null, adjuntos: (p.attachments || []).map(a => a.filename).filter(Boolean), texto });
          }
        }
      } finally { lock.release(); }
    }
  } catch (e) { console.error('IMAP contexto:', e.message); }
  finally { try { await cli.logout(); } catch (_) {} }
  // Solo el último mensaje de cada hilo (por asunto normalizado), del más reciente al más antiguo
  for (const k of Object.keys(out)) {
    const porHilo = new Map();
    for (const m of out[k]) { const h = normAsunto(m.asunto); const prev = porHilo.get(h); if (!prev || (m.fecha || '') > (prev.fecha || '')) porHilo.set(h, m); }
    out[k] = [...porHilo.values()].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')).slice(0, 6);
  }
  return out;
}

// Correos ENVIADOS desde `desde` con un PDF adjunto cuyo nombre o asunto tenga "COT-": cotizaciones enviadas
async function cotizacionesEnviadas(desde) {
  if (!activo) return [];
  const buzonEnviados = BUZONES.find(b => /sent|enviad/i.test(b)) || 'INBOX.Sent';
  const cli = new ImapFlow({ host: HOST, port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  const out = [];
  try {
    await cli.connect();
    const lock = await cli.getMailboxLock(buzonEnviados);
    try {
      const uids = (await cli.search({ since: desde }, { uid: true })) || [];
      for (const uid of uids.slice(-30)) {
        const m = await cli.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        if (!m?.source) continue;
        const p = await simpleParser(m.source);
        if (p.date && p.date < desde) continue;
        const pdfs = (p.attachments || []).filter(a => /pdf/i.test(a.contentType || '') || /\.pdf$/i.test(a.filename || ''));
        if (!pdfs.length) continue;
        const conCot = pdfs.filter(a => /COT[-_ ]/i.test(a.filename || ''));
        if (!conCot.length && !/COT-/i.test(p.subject || '')) continue;
        out.push({ id: p.messageId || `sent:${uid}`, para: (m.envelope?.to || []).map(t => t.address), nombrePara: m.envelope?.to?.[0]?.name || '',
          asunto: p.subject || '', fecha: p.date, texto: (p.text || '').split(/\n\s*(De|From):\s/)[0].slice(0, 1500),
          pdfs: (conCot.length ? conCot : pdfs).map(a => ({ nombre: a.filename || 'cotizacion.pdf', contenido: a.content })) });
      }
    } finally { lock.release(); }
  } catch (e) { console.error('IMAP cotizaciones:', e.message); }
  finally { try { await cli.logout(); } catch (_) {} }
  return out;
}

module.exports = { activo, correosDesde, probar, depositar, contextoCotizaciones, cotizacionesEnviadas };
