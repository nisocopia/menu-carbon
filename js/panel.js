/* ============================================================
   PANEL.JS  —  Panel del gerente
   El dueño controla su menú, ve sus pedidos y sus números
   sin depender de nadie.
   ============================================================ */

/*
   Si por lo que sea sync.js no llegara a cargar, el panel tiene que seguir
   funcionando sin nube en vez de quedarse en blanco. Este respaldo garantiza
   que nunca falte nada de lo que el resto del archivo espera encontrar.
*/
const Nube = (typeof Sync !== 'undefined') ? Sync : {
    activo: false,
    haySesion: () => false,
    correoSesion: () => null,
    uidSesion: () => null,
    rolSesion: () => null,
    salir() {},
    escuchar: () => (() => {}),
    guardar: async () => false,
    parchear: async () => false,
    agregar: async () => false,
    leer: async () => null,
    entrar() { throw new Error('sin-configurar'); }
};

let cfgPanel = {};
const dinero = n => (cfgPanel.moneda || '$') + Number(n || 0).toFixed(2);

/* ============================================================
   ACCESO
   ============================================================ */

/*
   La clave no se guarda en el código: solo su huella PBKDF2. Aun así, esto
   frena curiosos, no a alguien decidido — el repositorio es público y todo
   el código se puede leer. La protección de verdad es que el panel no
   controla nada crítico: cada dispositivo trabaja sobre su propia copia.
*/

const SESION       = 'menu_panel_sesion';
const INTENTOS     = 'menu_panel_intentos';
const ITERACIONES  = 200000;          // debe coincidir con scripts/generar-clave.js
const DURA_SESION  = 8 * 60 * 60 * 1000;
const MAX_INTENTOS = 5;
const CASTIGO      = 5 * 60 * 1000;   // 5 minutos de espera al pasarse

/** Convierte la clave escrita en la misma huella que generó el script. */
async function huella(clave, sal) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(clave), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(sal), iterations: ITERACIONES, hash: 'SHA-256' },
        base, 256
    );
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Comparación en tiempo constante: no revela cuánto coincidía. */
function igual(a, b) {
    if (a.length !== b.length) return false;
    let dif = 0;
    for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return dif === 0;
}

function estadoIntentos() {
    try { return JSON.parse(localStorage.getItem(INTENTOS)) || { n: 0, hasta: 0 }; }
    catch (e) { return { n: 0, hasta: 0 }; }
}

function bloqueoRestante() {
    const { hasta } = estadoIntentos();
    return Math.max(0, hasta - Date.now());
}

function registrarFallo() {
    const e = estadoIntentos();
    e.n++;
    if (e.n >= MAX_INTENTOS) { e.hasta = Date.now() + CASTIGO; e.n = 0; }
    localStorage.setItem(INTENTOS, JSON.stringify(e));
}

function mostrarError(texto) {
    const err = document.getElementById('pin-error');
    err.textContent = texto;
    setTimeout(() => { if (err.textContent === texto) err.textContent = ''; }, 4000);
}

/* Los mensajes de Firebase los traduce sync.js, que es el que habla con
   él. Tenerlos aquí también era tener dos verdades que se separan. */

async function intentarEntrar() {
    const campoClave = document.getElementById('pin-input');
    const campoCorreo = document.getElementById('correo-input');
    const boton = document.getElementById('pin-btn');
    const clave = campoClave.value;

    const espera = bloqueoRestante();
    if (espera > 0) {
        mostrarError(`Demasiados intentos. Espera ${Math.ceil(espera / 60000)} min.`);
        return;
    }
    if (!clave) return;

    boton.disabled = true;
    boton.textContent = 'Verificando…';

    try {
        if (Nube.activo) {
            // Con nube: valida Firebase en su servidor, no el navegador
            const correo = (campoCorreo.value || '').trim();
            if (!correo) { mostrarError('Escribe tu correo'); return; }

            try {
                await Nube.entrar(correo, clave);

                /* Entró bien, pero puede ser el asador. Que la cuenta sea
                   del local no la hace la del dueño: se cierra la sesión
                   para no dejarle abierto lo que no le toca. */
                if (!esGerente()) {
                    Nube.salir();
                    mostrarError('Esa cuenta es del local, pero no es la del gerente.');
                    return;
                }

                localStorage.removeItem(INTENTOS);
                abrirPanel();
                return;
            } catch (err) {
                registrarFallo();
                mostrarError(Nube.porQueNoEntro ? Nube.porQueNoEntro(err)
                                                : 'No se pudo entrar');
                return;
            }
        }

        // Sin nube: se compara contra la huella guardada en menu-data.js
        const cfg = Store.getConfig();
        const calculada = await huella(clave, cfg.panelSal);

        if (igual(calculada, cfg.panelHash)) {
            localStorage.removeItem(INTENTOS);
            sessionStorage.setItem(SESION, JSON.stringify({ hasta: Date.now() + DURA_SESION }));
            abrirPanel();
            return;
        }
        registrarFallo();
        mostrarError('Clave incorrecta');
    } catch (e) {
        // crypto.subtle solo existe en HTTPS o en localhost
        mostrarError('Abre el panel por HTTPS para poder validar la clave.');
    } finally {
        campoClave.value = '';
        boton.disabled = false;
        boton.textContent = 'Entrar';
    }
}

/**
 * ¿La cuenta que entró es la del dueño?
 *
 * El asador, la cocina y el mesero tienen cuentas válidas del local:
 * las necesitan para trabajar el servicio. Pero "tener cuenta" no es
 * "ser el gerente". Sin esta comprobación, cualquiera de ellos escribía
 * la dirección del panel y veía la venta del día — o peor, cambiaba los
 * precios.
 *
 * Las sesiones guardadas antes de que esto existiera no tienen el uid.
 * En ese caso se pide entrar de nuevo, que es lo seguro: dar por bueno
 * lo que no se puede comprobar es justo el error que se está corrigiendo.
 */
function esGerente() {
    const cfg = Store.getConfig();
    const uid = Nube.uidSesion ? Nube.uidSesion() : null;
    if (!uid || !cfg.gerenteUid) return false;
    return uid === cfg.gerenteUid;
}

/* ------------------------------------------------------------
   QUIÉN ENTRA Y QUÉ VE

   El panel era del gerente y de nadie más. Ahora el asador también
   entra, pero no a lo mismo: ve el menú y la contabilidad, y nada más.

   OJO CON LO QUE ESTO ES Y LO QUE NO ES. Esconder una pestaña ordena
   la pantalla; no guarda nada. Quien de verdad decide es Firebase, que
   compara contra el token firmado y no se puede engañar desde aquí. Si
   una pestaña se abre, hay que abrir también su regla — y entonces ese
   dato es suyo, escriba o no la dirección a mano. Por eso las dos
   listas van juntas: esta y firebase-rules.json.
   ------------------------------------------------------------ */

const PESTANAS = {
    /* Si aquí se toca 'gastos', hay que tocar también puedeVerGastos()
       en servicio.js y la rama `gastos` de firebase-rules.json. Las
       tres van juntas: las dos primeras ordenan la pantalla, la tercera
       es la única que decide de verdad. */
    gerente:  ['hoy', 'menu', 'carta', 'numeros', 'platos', 'gastos', 'domicilio', 'local'],
    parrilla: ['menu', 'platos', 'gastos']
};

/** El papel con el que se entró al panel, o null si no puede pasar. */
function rolPanel() {
    if (!Nube.activo) return 'gerente';        // local sin nube: como siempre
    if (!Nube.haySesion()) return null;
    if (esGerente()) return 'gerente';

    const rol = Nube.rolSesion ? Nube.rolSesion() : null;

    /* OJO CON ESTE 'gerente'. Cuando la lista EQUIPO está vacía,
       rolSesion() responde 'gerente' a todo el que tenga cuenta — a
       propósito, para que un local recién montado no se quede con el
       personal fuera de las pantallas del servicio. Pero aquí eso sería
       regalarle el panel entero a cualquier cuenta del local, que es
       justo lo que esta puerta existe para impedir. Gerente es uno solo
       y ya se comprobó arriba, contra su uid. */
    if (!rol || rol === 'gerente') return null;

    return PESTANAS[rol] ? rol : null;
}

/** Las pestañas que le tocan a quien entró. */
function misPestanas() {
    return PESTANAS[rolPanel()] || [];
}

const puedeVer = tab => misPestanas().indexOf(tab) >= 0;

function sesionValida() {
    if (Nube.activo) return Nube.haySesion() && !!rolPanel();
    try {
        const s = JSON.parse(sessionStorage.getItem(SESION));
        return !!(s && s.hasta > Date.now());
    } catch (e) { return false; }
}

/**
 * Deja a la vista solo lo que le toca a quien entró.
 *
 * Se ESCONDE, no se borra: el resto del panel busca sus casillas por
 * id al dibujar, y quitarlas del documento haría que renderTodo() se
 * cayera a la mitad y dejara la pantalla sin pintar.
 */
function ajustarPestanasSegunRol() {
    const permitidas = misPestanas();

    document.querySelectorAll('.tab').forEach(b => {
        b.hidden = permitidas.indexOf(b.dataset.tab) < 0;
    });

    /* Y la puerta de vuelta a su pantalla. El asador entra aquí desde la
       parrilla a poner lo que se está acabando; si lo único para salir
       fuera "Salir", cerraría la sesión y tendría que entrar de nuevo
       con la parrilla llena de pedidos. Al gerente no le hace falta:
       este panel ES su pantalla. */
    const volver = document.getElementById('volver-estacion');
    if (volver) volver.hidden = rolPanel() !== 'parrilla';

    /* Y la que queda abierta tiene que ser una que pueda ver. La
       primera del panel es Pedidos, que el asador no tiene: sin esto
       entraría a una pantalla en blanco. */
    const activa = document.querySelector('.tab.activo');
    if (activa && !activa.hidden) return;

    const primera = document.querySelector('.tab:not([hidden])');
    if (!primera) return;
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('activo'));
    document.querySelectorAll('.panel-vista').forEach(v => v.classList.remove('activa'));
    primera.classList.add('activo');
    const vista = document.getElementById('vista-' + primera.dataset.tab);
    if (vista) vista.classList.add('activa');
}

function abrirPanel() {
    document.getElementById('lock-screen').style.display = 'none';
    document.getElementById('panel-app').hidden = false;

    // Antes de dibujar: quien entró decide qué pestañas existen
    try { ajustarPestanasSegunRol(); } catch (e) { console.error('Error al repartir las pestañas:', e); }

    // Si algo del dibujado fallara, la conexión en vivo tiene que arrancar
    // igual: es lo que hace que los agotados y los pedidos funcionen.
    try { renderTodo(); } catch (e) { console.error('Error al dibujar el panel:', e); }
    try { escucharNube(); } catch (e) { console.error('Error al conectar con la nube:', e); }
    try { traerLoDelGerente(); } catch (e) { console.error('Error al traer la contabilidad:', e); }
}

function cerrarSesion() {
    sessionStorage.removeItem(SESION);
    if (Nube.activo) Nube.salir();
    location.reload();
}

/* ============================================================
   DATOS EN VIVO
   ============================================================ */

let pedidosNube = {};
let vistasNube  = {};

/** ¿Está andando el sistema de comandas? Si sí, los números salen de ahí. */
const hayServicio = () => typeof Servicio !== 'undefined' && Nube.activo;

/**
 * Las comandas que tomó el mesero son la venta real del local. Los
 * pedidos que manda el comensal desde su celular pasan por la bandeja
 * y se convierten en comanda al confirmarse, así que contarlos también
 * sería contarlos dos veces.
 */
function pedidosParaMostrar() {
    if (hayServicio()) return Servicio.comandasComoPedidos();
    return Nube.activo ? Store.mezclarPedidosRemotos(pedidosNube) : Store.getPedidos();
}

function statsParaMostrar() {
    const vistas = Nube.activo ? Store.mezclarVistasRemotas(vistasNube) : Store.getVistas();
    return Store.getStats(pedidosParaMostrar(), vistas);
}

/** Las mesas atendidas en un rango: una mesa con tres tandas es un cliente. */
function mesasEntre(desde, hasta) {
    if (!hayServicio()) return null;
    return Servicio.sesionesEntre(desde, hasta).length;
}

function escucharNube() {
    if (!Nube.activo) return;

    marcarEstadoNube('conectando');

    /* La rama "pedidos" ya no se escucha: es de cuando el comensal
       pedía directo y no existían las comandas. Hoy los números salen
       de las comandas del mesero, y el panel ignoraba esa rama a
       propósito para no contar dos veces el mismo pedido. Escucharla
       solo gastaba una de las pocas conexiones que da el navegador. */

    /* Las comandas del mesero: son la venta real del local.

       EN MODO 'panel', que NO abre el canal de las llamadas. El timbre
       se toca desde la cocina y suena en el salón; aquí no se pinta por
       ningún lado, así que esa conexión no servía para nada — y las
       conexiones son el recurso escaso de este sistema. */
    if (typeof Servicio !== 'undefined') {
        Servicio.iniciar(() => {
            marcarEstadoNube('en-vivo');
            renderResumenDia();
            renderPedidos();
            renderNumeros();
            renderCarta();          // qué mesas tienen cuenta abierta
        }, 'panel');
    }

    /* Solo el recuento completo. Cada visita de un comensal llega como un
       aviso suelto de UNA vista, y tomarlo por el total dejaba el contador
       marcando 1 hasta recargar. Aquí no hace falta que sea al segundo:
       es un número para mirar, no para trabajar.

       Solo para el gerente: es la pestaña Números, y además las reglas
       no le dejan leer las vistas a nadie más. Pedirlas igual sería
       gastar una conexión en un permiso denegado. */
    if (puedeVer('numeros')) Nube.escuchar('vistas', (datos, ruta) => {
        if (ruta && ruta !== '/') return;
        vistasNube = datos || {};
        podarVistas(datos);
        renderNumeros();
    }, true);

    /* Si otro dispositivo del local cambia el menú, este panel se entera.
       Y lo que hay hoy también viaja: si el gerente lo pone desde el
       celular, el panel de la caja se entera sin recargar.

       TODO POR UNA SOLA CONEXIÓN. La rama 'menu' trae dentro los
       agotados, el stock, las mesas y los platos nuevos, igual que la lee
       la comanda (ver Store.aplicarMenuRemoto). Eran dos
       conexiones abiertas toda la noche, y con el tope de seis del
       navegador eso dejaba sin hueco a lo que hay que ENVIAR: el número
       del pollo o el vaciado del servicio esperaban turno hasta que se
       les acababa el plazo, y había que escribirlo dos o tres veces. */
    Nube.escuchar('menu', (datos, ruta, esRetoque) => {
        Store.aplicarMenuRemoto(datos, ruta, esRetoque);
        renderStock();
        renderEditorMenu();
        renderCarta();
    }, true);
}

/* ------------------------------------------------------------
   BARRER LAS MIRADAS VIEJAS

   Cada visita al menú deja constancia de qué platos miró el comensal.
   Es el dato que dice "esto lo mira mucha gente y no lo pide nadie", y
   vale — pero nada lo borraba nunca, y el panel se baja la rama entera
   cada vez que se abre. En un año eso es una pestaña que tarda medio
   minuto en un celular con datos móviles.

   Lo de hace tres meses ya no dice nada del menú de hoy. Se barre una
   vez por sesión y solo lo hace el gerente, que es el único con
   permiso para borrar ahí.
   ------------------------------------------------------------ */

const DIAS_VISTAS = 90;
let vistasPodadas = false;

function podarVistas(datos) {
    if (vistasPodadas || !datos) return;
    vistasPodadas = true;

    const corte = Date.now() - DIAS_VISTAS * 24 * 3600 * 1000;
    const borrar = {};
    Object.keys(datos).forEach(k => {
        const v = datos[k];
        if (v && typeof v.cuando === 'number' && v.cuando < corte) borrar[k] = null;
    });

    if (Object.keys(borrar).length) Nube.parchear('vistas', borrar);
}

function marcarEstadoNube(estado) {
    const el = document.getElementById('estado-nube');
    if (!el) return;
    el.className = 'estado-nube ' + estado;
    el.innerHTML = estado === 'en-vivo'
        ? '<span class="punto-vivo"></span> En vivo'
        : '<i class="fas fa-clock"></i> Conectando…';
}

/* ============================================================
   PESTAÑAS
   ============================================================ */

function conectarTabs() {
    document.querySelectorAll('.tab').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab').forEach(b => b.classList.remove('activo'));
            document.querySelectorAll('.panel-vista').forEach(v => v.classList.remove('activa'));
            btn.classList.add('activo');
            document.getElementById('vista-' + btn.dataset.tab).classList.add('activa');
            window.scrollTo({ top: 0 });
            // Los enlaces se preguntan al entrar: en vivo no hacen falta
            if (btn.dataset.tab === 'domicilio') renderEnlaces();
        });
    });
}

/* ============================================================
   PEDIDOS
   ============================================================ */

const ESTADOS = {
    nuevo:     { texto: 'Nuevo',      clase: 'e-nuevo',   siguiente: 'cocina'    },
    cocina:    { texto: 'En cocina',  clase: 'e-cocina',  siguiente: 'entregado' },
    entregado: { texto: 'Entregado',  clase: 'e-listo',   siguiente: 'nuevo'     }
};

function esDeHoy(ts) {
    const d = new Date(ts), h = new Date();
    return d.toDateString() === h.toDateString();
}

function inicioDeHoy() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

function renderResumenDia() {
    const pedidos = pedidosParaMostrar().filter(p => esDeHoy(p.creado));
    const ventas  = pedidos.reduce((s, p) => s + (p.total || 0), 0);
    const platos  = pedidos.reduce((s, p) => s + (p.items || []).reduce((a, i) => a + i.cantidad, 0), 0);
    const mesas   = mesasEntre(inicioDeHoy(), Date.now());

    document.getElementById('resumen-dia').innerHTML = `
        <div class="mini-kpi"><span>${mesas != null ? mesas : pedidos.length}</span>
             <small>${mesas != null ? 'mesas hoy' : 'pedidos hoy'}</small></div>
        <div class="mini-kpi"><span>${dinero(ventas)}</span><small>vendido hoy</small></div>
        <div class="mini-kpi"><span>${platos}</span><small>platos servidos</small></div>`;
}

/** De qué fue la menestra de esa tanda. Nada si no llevaba, o si es de antes de preguntarse. */
function menestraDelPedido(m) {
    if (!m) return '';
    const dicho = m.partes.map(x => `${x.cantidad} de ${escapar(x.nombre)}`).join(' · ') || 'sin decir';
    const aviso = m.faltan ? ` · ${m.faltan === 1 ? 'falta' : 'faltan'} ${m.faltan}`
                : m.sobran ? ` · ${m.sobran === 1 ? 'sobra' : 'sobran'} ${m.sobran}` : '';
    return `<div class="pedido-menestra">Menestra: ${dicho}${aviso}</div>`;
}

function renderPedidos() {
    const lista = pedidosParaMostrar();
    const cont = document.getElementById('lista-pedidos');

    if (!lista.length) {
        cont.innerHTML = `<p class="vacio">Todavía no hay pedidos. Cuando un cliente pida desde el menú, aparecerá aquí.</p>`;
        return;
    }

    cont.innerHTML = lista.slice(0, 40).map(p => {
        const est = ESTADOS[p.estado] || ESTADOS.nuevo;
        const hora = new Date(p.creado).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
        const fecha = esDeHoy(p.creado) ? 'Hoy' : new Date(p.creado).toLocaleDateString('es-EC');

        /* Con el sistema de comandas andando, el estado lo pone la cocina
           cuando entrega. Que el panel fuera un segundo lugar donde
           cambiarlo solo serviría para que los dos digan cosas distintas. */
        const estado = hayServicio()
            ? `<span class="estado ${est.clase}">${est.texto}</span>`
            : `<button class="estado ${est.clase}" data-estado="${escapar(p.id)}">${est.texto}</button>`;

        return `
        <div class="pedido-card">
            <div class="pedido-top">
                <div>
                    <strong class="pedido-mesa">${escapar(p.codigo || '#' + p.id)}</strong>
                </div>
                ${estado}
            </div>
            <div class="pedido-hora">
                ${fecha} · ${hora}${p.origen === 'cliente' ? ' · pidió desde su celular' : ''}
            </div>
            <ul class="pedido-items">
                ${(p.items || []).map(i => `
                    <li>
                        <span>${i.cantidad}×</span> ${escapar(Servicio.nombreDeItem(i))}
                        ${i.llevar ? ' 🥡' : ''}
                        ${i.cambio ? `<em>${escapar(Servicio.comoSeSirve(i))}</em>` : ''}
                        ${(i.sin && i.sin.length) ? `<em>sin ${escapar(i.sin.map(g => GUARNICIONES[g] || g).join(', '))}</em>` : ''}
                        ${i.menestra ? `<em>menestra de ${escapar(Servicio.nombreMenestra(i.menestra))}</em>` : ''}
                    </li>`).join('')}
            </ul>
            ${menestraDelPedido(p.menestra)}
            ${p.nota ? `<div class="pedido-nota"><i class="fas fa-note-sticky"></i> ${escapar(p.nota)}</div>` : ''}
            <div class="pedido-total">
                ${dinero(p.total)}
                ${hayServicio() && p.estado !== 'anulado'
                    ? `<button class="btn-anular-pedido" data-anular="${p.id}">Anular</button>` : ''}
            </div>
        </div>`;
    }).join('');
}

/* ------------------------------------------------------------
   ANULAR UNA VENTA QUE NO FUE

   El mesero puede anular mientras la cocina no la haya tocado. Después
   ya no, y con razón: si el asador sacó la carne, esa carne existe y
   alguien tiene que pagarla.

   Pero el gerente sí necesita poder. Una prueba que se coló, un pedido
   apuntado en la mesa equivocada, una devolución — todo eso termina en
   su contabilidad, y hasta ahora no había forma de sacarlo. Queda
   anotado quién y por qué, que es lo que lo hace una corrección y no un
   borrón.
   ------------------------------------------------------------ */

function conectarAnularPedidos() {
    const lista = document.getElementById('lista-pedidos');
    if (!lista) return;

    lista.addEventListener('click', e => {
        const b = e.target.closest('[data-anular]');
        if (!b) return;

        const c = Servicio.getComandas()[b.dataset.anular];
        if (!c) return;

        /* Si el día ya se cerró, esto NO lo va a descontar del resumen:
           esa cuenta ya está sellada. Hay que decirlo antes, no después
           de que el gerente crea que lo arregló. */
        const cerrado = !!Servicio.getContabilidad()[Servicio.fechaDe(c.creado)];
        const aviso = cerrado
            ? '\n\nOJO: el día de este pedido YA SE CERRÓ en la contabilidad.\n' +
              'Anularlo lo saca de los pedidos, pero el resumen de ese día\n' +
              'no cambia. Eso ya no se puede deshacer.'
            : '';

        const motivo = (prompt(
            `Anular ${c.codigo || 'este pedido'} — ${dinero(
                (c.items || []).reduce((s, i) => s + i.precio * i.cantidad, 0))}` +
            '\n\nDeja de contar en la contabilidad y en las ventas.' + aviso +
            '\n\n¿Por qué? (queda anotado)'
        ) || '').trim();

        if (!motivo) return;

        Servicio.anularComanda(b.dataset.anular, motivo);
        renderTodo();
        avisar('Pedido anulado');
    });
}

/* ============================================================
   CONTABILIDAD DE PLATOS

   Lo que salió de la cocina y de la parrilla, contado plato por plato.

   QUÉ NO ENTRA, y es a propósito: las bebidas y las porciones de
   guarnición —arroz, menestra, patacones, plátano—. No es descuido: el
   gerente pidió ver lo que se cocina, y meter cuarenta colas en la
   misma tabla esconde justo lo que se quiere mirar. Las porciones de
   PROTEÍNA sí entran, y los juniors también.

   Se lee de las comandas y no de los pedidos del comensal: la mayoría
   de lo que se vende lo toma el mesero, y contar solo lo que llega por
   el celular del cliente dejaría fuera casi todo.

   Y LA PLATA SIGUE LA MISMA REGLA QUE LA TABLA. Lo vendido que se
   enseña aquí es lo que suman las filas, ni un centavo más. Antes
   arriba salía la caja entera y abajo solo los platos, y el gerente
   sumó a mano, le faltaron setenta dólares y pensó que se los estaban
   robando. Una cifra que no se puede comprobar con lo que se ve al
   lado no vale nada, por muy cierta que sea.
   ============================================================ */

/** Las categorías que NO se cuentan aquí. */
const FUERA_DE_CUENTA = ['bebidas', 'porciones', 'extras'];

let contDias = 1;          // 1 = hoy; el gerente puede pedir más atrás
let contDia  = null;       // un día suelto, cuando se toca en la lista

/** "jue 7 ago" — corto, que va en una fila de celular. */
function diaEnLetras(fecha) {
    const d = new Date(fecha + 'T00:00:00');
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const dias = Math.round((hoy - d) / 86400000);
    if (dias === 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    return d.toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short' });
}

/**
 * Día por día.
 *
 * Los totales del mes dicen cuánto se vendió; esta lista dice CUÁNDO.
 * Es la que contesta "¿por qué el martes fue flojo?" — y esa pregunta
 * solo se puede hacer con los días separados, no sumados.
 *
 * Se arma con las mismas dos mitades que todo lo demás: los días ya
 * cerrados y guardados, más lo de hoy que todavía está vivo.
 */
function renderDiaADia() {
    const caja = document.getElementById('cont-diario');
    if (!caja || !hayServicio()) return;

    const desde = contDias === 0 ? 0 : arrancaDelDia(contDias);
    const dias = {};

    const guardada = Servicio.getContabilidad();
    Object.keys(guardada).forEach(f => {
        if (new Date(f + 'T00:00:00').getTime() >= desde) dias[f] = { ...guardada[f] };
    });

    // Lo vivo que YA está contado no vuelve a entrar: ya está en la fila
    const vivas = {};
    Object.values(Servicio.getComandas()).forEach(c => {
        if (c.estado !== 'anulado' && (c.creado || 0) >= desde &&
            !Servicio.yaEstaContada(c, guardada)) vivas[c.id] = c;
    });
    Object.entries(Servicio.resumirPorDia(vivas)).forEach(([f, d]) => {
        const y = dias[f];
        dias[f] = y
            ? { total: (y.total || 0) + d.total, mesas: (y.mesas || 0) + d.mesas,
                platos: sumaPlatos(y.platos, d.platos) }
            : d;
    });

    const fechas = Object.keys(dias).sort().reverse();

    /* Se enseña aunque haya UN SOLO día. Antes se escondía por debajo de
       dos, con la idea de no repetir el total de arriba — y el resultado
       fue que el gerente no la encontraba: su historial empieza vacío y
       el primer día es siempre uno solo. Una fila de más no molesta a
       nadie; una lista que no aparece, sí. */
    if (!fechas.length) {
        caja.innerHTML = `
            <div class="bloque">
                <h2>Día por día</h2>
                <p class="ayuda">
                    Aquí van a ir saliendo los días, uno por uno.
                    <b>Un día entra en esta lista cuando cierras el servicio</b>
                    — con el botón «Vaciar el servicio» de la pestaña Pedidos.
                    Lo de hoy aparece en cuanto se venda algo.
                </p>
            </div>`;
        return;
    }

    caja.innerHTML = `
        <div class="bloque">
            <h2>Día por día</h2>
            <p class="ayuda">Toca un día para ver solo ese.</p>
            <table class="tabla cont-tabla">
                <tbody>
                    ${fechas.map(f => {
                        const d = dias[f];
                        const platos = Object.values(d.platos || {}).reduce((s, p) => s + p.c, 0);
                        return `
                        <tr class="dia-fila ${contDia === f ? 'on' : ''}" data-dia="${f}">
                            <td>${diaEnLetras(f)}</td>
                            <td class="cont-num">${platos} ${platos === 1 ? 'plato' : 'platos'}</td>
                            <td class="cont-num">${d.mesas || 0} ${d.mesas === 1 ? 'mesa' : 'mesas'}</td>
                            <td class="cont-num">${dinero(plataDePlatos(d.platos))}</td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        </div>`;
}

/**
 * La plata de lo que SÍ se cuenta aquí.
 *
 * El resumen de cada día guarda dos cosas distintas: `total`, que es
 * toda la caja —bebidas y porciones incluidas—, y el importe plato por
 * plato. En esta pestaña manda el segundo. Enseñar la caja entera al
 * lado de una tabla que no la explica hizo que el gerente pensara que
 * faltaba plata: veía 571.50 arriba y 499 al sumar las filas.
 */
function plataDePlatos(platos) {
    const s = Object.values(platos || {}).reduce((a, p) => a + (p.i || 0), 0);
    return Math.round(s * 100) / 100;
}

/** Suma dos mapas de platos sin tocar los originales. */
function sumaPlatos(a, b) {
    const r = {};
    [a || {}, b || {}].forEach(m => Object.keys(m).forEach(id => {
        const p = r[id] || (r[id] = { c: 0, i: 0 });
        p.c += m[id].c; p.i += m[id].i;
    }));
    return r;
}

/* ------------------------------------------------------------
   QUIÉN DEBE

   Muy poca gente, pero la hay. La lista es solo del gerente: el mesero
   puede fiar —está en la mesa y tiene que resolverlo— pero quién debe
   y cuánto no es conversación de salón.
   ------------------------------------------------------------ */

function renderFiados() {
    const bloque = document.getElementById('bloque-fiados');
    const lista  = document.getElementById('lista-fiados');
    if (!bloque || !hayServicio()) return;

    const deudas = Servicio.fiadosPendientes();
    if (!deudas.length) { bloque.hidden = true; return; }

    bloque.hidden = false;
    document.getElementById('fiado-suma').textContent = dinero(Servicio.totalFiado());

    lista.innerHTML = deudas.map(f => {
        const dias = Math.floor((Date.now() - f.cuando) / 86400000);
        const cuando = dias === 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`;
        const platos = (f.lineas || [])
            .map(l => `${l.cantidad} ${escapar(Servicio.nombreInterno(l.platoId, l.platoId))}`).join(' · ');

        return `
            <div class="fiado">
                <div class="fiado-top">
                    <strong>${escapar(f.nombre)}</strong>
                    <span class="fiado-monto">${dinero(f.monto)}</span>
                </div>
                <div class="fiado-que">${platos || 'sin detalle'}</div>
                <div class="fiado-pie">
                    <span>${cuando}${f.mesa ? ' · ' + escapar(Store.nombreMesa(f.mesa)) : ''}${f.autorizo ? ' · lo fió ' + escapar(f.autorizo) : ''}</span>
                    <button class="fiado-pago" data-pago="${f.id}">Ya pagó</button>
                </div>
            </div>`;
    }).join('');
}

/**
 * Trae de la nube lo que solo el gerente puede leer: quién debe y la
 * contabilidad de siempre. Se PIDE, no se escucha: son datos que no
 * cambian solos mientras el panel está abierto, y una conexión
 * permanente por cada uno saldría cara en un navegador que solo
 * permite unas seis.
 */
async function traerLoDelGerente() {
    if (!hayServicio() || !Nube.haySesion()) return;
    await Servicio.traerParaElPanel();
    renderTodo();
}

function conectarFiados() {
    const lista = document.getElementById('lista-fiados');
    if (!lista) return;
    lista.addEventListener('click', e => {
        const b = e.target.closest('[data-pago]');
        if (!b) return;
        const f = Servicio.getFiados()[b.dataset.pago];
        if (!f) return;
        /* Se pregunta porque no hay vuelta atrás: la deuda se borra y no
           queda dónde mirarla. La venta ya estaba contada el día que se
           la llevó, así que esto solo salda lo que faltaba. */
        if (!confirm(`¿${f.nombre} pagó los ${dinero(f.monto)}?\n\nLa deuda desaparece de la lista.`)) return;
        Servicio.pagarFiado(b.dataset.pago);
        renderFiados();
    });
}

/* ============================================================
   A DOMICILIO: LOS ENLACES

   El cliente pregunta por WhatsApp si hay comida, y el gerente le
   manda un enlace de aquí. El enlace lleva un código al azar que no se
   puede adivinar, caduca, admite los pedidos que se digan y se puede
   apagar. Todo eso lo cumplen las reglas de la nube; esta pantalla solo
   lo crea y lo enseña.
   ============================================================ */

const escPanel = t => String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** La dirección que se manda: el menú, con el código del enlace. */
const urlDeEnlace = token =>
    location.href.split(/[?#]/)[0].replace(/[^/]*$/, '') + 'index.html?d=' + token;

const ESTADO_ENLACE = {
    ok:       ['Activo', 'activo'],
    vencido:  ['Vencido', 'apagado'],
    revocado: ['Desactivado', 'apagado'],
    agotado:  ['Ya se usó', 'apagado']
};

function cuandoVence(ts) {
    const d = new Date(ts);
    const hora = d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
    return esDeHoy(ts) ? 'hoy a las ' + hora : d.toLocaleDateString('es-EC', { day: 'numeric', month: 'short' }) + ', ' + hora;
}

/** Los botones de copiar y mandar por WhatsApp de un enlace. */
const botonesDeEnlace = token => `
    <button class="btn-texto" data-copiar-enlace="${token}"><i class="fas fa-clone"></i> Copiar</button>
    <a class="btn-texto" target="_blank" rel="noopener"
       href="https://wa.me/?text=${encodeURIComponent('Aquí puedes hacer tu pedido a domicilio: ' + urlDeEnlace(token))}">
       <i class="fab fa-whatsapp"></i> WhatsApp</a>`;

async function renderEnlaces() {
    const caja = document.getElementById('lista-enlaces');
    if (!caja || !hayServicio() || !puedeVer('domicilio')) return;

    const lista = await Servicio.listarEnlaces();
    if (lista === undefined) {
        caja.innerHTML = `<p class="vacio">No se pudieron leer los enlaces. ${escPanel((Nube.fallo && Nube.fallo()) || '')}</p>`;
        return;
    }
    if (!lista.length) { caja.innerHTML = `<p class="vacio">Todavía no has creado ninguno.</p>`; return; }

    caja.innerHTML = lista.slice(0, 40).map(e => {
        const [texto, clase] = ESTADO_ENLACE[e.estado] || ESTADO_ENLACE.vencido;
        return `
            <div class="enlace ${clase}">
                <div class="enlace-top">
                    <strong>${escPanel(e.para) || 'Sin nombre'}</strong>
                    <span class="enlace-estado ${clase}">${texto}</span>
                </div>
                <div class="enlace-det">
                    ${Number(e.usados) || 0} de ${Number(e.limite) || 0} pedido${Number(e.limite) === 1 ? '' : 's'}
                    · ${e.estado === 'vencido' ? 'venció' : 'vence'} ${cuandoVence(e.expira)}
                </div>
                ${e.estado === 'ok' ? `
                    <div class="enlace-btns">
                        ${botonesDeEnlace(e.token)}
                        <button class="btn-texto peligro" data-apagar-enlace="${e.token}">Desactivar</button>
                    </div>` : ''}
            </div>`;
    }).join('');
}

async function crearEnlaceDesdeElPanel() {
    const aviso = document.getElementById('aviso-enlace');
    const boton = document.getElementById('btn-crear-enlace');
    const para = document.getElementById('enlace-para').value.trim();
    const vigencia = document.getElementById('enlace-vigencia').value;
    const limite = Number(document.getElementById('enlace-limite').value) || 1;

    let horas = Number(vigencia) || 3, hasta = null;
    if (vigencia === 'cierre') {
        hasta = Servicio.cierreDeHoy();
        // Si hoy ya cerró, el cierre de hoy no le sirve a nadie
        if (hasta < Date.now() + 15 * 60000) { hasta = null; horas = 3; }
    }

    boton.disabled = true;
    const r = await Servicio.crearEnlace({ para, horas, hasta, limite });
    boton.disabled = false;

    if (!r.ok) {
        aviso.textContent = '✕ ' + r.motivo;
        aviso.classList.add('mal');
        return;
    }
    aviso.classList.remove('mal');
    aviso.textContent = '✓ Enlace creado. Mándaselo por WhatsApp.';
    document.getElementById('enlace-para').value = '';
    document.getElementById('enlace-nuevo').innerHTML = `
        <div class="enlace nuevo">
            <div class="enlace-url">${escPanel(urlDeEnlace(r.token))}</div>
            <div class="enlace-btns">${botonesDeEnlace(r.token)}</div>
        </div>`;
    renderEnlaces();
}

async function copiarEnlace(token) {
    const url = urlDeEnlace(token);
    try {
        await navigator.clipboard.writeText(url);
        avisar('Enlace copiado');
    } catch (e) {
        prompt('Copia el enlace:', url);
    }
}

function conectarEnlaces() {
    const crear = document.getElementById('btn-crear-enlace');
    if (!crear) return;
    crear.addEventListener('click', crearEnlaceDesdeElPanel);
    document.getElementById('btn-refrescar-enlaces').addEventListener('click', renderEnlaces);

    document.getElementById('vista-domicilio').addEventListener('click', async e => {
        const copiar = e.target.closest('[data-copiar-enlace]');
        if (copiar) { copiarEnlace(copiar.dataset.copiarEnlace); return; }

        const apagar = e.target.closest('[data-apagar-enlace]');
        if (!apagar) return;
        if (!confirm('¿Desactivar este enlace? Quien lo tenga ya no podrá pedir con él.')) return;
        const ok = await Servicio.revocarEnlace(apagar.dataset.apagarEnlace);
        avisar(ok ? 'Enlace desactivado' : 'No se pudo desactivar. Revisa la conexión.');
        renderEnlaces();
    });
}

function arrancaDelDia(hace) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime() - (hace - 1) * 24 * 3600 * 1000;
}

/**
 * Cuenta lo vendido en el periodo, plato por plato y proteína por
 * proteína.
 *
 * El mixto se cuenta DOS VECES a propósito y en dos tablas distintas:
 * como un plato en la de arriba —porque es un plato y se cobró como
 * uno— y desarmado en la de abajo, porque de la nevera salieron dos
 * proteínas. Las dos cuentas son verdad; responden preguntas distintas.
 */
/**
 * Lo vendido en el periodo, juntando las dos mitades.
 *
 * LO CERRADO viene del resumen por día, que no se borra nunca aunque se
 * vacíe el servicio todas las noches. LO VIVO son las comandas que
 * todavía están en pie — lo de hoy, antes de cerrarlo.
 *
 * No se pueden contar dos veces: una comanda está viva O está resumida,
 * y vaciar el servicio es el momento exacto en que pasa de una a otra.
 */
function contarPlatos() {
    const desde = contDias === 0 ? 0 : arrancaDelDia(contDias);

    /* Un día suelto manda sobre el periodo: si se está mirando el
       jueves, el botón de "Mes" no pinta nada. */
    const soloEste = f => contDia ? f === contDia : true;

    // --- lo que ya está cerrado y guardado ---
    const dias = {};
    const guardada = Servicio.getContabilidad();
    Object.keys(guardada).forEach(f => {
        if (soloEste(f) && new Date(f + 'T00:00:00').getTime() >= desde) dias[f] = guardada[f];
    });

    /* --- y lo que todavía está vivo ---

       Vivo NO quiere decir sin contar. Una comanda que sobrevivió al
       cierre —porque el borrado de la nube no salió— ya está dentro del
       resumen de arriba, y sumarla otra vez aquí es exactamente lo que
       hacía que un sábado de 500 platos saliera por el triple. */
    const vivas = {};
    let sobrantes = 0;
    Object.values(Servicio.getComandas()).forEach(c => {
        if (c.estado === 'anulado' || (c.creado || 0) < desde) return;
        if (!soloEste(Servicio.fechaDe(c.creado))) return;

        /* Ignorarla en silencio tampoco vale. Una comanda contada que
           sigue viva quiere decir que el borrado de esa noche no salió, y
           eso hay que poder verlo: es la diferencia entre una cuenta que
           cuadra y una cuenta que cuadra por casualidad. */
        if (Servicio.yaEstaContada(c, guardada)) { sobrantes++; return; }
        vivas[c.id] = c;
    });
    const enVivo = Servicio.resumirPorDia(vivas);

    // --- todo junto ---
    const platos = {};
    const proteinas = {};
    let cocina = 0, mesas = 0;

    const sumar = d => {
        Object.keys(d.platos || {}).forEach(id => {
            const cat = Servicio.categoriaDe(id);
            const p = platos[id] || (platos[id] = {
                id,
                nombre: Servicio.nombreInterno(id, id),
                catId: cat ? cat.id : 'otros',
                catNombre: cat ? cat.nombre : 'Otros',
                cantidad: 0, importe: 0
            });
            p.cantidad += d.platos[id].c;
            p.importe  += d.platos[id].i;
            cocina     += d.platos[id].i;
        });
        Object.keys(d.proteinas || {}).forEach(k => {
            proteinas[k] = (proteinas[k] || 0) + d.proteinas[k];
        });
        mesas += d.mesas || 0;
    };

    Object.values(dias).forEach(sumar);
    Object.values(enVivo).forEach(sumar);

    /* Una sola cifra, y es la que suman las filas. La caja entera del
       día sigue guardada en el resumen —no se pierde ni se toca—, pero
       no se enseña aquí: esta pestaña contesta una sola pregunta, qué
       se cocinó y cuánto dio, y dos números juntos que no cuadran entre
       sí es justo lo que hizo pensar que faltaba plata. */
    cocina = Math.round(cocina * 100) / 100;

    return { platos, proteinas, cocina, mesas, desde, sobrantes };
}

function renderContabilidad() {
    const caja = document.getElementById('cont-platos');
    if (!caja || !hayServicio()) {
        if (caja) caja.innerHTML = `<p class="vacio">Esto necesita el sistema de comandas conectado.</p>`;
        return;
    }

    const botones = document.getElementById('cont-dias');
    if (botones) {
        /* Los periodos son largos porque la contabilidad ya no se borra:
           antes no tenía sentido ofrecer "el mes" si los datos vivían
           dos días. */
        botones.innerHTML = [[1, 'Hoy'], [7, 'Semana'], [30, 'Mes'], [0, 'Todo']]
            .map(([n, t]) => `<button class="cont-dia ${contDias === n ? 'on' : ''}" data-dias="${n}">${t}</button>`)
            .join('');
    }

    const { platos, proteinas, cocina, mesas, sobrantes } = contarPlatos();
    const lista = Object.values(platos);

    /* Pedidos que ya están en la cuenta y que siguen en pie. No se
       cuentan dos veces —eso ya está resuelto— pero se avisa, porque
       significa que aquella noche el servicio no llegó a borrarse y van
       a seguir apareciendo en la pestaña Pedidos como si fueran de hoy. */
    const aviso = sobrantes ? `
        <p class="ayuda cont-sobrantes">
            <i class="fas fa-triangle-exclamation"></i>
            Hay <b>${sobrantes} pedido${sobrantes === 1 ? '' : 's'}</b> que ya están en esta
            cuenta y que siguen sin borrarse. No se cuentan dos veces, pero salen en la
            pestaña Pedidos como si fueran de hoy. Se quitan con <b>«Vaciar el servicio»</b>.
        </p>` : '';

    /* Si se está mirando un día suelto hay que decirlo Y dar la salida.
       Sin el cartel, se vuelve mañana, se ven números raros y no se
       entiende que quedó puesto un filtro. */
    const marca = document.getElementById('cont-viendo');
    if (marca) {
        marca.hidden = !contDia;
        if (contDia) marca.innerHTML =
            `<span>Viendo solo el <b>${diaEnLetras(contDia).toLowerCase()}</b></span>
             <button id="cont-todos">Ver todo</button>`;
    }

    if (!lista.length) {
        caja.innerHTML = aviso + `<p class="vacio">Todavía no se ha vendido nada en este periodo.</p>`;
        document.getElementById('cont-proteinas').innerHTML = '';
        /* La lista de días se pinta IGUAL. Antes se salía por aquí y el
           día por día no aparecía nunca en un periodo sin ventas — que
           es justo cuando uno mira atrás a ver qué pasó. */
        renderDiaADia();
        return;
    }

    // Agrupadas por categoría, y dentro por lo más vendido
    const porCat = {};
    lista.forEach(p => (porCat[p.catId] = porCat[p.catId] || { nombre: p.catNombre, filas: [] }).filas.push(p));

    const totalUnidades = lista.reduce((s, p) => s + p.cantidad, 0);

    caja.innerHTML = `
        <div class="cont-total">
            <div><span class="cont-cifra">${totalUnidades}</span><span class="cont-pie">platos</span></div>
            <div><span class="cont-cifra">${mesas}</span><span class="cont-pie">mesas</span></div>
            <div><span class="cont-cifra">${dinero(cocina)}</span><span class="cont-pie">vendido en platos</span></div>
        </div>
        ${aviso}

        <!-- Lo vendido es EXACTAMENTE lo que suman las filas de abajo: si
             el gerente saca la calculadora tiene que darle lo mismo. -->

        ${Object.values(porCat).map(g => `
            <div class="cont-grupo">
                <h3>${escapar(g.nombre)}
                    <span>${g.filas.reduce((s, p) => s + p.cantidad, 0)}</span>
                </h3>
                <table class="tabla cont-tabla">
                    <tbody>
                        ${g.filas.sort((a, b) => b.cantidad - a.cantidad).map(p => `
                            <tr>
                                <td>${escapar(p.nombre)}</td>
                                <td class="cont-num">${p.cantidad}</td>
                                <td class="cont-num">${dinero(p.importe)}</td>
                                ${/* Corregir solo con un día elegido: "quítame una
                                      carne" tiene que decir DE QUÉ DÍA. */''}
                                ${contDia ? `<td class="cont-num">
                                    <button class="btn-corregir" data-corregir="${p.id}"
                                            title="Quitar de este día">−</button></td>` : ''}
                            </tr>`).join('')}
                    </tbody>
                </table>
            </div>`).join('')}`;

    const prot = document.getElementById('cont-proteinas');
    const filas = Object.keys(proteinas)
        .map(k => ({ nombre: Servicio.nombreProducto(k), cantidad: proteinas[k] }))
        .sort((a, b) => b.cantidad - a.cantidad);

    renderDiaADia();

    prot.innerHTML = `
        <table class="tabla cont-tabla">
            <tbody>
                ${filas.map(f => `
                    <tr><td>${escapar(f.nombre)}</td><td class="cont-num">${f.cantidad}</td></tr>`).join('')}
            </tbody>
        </table>`;
}

function conectarContabilidad() {
    const botones = document.getElementById('cont-dias');
    if (!botones) return;
    botones.addEventListener('click', e => {
        const b = e.target.closest('[data-dias]');
        if (!b) return;
        contDias = Number(b.dataset.dias);
        contDia = null;              // cambiar de periodo suelta el día
        renderContabilidad();
    });

    const diario = document.getElementById('cont-diario');
    if (diario) diario.addEventListener('click', e => {
        const f = e.target.closest('[data-dia]');
        if (!f) return;
        // Volver a tocar el mismo día lo suelta: es el mismo dedo
        contDia = (contDia === f.dataset.dia) ? null : f.dataset.dia;
        renderContabilidad();
    });

    const platos = document.getElementById('cont-platos');
    if (platos) platos.addEventListener('click', async e => {
        const b = e.target.closest('[data-corregir]');
        if (!b || !contDia) return;

        const id = b.dataset.corregir;
        const nombre = Servicio.nombreInterno(id, id);
        const fila = b.closest('tr');
        const hay = Number((fila.children[1].textContent || '').trim()) || 1;

        const cuantos = prompt(
            `Quitar ${nombre} del ${diaEnLetras(contDia).toLowerCase()}.

` +
            `Ese día hay ${hay}. ¿Cuántos quitar?`, '1');
        if (cuantos === null) return;

        const motivo = (prompt(
            `Queda anotado en la cuenta de ese día.

¿Por qué se quita?`) || '').trim();
        if (!motivo) { avisar('Sin motivo no se corrige'); return; }

        const r = await Servicio.corregirDia(contDia, id, cuantos, motivo);
        renderContabilidad();
        avisar(r.ok ? 'Corregido' : r.motivo);
    });

    const viendo = document.getElementById('cont-viendo');
    if (viendo) viendo.addEventListener('click', e => {
        if (!e.target.closest('#cont-todos')) return;
        contDia = null;
        renderContabilidad();
    });
}

/* ============================================================
   GASTOS

   La libreta del local, y nada más que eso. Se sale a comprar y se
   anota de pie, en la calle, con una mano: "carnicería, 120". Todo lo
   demás —categorías, fecha, forma de pago— se dejó fuera a propósito:
   un formulario de cinco casillas por cada compra se abandona a la
   semana, y una libreta abandonada no vale nada.

   La escriben dos: el gerente y el asador. Es UNA sola —los dos
   compran para el mismo local— y cada gasto lleva la firma de quien
   lo anotó, que es lo que deja que cada uno borre lo suyo.

   Lo vendido NO se enseña aquí al lado. Se pensó y el dueño dijo que
   no: esta pantalla es para anotar lo que salió, no para sacar cuentas
   de ganancia que no serían ciertas —faltan arriendo, sueldos, luz—.
   ============================================================ */

let gastoDias   = 30;       // 30 = el mes; los gastos son pocos y salteados
let gastoAgrupa = 'dia';    // 'dia' o 'semana'

/* Qué día está abierto en la vista por semanas. Uno solo: en un celular,
   tres días desplegados a la vez ya no se leen. */
let gastoDiaAbierto = null;

/** "del 3 al 9 de ago" — el nombre de una semana en una fila de celular. */
function semanaEnLetras(lunes) {
    const l = new Date(lunes + 'T00:00:00');
    const d = new Date(l); d.setDate(d.getDate() + 6);   // el domingo

    /* Se cuenta de LUNES A LUNES, no contra hoy. Midiendo contra hoy,
       el viernes está a cuatro días de su propio lunes, eso redondea a
       una semana y la semana en curso se rotulaba "Semana pasada" desde
       el miércoles en adelante. */
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const lunesDeHoy = new Date(hoy);
    lunesDeHoy.setDate(lunesDeHoy.getDate() - ((hoy.getDay() + 6) % 7));

    const cuantas = Math.round((lunesDeHoy - l) / (7 * 86400000));
    if (cuantas === 0) return 'Esta semana';
    if (cuantas === 1) return 'Semana pasada';

    const mes = f => f.toLocaleDateString('es-EC', { month: 'short' });
    // Si la semana cruza de mes, hay que decir los dos: "28 jul – 3 ago"
    return l.getMonth() === d.getMonth()
        ? `${l.getDate()} – ${d.getDate()} ${mes(d)}`
        : `${l.getDate()} ${mes(l)} – ${d.getDate()} ${mes(d)}`;
}

/**
 * Quién anotó un gasto, cuando no fue quien está mirando.
 *
 * La libreta es de dos manos: el gerente y el asador. Lo propio no
 * necesita etiqueta —ya sabe que fue él— y ponérsela a todo llenaría
 * la pantalla de su propio nombre repetido. Lo del otro sí, porque es
 * lo que contesta "¿y esto quién lo compró?".
 *
 * Del correo se enseña lo de antes de la arroba: "asador", y no el
 * correo entero, que no cabe en la fila de un celular.
 */
function quienAnoto(g) {
    const yo = Nube.correoSesion ? Nube.correoSesion() : null;
    if (!g.quien || g.quien === yo) return '';
    return `<em class="gasto-quien">${escapar(String(g.quien).split('@')[0])}</em>`;
}

/** Las filas de un día: lo que se compró, con su equis para borrar. */
function filasDeGastos(dia) {
    return dia.lista.map(g => {
        /* Cada uno borra lo suyo; el gerente borra cualquiera. Al que
           no puede se le deja el hueco en vez del botón: quitar la
           columna entera descuadraría los montos de las otras filas. */
        const mio = Servicio.puedeBorrarGasto(g);

        return `
        <div class="gasto-fila">
            <span class="gasto-que">${escapar(g.que)}${quienAnoto(g)}</span>
            <span class="gasto-monto">${dinero(g.monto)}</span>
            ${mio
                ? /* Una equis de texto y no un icono: el paquete de
                     iconos de este sitio va recortado a los que se
                     usan, y fa-xmark no estaba dentro. Con el icono
                     suelto el botón se dibujaba en blanco y no había
                     forma de saber dónde tocar para borrar. */
                  `<button class="gasto-borrar" title="Borrar"
                           data-borrar="${g.id}" data-dia="${dia.fecha}">&times;</button>`
                : `<span class="gasto-borrar gasto-borrar-no"></span>`}
        </div>`;
    }).join('');
}

function renderGastos() {
    const lista = document.getElementById('gasto-lista');
    if (!lista || typeof Servicio === 'undefined') return;

    const botones = document.getElementById('gasto-dias');
    if (botones) {
        botones.innerHTML = [[1, 'Hoy'], [7, 'Semana'], [30, 'Mes'], [0, 'Todo']]
            .map(([n, t]) => `<button class="cont-dia ${gastoDias === n ? 'on' : ''}" data-gdias="${n}">${t}</button>`)
            .join('');
    }

    /* Cómo se agrupa lo de abajo. Es OTRA pregunta que hasta dónde
       mirar: "el mes" dice cuánto abarca, "por semana" dice cómo se
       parte. Por eso son dos filas de botones y no una. */
    const agrupa = document.getElementById('gasto-agrupa');
    if (agrupa) {
        agrupa.innerHTML = [['dia', 'Día por día'], ['semana', 'Semana por semana']]
            .map(([v, t]) => `<button class="cont-dia ${gastoAgrupa === v ? 'on' : ''}" data-gagrupa="${v}">${t}</button>`)
            .join('');
    }

    renderSugeridos();

    const desde = gastoDias === 0 ? 0 : arrancaDelDia(gastoDias);
    const dias  = Servicio.gastosPorDia(desde);
    const suma  = Math.round(dias.reduce((s, d) => s + d.total, 0) * 100) / 100;

    const total = document.getElementById('gasto-total');

    if (!dias.length) {
        if (total) total.innerHTML = '';
        lista.innerHTML = `
            <p class="vacio">
                Todavía no hay nada anotado${gastoDias === 1 ? ' hoy' : ' en este periodo'}.<br>
                Escribe arriba en qué gastaste y cuánto.
            </p>`;
        return;
    }

    const rotulo = gastoDias === 1 ? 'Hoy'
                 : gastoDias === 0 ? 'En total'
                 : `Últimos ${gastoDias} días`;

    if (total) total.innerHTML = `
        <div class="gasto-suma">
            <span>${rotulo}</span>
            <strong>${dinero(suma)}</strong>
        </div>`;

    lista.innerHTML = gastoAgrupa === 'semana'
        ? pintarPorSemana(Servicio.gastosPorSemana(desde))
        : pintarPorDia(dias);
}

/** Cada día con sus compras a la vista. Es la de todos los días. */
function pintarPorDia(dias) {
    return dias.map(d => `
        <div class="gasto-dia">
            <h3>${diaEnLetras(d.fecha)} <span>${dinero(d.total)}</span></h3>
            ${filasDeGastos(d)}
        </div>`).join('');
}

/**
 * Cada semana con su total, partida en sus días.
 *
 * Los días salen como una fila corta —el día y cuánto— y no con todas
 * las compras abiertas: un mes entero desplegado son ochenta renglones
 * y la pregunta que se viene a hacer aquí es "¿qué semana se me fue la
 * mano?", no "¿qué compré el martes?". Para eso está tocar el día.
 */
function pintarPorSemana(semanas) {
    return semanas.map(s => `
        <div class="gasto-semana">
            <h3>${semanaEnLetras(s.semana)} <span>${dinero(s.total)}</span></h3>
            ${s.dias.map(d => `
                <div class="gasto-dia-fila ${gastoDiaAbierto === d.fecha ? 'on' : ''}"
                     data-abrir="${d.fecha}">
                    <span class="gasto-que">${diaEnLetras(d.fecha)}</span>
                    <!-- "2 compras" y no un "2" suelto: pegado al monto,
                         el número solo parecía parte de la plata. -->
                    <span class="gasto-cuantos">${d.lista.length} ${d.lista.length === 1 ? 'compra' : 'compras'}</span>
                    <span class="gasto-monto">${dinero(d.total)}</span>
                    <!-- Que se vea que se toca. El paquete de iconos no
                         trae chevron hacia abajo, así que se gira el de
                         la derecha con CSS al abrirse. -->
                    <i class="fas fa-chevron-right gasto-flecha"></i>
                </div>
                ${gastoDiaAbierto === d.fecha
                    ? `<div class="gasto-abierto">${filasDeGastos(d)}</div>`
                    : ''}`).join('')}
        </div>`).join('');
}

/**
 * Los nombres que ya usó, como botones.
 *
 * A la segunda compra en el mismo sitio anota sin teclear una letra:
 * toca "Carnicería", pone el número y listo. Es la diferencia entre un
 * módulo que se usa todos los días y uno que se usa una semana.
 */
function renderSugeridos() {
    const caja = document.getElementById('gasto-sugeridos');
    if (!caja || typeof Servicio === 'undefined') return;

    const nombres = Servicio.nombresDeGastos(8);
    caja.hidden = !nombres.length;
    caja.innerHTML = nombres
        .map(n => `<button class="gasto-sug" data-sug="${escapar(n)}">${escapar(n)}</button>`)
        .join('');
}

/**
 * El gerente escribe lo que quiera y eso termina dentro de un atributo
 * y de la pantalla. Una comilla suelta rompería el HTML; algo peor
 * sería peor. Se escapa antes de pintarlo.
 */
function escapar(txt) {
    return String(txt == null ? '' : txt)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Como avisar(), pero en la pestaña de gastos: el otro cartel vive en Local. */
function avisarGasto(texto, mal) {
    const el = document.getElementById('aviso-gasto');
    if (!el) return;
    el.textContent = (mal ? '✕ ' : '✓ ') + texto;
    el.classList.toggle('mal', !!mal);
    clearTimeout(avisarGasto._t);
    avisarGasto._t = setTimeout(() => el.textContent = '', 2600);
}

function anotarGastoDesdeElPanel() {
    const campoQue   = document.getElementById('gasto-que');
    const campoMonto = document.getElementById('gasto-monto');
    if (!campoQue || !campoMonto) return;

    const que   = campoQue.value.trim();
    const monto = Number(campoMonto.value);

    if (!que)         { avisarGasto('Falta en qué gastaste', true); campoQue.focus();   return; }
    if (!(monto > 0)) { avisarGasto('Falta cuánto gastaste', true); campoMonto.focus(); return; }

    /* El tope de la nube, dicho con palabras antes de intentarlo. Sin
       esto, un cero de más se guardaba aquí, la nube lo rechazaba y el
       gerente lo veía anotado en su pantalla y en ninguna otra. */
    if (monto >= 10000) {
        avisarGasto('Máximo 9999.99 por gasto. Anótalo en dos.', true);
        campoMonto.focus();
        return;
    }

    /* Cada gasto se firma con el correo de quien lo anota. Si la sesión
       se quedó sin él, la nube lo va a rechazar: vale más decirlo aquí
       que dejarlo anotado en esta pantalla y en ninguna otra. */
    if (Nube.activo && !(Nube.correoSesion && Nube.correoSesion())) {
        avisarGasto('Sal y vuelve a entrar: se perdió tu sesión', true);
        return;
    }

    if (!Servicio.anotarGasto(que, monto)) {
        avisarGasto('No se pudo anotar', true);
        return;
    }

    campoQue.value = '';
    campoMonto.value = '';

    /* De vuelta al primer campo: el gerente que vuelve del mercado
       tiene tres o cuatro seguidos, no uno. */
    campoQue.focus();

    renderGastos();
    avisarGasto('Anotado');
}

function conectarGastos() {
    const boton = document.getElementById('btn-anotar-gasto');
    if (boton) boton.addEventListener('click', anotarGastoDesdeElPanel);

    /* Enter en cualquiera de los dos campos anota. Con el teclado del
       celular abierto, el botón queda tapado la mitad de las veces. */
    ['gasto-que', 'gasto-monto'].forEach(id => {
        const campo = document.getElementById(id);
        if (campo) campo.addEventListener('keydown', e => {
            if (e.key === 'Enter') anotarGastoDesdeElPanel();
        });
    });

    const sug = document.getElementById('gasto-sugeridos');
    if (sug) sug.addEventListener('click', e => {
        const b = e.target.closest('[data-sug]');
        if (!b) return;
        document.getElementById('gasto-que').value = b.dataset.sug;
        // Ya tiene el nombre: lo que le falta es el número
        document.getElementById('gasto-monto').focus();
    });

    const dias = document.getElementById('gasto-dias');
    if (dias) dias.addEventListener('click', e => {
        const b = e.target.closest('[data-gdias]');
        if (!b) return;
        gastoDias = Number(b.dataset.gdias);
        renderGastos();
    });

    const agrupa = document.getElementById('gasto-agrupa');
    if (agrupa) agrupa.addEventListener('click', e => {
        const b = e.target.closest('[data-gagrupa]');
        if (!b) return;
        gastoAgrupa = b.dataset.gagrupa;
        /* Cambiar de vista suelta el día abierto: al volver a semanas,
           tenerlo desplegado de antes es una sorpresa, no una ayuda. */
        gastoDiaAbierto = null;
        renderGastos();
    });

    const lista = document.getElementById('gasto-lista');
    if (lista) lista.addEventListener('click', e => {

        /* Tocar un día de la vista por semanas abre lo que se compró
           ese día. Volver a tocarlo lo cierra: es el mismo dedo. */
        const fila = e.target.closest('[data-abrir]');
        if (fila) {
            gastoDiaAbierto = (gastoDiaAbierto === fila.dataset.abrir)
                ? null : fila.dataset.abrir;
            renderGastos();
            return;
        }

        const b = e.target.closest('[data-borrar]');
        if (!b) return;

        /* Se pregunta con el nombre y el monto dentro, no un "¿seguro?"
           a secas: la fila de arriba y la de abajo pueden decir lo
           mismo, y borrar el gasto equivocado no se deshace. */
        const suya   = b.closest('.gasto-fila');
        const que    = suya ? suya.querySelector('.gasto-que').textContent : 'este gasto';
        const cuanto = suya ? suya.querySelector('.gasto-monto').textContent : '';

        if (!confirm(`¿Borrar "${que}" de ${cuanto}?`)) return;

        Servicio.borrarGasto(b.dataset.dia, b.dataset.borrar);
        renderGastos();
        avisarGasto('Borrado');
    });
}

/* ============================================================
   EDITOR DEL MENÚ
   ============================================================ */

/* ============================================================
   LO QUE HAY HOY

   Se cuenta POR PRODUCTO. Del mismo pollo salen el asado, el apanado,
   el junior y la porción: si se ponen cuatro números sueltos, el
   sistema deja vender cuatro veces el mismo pollo.

   Es otra cosa que el botón Agotado de abajo. Ese apaga UN plato — se
   acabó la apanadura y cae el apanado, pero el pollo asado sigue
   vendiéndose. Los dos conviven.
   ============================================================ */

/** Qué platos comen de cada producto, para poder decírselo al gerente. */
function platosDelProducto(producto) {
    return Store.getPlatos()
        .filter(p => (p.usa || p.id) === producto)
        .map(p => p.nombre);
}

/* ------------------------------------------------------------
   LAS CASILLAS DE ESTA PESTAÑA: UN NÚMERO, UN PRECIO, UN NOMBRE

   "Pongo el stock y no se guarda, hay que ponerlo varias veces."

   La causa estaba aquí. Cada número guardado volvía a dibujar la lista
   ENTERA. Al pasar del pollo a la carne, el navegador avisa que el pollo
   cambió justo ANTES de entrar en la carne: la lista se rehacía en ese
   instante, la casilla que el dedo acababa de tocar dejaba de existir, y
   lo que se tecleaba después no caía en ninguna parte. De cuatro números
   puestos seguidos se guardaban dos.

   Por eso ahora la lista se dibuja UNA vez y después solo se le cambia
   lo que cambió. Y las casillas se portan todas igual:

     · Se guarda con Enter, con el botón Guardar o al salir de la casilla.
     · Al lado dice cómo va: sin guardar, guardando, guardado, o por qué no.
     · Lo que no se entiende ("5e", un precio en cero) se dice y se queda
       escrito para corregirlo. Antes un número mal tecleado borraba el
       que había, sin un solo mensaje.
   ------------------------------------------------------------ */

const escrito = {};               // ruta -> { texto, error }: lo tecleado que aún no se guardó
let cambiandoDeCasilla = false;   // se está saliendo de una, justo antes de entrar en otra

const rutaDe = campo => campo.dataset.stock
    ? 'menu/stock/' + campo.dataset.stock
    : `menu/overrides/${campo.dataset.id}/${campo.dataset.campo}`;

/**
 * ¿Hay alguien escribiendo dentro de esta caja?
 *
 * Rehacer una caja entera mientras tiene el teclado puesto le borra a
 * quien escribe lo que lleva tecleado y le cierra el teclado. Solo hace
 * falta rehacerla cuando aparece o desaparece una fila, y entonces se
 * espera a que suelte.
 */
function escribiendoEn(caja) {
    const foco = document.activeElement;
    return cambiandoDeCasilla ||
        !!(caja && foco && foco.tagName === 'INPUT' && caja.contains(foco));
}

/** Un precio de verdad: mayor que cero, y con coma o con punto. */
function leerPrecio(texto) {
    const t = String(texto).trim().replace(/^\$\s*/, '').replace(',', '.');
    const n = /^\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : 0;
    return n > 0 ? { valor: n } : { error: 'Escribe un precio mayor que 0, como 3.50.' };
}

function leerNombre(texto) {
    const t = String(texto).trim().replace(/\s+/g, ' ');
    if (!t) return { error: 'Falta el nombre.' };
    if (/[<>]/.test(t)) return { error: 'El nombre no puede llevar < ni >.' };
    return { valor: t };
}

/** Cuántos hay. Vacío es "sin límite"; lo que no es un número entero, no se guarda. */
function leerCantidad(texto) {
    const t = String(texto).trim();
    if (!t) return { valor: null };
    return /^\d{1,4}$/.test(t) ? { valor: Number(t) }
         : { error: 'Escribe solo un número entero, sin letras ni decimales.' };
}

const leerCasilla = campo => campo.dataset.stock ? leerCantidad(campo.value)
    : campo.dataset.campo === 'precio' ? leerPrecio(campo.value)
    : leerNombre(campo.value);

/** El número se puso otro día y ya no vale: hay que volver a guardarlo. */
const numeroVencido = producto =>
    !!Store.getStock()[producto] && Servicio.quedanDe(producto) === null;

/** ¿Tiene algo que guardar? Es lo que enciende el botón. */
function hayQueGuardar(campo) {
    const va = Store.comoVa(rutaDe(campo));
    return !!escrito[rutaDe(campo)] || !!(va && va.estado === 'reintentando') ||
           !!(campo.dataset.stock && numeroVencido(campo.dataset.stock));
}

function guardarCasilla(campo) {
    if (!hayQueGuardar(campo)) return;

    const ruta = rutaDe(campo);
    const va = Store.comoVa(ruta);
    if (!escrito[ruta] && va && va.estado === 'reintentando') { Store.reintentarGuardar(); return; }

    const leido = leerCasilla(campo);
    if (leido.error) {
        escrito[ruta] = { texto: campo.value, error: leido.error };
        return;
    }

    delete escrito[ruta];
    if (campo.dataset.stock) Store.setStock(campo.dataset.stock, leido.valor);
    else Store.setOverride(campo.dataset.id, { [campo.dataset.campo]: leido.valor });
}

/** El porqué, con lo que hay que hacer. */
function porQueNo(motivo) {
    const m = motivo || 'La nube no respondió.';
    return /Permiso denegado/.test(m)
        ? m + ' Copia firebase-rules.json y pégalo en Firebase → Realtime Database → Reglas.'
        : m;
}

/**
 * Cómo va lo que se cambió ahí. Con varios datos juntos —el nombre y el
 * precio de un plato— manda el que peor está.
 */
function letrero(rutas) {
    const mal = (texto) => `<span class="va mal"><i class="fas fa-circle-exclamation"></i> ${escapar(texto)}</span>`;

    const tecleado = rutas.map(r => escrito[r]).filter(Boolean);
    const conError = tecleado.find(e => e.error);
    if (conError) return mal(conError.error);

    // De una casilla que se está escribiendo otra vez ya no importa cómo le fue antes
    const van = rutas.filter(r => !escrito[r]).map(r => Store.comoVa(r)).filter(Boolean);
    const alguno = estado => van.find(v => v.estado === estado);

    if (alguno('error')) return mal('No se guardó. ' + porQueNo(alguno('error').motivo));
    if (tecleado.length) return '<span class="va">Sin guardar</span>';
    if (alguno('reintentando')) {
        const motivo = alguno('reintentando').motivo || 'La nube no respondió.';
        return mal('Todavía no se guarda. ' + motivo.replace(/\.?$/, '.') +
                   (/reintenta/.test(motivo) ? '' : ' Se reintenta solo.'));
    }
    if (alguno('guardando')) return '<span class="va"><i class="fas fa-clock"></i> Guardando…</span>';
    if (alguno('guardado'))  return '<span class="va bien"><i class="fas fa-check"></i> Guardado</span>';
    return '';
}

/**
 * Lo que dice la casilla: lo tecleado si todavía no se guardó, y si no,
 * lo guardado. Nunca la que tiene el teclado puesto.
 */
function ponerEnCasilla(campo, guardado) {
    if (campo === document.activeElement) return;
    const va = escrito[rutaDe(campo)];
    const texto = va ? va.texto : guardado;
    if (campo.value !== texto) campo.value = texto;
}

/** Enter, el botón Guardar y salir de la casilla: los tres guardan. */
function conectarCasillas(caja, pintar) {
    const esCasilla = el => !!(el && el.dataset && (el.dataset.stock || el.dataset.campo));

    caja.addEventListener('input', e => {
        if (!esCasilla(e.target)) return;
        escrito[rutaDe(e.target)] = { texto: e.target.value };
        pintar();
    });

    caja.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || !esCasilla(e.target)) return;
        e.preventDefault();
        guardarCasilla(e.target);
        e.target.blur();
    });

    caja.addEventListener('focusout', e => {
        /* Lo que ya se dijo que está mal no se vuelve a mandar por pasar
           por encima: hay que corregirlo o tocar Guardar. */
        const va = esCasilla(e.target) && escrito[rutaDe(e.target)];
        cambiandoDeCasilla = true;
        try { if (va && !va.error) guardarCasilla(e.target); }
        finally { cambiandoDeCasilla = false; }

        /* Después del cambio de foco y no durante: si el dedo pasó del
           pollo a la carne, el foco sigue dentro y hay que esperar. */
        setTimeout(pintar, 0);
    });

    /* Tocar Guardar no le quita el foco a la casilla. Si se lo quitara, se
       guardaría dos veces: al salir y con el botón. */
    caja.addEventListener('mousedown', e => {
        if (e.target.closest('[data-guardar]')) e.preventDefault();
    });

    caja.addEventListener('click', e => {
        const boton = e.target.closest('[data-guardar]');
        if (!boton) return;
        boton.closest('[data-fila]').querySelectorAll('input').forEach(guardarCasilla);
        if (escribiendoEn(caja)) document.activeElement.blur();
        pintar();
    });
}

/** Cada vez que un cambio sale, entra o rebota, la pantalla lo dice. */
function alCambiarLoGuardado(ruta, va) {
    /* Lo que no se pudo guardar vuelve a su casilla con el motivo, para
       repetirlo sin teclearlo otra vez. Si ahí ya se está escribiendo otra
       cosa, gana lo que se está escribiendo. */
    if (va && va.estado === 'error' && !escrito[ruta]) {
        const texto = /^menu\/stock\/./.test(ruta) ? (va.valor ? String(va.valor.hay) : '')
                    : /\/(nombre|precio)$/.test(ruta) ? String(va.valor) : null;
        if (texto !== null) escrito[ruta] = { texto, error: 'No se guardó. ' + porQueNo(va.motivo) };
    }

    // La carta del comensal lee cuántos quedan de un sitio aparte
    if (/^menu\/stock/.test(ruta) && va && /^(guardado|error)$/.test(va.estado)) publicarStockDelPanel();

    renderStock();
    renderEditorMenu();
    if (avisoPlato && avisoPlato.stock) renderPlatosDeLaCarta();     // cómo va el número que se le puso
}

function renderStock() {
    const caja = document.getElementById('stock-hoy');
    if (!caja) return;

    const guardado = Store.getStock();
    const productos = typeof PRODUCTOS !== 'undefined' ? PRODUCTOS : {};

    // Primero los productos compartidos, que son los que importan
    const filas = Object.keys(productos).map(k => [k, productos[k], platosDelProducto(k)])
        /* Y cualquier otro plato al que ya se le haya puesto un número. Los
           demás se le ponen desde su ficha, en "Mesas y platos". */
        .concat(Object.keys(guardado).filter(k => !productos[k])
            .map(k => [k, Servicio.nombreProducto(k), []]));

    // Solo se dibuja otra vez si hay una fila de más o de menos
    const cuales = JSON.stringify(filas);
    if (caja.dataset.filas !== cuales && !escribiendoEn(caja)) {
        caja.dataset.filas = cuales;
        caja.innerHTML = `
            <div class="bloque">
                <div class="bloque-head">
                    <h2>Lo que hay hoy</h2>
                    <button class="btn-texto" id="btn-borrar-stock">Quitar todos los números</button>
                </div>
                <p class="ayuda">
                    Pon un número solo en lo que esté escaso. Lo que dejes vacío se vende
                    sin límite, como siempre. Del mismo pollo salen el asado, el apanado,
                    el junior y la porción: por eso el número es uno solo para los cuatro.
                    <b>Al día siguiente hay que ponerlo de nuevo</b> — un número viejo
                    dejaría el local sin poder vender sin que nadie sepa por qué.
                </p>
                <p class="ayuda">Se guarda con Enter, con el botón o al pasar a otra casilla.</p>
                <p class="stock-todos" data-como="todos"></p>
                ${filas.map(([clave, titulo, comen]) => `
                <div class="fila-stock" data-fila="${clave}">
                    <div class="stock-nom">
                        ${escapar(titulo)}
                        <span class="stock-como" data-como="${clave}"></span>
                        ${comen.length > 1 ? `<em>${escapar(comen.join(' · '))}</em>` : ''}
                    </div>
                    <div class="stock-der">
                        <input class="in-stock" type="text" inputmode="numeric" enterkeyhint="done"
                               maxlength="4" autocomplete="off" placeholder="—"
                               aria-label="Cuánto hay de ${escapar(titulo)}" data-stock="${clave}">
                        <button class="btn-guardar" data-guardar="${clave}">Guardar</button>
                    </div>
                </div>`).join('')}
            </div>`;
    }

    ponerHtml(caja, '[data-como="todos"]', letrero(['menu/stock']));

    filas.forEach(([clave]) => {
        const fila = caja.querySelector(`[data-fila="${clave}"]`);
        if (!fila) return;                     // aparecerá cuando suelten la casilla

        const s = guardado[clave];
        const quedan = Servicio.quedanDe(clave);
        const ruta = 'menu/stock/' + clave;

        /* Un número puesto ayer no vale hoy: si no se vuelve a poner, el
           plato se vende sin límite. Al revés, el local abriría el jueves
           sin poder vender pollo porque el domingo se acabó. */
        const cuantos = numeroVencido(clave)
              ? '<span class="stock-vencido">el de ayer venció · si hoy hay lo mismo, toca Guardar</span>'
            : quedan === null ? '<span class="stock-libre">sin límite</span>'
            : quedan === 0    ? '<span class="stock-cero">se acabó</span>'
            : `<span class="stock-quedan">quedan ${quedan}</span>`;

        fila.className = 'fila-stock' + (quedan === 0 ? ' en-cero' : '') +
                         (escrito[ruta] && escrito[ruta].error ? ' mal' : '');
        ponerHtml(fila, '[data-como]', cuantos + ' ' + letrero([ruta]));

        const campo = fila.querySelector('[data-stock]');
        ponerEnCasilla(campo, s && typeof s.hay === 'number' ? String(s.hay) : '');
        fila.querySelector('[data-guardar]').disabled = !hayQueGuardar(campo);
    });
}

function ponerHtml(dentro, cual, html) {
    const nodo = dentro.querySelector(cual);
    if (nodo) nodo.innerHTML = html;
}

function conectarStock() {
    const caja = document.getElementById('stock-hoy');
    if (!caja) return;

    Store.alGuardar(alCambiarLoGuardado);
    conectarCasillas(caja, renderStock);

    caja.addEventListener('click', e => {
        if (!e.target.closest('#btn-borrar-stock')) return;
        if (!confirm('¿Quitar todos los números? Todo vuelve a venderse sin límite.')) return;
        Object.keys(escrito).filter(r => /^menu\/stock\//.test(r)).forEach(r => { delete escrito[r]; });
        Store.quitarStock();
        renderStock();
        renderEditorMenu();
    });
}

/** El número que ve la carta del comensal, que no puede restar sola. */
function publicarStockDelPanel() {
    Store.publicarEspejo(Servicio.quedanTodos());
}

/**
 * El renglón chico bajo el nombre del plato.
 *
 * Un plato que comparte producto no lleva su propio número: se lo pone
 * arriba, en "Lo que hay hoy". Hay que decirlo, o el gerente va a buscar
 * la casilla del pollo asado y no la va a encontrar.
 */
function pistaDeStock(p) {
    if (!p.usa) return '';
    const quedan = Servicio.quedanDe(p.usa);
    const nombre = Servicio.nombreProducto(p.usa);
    return quedan === null
        ? `<span class="plato-stock">sale del ${escapar(nombre.toLowerCase())}</span>`
        : `<span class="plato-stock ${quedan === 0 ? 'en-cero' : 'con-poco'}">
               ${escapar(nombre.toLowerCase())}: ${quedan === 0 ? 'se acabó' : 'quedan ' + quedan}
           </span>`;
}

function renderEditorMenu() {
    const cont = document.getElementById('editor-menu');
    if (!cont) return;

    const menu = Store.getMenu();

    /* Lo mismo que "Lo que hay hoy": se dibuja una vez, y otra solo si
       aparece o desaparece un plato. Lo demás se cambia en su sitio. */
    const cuales = JSON.stringify(menu.map(c => [c.nombre, c.platos.map(p => p.id)]));
    if (cont.dataset.filas !== cuales && !escribiendoEn(cont)) {
        cont.dataset.filas = cuales;
        cont.innerHTML = menu.map(cat => `
            <div class="bloque">
                <h2><i class="fas ${cat.icono}"></i> ${escapar(cat.nombre)}</h2>
                ${cat.platos.map(p => `
                    <div class="fila-plato" data-fila="${p.id}">
                        <div class="plato-que">
                            <input class="in-nombre" type="text" maxlength="60" autocomplete="off"
                                   enterkeyhint="done" data-campo="nombre" data-id="${p.id}">
                            <span class="plato-pista"></span>
                            <span class="plato-como"></span>
                        </div>
                        <div class="fila-acciones">
                            <div class="in-precio-wrap">
                                <span>${cfgPanel.moneda || '$'}</span>
                                <input class="in-precio" type="text" inputmode="decimal" enterkeyhint="done"
                                       autocomplete="off" placeholder="—" data-campo="precio" data-id="${p.id}">
                            </div>
                            <button class="btn-agotado" data-agotado="${p.id}"></button>
                            <button class="btn-estrella" data-destacado="${p.id}"
                                    title="Marcar como el más pedido">
                                <i class="fas fa-star"></i>
                            </button>
                            <button class="btn-guardar" data-guardar="${p.id}">Guardar</button>
                        </div>
                    </div>`).join('')}
            </div>`).join('');
    }

    menu.forEach(cat => cat.platos.forEach(p => {
        const fila = cont.querySelector(`[data-fila="${p.id}"]`);
        if (!fila) return;                     // aparecerá cuando suelten la casilla

        const nombre = fila.querySelector('.in-nombre');
        const precio = fila.querySelector('.in-precio');
        ponerEnCasilla(nombre, p.nombre);
        ponerEnCasilla(precio, typeof p.precio === 'number' && !isNaN(p.precio) ? p.precio.toFixed(2) : '');

        fila.className = 'fila-plato' + (p.agotado ? ' agotado' : '');
        ponerHtml(fila, '.plato-pista', pistaDeStock(p));
        ponerHtml(fila, '.plato-como', letrero(['nombre', 'precio', 'agotado', 'destacado']
            .map(campo => `menu/overrides/${p.id}/${campo}`)));

        const ag = fila.querySelector('.btn-agotado');
        ag.className = 'btn-agotado' + (p.agotado ? ' on' : '');
        ag.textContent = p.agotado ? 'Agotado' : 'Disponible';
        fila.querySelector('.btn-estrella').className = 'btn-estrella' + (p.destacado ? ' on' : '');
        fila.querySelector('.btn-guardar').hidden = !hayQueGuardar(nombre) && !hayQueGuardar(precio);
    }));

    const reset = document.getElementById('como-reset');
    if (reset) reset.innerHTML = letrero(['menu/overrides']);
}

function conectarEditor() {
    const cont = document.getElementById('editor-menu');

    conectarCasillas(cont, renderEditorMenu);

    cont.addEventListener('click', e => {
        const ag = e.target.closest('[data-agotado]');
        if (ag) {
            Store.toggleAgotado(ag.dataset.agotado);
            renderEditorMenu();
            return;
        }
        const des = e.target.closest('[data-destacado]');
        if (des) {
            const p = Store.findPlato(des.dataset.destacado);
            Store.setOverride(des.dataset.destacado, { destacado: !p.destacado });
            renderEditorMenu();
        }
    });
}

/* ============================================================
   MESAS Y PLATOS

   Lo de todos los días está en Menú y lo puede tocar también el asador.
   Aquí se cambia lo que el local TIENE: qué mesas y qué platos. Solo el
   gerente, y las reglas de la nube dicen lo mismo.

   DESACTIVAR NO ES BORRAR, y por eso aquí no hay ningún botón de borrar:
   de una mesa cuelgan sus cuentas y de un plato sus tandas y la
   contabilidad de meses.

   La ficha se queda abierta hasta que la nube diga que sí. Si dice que
   no, lo escrito sigue ahí con el motivo al lado. Y por eso las fichas y
   las listas van en cajas separadas: un aviso de la nube puede rehacer
   la lista sin tocarle el teclado a quien está escribiendo.
   ============================================================ */

let fichaMesa  = null;      // la que está abierta: { n } — con n en 0, es nueva
let fichaPlato = null;      // { id, cat, usa, estacion, acomp, … } — sin id, es nuevo
let avisoPlato = null;      // lo último que se hizo, en su renglón: { id, texto, mal, stock }

/** Rehace una caja solo si cambió: así nadie se queda tocando un botón que ya no existe. */
const pintado = new Map();
function ponerSiCambia(caja, html) {
    if (!caja || pintado.get(caja) === html) return;
    pintado.set(caja, html);
    caja.innerHTML = html;
}

function renderCarta() {
    if (!puedeVer('carta')) return;
    renderMesas();
    renderPlatosDeLaCarta();
}

/* ---------- Las mesas ---------- */

const conCuentaAbierta = n => hayServicio() && Servicio.sesionesAbiertasDeMesa(n).length > 0;

function renderMesas() {
    ponerSiCambia(document.getElementById('mesas-lista'), Store.getMesas().map(m => {
        const dice = [m.activa ? '' : 'desactivada', conCuentaAbierta(m.n) ? 'con cuenta' : ''].filter(Boolean).join(' · ');
        return `
            <button class="mesa-ficha ${m.activa ? '' : 'apagada'} ${fichaMesa && fichaMesa.n === m.n ? 'on' : ''}"
                    data-mesa="${m.n}">
                <b class="${m.conNombre ? 'nombre' : ''}">${escapar(m.nombre)}</b>
                <small>${dice}</small>
            </button>`;
    }).join(''));
}

function avisarMesas(texto, mal) {
    const el = document.getElementById('aviso-mesas');
    el.className = 'carta-aviso' + (mal ? ' mal' : '');
    el.textContent = texto || '';
}

function abrirFichaMesa(n) {
    const m = n ? Store.getMesas().find(x => x.n === n) : null;
    fichaMesa = { n: m ? m.n : 0, guardando: false };
    avisarMesas('');

    document.getElementById('mesa-form').innerHTML = `
        <div class="ficha">
            <h3>${m ? 'Cambiar ' + escapar(Store.laMesa(m.n)) : 'Mesa nueva'}</h3>
            <label class="campo-panel"><span>Número o nombre</span>
                <input id="mesa-nombre" maxlength="25" autocomplete="off" enterkeyhint="done"
                       placeholder="Ej: 12, o Terraza" value="${m ? escapar(m.nombre) : ''}"></label>
            <p class="ficha-mal" id="mesa-mal" aria-live="assertive"></p>
            <div class="ficha-btns">
                <button class="btn-principal" data-mesa-guardar>Guardar</button>
                ${m ? `<button class="btn-ficha" data-mesa-activa="${m.activa ? '' : 'si'}">${m.activa ? 'Desactivar' : 'Volver a activar'}</button>` : ''}
                <button class="btn-ficha" data-mesa-cerrar>Cancelar</button>
            </div>
        </div>`;
    renderMesas();
    document.getElementById('mesa-nombre').focus();
}

function cerrarFichaMesa() {
    fichaMesa = null;
    document.getElementById('mesa-form').innerHTML = '';
    renderMesas();
}

/** @param activa  solo prender o apagar la mesa, sin mirar lo que haya escrito en la ficha */
async function guardarFichaMesa(activa) {
    const f = fichaMesa;
    if (!f || f.guardando) return;
    const m = f.n && Store.getMesas().find(x => x.n === f.n);

    f.guardando = true;
    apagarFicha('mesa-form', true);
    const r = await Store.guardarMesa({
        n: f.n || undefined,
        nombre: activa === undefined ? document.getElementById('mesa-nombre').value : m.nombre,
        activa: activa !== undefined ? activa : m ? m.activa : true
    });
    f.guardando = false;
    if (fichaMesa !== f) return;
    apagarFicha('mesa-form', false);

    if (!r.ok) { document.getElementById('mesa-mal').textContent = porQueNo(r.motivo); return; }

    const cual = Store.nombreMesa(r.n);
    cerrarFichaMesa();
    avisarMesas(activa === false
        ? `${cual} ya no sale para pedidos nuevos.` + (conCuentaAbierta(r.n) ? ' Tiene una cuenta abierta: el mesero la sigue viendo hasta que se cobre.' : '')
        : `${cual}: guardada. Sale en las demás pantallas en unos segundos.`);
}

/** Mientras la nube contesta no se toca nada, y el botón lo dice. */
function apagarFicha(id, si) {
    const caja = document.getElementById(id);
    caja.querySelectorAll('input, select, button').forEach(x => { x.disabled = si; });
    const boton = caja.querySelector('.btn-principal');
    if (boton) boton.innerHTML = si ? '<i class="fas fa-clock"></i> Guardando…' : 'Guardar';
    const mal = caja.querySelector('.ficha-mal');
    if (mal && si) mal.textContent = '';
}

/* ---------- Los platos ---------- */

/* Dónde puede ir un plato nuevo. La tarrina no es algo que se pida, y un
   mixto necesita decir entre qué carnes se escoge: esos no se crean aquí. */
const categoriasParaPlatos = () => MENU.filter(c => c.id !== 'extras' && c.id !== 'mixtos');

/* Las porciones y las bebidas no se cocinan como un plato: se piden a
   cualquier hora y nadie escoge quién las prepara. No se puede pasar un
   plato de un lado al otro, porque su identificador dice de cuáles es. */
const deQueLado = catId => catId === 'porciones' || catId === 'bebidas' ? catId : 'platos';

const QUIEN = { asador: 'Parrilla', cocina: 'Cocina', barra: 'El mesero' };

/** Lo que se puede marcar: cada menestra por su lado. */
const acompParaMarcar = () => Object.keys(GUARNICIONES).flatMap(g => g === 'menestra'
    ? Object.keys(MENESTRAS).map(k => [k, 'Menestra de ' + MENESTRAS[k]])
    : [[g, GUARNICIONES[g].charAt(0).toUpperCase() + GUARNICIONES[g].slice(1)]]);

/** De la guarnición de un plato o de una categoría, a lo que va marcado en la ficha. */
const marcados = (guarnicion, clases) => Object.fromEntries(acompParaMarcar().map(([k]) =>
    [k, MENESTRAS[k] ? guarnicion.includes('menestra') && (!clases || clases.includes(k)) : guarnicion.includes(k)]));

function filaDeLaCarta(p) {
    const conQue = Servicio.acompanantesDe(p.id);
    const stock = p.elegir ? null : Servicio.quedanDe(Servicio.productoDe(p.id));
    const partes = [
        p.elegir ? 'carnes a elegir' : p.usa && p.usa !== p.id ? Servicio.nombreProducto(p.usa) : '',
        p.estacion === 'barra' ? '' : QUIEN[p.estacion],
        conQue.length && deQueLado(p.catId) === 'platos' ? 'con ' + conQue.join(', ') : '',
        stock === null ? '' : stock === 0 ? 'se acabó' : 'quedan ' + stock,
        p.agotado && !p.inactivo ? 'agotado hoy' : ''
    ].filter(Boolean);
    /* Lo que acaba de pasar se dice aquí mismo, en el plato: la lista es
       larga, y un aviso arriba del todo no lo ve nadie. */
    const a = avisoPlato && avisoPlato.id === p.id ? avisoPlato : null;
    return `
        <div class="fila-carta ${p.inactivo ? 'apagada' : ''}" data-carta="${p.id}">
            <div class="carta-que">
                <span><b>${escapar(p.nombre)}</b>
                    ${typeof p.precio === 'number' ? `<span class="carta-precio">${dinero(p.precio)}</span>` : ''}
                    ${p.inactivo ? '<span class="carta-no">desactivado</span>' : ''}</span>
                <small>${escapar(partes.join(' · '))}</small>
            </div>
            <div class="carta-btns">
                <button class="btn-ficha" data-plato-editar="${p.id}">Editar</button>
                <button class="btn-ficha" data-plato-activo="${p.id}">${p.inactivo ? 'Activar' : 'Desactivar'}</button>
            </div>
            ${a ? `<p class="carta-aviso ${a.mal ? 'mal' : ''}" role="status">${escapar(a.texto)}${
                a.stock ? ` Cuánto hay: ${letrero([a.stock])}` : ''}</p>` : ''}
        </div>`;
}

function renderPlatosDeLaCarta() {
    ponerSiCambia(document.getElementById('platos-lista'), Store.getMenuCompleto()
        .filter(c => c.id !== 'extras' && c.platos.length)
        .map(cat => `
            <div class="bloque">
                <h2><i class="fas ${cat.icono}"></i> ${escapar(cat.nombre)}</h2>
                ${cat.platos.map(p => filaDeLaCarta({ ...p, catId: cat.id })).join('')}
            </div>`).join(''));
}

function avisarPlato(id, texto, mal, stock) {
    avisoPlato = { id, texto, mal, stock };
    renderPlatosDeLaCarta();
}

/** El número que hoy vale para ese producto, como se escribió. '' si no tiene. */
function stockEscrito(producto) {
    const s = Store.getStock()[producto];
    return s && !numeroVencido(producto) ? String(s.hay) : '';
}

function abrirFichaPlato(id) {
    const p = id ? Store.findPlato(id) : null;
    const cat = p ? Servicio.categoriaDe(id) : categoriasParaPlatos()[0];
    fichaPlato = {
        id: p ? p.id : '', ids: {}, desde: window.scrollY,
        cat: cat.id,
        usa: p && p.usa !== p.id ? p.usa || '' : p ? '' : Object.keys(PRODUCTOS)[0],
        estacion: p ? p.estacion : cat.estacion,
        acomp: p ? marcados(Servicio.guarnicionDe(p.id), p.menestras) : marcados(cat.guarnicion || []),
        tocoAcomp: false, tocoStock: false, guardando: false
    };
    avisoPlato = null;
    renderPlatosDeLaCarta();

    // Un plato de la carta de siempre no cambia de categoría; uno nuevo, entre las de su lado
    const cuales = !p ? categoriasParaPlatos()
        : p.nuevo ? categoriasParaPlatos().filter(c => deQueLado(c.id) === deQueLado(cat.id)) : [];

    document.getElementById('plato-form').innerHTML = `
        <div class="ficha">
            <h3>${p ? 'Cambiar ' + escapar(p.nombre) : 'Plato nuevo'}</h3>
            <label class="campo-panel"><span>Nombre</span>
                <input id="plato-nombre" maxlength="60" autocomplete="off" placeholder="Ej: Lomo Fino"
                       value="${p ? escapar(p.nombre) : ''}"></label>
            <div class="enlace-opciones">
                <label class="campo-panel"><span>Precio</span>
                    <input id="plato-precio" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00"
                           value="${p && typeof p.precio === 'number' ? p.precio.toFixed(2) : ''}"></label>
                ${cuales.length > 1 ? `
                <label class="campo-panel"><span>Categoría</span>
                    <select id="plato-cat">${cuales.map(c =>
                        `<option value="${c.id}" ${c.id === cat.id ? 'selected' : ''}>${escapar(c.nombre)}</option>`).join('')}</select></label>` : `
                <div class="campo-panel"><span>Categoría</span><p class="ficha-fijo">${escapar(cat.nombre)}</p></div>`}
            </div>
            ${p && p.elegir ? '<p class="ayuda">Sus carnes se escogen al tomar el pedido: por eso no lleva proteína ni número propio.</p>' : `
            <label class="campo-panel"><span>Proteína o plato base</span>
                <select id="plato-usa">
                    ${Object.keys(PRODUCTOS).map(k => `<option value="${k}" ${k === fichaPlato.usa ? 'selected' : ''}>${escapar(PRODUCTOS[k])}</option>`).join('')}
                    <option value="" ${fichaPlato.usa ? '' : 'selected'}>Ninguna de estas: lleva su propia cuenta</option>
                </select></label>`}
            <div id="plato-quien"></div>
            <div id="plato-acomp"></div>
            ${p && p.elegir ? '' : `
            <label class="campo-panel"><span>Cuánto hay hoy</span>
                <input id="plato-stock" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="Vacío: sin límite">
                <em id="plato-stock-nota"></em></label>`}
            <p class="ficha-mal" id="plato-mal" aria-live="assertive"></p>
            <div class="ficha-btns">
                <button class="btn-principal" data-plato-guardar>Guardar</button>
                <button class="btn-ficha" data-plato-cerrar>Cancelar</button>
            </div>
        </div>`;
    pintarFichaPlato();
    document.getElementById('bloque-plato').scrollIntoView({ block: 'start' });
    if (!p) document.getElementById('plato-nombre').focus();
}

/** Lo que depende de lo escogido: quién lo prepara, con qué viene y cuánto hay. */
function pintarFichaPlato() {
    const f = fichaPlato;
    const lado = deQueLado(f.cat);
    const ficha = (on, dato, texto) =>
        `<button type="button" class="chip-ficha ${on ? 'on' : ''}" aria-pressed="${!!on}" ${dato}>${escapar(texto)}</button>`;

    document.getElementById('plato-quien').innerHTML = lado !== 'platos' ? '' : `
        <div class="campo-panel"><span>Quién lo prepara</span>
            <div class="chips-ficha">
                ${['asador', 'cocina'].map(e => ficha(f.estacion === e, `data-quien="${e}"`, QUIEN[e])).join('')}
            </div></div>`;

    const clases = Object.keys(MENESTRAS).filter(k => f.acomp[k]);
    document.getElementById('plato-acomp').innerHTML = lado === 'bebidas' ? '' : `
        <div class="campo-panel"><span>${lado === 'porciones' ? 'Qué trae la porción' : 'Acompañantes'}</span>
            <div class="chips-ficha">
                ${acompParaMarcar().map(([k, nombre]) => ficha(f.acomp[k], `data-acomp="${k}"`, nombre)).join('')}
            </div>
            <em>${clases.length === 1 ? `Saldrá siempre con menestra de ${escapar(MENESTRAS[clases[0]])}: no se le pregunta al cliente.`
                : clases.length > 1 ? 'De qué quiere la menestra se le pregunta al tomar el pedido.' : ''}</em></div>`;

    const campo = document.getElementById('plato-stock');
    if (!campo) return;
    const producto = f.usa || f.id;
    if (!f.tocoStock) campo.value = producto ? stockEscrito(producto) : '';
    const comen = f.usa ? platosDelProducto(f.usa) : [];
    document.getElementById('plato-stock-nota').textContent = f.usa
        ? `Es el número de ${Servicio.nombreProducto(f.usa).toLowerCase()}, uno solo para todos los que salen de ahí${comen.length ? ': ' + comen.join(', ') : ''}.`
        : 'Vale por hoy, como los demás.';
}

function cerrarFichaPlato() {
    fichaPlato = null;
    document.getElementById('plato-form').innerHTML = '';
}

/** Un nombre que ya está en la carta, para no terminar con dos iguales. */
function platoRepetido(nombre, menosEste) {
    const clave = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const otro = Store.getMenuCompleto().flatMap(c => c.platos.map(p => ({ ...p, categoria: c.nombre })))
        .find(p => p.id !== menosEste && clave(p.nombre) === clave(nombre));
    return !otro ? '' : `Ya hay un plato que se llama así, en ${otro.categoria}` +
        (otro.inactivo ? ', pero está desactivado: actívalo en vez de crear otro.' : '.');
}

async function guardarFichaPlato() {
    const f = fichaPlato;
    if (!f || f.guardando) return;
    const texto = id => { const el = document.getElementById(id); return el ? el.value : ''; };
    const no = motivo => { document.getElementById('plato-mal').textContent = motivo; };

    const p = f.id ? Store.findPlato(f.id) : null;
    const nombre = leerNombre(texto('plato-nombre'));
    if (nombre.error) return no(nombre.error);
    const repetido = (!p || p.nombre !== nombre.valor) && platoRepetido(nombre.valor, f.id);
    if (repetido) return no(repetido);

    // Lo que ya salía sin precio —"pregunta al mesero"— puede seguir así
    const sinPrecio = p && typeof p.precio !== 'number' && !texto('plato-precio').trim();
    const precio = sinPrecio ? {} : leerPrecio(texto('plato-precio'));
    if (precio.error) return no(precio.error);

    const cantidad = f.tocoStock ? leerCantidad(texto('plato-stock')) : {};
    if (cantidad.error) return no('Cuánto hay hoy: ' + cantidad.error.charAt(0).toLowerCase() + cantidad.error.slice(1));

    const lado = deQueLado(f.cat);
    const ficha = { nombre: nombre.valor, estacion: f.estacion };
    if (!sinPrecio) ficha.precio = precio.valor;
    if (lado !== 'bebidas') ficha.acomp = f.acomp;
    if (f.usa) ficha.usa = f.usa;

    let id = f.id, hecho;
    f.guardando = true;
    apagarFicha('plato-form', true);
    if (!p) {
        /* El mismo identificador en todos los intentos de esta ficha: si la
           respuesta se perdió y se vuelve a guardar, no salen dos platos. */
        id = f.ids[lado] = f.ids[lado] || Store.nuevoIdPlato(f.cat);
        hecho = await Store.crearPlato(id, { cat: f.cat, ...ficha });
    } else {
        const era = { nombre: p.nombre, precio: p.precio, estacion: p.estacion, usa: p.usa || p.id,
                      acomp: marcados(Servicio.guarnicionDe(p.id), p.menestras) };
        // Sin proteína compartida, es su propio producto
        if (!p.elegir) ficha.usa = f.usa || p.id;
        const cambios = {};
        Object.keys(ficha).forEach(k => {
            if (JSON.stringify(ficha[k]) !== JSON.stringify(era[k])) cambios[k] = ficha[k];
        });
        const otraCat = f.cat !== Servicio.categoriaDe(id).id ? f.cat : '';
        hecho = Object.keys(cambios).length || otraCat ? await Store.cambiarPlato(id, cambios, otraCat) : { ok: true };
    }
    f.guardando = false;
    if (fichaPlato !== f) return;
    apagarFicha('plato-form', false);
    if (!hecho.ok) return no(porQueNo(hecho.motivo));

    let ruta = '';
    if (f.tocoStock) {
        const producto = Servicio.productoDe(id);
        ruta = 'menu/stock/' + producto;
        Store.setStock(producto, cantidad.valor);
    }
    cerrarFichaPlato();
    avisarPlato(id, p ? 'Guardado.' : 'Ya está en el menú. Sale en las demás pantallas en unos segundos.', false, ruta);
    const fila = document.querySelector(`[data-carta="${id}"]`);
    if (fila) fila.scrollIntoView({ block: 'center' });
}

async function activarPlato(id, boton) {
    const p = Store.findPlato(id);
    if (!p) return;
    const apagar = !p.inactivo;
    boton.disabled = true;
    boton.textContent = 'Guardando…';
    const r = await Store.cambiarPlato(id, { inactivo: apagar });
    renderEditorMenu();
    renderStock();

    const enMixtos = MENU.some(c => c.platos.some(x => x.elegir && x.elegir.entre.includes(id)));
    pintado.delete(document.getElementById('platos-lista'));       // aunque diga lo mismo: el botón quedó apagado
    avisarPlato(id, !r.ok ? 'No se guardó. ' + porQueNo(r.motivo)
        : apagar ? `Ya no sale para pedidos nuevos${enMixtos ? ', tampoco como carne de los mixtos' : ''}. Lo que ya se pidió sigue igual.`
        : 'Vuelve a estar en el menú.', !r.ok);
}

function conectarCarta() {
    const alTocar = (id, f) => document.getElementById(id).addEventListener('click', f);
    const alEnter = (id, f) => document.getElementById(id).addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
        e.preventDefault();
        f();
    });

    alTocar('btn-nueva-mesa', () => abrirFichaMesa(0));
    alTocar('mesas-lista', e => {
        const b = e.target.closest('[data-mesa]');
        if (b && !(fichaMesa && fichaMesa.guardando)) abrirFichaMesa(Number(b.dataset.mesa));
    });
    alTocar('mesa-form', e => {
        if (e.target.closest('[data-mesa-guardar]')) return guardarFichaMesa();
        if (e.target.closest('[data-mesa-cerrar]')) return cerrarFichaMesa();
        const activa = e.target.closest('[data-mesa-activa]');
        if (activa) guardarFichaMesa(!!activa.dataset.mesaActiva);
    });
    alEnter('mesa-form', () => guardarFichaMesa());

    alTocar('btn-nuevo-plato', () => { if (!(fichaPlato && fichaPlato.guardando)) abrirFichaPlato(''); });
    alTocar('platos-lista', e => {
        const editar = e.target.closest('[data-plato-editar]');
        if (editar && !(fichaPlato && fichaPlato.guardando)) return abrirFichaPlato(editar.dataset.platoEditar);
        const activo = e.target.closest('[data-plato-activo]');
        if (activo) activarPlato(activo.dataset.platoActivo, activo);
    });
    alTocar('plato-form', e => {
        if (e.target.closest('[data-plato-guardar]')) return guardarFichaPlato();
        if (e.target.closest('[data-plato-cerrar]')) {
            const { desde } = fichaPlato;
            cerrarFichaPlato();
            window.scrollTo(0, desde);          // de vuelta a lo que se estaba mirando
            return;
        }
        const quien = e.target.closest('[data-quien]');
        if (quien) { fichaPlato.estacion = quien.dataset.quien; return pintarFichaPlato(); }
        const acomp = e.target.closest('[data-acomp]');
        if (acomp) {
            const k = acomp.dataset.acomp;
            fichaPlato.acomp = { ...fichaPlato.acomp, [k]: !fichaPlato.acomp[k] };
            fichaPlato.tocoAcomp = true;
            pintarFichaPlato();
        }
    });
    alEnter('plato-form', () => guardarFichaPlato());

    document.getElementById('plato-form').addEventListener('change', e => {
        if (e.target.id === 'plato-usa') { fichaPlato.usa = e.target.value; pintarFichaPlato(); }
        if (e.target.id === 'plato-cat') {
            const cat = MENU.find(c => c.id === e.target.value);
            fichaPlato.cat = cat.id;
            fichaPlato.estacion = cat.estacion;
            // Con qué viene se toma de la categoría, si nadie lo marcó a mano
            if (!fichaPlato.tocoAcomp) fichaPlato.acomp = marcados(cat.guarnicion || []);
            pintarFichaPlato();
        }
    });
    document.getElementById('plato-form').addEventListener('input', e => {
        if (e.target.id === 'plato-stock') fichaPlato.tocoStock = true;
    });
}

function exportarArchivo() {
    const contenido = Store.exportarMenuData();
    const blob = new Blob([contenido], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'menu-data.js';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/* ============================================================
   NÚMEROS
   ============================================================ */

function renderNumeros() {
    const s = statsParaMostrar();
    const pedidos = pedidosParaMostrar();

    /* El ticket se mide por mesa, no por tanda: una mesa que pidió tres
       veces es un cliente que gastó una vez, no tres clientes chicos.
       Medirlo por tanda hacía parecer que el ticket bajaba justo cuando
       la gente pedía más. */
    const mesas = new Set(pedidos.map(p => p.sesion).filter(Boolean)).size;
    const porMesa = mesas ? s.ingresos / mesas : s.ticketPromedio;

    document.getElementById('kpi-grid').innerHTML = `
        <div class="kpi"><span class="kpi-valor">${mesas || s.totalPedidos}</span>
             <span class="kpi-label">${mesas ? 'Mesas atendidas' : 'Pedidos'}</span></div>
        <div class="kpi"><span class="kpi-valor">${dinero(s.ingresos)}</span><span class="kpi-label">Vendido</span></div>
        <div class="kpi"><span class="kpi-valor">${dinero(porMesa)}</span>
             <span class="kpi-label">${mesas ? 'Ticket por mesa' : 'Ticket promedio'}</span></div>
        <div class="kpi"><span class="kpi-valor">${s.totalPedidos}</span><span class="kpi-label">Tandas</span></div>`;

    // La joya del panel: platos con mucho interés y pocas ventas
    const oportunidades = s.ranking
        .filter(p => p.vistas >= 3 && p.vendidos === 0)
        .slice(0, 5);

    document.getElementById('bloque-oportunidad').innerHTML = oportunidades.length ? `
        <h2><i class="fas fa-lightbulb"></i> Dinero que se te está escapando</h2>
        <p class="ayuda">Estos platos los está mirando bastante gente pero nadie los pide. Casi siempre es porque les falta una buena foto o el precio no convence.</p>
        <ul class="oportunidad-lista">
            ${oportunidades.map(p => `
                <li>
                    <span class="op-nombre">${escapar(p.nombre)}</span>
                    <span class="op-dato">${p.vistas} miradas · 0 pedidos</span>
                </li>`).join('')}
        </ul>` : `
        <h2><i class="fas fa-lightbulb"></i> Dinero que se te está escapando</h2>
        <p class="vacio">Todavía no hay suficientes datos. Cuando los clientes usen el menú, aquí te vamos a mostrar qué platos miran pero no piden.</p>`;

    document.querySelector('#tabla-platos tbody').innerHTML = s.ranking.map(p => `
        <tr>
            <td>${escapar(p.nombre)}<small>${escapar(p.categoria)}</small></td>
            <td>${p.vistas}</td>
            <td><strong>${p.vendidos}</strong></td>
            <td>${dinero(p.ingreso)}</td>
        </tr>`).join('');
}

/* ============================================================
   DATOS DEL LOCAL
   ============================================================ */

const CAMPOS_LOCAL = [
    { k: 'nombre',    label: 'Nombre del restaurante' },
    { k: 'lema',      label: 'Frase corta (debajo del nombre)' },
    { k: 'frase',     label: 'Mensaje de espera' },
    { k: 'horario',   label: 'Horario de atención' },
    { k: 'direccion', label: 'Dirección' },
    { k: 'telefono',  label: 'Teléfono' },
    { k: 'whatsapp',  label: 'WhatsApp para pedidos', ayuda: 'Solo números con código de país. Ej: 593991234567. Déjalo vacío si no lo quieres.' },
    { k: 'tiempoPromedio', label: 'Minutos que demora un plato', tipo: 'number', ayuda: 'Se usa para el aviso de "tu pedido va en camino".' }
];

function renderFormLocal() {
    const c = Store.getConfig();
    document.getElementById('form-local').innerHTML = CAMPOS_LOCAL.map(f => `
        <label class="campo-panel">
            <span>${escapar(f.label)}</span>
            <input type="${f.tipo || 'text'}" id="cfg-${f.k}" value="${escapar(c[f.k])}">
            ${f.ayuda ? `<em>${f.ayuda}</em>` : ''}
        </label>`).join('');
}

function guardarLocal() {
    const patch = {};
    CAMPOS_LOCAL.forEach(f => {
        const el = document.getElementById('cfg-' + f.k);
        patch[f.k] = f.tipo === 'number' ? Number(el.value) || 0 : el.value.trim();
    });
    Store.saveConfig(patch);
    cfgPanel = Store.getConfig();
    renderCabecera();
    avisar('Datos guardados');
}

/* ============================================================
   UTILIDADES
   ============================================================ */

function avisar(texto) {
    const el = document.getElementById('aviso-guardado');
    if (!el) return;
    el.textContent = '✓ ' + texto;
    clearTimeout(avisar._t);
    avisar._t = setTimeout(() => el.textContent = '', 2200);
}

function renderCabecera() {
    document.getElementById('panel-titulo').textContent = cfgPanel.nombre;
    document.getElementById('panel-fecha').textContent =
        new Date().toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** El texto de ayuda cambia según haya nube o no, para no confundir al dueño. */
function ajustarTextosSegunNube() {
    const ayuda = document.getElementById('ayuda-menu');
    const bloque = document.getElementById('bloque-exportar');
    if (!ayuda) return;

    if (Nube.activo) {
        ayuda.innerHTML = 'Toca <strong>Agotado</strong> y el plato desaparece del menú de ' +
            '<strong>todos los celulares</strong> en menos de un minuto. Lo mismo al cambiar un precio. ' +
            'No hay que hacer nada más.';
        if (bloque) bloque.hidden = true;
    } else {
        ayuda.innerHTML = 'Toca <strong>Agotado</strong> para sacar un plato del menú, o edita ' +
            'el precio y el nombre. Ojo: estos cambios <strong>solo se ven en este aparato</strong>. ' +
            'Para que los vean tus clientes, descarga el archivo de abajo y súbelo al sitio.';
        if (bloque) bloque.hidden = false;
    }
}

function renderTodo() {
    cfgPanel = Store.getConfig();
    ajustarTextosSegunNube();
    renderCabecera();
    renderResumenDia();
    renderPedidos();
    renderStock();
    renderEditorMenu();
    renderCarta();
    renderNumeros();
    renderContabilidad();
    renderFiados();
    renderGastos();
    renderFormLocal();
}

/* ============================================================
   ARRANQUE
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
    conectarTabs();
    conectarEditor();
    conectarStock();
    conectarCarta();
    conectarContabilidad();
    conectarFiados();
    conectarGastos();
    conectarAnularPedidos();
    conectarEnlaces();

    // Con nube se entra con correo y clave; sin nube, solo con la clave
    if (Nube.activo) {
        document.getElementById('correo-input').hidden = false;
        document.getElementById('estado-nube').hidden = false;
    }

    document.getElementById('pin-btn').addEventListener('click', intentarEntrar);
    document.getElementById('pin-input').addEventListener('keydown', e => {
        if (e.key === 'Enter') intentarEntrar();
    });

    document.getElementById('btn-exportar').addEventListener('click', exportarArchivo);
    document.getElementById('btn-guardar-local').addEventListener('click', guardarLocal);

    document.getElementById('btn-reset').addEventListener('click', () => {
        if (confirm('¿Deshacer todos los cambios de precios, nombres, acompañantes y agotados? ' +
                    'Cada plato vuelve a como estaba al crearlo.\n\n' +
                    'Las mesas, los platos que agregaste y los que desactivaste se quedan como están.')) {
            Store.resetOverrides();
            renderTodo();
        }
    });

    document.getElementById('btn-limpiar-pedidos').addEventListener('click', () => {
        /* Con el sistema de comandas andando esto borra el servicio del
           LOCAL ENTERO, no la copia de este celular. Sirve para dejar
           limpio después de un ensayo. Por eso hay que escribir la
           palabra: un toque de más en hora pico le borraría la noche a
           la cocina. */
        if (hayServicio()) {
            const abiertas = Object.values(Servicio.getSesiones()).filter(s => s.abierta).length;

            const aviso =
                'Esto borra TODO el servicio del local: las comandas, las mesas\n' +
                'abiertas y los cobros. En todos los celulares, no solo en este.\n\n' +
                (abiertas ? `⚠ AHORA MISMO HAY ${abiertas} MESA(S) ABIERTA(S).\n\n` : '') +
                'El menú, los precios y las bebidas guardadas no se tocan.\n\n' +
                'Escribe BORRAR para confirmar:';

            if ((prompt(aviso) || '').trim().toUpperCase() !== 'BORRAR') return;

            /* Tarda unos segundos: primero se apunta la noche y después se
               borra. Sin decir nada, la pantalla parecía no haber hecho
               caso y se volvía a tocar el botón encima. */
            const boton = document.getElementById('btn-limpiar-pedidos');
            boton.disabled = true;
            boton.textContent = 'Vaciando…';

            Servicio.vaciarTodo().then(ok => {
                renderTodo();
                if (ok) { avisar('Servicio vaciado'); return; }

                /* Si no salió, NO se borró nada: ni en la nube ni aquí.
                   Decir "se vació aquí" era mentira — las comandas
                   volvían a los pocos segundos. Y va en una ventana que
                   hay que cerrar, no en el aviso de dos segundos con su
                   ✓ verde, que es justo lo que no puede parecer. */
                alert('No se borró nada.\n\n' +
                      ((Nube.fallo && Nube.fallo()) || 'La nube no respondió.') +
                      '\n\nRevisa la señal y vuelve a intentarlo. Reintentar no ' +
                      'cuenta nada dos veces en la contabilidad.');
            }).finally(() => {
                boton.disabled = false;
                boton.textContent = 'Vaciar el servicio';
            });
            return;
        }

        if (confirm('¿Borrar el historial de pedidos? Los números también se reinician.')) {
            Store.borrarPedidos();
            renderTodo();
        }
    });

    // Cambiar el estado de un pedido con un toque
    document.getElementById('lista-pedidos').addEventListener('click', e => {
        const btn = e.target.closest('[data-estado]');
        if (!btn) return;
        const id = Number(btn.dataset.estado);
        const pedido = pedidosParaMostrar().find(p => p.id === id);
        if (!pedido) return;

        const nuevo = (ESTADOS[pedido.estado] || ESTADOS.nuevo).siguiente;
        Store.setEstadoPedido(id, nuevo);

        // Si el pedido vino de otro celular, el estado se guarda en la nube
        // para que cualquier aparato del local lo vea igual.
        if (Nube.activo && pedido.llaveNube) {
            pedidosNube[pedido.llaveNube] = Object.assign({}, pedido, { estado: nuevo });
            Nube.guardar(`pedidos/${pedido.llaveNube}/estado`, nuevo);
        }
        renderPedidos();
    });

    document.getElementById('btn-salir').addEventListener('click', cerrarSesion);

    if (sesionValida()) abrirPanel();
    else document.getElementById('pin-input').focus();
});
