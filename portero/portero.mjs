/* ============================================================
   PORTERO.MJS  —  El que está en la puerta de la nube

   No corre en el celular de nadie ni en GitHub: corre en Cloudflare
   (un "Worker", gratis hasta 100.000 visitas al día). Hace dos cosas.

   1. LA PUERTA. El celular de un comensal no tiene cuenta, así que la
      nube tenía que estar abierta a cualquiera para que él pudiera ver
      la carta y pedir. Y abierta a cualquiera es abierta también a un
      robot que se la baje un millón de veces y se coma el límite gratis
      del mes: con eso se apaga la carta, la comanda y la cocina.
      Ahora el comensal le habla al portero y el portero a la nube, con
      su propia cuenta. La nube ya no le contesta a un desconocido.

      Si alguien ataca al portero, lo peor que pasa es que los comensales
      no puedan pedir por el celular hasta que se reinicie la cuenta del
      día (a las 7 de la noche, hora de Ecuador). El local NO pasa por
      aquí: la comanda, la parrilla y la cocina van directo a la nube.

   2. LOS AVISOS. Lo único que despierta un celular guardado es un aviso
      que llegue de fuera, y hacía falta alguien que lo mandara. Es él.

   EL PORTERO NO DECIDE QUÉ SE PUEDE. Su cuenta puede exactamente lo que
   antes podía un desconocido, ni un paso más, y las reglas de Firebase
   siguen revisando cada pedido. Si algún día se equivoca o lo engañan,
   no hay más que perder que antes de que existiera.

   AQUÍ NO HAY NINGUNA CLAVE. Este archivo es público. Las claves están
   guardadas en Cloudflare y llegan por `env`; ver el LEEME de al lado.
   ============================================================ */

import { cifrar, firma } from './sobre.mjs';

const ENTRAR = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';

/* ------------------------------------------------------------
   POR DÓNDE SE PASA

   Lo que un comensal necesita, y nada más. Todo lleva dentro una llave
   de 128 bits que solo tiene su celular: no se puede pedir "todos los
   pedidos", solo el propio.
   ------------------------------------------------------------ */

const LLAVE  = '[A-Za-z0-9_-]{22,40}';
const PEDIDO = '[A-Za-z0-9_-]{16,40}';
const forma  = lista => lista.map(x => new RegExp('^' + x + '$'));

const SE_LEE = forma([
    `pedidosqr/${LLAVE}(/estado)?`,
    `servicio/clientes/${LLAVE}`,
    `domicilio/enlaces/${LLAVE}`,
    `domicilio/pedidos/${LLAVE}/${PEDIDO}`
]);

const SE_ESCRIBE = forma([
    `pedidosqr/${LLAVE}(/estado)?`,
    `pases/${LLAVE}`,
    'cupos/[0-9]{1,2}',
    `servicio/clientes/${LLAVE}/(pedido|llama)`,
    `domicilio/pedidos/${LLAVE}/${PEDIDO}`,
    `domicilio/enlaces/${LLAVE}/(usados|ultimo|ultimoPedido)`,
    'vistas/[0-9]{1,4}'
]);

const caben = (lista, ruta) => lista.some(f => f.test(ruta));

const MAS_GRANDE = 48 * 1024;        // sesenta platos con todo no llegan a la mitad
const MAS_RUTAS  = 6;                // el pedido más completo escribe cuatro

/* ------------------------------------------------------------
   LOS TOPES

   Holgados a propósito: con el wifi del local, TODOS los comensales
   salen a internet con la misma dirección, y desde aquí se ven como uno
   solo. Estos números aguantan el salón lleno varias veces y a un robot
   lo dejan en nada.

   Se cuentan en la memoria de este programa. Cloudflare puede tener
   varias copias corriendo y cada una lleva su cuenta: no es un muro, es
   un freno. El muro son los cupos de las reglas, y eso no cambia.
   ------------------------------------------------------------ */

const UN_MINUTO = 60 * 1000;
const TOPES = {
    leer:    { van: 900, cada: UN_MINUTO },
    mandar:  { van: 120, cada: UN_MINUTO },
    avisar:  { van: 120, cada: UN_MINUTO },
    /* De los cien puestos que hay cada diez minutos para el que pide por
       primera vez, una sola dirección no se puede quedar con todos. */
    estreno: { van: 40,  cada: 10 * UN_MINUTO }
};

const cuentas = new Map();

function cuentaDe(que, quien) {
    const ahora = Date.now();
    if (cuentas.size > 5000) cuentas.clear();
    const clave = que + ' ' + quien;
    let c = cuentas.get(clave);
    if (!c || ahora - c.desde >= TOPES[que].cada) cuentas.set(clave, c = { desde: ahora, van: 0 });
    return c;
}

const sePaso = (que, quien) => ++cuentaDe(que, quien).van > TOPES[que].van;

/** De dónde viene. En las direcciones nuevas (IPv6) una casa entera son las cuatro primeras partes. */
function deDonde(req) {
    const ip = req.headers.get('CF-Connecting-IP') || 'sin-direccion';
    return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

/* ============================================================
   HABLAR CON LA NUBE
   ============================================================ */

/* No se guarda una petición a medias entre dos visitas: Cloudflare no
   deja que una espere lo que pidió otra. Solo se guardan resultados. */
let permiso = null;            // { token, uid, hasta }
let negadoHasta = 0;

class Negado extends Error {}

async function pedirPermiso(env, deNuevo) {
    if (!deNuevo && permiso && Date.now() < permiso.hasta) return permiso.token;
    /* Con la clave mal puesta, cada visita sería un intento fallido y
       Google acaba bloqueando la cuenta. Se espera medio minuto. */
    if (Date.now() < negadoHasta) throw new Negado('sin permiso');

    // En los ensayos se entra a una nube de mentira
    const r = await fetch(`${env.ENTRAR || ENTRAR}?key=${env.LLAVE_WEB}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: env.NUBE_CORREO, password: env.NUBE_CLAVE, returnSecureToken: true }),
        signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) {
        if (r.status < 500) negadoHasta = Date.now() + UN_MINUTO / 2;
        throw new Negado('sin permiso');
    }
    const d = await r.json();
    permiso = { token: d.idToken, uid: d.localId, hasta: Date.now() + (Number(d.expiresIn) - 300) * 1000 };
    return permiso.token;
}

const direccion = (env, ruta, token, mas) =>
    `${env.BD}/${ruta}.json?auth=${encodeURIComponent(token)}${mas || ''}`;

/** Una petición a la nube con la cuenta del portero. Devuelve { ok, status, texto }. */
async function aLaNube(env, ruta, opciones, mas) {
    for (let vez = 0; ; vez++) {
        const token = await pedirPermiso(env, vez > 0);
        const r = await fetch(direccion(env, ruta, token, mas),
            { ...(opciones || {}), signal: AbortSignal.timeout(9000) });
        const texto = await r.text();
        /* La nube dice 401 lo mismo a "eso no se puede" que a "ese permiso
           ya venció". Lo segundo se arregla pidiendo otro. */
        if (r.status === 401 && vez === 0 && !/permission denied/i.test(texto)) continue;
        return { ok: r.ok, status: r.status, texto };
    }
}

async function leer(env, ruta) {
    const r = await aLaNube(env, ruta);
    if (!r.ok) throw new Error('no se pudo leer');
    return JSON.parse(r.texto);
}

/* ------------------------------------------------------------
   LA CARTA, UNA VEZ PARA TODOS

   Cien comensales preguntan lo mismo. Se le pregunta a la nube una vez
   cada quince segundos y a los demás se les da esa: es lo que hace que
   un robot no pueda gastar el límite del mes bajándosela.
   ------------------------------------------------------------ */

const FRESCA   = 15 * 1000;
const AGUANTA  = 15 * UN_MINUTO;     // si la nube no contesta, vale la de hace un rato
let carta = null;                    // { datos, texto, cuando }
let trayendo = 0;

async function traerCarta(env) {
    const edad = carta ? Date.now() - carta.cuando : Infinity;
    if (edad < FRESCA) return carta;
    // Otra visita la está trayendo: se da la que hay y no se pregunta dos veces
    if (edad < AGUANTA && Date.now() - trayendo < 5000) return carta;
    trayendo = Date.now();
    try {
        await pedirPermiso(env);         // antes, o las tres preguntas entrarían cada una por su cuenta
        const [menu, stock, config] = await Promise.all(['menu', 'stock', 'config'].map(r => leer(env, r)));
        /* Del menú, lo que el comensal usa. El número que escribió el
           gerente en la nevera no le dice nada: el que vale es `stock`. */
        const suyo = menu && { overrides: menu.overrides, mesas: menu.mesas, platos: menu.platos };
        const datos = { menu: suyo, stock, config };
        carta = { datos, texto: JSON.stringify(datos), cuando: Date.now() };
    } catch (e) {
        if (edad >= AGUANTA) throw e;
    }
    return carta;
}

/* ============================================================
   LO QUE MANDA UN COMENSAL
   ============================================================ */

/** El cuerpo de lo que llega, o null si no es un objeto o pesa de más. */
async function loQueTrae(req, tope) {
    if (Number(req.headers.get('Content-Length')) > tope) return null;
    const texto = await req.text();
    if (texto.length > tope) return null;
    try {
        const x = JSON.parse(texto);
        return x && typeof x === 'object' && !Array.isArray(x) ? x : null;
    } catch (e) { return null; }
}

async function mandar(req, env, ctx, quien) {
    const rutas = await loQueTrae(req, MAS_GRANDE);
    const nombres = Object.keys(rutas || {});
    if (!nombres.length || nombres.length > MAS_RUTAS || !nombres.every(r => caben(SE_ESCRIBE, r))) {
        return { status: 400, datos: { error: 'por ahi no' } };
    }

    // El que pide por primera vez es el que gasta un puesto de los cien
    const estreno = nombres.some(r => r.startsWith('cupos/'));
    if (estreno && cuentaDe('estreno', quien).van >= TOPES.estreno.van) return { status: 429, datos: { error: 'espera' } };

    const r = await aLaNube(env, '', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rutas)
    }, '&print=silent');
    if (!r.ok) return { status: r.status, datos: { error: r.status === 401 ? 'Permission denied' : 'no se pudo' } };

    if (estreno) cuentaDe('estreno', quien).van++;
    ctx.waitUntil(avisarDelComensal(env, rutas).catch(() => {}));
    return { status: 200, datos: { ok: true } };
}

/* ============================================================
   LOS AVISOS

   Quién se entera de qué, y con qué palabras. Es lo mismo que ya suena
   en cada pantalla cuando está abierta.

     una comanda nueva o corregida   la parrilla, si lleva algo suyo;
                                     la cocina, si lleva algo que emplatar
     la cocina o el asador llaman    al que llaman
     un comensal pide más o llama    el mesero
     un pedido a domicilio           el mesero
   ============================================================ */

const PANTALLA = {
    parrilla: { destino: 'parrilla.html', icono: 'img/app/parrilla-192.png' },
    cocina:   { destino: 'cocina.html',   icono: 'img/app/cocina-192.png' },
    mesero:   { destino: 'comanda.html',  icono: 'img/app/comanda-192.png' },
    servir:   { destino: 'servir.html',   icono: 'img/app/servir-192.png' }
};

const LE_TOCA = {
    parrilla: donde => donde === 'asador',
    cocina:   donde => donde !== 'barra'
};

/** Firebase devuelve las listas como objeto en cuanto les falta algo. */
const lista = x => (Array.isArray(x) ? x : Object.values(x || {})).filter(Boolean);
const corto = (t, max) => { const s = String(t); return s.length > max ? s.slice(0, max - 1) + '…' : s; };

async function nombreMesa(env, n) {
    const c = await traerCarta(env).catch(() => null);
    const mesa = c && c.datos.menu && c.datos.menu.mesas && c.datos.menu.mesas[n];
    const nombre = String((mesa && mesa.nombre) || n);
    return /^\d+$/.test(nombre) ? 'Mesa ' + nombre : nombre;
}

const deQuien = async (env, x) => x.mesa ? nombreMesa(env, x.mesa) : `${x.nombre || 'Pedido'} · para llevar`;

/** "2 Costilla, 1 Chuleta": lo repetido se junta. */
function enPalabras(items) {
    const juntos = new Map();
    items.forEach(it => juntos.set(it.nombre, (juntos.get(it.nombre) || 0) + (Number(it.cantidad) || 1)));
    return [...juntos].map(([nombre, n]) => `${n} ${nombre}`).join(', ');
}

/** "Chuleta → Pollo Asado", "ya no: Papas". Las mismas palabras que la pantalla. */
function cambioEnPalabras(x) {
    const que = x.antes && x.ahora ? `${x.antes} → ${x.ahora}`
              : x.ahora ? (x.plato ? x.ahora : 'se agregó ' + x.ahora)
              : (x.plato ? 'ya no: ' : 'se quitó ') + x.antes;
    return x.plato ? `${x.plato}: ${que}` : que;
}

/** Qué se le dice a cada estación de una comanda. Vacío si a nadie le toca nada. */
async function avisosDeComanda(env, c, edicion) {
    const quien = await deQuien(env, c);
    const apunte = edicion && c.ediciones && c.ediciones[edicion];
    const para = {};
    Object.keys(LE_TOCA).forEach(rol => {
        const cuerpo = apunte
            ? lista(apunte.cambios).filter(x => LE_TOCA[rol](x.donde)).map(cambioEnPalabras).join(' · ')
            : enPalabras(lista(c.items).filter(it => LE_TOCA[rol](it.estacion)));
        if (cuerpo) para[rol] = { titulo: apunte ? 'Cambió · ' + quien : quien, cuerpo: corto(cuerpo, 300), grupo: 'pedido', vida: 1800 };
    });
    return para;
}

/* Lo que ya se avisó. Con mala red el celular del mesero puede contarlo
   dos veces, y la cocina no tiene por qué oírlo dos veces. */
const avisado = new Map();

function yaSeAviso(que) {
    const ahora = Date.now();
    if (avisado.size > 2000) avisado.clear();
    if (ahora - (avisado.get(que) || 0) < 30 * UN_MINUTO) return true;
    avisado.set(que, ahora);
    return false;
}

const FORMA_ID = /^[A-Za-z0-9_-]{1,60}$/;

/**
 * Lo que cuenta el celular de alguien del local.
 *
 * NO MANDA EL TEXTO: manda qué comanda mirar. El portero la lee de la
 * nube CON EL PERMISO DE QUIEN LLAMA —no con el suyo— y así sabe dos
 * cosas de una vez: que es del local, y que el pedido existe de verdad.
 * Un desconocido no puede hacer sonar la cocina, ni con un pedido
 * inventado ni repitiendo uno viejo.
 */
async function avisar(req, env, ctx) {
    const x = await loQueTrae(req, 4096);
    if (!x || typeof x.token !== 'string' || !x.token) return { status: 400, datos: { error: 'por ahi no' } };

    const suyo = async ruta => {
        const r = await fetch(direccion(env, ruta, x.token), { signal: AbortSignal.timeout(8000) });
        return r.ok ? { dato: await r.json() } : { status: r.status === 401 ? 401 : 502 };
    };
    const no = status => ({ status, datos: { error: status === 401 ? 'Permission denied' : 'no se pudo' } });

    if (!env.PUSH_PRIVADA) return { status: 200, datos: { ok: false, motivo: 'sin-avisos' } };

    if (x.que === 'comanda' && FORMA_ID.test(x.id || '') && (!x.edicion || FORMA_ID.test(x.edicion))) {
        const r = await suyo('servicio/comandas/' + x.id);
        if (r.status) return no(r.status);
        const c = r.dato;
        if (!c || c.estado !== 'nuevo') return { status: 200, datos: { ok: false, motivo: 'ya-no' } };
        const cuando = x.edicion ? ((c.ediciones || {})[x.edicion] || {}).cuando : c.enviado || c.creado;
        if (!cuando || Math.abs(Date.now() - cuando) > 30 * UN_MINUTO) return { status: 200, datos: { ok: false, motivo: 'ya-no' } };
        const cual = `${x.id} ${x.edicion || ''}`;
        if (yaSeAviso(cual)) return { status: 200, datos: { ok: true, repetido: true } };
        ctx.waitUntil(avisosDeComanda(env, c, x.edicion).then(para => repartir(env, para)).catch(() => avisado.delete(cual)));
        return { status: 200, datos: { ok: true } };
    }

    if (x.que === 'llamada' && (x.aQuien === 'mesero' || x.aQuien === 'servir')) {
        const r = await suyo('servicio/llamadas/' + x.aQuien);
        if (r.status) return no(r.status);
        const l = r.dato;
        if (!l || Math.abs(Date.now() - l.cuando) > 5 * UN_MINUTO) return { status: 200, datos: { ok: false, motivo: 'ya-no' } };
        if (yaSeAviso(`llamada ${x.aQuien} ${l.cuando}`)) return { status: 200, datos: { ok: true, repetido: true } };
        const de = l.de === 'parrilla' ? 'la parrilla' : 'la cocina';
        ctx.waitUntil(repartir(env, { [x.aQuien]: {
            titulo: 'Te llaman de ' + de,
            cuerpo: x.aQuien === 'servir' ? 'Hacen falta cubiertos.' : 'Acércate a ' + de + '.',
            grupo: 'llamada', vida: 90
        } }).catch(() => {}));
        return { status: 200, datos: { ok: true } };
    }

    /* La prueba: a ESE aparato y a los diez segundos, para que dé tiempo
       de apagar la pantalla y guardarlo. Es la única prueba que vale. */
    if (x.que === 'prueba' && PANTALLA[x.rol] && FORMA_ID.test(x.aparato || '')) {
        const r = await suyo('servicio/llamadas');
        if (r.status) return no(r.status);
        ctx.waitUntil((async () => {
            await new Promise(sigue => setTimeout(sigue, Number(env.ESPERA_PRUEBA || 10000)));
            await repartir(env, { [x.rol]: {
                titulo: 'Los avisos funcionan', cuerpo: 'Así va a sonar cuando llegue algo para ti.', grupo: 'prueba', vida: 120
            } }, x.aparato);
        })().catch(() => {}));
        return { status: 200, datos: { ok: true } };
    }

    return { status: 400, datos: { error: 'por ahi no' } };
}

/**
 * Lo que acaba de hacer un comensal, para el que atiende el salón.
 *
 * No se repite nada que el comensal haya ESCRITO: a la pantalla de un
 * mesero no le puede salir un mensaje redactado por un desconocido con
 * el icono del local. Cuántos platos y de qué mesa; lo demás, dentro.
 *
 * El primer pedido no avisa: el comensal le está enseñando el código al
 * mesero en ese momento.
 */
async function avisarDelComensal(env, rutas) {
    if (!env.PUSH_PRIVADA) return;
    const cuantos = p => { const n = lista(p && p.items).reduce((s, it) => s + (Number(it.cantidad) || 1), 0); return `${n} ${n === 1 ? 'plato' : 'platos'}`; };

    for (const ruta of Object.keys(rutas)) {
        const dato = rutas[ruta] || {};
        const [, pase, que] = /^servicio\/clientes\/([^/]+)\/(pedido|llama)$/.exec(ruta) || [];
        let aviso = null;
        if (que) {
            const donde = await dondeEstaElPase(env, pase);
            aviso = que === 'pedido'
                ? { titulo: donde + ' quiere pedir más', cuerpo: cuantos(rutas['pedidosqr/' + dato.codigo]) + ' por aceptar.' }
                : { titulo: donde + (dato.que === 'cuenta' ? ' pide la cuenta' : ' te llama'), cuerpo: 'Desde su celular.' };
        } else if (ruta.startsWith('domicilio/pedidos/')) {
            aviso = { titulo: 'Pedido a domicilio', cuerpo: cuantos(dato) + ' por aceptar.' };
        }
        if (aviso) await repartir(env, { mesero: { ...aviso, grupo: 'mesas', vida: 900 } });
    }
}

/** El pase lleva a su primer pedido, y ese a la mesa en que lo apuntó el mesero. */
async function dondeEstaElPase(env, pase) {
    try {
        const codigo = await leer(env, `pases/${pase}/codigo`);
        const p = codigo && await leer(env, 'pedidosqr/' + codigo);
        if (p && p.mesaFinal) return await nombreMesa(env, p.mesaFinal);
        if (p && p.tipo === 'llevar') return 'Un pedido para llevar';
    } catch (e) { /* se avisa igual */ }
    return 'Una mesa';
}

/* ------------------------------------------------------------
   REPARTIRLOS
   ------------------------------------------------------------ */

/* Los buzones de verdad son de cuatro empresas. A cualquier otra
   dirección no se le manda nada. */
const BUZONES = /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const MAS_APARATOS = 30;             // Cloudflare deja cincuenta llamadas por visita

/** `para` es { rol: aviso }. Con `soloA`, únicamente ese aparato. */
async function repartir(env, para, soloA) {
    const roles = Object.keys(para);
    if (!roles.length) return [];
    const apuntados = (await leer(env, 'avisos')) || {};
    const van = new Set(), envios = [];

    roles.forEach(rol => Object.entries(apuntados[rol] || {})
        .sort((a, b) => ((b[1] || {}).creado || 0) - ((a[1] || {}).creado || 0))
        .forEach(([aparato, a]) => {
            if (!a || !BUZONES.test(a.endpoint || '') || (soloA && aparato !== soloA)) return;
            // Un aparato apuntado en dos sitios suena una vez, no dos
            if (van.has(a.endpoint) || van.size >= MAS_APARATOS) return;
            van.add(a.endpoint);
            envios.push(entregar(env, rol, aparato, a, para[rol]));
        }));
    return Promise.all(envios);
}

async function entregar(env, rol, aparato, buzon, aviso) {
    const { vida, ...resto } = aviso;
    const mensaje = JSON.stringify({ ...resto, ...PANTALLA[rol] });
    for (let vez = 0; ; vez++) {
        let status = 0;
        try {
            const r = await fetch(buzon.endpoint, {
                method: 'POST',
                headers: {
                    'Authorization': await firma(env, buzon.endpoint),
                    'Content-Encoding': 'aes128gcm',
                    'Content-Type': 'application/octet-stream',
                    /* Cuánto lo guardan si el celular está sin señal. Un
                       pedido de hace media hora ya no le sirve a nadie:
                       sonaría por algo servido y cobrado. */
                    'TTL': String(vida),
                    // "high" es lo que despierta un celular dormido
                    'Urgency': 'high'
                },
                body: await cifrar(buzon, mensaje),
                signal: AbortSignal.timeout(8000)
            });
            status = r.status;
            await r.arrayBuffer();
        } catch (e) { status = 0; }

        if (status >= 200 && status < 300) return { rol, aparato, status };
        /* No es un fallo: ese buzón ya no existe. Se desinstaló la
           aplicación o se borraron sus datos. Se tira el apunte. */
        if (status === 404 || status === 410) {
            await aLaNube(env, `avisos/${rol}/${aparato}`, { method: 'DELETE' }).catch(() => {});
            return { rol, aparato, status };
        }
        if (vez > 0 || (status && status !== 429 && status < 500)) return { rol, aparato, status };
        await new Promise(sigue => setTimeout(sigue, 1000));
    }
}

/* ============================================================
   LA PUERTA
   ============================================================ */

async function atender(req, env, ctx) {
    const ruta = new URL(req.url).pathname.slice(1).replace(/\.json$/, '');
    const quien = deDonde(req);

    /* Para saber si está bien montado, abriéndolo en el navegador. Dice
       si pudo entrar a la nube y si tiene la clave de los avisos. */
    if (ruta === 'salud' && req.method === 'GET') {
        if (sePaso('leer', quien)) return { status: 429, datos: { error: 'espera' } };
        const nube = await pedirPermiso(env).then(() => true, () => false);
        return { status: 200, datos: { nube, uid: nube ? permiso.uid : null, avisos: !!env.PUSH_PRIVADA } };
    }

    /* Una página de otro sitio no puede usar esta puerta. A un robot no
       lo para —el origen se puede inventar—; para eso están los topes. */
    if (!origenes(env).includes(req.headers.get('Origin'))) return { status: 403, datos: { error: 'por ahi no' } };

    if (req.method === 'GET') {
        if (sePaso('leer', quien)) return { status: 429, datos: { error: 'espera' } };
        if (ruta === 'carta') return { status: 200, texto: (await traerCarta(env)).texto };
        if (!caben(SE_LEE, ruta)) return { status: 404, datos: { error: 'por ahi no' } };
        const r = await aLaNube(env, ruta);
        return r.ok ? { status: 200, texto: r.texto } : { status: r.status, datos: { error: 'no se pudo' } };
    }
    if (req.method === 'POST' && ruta === 'mandar') {
        return sePaso('mandar', quien) ? { status: 429, datos: { error: 'espera' } } : mandar(req, env, ctx, quien);
    }
    if (req.method === 'POST' && ruta === 'avisar') {
        return sePaso('avisar', quien) ? { status: 429, datos: { error: 'espera' } } : avisar(req, env, ctx);
    }
    return { status: 404, datos: { error: 'por ahi no' } };
}

const origenes = env => String(env.ORIGENES || '').split(',').map(o => o.trim()).filter(Boolean);

export default {
    async fetch(req, env, ctx) {
        const origen = req.headers.get('Origin');
        const cabeza = {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Vary': 'Origin'
        };
        if (origenes(env).includes(origen)) cabeza['Access-Control-Allow-Origin'] = origen;

        let r;
        /* Lo que falle aquí dentro no se cuenta fuera: un 502 a secas. El
           celular lo trata como una mala red, y vuelve a intentar. */
        try { r = await atender(req, env, ctx); }
        catch (e) { r = { status: 502, datos: { error: 'la nube no contesta' } }; }
        return new Response(r.texto !== undefined ? r.texto : JSON.stringify(r.datos), { status: r.status, headers: cabeza });
    }
};
