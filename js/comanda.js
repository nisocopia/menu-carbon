/* ============================================================
   COMANDA.JS  —  La pantalla del que toma el pedido

   Reemplaza el cuaderno. Lo que se escribe aquí sale al mismo tiempo
   a la parrilla y a la cocina, sin caminar hasta ninguna de las dos.

   Está pensada para escribir, no para tocar: "3p 2c" es un pedido de
   3 pollos y 2 carnes. Tocar botones también funciona, pero es el
   camino lento, y el papel se gana por velocidad o no se gana.
   ============================================================ */

let CFG = {};

/**
 * En qué cuenta se está trabajando. Una cuenta es lo que se cobra
 * junto, y puede ser de dos clases:
 *
 *     { mesa: 3 }              una mesa
 *     { sesion: 'abc' }        un pedido para llevar que ya tiene nombre
 *     { nuevoLlevar: true }    uno que se está armando y todavía no lo tiene
 *
 * Todo lo de abajo trabaja con esta referencia y no pregunta de qué
 * clase es. Por eso la pantalla de cobrar, las tandas previas y la
 * cuenta son las mismas para la mesa y para el pedido de Carlos.
 */
let refActual    = null;
let nombreLlevar = '';       // lo que se está escribiendo en "nombre del pedido"

let borrador    = [];        // la tanda que se está armando
let escritoDesde = 0;        // si lo escrito es de antes y no se envió, de cuándo
let editando    = null;      // uid del ítem abierto en la hoja de modificar
let separado    = null;      // { de, uid } si la hoja separó un plato de su fila
let editandoTanda = null;    // { id, modo, permiso } cuando se está corrigiendo una tanda ya enviada
let guardando   = false;     // hay una corrección esperando a que la nube diga que sí
let seleccion   = new Map(); // lo que se va a cobrar

/* La pregunta del final, "¿cuántos con menestra de lenteja?", mientras
   está abierta: { para, contadas: { cantidad, lenteja } | null, nuevas,
   lineas: [{ nombre, detalle, cantidad, lenteja }] }. Los platos de la
   mesa se cuentan juntos; cada línea es algo que dice la suya. `nuevas`
   son los de la mesa que, al corregir una tanda en marcha, salen aparte:
   llevan su propia cuenta. */
let pregunta = null;
/* Lo que se acaba de contestar, para el envío que va justo detrás. La
   cuenta de la mesa no queda escrita en ningún plato: viaja aquí. */
let respondida = null;

/* Hay un envío preguntando a la nube si queda de todo: mientras dure,
   otro Enviar no hace nada (ver enviar). */
let enviando = false;

/** La referencia que entiende Servicio; null mientras el pedido no tenga nombre. */
const ref = () => (refActual && !refActual.nuevoLlevar) ? refActual : null;

const esLlevar = () => !!(refActual && (refActual.sesion || refActual.nuevoLlevar));

const money = n => (CFG.moneda || '$') + Number(n || 0).toFixed(2);
const tienePrecio = p => typeof p.precio === 'number' && !isNaN(p.precio);
/** Sin tildes y en minúscula: "camarón" y "camaron" tienen que encontrarse igual. */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
const $ = id => document.getElementById(id);

function toast(texto) {
    const t = $('toast');
    t.textContent = texto;
    t.classList.add('visible');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('visible'), 2600);
}

/**
 * Avisa que una comanda salió, pero solo si de verdad salió. Decir
 * "enviado" cuando está atorada en la cola sería lo peor que puede
 * hacer este sistema: uno se queda tranquilo y la cocina nunca se
 * entera.
 *
 * AL REVÉS TAMBIÉN. Esto se preguntaba en el mismo instante de tocar
 * Enviar, con el pedido todavía en el aire, y la respuesta era siempre
 * SIN RED, con la tanda ya puesta delante del parrillero. Un aviso que
 * sale en todos los pedidos no avisa de nada el día que es verdad: se
 * espera a saber qué pasó, que casi siempre es menos de un segundo.
 */
async function avisarEnviada(comanda) {
    const codigo = comanda.codigo || Servicio.codigoDe(comanda);
    const turno = ultimoAviso = {};
    toast(codigo + ' enviando…');
    for (let i = 0; i < 25 && Servicio.comoSalio(comanda.id) === 'en-camino'; i++) {
        await new Promise(sigue => setTimeout(sigue, 100));
    }
    if (turno !== ultimoAviso) return;          // ya se mandó otro: se habla de ese

    toast(codigo + {
        'salio':     ' enviado',
        'en-camino': ' anotado — SIN RED, la cocina todavía no lo ve',
        'rechazada': ' NO salió: la nube lo rechazó'
    }[Servicio.comoSalio(comanda.id)]);
}
let ultimoAviso = null;

/* ============================================================
   1. ENTRAR
   ============================================================ */

async function entrar() {
    const correo = $('lock-correo').value.trim();
    const clave  = $('lock-clave').value;
    const error  = $('lock-error');

    if (!correo || !clave) { error.textContent = 'Falta el correo o la clave.'; return; }

    $('lock-entrar').disabled = true;
    try {
        await Sync.entrar(correo, clave);
        abrirApp();
    } catch (e) {
        error.textContent = e.message === 'sin-configurar'
            ? 'Este local todavía no tiene la nube conectada.'
            : 'Correo o clave incorrectos.';
    } finally {
        $('lock-entrar').disabled = false;
    }
}

/**
 * Tomar pedidos y cobrar es del mesero y del gerente. La cocina y la
 * parrilla tienen cuenta del local, pero eso no las hace meseros: con
 * el correo de la cocina se entraba aquí y se podía anotar y cobrar.
 *
 * Se le dice cuál es su pantalla, no solo que no puede.
 */
function negarPaso() {
    const quien = Sync.correoSesion ? Sync.correoSesion() : '';
    const suya = { cocina: 'cocina.html', parrilla: 'parrilla.html' }[Servicio.rol()];
    Sync.salir();
    $('lock').hidden = false;
    $('lock-error').textContent = quien
        ? `${quien} no toma pedidos.` + (suya ? ` Tu pantalla es ${suya}.` : '')
        : 'Esa cuenta no está en la lista del equipo del local.';
}

function abrirApp() {
    /* El asador entra a anotar: le llegan pedidos directos y tiene que
       poder tomarlos sin ir a buscar al mesero. Cobrar es otra cosa —
       eso lo filtra puedeCobrar() en cada botón de dinero. */
    if (!Servicio.puedeAnotar()) { negarPaso(); return; }

    $('lock').hidden = true;
    ajustarSegunPermiso();
    Servicio.limpiarViejo(2);
    Servicio.iniciar(redibujar);
    verMesas();
    abrirCodigoDeLaDireccion();
}

/** Fuera los enlaces a pantallas que esta cuenta no puede abrir. */
function ajustarSegunPermiso() {
    document.querySelectorAll('.srv-links a[href]').forEach(a => {
        const destino = a.getAttribute('href') || '';
        if (destino.includes('panel')) { a.hidden = Servicio.rol() !== 'gerente'; return; }
        const pantalla = destino.includes('parrilla') ? 'asador'
                       : destino.includes('cocina')   ? 'cocina' : null;
        if (pantalla) a.hidden = Servicio.permisoEn(pantalla) === 'no';
    });
}

/* ============================================================
   2. ESTADO DE LA CONEXIÓN

   Si algo no salió, se ve en rojo con la cuenta de lo que falta.
   Nadie debe poder creer que la cocina ya lo tiene cuando no.
   ============================================================ */

function pintarRed() {
    const el = $('red');
    const enCola = Servicio.pendientes();
    /* Se cuentan los pedidos, que es lo que preocupa. Cada uno lleva detrás
       su mesa y su cuenta, y tres pedidos salían como "6 sin enviar". */
    const pedidos = Servicio.sinLlegar().filter(x => x.como === 'en-camino').length;
    const faltan = Servicio.atascado() ? pedidos || enCola : 0;

    el.className = 'srv-red ' + (faltan ? 'caido' : enCola ? 'saliendo' : 'ok');
    poner(el, faltan ? `<i class="fas fa-triangle-exclamation"></i> ${faltan} sin enviar`
            : enCola ? 'enviando…'
            : `<i class="fas fa-circle"></i>`);

    pintarAlarma(faltan);
}

/* Las mesas y los avisos se repasan cada segundo o dos. Volver a escribir
   lo mismo cambia el botón a mitad de un clic, y con ratón ese clic se
   pierde sin que pase nada en la pantalla. */
function poner(el, html) {
    if (el._puesto === html) return;
    el._puesto = html;
    el.innerHTML = html;
}

/**
 * El motivo va a la vista, no escondido detrás de un toque. Cuando algo
 * no sale hay que poder leer por qué sin buscarlo: al que está de pie
 * con la cocina esperando no se le puede pedir que investigue.
 */
function pintarAlarma(faltan) {
    const caja = $('alarma');
    if (!caja) return;

    const rechazadas = Servicio.apartadas();
    if (!faltan && !rechazadas) { caja.hidden = true; return; }

    const quien = (typeof Sync !== 'undefined' && Sync.correoSesion) ? Sync.correoSesion() : '';
    caja.hidden = false;

    if (faltan) {
        poner(caja, `
            <strong><i class="fas fa-triangle-exclamation"></i> ${faltan} sin enviar</strong>
            <span>${esc(Servicio.porQueNoSale() || 'Sin detalle todavía.')}</span>
            ${quien ? `<small>Entraste como ${esc(quien)}</small>` : ''}
            <small>Lo que anotaste no se pierde: sale solo en cuanto se resuelva.</small>`);
        return;
    }

    /* Lo que la nube rechazó ya no se reintenta y no traba lo demás,
       pero tampoco se tira sin que nadie lo vea. */
    const cuales = Servicio.detalleApartado().slice(0, 6).join(' · ');
    poner(caja, `
        <strong><i class="fas fa-ban"></i> ${rechazadas} que la nube rechaza</strong>
        <span>No van a salir con esta cuenta. Casi siempre son de cuando
              este celular se usó con otro correo.</span>
        ${cuales ? `<span>${esc(cuales)}</span>` : ''}
        ${quien ? `<small>Entraste como ${esc(quien)}</small>` : ''}
        <span class="srv-alarma-btns">
            <button data-rechazadas="descartar">Descartar</button>
            <button data-rechazadas="reintentar">Reintentar</button>
        </span>`);
}

function resolverRechazadas(que) {
    if (que === 'reintentar') { Servicio.reintentarApartado(); toast('Reintentando…'); return; }
    const n = Servicio.apartadas();
    if (!confirm(`¿Descartar ${n} cosa(s) que la nube rechaza?\n\n` +
                 `Si alguna era un pedido de verdad, la cocina nunca lo vio ` +
                 `y hay que volver a anotarlo.`)) return;
    Servicio.descartarApartado();
    toast('Descartado');
}

/* ============================================================
   2b. NINGÚN PEDIDO SE QUEDA POR EL CAMINO SIN QUE SE SEPA

   El rojito de arriba se ve si uno está mirando, y con una mesa delante
   nadie mira ahí. Un pedido que no llegó se descubría a los diez
   minutos, cuando el cliente preguntaba por él.

   Aquí se vigilan los tres sitios donde se puede quedar uno:

     · escrito y nunca enviado
     · enviado, y la nube todavía no lo tiene (o no lo quiso)
     · en la nube, y la pantalla que lo cocina no contesta

   y se dice con un cartel que no se quita solo, con sonido y vibración,
   hasta que se arregle o el mesero conteste que ya fue a avisar.
   ============================================================ */

const TARDA_EN_SALIR = 8000;      // lo normal es menos de un segundo
const TARDA_EN_VERSE = 40000;     // la pantalla de la cocina contesta en uno o dos
const TARDA_OLVIDADO = 60000;     // escrito, sin enviar, y el mesero ya en otra cosa
const VUELVE_A_SONAR = 15000;
const DE_OTRO_DIA    = 6 * 3600000;   // un rechazo así de viejo ya no le urge a nadie

let cajaNoLlego  = null;
let ultimoPitido = 0;
let despierto    = null;
const yaLoSabe   = new Set();     // el mesero tocó "Ya avisé"
const yaPito     = new Set();
const faltaban   = new Map();     // clave -> código, para decir cuándo llegó

/** Con qué nombre se guarda lo escrito en una cuenta. */
const claveDe = r => !r ? '' : r.mesa ? 'm' + r.mesa : r.sesion ? 's' + r.sesion : 'llevar';

const refDe = clave => clave === 'llevar' ? { nuevoLlevar: true }
    : clave[0] === 'm' ? { mesa: Number(clave.slice(1)) } : { sesion: clave.slice(1) };

function loQueNoHaLlegado() {
    const cosas = [];
    const codigo = c => esc(c.codigo || Servicio.codigoDe(c));

    Servicio.sinLlegar().forEach(({ comanda: c, como }) => {
        if (como === 'rechazada') {
            if (Servicio.ahora() - c.creado > DE_OTRO_DIA) return;      // queda en el aviso rojo de arriba
            cosas.push({ clave: 'r:' + c.id, codigo: codigo(c),
                uno: 'NO LLEGÓ a la cocina', varios: 'pedidos NO LLEGARON a la cocina',
                detalle: 'La nube no lo aceptó. Avisa de palabra o vuelve a anotarlo.' });
        } else if (Servicio.ahora() - c.creado > TARDA_EN_SALIR) {
            cosas.push({ clave: 'e:' + c.id, codigo: codigo(c),
                uno: 'TODAVÍA NO LLEGA a la cocina', varios: 'pedidos TODAVÍA NO LLEGAN a la cocina',
                detalle: 'Sigue intentando solo: no cierres esta página. Mientras tanto, avisa de palabra.' });
        }
    });

    Servicio.sinRecibir(TARDA_EN_VERSE).forEach(({ comanda: c, pantallas }) => {
        const quien = pantallas.map(p => p === 'asador' ? 'la parrilla' : 'la cocina').join(' y ');
        cosas.push({ clave: 'p:' + c.id, codigo: codigo(c),
            uno: `no lo han visto en ${quien}`, varios: `pedidos que no han visto en ${quien}`,
            detalle: 'La nube sí lo tiene, pero esa pantalla no contesta. Avisa de palabra y que la revisen.' });
    });

    const escritos = Servicio.getEscritos();
    const delante = !$('vista-mesa').hidden ? claveDe(refActual) : '';
    Object.keys(escritos).forEach(k => {
        const e = escritos[k];
        if (k === delante || Date.now() - e.cuando < TARDA_OLVIDADO) return;
        const n = e.items.reduce((s, it) => s + it.cantidad, 0);
        const donde = k === 'llevar' ? 'Para llevar' + (e.nombre ? ' de ' + e.nombre : '') : Servicio.nombreDeCuenta(refDe(k));
        cosas.push({ clave: 'b:' + k + e.cuando, unaVez: true, escrito: k,
            uno: `${esc(donde)}: NO enviaste el pedido`,
            detalle: `Quedó escrito con ${n === 1 ? '1 plato' : n + ' platos'}, pero no lo enviaste.` });
    });
    return cosas;
}

function vigilarLlegada() {
    if (!$('lock').hidden) return;            // todavía no ha entrado nadie
    const cosas = loQueNoHaLlegado();

    // Lo que faltaba y ya llegó también se dice: alguien lo está esperando
    const siguen = new Set(cosas.map(x => x.clave));
    faltaban.forEach((codigo, clave) => {
        if (siguen.has(clave)) return;
        faltaban.delete(clave);
        yaLoSabe.delete(clave);
        const c = Servicio.getComandas()[clave.slice(2)];
        if (c && c.estado !== 'anulado' && Servicio.comoSalio(c.id) === 'salio') toast((c.codigo || '') + ' ya llegó');
    });
    cosas.forEach(x => { if (!x.escrito) faltaban.set(x.clave, x.codigo); });

    const faltan = cosas.filter(x => !yaLoSabe.has(x.clave));
    pintarNoLlego(faltan);
    noDormirse(Servicio.sinLlegar().some(x => x.como === 'en-camino'));

    const suenan = faltan.filter(x => !x.unaVez || !yaPito.has(x.clave));
    if (!suenan.length || Date.now() - ultimoPitido < VUELVE_A_SONAR) return;
    ultimoPitido = Date.now();
    suenan.forEach(x => yaPito.add(x.clave));
    vibrarSiSePuede([400, 150, 400, 150, 400]);
    if (typeof Llamada !== 'undefined' && Llamada.sonar) Llamada.sonar();
}

function pintarNoLlego(faltan) {
    if (!cajaNoLlego) {
        if (!faltan.length || !document.body) return;
        cajaNoLlego = document.createElement('div');
        cajaNoLlego.className = 'nollego';
        document.body.appendChild(cajaNoLlego);
    }
    cajaNoLlego.hidden = !faltan.length;

    /* A todos los que les pasa lo mismo, juntos y con un solo botón. Con
       el wifi caído diez minutos se acumulan, y uno por uno taparían la
       pantalla en la que hay que seguir anotando. */
    const grupos = new Map();
    faltan.forEach(x => {
        const cual = x.escrito ? x.clave : x.uno;
        grupos.set(cual, (grupos.get(cual) || []).concat(x));
    });

    const carta = juntos => {
        const x = juntos[0];
        const varios = juntos.length > 1;
        return `
        <div class="nollego-uno ${x.escrito ? 'escrito' : ''}">
            <strong><i class="fas fa-triangle-exclamation"></i>
                ${varios ? juntos.length + ' ' + x.varios : x.escrito ? esc(x.uno) : `${esc(x.codigo)} ${esc(x.uno)}`}</strong>
            ${varios ? `<span>${juntos.map(y => esc(y.codigo)).join(' &nbsp;·&nbsp; ')}</span>` : ''}
            <span>${esc(x.detalle)}</span>
            <div class="nollego-btns">${x.escrito
                ? `<button data-escrito-borrar="${esc(x.escrito)}">Borrarlo</button>
                   <button class="fuerte" data-escrito-abrir="${esc(x.escrito)}">Abrirlo</button>`
                : `<button class="fuerte" data-ya-avise="${esc(juntos.map(y => y.clave).join(' '))}">Ya avisé de palabra</button>`}
            </div>
        </div>`;
    };
    poner(cajaNoLlego, [...grupos.values()].map(carta).slice(0, 3).join(''));
}

/* Vibrar solo se puede después de que alguien tocó la pantalla; antes, el
   navegador lo bloquea y lo anota como error. */
function vibrarSiSePuede(patron) {
    try {
        const tocado = !navigator.userActivation || navigator.userActivation.hasBeenActive;
        if (tocado && navigator.vibrate) navigator.vibrate(patron);
    } catch (e) {}
}

/** Un celular dormido no reintenta ni suena: mientras falte algo por salir, no se apaga. */
async function noDormirse(haceFalta) {
    if (!haceFalta) { if (despierto) { despierto.release().catch(() => {}); despierto = null; } return; }
    if (despierto || typeof navigator === 'undefined' || !navigator.wakeLock || document.hidden) return;
    try {
        despierto = await navigator.wakeLock.request('screen');
        despierto.addEventListener('release', () => { despierto = null; });
    } catch (e) { despierto = null; }
}

/** Guarda lo que hay escrito en esta cuenta, para que salir de ella no lo borre. */
function guardarEscrito() {
    if (!refActual || editandoTanda) return;
    Servicio.guardarEscrito(claveDe(refActual), borrador.length
        ? { items: borrador, nombre: refActual.nuevoLlevar ? nombreLlevar : '' } : null);
}

/** Lo que quedó escrito y sin enviar en esta cuenta, de vuelta a la pantalla. */
function recuperarEscrito() {
    const e = Servicio.getEscritos()[claveDe(refActual)];
    borrador = e ? e.items : [];
    escritoDesde = e ? e.cuando : 0;
    return e;
}

function borrarEscrito(clave) {
    Servicio.guardarEscrito(clave, null);
    if (clave === claveDe(refActual) && !editandoTanda) { borrador = []; escritoDesde = 0; }
    if (!$('vista-mesa').hidden) pintarMesa();
    if (!$('vista-mesas').hidden) pintarMesas();
    vigilarLlegada();
}

/* ============================================================
   3. VISTA: LAS MESAS
   ============================================================ */

function verMesas() {
    mostrarVista('mesas');
    $('titulo').textContent = 'Mesas';
    $('volver').hidden = true;
    pintarDesdeLasMesas();
    pintarEntrantes();
    pintarDomicilios();
    pintarMesas();
    if (cajaDeLaMesa) cajaDeLaMesa.hidden = true;
}

/**
 * Los pedidos que mandaron los comensales desde su celular.
 * Se confirman de un toque: recién ahí salen a la parrilla y a la
 * cocina. Es el mismo gesto de hoy, cuando el comensal levanta la
 * mano y uno se acerca — solo que ya no hay que escribirlo.
 */
function pintarEntrantes() {
    const lista = Servicio.getEntrantes();
    const cont = $('entrantes');

    if (!lista.length) { cont.innerHTML = ''; return; }

    cont.innerHTML = `
        <div class="entrantes">
            <h2 class="entrantes-titulo">
                <i class="fas fa-hand"></i>
                ${lista.length} pedido${lista.length > 1 ? 's' : ''} desde la mesa
            </h2>
            ${lista.map(e => {
                const total = e.items.reduce((s, i) => s + i.precio * i.cantidad, 0);
                const espera = Math.round((Date.now() - e.creado) / 60000);
                return `
                <div class="entrante">
                    <div class="entrante-top">
                        <strong>${e.mesa ? esc(Store.nombreMesa(e.mesa)) : 'Sin mesa'}</strong>
                        <span>hace ${espera} min · ${money(total)}</span>
                    </div>
                    <div class="entrante-items">
                        ${e.items.map(i => `${i.cantidad} ${esc(i.nombre)}`).join(' · ')}
                    </div>
                    ${e.nota ? `<div class="entrante-nota">${esc(e.nota)}</div>` : ''}
                    <div class="entrante-btns">
                        <button class="btn-descartar" data-descartar="${e.llave}">Descartar</button>
                        <button class="btn-confirmar-e" data-confirmar="${e.llave}">
                            <i class="fas fa-check"></i> Confirmar y enviar
                        </button>
                    </div>
                </div>`;
            }).join('')}
        </div>`;
}

/**
 * Confirmar un pedido del comensal: recién ahí sale a la parrilla y a
 * la cocina.
 *
 * Se apaga el botón mientras se resuelve. Confirmar pide permiso a la
 * nube antes de crear nada, y ese viaje deja una rendija para tocar dos
 * veces — que es justo lo que se está evitando.
 */
function confirmarEntrante(llave, platos, boton, menestra) {
    if (boton) boton.disabled = true;
    Servicio.confirmarEntrante(llave, undefined, platos, menestra).then(c => {
        if (!c) return;
        if (c.ocupado) { toast('Ese pedido ya lo confirmó otro celular'); return; }
        avisarEnviada(c);
    }).catch(() => {
        if (boton) boton.disabled = false;
        toast('No se pudo confirmar. Inténtalo otra vez.');
    });
}

/* El comensal pide desde su celular y ahí no se le pregunta de qué
   quiere la menestra. Se pregunta al confirmarlo, que es cuando el
   mesero se acerca a la mesa, con la misma pregunta del final que un
   pedido tomado a mano (ver preguntarMenestra). El que no lleva
   menestra se sigue confirmando de un toque. */
function pedirConfirmar(llave, boton) {
    const e = Servicio.getEntrantes().find(x => x.llave === llave);
    if (e && preguntaMenestra(e.items)) {
        return abrirPregunta({
            para: 'entrante', llave, mesa: e.mesa, items: e.items,
            contadas: contadasDe(e.items.filter(Servicio.menestraContada), 0),
            lineas: e.items.map((it, i) => Servicio.menestraPropia(it)
                ? { i, nombre: it.nombre, detalle: '', cantidad: it.cantidad, lenteja: 0 } : null)
                .filter(Boolean)
        });
    }
    return confirmarEntrante(llave, undefined, boton);
}

/** ¿Hay algo que preguntar de la menestra de esos platos? */
const preguntaMenestra = items =>
    items.some(it => Servicio.menestraContada(it) || Servicio.menestraPropia(it));

/**
 * Lo que se respondió de un pedido del comensal: la cuenta de la mesa,
 * y cada línea que dice la suya partida por clase.
 */
function confirmarConMenestra(p) {
    // Mientras se preguntaba, otro celular pudo habérselo llevado
    if (!Servicio.getEntrantes().some(x => x.llave === p.llave)) {
        toast('Ese pedido ya no está en la bandeja');
        return;
    }

    confirmarEntrante(p.llave, platosConLenteja(p.items, p.lineas), null, cuentaDicha(p.contadas));
}

/** Cada línea que dice la suya, partida en lo de frejol y lo de lenteja. */
function platosConLenteja(items, lineas) {
    const platos = [];
    items.forEach((it, i) => {
        const l = lineas.find(x => x.i === i);
        if (!l) { platos.push(it); return; }
        const lenteja = Math.min(l.lenteja, it.cantidad);
        if (it.cantidad > lenteja) platos.push({ ...it, cantidad: it.cantidad - lenteja, menestra: 'frejol' });
        if (lenteja > 0)           platos.push({ ...it, cantidad: lenteja, menestra: 'lenteja' });
    });
    return platos;
}

/* ============================================================
   EL PEDIDO DEL CLIENTE CON SU CÓDIGO QR, Y EL DE DOMICILIO

   Lo que pide el comensal desde su celular ya no le llega solo al
   mesero: lo trae como un QR y se escanea aquí, delante de él. A
   domicilio llega por el enlace que da el gerente y espera en su
   sección. Ninguno va a la cocina hasta que se toca Aceptar, y la mesa
   la pone el mesero, no lo que diga el celular del cliente.
   ============================================================ */

/** Lo que se está revisando: { clase: 'qr'|'domicilio', ... }, o null. */
let revisando = null;

const esc = t => String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const horaCorta = ts => new Date(ts).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });

/** El código que trae un QR: el enlace a esta pantalla, o el código suelto. */
function codigoDeTexto(texto) {
    const t = String(texto || '').trim();
    try {
        const q = new URL(t).searchParams.get('qr');
        if (q) return q;
    } catch (e) { /* no es un enlace */ }
    return /^[A-Za-z0-9_-]{22,40}$/.test(t) ? t : null;
}

/** Se llegó con la cámara normal del celular: comanda.html?qr=… */
function abrirCodigoDeLaDireccion() {
    let q = null;
    try { q = new URLSearchParams(location.search).get('qr'); } catch (e) {}
    if (!q) return;
    // Que recargar la página no vuelva a abrir el mismo pedido
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    abrirCodigo(q);
}

/* ---------- El escáner ---------- */

let escaner = null;      // { stream, reloj }

async function abrirEscaner() {
    $('hoja-escaner').classList.add('open');
    const nota = $('escaner-nota');
    const caja = $('escaner-caja');

    /* La cámara normal del celular también sirve: el QR es un enlace que
       abre esta pantalla con el pedido. Por eso, si aquí no se puede, se
       dice cómo hacerlo, en vez de un "no compatible". */
    const sinLector = 'Este celular no lee el código desde aquí. Abre la cámara normal del celular ' +
                      'y apunta al código: se abre el pedido solo.';
    if (typeof BarcodeDetector === 'undefined' || !navigator.mediaDevices) {
        caja.hidden = true; nota.textContent = sinLector; return;
    }
    try {
        const formatos = await BarcodeDetector.getSupportedFormats();
        if (formatos.indexOf('qr_code') < 0) { caja.hidden = true; nota.textContent = sinLector; return; }
    } catch (e) { /* algunos no lo dicen; se intenta igual */ }

    caja.hidden = false;
    nota.textContent = 'Apunta al código QR que te muestra el cliente.';

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (!$('hoja-escaner').classList.contains('open')) { stream.getTracks().forEach(t => t.stop()); return; }
        const video = $('escaner-video');
        video.srcObject = stream;
        await video.play();

        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        escaner = { stream, reloj: null };

        const mirar = async () => {
            if (!escaner) return;
            try {
                const vistos = await detector.detect(video);
                if (vistos.length) {
                    const codigo = codigoDeTexto(vistos[0].rawValue);
                    if (codigo) { cerrarEscaner(); abrirCodigo(codigo); return; }
                    nota.textContent = 'Ese código no es de un pedido de este local.';
                }
            } catch (e) { /* un cuadro que no se pudo leer: el siguiente */ }
            if (escaner) escaner.reloj = setTimeout(mirar, 250);
        };
        mirar();
    } catch (e) {
        caja.hidden = true;
        nota.textContent = e && e.name === 'NotAllowedError'
            ? 'No hay permiso para usar la cámara. Dáselo en el candado de la barra de direcciones, ' +
              'o abre la cámara normal del celular y apunta al código.'
            : sinLector;
    }
}

function cerrarEscaner() {
    if (escaner) {
        clearTimeout(escaner.reloj);
        escaner.stream.getTracks().forEach(t => t.stop());
        escaner = null;
    }
    const video = $('escaner-video');
    if (video) video.srcObject = null;
    $('hoja-escaner').classList.remove('open');
}

/* ---------- Revisar el pedido ---------- */

const MOTIVO_QR = {
    invalido:    'Ese código no es de un pedido de este local.',
    'no-existe': 'Ese pedido no existe. Pídele al cliente que lo vuelva a enviar.',
    aceptado:    'Ese pedido ya se aceptó.',
    rechazado:   'Ese pedido ya se rechazó.',
    cancelado:   'El cliente cambió o retiró este pedido. Pídele que te enseñe el que tiene ahora en su celular.',
    vencido:     'Ese código venció: nadie lo escaneó a tiempo. Pídele al cliente que vuelva a enviar el pedido.',
    'sin-red':   'No se pudo leer el pedido. Revisa la conexión y vuelve a escanear.',
    negado:      'La nube no dejó resolverlo: venció, o esta cuenta no puede aceptar pedidos.',
    'sin-permiso': 'Esta cuenta no puede aceptar pedidos.',
    'sin-permiso-leer': 'La nube no deja leer el pedido. Revisa que las reglas nuevas estén publicadas en Firebase.',
    'sin-nombre': 'Escribe a nombre de quién va el pedido.',
    'sin-platos': 'No queda nada que mandar: todo lo de este pedido se acabó.'
};

async function abrirCodigo(codigo) {
    revisando = null;
    $('pedido-titulo').textContent = 'Pedido del cliente';
    $('pedido-cuerpo').innerHTML = '<p class="hoja-nota">Buscando el pedido…</p>';
    $('pedido-btns').innerHTML = '';
    $('hoja-pedido').classList.add('open');

    const r = await Servicio.abrirPedidoQR(codigo);
    if (!r.ok) { pintarNoSePuede(r, () => abrirCodigo(codigo)); return; }

    const p = r.pedido;
    revisando = {
        clase: 'qr', codigo, pedido: p,
        // De un celular que ya pidió: va a su cuenta, sin escoger mesa
        cuenta: p.cuenta || null,
        mesa: p.cuenta ? p.cuenta.mesa : p.tipo === 'mesa' ? (Number(p.mesa) || 0) : 0,
        nombre: p.cuenta ? p.cuenta.nombre : p.tipo === 'llevar' ? (p.nombre || '') : '',
        elegidas: {}
    };
    pintarRevision();
}

function abrirDomicilioRevision(enlace, id) {
    const p = Servicio.getDomicilios().find(x => x.enlace === enlace && x.id === id);
    if (!p) { toast('Ese pedido ya no está.'); return; }
    revisando = { clase: 'domicilio', enlace, id, pedido: p, mesa: 0, nombre: p.nombre || '', elegidas: {} };
    $('hoja-pedido').classList.add('open');
    if (p.estadoVisto !== 'pendiente') { pintarDomicilioResuelto(p); return; }
    pintarRevision();
}

/** Por qué no se puede, dicho claro, y nada que tocar salvo cerrar o reintentar. */
function pintarNoSePuede(r, reintentar) {
    revisando = null;
    const quien = r.por ? ` (lo aceptó ${esc(String(r.por).split('@')[0])})` : '';
    $('pedido-cuerpo').innerHTML = `
        <div class="rev-aviso"><i class="fas fa-ban"></i>
            <span>${esc(MOTIVO_QR[r.motivo] || 'No se pudo abrir ese pedido.')}${r.motivo === 'aceptado' ? quien : ''}</span></div>`;
    $('pedido-btns').innerHTML = r.motivo === 'sin-red'
        ? '<button class="rev-otra" data-rev-reintentar>Reintentar</button>' : '';
    abrirCodigo._reintentar = reintentar;
}

/**
 * Lo que de verdad se va a mandar: con el NOMBRE Y EL PRECIO DE LA
 * CARTA, no los que trae el pedido. El pedido lo escribió el celular del
 * cliente, y lo que viene de ahí se puede cambiar: sin esto, una cola a
 * un centavo entraba a la cuenta a un centavo. Lo que se acabó o ya no
 * está en la carta no sale, y se dice.
 *
 * Y CON LO QUE EL CLIENTE ELIGIÓ: sin arroz, término, las carnes del
 * mixto, para llevar, de qué menestra. Pasa por la misma regla que la
 * hoja del plato (Servicio.eleccionValida): lo que el plato no admite se
 * cae solo, y a la cocina le llega como si lo hubiera escrito el mesero.
 *
 * `incompletos` son los mixtos a los que les falta escoger carnes —o
 * cuya carne se acabó mientras tanto—: el asador no sabría qué poner, así
 * que no se acepta hasta que el mesero las escoge aquí mismo.
 *
 * Lo que pide más de lo que queda se recorta a lo que hay, y se dice:
 * con tres pollos en la nevera, a la cocina no le llegan cinco.
 */
function platosDeLaRevision() {
    const llevar = revisando.clase === 'domicilio' || revisando.pedido.tipo === 'llevar' ||
                   !!(revisando.cuenta && !revisando.cuenta.mesa);
    const salen = [], fuera = [], cambiados = [], incompletos = [];
    const elegidas = revisando.elegidas || {};
    const quedan = {};                       // lo que va quedando de cada producto, pedido a pedido
    const queda = prod => {
        if (!(prod in quedan)) { const q = Servicio.quedanDe(prod); quedan[prod] = q === null ? Infinity : q; }
        return quedan[prod];
    };

    (revisando.pedido.items || []).forEach((it, i) => {
        const pedido = elegidas[i] ? Object.assign({}, it, { elegidas: elegidas[i] }) : it;
        const limpio = Servicio.eleccionValida(pedido, { llevar, publico: true });
        const cant = Math.max(1, Math.min(50, Math.floor(Number(it.cantidad) || 1)));
        if (!limpio || !Servicio.sePuedePedir(limpio.platoId)) {
            fuera.push(`${cant} ${it.nombre || it.platoId}`);
            return;
        }
        if (Number(it.precio) !== limpio.precio) cambiados.push(limpio.nombre);

        const p = Store.findPlato(limpio.platoId);
        if (p.elegir) {
            const acabada = limpio.elegidas.find(id => !Servicio.sePuedePedir(id));
            if (limpio.faltaElegir || acabada) {
                incompletos.push(i);
                salen.push(Object.assign(limpio, { i, faltaElegir: true,
                    acabada: acabada ? (Store.findPlato(acabada) || {}).nombre || acabada : '' }));
                return;
            }
        }

        /* Cuántos caben con lo que queda. Un mixto gasta de dos neveras a
           la vez, así que manda la más corta. */
        const consumo = Servicio.consumoDe(limpio);
        let caben = limpio.cantidad;
        Object.keys(consumo).forEach(prod => {
            const porUno = consumo[prod] / limpio.cantidad;
            if (porUno > 0) caben = Math.min(caben, Math.floor(queda(prod) / porUno));
        });
        caben = Math.max(0, caben);
        Object.keys(consumo).forEach(prod => { quedan[prod] = queda(prod) - consumo[prod] / limpio.cantidad * caben; });
        if (caben < limpio.cantidad) fuera.push(`${limpio.cantidad - caben} ${limpio.nombre}`);
        if (caben > 0) salen.push(Object.assign(limpio, { i, cantidad: caben }));
    });
    return { salen, fuera, cambiados, incompletos, llevar };
}

/** Lo que se manda: sin las marcas de la pantalla, y los de la mesa sin su menestra (va en la cuenta). */
const paraMandar = platos => platos.map(it => {
    const { i, faltaElegir, acabada, ...resto } = it;
    if (Servicio.menestraContada(resto)) delete resto.menestra;
    return resto;
});

/** Las carnes de un mixto, para escogerlas aquí si el cliente no pudo. */
function carnesDeLaRevision(it) {
    const p = Store.findPlato(it.platoId);
    if (!p || !p.elegir) return '';
    const puestas = (revisando.elegidas || {})[it.i] || [];
    return `
        <div class="rev-carnes">
            <span>${it.acabada ? `Se acabó la ${esc(it.acabada)}. ` : ''}Escoge ${p.elegir.cuantas} carnes:</span>
            <div class="mod-chips">
                ${Servicio.carnesDelMixto(p, puestas).map(id => {
                    const c = Store.findPlato(id);
                    const veces = puestas.filter(e => e === id).length;
                    const hay = c && seVende(c);
                    return `<button class="chip ${veces ? 'on' : ''} ${hay ? '' : 'sin-stock'}" data-rev-eleg="${it.i}|${id}"
                                ${hay ? '' : 'disabled'}>${esc(c ? c.nombre : id)}${veces > 1 ? ` ×${veces}` : ''}</button>`;
                }).join('')}
            </div>
        </div>`;
}

/** Tocar una carne del mixto en la revisión: como en la hoja del plato. */
function elegirEnRevision(i, id) {
    if (!revisando) return;
    const it = (revisando.pedido.items || [])[i];
    const p = it && Store.findPlato(it.platoId);
    if (!p || !p.elegir) return;
    revisando.elegidas = revisando.elegidas || {};
    const ya = revisando.elegidas[i] || [];
    revisando.elegidas[i] = ya.length >= p.elegir.cuantas ? [id] : ya.concat(id);
    pintarRevision();
}

function pintarRevision() {
    const rv = revisando;
    const p = rv.pedido;
    const { salen, fuera, cambiados, incompletos, llevar: llevarTodo } = platosDeLaRevision();
    const total = salen.reduce((s, it) => s + it.precio * it.cantidad, 0);
    const min = Math.max(0, Math.round((Date.now() - (p.creado || Date.now())) / 60000));

    /* Un pedido de un celular que ya pidió va a SU cuenta: la mesa no se
       escoge, porque ya la escogió el mesero al escanear el primero. */
    const deMas = !!p.pase;
    const modo = rv.clase === 'domicilio' ? 'domicilio'
               : rv.cuenta ? (rv.cuenta.mesa ? 'mesa' : 'llevar')
               : p.tipo === 'llevar' ? 'llevar' : 'mesa';
    const ETIQUETA = { mesa: 'Mesa', llevar: 'Para llevar', domicilio: 'A domicilio' };
    $('pedido-titulo').textContent = deMas ? 'Pide más desde su celular'
        : ETIQUETA[modo] === 'Mesa' ? 'Pedido de mesa' : 'Pedido ' + ETIQUETA[modo].toLowerCase();

    let donde = '';
    if (rv.cuenta) {
        donde = `
            <div class="rev-bloque rev-cuenta">
                <b>${esc(rv.cuenta.mesa ? Store.nombreMesa(rv.cuenta.mesa) : rv.cuenta.nombre + ' · para llevar')}</b>
                <span>Se suma a su cuenta. Ya escaneaste su primer pedido: no hace falta volver a la mesa.</span>
            </div>`;
    } else if (deMas) {
        /* Su cuenta ya no está abierta en este celular: o la cobraron —y
           entonces ese celular ya no tendría que estar pidiendo— o todavía
           no llega. No se le cuelga a la mesa a ciegas. */
        donde = `
            <div class="rev-bloque rev-aviso-cuenta">
                <i class="fas fa-triangle-exclamation"></i>
                <span>No encuentro la cuenta de este celular${p.paseMesa ? ` (era ${esc(Store.laMesa(p.paseMesa))})` : ''}:
                      se cobró o todavía no llega a esta pantalla. Si siguen sentados, escoge su mesa; si ya se fueron, recházalo.</span>
            </div>`;
    }
    if (rv.cuenta) {
        // ya está dicho dónde va
    } else if (modo === 'mesa') {
        donde += `
            <div class="rev-bloque">
                <h3>¿En qué mesa está? <em>Confírmalo mirando la mesa</em></h3>
                <div class="rev-mesas">
                    ${Servicio.mesasALaVista().map(m => `
                        <button class="rev-mesa ${m.conNombre ? 'nombre' : ''} ${rv.mesa === m.n ? 'on' : ''}"
                                data-rev-mesa="${m.n}">${esc(m.nombre)}</button>`).join('')}
                </div>
                ${p.mesa && rv.mesa !== Number(p.mesa)
                    ? `<p class="rev-nota">El cliente marcó ${esc(Store.laMesa(p.mesa))}.</p>` : ''}
            </div>`;
    } else if (modo === 'llevar') {
        const otro = rv.nombre.trim() && Servicio.llevarPorNombre(rv.nombre);
        donde += `
            <label class="campo-srv rev-bloque">
                <span>A nombre de</span>
                <input type="text" id="rev-nombre" maxlength="30" autocomplete="off" value="${esc(rv.nombre)}">
            </label>
            ${otro ? `<p class="rev-nota">Ya hay un pedido para llevar a nombre de ${esc(otro.nombre)}: esto se suma
                      a su cuenta. Si es otra persona, cambia el nombre.</p>` : ''}`;
    } else {
        const d = p.direccion || {};
        const partes = [d.calle, d.numero && 'casa ' + d.numero, d.sector, d.ciudad].filter(Boolean);
        donde = `
            <div class="rev-bloque rev-cliente">
                <div><b>${esc(p.nombre)}</b></div>
                <div><a href="tel:${esc(String(p.telefono).replace(/[^0-9+]/g, ''))}">${esc(p.telefono)}</a></div>
                ${partes.length ? `<div>${esc(partes.join(', '))}</div>` : ''}
                ${p.referencia ? `<div class="rev-nota">${esc(p.referencia)}</div>` : ''}
                ${p.maps && !Servicio.esMapsDeGoogle(p.maps) ? `<div class="rev-nota">El enlace que mandó no es de Google Maps: pídele la ubicación por teléfono.</div>` : ''}
                ${Servicio.esMapsDeGoogle(p.maps) ? `<a class="rev-maps" href="${esc(p.maps)}" target="_blank" rel="noopener noreferrer">
                    <i class="fas fa-location-dot"></i> Abrir en Google Maps</a>` : ''}
            </div>`;
    }

    $('pedido-cuerpo').innerHTML = `
        <div class="rev-cabeza">
            <span class="rev-modo ${modo}">${ETIQUETA[modo]}</span>
            <span>Enviado a las ${horaCorta(p.creado || Date.now())} · hace ${min} min</span>
        </div>
        ${donde}
        <div class="rev-bloque">
            ${salen.map(it => {
                /* La porción para niño la pudo pedir un adulto creyendo que
                   es un plato igual y más barato: el mesero lo tiene
                   delante y es quien lo puede preguntar. */
                const cat = Servicio.categoriaDe(it.platoId);
                const det = (cat && cat.infantil ? ['porción de niño: confirma que es para un niño'] : [])
                    .concat(Servicio.detalleDe(it).filter(d => !(llevarTodo && d === 'para llevar')));
                return `<div class="rev-linea ${it.faltaElegir ? 'incompleta' : ''}">
                            <span>${it.cantidad} ${esc(Servicio.nombreInterno(it.platoId, it.nombre))}
                                  ${det.length ? `<small class="rev-det">${esc(det.join(' · '))}</small>` : ''}</span>
                            <span>${money(it.precio * it.cantidad)}</span></div>
                        ${it.faltaElegir ? carnesDeLaRevision(it) : ''}`;
            }).join('')}
            ${fuera.length ? `<p class="rev-nota rev-mal"><i class="fas fa-triangle-exclamation"></i>
                Se acabó, no se manda: ${esc(fuera.join(', '))}. Díselo al cliente.</p>` : ''}
            ${cambiados.length ? `<p class="rev-nota">Va con el precio de la carta: ${esc(cambiados.join(', '))}.</p>` : ''}
            ${p.nota ? `<div class="rev-notacli"><i class="fas fa-note-sticky"></i> ${esc(p.nota)}</div>` : ''}
            <div class="rev-linea rev-total"><span>Total</span><span>${money(total)}</span></div>
        </div>`;

    const listo = salen.length && !incompletos.length;
    $('pedido-btns').innerHTML = `
        <button class="rev-rechazar" data-rev-rechazar>Rechazar</button>
        <button class="rev-aceptar" data-rev-aceptar ${listo ? '' : 'disabled'}>
            <i class="fas fa-check"></i> ${incompletos.length ? 'Escoge las carnes' : 'Aceptar y enviar'}</button>`;
}

/**
 * Aceptar: si hay platos con menestra, primero la pregunta de siempre.
 *
 * Si el cliente ya dijo de qué la quiere, la pregunta sale con eso
 * marcado y el mesero la confirma de un toque: sigue sin poder saltarse,
 * pero ya no hay que preguntar en la mesa lo que el cliente dijo en su
 * celular.
 */
function pedirAceptar() {
    if (!revisando) return;
    const campo = $('rev-nombre');
    if (campo) revisando.nombre = campo.value.trim();
    const rv = revisando;

    if (!rv.cuenta && rv.clase === 'qr' && rv.pedido.tipo === 'mesa' && !rv.mesa) {
        toast('Toca primero la mesa en la que está.'); return;
    }
    if (!rv.cuenta && rv.clase === 'qr' && rv.pedido.tipo === 'llevar' && !rv.nombre) {
        toast(MOTIVO_QR['sin-nombre']); if (campo) campo.focus(); return;
    }

    const { salen, incompletos } = platosDeLaRevision();
    if (incompletos.length) { toast('Escoge primero las carnes del mixto.'); return; }
    if (!salen.length) { toast(MOTIVO_QR['sin-platos']); return; }

    if (preguntaMenestra(salen)) {
        const contadas = salen.filter(Servicio.menestraContada);
        const deLenteja = contadas.filter(it => it.menestra === 'lenteja').reduce((n, it) => n + it.cantidad, 0);
        const lineas = salen.map((it, i) => Servicio.menestraPropia(it)
            ? { i, nombre: it.nombre, detalle: '', cantidad: it.cantidad,
                lenteja: it.menestra === 'lenteja' ? it.cantidad : 0 } : null).filter(Boolean);
        const dijo = deLenteja + lineas.reduce((n, l) => n + l.lenteja, 0);
        return abrirPregunta({
            para: 'revision', mesa: rv.cuenta ? rv.cuenta.mesa : rv.mesa, items: salen,
            contadas: contadasDe(contadas, deLenteja),
            lineas,
            delCliente: salen.some(it => it.menestra) ? dijo : null
        });
    }
    aceptarRevision(paraMandar(salen), null);
}

let resolviendo = false;

async function aceptarRevision(platos, menestra) {
    const rv = revisando;
    if (!rv || resolviendo) return;
    resolviendo = true;
    $('pedido-btns').classList.add('enviando');

    /* LA ÚLTIMA PREGUNTA, como al enviar un pedido escrito a mano: entre
       que el cliente pidió y ahora, otro celular pudo llevarse las
       últimas costillas. Se le pregunta a la nube y se recorta lo que ya
       no existe, y eso también se le dice al cliente. */
    let aMandar = platos, recortes = [];
    try {
        const revisado = await Servicio.revisarStock(platos);
        aMandar = revisado.items;
        recortes = revisado.recortes;
    } catch (e) { /* sin poder preguntar se manda lo que hay, como siempre */ }

    const fuera = platosDeLaRevision().fuera
        .concat(recortes.map(x => `${x.pedidos - x.entraron} ${x.nombre}`));

    let r;
    try {
        if (!aMandar.length) r = { ok: false, motivo: 'sin-platos' };
        else r = rv.clase === 'qr'
            ? await Servicio.aceptarPedidoQR(rv.codigo, {
                mesa: rv.cuenta ? rv.cuenta.mesa : (rv.pedido.tipo === 'mesa' ? rv.mesa : 0),
                nombre: rv.cuenta ? rv.cuenta.nombre : rv.nombre,
                sesion: rv.cuenta ? rv.cuenta.sesion : undefined,
                platos: aMandar, menestra, nota: rv.pedido.nota, fuera: fuera.join(', ') })
            : await Servicio.aceptarDomicilio(rv.enlace, rv.id, { platos: aMandar, menestra });
    } catch (e) {
        r = { ok: false, motivo: 'sin-red' };
    } finally {
        resolviendo = false;
        $('pedido-btns').classList.remove('enviando');
    }

    if (!r.ok) {
        // Sin red no se dio por hecho: el pedido sigue ahí y se puede volver a tocar
        if (r.motivo === 'sin-red') { toast('Sin conexión: no se aceptó. Vuelve a tocar Aceptar.'); return; }
        if (r.motivo === 'sin-platos' && recortes.length) { avisarRecorte(recortes, false); return; }
        pintarNoSePuede(r);
        return;
    }

    if (rv.clase === 'qr') Servicio.yaResuelto(rv.codigo, 'aceptado');
    cerrarRevision();
    redibujar();
    if (recortes.length) avisarRecorte(recortes, true, r.comanda);
    else avisarEnviada(r.comanda);
}

async function rechazarRevision() {
    const rv = revisando;
    if (!rv || resolviendo) return;
    if (!confirm('¿Rechazar este pedido? No va a la cocina y al cliente le sale que no se aceptó.')) return;
    resolviendo = true;
    let r;
    try {
        r = rv.clase === 'qr' ? await Servicio.rechazarPedidoQR(rv.codigo)
                              : await Servicio.rechazarDomicilio(rv.enlace, rv.id);
    } catch (e) {
        r = { ok: false, motivo: 'sin-red' };
    } finally {
        resolviendo = false;
    }
    if (!r.ok) {
        if (r.motivo === 'sin-red') { toast('Sin conexión: no se rechazó. Vuelve a intentarlo.'); return; }
        pintarNoSePuede(r);
        return;
    }
    if (rv.clase === 'qr') Servicio.yaResuelto(rv.codigo, 'rechazado');
    cerrarRevision();
    redibujar();
    toast('Pedido rechazado');
}

function cerrarRevision() {
    revisando = null;
    $('hoja-pedido').classList.remove('open');
}

/* ---------- Lo que piden las mesas desde su celular ----------

   Con su primer pedido ya escaneado, la mesa puede pedir más, llamar al
   mesero o pedir la cuenta desde el celular. Le aparece aquí, arriba de
   todo, con su mesa; y si el mesero está en otra pantalla —tomando un
   pedido, cobrando— le sale un cartel y le suena, como el timbre de la
   cocina. El pedido de más se abre en la misma hoja que uno escaneado:
   se revisa, se acepta, y recién ahí va a la cocina. */

const haceCuanto = t => {
    const m = Math.max(0, Math.round((Date.now() - (t || Date.now())) / 60000));
    return m < 1 ? 'ahora' : `hace ${m} min`;
};

function pintarDesdeLasMesas() {
    const cont = $('desde-mesas');
    if (!cont) return;
    const { pedidos, llamadas } = Servicio.getDesdeLasMesas();
    if (!pedidos.length && !llamadas.length) { cont.innerHTML = ''; return; }

    cont.innerHTML = `
        <h2 class="mesapide-titulo"><i class="fas fa-mobile-screen"></i> Desde las mesas</h2>
        ${llamadas.map(l => `
            <div class="mesapide llama ${l.que}">
                <i class="fas fa-${l.que === 'cuenta' ? 'cash-register' : 'bell-concierge'}"></i>
                <span class="mesapide-txt"><b>${esc(l.donde)}</b> ${l.que === 'cuenta' ? 'pide la cuenta' : 'te llama'}
                    <small>${haceCuanto(l.cuando)}</small></span>
                <button class="mesapide-btn" data-atender="${esc(l.pase)}">Voy</button>
            </div>`).join('')}
        ${pedidos.map(p => `
            <button class="mesapide pedido" data-mesapide="${esc(p.codigo)}">
                <i class="fas fa-receipt"></i>
                <span class="mesapide-txt"><b>${esc(p.donde)}</b> pide más
                    <small>${esc(p.items.map(i => `${i.cantidad} ${i.nombre}`).join(' · '))} · ${money(p.total)} · ${haceCuanto(p.cuando)}</small></span>
                <span class="mesapide-btn">Ver</span>
            </button>`).join('')}`;
}

/* Lo que ya sonó, para que cada cosa suene una vez. Una llamada nueva de
   la misma mesa vuelve a sonar: se reconoce por su hora. */
const yaSonoDeLaMesa = new Set();
let cajaDeLaMesa = null;

function avisarDesdeLasMesas() {
    const { pedidos, llamadas } = Servicio.getDesdeLasMesas();
    const cosas = llamadas.map(l => ({ clave: 'l:' + l.pase + ':' + l.cuando,
                                       texto: `${l.donde} ${l.que === 'cuenta' ? 'pide la cuenta' : 'te llama'}` }))
        .concat(pedidos.map(p => ({ clave: 'p:' + p.codigo, texto: `${p.donde} pide más` })));

    if (!cajaDeLaMesa) {
        cajaDeLaMesa = document.createElement('button');
        cajaDeLaMesa.className = 'mesapide-caja';
        cajaDeLaMesa.hidden = true;
        cajaDeLaMesa.addEventListener('click', () => { cajaDeLaMesa.hidden = true; verMesas(); });
        if (document.body) document.body.appendChild(cajaDeLaMesa);
    }

    /* En la pantalla de mesas ya se ve arriba de todo: el cartel es para
       cuando el mesero está en otra parte. */
    const enMesas = !$('vista-mesas').hidden;
    if (!cosas.length || enMesas) {
        cajaDeLaMesa.hidden = true;
    } else {
        cajaDeLaMesa.hidden = false;
        cajaDeLaMesa.innerHTML = `<i class="fas fa-mobile-screen"></i>
            <span>${esc(cosas[0].texto)}${cosas.length > 1 ? ` <small>y ${cosas.length - 1} más</small>` : ''}</span>
            <small class="mesapide-caja-ver">ver</small>`;
    }

    const nuevas = cosas.filter(c => !yaSonoDeLaMesa.has(c.clave));
    if (!nuevas.length) return;
    nuevas.forEach(c => yaSonoDeLaMesa.add(c.clave));
    vibrarSiSePuede([200, 100, 200]);
    if (typeof Llamada !== 'undefined' && Llamada.sonar) Llamada.sonar();
}

/** Abrir un pedido de más: la misma hoja que uno escaneado. */
function abrirPedidoDeMas(codigo) {
    abrirCodigo(codigo);
}

function atenderLlamadaDeMesa(pase) {
    Servicio.atenderLlamada(pase);
    toast('Avisado: le sale al cliente que ya vas');
}

/* ---------- Los de domicilio, en la pantalla de mesas ---------- */

/**
 * Los que esperan, arriba y en azul, con su hora. Debajo, plegados, los
 * que ya se aceptaron: el que los lleva necesita la dirección y el
 * teléfono después de que salieron de la cocina.
 */
function pintarDomicilios() {
    const cont = $('domicilios');
    if (!cont) return;
    const todos = Servicio.getDomicilios();
    const esperan = todos.filter(p => p.estadoVisto === 'pendiente');
    const aceptados = todos.filter(p => p.estadoVisto === 'aceptado').slice(-10).reverse();

    if (!esperan.length && !aceptados.length) { cont.innerHTML = ''; return; }

    const tarjeta = p => {
        const total = (p.items || []).reduce((s, i) => s + (Number(i.precio) || 0) * (Number(i.cantidad) || 0), 0);
        return `
            <button class="domi-card ${p.estadoVisto}" data-domi="${esc(p.enlace)}|${esc(p.id)}">
                <span class="domi-nom">${esc(p.nombre)}</span>
                <span class="domi-det">${horaCorta(p.creado)} · ${money(total)}</span>
                <span class="domi-est">${p.estadoVisto === 'pendiente' ? 'Por aceptar' : 'Aceptado · ver dirección'}</span>
            </button>`;
    };

    cont.innerHTML = `
        ${esperan.length ? `
            <h2 class="domi-titulo"><i class="fas fa-location-dot"></i>
                ${esperan.length} a domicilio por aceptar</h2>
            <div class="domi-lista">${esperan.map(tarjeta).join('')}</div>` : ''}
        ${aceptados.length ? `
            <details class="domi-hechos">
                <summary>${aceptados.length} a domicilio aceptado${aceptados.length > 1 ? 's' : ''}</summary>
                <div class="domi-lista">${aceptados.map(tarjeta).join('')}</div>
            </details>` : ''}`;
}

/** Uno ya aceptado: solo para mirar a dónde va. */
function pintarDomicilioResuelto(p) {
    revisando = { clase: 'domicilio', enlace: p.enlace, id: p.id, pedido: p, mesa: 0, nombre: p.nombre || '', elegidas: {} };
    pintarRevision();
    $('pedido-titulo').textContent = 'A domicilio · aceptado';
    $('pedido-btns').innerHTML = '';
}

function pintarMesas() {
    const html = [];
    // Las que tienen algo que no ha salido de este celular, escrito o enviado
    const escritos = Servicio.getEscritos();
    const enCamino = new Set(Servicio.sinLlegar().map(x => x.comanda.mesa));
    const falta = n => escritos['m' + n] || enCamino.has(n)
        ? '<span class="mesa-falta">sin enviar</span>' : '';

    Servicio.mesasALaVista().forEach(({ n, nombre, conNombre }) => {
        const sesion = Servicio.sesionDeMesa(n);
        // La cuenta es de la MESA: si por lo que sea quedó con dos
        // sesiones abiertas, aquí salen las dos sumadas y no se pierde
        // de vista lo que comió nadie.
        const cuenta = sesion ? Servicio.cuentaDe({ mesa: n }) : null;
        const ocupada = !!sesion;

        // Cuánto lleva sentada la mesa: ayuda a saber a quién atender
        const desde = sesion ? Math.round((Date.now() - sesion.creado) / 60000) : 0;

        html.push(`
            <button class="mesa ${ocupada ? 'ocupada' : ''}" data-mesa="${n}">
                <span class="mesa-num ${conNombre ? 'nombre' : ''}">${esc(nombre)}</span>
                ${ocupada
                    ? `<span class="mesa-saldo">${money(cuenta.saldo)}</span>
                       ${falta(n) || `<span class="mesa-tiempo">${desde} min</span>`}`
                    : falta(n) || `<span class="mesa-libre">libre</span>`}
            </button>`);
    });

    poner($('mesas-grid'), html.join(''));
    pintarLlevar();
}

/**
 * Los pedidos para llevar que están en marcha, justo debajo del botón
 * de "Para llevar".
 *
 * Antes no se veían por ninguna parte: se mandaban y desaparecían de la
 * pantalla, así que nadie podía responder "¿el de Carlos ya salió?" sin
 * ir a preguntar a la cocina. Ahora se leen como mesas, porque para el
 * mesero son exactamente eso: cuentas abiertas que hay que cerrar.
 */
function pintarLlevar() {
    const cont = $('llevar-abiertos');
    if (!cont) return;

    const abiertos = Servicio.llevarAbiertos();
    if (!abiertos.length) { poner(cont, ''); return; }

    poner(cont, `
        <h2 class="llevar-titulo">
            <i class="fas fa-bag-shopping"></i>
            ${abiertos.length} para llevar sin cobrar
        </h2>
        <div class="llevar-lista">
            ${abiertos.map(s => {
                const cuenta = Servicio.cuentaDe({ sesion: s.id });
                const desde  = Math.round((Date.now() - s.creado) / 60000);
                return `
                <button class="llevar-card" data-sesion="${s.id}">
                    <span class="llevar-nombre">${esc(s.nombre || 'Sin nombre')}</span>
                    <span class="llevar-saldo">${money(cuenta.saldo)}</span>
                    <span class="llevar-tiempo">${desde} min</span>
                </button>`;
            }).join('')}
        </div>`);
}

/* ============================================================
   4. VISTA: TOMAR EL PEDIDO
   ============================================================ */

function abrirCuenta(nueva) {
    refActual = nueva;
    editandoTanda = null;
    const escrito = recuperarEscrito();
    if (nueva.nuevoLlevar) {
        nombreLlevar = escrito ? escrito.nombre || '' : '';
        /* Y el campo también. Se vaciaba lo que la pantalla recordaba,
           pero no lo que se veía escrito: al empezar un segundo pedido
           para llevar el campo seguía diciendo "Carlos" —con el botón
           pidiendo el nombre igual— y lo que se tecleara se pegaba
           detrás. El pedido de Luis salía a nombre de "CarlosLuis". */
        const campo = $('nombre-llevar');
        if (campo) campo.value = nombreLlevar;
    }

    mostrarVista('mesa');
    $('titulo').textContent = nueva.nuevoLlevar ? 'Para llevar' : Servicio.nombreDeCuenta(nueva);
    $('volver').hidden = false;
    pintarRapidos();
    pintarTodoElMenu();
    pintarMesa();
    $('tecleo').value = '';
    $('tecleo-lectura').innerHTML = '';
}

const verMesa       = n  => abrirCuenta({ mesa: n });
const verLlevar     = id => abrirCuenta({ sesion: id });
const verLlevarNuevo = () => abrirCuenta({ nuevoLlevar: true });

function pintarMesa() {
    pintarTandasPrevias();
    pintarBorrador();
}

/* ---------- Lo que esta cuenta ya mandó ---------- */

function pintarTandasPrevias() {
    const cont = $('tandas-previas');
    const r = ref();
    permisosPintados.clear();

    if (!r || !Servicio.sesionesDe(r).length) { cont.innerHTML = ''; return; }

    const tandas = Servicio.tandasDe(r).filter(c => c.estado !== 'anulado');
    const cuenta = Servicio.cuentaDe(r);

    if (!tandas.length) { cont.innerHTML = ''; return; }

    const esMesa = !!r.mesa;

    cont.innerHTML = `
        <div class="previas">
            ${tandas.map(previaHtml).join('')}

            <div class="previa-cuenta">
                <span>${esMesa ? 'Cuenta de la mesa' : 'Cuenta de ' + esc(Servicio.nombreDeCuenta(r))}</span>
                <strong>${money(cuenta.saldo)}</strong>
                ${Servicio.puedeCobrar() ? `
                    <button class="btn-cobrar-abrir" data-cobrar="1">
                        <i class="fas fa-cash-register"></i> Cobrar
                    </button>` : ''}
            </div>

            ${Servicio.puedeCobrar() ? `
                ${esMesa ? `
                    <button class="btn-mover" data-mover="${r.mesa}">
                        <i class="fas fa-right-left"></i> Cambiar de mesa
                    </button>` : ''}
                <button class="btn-mover" data-tipo="1">
                    <i class="fas fa-${esMesa ? 'box' : 'chair'}"></i>
                    ${esMesa ? 'Pasarlo a para llevar' : 'Sentarlo en una mesa'}
                </button>` : ''}
        </div>`;
}

/**
 * Una tanda ya enviada, con lo que todavía se le puede hacer.
 *
 * Los botones no aparecen "por si acaso": si el asador ya sacó la
 * carne, el de anular no se dibuja y en su lugar se lee por qué. Un
 * botón que rebota enseña a desconfiar de la pantalla.
 */
function previaHtml(c) {
    const permiso = Servicio.permisoDeEdicion(c);
    const modo    = permiso.modo;
    const anular  = Servicio.puedeAnular(c);
    permisosPintados.set(c.id, permiso);

    return `
        <div class="previa ${c.estado === 'entregado' ? 'entregada' : ''}">
            <div class="previa-top">
                <strong>${esc(c.codigo || Servicio.codigoDe(c))}</strong>
                <span class="previa-estado">${estadoDeTanda(c)}</span>
            </div>
            <div class="previa-items">${Servicio.agrupar(c.items).map(lineaCorta).join(' · ')}</div>
            ${menestraPrevia(c)}

            ${modo === 'no' ? '' : cartelPermiso(permiso, 'permiso-' + c.id)}

            <div class="previa-btns">
                ${modo !== 'no' ? `
                    <button class="previa-editar" data-editar="${c.id}">
                        <i class="fas fa-pen"></i>
                        ${modo === 'todo' ? 'Editar'
                          : modo === 'acompanantes' ? 'Cambiar acompañantes o bebidas'
                          /* Ya servida: lo que se puede es CAMBIAR la bebida que
                             la mesa ya no quiere, no solo sumar otra. */
                          : c.estado === 'entregado' ? 'Cambiar bebida o porción'
                          : 'Agregar bebida o porción'}
                    </button>` : ''}
                ${anular.ok
                    ? `<button class="previa-anular" data-anular="${c.id}">Anular</button>`
                    : (c.estado !== 'entregado'
                        ? `<span class="previa-nopuede">${anular.motivo}</span>` : '')}
            </div>
        </div>`;
}

/** Por dónde va: si ya salió de este celular, y qué pantallas dijeron que la tienen. */
function estadoDeTanda(c) {
    const salio = Servicio.comoSalio(c.id);
    if (salio === 'rechazada') return '<b class="falta">NO LLEGÓ a la cocina</b>';
    if (salio === 'en-camino') return Servicio.atascado() ? '<b class="falta">Sin enviar</b>' : 'Enviando…';
    if (c.estado === 'entregado') return 'Entregado';
    if (c.sacado) return 'Ya salió';

    const tienen = [['asador', 'parrilla'], ['cocina', 'cocina']]
        .filter(([p]) => (c.recibida || {})[p])
        .map(([, nombre]) => `<i class="fas fa-check"></i> ${nombre}`);
    return 'En preparación' + (tienen.length ? ` <span class="visto">${tienen.join(' ')}</span>` : '');
}

/**
 * Qué se le puede cambiar a una tanda en este momento, y por qué:
 * "Editable completo – posición 6 en cola", "Solo acompañantes – en
 * preparación". El mismo cartel en la tanda y mientras se corrige.
 */
const cartelPermiso = (permiso, id) =>
    `<div class="previa-permiso ${permiso.modo}" id="${id}">${textoPermiso(permiso)}</div>`;

const textoPermiso = p => `
    <i class="fas ${p.modo !== 'todo' ? 'fa-lock' : p.restan ? 'fa-stopwatch' : 'fa-check'}"></i>
    <span>${esc(p.motivo)}${p.modo === 'acompanantes' && p.posicion ? ` <em>(va en la posición ${p.posicion})</em>` : ''}</span>`;

/* Con qué permiso se dibujó cada tanda. Mientras corren los minutos de
   cambio total, el cartel cuenta hacia atrás cada segundo sin volver a
   dibujar nada; cuando se acaban, se dibuja otra vez. Lo que mueve la
   cola llega por la nube y redibuja solo. */
const permisosPintados = new Map();

function contarHaciaAtras() {
    if (editandoTanda && editandoTanda.permiso && editandoTanda.permiso.restan) vigilarEdicion();
    if ($('vista-mesa').hidden) return;

    for (const [id, antes] of permisosPintados) {
        if (!antes.restan) continue;
        const permiso = Servicio.permisoDeEdicion(Servicio.getComandas()[id]);
        const cartel = $('permiso-' + id);
        if (!permiso.restan || permiso.modo !== antes.modo || !cartel) { pintarTandasPrevias(); return; }
        permisosPintados.set(id, permiso);
        cartel.innerHTML = textoPermiso(permiso);
    }
}

const lineaCorta = it =>
    `${it.cantidad} ${esc(Servicio.nombreDeItem(it))}${it.llevar ? ' 🥡' : ''}`;

/** La menestra con la que salió la tanda, y lo que le falte o sobre. */
function menestraPrevia(c) {
    const m = Servicio.menestraDeComanda(c);
    if (!m) return '';
    const dicho = m.partes.map(p => `${p.cantidad} de ${esc(p.nombre)}`).join(' · ') || 'sin decir';
    const aviso = m.faltan ? cuantasFaltan(m.faltan) : m.sobran ? cuantasSobran(m.sobran) : '';
    return `
        <div class="previa-menestra ${aviso ? 'pendiente' : ''}">
            Menestra: ${dicho}
            ${aviso ? `<b><i class="fas fa-triangle-exclamation"></i> ${aviso}</b>` : ''}
        </div>`;
}

/* ---------- Escritura rápida ---------- */

/* ---------- Lo que hay ----------

   Un plato se puede pedir si tiene producto en la nevera Y no lo apagó
   el gerente a mano. Se pregunta en un solo sitio para que las cuatro
   listas de esta pantalla digan lo mismo. */

/**
 * Lo que el pedido a medio escribir ya tiene apartado.
 *
 * Sin esto, con tres pollos en la nevera el mesero podía escribir "5p"
 * y el sistema lo dejaba: los pollos no se descuentan hasta enviar. El
 * borrador tiene que contar como si ya estuviera mandado — el cliente ya
 * lo pidió, aunque el papel todavía no haya salido.
 */
function apartadoEnBorrador() {
    const m = {};
    const sumar = (it, signo) => {
        const c = Servicio.consumoDe(it);
        Object.keys(c).forEach(k => { m[k] = (m[k] || 0) + signo * c[k]; });
    };

    borrador.forEach(it => sumar(it, +1));

    /* Lo que ya venía en la tanda que se está corrigiendo ya está
       contado en las comandas. Sin descontarlo, abrir una tanda de tres
       pollos para cambiarle una nota dejaría el pollo en cero. */
    if (editandoTanda) {
        const c = Servicio.getComandas()[editandoTanda.id];
        (c && c.items ? c.items : []).forEach(it => sumar(it, -1));
    }
    return m;
}

/** Cuántos quedan de verdad: los de la nevera menos los del borrador. */
function quedanDe(p) {
    const base = Servicio.quedanDePlato(p.id);
    if (base === null) return null;
    return Math.max(0, base - (apartadoEnBorrador()[Servicio.productoDe(p.id)] || 0));
}

const seVende = p =>
    tienePrecio(p) && Servicio.sePuedePedir(p.id) && quedanDe(p) !== 0;

/**
 * El aviso de "va quedando poco", para que el mesero lo diga en la mesa
 * antes de que el cliente se ilusione. Desde 5 hacia abajo: más arriba
 * es ruido, y en una mesa de seis un "quedan 5" ya es una conversación.
 */
function avisoDeStock(p) {
    const q = quedanDe(p);
    if (q === null || q > 5) return '';
    return q === 0
        ? '<span class="poco agotado-ya">se acabó</span>'
        : `<span class="poco">quedan ${q}</span>`;
}

/** Busca el plato que el mesero quiso escribir. */
function buscarPlato(clave) {
    const platos = Store.getPlatos().filter(p => tienePrecio(p));
    const c = norm(clave);

    return platos.find(p => p.atajo === c)
        || platos.find(p => p.atajo && p.atajo.startsWith(c))
        || platos.find(p => norm(p.nombre).startsWith(c))
        || platos.find(p => norm(p.nombre).split(/\s+/).some(w => w.startsWith(c)))
        || platos.find(p => norm(p.nombre).includes(c))
        || null;
}

/**
 * "3p 2c" → 3 Pollo Asado + 2 Carne Asada.
 * El número va adelante; sin número es uno solo.
 */
function interpretar(texto) {
    return String(texto).trim().split(/[\s,.+]+/).filter(Boolean).map(token => {
        const m = token.match(/^(\d*)(.*)$/);
        const cantidad = m[1] ? parseInt(m[1], 10) : 1;
        const clave = m[2];

        if (!clave || cantidad < 1 || cantidad > 50) return { token, error: true };
        const plato = buscarPlato(clave);
        if (!plato) return { token, error: true };

        /* Se acabó no es lo mismo que no existe. Al mesero hay que
           decirle cuál de las dos cosas es: una la arregla escribiendo
           bien, la otra no la arregla nadie. */
        if (!seVende(plato)) return { token, plato, cantidad, sinStock: true };

        /* Y si pide más de los que hay, se avisa MIENTRAS ESCRIBE. Leer
           "2 × Pollo Apanado" y que después entre uno solo es peor que
           no haber leído nada. */
        const hay = quedanDe(plato);
        if (hay !== null && cantidad > hay) return { token, plato, cantidad, tope: hay };

        return { token, plato, cantidad };
    });
}

function leerTecleo() {
    const texto = $('tecleo').value;
    const cont = $('tecleo-lectura');

    if (!texto.trim()) { cont.innerHTML = ''; return; }

    cont.innerHTML = interpretar(texto).map(r => r.error
        ? `<span class="lee mal">“${r.token}” no existe</span>`
        : r.sinStock
            ? `<span class="lee mal">${esc(r.plato.nombre)}: se acabó</span>`
            : r.tope !== undefined
                ? `<span class="lee mal">${esc(r.plato.nombre)}: solo quedan ${r.tope}</span>`
                : `<span class="lee bien">${r.cantidad} × ${esc(r.plato.nombre)}</span>`
    ).join('');
}

function agregarDesdeTecleo() {
    const texto = $('tecleo').value;
    if (!texto.trim()) return;

    const leido = interpretar(texto);
    const malos = leido.filter(r => r.error);

    if (malos.length) {
        toast('No entendí: ' + malos.map(m => m.token).join(', '));
        return;
    }

    const sinStock = leido.filter(r => r.sinStock);
    if (sinStock.length) {
        toast('Se acabó: ' + sinStock.map(m => m.plato.nombre).join(', '));
        return;
    }

    leido.forEach(r => agregarAlBorrador(r.plato, r.cantidad));
    $('tecleo').value = '';
    $('tecleo-lectura').innerHTML = '';
    $('tecleo').focus();
}

/* ---------- Botones ---------- */

function pintarRapidos() {
    // Lo que más sale: la parrilla entera y los jugos de la casa
    const platos = Store.getMenu()
        .filter(c => c.id === 'parrillas' || c.id === 'mixtos')
        .flatMap(c => c.platos)
        .filter(p => tienePrecio(p) && !p.agotado);

    const jugos = Store.getPlatos().filter(p => p.destacado && p.id.startsWith('b') && !p.agotado);

    /* Lo que se acabó NO se esconde: se apaga. Un botón que desaparece
       deja al mesero buscándolo en la lista larga; uno apagado le dice
       en la mesa que ya no hay, que es lo que tiene que contestar. */
    $('rapidos').innerHTML =
        [...platos, ...jugos].map(p => `
            <button class="rapido ${seVende(p) ? '' : 'sin-stock'}" data-plato="${p.id}"
                    ${seVende(p) ? '' : 'disabled'}>
                <span class="rapido-nom">${esc(Servicio.nombreInterno(p.id, p.nombre))}</span>
                <span class="rapido-pre">${avisoDeStock(p) || money(p.precio)}</span>
            </button>`).join('') +
        `<button class="rapido otra" id="btn-otra-bebida">
            <span class="rapido-nom"><i class="fas fa-plus"></i> Otra bebida</span>
            <span class="rapido-pre">de la tienda</span>
         </button>`;
}

function pintarTodoElMenu() {
    $('todo-menu-lista').innerHTML = Store.getMenu().map(cat => {
        const platos = cat.platos.filter(p => tienePrecio(p) && !p.agotado);
        if (!platos.length) return '';
        return `
            <div class="tm-cat">
                <h3>${esc(cat.nombre)}</h3>
                ${platos.map(p => `
                    <button class="tm-plato ${seVende(p) ? '' : 'sin-stock'}" data-plato="${p.id}"
                            ${seVende(p) ? '' : 'disabled'}>
                        <span>${esc(Servicio.nombreInterno(p.id, p.nombre))}</span>
                        <span class="tm-pre">${avisoDeStock(p) || money(p.precio)}</span>
                    </button>`).join('')}
            </div>`;
    }).join('');
}

/* ---------- El borrador ---------- */

/* Antes, con la tanda en marcha, aquí solo se dejaban meter bebidas y
   porciones: cualquier otra cosa se rechazaba con un aviso. Era lo
   único que se podía hacer mientras un agregado se guardaba encima del
   ticket que la cocina ya tenía. Ahora lo que hay que cocinar sale como
   tanda nueva y hace su turno, así que se puede pedir de todo a
   cualquier hora — que es lo que pasa en el salón. */

function agregarAlBorrador(plato, cantidad) {
    if (guardando) return;

    /* El último candado. Los botones ya salen apagados, pero al pedido
       se llega por cuatro caminos —tecleo, botón rápido, menú largo,
       sugerencia— y este es el único por el que pasan todos.

       SE PONE LO QUE HAYA, no se rechaza el renglón entero. Pedir 2 con
       uno disponible dejaba el pedido igual que estaba: el mesero tocaba
       y no pasaba nada, y el aviso se iba solo antes de que lo leyera.
       Ahora entra el que hay y se dice en voz alta cuántos entraron. */
    let piden = cantidad || 1;
    const quedan = quedanDe(plato);
    const producto = Servicio.nombreProducto(Servicio.productoDe(plato.id)).toLowerCase();

    if (!Servicio.sePuedePedir(plato.id) || quedan === 0) {
        toast(`Se acabó el ${producto}. No queda ninguno.`);
        return;
    }

    if (quedan !== null && piden > quedan) {
        toast(`Solo quedaba ${quedan} de ${producto}: puse ${quedan}, no ${piden}.`);
        piden = quedan;
    }
    cantidad = piden;

    // En un pedido para llevar todo va para llevar. Marcarlo plato por
    // plato era pedirle al mesero que repita lo que ya dijo al entrar,
    // y de ahí salían las tarrinas que no se cobraban.
    const paraLlevar = esLlevar();

    /* Si ya está y nadie lo modificó, se suma en la misma línea: una
       línea son platos IGUALES. Por eso no se suma a una que ya tiene
       algo dicho —ni siquiera la menestra—: el plato nuevo heredaría lo
       que nadie le pidió. Y si después hay que cambiarle algo a uno, la
       hoja lo separa (ver abrirMod), así que el orden en que se agregan
       no importa.

       Salvo una cosa: en una tanda ya en marcha, un arroz más no se le
       suma al arroz que la cocina ya tiene contado — hace su propia
       línea, y esa saldrá como tanda aparte. */
    const igual = borrador.find(i => i.platoId === plato.id && !i.bloqueado && !i.fijo && !i.sin.length &&
                                     !i.cambio && !i.termino && i.llevar === paraLlevar &&
                                     !i.nota && !i.elegidas.length && !i.menestra &&
                                     !(saleAparte(plato.id) && yaVenia(i)));
    if (igual) {
        igual.cantidad += (cantidad || 1);
    } else {
        borrador.push({
            uid: Servicio.nuevoId(),
            platoId: plato.id,
            nombre: plato.nombre,
            precio: plato.precio,
            cantidad: cantidad || 1,
            sin: [], cambio: '', termino: '', llevar: paraLlevar, nota: '', elegidas: [], menestra: ''
        });
    }
    pintarBorrador();
}

/**
 * La tarrina que le tocaría a lo que hay en el borrador.
 *
 * Se CALCULA para mostrarla; no se mete en el borrador. Cuando se metía,
 * cada plato nuevo la sacaba de su fila y la volvía a poner al final, así
 * que las filas de abajo subían un renglón justo mientras el mesero
 * estaba tocando — y el dedo terminaba cayendo en el "−" de otro plato,
 * que lo bajaba a cero y lo borraba.
 *
 * Al enviar la agrega Servicio, que es donde tiene que estar.
 */
function tarrinaDelBorrador() {
    const plato = Store.findPlato('t1');
    const cuantas = plato ? Servicio.tarrinasDe(borrador) : 0;
    return cuantas ? { plato, cuantas, importe: cuantas * plato.precio } : null;
}

function pintarBorrador() {
    guardarEscrito();
    const cont = $('borrador');
    const tarrina = tarrinaDelBorrador();

    // El pie se queda a la vista aunque no haya nada todavía, porque en
    // un pedido para llevar ahí está el campo del nombre: si se
    // escondiera, no habría dónde escribirlo hasta agregar un plato.
    const pideNombre = !!(refActual && refActual.nuevoLlevar);

    if (!borrador.length) {
        cont.innerHTML = '';
        $('borrador-resumen').textContent = '0 platos';
        $('borrador-total').textContent = money(0);
        $('pie-mesa').hidden = !pideNombre;
        pintarPie();
        refrescarStock();
        return;
    }

    cont.innerHTML = `
        ${editandoTanda ? `
            <div class="editando-aviso">
                <i class="fas fa-pen"></i>
                <div>
                    Corrigiendo <b>${esc(editandoTanda.codigo)}</b>
                    ${loQueSePuede()}
                </div>
            </div>
            ${editandoTanda.permiso ? cartelPermiso(editandoTanda.permiso, 'permiso-edicion') : ''}
            ${editandoTanda.aviso ? `
                <div class="editando-cambio">
                    <i class="fas fa-triangle-exclamation"></i> <span>${esc(editandoTanda.aviso)}</span>
                </div>` : ''}` : ''}
        ${escritoDesde && !editandoTanda ? `
            <div class="editando-cambio">
                <i class="fas fa-triangle-exclamation"></i>
                <span>Esto quedó escrito a las ${horaCorta(escritoDesde)} y <b>no se ha enviado</b>.
                    <button class="escrito-borrar" data-escrito-borrar="${esc(claveDe(refActual))}">Borrarlo</button></span>
            </div>` : ''}
        <h2 class="borrador-titulo">${editandoTanda ? 'Cómo queda la tanda' : 'Esta tanda'}</h2>
        ${borrador.map(bitemHtml).join('')}
        ${filaMenestraMesa()}
        ${tarrina ? filaTarrina(tarrina) : ''}`;

    const total = borrador.reduce((s, i) => s + i.precio * i.cantidad, 0)
                + (tarrina ? tarrina.importe : 0);
    const n = borrador.reduce((s, i) => s + i.cantidad, 0);
    $('borrador-resumen').textContent = n === 1 ? '1 plato' : n + ' platos';
    $('borrador-total').textContent = money(total);
    $('pie-mesa').hidden = false;
    pintarPie();
    refrescarStock();
}

/**
 * Poner al dia lo que dicen los botones cuando cambia el borrador.
 *
 * Hace falta porque el borrador APARTA: con tres pollos y dos ya
 * escritos queda uno, y el boton seguia diciendo tres. El mesero leia
 * un numero que ya no era verdad justo cuando lo estaba usando.
 *
 * No se vuelven a dibujar las listas: se tocan los botones que ya estan.
 * Redibujarlas mueve las filas de sitio mientras el dedo va bajando, y
 * eso ya costo un plato borrado una vez.
 */
function refrescarStock() {
    if (!Object.keys(Store.getStock()).length) return;   // local sin stock: nada que hacer

    document.querySelectorAll('.rapido[data-plato], .tm-plato[data-plato]').forEach(b => {
        const p = Store.findPlato(b.dataset.plato);
        if (!p) return;

        const hay = seVende(p);
        b.disabled = !hay;
        b.classList.toggle('sin-stock', !hay);

        const etiqueta = b.querySelector('.rapido-pre, .tm-pre');
        if (etiqueta) etiqueta.innerHTML = avisoDeStock(p) || money(p.precio);
    });
}

/** Lo que se puede hacer en esta corrección, en una frase. */
function loQueSePuede() {
    if (editandoTanda.modo === 'todo') return '';
    if (editandoTanda.modo === 'acompanantes') {
        return '— el parrillero ya la tiene: la proteína no se cambia. Toca un plato para cambiarle los ' +
               'acompañantes. Lo que agregues para cocinar sale como tanda nueva.';
    }
    /* "Ya está en marcha" no vale para una tanda servida: la comida no
       está en marcha, está en la mesa. */
    return editandoTanda.entregado
        ? '— ya se sirvió. Solo se puede tocar la bebida y las porciones; lo que agregues para cocinar sale como tanda nueva.'
        : '— lo de arriba ya salió de la parrilla. Lo que agregues para cocinar sale como tanda nueva y hace su turno.';
}

/** Va siempre al final y no se toca: es para ver de dónde salen los centavos. */
const filaTarrina = t => `
    <div class="bitem automatico">
        <div class="bitem-cant"><span>${t.cuantas}</span></div>
        <div class="bitem-info">
            <span class="bitem-nom">${esc(t.plato.nombre)}</span>
            <span class="bitem-det">se agrega sola para lo que se llevan</span>
        </div>
        <span class="bitem-pre">${money(t.importe)}</span>
    </div>`;

function bitemHtml(it) {
    const p = Store.findPlato(it.platoId);
    const faltaElegir = p && p.elegir && it.elegidas.length !== p.elegir.cuantas;

    // Lo que ya salió, o no tiene acompañantes que cambiarle: se ve, no se toca
    if (it.bloqueado) {
        return `
        <div class="bitem bloqueado">
            <div class="bitem-cant"><span>${it.cantidad}</span></div>
            <div class="bitem-info">
                <span class="bitem-nom">${esc(Servicio.nombreDeItem(it))}</span>
                ${detalleItem(it, false) || `<span class="bitem-det">${
                    !editandoTanda || editandoTanda.modo === 'acompanantes' ? 'ya está en la parrilla'
                    : editandoTanda.entregado ? 'ya se sirvió' : 'ya salió de la parrilla'}</span>`}
            </div>
            <span class="bitem-pre">${money(it.precio * it.cantidad)}</span>
        </div>`;
    }

    /* En la parrilla: el plato y cuántos son no se tocan —van sin sus
       botones y con candado—, pero se abre para los acompañantes. */
    if (it.fijo) {
        return `
        <div class="bitem fijo" data-uid="${it.uid}">
            <div class="bitem-cant"><i class="fas fa-lock" title="La proteína ya no se cambia"></i><span>${it.cantidad}</span></div>
            <div class="bitem-info" data-mod="${it.uid}">
                <span class="bitem-nom">${esc(Servicio.nombreDeItem(it))}</span>
                ${detalleItem(it, false)}
                <span class="bitem-abre">Cambiar acompañantes</span>
            </div>
            <span class="bitem-pre">${money(it.precio * it.cantidad)}</span>
        </div>`;
    }

    // Lo que se le suma a una tanda ya cerrada y hay que cocinar: se
    // avisa aquí, antes de enviar, no después con un código raro.
    const aparte = vaAparte(it);

    return `
        <div class="bitem ${faltaElegir ? 'incompleto' : ''} ${aparte ? 'aparte' : ''}" data-uid="${it.uid}">
            <div class="bitem-cant">
                <button data-menos="${it.uid}" aria-label="Quitar uno">−</button>
                <span>${it.cantidad}</span>
                <button data-mas="${it.uid}" aria-label="Agregar uno">+</button>
            </div>
            <div class="bitem-info" data-mod="${it.uid}">
                <span class="bitem-nom">${esc(Servicio.nombreDeItem(it))}</span>
                ${aparte ? '<span class="bitem-aparte">tanda nueva</span>' : ''}
                ${detalleItem(it, faltaElegir)}
            </div>
            <span class="bitem-pre">${money(it.precio * it.cantidad)}</span>
        </div>`;
}

/* ---------- De qué es la menestra ----------

   Se preguntaba en la mesa y se escribía a mano, y lo que no se
   escribía salía de frejol: el olvido no se notaba en ningún lado.

   SE PREGUNTA AL FINAL, que es como se pregunta en la mesa: con el
   pedido ya tomado, justo antes de enviar, "¿cuántos con menestra de
   lenteja?". Lo demás va de frejol, que es la de la casa. Mientras se
   toma el pedido no se pregunta nada y las filas quedan limpias.

   EN LA MESA SE CUENTA, NO SE SEÑALA. El arroz con la menestra se
   sirve en su plato y la proteína en otro, y todo lo de la mesa sale
   junto: cualquier plato de lenteja le sirve al que la pidió. Por eso a
   los platos de la mesa se les pregunta cuántos, y nada más. Señalar
   cuál era trabajo de más, y confundía.

   LO PARA LLEVAR SÍ VA UNO POR UNO: sale armado en su tarrina, y la
   lenteja tiene que ir en la que es. Igual el que se pidió sin arroz y
   la porción suelta de menestra (ver Servicio.menestraContada). Si la
   dicen al principio, se les pone desde la hoja del plato y la
   pregunta la trae marcada.

   No se puede saltar: si hay platos con menestra, Enviar abre la
   pregunta antes de mandar nada. Las de frejol quedan dichas al
   responderla, no supuestas.

   Lo que ya venía en una tanda de antes y dice la suya —lo de llevar,
   la porción— pero nunca la guardó, no se vuelve a preguntar: se queda
   como se guardó. */

/** Lo que ya venía en la tanda y nunca guardó la suya: es de antes de preguntarse. */
const exentoDeMenestra = it =>
    !!editandoTanda && yaVenia(it) && it.menestra === undefined;

/** ¿Se le puede decir aquí de qué es su menestra? No, si ese plato solo sale con una. */
const menestraEditable = it =>
    !it.bloqueado && !it.automatico && Servicio.pideMenestra(it) && !Servicio.menestraFija(it);

/** Va en la cuenta de la mesa: se dice cuántos, no cuál. */
const menestraContada = it => menestraEditable(it) && Servicio.menestraContada(it);

/** Dice la suya: lo para llevar, lo que va sin arroz y la porción suelta. */
const menestraPropia = it =>
    menestraEditable(it) && !Servicio.menestraContada(it) && !exentoDeMenestra(it);

/** ¿Todavía nadie dijo de qué es la suya? */
const faltaMenestra = it =>
    menestraPropia(it) && Servicio.clasesMenestra().indexOf(it.menestra) < 0;

/** Lo que se manda: los platos de la mesa no llevan la suya, la lleva la cuenta de la tanda. */
const sinLaDeLaMesa = items => items.map(it => {
    if (!menestraContada(it) || (yaVenia(it) && !llevaCuenta())) return it;
    const { menestra, ...resto } = it;
    return resto;
});

/** "falta 1", "faltan 2": la frase sigue al número. */
const cuantasFaltan = n => `${n === 1 ? 'falta' : 'faltan'} ${n}`;
const cuantasSobran = n => `${n === 1 ? 'sobra' : 'sobran'} ${n}`;

/** Los platos de la mesa que siguen en su tanda, y los que salen aparte. */
const contadosDeSiempre = () => borrador.filter(it => menestraContada(it) && !vaAparte(it));
const contadosAparte    = () => borrador.filter(it => menestraContada(it) && vaAparte(it));
const cuantosSon = items => items.reduce((n, it) => n + it.cantidad, 0);

/**
 * Con la tanda en marcha, ¿la cuenta de la mesa sigue siendo la de esos
 * platos? Si a uno se le quitó la menestra sobra una, y hay que decir
 * cuál. Una tanda que nunca tuvo cuenta es de antes de preguntarse: no se
 * le inventa.
 */
function cuentaDescuadrada() {
    const son = cuantosSon(contadosDeSiempre());
    return son > 0 && editandoTanda.contados !== null && editandoTanda.contados !== son;
}

/**
 * ¿Hay que preguntar la menestra antes de mandar? En un pedido, y en una
 * tanda que se puede corregir entera, siempre que haya platos de la mesa
 * que la lleven. Con la tanda en marcha, solo si algo la movió: a quien
 * agrega una cola no se le pregunta por la lenteja.
 */
function hayQuePreguntar() {
    if (borrador.some(faltaMenestra)) return true;
    if (!editandoTanda || editandoTanda.modo === 'todo') return borrador.some(menestraContada);
    return contadosAparte().length > 0 || cuentaDescuadrada();
}

/**
 * La menestra de la mesa, a la vista mientras se corrige una tanda en
 * marcha: es el acompañante que más se cambia, y no está en ningún plato.
 */
function filaMenestraMesa() {
    if (!editandoTanda || editandoTanda.modo !== 'acompanantes') return '';
    const son = cuantosSon(contadosDeSiempre());
    if (!son) return '';

    const { lenteja, contados } = editandoTanda;
    const dicho = contados === null ? 'sin decir'
        : cuentaDescuadrada() ? 'cambió cuántos la llevan: hay que decirla otra vez'
        : [[lenteja, 'lenteja'], [son - lenteja, 'frejol']].filter(([n]) => n > 0)
            .map(([n, clase]) => `${n} de ${Servicio.nombreMenestra(clase)}`).join(' · ');
    return `
        <div class="bitem menestra-mesa">
            <div class="bitem-info" data-menestra-mesa="1">
                <span class="bitem-nom">Menestra de la mesa</span>
                <span class="bitem-det">${esc(dicho)}</span>
            </div>
            <button class="previa-editar" data-menestra-mesa="1"><i class="fas fa-pen"></i> Cambiar</button>
        </div>`;
}

/** Las fichas de la hoja de un plato, para cuando la dicen al principio. */
const fichasMenestra = actual => Servicio.clasesMenestra().map(clase => `
    <button class="ficha-men ${actual === clase ? 'on' : ''}" data-men="${clase}">
        ${esc(Servicio.nombreMenestra(clase))}</button>`).join('');

/** Una ficha de la hoja del plato abierto. Tocar la que ya está la quita. */
function tocarMenestra(clase) {
    const it = borrador.find(i => i.uid === editando);
    if (!it) return;
    it.menestra = it.menestra === clase ? '' : clase;
    abrirMod(editando);
}

/* ---------- La pregunta del final ----------

   "¿Cuántos con menestra de lenteja?": un número para los platos de la
   mesa, y una fila por cada cosa que dice la suya. Lo demás, frejol. Es
   la misma hoja para un pedido tomado a mano y para uno del comensal. */

function abrirPregunta(p) {
    pregunta = p;
    pintarPregunta();
    $('hoja-menestra').classList.add('open');
}

/** Cuántos platos van en la cuenta, y cuántos de ellos ya se sabe que son de lenteja. */
function contadasDe(platos, lenteja) {
    const cantidad = platos.reduce((n, it) => n + it.cantidad, 0);
    return cantidad ? { cantidad, lenteja: Math.min(lenteja || 0, cantidad) } : null;
}

/** La cuenta como se guarda: lo que no es de lenteja es de frejol. */
const cuentaDicha = contadas => contadas
    ? { lenteja: contadas.lenteja, frejol: contadas.cantidad - contadas.lenteja } : null;

/**
 * Saca de una fila unos cuantos platos y los devuelve como fila aparte,
 * todavía iguales. `de` es la fila de la que salieron y `uids` cuáles
 * son: corrigiendo una tanda, cada plato que ya estaba tiene que volver a
 * su sitio.
 */
function separarDe(it, cuantos) {
    const suyos = (it.uids || []).slice(it.cantidad - cuantos, it.cantidad);
    const otra = { ...it, uid: suyos[0] || Servicio.nuevoId(), cantidad: cuantos, de: it.de || it.uid,
                   uids: suyos.length ? suyos : undefined, sin: [...it.sin], elegidas: [...it.elegidas] };
    it.cantidad -= cuantos;
    if (it.uids) it.uids = it.uids.slice(0, it.cantidad);
    return otra;
}

/**
 * Lo que una tanda ya decía de los de la mesa que eran de lenteja: su
 * cuenta, o lo que decía cada plato cuando cada uno decía la suya. Es
 * con lo que sale la pregunta al corregirla.
 */
function lentejaGuardada(c) {
    if (c.menestra && typeof c.menestra === 'object') return Number(c.menestra.lenteja) || 0;
    return c.items.filter(it => Servicio.menestraContada(it) && it.menestra === 'lenteja')
        .reduce((n, it) => n + it.cantidad, 0);
}

/** Cuántos platos cubre la cuenta de una tanda, o null si no tiene. */
function contadosGuardados(c) {
    if (!c.menestra || typeof c.menestra !== 'object') return null;
    const m = Servicio.menestraDeComanda(c);
    return m && !m.faltan && !m.sobran
        ? cuantosSon(c.items.filter(Servicio.menestraContada))
        : (Number(c.menestra.lenteja) || 0) + (Number(c.menestra.frejol) || 0);
}

/**
 * Antes de enviar: los platos de la mesa y las filas que dicen la suya,
 * con lo que ya se sepa.
 *
 * Con la tanda en marcha se pregunta solo lo que falta: lo nuevo, y lo
 * que se descuadró. Lo demás ya está dicho, y si hay que cambiarlo tiene
 * su botón: a quien agrega un pollo no se le repasa la mesa entera.
 */
function preguntarMenestra() {
    const enMarcha = editandoTanda && editandoTanda.modo !== 'todo';
    abrirPregunta({
        para: 'borrador',
        contadas: enMarcha && !cuentaDescuadrada() ? null
                : contadasDe(contadosDeSiempre(), editandoTanda ? editandoTanda.lenteja : 0),
        nuevas: contadasDe(contadosAparte(), 0),
        lineas: borrador.filter(it => menestraPropia(it) && (!enMarcha || vaAparte(it) || faltaMenestra(it))).map(it => ({
            uid: it.uid,
            nombre: Servicio.nombreDeItem(it),
            detalle: detalleItem(it, false),
            cantidad: it.cantidad,
            lenteja: it.menestra === 'lenteja' ? it.cantidad : 0
        }))
    });
}

/** Solo la cuenta de la mesa, desde su botón: se cambia sin mandar nada todavía. */
function preguntarCuentaDeLaMesa() {
    abrirPregunta({ para: 'cuenta', contadas: contadasDe(contadosDeSiempre(), editandoTanda.lenteja), lineas: [] });
}

/** Todo lo que se cuenta en la pregunta: los de la mesa primero, después cada fila. */
const contadores = () => [pregunta.contadas, pregunta.nuevas].filter(Boolean).concat(pregunta.lineas);

/** El "− 1 +" de lenteja de los de la mesa o de una fila. */
const contadorLenteja = (l, cual) => `
    <span class="men-cuenta">
        <span class="men-cuantas">de lenteja</span>
        <span class="bitem-cant">
            <button data-lenteja="${cual}:-1" aria-label="Una menos de lenteja"
                    ${l.lenteja > 0 ? '' : 'disabled'}>−</button>
            <span>${l.lenteja}</span>
            <button data-lenteja="${cual}:1" aria-label="Una más de lenteja"
                    ${l.lenteja < l.cantidad ? '' : 'disabled'}>+</button>
        </span>
    </span>`;

function pintarPregunta() {
    if (!pregunta) return;
    const todos   = contadores();
    const total   = todos.reduce((n, l) => n + l.cantidad, 0);
    const lenteja = todos.reduce((n, l) => n + l.lenteja, 0);
    const todas   = lenteja === total;
    const { contadas: mesa, nuevas } = pregunta;
    const deLaMesa = (l, cual, que) => (l ? `
            <div class="men-plato men-mesa">
                <span class="men-nom">${l.cantidad} ${l.cantidad === 1 ? 'plato' : 'platos'} ${que}</span>
                ${contadorLenteja(l, cual)}
            </div>` : '');

    $('menestra-titulo').textContent = '¿Cuántos con menestra de lenteja?';
    $('menestra-cuerpo').innerHTML = `
        <p class="hoja-nota">${(pregunta.para === 'entrante' || pregunta.para === 'revision') && pregunta.mesa
            ? `Pedido de ${esc(Store.laMesa(pregunta.mesa))}. ` : ''}Los demás van de frejol.</p>
        ${pregunta.delCliente != null ? `<p class="hoja-nota men-cliente"><i class="fas fa-mobile-screen"></i>
            El cliente marcó en su celular ${pregunta.delCliente === 1 ? '1 de lenteja' : pregunta.delCliente + ' de lenteja'}.
            Ya viene puesto: confírmalo.</p>` : ''}
        ${deLaMesa(mesa, 'mesa', nuevas ? 'que ya estaban' : 'en la mesa')}
        ${deLaMesa(nuevas, 'nuevas', mesa ? 'de la tanda nueva' : 'en la mesa')}
        ${pregunta.lineas.map((l, i) => `
            <div class="men-plato">
                <span class="men-nom">${l.cantidad} ${esc(l.nombre)}${l.detalle}</span>
                ${contadorLenteja(l, i)}
            </div>`).join('')}
        <p class="men-resumen"><b>${lenteja}</b> de lenteja · <b>${total - lenteja}</b> de frejol</p>
        <button class="chip men-todas" data-lenteja-todas="${todas ? 0 : 1}">
            ${todas ? 'Ninguna de lenteja' : 'Todas de lenteja'}</button>`;

    $('menestra-ok').innerHTML = pregunta.para === 'entrante' ? '<i class="fas fa-check"></i> Confirmar y enviar'
                               : pregunta.para === 'revision' ? '<i class="fas fa-check"></i> Aceptar y enviar'
                               : pregunta.para === 'cuenta' ? '<i class="fas fa-check"></i> Listo'
                               : editandoTanda ? '<i class="fas fa-check"></i> Guardar cambios'
                               : '<i class="fas fa-paper-plane"></i> Enviar';
}

/** `cual` es 'mesa' o 'nuevas' para los de la mesa, o el número de la fila. */
function tocarLenteja(cual, cuanto) {
    const l = pregunta && (cual === 'mesa' ? pregunta.contadas : cual === 'nuevas' ? pregunta.nuevas : pregunta.lineas[cual]);
    if (!l) return;
    l.lenteja = Math.max(0, Math.min(l.cantidad, l.lenteja + cuanto));
    pintarPregunta();
}

function todasDeLenteja(si) {
    if (!pregunta) return;
    contadores().forEach(l => { l.lenteja = si ? l.cantidad : 0; });
    pintarPregunta();
}

/** Volver al pedido sin mandar nada. */
function cerrarPregunta() {
    pregunta = null;
    $('hoja-menestra').classList.remove('open');
}

/** Lo respondido, y se manda como siempre. */
function responderPregunta() {
    if (!pregunta) return;
    const p = pregunta;
    cerrarPregunta();
    if (p.para === 'entrante') return confirmarConMenestra(p);
    if (p.para === 'revision') return aceptarRevision(paraMandar(platosConLenteja(p.items, p.lineas)), cuentaDicha(p.contadas));
    if (p.para === 'cuenta') {
        if (editandoTanda && p.contadas) {
            Object.assign(editandoTanda, { lenteja: p.contadas.lenteja, contados: p.contadas.cantidad, cambioCuenta: true });
        }
        return pintarBorrador();
    }
    aplicarMenestra(p);
    return enviar();
}

/**
 * Cada fila que dice la suya queda con ella: si de dos pollos para
 * llevar uno es de lenteja, se parte en dos filas, y lo que no se marcó
 * queda de frejol. La cuenta de la mesa no se le pone a ningún plato:
 * va con el envío que viene detrás.
 */
function aplicarMenestra(p) {
    const quedan = [];
    borrador.forEach(it => {
        const l = p.lineas.find(x => x.uid === it.uid);
        if (!l) { quedan.push(it); return; }
        const lenteja = Math.min(l.lenteja, it.cantidad);
        if (lenteja >= it.cantidad) { it.menestra = 'lenteja'; quedan.push(it); return; }
        it.menestra = 'frejol';
        quedan.push(it);
        if (lenteja > 0) quedan.push({ ...separarDe(it, lenteja), menestra: 'lenteja' });
    });
    borrador = quedan;
    respondida = { mesa: cuentaDicha(p.contadas), nuevas: cuentaDicha(p.nuevas) };
    pintarBorrador();
}

/* ---------- El pie: el nombre del pedido y el botón ----------

   Un pedido para llevar sin nombre es una funda sin dueño. Por eso el
   botón de enviar no existe hasta que hay nombre: no se apaga ni avisa
   después, sencillamente todavía no es el momento de enviar. El campo
   ocupa su lugar y dice qué falta.                                   */

function pintarPie() {
    const campo = $('pie-nombre');
    const boton = $('btn-enviar');
    if (!campo || !boton) return;

    // Mientras la nube contesta no se toca lo que se está guardando
    $('vista-mesa').classList.toggle('guardando', guardando);

    const pideNombre = refActual && refActual.nuevoLlevar;
    campo.hidden = !pideNombre;

    if (!pideNombre) {
        boton.disabled = guardando;
        boton.innerHTML = guardando ? '<i class="fas fa-clock"></i> Guardando…'
            : editandoTanda ? '<i class="fas fa-check"></i> Guardar cambios'
            : '<i class="fas fa-paper-plane"></i> Enviar';
        return;
    }

    /* Dos cosas pueden faltar y hay que decir cuál, no un "no" a secas:
       el nombre, o los platos. */
    const hayNombre = !!nombreLlevar.trim();
    const hayPlatos = borrador.length > 0;

    boton.disabled = !(hayNombre && hayPlatos);
    boton.innerHTML = !hayNombre ? '<i class="fas fa-user-pen"></i> Escribe el nombre'
                    : !hayPlatos ? '<i class="fas fa-utensils"></i> Agrega los platos'
                    : '<i class="fas fa-paper-plane"></i> Enviar';
}

/**
 * El sitio que ocupa el pie.
 *
 * El pie es fijo y tapa lo que quede debajo de él. La página le guarda
 * sitio abajo —el padding de .srv-body— y para el pie de una mesa
 * alcanza. Pero el de un pedido para llevar lleva además el campo del
 * nombre y casi dobla su alto: lo último de la página se quedaba debajo,
 * y lo último de la página es "Todo el menú", que no se podía tocar. El
 * de cobrar, con el botón de fiar debajo, le hacía lo mismo a
 * "Seleccionar todo lo que falta" en cuanto la cuenta era larga.
 *
 * Se le guarda el sitio que de verdad ocupa, medido cada vez que cambia:
 * al aparecer el nombre, al partirse un texto en dos renglones, al girar
 * el celular, al pasar de una pantalla a otra. Solo cuando no alcanza lo
 * de siempre; si no, ni se toca.
 */
function guardarSitioAlPie() {
    const pies = [...document.querySelectorAll('.srv-pie')];
    if (!pies.length || typeof ResizeObserver === 'undefined') return;   // sin esto, queda como estaba

    const deSiempre = parseFloat(getComputedStyle(document.body).paddingBottom) || 0;
    const mirar = new ResizeObserver(() => {
        // Se ve uno a la vez: el de la pantalla escondida mide 0
        const alto = Math.max(...pies.map(p => p.offsetHeight));
        document.body.style.paddingBottom = alto > deSiempre ? alto + 'px' : '';
    });
    pies.forEach(p => mirar.observe(p));
}

/** La línea chica de abajo: lo que se le quitó, el término, si es para llevar. */
function detalleItem(it, faltaElegir) {
    const partes = [];
    if (it.elegidas.length) partes.push(esc(it.elegidas.map(id => (Store.findPlato(id) || {}).nombre).join(' + ')));
    if (faltaElegir)        partes.push('<b class="falta">falta elegir las carnes</b>');
    if (it.cambio)          partes.push(esc(Servicio.comoSeSirve(it)));
    if (it.sin.length)      partes.push(esc(it.sin.map(g => 'sin ' + (GUARNICIONES[g] || g)).join(' · ')));
    if (it.termino)         partes.push(esc(it.termino));
    if (it.llevar)          partes.push('🥡 para llevar');
    const menestra = Servicio.menestraFija(it) || it.menestra;
    if (menestra)           partes.push('menestra de ' + esc(Servicio.nombreMenestra(menestra)));
    if (it.nota)            partes.push(esc(it.nota));

    return partes.length ? `<span class="bitem-det">${partes.join(' · ')}</span>` : '';
}

/* ---------- Hoja de modificaciones ---------- */

function abrirMod(uid) {
    let it = borrador.find(i => i.uid === uid);
    if (!it || it.bloqueado || it.automatico) return;

    /* UN PLATO A LA VEZ. Una fila de tres pollos son tres platos, y lo
       que se cambia aquí es de UNO: "este para llevar", "este con
       patacones". Antes se cambiaba la fila entera, así que marcar para
       llevar uno de dos pollos se llevaba los dos, y al mesero no le
       quedaba más que anotar los platos en cierto orden. Ahora el plato
       se separa de los otros —justo debajo— y solo cambia él. Si se
       cierra sin cambiarle nada, vuelve con ellos (ver cerrarMod).

       Una fila de antes de que cada plato tuviera la suya no se puede
       partir con la tanda en marcha: esa se cambia entera. */
    if (it.cantidad > 1 && !(it.fijo && !it.uids)) {
        const uno = separarDe(it, 1);
        borrador.splice(borrador.indexOf(it) + 1, 0, uno);
        separado = { de: it.uid, uid: uno.uid };
        it = uno;
    }
    editando = it.uid;

    const plato = Store.findPlato(it.platoId);
    const guarnicion = Servicio.guarnicionDe(it.platoId);

    $('hoja-titulo').textContent = Servicio.nombreDeItem(it);

    const bloques = [];

    const delGrupo = separado && separado.uid === it.uid && borrador.find(i => i.uid === separado.de);
    if (delGrupo) {
        bloques.push(`<p class="hoja-nota">Cambias solo este plato. ${delGrupo.cantidad === 1
            ? 'El otro sigue' : `Los otros ${delGrupo.cantidad} siguen`} como estaba${delGrupo.cantidad === 1 ? '' : 'n'}.</p>`);
    }

    /* EN LA PARRILLA, LA PROTEÍNA NO SE CAMBIA. Se dice qué es lo que no
       se toca, y lo que no se toca no tiene botón: ni las carnes, ni el
       término, ni si va para llevar, ni la nota para el que lo asa. */
    const fijo = !!it.fijo;
    if (fijo) {
        const como = [it.elegidas.map(id => (Store.findPlato(id) || {}).nombre || id).join(' + '),
                      it.termino, it.llevar ? 'para llevar' : '', it.nota].filter(Boolean).join(' · ');
        bloques.push(`
            <div class="mod-fijo">
                <i class="fas fa-lock"></i>
                <span><b>${esc(Servicio.nombreDeItem(it))}${como ? ' · ' + esc(como) : ''}</b>
                      ya está en la parrilla y no se cambia. Aquí van sus acompañantes.</span>
            </div>`);
    }

    // Las carnes de un mixto: hay que escogerlas sí o sí
    if (plato && plato.elegir && !fijo) {
        bloques.push(`
            <div class="mod-bloque">
                <h3>Carnes <em>(escoge ${plato.elegir.cuantas})</em></h3>
                <div class="mod-chips">
                    ${Servicio.carnesDelMixto(plato, it.elegidas).map(id => {
                        const c = Store.findPlato(id);
                        const veces = it.elegidas.filter(e => e === id).length;
                        /* Una carne que se acabó no se puede escoger dentro
                           de un mixto: el mixto sigue vivo mientras le quede
                           alguna, pero esa no. */
                        const hay = c && seVende(c);
                        return `<button class="chip ${veces ? 'on' : ''} ${hay ? '' : 'sin-stock'}"
                                        data-elegir="${id}" ${hay ? '' : 'disabled'}>
                                    ${esc(c ? c.nombre : id)}${veces > 1 ? ` ×${veces}` : ''}
                                    ${hay ? '' : ' <em>se acabó</em>'}
                                </button>`;
                    }).join('')}
                </div>
            </div>`);
    }

    if (guarnicion.length) {
        /* Las dos formas de tocar el acompañante van juntas y son
           excluyentes: o se le quita algo a como viene, o se sirve de
           otra forma. Mezclarlas dejaba pedidos a medio armar —"sin
           arroz" más "solo patacones y ensalada"— que la cocina tenía
           que adivinar. Tocar una apaga la otra. */
        const cambios = Servicio.cambiosDe(it.platoId);

        bloques.push(`
            <div class="mod-bloque">
                <h3>Acompañantes</h3>
                <div class="mod-chips">
                    ${guarnicion.map(g => `
                        <button class="chip ${it.sin.includes(g) ? 'on' : ''}" data-sin="${g}">
                            sin ${esc(GUARNICIONES[g] || g)}
                        </button>`).join('')}
                </div>
                ${cambios.length ? `
                    <div class="mod-chips">
                        ${cambios.map(c => `
                            <button class="chip grande forma ${it.cambio === c.id ? 'on' : ''}" data-cambio="${c.id}">
                                ${esc(c.etiqueta)}
                            </button>`).join('')}
                    </div>` : ''}
                <p class="mod-nota">El precio no cambia: la cocina aumenta lo demás.</p>
            </div>`);
    }

    if (plato && plato.termino && !fijo) {
        bloques.push(`
            <div class="mod-bloque">
                <h3>Término</h3>
                <div class="mod-chips">
                    ${Servicio.TERMINOS.map(t => `
                        <button class="chip ${it.termino === t ? 'on' : ''}" data-termino="${t}">${t}</button>`).join('')}
                </div>
            </div>`);
    }

    bloques.push(`
        ${fijo ? '' : `
        <div class="mod-bloque">
            <div class="mod-chips">
                <button class="chip grande ${it.llevar ? 'on' : ''}" data-llevar="1">
                    🥡 Para llevar
                </button>
            </div>
            <p class="mod-nota">El asador lo deja para el final, para que salga caliente.</p>
        </div>`}
        ${menestraPropia(it) ? `
        <div class="mod-bloque">
            <h3>Menestra</h3>
            <div class="mod-chips">${fichasMenestra(it.menestra)}</div>
        </div>` : ''}
        ${fijo && Servicio.menestraContada(it) && Servicio.clasesMenestra().length ? `
        <div class="mod-bloque">
            <h3>Menestra</h3>
            <p class="mod-nota">Los platos de la mesa la llevan contada: se cambia en
               <b>Menestra de la mesa</b>, debajo de los platos.</p>
        </div>` : ''}
        ${fijo ? '' : `
        <label class="campo-srv">
            <span>Nota para la cocina</span>
            <input type="text" id="mod-nota" value="${esc(it.nota)}"
                   placeholder="Ej: bien jugosa" autocomplete="off">
        </label>`}`);

    $('hoja-cuerpo').innerHTML = bloques.join('');
    $('hoja-mod').classList.add('open');
}

function cerrarMod() {
    const it = borrador.find(i => i.uid === editando);
    if (it) {
        const campo = $('mod-nota');
        if (campo && !it.fijo) it.nota = campo.value.trim();
    }

    // El plato separado al que no se le cambió nada vuelve con los suyos
    if (separado) {
        const de  = borrador.find(i => i.uid === separado.de);
        const uno = borrador.find(i => i.uid === separado.uid);
        if (de && uno && mismoPlato(de, uno)) {
            // Con los que ya estaban primero: son los que tienen sitio en la tanda
            if (de.uids && uno.uids) de.uids = de.uids.concat(uno.uids);
            de.cantidad += uno.cantidad;
            borrador = borrador.filter(i => i !== uno);
        }
        separado = null;
    }

    editando = null;
    $('hoja-mod').classList.remove('open');
    pintarBorrador();
}

/** Dos filas son el mismo plato si nada de lo que se le puede pedir las distingue. */
const mismoPlato = (a, b) => {
    const como = it => JSON.stringify([it.platoId, it.precio, [...(it.sin || [])].sort(), it.cambio || '',
        it.termino || '', !!it.llevar, it.nota || '', [...(it.elegidas || [])].sort(), it.menestra || '']);
    return como(a) === como(b);
};

/* ---------- Otra bebida ---------- */

let margenBebida = 0.50;   // lo que se le sube a lo que costó en la tienda

function abrirOtraBebida() {
    const extras = Servicio.getExtras();
    $('bebida-guardadas').innerHTML = extras.length
        ? `<div class="mod-chips">${extras.map(e => `
              <button class="chip" data-extra="${esc(e.id)}">${esc(e.nombre)} <b>${money(e.precio)}</b></button>`).join('')}
           </div>`
        : '';
    $('bebida-nombre').value = '';
    $('bebida-costo').value = '';
    $('bebida-precio').value = '';
    $('hoja-bebida').classList.add('open');
}

/** Escribes lo que costó en la tienda y sale solo lo que se cobra. */
function calcularPrecioBebida() {
    const costo = parseFloat($('bebida-costo').value);
    if (isNaN(costo) || costo < 0) return;
    $('bebida-precio').value = (costo + margenBebida).toFixed(2);
}

function elegirMargen(valor) {
    margenBebida = valor;
    document.querySelectorAll('[data-margen]').forEach(b =>
        b.classList.toggle('on', Number(b.dataset.margen) === valor));
    calcularPrecioBebida();
}

function agregarBebidaNueva() {
    const nombre = $('bebida-nombre').value.trim();
    const precio = parseFloat($('bebida-precio').value);

    if (!nombre || isNaN(precio) || precio < 0) { toast('Falta el nombre o el precio.'); return; }

    const extra = Servicio.guardarExtra(nombre, precio);
    agregarAlBorrador({ id: extra.id, nombre: extra.nombre, precio: extra.precio }, 1);
    $('hoja-bebida').classList.remove('open');
}

/* ---------- Corregir una tanda ya enviada ---------- */

/**
 * Reabre una tanda para arreglarla, hasta donde se pueda en ese momento
 * (ver Servicio.permisoDeEdicion): entera, solo los acompañantes, o solo
 * lo que no se cocina.
 *
 * Lo que no se puede tocar entra al borrador igual: se ve y suma en el
 * total, con candado. Así el mesero mira la tanda completa mientras le
 * agrega la cola, en vez de trabajar a ciegas sobre un pedido que no ve.
 *
 * @param aviso  por qué se volvió a abrir, si no fue el mesero quien la abrió
 */
function abrirEdicion(id, aviso) {
    const c = Servicio.getComandas()[id];
    if (!c || guardando) return;

    const permiso = Servicio.permisoDeEdicion(c);
    if (permiso.modo === 'no') { toast('Esta tanda ya no se puede tocar'); return; }

    /* Se apunta qué había ya en la tanda. Lo que se agregue encima se
       reconoce por no estar en esta lista, y si hay que cocinarlo sale
       como tanda nueva en vez de colarse en el ticket que la cocina
       tiene en la mano. */
    editandoTanda = {
        id, modo: permiso.modo, permiso,
        aviso: aviso || '',
        codigo: c.codigo || Servicio.codigoDe(c),
        sesion: c.sesion,
        mesa: c.mesa,
        entregado: c.estado === 'entregado',
        previos: c.items.map(it => it.uid),
        // La última corrección que tenía: si aparece otra, la hizo otro celular
        corregida: c.edicion || '',
        /* La menestra de la mesa: cuántos son de lenteja y cuántos platos
           van en la cuenta (null si nunca se dijo). La pregunta sale con
           ellos puestos. */
        lenteja: lentejaGuardada(c),
        contados: contadosGuardados(c)
    };
    borrador = filasParaCorregir(c.items, permiso.modo);

    pintarBorrador();
    window.scrollTo(0, 0);
}

/**
 * Las filas de una tanda para el borrador: los platos iguales, juntos, y
 * cada fila con su candado según lo que se pueda tocar ahora.
 *
 *   fijo       sigue en la parrilla: se abre, pero solo para los acompañantes
 *   bloqueado  ya salió, o no tiene acompañantes que cambiarle
 */
function filasParaCorregir(items, modo) {
    return Servicio.agrupar(items.filter(it => !it.automatico))      // la tarrina se recalcula sola
        .map(it => {
            const libre  = Servicio.editableSiempre(it.platoId);
            const seAbre = modo === 'acompanantes' && Servicio.guarnicionDe(it.platoId).length > 0;
            const fila = {
                ...it,
                sin: it.sin || [], cambio: it.cambio || '', elegidas: it.elegidas || [],
                fijo: !libre && seAbre,
                bloqueado: !libre && !seAbre && modo !== 'todo'
            };
            // Lo de la mesa va en la cuenta: lo que alguno decía por su lado ya está en ella
            if (menestraContada(fila) && llevaCuenta()) fila.menestra = '';
            return fila;
        });
}

/* Una tanda de antes de la cuenta de la mesa, en la que cada plato decía
   la suya, se queda como está mientras nadie la cambie. */
const llevaCuenta = () => !editandoTanda || editandoTanda.modo === 'todo' || editandoTanda.contados !== null;

function cancelarEdicion() {
    if (guardando) return;
    editandoTanda = null;
    recuperarEscrito();
    pintarMesa();
}

/**
 * LO QUE SE PUEDE TOCAR CAMBIA MIENTRAS SE CORRIGE: se acaban los
 * minutos, sale una tanda y esta sube al cuarto puesto, el asador toca
 * "Ya lo saqué", otro celular cobra la mesa. Se vuelve a mirar con cada
 * cosa que llega de la nube —y cada segundo mientras corre la cuenta—,
 * para que la pantalla no deje escribir un cambio que ya no va a entrar.
 */
function vigilarEdicion() {
    if (!editandoTanda || guardando || $('vista-mesa').hidden) return;

    const c = Servicio.getComandas()[editandoTanda.id];
    const permiso = Servicio.permisoDeEdicion(c);

    /* Mientras se corregía, otro celular pudo cobrar esta cuenta o anular
       la tanda. Guardar encima sería meterle platos a algo que ya está
       cerrado: no se cobrarían nunca. */
    if (permiso.modo === 'no') {
        cerrarHojasDeCorregir();
        cancelarEdicion();
        toast('Esa tanda ya no se puede tocar: la cuenta se cerró o la anularon.');
        return;
    }

    /* O corregirla él primero. Lo escrito aquí es sobre la tanda de
       antes: guardarlo devolvería el plato que el otro acaba de quitar. */
    if ((c.edicion || '') !== editandoTanda.corregida) {
        cerrarHojasDeCorregir();
        abrirEdicion(editandoTanda.id, 'Esta tanda se acaba de corregir. Así quedó: ' +
                                       'si todavía falta tu cambio, vuelve a hacerlo.');
        return;
    }

    editandoTanda.permiso = permiso;
    editandoTanda.entregado = c.estado === 'entregado';
    if (permiso.modo !== editandoTanda.modo) {
        cerrarHojasDeCorregir();
        acomodarBorrador(c, permiso);
        return;
    }
    const cartel = $('permiso-edicion');
    if (cartel) cartel.innerHTML = textoPermiso(permiso);
}

/** Lo que esté abierto encima del borrador se cierra: va a cambiar por debajo. */
function cerrarHojasDeCorregir() {
    if (editando) cerrarMod();
    if (pregunta && (pregunta.para === 'borrador' || pregunta.para === 'cuenta')) cerrarPregunta();
}

/**
 * El borrador, acomodado a lo que se puede ahora.
 *
 * Lo que ya no se puede cambiar vuelve a como está en la tanda, y SE
 * DICE: lo que el mesero escribió no puede desaparecer callado, ni
 * quedarse en la pantalla como si fuera a entrar. Los acompañantes y las
 * bebidas que haya cambiado siguen ahí.
 */
function acomodarBorrador(c, permiso) {
    const { modo } = permiso;
    const libre  = it => Servicio.editableSiempre(it.platoId);
    const escrito = Servicio.normalizarItems(borrador, c.items);     // plato por plato
    const mio     = it => escrito.find(x => x.uid === it.uid);

    const platos   = c.items.filter(it => !it.automatico && !libre(it));
    const quitados = platos.filter(it => !mio(it));
    const nuevos   = escrito.filter(x => !libre(x) && !platos.some(it => it.uid === x.uid));

    const quedan = modo === 'todo' ? platos.map(mio).filter(Boolean) : platos.map(it => {
        const b = modo === 'acompanantes' && mio(it);
        if (!b) return it;
        const fila = { ...it, sin: b.sin, cambio: b.cambio };
        if (!Servicio.menestraContada(fila) && b.llevar === !!it.llevar) fila.menestra = b.menestra;
        return fila;
    });

    const frases = [];
    if (modo !== 'todo') {
        frases.push(Servicio.porQueYaNo(permiso));
        if (platos.some((it, i) => !mio(it) || !mismoPlato(mio(it), quedan[i]))) {
            frases.push('Los platos vuelven a como estaban.');
        }
        /* El pollo que se puso al quitar la chuleta no se manda aparte: la
           mesa recibiría los dos. Si no se quitó nada, lo agregado es de
           más y sigue en pie: sale como tanda nueva. */
        if (quitados.length && nuevos.length) {
            frases.push(`Se quitó ${Servicio.agrupar(nuevos).map(lineaCorta).join(' y ')}: si la mesa lo ` +
                        'quiere además, agrégalo y sale como tanda nueva.');
        }
    }

    Object.assign(editandoTanda, { modo, permiso, aviso: frases.join(' ') });
    borrador = filasParaCorregir(quedan.concat(escrito.filter(libre)), modo)
        .concat(quitados.length && modo !== 'todo' ? [] : Servicio.agrupar(nuevos));

    pintarBorrador();
    toast(modo === 'todo' ? 'Ahora esta tanda se puede cambiar entera.' : frases[0]);
}

/**
 * ¿Este plato del borrador es un agregado que hay que cocinar?
 *
 * Lo que se le suma a una tanda ya cerrada NO puede meterse en el
 * ticket que la parrilla o la cocina tienen delante: ese ticket ya lo
 * contaron, y a media faena le crecería una línea. Sale como tanda
 * nueva —M4b— y hace su turno al final, igual que en el cuaderno:
 * primero en entrar, primero en salir.
 *
 * Las bebidas no pasan por ninguna pantalla, así que esas se quedan en
 * su tanda: abrir una M4b por una cola solo sería un código más que
 * leer.
 */
const saleAparte = platoId =>
    !!editandoTanda &&
    editandoTanda.modo !== 'todo' &&
    Servicio.estacionDe(platoId) !== 'barra';

/** ¿Esta línea ya venía en la tanda, o se agregó en esta corrección? */
const yaVenia = it => !!editandoTanda &&
    [it.uid, it.de].concat(it.uids || []).some(uid => editandoTanda.previos.includes(uid));

const vaAparte = it => saleAparte(it.platoId) && !yaVenia(it);

/**
 * Guarda lo que se corrigió. Puede salir en dos partes: la corrección
 * encima de la tanda de siempre, y lo agregado como tanda nueva.
 *
 * Un cambio de platos ESPERA A LA NUBE, que vuelve a mirar los minutos y
 * el puesto en la cola en el instante de guardar. Si dice que no, o no
 * hay conexión, se lee por qué y lo escrito sigue en la pantalla: nunca
 * se da por hecho un cambio que el asador no va a ver.
 */
async function guardarEdicion(dicha) {
    // Si lo que se puede cambió en este mismo segundo, que lo vea antes de guardar
    const { id, modo } = editandoTanda;
    vigilarEdicion();
    if (!editandoTanda || editandoTanda.modo !== modo) return;

    const { mesa, sesion } = editandoTanda;
    const aparte = borrador.filter(vaAparte);
    const encima = borrador.filter(it => !aparte.includes(it));

    guardando = true;
    pintarPie();

    /* La corrección va PRIMERO, porque puede que no entre. Si quita justo
       lo que faltaba por pagar no cierra la cuenta todavía: se le dice
       que detrás viene más. */
    let r = { ok: true, cambio: false };
    try {
        if (encima.length) {
            r = await Servicio.corregirComanda(id, sinLaDeLaMesa(encima), undefined,
                                               cuentaAlCorregir(encima, dicha), aparte.length > 0);
        }
    } catch (e) {
        r = { ok: false, motivo: 'No se pudo guardar. Vuelve a intentarlo.' };
    } finally {
        guardando = false;
        pintarPie();
    }

    if (!r.ok) {
        const antes = editandoTanda;
        const aviso = antes.aviso;
        vigilarEdicion();                       // ¿se movió la cola mientras se guardaba?
        if (editandoTanda) {
            // Si algo se movió, ya dice qué; si no, por qué no se guardó
            if (editandoTanda === antes && antes.aviso === aviso) { antes.aviso = r.motivo; pintarBorrador(); }
            const cartel = document.querySelector('.editando-cambio');
            if (cartel && cartel.scrollIntoView) cartel.scrollIntoView({ block: 'center' });
        }
        toast(r.motivo);
        return;
    }

    const nueva = aparte.length ? Servicio.enviarComanda({
        mesa: mesa || 0,
        sesion,
        items: sinLaDeLaMesa(aparte),
        origen: 'mesero',
        menestra: dicha ? dicha.nuevas : null
    }) : null;

    // Si no cambió nada no se mandó nada, y no hay qué anunciar
    const dicho = [];
    if (r.cambio) dicho.push(((r.comanda || {}).codigo || '') + ' corregido');
    if (nueva)    dicho.push((nueva.codigo || '') + ' a la cola');

    editandoTanda = null;
    recuperarEscrito();
    pintarMesa();
    toast(dicho.length ? dicho.join(' · ') : 'Sin cambios');
}

/**
 * La cuenta de la menestra de la mesa que va con la corrección. undefined
 * es "la que ya tenía"; null, "ya no lleva".
 */
function cuentaAlCorregir(encima, dicha) {
    const { modo, lenteja, contados, cambioCuenta } = editandoTanda;
    if (modo === 'agregados') return undefined;               // los platos ya salieron
    if (!encima.some(menestraContada)) return null;
    if (dicha && dicha.mesa) return dicha.mesa;
    return cambioCuenta ? { lenteja, frejol: contados - lenteja } : undefined;
}

/* ---------- Enviar ---------- */

/**
 * Lo que otro se llevó mientras este pedido se escribía.
 *
 * No es un aviso que se va solo: hay que volver a la mesa a decirlo. Se
 * queda en pantalla hasta que lo toquen, y dice las dos cosas por
 * separado —lo que SÍ salió y lo que no— porque lo primero que va a
 * preguntar el cliente es "¿entonces qué me van a traer?".
 */
function avisarRecorte(recortes, quedoAlgo, comanda) {
    const nada  = recortes.filter(r => r.entraron === 0);
    const medio = recortes.filter(r => r.entraron > 0);

    /* La menestra de la mesa se contó para el pedido entero. Si lo que
       no salió era de la mesa, la cuenta quedó con alguna de más: no se
       adivina cuál quitar, se le dice al mesero, que de todas formas va
       a la mesa. La cocina también lo ve. */
    const m = comanda ? Servicio.menestraDeComanda(comanda) : null;
    const descuadre = m && (m.faltan || m.sobran);

    $('recorte-cuerpo').innerHTML = `
        <p class="recorte-por">
            Otro celular acaba de tomar
            ${esc([...new Set(recortes.map(r => r.producto.toLowerCase()))].join(' y '))}
            mientras escribías este pedido.
        </p>

        <div class="recorte-bloque malo">
            <h3>NO se mandó</h3>
            <ul>
                ${nada.map(r => `<li>${r.pedidos} ${esc(r.nombre)}</li>`).join('')}
                ${medio.map(r => `<li>${r.pedidos - r.entraron} de ${r.pedidos} ${esc(r.nombre)}</li>`).join('')}
            </ul>
        </div>

        ${quedoAlgo
            ? `<p class="recorte-nota">El resto del pedido ya salió a la cocina.</p>`
            : `<p class="recorte-nota">No salió nada: era lo único que llevaba el pedido.</p>`}

        ${descuadre ? `<p class="recorte-nota">La menestra quedó descuadrada
            (${m.sobran ? cuantasSobran(m.sobran) : cuantasFaltan(m.faltan)}): pregúntala en la mesa
            y corrígela con <b>Editar</b> en la tanda.</p>` : ''}

        <p class="recorte-nota fuerte">Anda a la mesa y diles antes de que lo esperen.</p>`;

    $('hoja-recorte').classList.add('open');
}

async function enviar() {
    /* UN ENVÍO A LA VEZ. Más abajo se le pregunta a la nube si queda de
       todo y se espera la respuesta, y mientras se espera el borrador
       sigue lleno. El botón se apaga, pero a enviar también se llega con
       el Enter del nombre: un segundo envío en ese hueco mandaba el
       mismo pedido dos veces. Al corregir se espera igual. */
    if (enviando || guardando) return;

    // Lo contestado vale para este envío y para ninguno más
    const dicha = respondida;
    respondida = null;
    if (!borrador.length) return;

    // Un mixto sin carnes escogidas no se puede mandar: el asador no
    // sabría qué poner en la parrilla.
    const incompleto = borrador.find(it => {
        const p = Store.findPlato(it.platoId);
        return p && p.elegir && !it.fijo && !it.bloqueado && it.elegidas.length !== p.elegir.cuantas;
    });
    if (incompleto) { toast('Falta escoger las carnes del ' + incompleto.nombre); abrirMod(incompleto.uid); return; }

    /* La menestra se pregunta aquí, al final, que es cuando se pregunta
       en la mesa: si hay platos de la mesa, o alguno que dice la suya y
       todavía no la dijo, no sale nada sin pasar por "¿cuántos con
       menestra de lenteja?". La cuenta de la mesa no queda en ningún
       plato, así que se pregunta cada vez, también al corregir una
       tanda entera: sale con lo que ya tenía. */
    if (!dicha && hayQuePreguntar()) {
        preguntarMenestra();
        return;
    }
    if (editandoTanda) return guardarEdicion(dicha);
    const laDeLaMesa = dicha ? dicha.mesa : null;

    if (refActual.nuevoLlevar && !nombreLlevar.trim()) {
        toast('Escribe a nombre de quién va el pedido');
        return;
    }

    enviando = true;

    /* LA ÚLTIMA PREGUNTA. Entre que este pedido se empezó a escribir y
       ahora, otro celular pudo haberse llevado las últimas costillas.
       Se le pregunta a la nube y se recorta lo que ya no existe, para
       que a la cocina nunca le llegue más de lo que hay. */
    const boton = $('btn-enviar');
    if (boton) boton.disabled = true;

    let aMandar = borrador, recortes = [];
    try {
        const revisado = await Servicio.revisarStock(borrador);
        aMandar  = revisado.items;
        recortes = revisado.recortes;
    } catch (e) {
        // Si no se pudo preguntar, se manda lo que hay: dejar a la mesa
        // sin pedido por no poder comprobar es peor que el riesgo.
    } finally {
        enviando = false;
    }
    if (boton) boton.disabled = false;

    if (!aMandar.length) {
        avisarRecorte(recortes, false);
        borrador = [];
        escritoDesde = 0;
        pintarMesa();
        return;
    }

    /* A QUÉ CUENTA VA. Lo que se escribe en "nombre del pedido" vale
       solo para el pedido nuevo que se está armando. Antes se usaba
       también al agregar a un pedido que ya existía, y ese campo se
       queda con lo último que se tecleó: se anotaba el de Carlos, luego
       el de Uber, se volvía al de Carlos a sumarle una cola — y la cola
       salía a nombre de Uber, en la cuenta de Uber.

       A una cuenta que ya existe se le agrega por ella misma, no por su
       nombre. Y si mientras tanto se cerró —la cobraron, o se le anuló
       todo— lo nuevo abre otra al mismo nombre. */
    const abierta = !!refActual.sesion && Servicio.sesionesDe(refActual).some(s => s.abierta);

    const comanda = Servicio.enviarComanda({
        mesa: refActual.mesa || 0,
        nombre: refActual.mesa ? ''
              : refActual.nuevoLlevar ? nombreLlevar
              : Servicio.nombreDeCuenta(refActual),
        sesion: abierta ? refActual.sesion : undefined,
        items: sinLaDeLaMesa(aMandar),
        origen: 'mesero',
        menestra: laDeLaMesa
    });

    // Ya no está "escrito y sin enviar": de aquí en adelante lo lleva la cola
    Servicio.guardarEscrito(claveDe(refActual), null);
    escritoDesde = 0;

    // El pedido para llevar ya tiene cuenta propia: se sigue trabajando
    // sobre ella, para poder agregarle otra tanda o cobrarla sin salir.
    // También cuando la que había se cerró y esta tanda abrió otra.
    if (comanda && !refActual.mesa && refActual.sesion !== comanda.sesion) {
        refActual = { sesion: comanda.sesion };
        $('titulo').textContent = Servicio.nombreDeCuenta(refActual);
    }

    borrador = [];
    pintarMesa();

    /* Si hubo recorte manda el aviso grande, no el "enviado" de siempre:
       lo segundo lo dejaría tranquilo justo cuando tiene que moverse. */
    if (recortes.length) avisarRecorte(recortes, true, comanda);
    else avisarEnviada(comanda);
}

/* ============================================================
   5. VISTA: COBRAR
   ============================================================ */

/* Se cobra la CUENTA entera —la mesa con todas sus sesiones, o el
   pedido para llevar— porque es lo que el mesero tiene delante y es lo
   único que garantiza que no queden platos sin cobrar en una segunda
   sesión que nadie está mirando. */
let refCobrando = null;

function verCobrar(r) {
    refCobrando = r;
    seleccion = new Map();
    mostrarVista('cobrar');
    $('titulo').textContent = 'Cobrar · ' + Servicio.nombreDeCuenta(r);
    $('volver').hidden = false;
    pintarCobrar();
}

function pintarCobrar() {
    const cuenta = Servicio.cuentaDe(refCobrando);

    $('cobrar-lista').innerHTML = cuenta.items.filter(l => l.pendiente > 0).map(l => {
        const clave = l.platoId + '|' + l.precio;
        const puestas = seleccion.get(clave) || 0;
        return `
            <div class="clinea ${puestas ? 'activa' : ''}" data-linea="${esc(clave)}">
                <div class="clinea-info">
                    <span class="clinea-nom">${esc(l.nombre)}</span>
                    <span class="clinea-pre">${money(l.precio)} · quedan ${l.pendiente}</span>
                </div>
                <div class="clinea-cant">
                    <button data-cmenos="${esc(clave)}" aria-label="Menos">−</button>
                    <span>${puestas}</span>
                    <button data-cmas="${clave}" data-max="${l.pendiente}" aria-label="Más">+</button>
                </div>
            </div>`;
    }).join('') + `
        <button class="btn-todo" id="cobrar-todo">
            <i class="fas fa-check-double"></i> Seleccionar todo lo que falta (${money(cuenta.saldo)})
        </button>`;

    $('cobrar-total').textContent = money(totalSeleccionado());
}

function totalSeleccionado() {
    let total = 0;
    seleccion.forEach((cant, clave) => { total += cant * parseFloat(clave.split('|')[1]); });
    return total;
}

function cobrar(forma) {
    const lineas = [];
    seleccion.forEach((cantidad, clave) => {
        if (cantidad > 0) lineas.push({ platoId: clave.split('|')[0], precio: parseFloat(clave.split('|')[1]), cantidad });
    });

    if (!lineas.length) { toast('Toca primero lo que se va a cobrar.'); return; }

    const pago = Servicio.registrarPago(Object.assign({ lineas, forma }, refCobrando));
    if (!pago) { cobroQueNoEntro(); return; }

    // Lo marcado ya se cobró: no puede quedar puesto para otro toque
    seleccion = new Map();

    const cuenta = Servicio.cuentaDe(refCobrando);
    if (cuenta.saldo <= 0.001) { toast(refCobrando.mesa ? 'Mesa cerrada' : 'Pedido cobrado'); verMesas(); }
    else { pintarCobrar(); toast('Cobrado · faltan ' + money(cuenta.saldo)); }
}

/**
 * Se tocó cobrar y NO se anotó nada.
 *
 * Pasa cuando lo marcado ya no está por cobrar: otro celular cobró esa
 * cuenta —o parte de ella— mientras esta pantalla seguía abierta con la
 * selección puesta. No puede decir "cobrado": hay que decir que no, y
 * dejar a la vista lo que de verdad falta.
 */
function cobroQueNoEntro() {
    seleccion = new Map();

    if (!Servicio.sesionesDe(refCobrando).some(s => s.abierta)) {
        toast('Esa cuenta ya estaba cobrada. No se anotó otro cobro.');
        verMesas();
        return;
    }
    pintarCobrar();
    toast('Eso ya no está por cobrar. Marca de nuevo lo que falta.');
}

/**
 * Se lo lleva ahora y paga después.
 *
 * SIN NOMBRE NO HAY FIADO. Un "debe $12" sin dueño no se puede cobrar
 * nunca, y dentro de tres semanas nadie se acuerda. Por eso se pregunta
 * antes de cerrar nada, y si no lo escriben no pasa.
 *
 * La mesa se libera igual que con cualquier cobro: la gente se fue y la
 * mesa está vacía. Lo que queda pendiente es la plata, no el sitio.
 */
function fiar() {
    const lineas = [];
    seleccion.forEach((cantidad, clave) => {
        if (cantidad > 0) lineas.push({ platoId: clave.split('|')[0], precio: parseFloat(clave.split('|')[1]), cantidad });
    });

    if (!lineas.length) { toast('Toca primero lo que se lleva fiado.'); return; }

    const monto = lineas.reduce((s, l) => s + l.precio * l.cantidad, 0);
    const nombre = (prompt(
        `Va fiado ${money(monto)}.\n\n` +
        '¿A nombre de quién? Sin nombre no se puede cobrar después.'
    ) || '').trim();

    if (!nombre) { toast('Sin nombre no se puede fiar.'); return; }

    const deuda = Servicio.fiar(Object.assign({ lineas, nombre }, refCobrando));
    if (!deuda) { cobroQueNoEntro(); return; }

    seleccion = new Map();

    const cuenta = Servicio.cuentaDe(refCobrando);
    if (cuenta.saldo <= 0.001) { toast(`Fiado a ${nombre} · ${money(monto)}`); verMesas(); }
    else { pintarCobrar(); toast(`Fiado ${money(monto)} · faltan ` + money(cuenta.saldo)); }
}

/* ============================================================
   CAMBIAR DE MESA

   La gente se cambia de mesa a mitad de la comida. Hasta ahora eso
   obligaba a cobrar y volver a anotar todo desde cero. Se mueve la
   cuenta entera y solo se ofrecen las mesas libres: escoger una
   ocupada y que rebote no le sirve a nadie.
   ============================================================ */

const botonDeMesa = (m, dato) =>
    `<button class="mover-mesa ${m.conNombre ? 'nombre' : ''}" ${dato}="${m.n}">${esc(m.nombre)}</button>`;

function abrirMover(desde) {
    const libres = Servicio.mesasLibres().filter(m => m.n !== desde);

    $('mover-titulo').textContent = 'Mover ' + Store.laMesa(desde);
    $('mover-cuerpo').innerHTML = libres.length
        ? `<p class="mod-nota">Se lleva todo: las tandas, la cuenta y lo que falta cobrar.</p>
           <div class="mover-grid">
               ${libres.map(m => botonDeMesa(m, 'data-destino')).join('')}
           </div>`
        : `<p class="mod-nota">No hay ninguna mesa libre ahora mismo.</p>`;

    $('hoja-mover').classList.add('open');
}

function moverA(destino) {
    const desde = refActual && refActual.mesa;
    if (!desde) return;

    const r = Servicio.moverMesa(desde, destino);
    $('hoja-mover').classList.remove('open');

    if (!r.ok) { alert(r.motivo); return; }

    abrirCuenta({ mesa: destino });
    toast(`${Store.nombreMesa(desde)} → ${Store.nombreMesa(destino)}`);
}

/* ------------------------------------------------------------
   PASAR DE SERVIRSE A LLEVAR, Y AL REVÉS

   El cliente cambia de idea a mitad del pedido y hasta ahora eso
   obligaba a anular todo y volver a anotarlo. Es el mismo movimiento
   que cambiar de mesa —la cuenta entera se va a otro sitio— así que
   usa la misma hoja y la misma función de abajo.

   Lo que sí es distinto: esto mueve el total, porque lo que se lleva
   va en tarrina. El número nuevo se enseña ANTES de confirmar.
   ------------------------------------------------------------ */

function abrirTipo() {
    const r = ref();
    if (!r) return;

    const esMesa  = !!r.mesa;
    const aLlevar = esMesa;                 // se va al contrario de lo que es
    const puede   = Servicio.puedeCambiarServicio(r);

    $('mover-titulo').textContent = esMesa ? 'Pasarlo a para llevar' : 'Sentarlo en una mesa';

    /* Si no se puede, se dice por qué y no se dibuja ningún botón. Un
       botón que rebota enseña a desconfiar de la pantalla. */
    if (!puede.ok) {
        $('mover-cuerpo').innerHTML = `<p class="mod-nota bloqueo">${esc(puede.motivo)}</p>`;
        $('hoja-mover').classList.add('open');
        return;
    }

    const efecto = Servicio.efectoDeCambiarServicio(r, aLlevar);
    const aviso = efecto.diferencia ? `
        <p class="mod-nota cambia-total">
            La cuenta pasa de ${money(efecto.antes)} a <b>${money(efecto.despues)}</b>
            ${efecto.diferencia > 0 ? '— lo que se lleva va en tarrina' : '— ya no hacen falta las tarrinas'}
        </p>` : '';

    if (esMesa) {
        $('mover-cuerpo').innerHTML = `
            <p class="mod-nota">Se va todo: las tandas, la cuenta y lo que falta cobrar.</p>
            ${aviso}
            <label class="pie-nombre">
                <span>¿A nombre de quién?</span>
                <input id="tipo-nombre" maxlength="30" autocomplete="off" placeholder="Carlos">
            </label>
            <button class="mover-confirmar" data-tipo-ok="1">Pasarlo a para llevar</button>`;
        $('hoja-mover').classList.add('open');
        const campo = $('tipo-nombre');
        if (campo) campo.focus();
        return;
    }

    const libres = Servicio.mesasLibres();

    $('mover-cuerpo').innerHTML = libres.length
        ? `<p class="mod-nota">Se sienta en la mesa que escojas y deja de ser para llevar.</p>
           ${aviso}
           <div class="mover-grid">
               ${libres.map(m => botonDeMesa(m, 'data-tipo-mesa')).join('')}
           </div>`
        : `<p class="mod-nota">No hay ninguna mesa libre ahora mismo.</p>`;

    $('hoja-mover').classList.add('open');
}

function cambiarTipoA(destino) {
    const r = ref();
    if (!r) return;

    const antes = Servicio.nombreDeCuenta(r);

    /* La sesión se apunta ANTES de mover. Después no habría de dónde
       sacarla: si la cuenta era { mesa: 3 }, esa mesa acaba de quedar
       libre y preguntar por ella no devuelve nada. El id de la sesión
       es lo único que no cambia al moverse. */
    const sesionId = (Servicio.sesionesDe(r)[0] || {}).id;

    const res = Servicio.moverCuenta(r, destino);
    if (!res.ok) { alert(res.motivo); return; }

    $('hoja-mover').classList.remove('open');
    abrirCuenta(destino.llevar ? { sesion: sesionId } : { mesa: destino.mesa });
    toast(`${antes} → ${Servicio.nombreDeCuenta(ref())}`);
}

/* ============================================================
   6. NAVEGACIÓN Y EVENTOS
   ============================================================ */

function mostrarVista(cual) {
    ['mesas', 'mesa', 'cobrar'].forEach(v => { $('vista-' + v).hidden = (v !== cual); });
    window.scrollTo(0, 0);
}

function redibujar() {
    pintarRed();
    /* ¿La cocina o el asador están llamando? Va fuera de los "if" de
       abajo a propósito: el mesero puede estar en cualquier vista
       —tomando un pedido, cobrando— y el timbre tiene que llegarle
       igual. */
    if (typeof Llamada !== 'undefined') Llamada.revisar('mesero');
    // Y lo que piden las mesas desde su celular, por el mismo motivo
    avisarDesdeLasMesas();
    vigilarEdicion();

    if (!$('vista-mesas').hidden) { pintarDesdeLasMesas(); pintarEntrantes(); pintarDomicilios(); pintarMesas(); }
    if (!$('vista-mesa').hidden)  pintarTandasPrevias();
    if (!$('vista-cobrar').hidden) pintarCobrar();
}

function conectarEventos() {
    $('lock-entrar').addEventListener('click', entrar);
    $('lock-clave').addEventListener('keydown', e => { if (e.key === 'Enter') entrar(); });

    $('volver').addEventListener('click', () => {
        // Salir de una corrección a medias no debe salir de la cuenta:
        // lo primero que uno quiere es volver a ver la tanda entera.
        if (editandoTanda) return cancelarEdicion();
        if (!$('vista-cobrar').hidden && ref()) return abrirCuenta(ref());
        verMesas();
    });

    /* Sin esto no habia forma de cambiar de cuenta ni de recuperarse de
       una sesion rota: habia que borrar los datos del navegador. */
    const btnSalir = $('btn-salir');
    if (btnSalir) btnSalir.addEventListener('click', () => {
        if (confirm('Cerrar sesion en este celular?')) { Sync.salir(); location.reload(); }
    });

    $('btn-llevar').addEventListener('click', verLlevarNuevo);

    // El pedido del cliente: escanearlo y revisarlo
    $('btn-escanear').addEventListener('click', abrirEscaner);
    $('escaner-cerrar').addEventListener('click', cerrarEscaner);
    $('hoja-escaner').addEventListener('click', e => { if (e.target.id === 'hoja-escaner') cerrarEscaner(); });
    $('pedido-cerrar').addEventListener('click', cerrarRevision);
    $('hoja-pedido').addEventListener('click', e => { if (e.target.id === 'hoja-pedido') cerrarRevision(); });
    $('pedido-cuerpo').addEventListener('input', e => {
        if (e.target.id === 'rev-nombre' && revisando) revisando.nombre = e.target.value;
    });

    // El botón de enviar aparece en cuanto hay nombre, sin tocar nada más
    const campoNombre = $('nombre-llevar');
    if (campoNombre) {
        campoNombre.addEventListener('input', e => { nombreLlevar = e.target.value; pintarPie(); guardarEscrito(); });
        campoNombre.addEventListener('keydown', e => {
            if (e.key === 'Enter' && nombreLlevar.trim()) { e.preventDefault(); enviar(); }
        });
    }

    $('tecleo').addEventListener('input', leerTecleo);
    $('tecleo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); agregarDesdeTecleo(); } });
    $('tecleo-add').addEventListener('click', agregarDesdeTecleo);
    $('btn-enviar').addEventListener('click', enviar);

    $('hoja-close').addEventListener('click', cerrarMod);
    $('hoja-listo').addEventListener('click', cerrarMod);
    $('recorte-listo').addEventListener('click',
        () => $('hoja-recorte').classList.remove('open'));
    $('bebida-close').addEventListener('click', () => $('hoja-bebida').classList.remove('open'));
    $('bebida-add').addEventListener('click', agregarBebidaNueva);
    $('bebida-costo').addEventListener('input', calcularPrecioBebida);
    $('menestra-cerrar').addEventListener('click', cerrarPregunta);
    $('menestra-ok').addEventListener('click', responderPregunta);
    $('hoja-menestra').addEventListener('click', e => {
        if (e.target.id === 'hoja-menestra') cerrarPregunta();
    });

    // Tocar el aviso rojo dice por qué no está saliendo
    $('red').addEventListener('click', () => {
        if (!Servicio.pendientes()) return;
        const motivo = Servicio.porQueNoSale() || 'Sin detalle todavía.';
        alert([
            'No están saliendo ' + Servicio.pendientes() + ' cosas.',
            '',
            motivo,
            '',
            'Lo que tomaste NO se pierde: se manda solo en cuanto se resuelva.'
        ].join('\n'));
    });

    document.addEventListener('click', e => {
        const t = e.target;

        const rech = t.closest('[data-rechazadas]');
        if (rech) return resolverRechazadas(rech.dataset.rechazadas);

        // --- revisar el pedido de un cliente ---
        const revMesa = t.closest('[data-rev-mesa]');
        if (revMesa && revisando) { revisando.mesa = Number(revMesa.dataset.revMesa); pintarRevision(); return; }
        const revEleg = t.closest('[data-rev-eleg]');
        if (revEleg) { const [i, id] = revEleg.dataset.revEleg.split('|'); return elegirEnRevision(Number(i), id); }
        if (t.closest('[data-rev-aceptar]')) return pedirAceptar();

        // Lo que piden las mesas desde su celular
        const deMas = t.closest('[data-mesapide]');
        if (deMas) return abrirPedidoDeMas(deMas.dataset.mesapide);
        const atender = t.closest('[data-atender]');
        if (atender) return atenderLlamadaDeMesa(atender.dataset.atender);
        if (t.closest('[data-rev-rechazar]')) return rechazarRevision();
        if (t.closest('[data-rev-reintentar]')) return abrirCodigo._reintentar && abrirCodigo._reintentar();
        const domi = t.closest('[data-domi]');
        if (domi) { const [enlace, id] = domi.dataset.domi.split('|'); return abrirDomicilioRevision(enlace, id); }

        const avise = t.closest('[data-ya-avise]');
        if (avise) { avise.dataset.yaAvise.split(' ').forEach(k => yaLoSabe.add(k)); vigilarLlegada(); return; }
        const borrar = t.closest('[data-escrito-borrar]');
        if (borrar) { borrarEscrito(borrar.dataset.escritoBorrar); return; }
        const abrir = t.closest('[data-escrito-abrir]');
        if (abrir) { abrirCuenta(refDe(abrir.dataset.escritoAbrir)); vigilarLlegada(); return; }

        const mesa = t.closest('[data-mesa]');
        if (mesa) return verMesa(Number(mesa.dataset.mesa));

        const llevar = t.closest('[data-sesion]');
        if (llevar) return verLlevar(llevar.dataset.sesion);

        const plato = t.closest('[data-plato]');
        if (plato) {
            const p = Store.findPlato(plato.dataset.plato);
            if (p) agregarAlBorrador(p, 1);
            return;
        }

        if (t.closest('#btn-otra-bebida')) return abrirOtraBebida();

        const margen = t.closest('[data-margen]');
        if (margen) return elegirMargen(Number(margen.dataset.margen));

        const extra = t.closest('[data-extra]');
        if (extra) {
            const e2 = Servicio.getExtras().find(x => x.id === extra.dataset.extra);
            if (e2) { agregarAlBorrador(e2, 1); $('hoja-bebida').classList.remove('open'); }
            return;
        }

        const mas = t.closest('[data-mas]');
        if (mas) { cambiarCantidad(mas.dataset.mas, 1); return; }

        const menos = t.closest('[data-menos]');
        if (menos) { cambiarCantidad(menos.dataset.menos, -1); return; }

        // La menestra de un plato, desde su hoja, para cuando la dicen al principio
        const men = t.closest('[data-men]');
        if (men) return tocarMenestra(men.dataset.men);

        // La pregunta del final: cuántos de la mesa, y de cada fila, son de lenteja
        const lent = t.closest('[data-lenteja]');
        if (lent) {
            const [cual, cuanto] = lent.dataset.lenteja.split(':');
            return tocarLenteja(cual === 'mesa' || cual === 'nuevas' ? cual : Number(cual), Number(cuanto));
        }
        if (t.closest('[data-menestra-mesa]')) return preguntarCuentaDeLaMesa();
        const todas = t.closest('[data-lenteja-todas]');
        if (todas) return todasDeLenteja(todas.dataset.lentejaTodas === '1');

        const mod = t.closest('[data-mod]');
        if (mod) return abrirMod(mod.dataset.mod);

        const editar = t.closest('[data-editar]');
        if (editar) return abrirEdicion(editar.dataset.editar);

        const anular = t.closest('[data-anular]');
        if (anular) {
            const c = Servicio.getComandas()[anular.dataset.anular];
            const puede = Servicio.puedeAnular(c);
            // Se vuelve a preguntar aquí y no solo al dibujar: entre que
            // se pintó el botón y el dedo llegó, el asador pudo haberla
            // sacado. Un segundo basta.
            if (!puede.ok) { alert('No se puede anular.\n\n' + puede.motivo); redibujar(); return; }

            if (confirm('¿Anular esta tanda? Desaparece de la parrilla y de la cocina.')) {
                Servicio.anularComanda(anular.dataset.anular);

                /* Si era lo único que tenía la cuenta, se cerró con ella:
                   se dice, para que no extrañe que la mesa quede libre o
                   que el nombre ya no salga entre los para llevar. */
                const r = ref();
                const sigue = !r || Servicio.sesionesDe(r).some(s => s.abierta);
                toast(sigue ? 'Tanda anulada'
                    : r.mesa ? 'Tanda anulada · la mesa quedó libre'
                    : 'Tanda anulada · el pedido quedó cerrado');
            }
            return;
        }

        const mover = t.closest('[data-mover]');
        if (mover) return abrirMover(Number(mover.dataset.mover));

        const destino = t.closest('[data-destino]');
        if (destino) return moverA(Number(destino.dataset.destino));

        if (t.closest('[data-tipo]')) return abrirTipo();

        const aMesa = t.closest('[data-tipo-mesa]');
        if (aMesa) return cambiarTipoA({ mesa: Number(aMesa.dataset.tipoMesa) });

        if (t.closest('[data-tipo-ok]')) {
            const nombre = ($('tipo-nombre') || {}).value || '';
            if (!nombre.trim()) { toast('Escribe a nombre de quién va el pedido'); return; }
            return cambiarTipoA({ llevar: true, nombre });
        }

        if (t.closest('#mover-cerrar')) return $('hoja-mover').classList.remove('open');

        const abrirCobro = t.closest('[data-cobrar]');
        if (abrirCobro) return verCobrar(ref());

        const confirmar = t.closest('[data-confirmar]');
        if (confirmar) return pedirConfirmar(confirmar.dataset.confirmar, confirmar);

        const descartar = t.closest('[data-descartar]');
        if (descartar) {
            if (confirm('¿Descartar este pedido? No le llega a nadie.')) {
                Servicio.descartarEntrante(descartar.dataset.descartar);
            }
            return;
        }

        // --- dentro de la hoja de modificaciones ---
        const it = borrador.find(i => i.uid === editando);

        const sin = t.closest('[data-sin]');
        if (sin && it) {
            const g = sin.dataset.sin;
            it.sin = it.sin.includes(g) ? it.sin.filter(x => x !== g) : [...it.sin, g];
            it.cambio = '';                       // o se quita, o se sirve de otra forma
            if (it.menestra && !Servicio.pideMenestra(it)) it.menestra = '';   // sin menestra, no hay de qué
            abrirMod(editando);
            return;
        }

        const cambio = t.closest('[data-cambio]');
        if (cambio && it) {
            it.cambio = (it.cambio === cambio.dataset.cambio) ? '' : cambio.dataset.cambio;
            if (it.cambio) it.sin = [];
            if (it.menestra && !Servicio.pideMenestra(it)) it.menestra = '';   // con patacones, no lleva
            abrirMod(editando);
            return;
        }

        const term = t.closest('[data-termino]');
        if (term && it) {
            it.termino = (it.termino === term.dataset.termino) ? '' : term.dataset.termino;
            abrirMod(editando);
            return;
        }

        if (t.closest('[data-llevar]') && it) {
            it.llevar = !it.llevar;
            if (Servicio.menestraContada(it)) it.menestra = '';   // en la mesa va en la cuenta, no en el plato
            abrirMod(editando);
            return;
        }

        const eleg = t.closest('[data-elegir]');
        if (eleg && it) {
            const plato2 = Store.findPlato(it.platoId);
            const tope = plato2.elegir.cuantas;
            const id = eleg.dataset.elegir;
            // Se puede repetir la misma carne (dos pollos en un mixto de 2)
            if (it.elegidas.length >= tope) it.elegidas = [id];
            else it.elegidas = [...it.elegidas, id];
            abrirMod(editando);
            return;
        }

        // --- cobrar ---
        const cmas = t.closest('[data-cmas]');
        if (cmas) {
            const clave = cmas.dataset.cmas;
            const tope = Number(cmas.dataset.max);
            seleccion.set(clave, Math.min(tope, (seleccion.get(clave) || 0) + 1));
            pintarCobrar();
            return;
        }

        const cmenos = t.closest('[data-cmenos]');
        if (cmenos) {
            const clave = cmenos.dataset.cmenos;
            seleccion.set(clave, Math.max(0, (seleccion.get(clave) || 0) - 1));
            pintarCobrar();
            return;
        }

        if (t.closest('#cobrar-todo')) {
            Servicio.cuentaDe(refCobrando).items.forEach(l => {
                if (l.pendiente > 0) seleccion.set(l.platoId + '|' + l.precio, l.pendiente);
            });
            pintarCobrar();
            return;
        }

        const forma = t.closest('[data-forma]');
        if (forma) return cobrar(forma.dataset.forma);

        if (t.closest('#btn-fiar')) return fiar();
    });

    // Cerrar las hojas tocando el fondo
    ['hoja-mod', 'hoja-bebida'].forEach(id => {
        $(id).addEventListener('click', e => {
            if (e.target.id !== id) return;
            if (id === 'hoja-mod') cerrarMod(); else $(id).classList.remove('open');
        });
    });
}

function cambiarCantidad(uid, delta) {
    const it = borrador.find(i => i.uid === uid);
    if (!it || it.bloqueado || it.fijo || it.automatico || guardando) return;
    it.cantidad += delta;
    if (it.uids) it.uids = it.uids.slice(0, it.cantidad);
    if (it.cantidad <= 0) borrador = borrador.filter(i => i.uid !== uid);
    pintarBorrador();
}

/* ============================================================
   7. ARRANQUE
   ============================================================ */

function iniciar() {
    CFG = Store.getConfig();
    conectarEventos();
    guardarSitioAlPie();
    pintarRed();
    setInterval(pintarRed, 1000);
    setInterval(vigilarLlegada, 2000);
    setInterval(contarHaciaAtras, 1000);

    // Cerrar la página con un pedido dentro es dejarlo encerrado en este celular
    window.addEventListener('beforeunload', e => {
        if (!Servicio.sinLlegar().some(x => x.como === 'en-camino')) return;
        e.preventDefault();
        e.returnValue = '';
    });

    if (Sync.activo && Sync.haySesion()) abrirApp();
    else if (!Sync.activo) {
        $('lock-msg').textContent = 'Este local todavía no tiene la nube conectada.';
        $('lock-entrar').disabled = true;
    }

    /* Los agotados, el stock, las mesas y los platos nuevos que pone el
       gerente valen aquí también. Se PREGUNTAN cada seis segundos en vez
       de escucharlos en vivo, y de un solo tirón: la rama 'menu' los trae
       todos dentro.

       El motivo es contar conexiones. El navegador permite unas seis por
       sitio; esta pantalla tenía tres abiertas y con la de las llamadas
       serían cuatro, dejando dos para enviar — que es el barrio donde ya
       nos quedamos una vez sin poder mandar un pedido. Un plato que se
       agota puede tardar seis segundos en avisarse; un timbre, no. Así
       que el timbre se queda con la conexión y el menú pasa a la ronda. */
    if (Sync.activo) {
        const mirarElMenu = async () => {
            const m = await Sync.leer('menu', true);

            /* OJO CON LA DIFERENCIA: `undefined` es "no se pudo leer" y
               `null` es "no hay nada puesto". Tratarlos igual dejaba el
               último agotado pegado para siempre — al destildarlo, la
               rama se queda vacía, Firebase la borra, y si eso se lee
               como "no se pudo", el celular del mesero se queda con el
               plato agotado hasta que alguien recargue. */
            if (m === undefined) return;

            const cambio = Store.aplicarMenuRemoto(m, '/', false);
            if (!$('vista-mesa').hidden) {
                pintarRapidos();
                pintarTodoElMenu();
                if (cambio && refActual.mesa) $('titulo').textContent = Servicio.nombreDeCuenta(refActual);
            }
            else if (cambio) redibujar();        // una mesa nueva, o una que cambió de nombre
            if (cambio && revisando && document.querySelector('.rev-mesas')) pintarRevision();
        };
        mirarElMenu();
        setInterval(mirarElMenu, 6000);
    }
}

document.addEventListener('DOMContentLoaded', iniciar);
