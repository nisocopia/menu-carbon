/**
 * PROBAR.JS  —  Comprobaciones antes de subir
 *
 *     node scripts/probar.js
 *
 * No hay que instalar nada: usa el Node que ya tienes para generar la
 * clave del panel.
 *
 * Revisa las cosas que, si se rompen, NO se notan mirando la pantalla y
 * se descubren en hora pico con seis mesas esperando:
 *
 *   - que el menu-data.js que genera el panel no pierda ningún campo
 *   - que la cuenta de una mesa junte todas sus sesiones
 *   - que un pedido del comensal no se pueda confirmar dos veces
 *   - que cada pantalla escriba en la nube solo su campo
 *   - que cada cuenta llegue solo hasta donde le toca
 *
 * Si termina diciendo "Todo bien", se puede subir.
 */

const fs   = require('fs');
const vm   = require('vm');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const fuente = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const existe = f => fs.existsSync(path.join(RAIZ, f));

let fallos = 0;
function comprobar(titulo, real, esperado) {
    const ok = JSON.stringify(real) === JSON.stringify(esperado);
    if (!ok) fallos++;
    console.log((ok ? 'OK    ' : 'FALLA ') + titulo +
        (ok ? '' : `\n         esperaba ${JSON.stringify(esperado)}  y salió ${JSON.stringify(real)}`));
}

/* ============================================================
   PARTE 1 — EL ARCHIVO QUE GENERA EL PANEL

   El botón "Descargar menu-data.js" escribe el archivo que se sube al
   sitio. Si se le olvida un campo, el menú del comensal sigue viéndose
   bien y el sistema de comandas se muere en silencio. Por eso se
   compara campo por campo contra el original.
   ============================================================ */

function probarExportacion() {
    console.log('\n--- El menu-data.js que descarga el gerente ---');

    const guardado = {};
    const ctx = vm.createContext({
        console, Date,
        localStorage: {
            getItem: k => (k in guardado ? guardado[k] : null),
            setItem: (k, v) => { guardado[k] = String(v); },
            removeItem: k => { delete guardado[k]; }
        }
    });
    ['js/menu-data.js', 'js/store.js'].forEach(f => vm.runInContext(fuente(f), ctx));

    const salida = vm.runInContext('Store.exportarMenuData()', ctx);

    // ¿Es JavaScript válido? Se ejecuta en un contexto limpio.
    const ctx2 = vm.createContext({ console });
    try {
        vm.runInContext(salida, ctx2);
        comprobar('el archivo generado se ejecuta sin errores', true, true);
    } catch (e) {
        comprobar('el archivo generado se ejecuta sin errores', e.message, true);
        return;
    }

    // Sin cualquiera de estos, el sistema de comandas no vuelve a arrancar
    ['RESTAURANTE', 'EQUIPO', 'FIREBASE', 'GUARNICIONES', 'MENU'].forEach(n =>
        comprobar('lleva ' + n, vm.runInContext(`typeof ${n} !== 'undefined'`, ctx2), true));

    /* Sin las clases de menestra nada se rompe: los pedidos salen sin
       preguntar de qué es, que es justo lo que no se nota hasta que la
       cocina sirve frejol a quien pidió lenteja. */
    const clases = c => vm.runInContext(
        `typeof MENESTRAS !== 'undefined' ? JSON.stringify(MENESTRAS) : null`, c);
    comprobar('lleva las clases de menestra tal cual', clases(ctx2), clases(ctx));

    const viejo = { R: vm.runInContext('Store.getConfig()', ctx), M: vm.runInContext('MENU', ctx) };
    const nuevo = { R: vm.runInContext('RESTAURANTE', ctx2),      M: vm.runInContext('MENU', ctx2) };

    const perdidos = [];
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    Object.keys(viejo.R).forEach(k => {
        if (!igual(viejo.R[k], nuevo.R[k])) perdidos.push('RESTAURANTE.' + k);
    });

    let platos = 0;
    viejo.M.forEach((cat, i) => {
        const cat2 = nuevo.M[i];
        if (!cat2) { perdidos.push('categoría ' + cat.id); return; }
        Object.keys(cat).forEach(k => {
            if (k !== 'platos' && !igual(cat[k], cat2[k])) perdidos.push(`${cat.id}.${k}`);
        });
        cat.platos.forEach((p, j) => {
            platos++;
            const p2 = (cat2.platos || [])[j];
            if (!p2) { perdidos.push('plato ' + p.id); return; }
            Object.keys(p).forEach(k => {
                if (!igual(p[k], p2[k])) perdidos.push(`${cat.id}/${p.id}.${k}`);
            });
        });
    });

    comprobar(`no se pierde ningún campo (${platos} platos comparados)`, perdidos, []);
}

/* ============================================================
   PARTE 2 — LA LÓGICA DEL SERVICIO

   Se levantan varios "celulares", cada uno con su propio almacén y su
   propia cuenta, hablando contra una misma nube de mentira.
   ============================================================ */

let nube;
let generacion = 0;

/* Cada nube es una nube NUEVA, con su numero.
   Los celulares de una prueba anterior siguen vivos, con sus colas
   vaciandose por temporizador — y escribian en la nube de la prueba
   siguiente. Salian tres pedidos donde se habia mandado uno, y la
   contabilidad parecia contar tres veces algo que contaba bien. */
const nubeLimpia = () => {
    nube = { entrantes: {}, reclamados: new Set(), prohibido: null, caida: false,
             datos: {}, gen: ++generacion };
};

/* La nube de mentira ahora GUARDA de verdad.
   Antes su `leer` devolvia "no se pudo" para todo, asi que cualquier
   codigo que primero pregunta y despues escribe —cerrar el dia antes de
   vaciar, por ejemplo— se comportaba como si no hubiera internet. Las
   pruebas pasaban sin probar nada. */
function ponerEnNube(rama, valor) {
    const partes = String(rama).split('/').filter(Boolean);
    const hoja = partes.pop();
    let nodo = nube.datos;
    partes.forEach(p => { if (!nodo[p] || typeof nodo[p] !== 'object') nodo[p] = {}; nodo = nodo[p]; });
    if (valor === null) delete nodo[hoja];
    else nodo[hoja] = conHoraDelServidor(JSON.parse(JSON.stringify(valor)));
}

/* La hora que pone el servidor ({ '.sv': 'timestamp' }) la resuelve la
   nube, esté en el campo que esté. */
function conHoraDelServidor(v) {
    if (v && typeof v === 'object') {
        if (v['.sv'] === 'timestamp') return Date.now();
        Object.keys(v).forEach(k => { v[k] = conHoraDelServidor(v[k]); });
    }
    return v;
}

/* Un retoque cambia SOLO los campos que trae y deja el resto como
   estaba; un campo en null se borra. Antes la mentira guardaba el retoque
   encima de todo lo demás, así que una comanda corregida quedaba en la
   nube reducida a los dos campos del arreglo — y cualquier prueba que
   después la leyera de vuelta miraba una comanda que no existe. */
function retocarEnNube(rama, valor) {
    Object.keys(valor || {}).forEach(k => ponerEnNube(rama + '/' + k, valor[k]));
}

function sacarDeNube(rama) {
    let nodo = nube.datos;
    for (const p of String(rama).split('/').filter(Boolean)) {
        if (!nodo || typeof nodo !== 'object' || !(p in nodo)) return null;
        nodo = nodo[p];
    }
    return JSON.parse(JSON.stringify(nodo));
}

/**
 * @param extra  `{ Date }` para darle al celular un reloj que la prueba
 *        mueve a mano: hay cosas que solo pasan a los 40 segundos.
 */
function celular(rol, extra) {
    const guardado = {};
    const propio = { enviado: [], leidos: [] };
    const miNube = nube.gen;          // el celular pertenece a ESTA nube
    const esMia = () => nube.gen === miNube;

    const SyncFalso = {
        activo: true,
        haySesion: () => true,
        correoSesion: () => rol + '@carbon.local',
        uidSesion: () => 'uid-' + rol,
        rolSesion: () => rol,
        /* Se guarda el aviso para poder devolverle el eco: la nube repite
           a todos —incluido a quien escribió— lo que se acaba de guardar,
           y ahí es donde se rompían los vistos de la cocina. Sin esto las
           pruebas nunca veían la mitad de la conversación. */
        /* Un oyente POR RAMA. Antes era uno solo, y desde que iniciar()
           escucha tambien las llamadas, el segundo pisaba al primero: el
           eco de la nube le llegaba al oyente equivocado y las pruebas
           de la cocina fallaban sin que nada estuviera roto. */
        escuchar: (rama, avisar) => {
            propio.oyentes = propio.oyentes || {};
            propio.oyentes[rama] = avisar;
            return () => {};
        },
        /* Copia y no el mismo objeto: cada celular recibe su propia
           respuesta, y lo que borra uno no desaparece del otro hasta
           que la nube se lo diga. Ahí es donde está la carrera. */
        /* `undefined` es "no se pudo leer" y `null` es "esta vacio": el
           codigo los trata distinto y la mentira tambien tiene que
           hacerlo, o las pruebas de vaciado no prueban nada. */
        leer: async rama => {
            propio.leidos.push(rama);   // para poder comprobar qué NO se pide
            if (rama === 'servicio/entrantes') return JSON.parse(JSON.stringify(nube.entrantes));
            if (nube.caida) return undefined;      // no se pudo leer
            if (nube.vacio) return null;           // esta vacio, que es otra cosa
            return sacarDeNube(rama);
        },
        /* Guardar tambien se cae con la nube. Antes devolvia true pase lo
           que pase, asi que una prueba de "sin conexion" no probaba
           nada: todo lo que no pasara por la cola se daba por enviado. */
        guardar:  async (rama, valor) => {
            if (nube.caida) return false;
            if (nube.prohibido && nube.prohibido(rama, valor, 'PUT')) return false;
            propio.enviado.push({ metodo: 'PUT', rama, valor });
            if (esMia()) ponerEnNube(rama, valor);
            return true;
        },
        /* Un retoque se aplica como en Firebase: solo los campos que trae. */
        parchear: async (rama, valor) => {
            if (nube.caida) return false;
            propio.enviado.push({ metodo: 'PATCH', rama, valor });
            if (esMia()) retocarEnNube(rama, valor);
            return true;
        },

        /* Varias ramas de una sola vez, o ninguna. La mentira imita LA
           REGLA de verdad del cerrojo: solo se puede poner si no hay
           otro puesto, y uno de mas de media hora ya no cuenta. Sin
           esto la prueba no probaria nada: escribiria siempre. */
        todoONada: async rutas => {
            propio.golpes = (propio.golpes || 0) + 1;   // cuántas peticiones salieron
            if (nube.caida) return { ok: false, status: 0 };
            /* Si las reglas rechazan UNA ruta, no entra NINGUNA. Es lo que
               hace Firebase con una escritura de varias ramas, y es lo que
               hace que vaciar no pueda quedarse a medias. */
            if (nube.prohibido && Object.keys(rutas).some(r => nube.prohibido(r, rutas[r], 'PATCH'))) {
                return { ok: false, status: 401 };
            }
            const choca = Object.keys(rutas).some(r => {
                if (String(r).indexOf('servicio/pidiendo/') !== 0) return false;
                const puesto = sacarDeNube(r);
                return !!(puesto && Date.now() - (puesto.cuando || 0) < 30 * 60 * 1000);
            });
            if (choca) return { ok: false, status: 401 };
            Object.keys(rutas).forEach(r => {
                /* La marca de tiempo del servidor la resuelve la nube, no
                   el celular. Aqui se imita: si llega el `.sv`, se cambia
                   por la hora de esta mentira. */
                const v = JSON.parse(JSON.stringify(rutas[r]));
                if (v && v.cuando && v.cuando['.sv'] === 'timestamp') v.cuando = Date.now();

                propio.enviado.push({ metodo: 'PATCH', rama: r, valor: v });
                ponerEnNube(r, v);
                /* La bandeja se lee de su propio sitio en esta mentira,
                   asi que el pedido tiene que aparecer tambien ahi: si no,
                   la prueba nunca veria lo que ve el mesero. */
                const m = String(r).match(/^servicio\/entrantes\/(.+)$/);
                if (m) nube.entrantes[m[1]] = v;
            });
            return { ok: true, status: 200 };
        },
        agregar:  async (rama, valor) => { propio.enviado.push({ metodo: 'POST',  rama, valor }); return true; },
        /* La cola manda por aquí. `nube.prohibido` deja simular que las
           reglas rechazan algo, que es lo que pasa cuando un celular
           tiene encolado lo que anotó con otra cuenta. */
        enviar: async (rama, valor, metodo) => {
            if (nube.prohibido && nube.prohibido(rama, valor, metodo)) return { ok: false, status: 401 };
            // Sin señal: no es que no se pueda, es que no llega. Se reintenta.
            if (nube.caida) return { ok: false, status: 0 };
            propio.enviado.push({ metodo: metodo || 'PUT', rama, valor });
            if (esMia()) (metodo === 'PATCH' ? retocarEnNube : ponerEnNube)(rama, valor);
            return { ok: true, status: 200 };
        },
        /* Lo que de verdad decide quién se queda con un pedido: las
           reglas solo dejan crear el nodo si todavía no existe. */
        reclamar: async rama => {
            if (nube.reclamados.has(rama)) return { ok: false, status: 401 };
            nube.reclamados.add(rama);
            return { ok: true, status: 200 };
        },
        ramaViva: () => true,
        desdeUltimoContacto: () => 0,
        fallo: () => ''
    };

    const ctx = vm.createContext({
        console, Date: (extra && extra.Date) || Date, Math, JSON, Promise,
        crypto: globalThis.crypto, btoa: globalThis.btoa,
        Sync: SyncFalso,
        setInterval: () => 0,
        setTimeout: (f, ms) => setTimeout(f, ms),
        clearTimeout: () => {},
        window: { addEventListener: () => {} },
        localStorage: {
            getItem: k => (k in guardado ? guardado[k] : null),
            setItem: (k, v) => { guardado[k] = String(v); },
            removeItem: k => { delete guardado[k]; }
        }
    });
    ['js/menu-data.js', 'js/store.js', 'js/servicio.js'].forEach(f => vm.runInContext(fuente(f), ctx));

    const corre = expr => vm.runInContext(expr, ctx);

    /**
     * Lo que la nube le grita de vuelta a este celular.
     *
     *   eco('/k1/listos', { i1: 1 }, true)   solo cambió eso  (patch)
     *   eco('/k1', {...}, false)             esto es todo lo que hay (put)
     */
    const eco = (ruta, dato, esRetoque, rama) => {
        const f = propio.oyentes && propio.oyentes[rama || 'servicio/comandas'];
        if (f) f(dato, ruta, esRetoque);
    };

    return { propio, corre, eco, ctx };
}

const respirar = () => new Promise(r => setTimeout(r, 20));

function probarMesaConDosSesiones() {
    console.log('\n--- Dos celulares abren la mesa 3 a la vez ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    corre(`localStorage.setItem('srv_sesiones', JSON.stringify({
        aaa: { id:'aaa', mesa:3, abierta:true, creado:1000, cerrado:null },
        zzz: { id:'zzz', mesa:3, abierta:true, creado:1005, cerrado:null } }));`);

    corre(`localStorage.setItem('srv_comandas', JSON.stringify({
        c1: { id:'c1', sesion:'aaa', mesa:3, tanda:0, creado:2000, estado:'nuevo',
              items:[{uid:'i1',platoId:'p5',nombre:'Pollo Asado',precio:3.5,cantidad:1,estacion:'asador'}] },
        c2: { id:'c2', sesion:'zzz', mesa:3, tanda:0, creado:2100, estado:'nuevo',
              items:[{uid:'i2',platoId:'p1',nombre:'Carne Asada',precio:3.5,cantidad:1,estacion:'asador'}] } }));`);

    comprobar('la cuenta de la mesa suma las dos sesiones', corre('Servicio.cuentaDeMesa(3).total'), 7);
    comprobar('se anota siempre en la sesión más vieja',    corre('Servicio.sesionDeMesa(3).id'), 'aaa');
    comprobar('la mesa reconoce sus dos sesiones',          corre('Servicio.sesionesAbiertasDeMesa(3).length'), 2);

    comprobar('la tanda nueva sigue la serie de la MESA',
        corre(`Servicio.enviarComanda({ mesa:3, items:[{platoId:'r1',nombre:'Arroz',precio:1.5,cantidad:1}] }).codigo`),
        'M3c · 1 Arroz');

    corre(`(() => { const c = Servicio.cuentaDeMesa(3);
        Servicio.registrarPago({ mesa:3, forma:'efectivo',
            lineas: c.items.map(l => ({ platoId:l.platoId, precio:l.precio, cantidad:l.pendiente })) }); })()`);

    comprobar('al pagar se cierran TODAS las sesiones', corre('Servicio.sesionesAbiertasDeMesa(3).length'), 0);
    comprobar('la mesa queda libre',                    corre('Servicio.sesionDeMesa(3)'), null);
}

async function probarDobleConfirmacion() {
    console.log('\n--- Dos celulares confirman el mismo pedido del comensal ---');
    nubeLimpia();
    nube.entrantes = { k1: { mesa: 5, creado: 1000, nota: '',
        items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] } };

    const A = celular('mesero');
    const B = celular('gerente');
    A.corre('Servicio.iniciar(() => {})');
    B.corre('Servicio.iniciar(() => {})');
    await respirar();

    comprobar('los dos ven el pedido en la bandeja',
        [A.corre('Servicio.getEntrantes().length'), B.corre('Servicio.getEntrantes().length')], [1, 1]);

    const rA = await A.corre(`Servicio.confirmarEntrante('k1')`);
    const rB = await B.corre(`Servicio.confirmarEntrante('k1')`);

    comprobar('el primero crea la comanda',       !!(rA && rA.codigo), true);
    comprobar('al segundo le rebota, no duplica', !!(rB && rB.ocupado), true);
    comprobar('existe UNA sola comanda en total',
        [A.corre('Object.keys(Servicio.getComandas()).length'),
         B.corre('Object.keys(Servicio.getComandas()).length')], [1, 0]);
    comprobar('el pedido salió de las dos bandejas',
        [A.corre('Servicio.getEntrantes().length'), B.corre('Servicio.getEntrantes().length')], [0, 0]);

    console.log('\n--- Un celular toca Confirmar dos veces (la nube va lenta) ---');
    nubeLimpia();
    nube.entrantes = { k9: { mesa: 2, creado: 1000, nota: '',
        items: [{ platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] } };

    const C = celular('mesero');
    C.corre('Servicio.iniciar(() => {})');
    await respirar();
    await C.corre(`Servicio.confirmarEntrante('k9')`);

    // La nube todavía no borró nada y vuelve a mandar el mismo pedido
    C.corre('Servicio.iniciar(() => {})');
    await respirar();

    comprobar('confirmado, ya no reaparece en la bandeja', C.corre('Servicio.getEntrantes().length'), 0);
    comprobar('el segundo toque no hace nada', await C.corre(`Servicio.confirmarEntrante('k9')`), null);
    comprobar('sigue habiendo una sola comanda', C.corre('Object.keys(Servicio.getComandas()).length'), 1);
}

async function probarEscrituras() {
    console.log('\n--- Lo que cada pantalla manda a la nube ---');
    nubeLimpia();
    const A = celular('mesero');
    A.corre(`Servicio.enviarComanda({ mesa:7, items:[{platoId:'p1',nombre:'Carne Asada',precio:3.5,cantidad:2}] })`);
    await respirar();

    const id = A.corre('Object.keys(Servicio.getComandas())[0]');
    comprobar('crear la comanda va como PUT del objeto entero',
        A.propio.enviado.filter(e => e.rama.indexOf('servicio/comandas') === 0).map(e => e.metodo), ['PUT']);

    /* Se mira lo que va A LA COMANDA, que es donde cada cuenta tiene
       permiso sobre su campo y nada más. */
    const aLaComanda = () => A.propio.enviado.filter(e => e.rama.indexOf('servicio/comandas') === 0);

    const soloEsto = (accion, campos) => {
        A.propio.enviado.length = 0;
        A.corre(accion);
        return respirar().then(() => comprobar(
            accion.replace(/Servicio\.|\(.*/g, '') + ' manda solo ' + campos.join(' + '),
            aLaComanda().map(e => [e.metodo, Object.keys(e.valor).sort()]),
            [['PATCH', campos]]));
    };

    await soloEsto(`Servicio.marcarSacado('${id}', true)`, ['sacado']);
    comprobar('y nada más, a ninguna otra rama', A.propio.enviado.length, 1);
    await soloEsto(`Servicio.marcarEntregado('${id}')`,    ['entregado', 'estado']);
    comprobar('y nada más, a ninguna otra rama', A.propio.enviado.length, 1);
    await soloEsto(`Servicio.anularComanda('${id}', '')`,  ['anulado', 'estado', 'motivo']);

    /* Anular lo único que tenía la mesa la deja sin nada que cobrar, así
       que además se cierra su cuenta: eso va a las sesiones, donde quien
       toma pedidos ya tiene permiso, y no toca ningún campo de la comanda. */
    comprobar('y al quedar la mesa sin nada, cierra su cuenta',
        A.propio.enviado.filter(e => e.rama.indexOf('servicio/comandas') !== 0)
            .map(e => [e.metodo, e.rama.split('/').slice(0, 2).join('/'), e.valor.abierta]),
        [['PUT', 'servicio/sesiones', false]]);
}

/* ============================================================
   LO QUE LA NUBE RECHAZA NO PUEDE TRABAR LA COLA

   Pasó de verdad: el celular tomó pedidos en comanda.html con la cuenta
   de la cocina, y esa cola vive en el navegador, no en la pantalla. Al
   abrir parrilla.html —mismo navegador, misma cola— la nube rechazaba
   esos pedidos una y otra vez. Como iban primeros, tapaban todo lo que
   venía detrás y la pantalla se quedaba en rojo para siempre.
   ============================================================ */

async function probarColaTrabada() {
    console.log('\n--- Algo que la nube rechaza, encolado antes que lo bueno ---');
    nubeLimpia();

    // Se rechaza lo que se refiera a esta comanda concreta
    nube.prohibido = rama => rama.indexOf('servicio/comandas/veneno') === 0;

    const A = celular('parrilla');
    A.corre(`localStorage.setItem('srv_cola', JSON.stringify([
        { rama:'servicio/comandas/veneno', valor:{ id:'veneno' }, metodo:'PUT', intentos:0 },
        { rama:'servicio/comandas/bueno',  valor:{ sacado:true }, metodo:'PATCH', intentos:0 }
    ]))`);

    A.corre('Servicio.vaciarCola()');
    await respirar();

    comprobar('la cola queda vacía, no trabada',      A.corre('Servicio.pendientes()'), 0);
    comprobar('lo bueno de atrás sí salió',
        A.propio.enviado.map(e => e.rama), ['servicio/comandas/bueno']);
    comprobar('lo rechazado se aparta, no se pierde',  A.corre('Servicio.apartadas()'), 1);
    comprobar('la pantalla puede volver a decir verde', A.corre('Servicio.hayLinea()'), true);

    // Y se puede resolver desde el celular
    A.corre('Servicio.descartarApartado()');
    comprobar('descartarlo lo deja en cero', A.corre('Servicio.apartadas()'), 0);

    // Sin permiso de por medio, un fallo de red SIGUE reintentándose
    nubeLimpia();
    nube.prohibido = () => false;
    const B = celular('mesero');
    B.corre(`localStorage.setItem('srv_cola', JSON.stringify([
        { rama:'servicio/comandas/x1', valor:{ id:'x1' }, metodo:'PUT', intentos:0 } ]))`);
    nube.prohibido = null;
    B.corre('Servicio.vaciarCola()');
    await respirar();
    comprobar('lo que sí puede salir, sale', B.corre('Servicio.pendientes()'), 0);
}

function probarPermisos() {
    console.log('\n--- Quién puede qué ---');
    nubeLimpia();
    const esperado = {
        gerente:  ['todo',   'todo', 'todo', 'ver'],
        mesero:   ['todo',   'ver',  'ver',  'ver'],
        cocina:   ['no',     'todo', 'ver',  'ver'],
        parrilla: ['anotar', 'ver',  'todo', 'ver'],  // anota pedidos, pero no cobra
        // El que sirve entra a la suya y a ninguna otra: lleva las manos
        // ocupadas y el pedido no es suyo.
        servir:   ['no',     'no',   'no',   'ver'],
        intruso:  ['no',     'no',   'no',   'no' ]   // una cuenta que no está en EQUIPO
    };
    Object.keys(esperado).forEach(rol => {
        const { corre } = celular(rol);
        comprobar(`${rol}: comanda / cocina / parrilla / servir`,
            corre(`[Servicio.permisoEn('comanda'), Servicio.permisoEn('cocina'),
                    Servicio.permisoEn('asador'), Servicio.permisoEn('servir')]`),
            esperado[rol]);
    });

    const A = celular('parrilla');
    comprobar('el asador puede anotar pero no cobrar',
        A.corre('[Servicio.puedeAnotar(), Servicio.puedeCobrar()]'), [true, false]);

    const B = celular('cocina');
    comprobar('la cocina no anota ni cobra',
        B.corre('[Servicio.puedeAnotar(), Servicio.puedeCobrar()]'), [false, false]);
}

/* ============================================================
   PEDIDOS PARA LLEVAR CON NOMBRE
   ============================================================ */

function probarParaLlevar() {
    console.log('\n--- Pedidos para llevar ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const c1 = corre(`Servicio.enviarComanda({ mesa: 0, nombre: 'Carlos',
        items: [{ platoId:'p5', nombre:'Pollo Asado', precio:3.5, cantidad:2, llevar:true }] })`);
    const c2 = corre(`Servicio.enviarComanda({ mesa: 0, nombre: 'Luis',
        items: [{ platoId:'p1', nombre:'Carne Asada', precio:3.5, cantidad:1, llevar:true }] })`);

    comprobar('cada nombre abre su propia cuenta', c1.sesion !== c2.sesion, true);
    comprobar('los dos siguen abiertos y con su nombre',
        corre(`Servicio.llevarAbiertos().map(s => s.nombre)`), ['Carlos', 'Luis']);

    // Antes todos caían en la misma cuenta: la de Carlos traía lo de Luis
    comprobar('la cuenta de Carlos NO incluye lo de Luis',
        corre(`Servicio.cuentaDe({ sesion: '${c1.sesion}' }).total`), 7.5);   // 2 pollos + 2 tarrinas

    comprobar('la segunda tanda de Carlos va a su cuenta',
        corre(`Servicio.enviarComanda({ mesa: 0, nombre: 'carlos',
            items: [{ platoId:'b3', nombre:'Cola personal', precio:0.5, cantidad:1 }] }).sesion`),
        c1.sesion);

    comprobar('y su código sigue la serie', corre(`Servicio.tandasDe({ sesion: '${c1.sesion}' })[1].codigo`),
        'LLb · 1 Cola personal');

    comprobar('el nombre viaja en la comanda, no solo en la sesión', c1.nombre, 'Carlos');

    // Cobrar uno no toca al otro
    corre(`(() => { const c = Servicio.cuentaDe({ sesion: '${c1.sesion}' });
        Servicio.registrarPago({ sesion: '${c1.sesion}', forma:'efectivo',
            lineas: c.items.map(l => ({ platoId:l.platoId, precio:l.precio, cantidad:l.pendiente })) }); })()`);

    comprobar('cobrar a Carlos deja a Luis abierto',
        corre(`Servicio.llevarAbiertos().map(s => s.nombre)`), ['Luis']);
}

/* ============================================================
   LA TARRINA
   ============================================================ */

function probarTarrina() {
    console.log('\n--- La tarrina se pone sola ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const total = its => corre(`(() => {
        const it = ${JSON.stringify(its)};
        Servicio.ajustarTarrinas(it);
        return [it.reduce((s,x) => s + x.precio*x.cantidad, 0), Servicio.tarrinasDe(it)];
    })()`);

    comprobar('2 pollos para llevar: 2 tarrinas',
        total([{ platoId: 'p5', nombre: 'Pollo', precio: 3.5, cantidad: 2, llevar: true }]), [7.5, 2]);

    comprobar('en la mesa no se cobra tarrina',
        total([{ platoId: 'p5', nombre: 'Pollo', precio: 3.5, cantidad: 2, llevar: false }]), [7, 0]);

    comprobar('la chuleta no lleva tarrina, aunque se la lleven',
        total([{ platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1, llevar: true }]), [4, 0]);

    comprobar('el junior sí lleva',
        total([{ platoId: 'j1', nombre: 'Junior de Pollo', precio: 2.5, cantidad: 1, llevar: true }]), [2.75, 1]);

    comprobar('una cola para llevar no lleva tarrina',
        total([{ platoId: 'b3', nombre: 'Cola', precio: 0.5, cantidad: 3, llevar: true }]), [1.5, 0]);

    // Recalcular no debe acumular: es el error clásico de sumar en vez de rehacer
    const dosVeces = corre(`(() => {
        const it = [{ platoId:'p5', nombre:'Pollo', precio:3.5, cantidad:1, llevar:true }];
        Servicio.ajustarTarrinas(it); Servicio.ajustarTarrinas(it); Servicio.ajustarTarrinas(it);
        return it.filter(x => x.platoId === 't1').length;
    })()`);
    comprobar('recalcular tres veces deja UNA línea de tarrina', dosVeces, 1);

    // Y la tarrina no le llega a ninguna estación
    comprobar('la tarrina no va a la parrilla ni a la cocina',
        corre(`Servicio.estacionDe('t1')`), 'barra');
}

/* ============================================================
   LOS MINUTOS DE CAMBIO TOTAL Y LA ANULACIÓN
   ============================================================ */

/** Los platos como se leen en pantalla: los iguales, juntos. */
const juntos = (corre, items) => corre(`Servicio.agrupar(${JSON.stringify(items || [])})`);

async function probarEdicion() {
    console.log('\n--- Hasta cuándo se puede tocar una tanda ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const c = corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId:'p5', nombre:'Pollo Asado', precio:3.5, cantidad:1 }] })`);

    comprobar('recién enviada se puede tocar entera', corre(`Servicio.edicionDe(Servicio.getComandas()['${c.id}'])`), 'todo');
    comprobar('y queda cuenta regresiva', corre(`Servicio.graciaRestante(Servicio.getComandas()['${c.id}']) > 175`), true);

    // Se envejece la comanda a mano
    const envejecer = s => corre(`(() => { const t = Servicio.getComandas();
        t['${c.id}'].creado = Date.now() - ${s} * 1000;
        localStorage.setItem('srv_comandas', JSON.stringify(t)); })()`);
    const modo = () => corre(`Servicio.edicionDe(Servicio.getComandas()['${c.id}'])`);

    envejecer(90);
    comprobar('al minuto y medio todavía se puede cambiar todo', modo(), 'todo');
    envejecer(181);
    comprobar('si todavía no salió de este celular, nadie la ha visto: se cambia entera', modo(), 'todo');
    await respirar();
    comprobar('pasados los 3 minutos, solo los acompañantes', modo(), 'acompanantes');

    comprobar('la cola se puede agregar siempre',      corre(`Servicio.editableSiempre('b3')`), true);
    comprobar('el arroz suelto también',               corre(`Servicio.editableSiempre('r1')`), true);
    comprobar('la porción de proteína NO',             corre(`Servicio.editableSiempre('q1')`), false);
    comprobar('el pollo asado NO',                     corre(`Servicio.editableSiempre('p5')`), false);
    comprobar('una bebida de la tienda sí',            corre(`Servicio.editableSiempre('x123')`), true);

    // Anular: se puede hasta que alguien la toque
    comprobar('todavía se puede anular', corre(`Servicio.puedeAnular(Servicio.getComandas()['${c.id}']).ok`), true);

    corre(`Servicio.marcarSacado('${c.id}', true)`);
    comprobar('ya fuera de la parrilla, ni los acompañantes: solo bebidas y porciones', modo(), 'agregados');
    const bloqueada = corre(`Servicio.puedeAnular(Servicio.getComandas()['${c.id}'])`);
    comprobar('si el asador ya la sacó, no se anula', bloqueada.ok, false);
    comprobar('y dice con quién hablar', /asador/i.test(bloqueada.motivo), true);

    corre(`Servicio.marcarSacado('${c.id}', false)`);
    corre(`Servicio.marcarEntregado('${c.id}')`);
    comprobar('si la cocina ya entregó, tampoco',
        corre(`Servicio.puedeAnular(Servicio.getComandas()['${c.id}']).ok`), false);

    // Editar conserva identidad
    nubeLimpia();
    const B = celular('mesero');
    const c2 = B.corre(`Servicio.enviarComanda({ mesa: 6, items: [
        { platoId:'p5', nombre:'Pollo Asado', precio:3.5, cantidad:1 }] })`);
    const editada = B.corre(`Servicio.editarComanda('${c2.id}', [
        { platoId:'p2', nombre:'Chuleta', precio:4, cantidad:2 }])`);

    comprobar('editar conserva el id',      editada.id, c2.id);
    comprobar('editar conserva la tanda',   editada.tanda, c2.tanda);
    comprobar('y rehace el código',         editada.codigo, 'M6 · 2CH');
    comprobar('los platos nuevos traen su estación, cada uno en su fila',
        editada.items.map(i => i.cantidad + ' ' + i.estacion), ['1 asador', '1 asador']);
}

/* ============================================================
   CAMBIO DE MESA
   ============================================================ */

function probarMoverMesa() {
    console.log('\n--- Cambiar de mesa ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    corre(`Servicio.enviarComanda({ mesa: 5, items: [{ platoId:'p5', nombre:'Pollo', precio:3.5, cantidad:2 }] })`);
    corre(`Servicio.enviarComanda({ mesa: 5, items: [{ platoId:'r1', nombre:'Arroz', precio:1.5, cantidad:1 }] })`);

    comprobar('la mesa 5 tiene dos tandas', corre(`Servicio.tandasDe({ mesa: 5 }).length`), 2);

    const ocupada = corre(`(() => { Servicio.enviarComanda({ mesa: 2,
        items: [{ platoId:'p1', nombre:'Carne', precio:3.5, cantidad:1 }] });
        return Servicio.moverMesa(5, 2); })()`);
    comprobar('no deja mover a una mesa ocupada', ocupada.ok, false);
    comprobar('y explica por qué', /ocupada/i.test(ocupada.motivo), true);

    comprobar('mover a una libre funciona', corre(`Servicio.moverMesa(5, 9).ok`), true);
    comprobar('la 5 queda libre',           corre(`Servicio.sesionDeMesa(5)`), null);
    comprobar('la cuenta se fue entera',    corre(`Servicio.cuentaDe({ mesa: 9 }).total`), 8.5);
    // El pollo lleva sigla (PO); el arroz no, y sale con su nombre
    comprobar('los códigos se rehacen',     corre(`Servicio.tandasDe({ mesa: 9 }).map(c => c.codigo)`),
        ['M9 · 2PO', 'M9b · 1 Arroz']);
    comprobar('sin perder ninguna tanda',   corre(`Servicio.tandasDe({ mesa: 9 }).length`), 2);
}

/* ============================================================
   LA COCINA MARCA PLATO POR PLATO
   ============================================================ */

/**
 * Deja en el celular una comanda de la mesa 3 —1 pollo y 4 chuletas—
 * como si hubiera llegado de la nube. Son 15,50 en total.
 */
function sembrarComanda(corre, extra) {
    const comandas = { k1: Object.assign({
        id: 'k1', sesion: 's1', mesa: 3, tanda: 0, creado: Date.now(),
        estado: 'nuevo', sacado: false, codigo: 'M3 · 1PO 4CH',
        items: [
            { uid: 'i1', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 1, precio: 3.5, estacion: 'asador' },
            { uid: 'i2', platoId: 'p2', nombre: 'Chuleta',     cantidad: 4, precio: 4,   estacion: 'asador' }
        ] }, extra || {}) };
    corre(`localStorage.setItem('srv_comandas', ${JSON.stringify(JSON.stringify(comandas))})`);
}

function probarChecklist() {
    console.log('\n--- La cocina marca plato por plato ---');
    nubeLimpia();
    const { corre, propio } = celular('cocina');
    sembrarComanda(corre);

    comprobar('al principio no está listo',   corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), false);

    corre(`Servicio.marcarListo('k1', 'i1', 1)`);
    comprobar('el pollo queda marcado',       corre(`Servicio.listasDe(Servicio.getComandas()['k1'], 'i1')`), 1);
    comprobar('pero la chuleta falta',        corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), false);

    corre(`Servicio.marcarListo('k1', 'i2', 3)`);
    comprobar('3 de 4 chuletas: aún no',      corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), false);

    corre(`Servicio.marcarListo('k1', 'i2', 4)`);
    comprobar('con las 4, ya está todo',      corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), true);

    // Destocar vuelve atrás
    corre(`Servicio.marcarListo('k1', 'i2', 2)`);
    comprobar('destocar vuelve a bloquear',   corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), false);

    comprobar('no se puede marcar más de lo que hay',
        corre(`(() => { Servicio.marcarListo('k1','i2', 99);
                        return Servicio.listasDe(Servicio.getComandas()['k1'],'i2'); })()`), 4);

    comprobar('a la nube solo va la rama listos',
        [...new Set(propio.enviado.map(e => e.rama))], ['servicio/comandas/k1/listos']);
    comprobar('y siempre por PATCH',
        [...new Set(propio.enviado.map(e => e.metodo))], ['PATCH']);
}

/* ============================================================
   AGREGARLE ALGO A UNA TANDA QUE YA ESTÁ EN MARCHA

   Pasados los 3 minutos, el ticket ya lo contaron en la parrilla y en
   la cocina. Meterle una línea encima es hacer crecer un papel que alguien
   tiene en la mano a media faena. Sale como tanda nueva y hace su turno
   al final, como en el cuaderno: primero en entrar, primero en salir.

   El caso de la casa: la mesa 5 pide 4 chuletas, la mesa 4 pide 2
   pollos, y la mesa 5 llama para una chuleta más. Esa chuleta va
   tercera, y va sola.
   ============================================================ */

async function probarAgregarATandaEnMarcha() {
    console.log('\n--- Una chuleta más para la mesa 5, con la parrilla ya trabajando ---');
    const { corre } = pantallaComanda();

    corre(`verMesa(5)`);
    corre(`agregarAlBorrador(Store.findPlato('p2'), 4)`);   // 4 chuletas
    corre(`agregarAlBorrador(Store.findPlato('r1'), 1)`);   // y un arroz
    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    corre(`verMesa(4)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);   // 2 pollos
    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    // Se envejecen las dos: ya pasaron los minutos de cambio total de las dos
    corre(`(() => {
        const t = Servicio.getComandas();
        Object.values(t).forEach(c => { c.creado = Date.now() - (c.mesa === 5 ? 400000 : 300000); });
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);

    const idMesa5 = corre(`Object.values(Servicio.getComandas()).find(c => c.mesa === 5).id`);

    corre(`verMesa(5)`);
    corre(`abrirEdicion('${idMesa5}')`);
    comprobar('la tanda en marcha se abre para agregar, no para rehacer',
        corre(`editandoTanda.modo`), 'acompanantes');
    comprobar('las chuletas salen con candado', corre(`borrador.map(i => i.nombre + ':' + !!i.fijo)`),
        ['Chuleta:true', 'Arroz:false']);

    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);   // la chuleta que llamaron a pedir
    comprobar('y se avisa en la pantalla antes de enviar',
        corre(`vaAparte(borrador[borrador.length - 1])`), true);

    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    const cola = corre(`Servicio.comandasDe('asador')
        .map((c, i) => (i + 1) + '. ' + c.codigo)`);
    comprobar('la parrilla las ve en el orden en que entraron', cola,
        ['1. M5 · 4CH 1 Arroz', '2. M4 · 2PO', '3. M5b · 1CH']);

    const deMesa5 = corre(`Servicio.tandasDe({ mesa: 5 })
        .map(c => c.codigo + ': ' + Servicio.agrupar(c.items).map(i => i.cantidad + ' ' + i.nombre).join(' + '))`);
    comprobar('la tanda de antes se queda como estaba', deMesa5[0], 'M5 · 4CH 1 Arroz: 4 Chuleta + 1 Arroz');
    comprobar('y la nueva lleva solo lo que se agregó', deMesa5[1], 'M5b · 1CH: 1 Chuleta');

    comprobar('las dos se cobran en la misma cuenta',
        corre(`Servicio.cuentaDe({ mesa: 5 }).total`), 21.5);

    /* Un arroz más no se le suma al arroz que la cocina ya tiene contado:
       ese ticket está en la mano de alguien. Hace su propia línea. */
    corre(`abrirEdicion('${idMesa5}')`);
    corre(`agregarAlBorrador(Store.findPlato('r1'), 1)`);
    comprobar('un arroz más no engorda el que ya está cocinándose',
        corre(`borrador.filter(i => i.platoId === 'r1').map(i => i.cantidad)`), [1, 1]);
    comprobar('y también sale como tanda nueva',
        corre(`vaAparte(borrador[borrador.length - 1])`), true);
    corre(`cancelarEdicion()`);

    /* Una bebida no pasa por ninguna pantalla: abrirle una tanda nueva
       solo sería un código más que leer. Se queda donde está. */
    corre(`abrirEdicion('${idMesa5}')`);
    corre(`agregarAlBorrador(Store.findPlato('b3'), 1)`);   // cola personal
    comprobar('una bebida no abre tanda nueva',
        corre(`vaAparte(borrador[borrador.length - 1])`), false);
    await corre.esperando(`enviar()`);

    comprobar('la cola entra en la tanda de siempre',
        corre(`Servicio.tandasDe({ mesa: 5 }).length`), 2);
    comprobar('y se cobra igual',
        corre(`Servicio.cuentaDe({ mesa: 5 }).total`), 22);

    // Abrir una tanda, mirarla y cerrarla no es corregirla
    const antes = corre(`Servicio.getComandas()['${idMesa5}'].editado`);
    corre(`abrirEdicion('${idMesa5}')`);
    await corre.esperando(`enviar()`);
    comprobar('mirar una tanda sin tocarla no la marca como corregida',
        corre(`Servicio.getComandas()['${idMesa5}'].editado`), antes);
}

/* ============================================================
   CADA CAMPO CON SU LLAVE

   En Firebase el permiso no baja del padre a las hijas, pero un campo
   SIN regla propia acaba pidiendo la del padre — y la del padre, en una
   comanda que ya existe, es solo del gerente. Como un envío es todo o
   nada, basta un campo sin llave para tumbar la corrección entera.

   Eso le pasaba al mesero: corregía una bebida, se reenviaba la nota
   sin haberla tocado, y le salía "con esa cuenta no va a salir".

   Aquí se leen las reglas de verdad, campo por campo, y se comprueba
   que quien manda cada uno pueda mandarlo. Los uid salen de EQUIPO en
   menu-data.js, que ya los tiene: no se repiten aquí.
   ============================================================ */

function llavesDeComanda() {
    const campos = JSON.parse(fuente('firebase-rules.json'))
                       .rules.servicio.comandas.$comanda;

    const ctx = vm.createContext({ console });
    vm.runInContext(fuente('js/menu-data.js'), ctx);
    const equipo = vm.runInContext('EQUIPO', ctx);            // uid -> rol
    const uidDe = rol => Object.keys(equipo).find(u => equipo[u] === rol);

    /* `campo` puede venir con su camino ("items/0/menestra"). El permiso
       de un sitio vale para lo que tiene debajo, así que basta con que
       lo dé cualquiera de los pasos. */
    return (campo, rol) => {
        let nodo = campos;
        return campo.split('/').some(paso => {
            nodo = nodo && (nodo[paso] || nodo[Object.keys(nodo).find(k => k[0] === '$')]);
            return !!nodo && String(nodo['.write'] || '').includes(uidDe(rol));
        });
    };
}

/** Qué manda cada pantalla sobre una comanda que YA existe. */
const MANDA = {
    items:     ['mesero', 'parrilla'],              // corregir los platos
    menestra:  ['mesero', 'parrilla'],              // y de qué es su menestra
    cubiertos: ['mesero', 'parrilla'],
    codigo:    ['mesero', 'parrilla'],
    editado:   ['mesero', 'parrilla'],
    parrilla:  ['mesero', 'parrilla'],              // si ocupa puesto en la cola
    edicion:   ['mesero', 'parrilla'],              // cuál fue la última corrección
    'ediciones/x':      ['mesero', 'parrilla'],     // y su apunte
    'items/0':          ['mesero', 'parrilla'],     // lo que no se cocina, en su fila
    'items/0/sin':      ['mesero', 'parrilla'],     // los acompañantes, plato por plato
    'items/0/cambio':   ['mesero', 'parrilla'],
    'items/0/menestra': ['mesero', 'parrilla'],
    'items/0/uid':      ['mesero', 'parrilla'],
    'items/0/llevar':   ['mesero'],                 // al pasar la cuenta a para llevar
    nota:      ['mesero', 'parrilla'],
    mesa:      ['mesero'],                          // cambio de mesa
    nombre:    ['mesero'],                          // al pasar a para llevar
    anulado:   ['mesero', 'parrilla'],
    motivo:    ['mesero', 'parrilla'],
    estado:    ['mesero', 'parrilla', 'cocina'],
    entregado: ['cocina'],
    sacado:    ['parrilla'],
    listos:    ['cocina']
};

function probarLlavesDeCampos() {
    console.log('\n--- Cada campo que se manda tiene su llave ---');
    const puede = llavesDeComanda();

    Object.keys(MANDA).forEach(campo => {
        // El gerente manda en todo, siempre
        const sinLlave = ['gerente'].concat(MANDA[campo]).filter(rol => !puede(campo, rol));
        comprobar(`"${campo}" lo puede mandar quien lo manda`, sinLlave, []);
    });
}

/* ============================================================
   EL MESERO CORRIGE UNA TANDA QUE EL ASADOR YA SACÓ
   ============================================================ */

async function probarCorreccionDelMesero() {
    console.log('\n--- El mesero cambia el jugo por una cola ---');
    nubeLimpia();
    const puede = llavesDeComanda();
    const { corre, propio } = celular('mesero');

    // Una tanda con su bebida, y el asador ya la sacó de la parrilla
    sembrarComanda(corre, { sacado: true });
    corre(`(() => {
        const t = Servicio.getComandas();
        t.k1.items.push({ uid:'i3', platoId:'b1', nombre:'Jugo', cantidad:1, precio:1.5, estacion:'barra' });
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);

    corre(`Servicio.editarComanda('k1', [
        { platoId:'p5', nombre:'Pollo Asado', cantidad:1, precio:3.5 },
        { platoId:'p2', nombre:'Chuleta',     cantidad:4, precio:4   },
        { platoId:'b3', nombre:'Cola 1L',     cantidad:1, precio:2   }
    ])`);
    await respirar();

    comprobar('la corrección sale', propio.enviado.length, 1);

    const mandados = Object.keys((propio.enviado[0] || {}).valor || {});
    comprobar('y no manda ningún campo que no sea suyo',
        mandados.filter(campo => !puede(campo, 'mesero')), []);
    comprobar('la nota no se reenvía sin haberla tocado',
        mandados.includes('nota'), false);

    comprobar('el jugo ya no está',
        corre(`Servicio.getComandas()['k1'].items.some(i => i.nombre === 'Jugo')`), false);
    comprobar('y la cola sí',
        corre(`Servicio.getComandas()['k1'].items.some(i => i.nombre === 'Cola 1L')`), true);
    comprobar('el asador conserva su "ya lo saqué"',
        corre(`Servicio.getComandas()['k1'].sacado`), true);

    // Si de verdad se escribe una nota, esa sí tiene que salir
    corre(`Servicio.editarComanda('k1', Servicio.getComandas()['k1'].items, 'sin cebolla')`);
    await respirar();
    comprobar('pero una nota nueva sí sale',
        Object.keys(propio.enviado[1].valor).includes('nota'), true);
    comprobar('y sigue sin mandar nada ajeno',
        Object.keys(propio.enviado[1].valor).filter(c => !puede(c, 'mesero')), []);
}

/* ============================================================
   EL ECO DE LA NUBE

   Firebase le repite a todo el mundo —al que escribió también— lo que
   se acaba de guardar, y lo hace de dos maneras muy parecidas:

     put    "en este sitio hay ESTO"        lo de antes se tira
     patch  "en este sitio cambió ESTO"     el resto sigue donde estaba

   Se estaban tratando igual, así que cada patch borraba todo lo que la
   nube no repitió en el aviso. Se veía en la cocina: marcabas la
   chuleta y el visto del pollo se apagaba solo, sin que nadie lo
   tocara. Y en silencio pasaba algo peor — al marcar ENTREGADO la
   comanda se quedaba sin platos y sin mesa en el celular del mesero,
   así que esa tanda desaparecía de la cuenta y se cobraba de menos.

   Ninguna prueba lo veía porque la nube de mentira nunca devolvía el
   eco: solo se probaba la mitad de la conversación.
   ============================================================ */

function probarEcoDeLaNube() {
    console.log('\n--- Lo que la nube devuelve no puede borrar lo que ya había ---');
    nubeLimpia();
    const { corre, eco } = celular('cocina');
    sembrarComanda(corre);
    corre(`Servicio.iniciar(() => {}, 'estacion')`);

    const comanda = campo => corre(`JSON.stringify(Servicio.getComandas()['k1'].${campo})`);

    /* La cocina marca, y la nube le devuelve cada marca por separado.
       Ese ir y venir es el orden real de las cosas. */
    corre(`Servicio.marcarListo('k1', 'i1', 1)`);   eco('/k1/listos', { i1: 1 }, true);
    corre(`Servicio.marcarListo('k1', 'i2', 1)`);   eco('/k1/listos', { i2: 1 }, true);
    corre(`Servicio.marcarListo('k1', 'i2', 2)`);   eco('/k1/listos', { i2: 2 }, true);

    comprobar('marcar la chuleta no apaga el pollo',
        JSON.parse(comanda('listos')), { i1: 1, i2: 2 });

    corre(`Servicio.marcarListo('k1', 'i2', 4)`);   eco('/k1/listos', { i2: 4 }, true);
    comprobar('con todo marcado, ENTREGADO se enciende',
        corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), true);

    // Destocar sí tiene que quitarlo: la nube manda el campo en null
    eco('/k1/listos', { i1: null }, true);
    comprobar('y un visto quitado se quita de verdad',
        JSON.parse(comanda('listos')), { i2: 4 });

    /* ENTREGADO manda dos campos sobre la comanda entera. Antes esto la
       dejaba valiendo solo esos dos campos. */
    eco('/k1', { estado: 'entregado', entregado: 1700000000000 }, true);

    comprobar('al entregar, el estado cambia',      JSON.parse(comanda('estado')), 'entregado');
    comprobar('pero la comanda conserva sus platos', corre(`Servicio.getComandas()['k1'].items.length`), 2);
    comprobar('y su mesa',                           corre(`Servicio.getComandas()['k1'].mesa`), 3);
    comprobar('y sigue pegada a su cuenta',          JSON.parse(comanda('sesion')), 's1');
    comprobar('así que se cobra completa',           corre(`Servicio.cuentaDeSesion('s1').total`), 19.5);

    // Un aviso completo sobre un campo suelto sigue reemplazando ese campo
    eco('/k1/estado', 'nuevo', false);
    comprobar('un aviso completo sí reemplaza',     JSON.parse(comanda('estado')), 'nuevo');
    comprobar('y tampoco se lleva los platos',       corre(`Servicio.getComandas()['k1'].items.length`), 2);

    // Al reconectar llega la rama entera de una vez
    eco('/', { k2: { id: 'k2', sesion: 's2', mesa: 5, estado: 'nuevo', creado: 2, items: [] } }, false);
    comprobar('al reconectar no se pierde lo que había',
        corre(`Object.keys(Servicio.getComandas()).sort().join(',')`), 'k1,k2');
}

/* ============================================================
   OCHO TOQUES, UN ENVÍO

   Cada visto salía en su propio envío. Con la red del local eso son
   ocho viajes que llegan cuando quieren, y basta con que uno se pierda
   para que la pantalla y la nube dejen de contar lo mismo. Si lo que
   aún espera va al mismo sitio, se junta y sale de una vez.
   ============================================================ */

async function probarEnviosJuntos() {
    console.log('\n--- Varios vistos seguidos salen en un solo envío ---');
    nubeLimpia();
    nube.caida = true;                    // sin señal: nada sale, todo espera
    const { corre, propio } = celular('cocina');
    sembrarComanda(corre);

    const toques = [['i1', 1], ['i2', 1], ['i2', 2], ['i2', 3], ['i2', 4]];
    for (const [uid, n] of toques) {
        corre(`Servicio.marcarListo('k1', '${uid}', ${n})`);
        await respirar();                 // una persona tocando, no un bucle
    }

    comprobar('los cinco toques esperan juntos', corre(`Servicio.pendientes()`), 1);
    comprobar('sin señal no salió ninguno',      propio.enviado.length, 0);
    comprobar('pero en pantalla están puestos',
        corre(`Servicio.todoListo(Servicio.getComandas()['k1'])`), true);

    nube.caida = false;                   // vuelve el wifi
    corre(`Servicio.vaciarCola()`);
    await respirar();

    comprobar('al volver la señal sale una sola vez', propio.enviado.length, 1);
    comprobar('con todo lo marcado dentro',           propio.enviado[0].valor, { i1: 1, i2: 4 });
    comprobar('y no queda nada pendiente',            corre(`Servicio.pendientes()`), 0);
}

/* ============================================================
   LA PANTALLA DE TOMAR PEDIDO

   Hasta ahora solo se probaba la lógica. Esta parte levanta comanda.js
   con un DOM de mentira y repite los toques del mesero, porque el peor
   fallo que ha tenido este sistema no estaba en las cuentas sino en el
   dibujo: la línea de la tarrina se sacaba y se volvía a poner al final
   en cada plato nuevo, así que las filas de abajo subían un renglón
   justo mientras el dedo bajaba — y el toque terminaba en el "−" de
   otro plato, que lo borraba.

   Lo que se comprueba es simple y es lo que importa: que una fila que
   ya está NUNCA se mueva de sitio.
   ============================================================ */

/* ============================================================
   PASAR DE SERVIRSE A LLEVAR, Y AL REVÉS

   El cliente cambia de idea a mitad del pedido. En los datos el tipo de
   servicio no es un campo aparte: un pedido para llevar es una cuenta
   con mesa 0 y un nombre. Por eso mover de mesa y cambiar de tipo son
   la misma función.

   Lo delicado es el dinero: lo que se lleva va en tarrina y la tarrina
   se cobra, así que el total sube al pasar a llevar y baja al volver.
   ============================================================ */

async function probarCambioDeServicio() {
    console.log('\n--- La mesa 3 decide llevárselo ---');
    const { corre } = pantallaComanda();

    corre(`verMesa(3)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);   // 2 pollos, llevan tarrina
    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);   // 1 chuleta, no lleva
    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    const total = () => corre(`Servicio.cuentaDe(ref()).total`);
    comprobar('en la mesa son 2 pollos y una chuleta', total(), 11);

    // Lo que se va a cobrar de más se dice ANTES, no después
    comprobar('se avisa del total nuevo antes de confirmar',
        corre(`Servicio.efectoDeCambiarServicio({ mesa: 3 }, true)`),
        { antes: 11, despues: 11.5, diferencia: 0.5 });

    corre(`refActual = { mesa: 3 }`);
    corre(`cambiarTipoA({ llevar: true, nombre: 'Carlos' })`);

    comprobar('la cuenta ahora es de Carlos',
        corre(`Servicio.nombreDeCuenta(ref())`), 'Carlos');
    comprobar('la mesa 3 queda libre',
        corre(`!!Servicio.sesionDeMesa(3)`), false);
    comprobar('el código deja de decir M3',
        corre(`Servicio.tandasDe(ref())[0].codigo.split(' ')[0]`), 'LL');
    comprobar('y aparecieron las 2 tarrinas de los pollos', total(), 11.5);
    comprobar('todo va marcado para llevar',
        corre(`Servicio.tandasDe(ref())[0].items.every(i => i.llevar)`), true);
    comprobar('y ya no cuenta cubiertos',
        corre(`Servicio.tandasDe(ref())[0].cubiertos`), 0);

    // Y al revés: se arrepiente y se sienta
    corre(`cambiarTipoA({ mesa: 7 })`);
    comprobar('se sienta en la mesa 7',
        corre(`Servicio.nombreDeCuenta(ref())`), 'Mesa 7');
    comprobar('las tarrinas se quitan solas', total(), 11);
    comprobar('el código vuelve a decir la mesa',
        corre(`Servicio.tandasDe(ref())[0].codigo.split(' ')[0]`), 'M7');
    comprobar('y vuelven los cubiertos',
        corre(`Servicio.tandasDe(ref())[0].cubiertos`), 3);

    console.log('\n--- Cuándo NO se deja cambiar ---');

    // Se ocupa la mesa 2 y se espera a que el pedido salga de verdad
    corre(`verMesa(2)`);
    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);
    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    comprobar('la mesa ocupada no se puede pisar',
        corre(`Servicio.moverCuenta({ mesa: 7 }, { mesa: 2 }).motivo`),
        'La mesa 2 está ocupada. Cóbrala primero o escoge otra.');

    comprobar('sin nombre no se puede pasar a llevar',
        corre(`Servicio.moverCuenta({ mesa: 7 }, { llevar: true, nombre: '  ' }).motivo`),
        'Escribe a nombre de quién va el pedido.');

    // Ya entregado: eso ya salió de la cocina
    corre(`(() => {
        const c = Servicio.tandasDe({ mesa: 7 })[0];
        Servicio.marcarEntregado(c.id);
    })()`);
    comprobar('lo ya entregado bloquea el cambio',
        corre(`/ya se entregó/.test(Servicio.moverCuenta({ mesa: 7 }, { llevar: true, nombre: 'Ana' }).motivo)`),
        true);
    comprobar('pero cambiar de mesa sigue permitido, que no toca el total',
        corre(`Servicio.moverCuenta({ mesa: 7 }, { mesa: 9 }).ok`), true);

    // Ya cobrado
    corre(`(() => {
        const cuenta = Servicio.cuentaDe({ mesa: 9 });
        Servicio.registrarPago({ mesa: 9, sesion: Servicio.sesionesDe({ mesa: 9 })[0].id,
                                 lineas: [cuenta.items[0]], forma: 'efectivo' });
    })()`);
    comprobar('lo ya cobrado también',
        corre(`/Ya se cobró/.test(Servicio.moverCuenta({ mesa: 9 }, { llevar: true, nombre: 'Ana' }).motivo)`),
        true);
}

/* ============================================================
   EL TABLERO DE LA PARRILLA Y DE LA COCINA

   Aquí pasó el peor error del servicio de verdad: el mesero mandó una
   chuleta sin arroz y otra sin plátano, la parrilla las pintó como dos
   renglones idénticos —lo que se quita no se muestra ahí— y el asador
   leyó el primero, llevó una chuleta y dejó la otra.

   Esta pantalla no tenía ninguna prueba.
   ============================================================ */

function pantallaEstacion(cual) {
    const guardado = {};

    /* Las clases se guardan de verdad y no se tiran: el borde que late
       mientras queda algo sin anunciar es el único aviso que ningún
       permiso del navegador puede apagar, así que hay que poder
       comprobar que se enciende y que se apaga. */
    const nodo = () => {
        const clases = new Set();
        return {
            innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
            dataset: {}, style: { setProperty() {} }, clases,
            classList: {
                add: c => clases.add(c),
                remove: c => clases.delete(c),
                contains: c => clases.has(c),
                toggle: (c, on) => { if (on) clases.add(c); else clases.delete(c); }
            },
            addEventListener() {}, focus() {}, closest: () => null, querySelectorAll: () => []
        };
    };

    /* El mismo id devuelve el mismo nodo. Sin esto no hay forma de mirar
       en qué quedó un cartel después de tocarlo: cada consulta daba un
       nodo recién estrenado y en blanco. */
    const nodos = {};
    const porId = id => (nodos[id] = nodos[id] || nodo());

    const cuerpo = nodo();

    /* EL AUDIO, A MANO.

       Que suene o no es cosa del navegador y no se puede provocar desde
       una prueba. Aquí se decide con un interruptor, porque lo que hay
       que comprobar no es el tono: es qué hace el sistema cuando el
       navegador se niega a soltarlo. */
    const sonadas = [];
    let dejaSonar = false;

    /* Sonar no es instantáneo, y lo que pasa MIENTRAS suena es donde se
       esconden los pedidos perdidos. `retener` deja el tono a medias
       para poder meter otro pedido justo en ese hueco. */
    let reteniendo = false;
    let soltarPlay = null;

    const ctx = vm.createContext({
        console, Date, Math, JSON, Promise, Number, String, Array, Object, Map, Set,
        isNaN, parseFloat, parseInt,
        Blob: class { constructor(partes, op) { this.partes = partes; this.type = op && op.type; } },
        URL: { createObjectURL: () => 'blob:prueba' },
        Audio: class {
            constructor(src) { this.src = src; this.currentTime = 0; }
            play() {
                if (!dejaSonar) return Promise.reject(new Error('bloqueado'));
                sonadas.push(Date.now());
                if (!reteniendo) return Promise.resolve();
                return new Promise(r => { soltarPlay = r; });
            }
        },
        Sync: {
            activo: true, haySesion: () => true, correoSesion: () => cual + '@carbon.local',
            uidSesion: () => 'u', rolSesion: () => (cual === 'asador' ? 'parrilla' : 'cocina'),
            escuchar: () => (() => {}), leer: async () => undefined,
            guardar: async () => true, parchear: async () => true, agregar: async () => true,
            reclamar: async () => ({ ok: true, status: 200 }),
            enviar: async () => ({ ok: true, status: 200 }),
            ramaViva: () => true, desdeUltimoContacto: () => 0, fallo: () => '',
            salir() {}, entrar: async () => ({})
        },
        document: { getElementById: porId, addEventListener() {}, querySelectorAll: () => [],
                    createElement: nodo, hidden: false, title: '', body: cuerpo },
        window: { addEventListener() {}, scrollTo() {} },
        navigator: {},
        setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
        confirm: () => true, alert() {}, prompt: () => '',
        localStorage: {
            getItem: k => (k in guardado ? guardado[k] : null),
            setItem: (k, v) => { guardado[k] = String(v); },
            removeItem: k => { delete guardado[k]; }
        }
    });

    ['js/menu-data.js', 'js/store.js', 'js/servicio.js', 'js/estacion.js']
        .forEach(f => vm.runInContext(fuente(f), ctx));
    vm.runInContext(`ESTACION = '${cual}'; PUEDE = true;`, ctx);

    return {
        corre: e => vm.runInContext(e, ctx),
        nodo: porId,
        cuerpo,
        sonadas: () => sonadas.length,
        dejarSonar: v => { dejaSonar = v; },
        retener: v => { reteniendo = v; },
        soltar: () => { if (soltarPlay) { soltarPlay(); soltarPlay = null; } }
    };
}

/** Una comanda con las dos chuletas que se confundieron, y dos pollos. */
const PEDIDO_CONFUSO = JSON.stringify({
    id: 'x1', sesion: 's1', mesa: 4, tanda: 0, creado: Date.now(),
    estado: 'nuevo', sacado: false, codigo: 'M4 · 2CH 2PO', items: [
        { uid: 'a', platoId: 'p2', nombre: 'Chuleta', cantidad: 1, precio: 4,
          estacion: 'asador', sin: ['arroz'],   elegidas: [], termino: '' },
        { uid: 'b', platoId: 'p2', nombre: 'Chuleta', cantidad: 1, precio: 4,
          estacion: 'asador', sin: ['platano'], elegidas: [], termino: '' },
        { uid: 'c', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 2, precio: 3.5,
          estacion: 'asador', sin: [], elegidas: [], termino: '' }
    ]
});

function probarTableroParrilla() {
    console.log('\n--- La parrilla junta lo que se ve igual ---');
    const { corre } = pantallaEstacion('asador');
    corre(`const C = ${PEDIDO_CONFUSO}`);

    comprobar('las dos chuletas salen en un solo renglón',
        corre(`itemsDeLaVista(C).map(i => i.cantidad + ' ' + i.nombre)`),
        ['2 Chuleta', '2 Pollo Asado']);

    /* La regla, dicha sobre lo que de verdad se dibuja: en la tarjeta
       terminada no puede haber dos renglones iguales. Esto es lo que
       falló en el salón, y se comprueba sobre el HTML, no sobre una
       lista intermedia. */
    const filas = corre(`tarjeta(Object.assign({}, C), 1)`)
        .split('<li').slice(1).map(f => f.replace(/\s+/g, ' ').trim());

    comprobar('la tarjeta dibuja dos renglones, no tres', filas.length, 2);
    comprobar('y ninguno es igual a otro', filas.length, [...new Set(filas)].length);

    // Lo que sí cambia el trabajo sigue separando
    corre(`C.items[0].termino = 'tres cuartos'`);
    comprobar('un término distinto no se junta',
        corre(`itemsDeLaVista(C).map(i => i.cantidad + ' ' + i.nombre)`),
        ['1 Chuleta', '1 Chuleta', '2 Pollo Asado']);
    comprobar('y se ve por qué son dos',
        corre(`detallesDe(itemsDeLaVista(C)[0]).join('')`),
        '<b class="det-fuerte">tres cuartos</b>');

    console.log('\n--- La cocina NO junta: cada casilla es suya ---');
    const cocina = pantallaEstacion('cocina');
    cocina.corre(`const C = ${PEDIDO_CONFUSO}`);
    comprobar('la cocina sigue viendo las dos chuletas por separado',
        cocina.corre(`itemsDeLaVista(C).length`), 3);
    comprobar('porque ahí sí se ve la diferencia',
        cocina.corre(`itemsDeLaVista(C).slice(0,2).map(i => detallesDe(i).join(''))`),
        ['sin arroz', 'sin plátano']);
}

/* ============================================================
   EL ARROZ PEDIDO Y SIN SERVIR

   Las proteínas salían y el arroz seguía crudo. Nadie sabe cuánto
   rinde una olla, así que "quedan tres porciones" sería inventárselo;
   lo que sí es un hecho es cuánto está pedido y sin servir.

   Lo delicado es contarlo bien: un plato pedido SIN arroz no gasta
   olla, y una porción suelta sí. Si el número miente una vez, deja de
   mirarse.
   ============================================================ */

function probarArrozPendiente() {
    console.log('\n--- Cuánto arroz hay pedido y sin servir ---');
    nubeLimpia();
    const { corre } = celular('cocina');

    const pedir = (nombre, comanda) =>
        corre(`(() => {
            const t = Servicio.getComandas();
            t['${nombre}'] = ${JSON.stringify(comanda)};
            localStorage.setItem('srv_comandas', JSON.stringify(t));
        })()`);

    const arroz = () => corre(`Servicio.arrozPendiente()`);

    comprobar('sin pedidos, no hay arroz que contar', arroz(), 0);

    // Los platos fuertes llevan arroz por la guarnición de su categoría
    pedir('n1', { id: 'n1', sesion: 's1', mesa: 3, creado: 1, estado: 'nuevo', items: [
        { uid: 'a', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 2, precio: 3.5, estacion: 'asador' },
        { uid: 'b', platoId: 'p2', nombre: 'Chuleta',     cantidad: 1, precio: 4,   estacion: 'asador' }
    ]});
    comprobar('tres platos fuertes son tres arroces', arroz(), 3);

    // Lo que se pide sin arroz no gasta olla
    pedir('n2', { id: 'n2', sesion: 's2', mesa: 4, creado: 2, estado: 'nuevo', items: [
        { uid: 'c', platoId: 'p2', nombre: 'Chuleta', cantidad: 2, precio: 4,
          estacion: 'asador', sin: ['arroz'] }
    ]});
    comprobar('dos chuletas sin arroz no suman', arroz(), 3);

    // Una porción suelta sí, y "arroz y menestra" también
    pedir('n3', { id: 'n3', sesion: 's3', mesa: 5, creado: 3, estado: 'nuevo', items: [
        { uid: 'd', platoId: 'r1', nombre: 'Arroz',            cantidad: 2, precio: 1.5, estacion: 'cocina' },
        { uid: 'e', platoId: 'r3', nombre: 'Arroz y Menestra', cantidad: 1, precio: 2,   estacion: 'cocina' },
        { uid: 'f', platoId: 'r2', nombre: 'Menestra',         cantidad: 4, precio: 1,   estacion: 'cocina' }
    ]});
    comprobar('las porciones sueltas de arroz también cuentan', arroz(), 6);

    // Una bebida no gasta olla
    pedir('n4', { id: 'n4', sesion: 's4', mesa: 6, creado: 4, estado: 'nuevo', items: [
        { uid: 'g', platoId: 'b3', nombre: 'Cola', cantidad: 5, precio: 0.5, estacion: 'barra' }
    ]});
    comprobar('las bebidas no', arroz(), 6);

    // Al entregar, baja: lo servido ya no está pendiente
    corre(`Servicio.marcarEntregado('n1')`);
    comprobar('lo entregado deja de contar', arroz(), 3);

    corre(`Servicio.anularComanda('n3', 'prueba')`);
    comprobar('y lo anulado tampoco', arroz(), 0);
}

/* ============================================================
   EL AVISO DE PEDIDO NUEVO

   Es lo único que separa "la cocina lo tiene" de "la cocina no se ha
   enterado". Y fallaba de la peor manera posible: en silencio. El
   navegador se negaba a sonar, el pedido se daba por avisado igual, y
   no se volvía a intentar nunca. Nadie podía notarlo hasta que el
   plato salía veinte minutos tarde.

   Por eso lo que más se comprueba aquí no es que suene, sino que lo
   que NO sonó siga esperando.
   ============================================================ */

async function probarAvisoDePedidoNuevo() {
    console.log('\n--- El aviso de pedido nuevo ---');
    const p = pantallaEstacion('cocina');
    const { corre } = p;

    const meter = (id, extra) => corre(`(() => {
        const t = Servicio.getComandas();
        t['${id}'] = Object.assign({
            id: '${id}', sesion: 's', mesa: 3, creado: 1, estado: 'nuevo',
            items: [{ uid: 'u${id}', platoId: 'p5', nombre: 'Pollo Asado',
                      cantidad: 1, precio: 3.5, estacion: 'asador', sin: [] }]
        }, ${JSON.stringify(extra || {})});
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);

    const pendientes = () => corre('porAvisar.size');
    const avisado    = id => corre(`avisadas.has('${id}')`);
    const parpadea   = () => p.cuerpo.clases.has('hay-nuevo');

    /* Lo que ya estaba en el celular al abrir la pantalla es lo de
       antes, no un pedido que acaba de entrar. */
    meter('vieja');
    corre(`Servicio.comandasDe(ESTACION).forEach(c => avisadas.set(c.id, marcaDe(c)))`);
    p.dejarSonar(true);
    await corre('revisarNovedades()');
    comprobar('lo que ya estaba al abrir no suena', p.sonadas(), 0);

    /* Y un pedido nuevo suena YA. Antes había un plazo de cuatro
       segundos desde que se abría la pantalla, y lo que entraba dentro
       de ese plazo se perdía sin dejar rastro. */
    meter('n1');
    await corre('revisarNovedades()');
    comprobar('un pedido nuevo suena, sin plazos de espera', p.sonadas(), 1);
    comprobar('y queda anunciado', avisado('n1'), true);
    comprobar('sin nada pendiente, la pantalla no parpadea', parpadea(), false);

    /* ---- LO QUE DE VERDAD SE ROMPÍA ---- */
    corre('sonandoHasta = 0; yaSono = false');
    p.dejarSonar(false);
    meter('n2');
    await corre('revisarNovedades()');

    comprobar('si el navegador no deja sonar, NO se da por avisado', avisado('n2'), false);
    comprobar('el pedido sigue esperando su aviso', pendientes(), 1);
    comprobar('y la pantalla lo dice parpadeando', parpadea(), true);
    comprobar('el cartel dice cuántos hay esperando',
        /1 pedido nuevo/.test(p.nodo('sin-sonido').innerHTML) &&
        !p.nodo('sin-sonido').hidden, true);

    // Alguien toca la pantalla: sale lo que se había quedado dentro
    p.dejarSonar(true);
    await corre('desbloquear()');
    comprobar('al tocar la pantalla suena lo que estaba esperando', p.sonadas(), 2);
    comprobar('y recién ahí se da por avisado', avisado('n2'), true);
    comprobar('deja de parpadear', parpadea(), false);
    comprobar('y el cartel se guarda', p.nodo('sin-sonido').hidden, true);

    /* ---- DOS PEDIDOS CASI JUNTOS ----

       Hay una pausa entre alarma y alarma porque dos encima suenan a
       ruido y no a aviso. Antes esa pausa DESCARTABA el segundo pedido;
       ahora solo lo hace esperar. */
    corre('sonandoHasta = Date.now() + 1200');
    meter('n3');
    await corre('revisarNovedades()');
    comprobar('el segundo pedido no suena encima del primero', p.sonadas(), 2);
    comprobar('pero no se pierde: queda esperando', pendientes(), 1);

    corre('sonandoHasta = 0');
    await corre('intentarAvisar()');
    comprobar('y suena en cuanto pasa la pausa', p.sonadas(), 3);
    comprobar('sin dejar nada pendiente', pendientes(), 0);

    /* ---- UN PEDIDO CORREGIDO ES UN AVISO NUEVO ----

       "Era chuleta, no pollo" cambia el trabajo de la cocina tanto como
       un pedido nuevo, y antes llegaba en silencio: la tarjeta cambiaba
       sola y había que darse cuenta mirando. */
    corre('sonandoHasta = 0');
    meter('n1', { editado: 999 });
    await corre('revisarNovedades()');
    comprobar('corregir un pedido vuelve a sonar', p.sonadas(), 4);

    // Pero deshacer un toque de más no es un pedido nuevo
    corre('sonandoHasta = 0');
    corre(`Servicio.marcarEntregado('n1')`);
    await corre('revisarNovedades()');
    corre('sonandoHasta = 0');
    corre(`Servicio.devolverANuevo('n1')`);
    await corre('revisarNovedades()');
    comprobar('deshacer un entregado NO suena como pedido nuevo', p.sonadas(), 4);
}

/* ============================================================
   INSTALAR LA PANTALLA COMO APLICACIÓN

   Lo que se comprueba aquí no es que "se pueda instalar" —eso lo
   decide Chrome y se ve en el celular—, sino las tres cosas que se
   rompen en silencio y no se notan hasta que ya están publicadas:

     1. Que el ayudante NO se meta con Firebase. Si lo hiciera, la
        cocina dejaría de recibir pedidos sin un solo mensaje de error.
     2. Que cada pantalla instale LA SUYA. Un manifiesto copiado y a
        medio cambiar hace que el icono de la cocina abra la comanda,
        y eso solo se descubre instalándolo.
     3. Que los iconos que promete el manifiesto existan de verdad.
   ============================================================ */

/** La marca que lleva ahora el ayudante. */
const versionDelAyudante = () =>
    (fuente('sw.js').match(/const VERSION = '([^']+)'/) || [])[1];

/** Carga sw.js con un navegador de mentira y devuelve sus oyentes. */
function ayudante() {
    const oyentes = {};
    const guardado = new Map();

    const caja = {
        match: async req => guardado.get(String(req.url || req)),
        put: async (req, r) => { guardado.set(String(req.url || req), r); }
    };

    const respuesta = de => ({
        ok: true, status: 200, type: 'basic', de,
        clone() { return this; }
    });

    const pedidas = [];

    /* El service worker es lo único del sitio que corre con la
       aplicación cerrada: cuando llega un aviso, Android lo arranca, le
       entrega el mensaje y lo vuelve a apagar. Aquí se le da un
       registro y unas ventanas de mentira para poder mirar qué enseña. */
    const registro = { showNotification: () => Promise.resolve() };
    const clientes = [];
    const abiertasNuevas = [];

    const ctx = vm.createContext({
        console, Promise, URL, Map, Set, Object, RegExp, String, Array, setTimeout: f => setTimeout(f, 0),
        location: { origin: 'https://nisocopia.github.io' },
        self: {
            addEventListener: (ev, fn) => { oyentes[ev] = fn; },
            skipWaiting() {},
            registration: registro,
            clients: {
                claim: async () => {},
                matchAll: async () => clientes,
                openWindow: async u => { abiertasNuevas.push(u); return { url: u }; }
            }
        },
        caches: {
            open: async () => caja,
            /* La caja de ahora se saca del propio sw.js. Escrita a mano
               aquí, esta prueba se rompía cada vez que se publicaba —y
               una prueba que falla por costumbre deja de leerse. */
            keys: async () => ['carbon-vieja', 'carbon-' + versionDelAyudante()],
            delete: async n => { pedidas.push(n); return true; }
        },
        fetch: async req => respuesta('red:' + String(req.url || req))
    });

    vm.runInContext(fuente('sw.js'), ctx);

    /** Lanza un fetch contra el ayudante y dice si lo interceptó. */
    const pedir = async (url, opciones) => {
        const req = Object.assign({ url, method: 'GET', mode: 'no-cors' }, opciones || {});
        let atendido = null;
        oyentes.fetch({ request: req, respondWith: p => { atendido = p; } });
        return atendido ? { atendido: true, r: await atendido } : { atendido: false };
    };

    return { oyentes, pedir, caja, guardado, borradas: pedidas, respuesta,
             registro, clientes, abiertasNuevas };
}

async function probarAyudante() {
    console.log('\n--- El ayudante no se mete con los pedidos ---');
    const a = ayudante();

    /* LO MÁS IMPORTANTE DE TODO EL ARCHIVO.

       El canal de las comandas es una conexión que se abre y se queda
       abierta horas. Un ayudante que intentara guardarla se quedaría
       esperando un final que no llega, y la cocina dejaría de recibir
       pedidos sin que saltara un solo error. */
    const canal = await a.pedir(
        'https://menu-carbon-default-rtdb.firebaseio.com/servicio/comandas.json?auth=xxx');
    comprobar('el canal de las comandas pasa sin que lo toquen', canal.atendido, false);

    const login = await a.pedir(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x',
        { method: 'POST' });
    comprobar('entrar con correo y clave, tampoco', login.atendido, false);

    const mandar = await a.pedir(
        'https://menu-carbon-default-rtdb.firebaseio.com/servicio/comandas/abc.json',
        { method: 'PUT' });
    comprobar('mandar un pedido, tampoco', mandar.atendido, false);

    // Y lo que sí es suyo, sí
    const pagina = await a.pedir('https://nisocopia.github.io/menu-carbon/cocina.html');
    comprobar('la pantalla de la cocina sí la atiende', pagina.atendido, true);

    console.log('\n--- Y guarda cada cosa como le toca ---');

    /* El HTML SIEMPRE por red: una tablet de cocina con el código de
       hace tres semanas es peor que una que tarda medio segundo más. */
    comprobar('la página se pide a la red', pagina.r.de,
        'red:https://nisocopia.github.io/menu-carbon/cocina.html');

    // Lo marcado con ?v= no puede cambiar sin cambiar de dirección
    const js = 'https://nisocopia.github.io/menu-carbon/js/estacion.js?v=202608051718';
    await a.pedir(js);
    a.guardado.set(js, a.respuesta('guardado'));
    const segunda = await a.pedir(js);
    comprobar('el javascript marcado se sirve de lo guardado', segunda.r.de, 'guardado');

    /* Una foto guardada se sirve al momento, pero por detrás se baja la
       nueva: así el gerente cambia la foto de un plato y se ve, sin que
       el comensal pague medio mega en cada carga. */
    const foto = 'https://nisocopia.github.io/menu-carbon/img/productos/polloasado.webp';
    a.guardado.set(foto, a.respuesta('guardado'));
    const conFoto = await a.pedir(foto);
    comprobar('la foto sale de lo guardado, sin esperar', conFoto.r.de, 'guardado');
    await respirar();
    comprobar('y por detrás se baja la nueva', a.guardado.get(foto).de, 'red:' + foto);

    // Al cambiar de versión, la caja anterior se tira entera
    await new Promise(r => a.oyentes.activate({ waitUntil: p => p.then(r, r) }));
    comprobar('al publicar, se tira la caja vieja', a.borradas, ['carbon-vieja']);
}

function probarInstalable() {
    console.log('\n--- Cada pantalla instala la suya ---');

    const PANTALLAS = ['cocina', 'parrilla', 'comanda'];

    PANTALLAS.forEach(n => {
        const m = JSON.parse(fuente(`manifest-${n}.json`));
        const html = fuente(`${n}.html`);

        comprobar(`${n}: abre su propia pantalla`, m.start_url, `${n}.html`);
        comprobar(`${n}: la página enlaza su manifiesto`,
            html.includes(`<link rel="manifest" href="manifest-${n}.json">`), true);

        /* Chrome no ofrece instalar nada sin un icono de 192 y otro de
           512. Es la comprobación aburrida que, si falla, hace que el
           botón de instalar no salga nunca y nadie sepa por qué. */
        const medidas = m.icons.map(i => i.sizes).sort();
        comprobar(`${n}: trae los dos tamaños que Chrome exige`,
            medidas.includes('192x192') && medidas.includes('512x512'), true);

        // Un icono prometido que no existe deja la instalación a medias
        const faltan = m.icons.map(i => i.src).filter(src => !existe(src));
        comprobar(`${n}: todos sus iconos existen`, faltan, []);

        comprobar(`${n}: se abre sin barra de navegador`, m.display, 'standalone');

        /* El color de la barra de arriba tiene que ser el mismo que el
           de la página, o al abrirla se ve una franja de otro color. */
        const enLaPagina = (html.match(/name="theme-color" content="([^"]+)"/) || [])[1];
        comprobar(`${n}: el color de la barra coincide con la página`,
            m.theme_color, enLaPagina);
    });

    // Dos pantallas no pueden compartir icono: en la pantalla de inicio
    // serían tres aplicaciones idénticas y no habría forma de acertar.
    const iconos = PANTALLAS.map(n => JSON.parse(fuente(`manifest-${n}.json`)).icons[0].src);
    comprobar('ninguna repite el icono de otra', iconos.length, new Set(iconos).size);

    console.log('\n--- Y todas registran el ayudante ---');
    ['cocina', 'parrilla', 'comanda', 'index', 'panel'].forEach(n =>
        comprobar(`${n}.html lo registra`, /src="js\/pwa\.js/.test(fuente(`${n}.html`)), true));

    /* La caja del ayudante lleva la misma marca que los archivos de las
       páginas. Si se descuadraran, la caja no se tiraría al publicar y
       una tablet podría quedarse con el javascript viejo dentro —y eso
       ya no se arregla recargando. */
    const enSw = (fuente('sw.js').match(/const VERSION = '([^']+)'/) || [])[1];
    const enHtml = (fuente('cocina.html').match(/\?v=(\d+)/) || [])[1];
    comprobar('la caja del ayudante va a la par de las páginas', enSw, enHtml);
}

/* ============================================================
   LOS AVISOS QUE DESPIERTAN EL CELULAR

   Aquí no se puede comprobar que suene un celular: eso solo se ve con
   el celular en la mano. Lo que sí se comprueba es lo que, si está
   mal, hace que NO suene y no dé ningún error que ayude:

     - que el cifrado sea el del estándar, byte por byte. Si se
       desviara, Google acepta el aviso, contesta 201, y el celular lo
       tira en silencio porque no lo puede descifrar. No hay forma de
       enterarse mirando.
     - que el service worker enseñe algo pase lo que pase. Si un aviso
       llegara sin mostrarse, el navegador deja de repartirlos — sin
       decir por qué.
     - que la nube no deje escribir cualquier cosa en los apuntes.
   ============================================================ */

function probarCifradoDeAvisos() {
    console.log('\n--- El aviso va cifrado como manda el estándar ---');

    const { cifrar, firmar, b64u } = require('./avisar.js');

    /* El ejemplo oficial del RFC 8291. Con la sal y la clave de un solo
       uso fijadas, el resultado tiene que salir idéntico byte por byte.

       Esta es LA prueba de todo esto: si el cifrado se desvía aunque sea
       un byte, Google acepta el aviso y contesta que todo bien, pero el
       celular no lo puede abrir y lo tira sin decir nada. Un fallo así
       no se descubre probando: se descubre cuando la cocina lleva una
       semana sin enterarse de los pedidos. */
    const destino = {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth:   'BTBZMqHH6r4Tts7J_aSIgg'
    };
    const fijas = {
        privada: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
        sal:     'DGv6ra1nlYgDCS1FRnbzlw'
    };

    comprobar('coincide con el ejemplo oficial, byte por byte',
        b64u(cifrar(destino, 'When I grow up, I want to be a watermelon', fijas)),
        'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
        'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
        'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');

    // Sin sal fija, dos avisos iguales no pueden salir iguales
    const uno = b64u(cifrar(destino, 'hola'));
    const dos = b64u(cifrar(destino, 'hola'));
    comprobar('dos avisos iguales se cifran distinto', uno === dos, false);

    console.log('\n--- Y va firmado, para que Google lo reparta ---');

    const f = firmar('https://fcm.googleapis.com/fcm/send/abc',
                     'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
                     'mailto:x@y.z');

    const [cabeza, cuerpo, firma] = f.jwt.split('.');
    comprobar('la firma es ES256', JSON.parse(Buffer.from(cabeza, 'base64url')).alg, 'ES256');

    /* El destinatario es SOLO el servidor, sin la ruta. Si se colara la
       dirección entera, Google devuelve 401 y no dice cuál de las diez
       cosas del encabezado está mal. */
    const d = JSON.parse(Buffer.from(cuerpo, 'base64url'));
    comprobar('va dirigida al servidor y no a la ruta', d.aud, 'https://fcm.googleapis.com');
    comprobar('y caduca dentro de las 12 horas que se aceptan',
        d.exp - Math.floor(Date.now() / 1000) <= 12 * 3600 + 5, true);

    /* En crudo y no en DER. Es la diferencia entre que salga y que
       rebote con un 401 que no explica nada. */
    comprobar('la firma va en crudo: 64 bytes',
        Buffer.from(firma, 'base64url').length, 64);

    comprobar('la clave pública que se manda son 65 bytes',
        Buffer.from(f.publica, 'base64url').length, 65);
}

/* ============================================================
   EL PORTERO  (portero/portero.mjs)

   Corre el archivo que se sube a Cloudflare, tal cual. Lo de alrededor
   es de mentira: la nube, que contesta con las reglas DEL ARCHIVO, y los
   buzones de Google, que guardan lo que les llega.
   ============================================================ */

/** Un portero recién arrancado, con su memoria vacía. */
let porteros = 0;
async function porteroDePrueba(datos) {
    const { crear, comoLaDevuelve } = Reglas;
    const motor = crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const A = cuentasDelEquipo();
    const claves = require('crypto').createECDH('prime256v1'); claves.generateKeys();
    const b64 = b => Buffer.from(b).toString('base64url');
    const p = {
        datos: datos || {}, reloj: A_LAS_7, pedidas: [], buzones: [], caida: false, vencido: '', contestaBuzon: () => 201,
        env: { BD: 'https://nube', LLAVE_WEB: 'k', ORIGENES: 'https://carta.local', SITIO: 'https://carta.local/', NUBE_CORREO: 'p', NUBE_CLAVE: 'buena',
               PUSH_PUBLICA: b64(claves.getPublicKey()), PUSH_PRIVADA: b64(claves.getPrivateKey()), ESPERA_PRUEBA: '1' }
    };
    const contesta = (status, x) => new Response(status === 204 ? null : typeof x === 'string' ? x : JSON.stringify(x === undefined ? null : x), { status });
    const quienEs = t => Object.keys(A).map(r => A[r]).find(a => 'tok-' + a.uid === String(t).replace(/~\d+$/, '')) || null;

    const red = async (url, o) => {
        const u = new URL(url), metodo = (o && o.method) || 'GET';
        p.pedidas.push(metodo + ' ' + u.host + u.pathname);
        if (u.host === 'identitytoolkit.googleapis.com') {
            const { password } = JSON.parse(o.body);
            return password === 'buena' ? contesta(200, { idToken: p.ultimo = `tok-${A.portero.uid}~${++porteros}`, localId: A.portero.uid, expiresIn: '3600' }) : contesta(400, { error: { message: 'INVALID_PASSWORD' } });
        }
        if (u.host !== 'nube') { p.buzones.push({ url, cabeza: o.headers, cuerpo: Buffer.from(o.body) }); return contesta(p.contestaBuzon(url), ''); }
        if (p.caida) throw new Error('sin red');
        const token = u.searchParams.get('auth');
        if (token === p.vencido) return contesta(401, { error: 'Auth token is expired' });
        const ruta = u.pathname.replace(/^\//, '').replace(/\.json$/, ''), auth = quienEs(token);
        if (metodo === 'GET') {
            if (!motor.leer(p.datos, { ruta, auth, ahora: p.reloj }).ok) return contesta(401, { error: 'Permission denied' });
            const v = ruta.split('/').filter(Boolean).reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), p.datos);
            return contesta(200, JSON.stringify(v === undefined ? null : comoLaDevuelve(v)));
        }
        const r = motor.escribir(p.datos, { ruta, valor: metodo === 'DELETE' ? null : JSON.parse(o.body), metodo: metodo === 'DELETE' ? 'PUT' : metodo, auth, ahora: p.reloj });
        if (r.ok) p.datos = r.base;
        return r.ok ? contesta(204) : contesta(401, { error: 'Permission denied' });
    };

    const suyo = (await import(require('url').pathToFileURL(path.join(RAIZ, 'portero', 'portero.mjs')).href + '?n=' + ++porteros)).default;
    const deVerdad = { fetch: globalThis.fetch, ahora: Date.now };

    /** Una visita. Espera también a lo que el portero deja haciendo después de contestar. */
    p.visita = async (metodo, ruta, cuerpo, op) => {
        const pendiente = [];
        globalThis.fetch = red; Date.now = () => p.reloj;
        try {
            const cabeza = Object.assign({ Origin: 'https://carta.local', 'CF-Connecting-IP': '1.1.1.1' }, op || {});
            if (cabeza.Origin === null) delete cabeza.Origin;
            const r = await suyo.fetch(new Request('https://portero' + ruta, { method: metodo, headers: cabeza, body: cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) }),
                p.env, { waitUntil: x => pendiente.push(x) });
            const texto = await r.text();
            await Promise.all(pendiente);
            return { status: r.status, dato: JSON.parse(texto), cabeza: r.headers };
        } finally { globalThis.fetch = deVerdad.fetch; Date.now = deVerdad.ahora; }
    };
    p.lee = ruta => p.visita('GET', ruta);
    p.token = rol => 'tok-' + A[rol].uid;
    p.cuantas = que => p.pedidas.filter(x => x.includes(que)).length;
    return p;
}

/** Un celular apuntado, que sabe abrir los avisos que le llegan. */
function celularApuntado(rol, n) {
    const c = require('crypto');
    const par = c.createECDH('prime256v1'); par.generateKeys();
    const secreto = c.randomBytes(16);
    const hmac = (k, d) => c.createHmac('sha256', k).update(d).digest();
    const url = 'https://fcm.googleapis.com/fcm/send/' + rol + n;
    return {
        rol, url, llave: c.createHash('sha256').update(url).digest('hex').slice(0, 24),
        apunte: { endpoint: url, p256dh: par.getPublicKey().toString('base64url'), auth: secreto.toString('base64url'), rol, correo: '', aparato: 'Android', creado: A_LAS_7 },
        /** Lo que haría el navegador: con otra clave o un byte cambiado, esto revienta. */
        abrir(sobre) {
            const suya = sobre.subarray(21, 21 + sobre[20]), cuerpo = sobre.subarray(21 + sobre[20]);
            const ikm = hmac(hmac(secreto, par.computeSecret(suya)), Buffer.concat([Buffer.from('WebPush: info\0'), par.getPublicKey(), suya, Buffer.from([1])]));
            const prk = hmac(sobre.subarray(0, 16), ikm);
            const llave = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
            const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
            const d = c.createDecipheriv('aes-128-gcm', llave, nonce);
            d.setAuthTag(cuerpo.subarray(-16));
            const claro = Buffer.concat([d.update(cuerpo.subarray(0, -16)), d.final()]);
            return JSON.parse(claro.subarray(0, -1).toString('utf8'));
        }
    };
}

async function probarLaPuertaDelPortero() {
    console.log('\n--- El portero: por dónde se pasa y por dónde no ---');
    const C = 'Uno'.padEnd(22, 'a'), L = 'Llave'.padEnd(22, 'm'), AHORA = { '.sv': 'timestamp' };
    const pedido = n => ({
        ['pedidosqr/' + C + n]: { tipo: 'mesa', mesa: 3, items: [{ platoId: 'p1', nombre: 'Carne', precio: 3.5, cantidad: 1 }], nota: '', creado: AHORA, estado: 'pendiente', cupo: String(n) },
        ['pases/' + L + n]: { codigo: C + n }, ['cupos/' + n]: { codigo: C + n, cuando: AHORA, llave: L + n }
    });
    const base = () => ({ menu: { overrides: { p1: { agotado: true } }, stock: { pollo: { hay: 9, puesto: 1 } } }, stock: { pollo: 4 }, config: { nombre: 'Carbón' },
                          servicio: { comandas: { c1: { id: 'c1' } } }, contabilidad: { x: 1 } });

    let p = await porteroDePrueba(base());
    let r = await p.lee('/carta.json');
    comprobar('da la carta, los datos del local y lo que queda, de un tirón', [r.status, r.dato],
        [200, { menu: { overrides: { p1: { agotado: true } } }, stock: { pollo: 4 }, config: { nombre: 'Carbón' } }]);
    comprobar('y solo se la deja usar a la página del local', [r.cabeza.get('Access-Control-Allow-Origin'),
        (await p.visita('GET', '/carta.json', undefined, { Origin: 'https://otra.com' })).status, (await p.visita('GET', '/carta.json', undefined, { Origin: null })).status], ['https://carta.local', 403, 403]);

    for (let i = 0; i < 300; i++) await p.lee('/carta.json');
    comprobar('trescientos preguntando a la vez le cuestan a la nube una sola pregunta', p.cuantas('nube/menu'), 1);
    p.datos.stock.pollo = 0; p.reloj += 16000;
    comprobar('a los quince segundos ya da lo nuevo', (await p.lee('/carta.json')).dato.stock.pollo, 0);
    p.caida = true; p.reloj += 60000;
    comprobar('si la nube no contesta, da la de hace un rato', (await p.lee('/carta.json')).dato.stock.pollo, 0);
    p.reloj += 20 * 60000;
    comprobar('la de hace mucho no: dice que no puede, y no cuenta por qué', [(await p.lee('/carta.json')).status, (await p.lee('/carta.json')).dato], [502, { error: 'la nube no contesta' }]);
    p.caida = false;

    const antes = p.pedidas.length;
    const cerradas = ['/.json', '/menu.json', '/servicio.json', '/servicio/comandas.json', '/servicio/comandas/c1.json', '/pedidosqr.json', '/pases/' + L + '.json', '/servicio/clientes.json',
                      '/contabilidad.json', '/avisos.json', '/domicilio/enlaces.json', '/pedidosqr/' + C + '/../../contabilidad.json', '/pedidosqr/' + C + '%2F..%2F..%2Fcontabilidad.json', '/pedidosqr/' + C + '/nota.json', '/cupos/1.json'];
    const pasaron = [];
    for (const ruta of cerradas) if ((await p.lee(ruta)).status !== 404) pasaron.push(ruta);
    comprobar('lo del local no lo da, ni preguntando con trampa, y a la nube ni se lo pregunta', [pasaron, p.pedidas.length - antes], [[], 0]);

    comprobar('un primer pedido entra', [(await p.visita('POST', '/mandar', pedido(7))).status, !!p.datos.pedidosqr[C + 7]], [200, true]);
    comprobar('y el comensal ve en qué va el suyo', [(await p.lee(`/pedidosqr/${C}7.json`)).dato.estado, (await p.lee(`/pedidosqr/${C}7/estado.json`)).dato], ['pendiente', 'pendiente']);
    comprobar('lo que las reglas no dejan, el portero tampoco: lo dice igual que la nube', (await p.visita('POST', '/mandar', { ['pedidosqr/' + C + 7]: { estado: 'aceptado' } })).status, 401);
    const malas = [{ 'servicio/comandas/x': { id: 'x' } }, { menu: null }, { '': null }, { ['pedidosqr/' + C + 7]: null, contabilidad: null }, [], null, 'hola', {},
                   Object.assign({}, pedido(1), pedido(2), pedido(3)), { ['pases/' + L]: 'x'.repeat(50000) }, { 'avisos/cocina/a': 1 }, { [`pedidosqr/${C}7/resuelto`]: 1 }];
    const n = p.pedidas.length, entraron = [];
    for (const x of malas) if ((await p.visita('POST', '/mandar', x === 'hola' ? x : JSON.stringify(x))).status !== 400) entraron.push(x);
    comprobar('por otros caminos no se escribe, ni enorme ni de mil en mil', [entraron, p.pedidas.length - n], [[], 0]);
    comprobar('no hay más puertas', [(await p.visita('PUT', '/pedidosqr/' + C + '.json', '1')).status, (await p.visita('DELETE', '/carta.json')).status, (await p.visita('POST', '/carta')).status], [404, 404, 404]);

    // El permiso del portero vence cada hora
    const entradas = p.cuantas('signInWithPassword');
    p.vencido = p.ultimo;
    comprobar('si se le vence el permiso pide otro, y el comensal no se entera', [(await p.lee(`/pedidosqr/${C}7.json`)).status, p.cuantas('signInWithPassword') - entradas], [200, 1]);

    p = await porteroDePrueba(base());
    p.env.NUBE_CLAVE = 'mala';
    for (let i = 0; i < 20; i++) r = await p.lee('/carta.json');
    comprobar('con la clave mal puesta no se queda probándola: Google bloquearía la cuenta', [r.status, p.cuantas('signInWithPassword')], [502, 1]);
    comprobar('y se ve abriendo /salud, sin decir ninguna clave', (await p.lee('/salud')).dato, { nube: false, uid: null, avisos: true });

    console.log('\n--- El portero: el que insiste se queda fuera, el salón lleno no ---');
    p = await porteroDePrueba(base());
    const seguidas = async (cuantas, ip, f) => { const s = {}; for (let i = 0; i < cuantas; i++) { const x = (await f(i, { 'CF-Connecting-IP': ip })).status; s[x] = (s[x] || 0) + 1; } return s; };
    const mira = (i, op) => p.visita('GET', '/carta.json', undefined, op);
    comprobar('un robot con la misma dirección se frena; otro que llega, no', [await seguidas(1000, '9.9.9.9', mira), await seguidas(5, '8.8.8.8', mira)], [{ 200: 900, 429: 100 }, { 200: 5 }]);
    p.reloj += 61000;
    comprobar('y al minuto puede otra vez', await seguidas(3, '9.9.9.9', mira), { 200: 3 });
    comprobar('cambiar el final de una dirección IPv6 no engaña a nadie', (await seguidas(1000, '2800:1:2:3:', (i, op) => p.visita('GET', '/carta.json', undefined, { 'CF-Connecting-IP': op['CF-Connecting-IP'] + i.toString(16) + '::1' })))[429], 100);
    const pide = (i, op) => p.visita('POST', '/mandar', pedido(i % 100), op);
    comprobar('una sola dirección no se queda con los cien puestos de los que piden por primera vez', [await seguidas(60, '7.7.7.7', pide), Object.keys(p.datos.cupos).length], [{ 200: 40, 429: 20 }, 40]);
    comprobar('a los demás les quedan', (await pide(50, { 'CF-Connecting-IP': '6.6.6.6' })).status, 200);
}

async function probarLosAvisosDelPortero() {
    console.log('\n--- El portero: a quién le suena el celular, y con qué palabras ---');
    const cel = { cocina: celularApuntado('cocina', 1), parrilla: celularApuntado('parrilla', 1), mesero: celularApuntado('mesero', 1), servir: celularApuntado('servir', 1) };
    const avisos = {};
    Object.values(cel).forEach(c => { (avisos[c.rol] = avisos[c.rol] || {})[c.llave] = c.apunte; });
    const T = A_LAS_7, C1 = 'Uno'.padEnd(22, 'a'), C2 = 'Dos'.padEnd(22, 'b'), L = 'Llave'.padEnd(22, 'm');
    const comanda = extra => Object.assign({ id: 'c1', mesa: 5, nombre: '', estado: 'nuevo', creado: T, enviado: T, items: [
        { platoId: 'p3', nombre: 'Costilla', cantidad: 2, estacion: 'asador' }, { platoId: 'p3', nombre: 'Costilla', cantidad: 1, estacion: 'asador' },
        { platoId: 's1', nombre: 'Sopa', cantidad: 1, estacion: 'cocina' }, { platoId: 'b1', nombre: 'Jugo', cantidad: 1, estacion: 'barra' }] }, extra);
    const p = await porteroDePrueba({
        avisos, menu: { mesas: { 5: { nombre: 'Terraza', clave: 'terraza', activa: true } } },
        servicio: { comandas: { c1: comanda(), c2: comanda({ id: 'c2', mesa: 2, items: [{ nombre: 'Jugo', cantidad: 1, estacion: 'barra' }] }), c3: comanda({ id: 'c3', mesa: 0, nombre: 'Ana', items: [{ nombre: 'Sopa', cantidad: 1, estacion: 'cocina' }] }),
                    c4: comanda({ id: 'c4', enviado: T - 3600000 }), c5: comanda({ id: 'c5', estado: 'anulado' }) },
                    llamadas: { mesero: { cuando: T, de: 'parrilla' } }, sesiones: { S1: { id: 'S1', mesa: 5, abierta: true } } },
        pedidosqr: { [C1]: { tipo: 'mesa', mesa: 5, mesaFinal: 5, estado: 'aceptado', resuelto: T - 60000, sesion: 'S1' } }, pases: { [L]: { codigo: C1 } }
    });
    /** Lo que le llegó a cada uno desde la última vez, ya abierto. */
    const llego = () => { const r = {}; p.buzones.splice(0).forEach(b => Object.keys(cel).forEach(k => { if (cel[k].url === b.url) r[k] = cel[k].abrir(b.cuerpo); })); return r; };
    const avisar = (que, rol) => p.visita('POST', '/avisar', Object.assign({ token: p.token(rol || 'mesero') }, que));

    let r = await avisar({ que: 'comanda', id: 'c1' });
    const cabeza = p.buzones[0].cabeza;
    let x = llego();
    comprobar('la parrilla y la cocina, y nadie más', [r.dato, Object.keys(x).sort()], [{ ok: true }, ['cocina', 'parrilla']]);
    comprobar('a cada una lo suyo, con el nombre de la mesa', [x.parrilla.titulo, x.parrilla.cuerpo, x.cocina.cuerpo], ['Terraza', '3 Costilla', '3 Costilla, 1 Sopa']);
    comprobar('y al tocarlo abre su pantalla', [x.parrilla.destino, x.cocina.destino, x.parrilla.icono], ['parrilla.html', 'cocina.html', 'img/app/parrilla-192.png']);
    comprobar('urgente, que es lo que despierta un celular dormido, y sin guardarse más de media hora', [cabeza.Urgency, cabeza.TTL], ['high', '1800']);
    const [jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(cabeza.Authorization).slice(1), [a, b, firma] = jwt.split('.');
    const pub = Buffer.from(k, 'base64url');
    comprobar('firmado con la clave del local', [k === p.env.PUSH_PUBLICA, JSON.parse(Buffer.from(b, 'base64url')).aud, require('crypto').createVerify('SHA256').update(a + '.' + b).verify(
        { key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk', dsaEncoding: 'ieee-p1363' }, Buffer.from(firma, 'base64url'))],
        [true, 'https://fcm.googleapis.com', true]);

    r = await avisar({ que: 'comanda', id: 'c1' });
    comprobar('contado dos veces, suena una', [r.dato.repetido, llego()], [true, {}]);
    await avisar({ que: 'comanda', id: 'c2' });
    comprobar('un jugo no despierta a nadie', llego(), {});
    await avisar({ que: 'comanda', id: 'c3' });
    x = llego();
    comprobar('lo que no va a la parrilla no la despierta', [Object.keys(x), x.cocina.titulo], [['cocina'], 'Ana · para llevar']);
    await avisar({ que: 'comanda', id: 'c4' }); await avisar({ que: 'comanda', id: 'c5' }); await avisar({ que: 'comanda', id: 'nada' });
    comprobar('ni uno de hace una hora, ni uno anulado, ni uno que no existe', llego(), {});

    p.datos.servicio.comandas.c1.ediciones = { e1: { cuando: T, quien: 'x', cambios: [{ plato: 'Costilla', antes: 'completo', ahora: 'sin arroz', donde: 'cocina' }] },
                                               e2: { cuando: T, quien: 'x', cambios: [{ antes: 'Costilla', ahora: 'Pollo Asado', donde: 'asador' }] } };
    await avisar({ que: 'comanda', id: 'c1', edicion: 'e1' });
    x = llego();
    comprobar('un acompañante cambiado, solo a la cocina', [Object.keys(x), x.cocina.titulo, x.cocina.cuerpo], [['cocina'], 'Cambió · Terraza', 'Costilla: completo → sin arroz']);
    await avisar({ que: 'comanda', id: 'c1', edicion: 'e2' });
    x = llego();
    comprobar('una carne cambiada, a las dos', [Object.keys(x).sort(), x.parrilla.cuerpo], [['cocina', 'parrilla'], 'Costilla → Pollo Asado']);

    comprobar('un desconocido no hace sonar nada', [(await avisar({ que: 'comanda', id: 'c3' }, 'extrano')).status, (await p.visita('POST', '/avisar', { que: 'comanda', id: 'c3' })).status,
        (await p.visita('POST', '/avisar', { que: 'comanda', id: 'c3', token: 'inventado' })).status, (await avisar({ que: 'prueba', rol: 'cocina', aparato: cel.cocina.llave }, 'extrano')).status, p.buzones.length], [401, 400, 401, 401, 0]);
    cel.cocina2 = celularApuntado('cocina', 2);
    p.datos.avisos.cocina[cel.cocina2.llave] = cel.cocina2.apunte;
    comprobar('ni alguien del local por un camino raro', [(await avisar({ que: 'comanda', id: '../../contabilidad' })).status, (await avisar({ que: 'llamada', aQuien: 'mesero' }, 'cocina')).status, (await avisar({ que: 'prueba', rol: 'mesero', aparato: cel.mesero.llave })).status, (await avisar({ que: 'x' })).status], [400, 400, 400, 400]);

    await avisar({ que: 'prueba', rol: 'cocina', aparato: cel.cocina2.llave }, 'cocina');
    comprobar('la prueba va solo al aparato que la pidió', Object.keys(llego()), ['cocina2']);
    const prueba = aparato => avisar({ que: 'prueba', rol: 'cocina', aparato }, 'cocina').then(z => z.dato);
    comprobar('y dice la verdad: a uno que no está en la lista no le llega', [await prueba('f'.repeat(24)), llego()], [{ ok: false, motivo: 'sin-apunte' }, {}]);
    p.contestaBuzon = () => 403;
    comprobar('si Google no la quiere, también lo dice', await prueba(cel.cocina2.llave), { ok: false });
    let dice410 = 0; p.contestaBuzon = () => (++dice410 === 1 ? 410 : 201);
    comprobar('un "ya no existe" suelto no lo borra: se pregunta dos veces', [await prueba(cel.cocina2.llave), !!p.datos.avisos.cocina[cel.cocina2.llave], dice410], [{ ok: true }, true, 2]);
    p.contestaBuzon = () => 201; llego();

    /* Suena para quien tiene un plato que hacer. El comensal que pide más o
       llama le sale al mesero en su pantalla, no con un aviso. */
    const AHORA = { '.sv': 'timestamp' };
    const pide = await p.visita('POST', '/mandar', { ['pedidosqr/' + C2]: { tipo: 'mesa', mesa: 5, pase: L, items: [{ platoId: 'p1', nombre: 'Asada', precio: 3.5, cantidad: 2 }], nota: '', creado: AHORA, estado: 'pendiente' },
        [`servicio/clientes/${L}/pedido`]: { codigo: C2, cuando: AHORA } });
    const llama = await p.visita('POST', '/mandar', { [`servicio/clientes/${L}/llama`]: { que: 'cuenta', cuando: AHORA } });
    comprobar('un comensal pide más y pide la cuenta: entra, y no le suena a nadie', [pide.status, llama.status, llego()], [200, 200, {}]);

    /* Un buzón que ya no existe se tira; uno que falla se vuelve a intentar */
    const otra = n => { p.datos.servicio.comandas['d' + n] = comanda({ id: 'd' + n, items: [{ nombre: 'Sopa', cantidad: 1, estacion: 'cocina' }] }); return avisar({ que: 'comanda', id: 'd' + n }); };
    p.contestaBuzon = url => (url === cel.cocina.url ? 410 : 201);
    await otra(1);
    comprobar('suena en los dos celulares de la cocina', Object.keys(llego()).sort(), ['cocina', 'cocina2']);
    comprobar('el aparato que ya no existe se borra de la lista, y solo ese', Object.keys(p.datos.avisos.cocina), [cel.cocina2.llave]);
    let veces = 0;
    p.contestaBuzon = () => (++veces === 1 ? 503 : 201);
    await otra(2);
    comprobar('si el buzón no contesta a la primera, se insiste una vez', [veces, llego().cocina2.cuerpo], [2, '1 Sopa']);

    p.datos.avisos.cocina[cel.cocina2.llave].endpoint = 'https://malo.com/buzon';
    await otra(3);
    comprobar('y a un buzón que no es de los conocidos no se le manda nada', p.cuantas('malo.com'), 0);
    p.env.PUSH_PRIVADA = '';
    comprobar('sin la clave de los avisos, lo demás sigue igual', (await avisar({ que: 'comanda', id: 'c3' })).dato, { ok: false, motivo: 'sin-avisos' });

    const { cifrar } = await import(require('url').pathToFileURL(path.join(RAIZ, 'portero', 'sobre.mjs')).href);
    const sobre = await cifrar({ p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
        'When I grow up, I want to be a watermelon', { privada: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', sal: 'DGv6ra1nlYgDCS1FRnbzlw',
            publica: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8' });
    comprobar('su sobre coincide con el ejemplo oficial, byte por byte', Buffer.from(sobre).toString('base64url'),
        'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
}

/** Quién habla con el portero y quién va directo a la nube. */
async function probarQuienPasaPorElPortero() {
    console.log('\n--- El comensal pasa por la puerta; el local va directo ---');
    const red = redDeMentira({ url: 'https://portero/' });
    const S = red.Sync;
    await S.leer('carta', false); await S.leer('pedidosqr/x', false); await S.todoONada({ 'cupos/1': { a: 1 } });
    comprobar('lo que va sin cuenta le habla al portero, en un solo viaje', red.pedidas.map(x => x.metodo + ' ' + x.url),
        ['GET https://portero/carta.json', 'GET https://portero/pedidosqr/x.json', 'POST https://portero/mandar']);
    red.pedidas.length = 0;
    await S.leer('menu', true); await S.enviar('servicio/comandas/c1', { id: 'c1' }, 'PUT'); await S.todoONada({ a: 1 }, true);
    comprobar('lo del local, a la nube y con su cuenta', red.pedidas.filter(x => !/^https:\/\/nube\/.*auth=uno$/.test(x.url)).length, 0);
    red.pedidas.length = 0;
    red.contesta = () => ({ status: 503, texto: '' });
    let r = null;
    S.avisar({ que: 'comanda', id: 'c1' }, 4).then(x => { r = x; });
    await red.pasa(60000);
    comprobar('avisar insiste unas veces y se rinde: el pedido ya está en la nube', [r, red.pedidas.map(x => x.url)], [false, Array(4).fill('https://portero/avisar')]);
    red.pedidas.length = 0;
    red.contesta = () => ({ status: 401, texto: '' });
    comprobar('si le dicen que no, no insiste', [await S.avisar({ que: 'comanda', id: 'c1' }, 4), red.pedidas.length], [false, 1]);

    const sin = redDeMentira();
    await sin.Sync.leer('menu', false); await sin.Sync.todoONada({ a: 1 }); await sin.Sync.avisar({ que: 'comanda', id: 'c1' });
    comprobar('sin portero, todo como antes: directo y sin avisos', [sin.Sync.conPortero, sin.pedidas.map(x => x.metodo + ' ' + x.url)], [false, ['GET https://nube/menu.json', 'PATCH https://nube/.json']]);

    // Lo que del local se leía sin cuenta ahora la lleva: la nube ya no se lo da a cualquiera
    const sueltas = [];
    ['comanda', 'servicio', 'store', 'panel', 'estacion', 'servir'].forEach(f => fuente(`js/${f}.js`).split('\n').forEach((l, i) => {
        if (/(Sync|Red|Nube)\.leer\(\s*('[^']*'|[\w.]+)\s*\)/.test(l)) sueltas.push(f + ':' + (i + 1));
    }));
    comprobar('ninguna pantalla del local pregunta sin su cuenta', sueltas, []);

    // Cuándo cuenta el celular del mesero que hay algo nuevo
    nubeLimpia();
    const cel = celular('mesero');
    const contado = [];
    cel.ctx.Sync.avisar = async (que, veces) => { contado.push([que, veces]); return true; };
    const id = cel.corre(`Servicio.enviarComanda({ mesa: 4, origen: 'mesero', items: [{ ...Store.findPlato('p5'), platoId: 'p5', cantidad: 1 }] })`).id;
    await respirar(); await cel.corre('Servicio.vaciarCola()');
    comprobar('cuando el pedido ya está en la nube, se avisa: una vez, y sin mandar el texto', contado, [[{ que: 'comanda', id, edicion: '' }, 4]]);
    contado.length = 0;
    cel.corre(`Servicio.anularComanda('${id}', 'prueba')`);
    await respirar(); await cel.corre('Servicio.vaciarCola()');
    comprobar('anular sigue igual que siempre: ni avisa ni cambia', [contado, sacarDeNube(`servicio/comandas/${id}/estado`)], [[], 'anulado']);
}

/** Lo que tiene que coincidir en varios archivos, o el portero no sirve de nada. */
function probarElPorteroMontado() {
    console.log('\n--- El portero, montado entero o sin montar ---');
    const ctx = vm.createContext({ console });
    vm.runInContext(fuente('js/menu-data.js'), ctx);
    const [url, clave, nubeUrl, llaveWeb] = vm.runInContext('[PORTERO.url, PUSH.clave, FIREBASE.databaseURL, FIREBASE.apiKey]', ctx);
    const w = JSON.parse(fuente('portero/wrangler.json'));
    comprobar('el portero y la página usan la misma nube', [w.vars.BD, w.vars.LLAVE_WEB], [nubeUrl.replace(/\/$/, ''), llaveWeb]);
    comprobar('y la misma clave de avisos', w.vars.PUSH_PUBLICA, clave);
    comprobar('la configuración no lleva ninguna clave secreta', Object.keys(w.vars).filter(k => /CLAVE|PRIVADA|CORREO/.test(k)), []);

    const puesto = !/EL_UID_DEL_PORTERO/.test(fuente('firebase-rules.json'));
    comprobar('las reglas, la dirección y la clave van juntas (falta correr portero/montar.js)', [/^https:\/\/[a-z0-9.-]+$/.test(url), puesto, clave.length], [true, true, 87]);
    const sin = ['index', 'comanda', 'cocina', 'parrilla', 'servir', 'panel'].filter(f => !fuente(f + '.html').includes(` ${url || 'https://nada'};`));
    comprobar('y las seis páginas lo dejan pasar', sin, []);
    comprobar('la cuenta del portero no es la de nadie del local', Object.values(cuentasDelEquipo()).filter(a => a.uid === uidDelPortero()).length, 1);
}

/** El apunte de este aparato cuando cambia quién lo usa. */
async function probarQueElAparatoCambiaDeManos() {
    console.log('\n--- Un celular que cambia de manos avisa a quien lo lleva ahora ---');
    const enviado = [], guardado = {};
    let n = 0, sus = null, rol = 'cocina', cerradas = 0;
    const registro = {
        pushManager: {
            getSubscription: async () => sus,
            subscribe: async () => (sus = { endpoint: 'https://fcm.googleapis.com/' + ++n, options: {}, toJSON: () => ({ keys: { p256dh: 'a', auth: 'b' } }), unsubscribe: async () => { sus = null; } })
        },
        getNotifications: async () => [{ close() { cerradas++; } }]
    };
    const ctx = vm.createContext({
        console, crypto: globalThis.crypto, TextEncoder, Uint8Array, atob, btoa, Date, JSON, Promise, setInterval() {}, setTimeout, window: { PushManager: 1 }, location: { pathname: '/menu-carbon/cocina.html' },
        PUSH: { clave: 'AAAA' }, Notification: { permission: 'granted' }, navigator: { userAgent: 'Android', serviceWorker: { ready: Promise.resolve(registro) } },
        document: { addEventListener() {}, getElementById: () => null },
        localStorage: { getItem: k => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; }, removeItem: k => { delete guardado[k]; } },
        Sync: { activo: true, rolSesion: () => rol, correoSesion: () => 'x', fallo: () => '', enviar: async (rama, valor) => { enviado.push((valor ? 'pone ' : 'borra ') + rama.split('/')[1]); return { ok: true }; } }
    });
    vm.runInContext(fuente('js/aviso.js') + ';globalThis.Aviso = Aviso;', ctx);
    const A = ctx.Aviso;

    await A.revisar('cocina');
    comprobar('sin haberlo activado nadie, no se apunta solo', [enviado, A.estado()], [[], 'apagado']);
    await A.activar('cocina'); await A.revisar('cocina'); await A.revisar('cocina');
    comprobar('activado, se apunta una vez y no en cada mirada', [enviado.splice(0), A.estado()], [['pone cocina'], 'encendido']);
    await A.revisar('mesero');
    comprobar('entra el mesero en ese celular: deja de ser de la cocina', enviado.splice(0), ['pone mesero', 'borra cocina']);
    await A.soltar();
    comprobar('al salir de la cuenta ya no recibe nada', [sus, A.estado()], [null, 'apagado']);
    await A.revisar('mesero');
    comprobar('y al volver a entrar se apunta solo', [enviado.splice(0), A.estado()], [['pone mesero', 'borra mesero'], 'encendido']);
    await A.recoger();
    comprobar('abrir la pantalla recoge los avisos que quedaron', cerradas, 1);
    await A.apagar(); await A.revisar('mesero');
    comprobar('apagado a mano, se queda apagado', [enviado, A.estado()], [['borra mesero'], 'apagado']);
}

/** El botón: que nunca se quede muerto, conteste lo que conteste el navegador. */
async function probarElBotonDeAvisos() {
    console.log('\n--- El botón de las notificaciones: siempre hay cómo volver a intentarlo ---');
    const montar = async op => {
        op = Object.assign({ rol: 'cocina', pagina: 'cocina.html', permiso: 'default', ua: 'Android', boton: true }, op);
        const guardado = op.guardado || {}, oye = {}, toques = [], dicho = [], enviado = [], preguntas = [], sitio = [];
        let cadaRato, sus = op.suscrito ? {} : null;
        const b = op.boton && { hidden: true, dataset: {}, className: '', innerHTML: '', disabled: false, addEventListener: (_, f) => toques.push(f), after() {} };
        const quitar = { hidden: true, addEventListener: (_, f) => { quitar.pulsa = f; } };
        const buzon = () => ({ endpoint: 'https://fcm.googleapis.com/1', options: {}, toJSON: () => ({ keys: { p256dh: 'a', auth: 'b' } }), unsubscribe: async () => { sus = null; } });
        const registro = { pushManager: { getSubscription: async () => sus, subscribe: async () => (sus = buzon()) }, getNotifications: async () => [] };
        if (sus) sus = buzon();
        const Notification = { permission: op.permiso, requestPermission: () => new Promise(si => preguntas.push(v => { Notification.permission = v; si(v); })) };
        const ctx = vm.createContext({
            console, crypto: globalThis.crypto, TextEncoder, Uint8Array, atob, btoa, Date, JSON, Promise, Notification,
            setInterval: f => { cadaRato = f; }, setTimeout: (f, ms) => setTimeout(f, ms > 60000 ? 60000 : ms >= 10000 ? 5 : ms).unref(), confirm: () => true, toast: t => dicho.push(t),
            window: { PushManager: 1, matchMedia: () => ({ matches: !!op.instalada }) }, location: { pathname: '/menu-carbon/' + op.pagina }, PUSH: { clave: 'AAAA' },
            navigator: { userAgent: op.ua, serviceWorker: { ready: op.sinAyudante ? new Promise(() => {}) : Promise.resolve(registro) } },
            document: { hidden: false, createElement: () => quitar, addEventListener: (que, f) => { oye[que] = f; }, getElementById: id => id === 'btn-avisos' ? b : { before: () => sitio.push(id) } },
            localStorage: { getItem: k => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; }, removeItem: k => { delete guardado[k]; } },
            Sync: { activo: true, rolSesion: () => op.rol, correoSesion: () => 'x', fallo: () => '', avisar: async x => { enviado.push(x.que); return op.contesta && op.contesta.length ? op.contesta.shift() : { ok: true }; },
                    enviar: async (rama, valor) => { enviado.push((valor ? 'pone ' : 'borra ') + rama.split('/')[1]); return { ok: true }; } }
        });
        vm.runInContext(fuente('js/aviso.js'), ctx);
        const reposa = async () => { for (let i = 0; i < 6; i++) await new Promise(x => setTimeout(x, 4)); };
        oye.DOMContentLoaded(); await reposa();
        return { b, quitar, dicho, enviado, preguntas, guardado, Notification, sitio, op, reposa, suscrito: () => !!sus, texto: () => (b.innerHTML || '').replace(/<\/?b>/g, '').replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim(),
            pulsa: async () => { if (!b.disabled) toques.forEach(f => f()); await reposa(); }, rato: async () => { cadaRato(); await reposa(); }, vuelve: async () => { oye.visibilitychange(); await reposa(); } };
    };

    let c = await montar();
    comprobar('en la cocina dice qué hacer, encima de los pedidos', [c.b.hidden, /^Pulsa aquí para activar las notificaciones/.test(c.texto()), c.sitio], [false, true, ['tablero']]);

    // Lo que le pasó al gerente: ni permitió ni rechazó
    await c.pulsa();
    comprobar('la pregunta sin contestar no deja el botón muerto', [c.b.disabled, c.texto()], [false, 'Toca Permitir en la pregunta que salió ¿No la ves? Pulsa aquí otra vez']);
    await c.pulsa();
    comprobar('y pulsarlo pregunta otra vez', c.preguntas.length, 2);
    c.preguntas[1]('default'); await c.reposa();
    comprobar('si la cerró, se lo dice y puede seguir', [c.b.disabled, /^Faltó tocar Permitir\. Pulsa aquí otra vez/.test(c.texto())], [false, true]);
    await c.pulsa(); c.preguntas[2]('granted'); await c.reposa();
    comprobar('al permitir queda activado, se prueba una vez y dice cómo fue', [c.enviado, c.b.className, /^La de prueba ya se entregó. ¿No sonó\?/.test(c.texto()), /Chrome → Batería → Sin restricciones/.test(c.texto()), c.quitar.hidden],
        [['pone cocina', 'prueba'], 'srv-avisos puesto', true, true, false]);
    c.preguntas[0]('granted'); await c.reposa();
    comprobar('la primera pregunta, que contesta tarde, no lo hace dos veces', c.enviado.length, 2);

    c = await montar(); await c.pulsa(); await c.pulsa(); c.preguntas[0]('granted'); await c.reposa(); await c.rato();
    comprobar('si solo contesta la primera pregunta, también queda', c.enviado, ['pone cocina', 'prueba']);

    // Puesta de antes: abajo, y se puede volver a probar. Decir que suena sin saberlo es lo que no puede pasar
    const PUESTO = { permiso: 'granted', suscrito: true, guardado: { menu_aviso_apunte: JSON.stringify({ rol: 'cocina', nombre: 'x', cuando: Date.now() }) } };
    c = await montar({ ...PUESTO, guardado: { ...PUESTO.guardado } });
    comprobar('al abrir la pantalla se apunta otra vez, por si en la nube se había borrado', [c.enviado, c.sitio, /^Notificaciones activadas/.test(c.texto())], [['pone cocina', 'borra cocina'], ['btn-instalar'], true]);
    await c.vuelve(); await c.vuelve();
    comprobar('pero no cada vez que se enciende', c.enviado.length, 2);
    c.op.contesta = [{ ok: false, motivo: 'sin-apunte' }, { ok: true }]; c.enviado.length = 0;
    await c.pulsa();
    comprobar('si ese buzón ya no sirve pide otro y prueba de nuevo, sin moverse de sitio', [c.enviado.filter(x => x === 'prueba').length, c.enviado.includes('pone cocina'), /ya se entregó/.test(c.texto()), c.sitio], [2, true, true, ['btn-instalar']]);
    c.op.contesta = [{ ok: false }]; await c.pulsa();
    comprobar('si no se pudo mandar, no dice que sí', [c.b.className, /no se pudo mandar/.test(c.texto())], ['srv-avisos trabado', true]);
    c.op.contesta = [false]; await c.pulsa();
    comprobar('y si se durmió antes de saberlo, tampoco', [/entregó/.test(c.texto()), /^¿No sonó la de prueba\?/.test(c.texto())], [false, true]);
    c.enviado.length = 0; await c.quitar.pulsa(); await c.reposa();
    comprobar('y se pueden quitar', [c.enviado, c.suscrito(), c.quitar.hidden, /^Pulsa aquí/.test(c.texto())], [['borra cocina'], false, true, true]);

    // Chrome la bloquea por su cuenta cuando se cierra varias veces
    c = await montar({ permiso: 'denied', guardado: { menu_aviso_quiere: '1' } });
    comprobar('bloqueada: dice los pasos de ese celular, y el botón vive', [c.b.disabled, /Controles del sitio/.test(c.texto()), /Permisos → Notificaciones → Permitir/.test(c.texto()), /se activan solas/.test(c.texto())], [false, true, true, true]);
    c.Notification.permission = 'granted'; await c.rato();
    comprobar('al permitirla en los ajustes se activa sola', [c.enviado, c.b.className], [['pone cocina', 'prueba'], 'srv-avisos puesto']);
    const pasos = [];
    for (const [ua, instalada] of [['Android', true], ['iPhone', true], ['Windows', false]]) pasos.push((await montar({ permiso: 'denied', ua, instalada })).texto());
    comprobar('y en cada aparato son otros', [/icono de esta aplicación/.test(pasos[0]), /Ajustes del iPhone/.test(pasos[1]), /izquierda de la dirección/.test(pasos[2])], [true, true, true]);

    c = await montar({ guardado: { menu_aviso_quiere: '1' } });
    comprobar('si recargó a medias, se acuerda de que faltaba', /^Faltó tocar/.test(c.texto()), true);
    c = await montar({ permiso: 'granted' }); await c.rato();
    comprobar('con permiso pero sin haberlo pulsado, no se activa por su cuenta', [c.enviado, /^Pulsa aquí/.test(c.texto())], [[], true]);
    c = await montar({ permiso: 'granted', sinAyudante: true }); await c.pulsa(); await c.reposa(); await c.reposa();
    comprobar('si la aplicación no termina de instalarse, no se queda esperando', [c.b.disabled, c.dicho.length, c.enviado], [false, 1, []]);

    // Solo quien hace un plato
    const ve = [];
    for (const [rol, pagina] of [['parrilla', 'parrilla.html'], ['mesero', 'cocina.html'], ['servir', 'parrilla.html'], ['gerente', 'cocina.html'], ['gerente', 'parrilla.html'], [null, 'cocina.html']]) ve.push(!(await montar({ rol, pagina })).b.hidden);
    comprobar('lo ven la parrilla, la cocina y el gerente en esas pantallas; nadie más', ve, [true, false, false, true, true, false]);
    comprobar('la comanda y la de servir no lo tienen', ['comanda', 'servir', 'cocina', 'parrilla'].map(f => /id="btn-avisos"/.test(fuente(f + '.html'))), [false, false, true, true]);
    const MIO = { menu_aviso_apunte: JSON.stringify({ rol: 'cocina', nombre: 'x', cuando: Date.now() }) };
    c = await montar({ rol: 'mesero', pagina: 'comanda.html', boton: false, permiso: 'granted', suscrito: true, guardado: { ...MIO } });
    const g = await montar({ rol: 'gerente', pagina: 'comanda.html', boton: false, permiso: 'granted', suscrito: true, guardado: { ...MIO } });
    comprobar('si el mesero toma el celular de la cocina, deja de sonarle; al gerente no', [c.suscrito(), g.suscrito()], [false, true]);
}

async function probarRecepcionDeAvisos() {
    console.log('\n--- El celular siempre enseña lo que le llega ---');

    const a = ayudante();

    const mostradas = [];
    const abiertas = [];
    a.registro.showNotification = (titulo, op) => {
        mostradas.push({ titulo, ...op });
        return Promise.resolve();
    };
    a.clientes.push({ url: 'https://nisocopia.github.io/menu-carbon/cocina.html', focus() { abiertas.push('enfocada'); } });

    const empujar = async datos => {
        mostradas.length = 0;
        let esperando;
        a.oyentes.push({
            data: datos === undefined ? null : { json: () => datos },
            waitUntil: p => { esperando = p; }
        });
        await esperando;
        return mostradas[0];
    };

    const normal = await empujar({ titulo: 'Cocina', cuerpo: 'M4 · 2PO', destino: 'cocina.html' });
    comprobar('enseña el título que le mandan', normal.titulo, 'Cocina');
    comprobar('y el texto', normal.body, 'M4 · 2PO');

    /* LO IMPORTANTE. Al aceptar los avisos se prometió enseñar TODOS.
       Un aviso que llegue vacío o roto no puede quedarse sin mostrar: si
       se incumple, el navegador deja de repartirlos y no dice por qué. */
    const vacio = await empujar(undefined);
    comprobar('un aviso vacío también se enseña', !!vacio, true);
    comprobar('con un texto que sirva de algo', /pedido/i.test(vacio.titulo + vacio.body), true);

    /* Seis mesas seguidas no pueden ser seis avisos apilados: taparían
       la pantalla y el celular tardaría medio minuto en callarse. */
    comprobar('los avisos del mismo tipo se pisan en vez de apilarse', normal.tag, 'pedido');
    comprobar('pero vuelve a sonar en cada uno', normal.renotify, true);

    /* Un aviso que se desvanece a los cinco segundos mientras la cocina
       tiene las manos en la plancha no lo ve nadie. */
    comprobar('no se va solo: espera a que alguien lo toque', normal.requireInteraction, true);
    comprobar('y vibra', Array.isArray(normal.vibrate), true);

    /* El que pisa cuenta lo que tapó: si no, seis mesas parecerían una */
    const puestas = [];
    a.registro.getNotifications = async ({ tag }) => puestas.filter(n => n.tag === tag);
    const mostrar = a.registro.showNotification;
    a.registro.showNotification = (titulo, op) => {
        puestas.splice(0, puestas.length, ...puestas.filter(n => n.tag !== op.tag), { titulo, ...op, close() { puestas.splice(puestas.indexOf(this), 1); } });
        return mostrar(titulo, op);
    };
    const pisa = empujar;
    await pisa({ titulo: 'Mesa 5', cuerpo: '2 Costilla', grupo: 'pedido', destino: 'cocina.html' });
    const segundo = await pisa({ titulo: 'Mesa 3', cuerpo: '1 Pollo', grupo: 'pedido', destino: 'cocina.html' });
    comprobar('con otro esperando, se ven los dos', [segundo.titulo, segundo.body], ['Mesa 3 y 1 más', 'Mesa 3: 1 Pollo\nMesa 5: 2 Costilla']);
    for (let i = 0; i < 8; i++) await pisa({ titulo: 'Mesa ' + i, cuerpo: 'x', grupo: 'pedido', destino: 'cocina.html' });
    comprobar('con muchos, los cinco últimos y cuántos son', [puestas[0].titulo, puestas[0].body.split('\n').length], ['Mesa 7 y 9 más', 5]);
    comprobar('el timbre no se suma: vale el último', (await pisa({ titulo: 'Te llaman', cuerpo: 'x', grupo: 'llamada' })).titulo, 'Te llaman');

    a.clientes[0].visibilityState = 'visible';
    const mirando = await pisa({ titulo: 'Mesa 1', cuerpo: 'x', grupo: 'pedido', destino: 'cocina.html' });
    comprobar('con la pantalla delante ya suena ella: el aviso sale mudo y se quita', [mirando.silent, mirando.requireInteraction, puestas.filter(n => n.tag === 'pedido').length], [true, undefined, 0]);
    comprobar('la de otra pantalla sí suena', (await pisa({ titulo: 'Mesa 1', cuerpo: 'x', grupo: 'mesas', destino: 'comanda.html' })).silent, undefined);
    comprobar('y la prueba también, que es para oírla', (await pisa({ titulo: 'Prueba', cuerpo: 'x', grupo: 'prueba', destino: 'cocina.html' })).silent, undefined);

    console.log('\n--- Y al tocarlo abre la pantalla que toca ---');

    let cerrada = false;
    let esperando;
    a.oyentes.notificationclick({
        notification: { close: () => { cerrada = true; }, data: { destino: 'cocina.html' } },
        waitUntil: p => { esperando = p; }
    });
    await esperando;

    comprobar('el aviso se cierra al tocarlo', cerrada, true);
    /* Si ya está abierta se trae al frente. Dos pestañas de la misma
       cocina son dos tableros que mirar, y el pedido está en el otro. */
    comprobar('trae al frente la que ya estaba abierta', abiertas, ['enfocada']);
    comprobar('sin abrir una segunda', a.abiertasNuevas, []);
}

function probarPermisosDeAvisos() {
    console.log('\n--- La nube solo deja apuntar lo que es ---');

    const crudo = fuente('firebase-rules.json');

    /* NADA DE COMENTARIOS AQUÍ DENTRO.

       Firebase no lee este archivo como un texto con notas: cada clave
       es el nombre de una rama de la base. Una línea `"//": "explicación"`
       no es un comentario — es una rama que se llama `//`, y su valor
       tendría que ser un objeto. La consola la rechaza entera con
       "Expected '{'" y señalando una línea que no dice nada.

       Ya pasó una vez. Las explicaciones van en FIREBASE.md, que es
       donde se pueden escribir sin romper nada. */
    const comentarios = (crudo.match(/^\s*"\/\/\d*"\s*:/gm) || []).length;
    comprobar('las reglas no llevan comentarios: Firebase los lee como ramas',
        comentarios, 0);

    let reglas = null;
    try { reglas = JSON.parse(crudo); } catch (e) { /* lo dice la comprobación */ }
    comprobar('y son un JSON que se puede guardar tal cual', !!reglas, true);
    if (!reglas) return;

    const avisos = reglas.rules.avisos;
    const aparato = avisos.$rol.$aparato;

    comprobar('existe la rama de los avisos', !!avisos, true);

    /* Leerlos es saber a qué aparatos se puede hacer sonar. Solo el
       gerente, que es con quien entra el que los manda. */
    comprobar('solo los leen el gerente y el portero, que es quien avisa', avisos['.read'],
        `auth != null && (auth.uid == 'fbdIzi6tOwhwJwQR6xY0MLUz4UE3' || auth.uid == '${uidDelPortero()}')`);

    // Cualquier cuenta del local apunta la suya, pero solo la suya:
    // el nombre del sitio sale de la direccion del buzon, que no se sabe.

    /* "auth != null" no basta: Firebase deja que cualquiera se cree una
       cuenta con la apiKey, que es pública. Tiene que ser una de las cinco. */
    const LOCAL = ['fbdIzi6tOwhwJwQR6xY0MLUz4UE3', 'YHeMmcUbMFdsPQrIcvT561FDunt1',
                   'rgi36tpn1KNHeDEqJN17dpbWguy2', '0elTDMQYcHSZYZHHyZ4i3RFPQEo1',
                   'eYL6FEUszadeWbFcVLSVLDswWVs2'];
    const soloDelLocal = r => typeof r === 'string' && r.startsWith('auth != null && (') &&
        LOCAL.every(u => r.includes(`auth.uid == '${u}'`)) &&
        r.split("auth.uid == '").length - 1 === LOCAL.length;
    const delPortero = ` || (auth.uid == '${uidDelPortero()}' && !newData.exists())`;
    comprobar('el personal del local apunta la suya, no una cuenta cualquiera',
        aparato['.write'].includes(delPortero) && soloDelLocal(aparato['.write'].replace(delPortero, '')), true);

    comprobar('un apunte sin buzón no entra',
        /hasChildren\(\['endpoint', 'p256dh', 'auth', 'creado'\]\)/.test(aparato['.validate']), true);
    comprobar('el buzón tiene que ser una dirección segura',
        /beginsWith\('https:\/\/'\)/.test(aparato.endpoint['.validate']), true);

    /* Este es el único sitio donde escribe una cuenta que no es la del
       gerente, así que no puede entrar nada que no esté en la lista. */
    comprobar('un campo que no está en la lista no entra', aparato.$otro['.validate'], false);
}

/**
 * Sonar tarda, y en ese rato puede entrar otro pedido.
 *
 * Es el mismo error de siempre disfrazado: si al terminar el pitido se
 * diera por avisado TODO lo que hay en la lista, el pedido que entró a
 * mitad quedaría anunciado por un tono que sonó antes de que existiera.
 * Nadie lo habría oído y nadie volvería a intentarlo.
 */
async function probarPedidoQueEntraMientrasSuena() {
    console.log('\n--- Un pedido que entra mientras suena el anterior ---');
    const p = pantallaEstacion('cocina');
    const { corre } = p;

    const meter = id => corre(`(() => {
        const t = Servicio.getComandas();
        t['${id}'] = { id: '${id}', sesion: 's', mesa: 3, creado: 1, estado: 'nuevo',
            items: [{ uid: 'u${id}', platoId: 'p5', nombre: 'Pollo Asado',
                      cantidad: 1, precio: 3.5, estacion: 'asador', sin: [] }] };
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);

    p.dejarSonar(true);
    p.retener(true);

    // Empieza a sonar por el primero y se queda a medias
    meter('a');
    const sonando = corre('revisarNovedades()');
    await respirar();
    comprobar('el primero está sonando', p.sonadas(), 1);

    // Justo en ese hueco entra el segundo
    meter('b');
    corre('revisarNovedades()');
    await respirar();
    comprobar('el segundo no suena encima', p.sonadas(), 1);

    // Termina el primer tono
    p.soltar();
    await sonando;
    await respirar();

    comprobar('el primero queda anunciado', corre(`avisadas.has('a')`), true);
    comprobar('el segundo NO, porque ese tono no era suyo', corre(`avisadas.has('b')`), false);
    comprobar('y sigue esperando su propio aviso', corre('porAvisar.size'), 1);

    // Y lo consigue en cuanto pasa la pausa
    p.retener(false);
    corre('sonandoHasta = 0');
    await corre('intentarAvisar()');
    comprobar('que acaba sonando', p.sonadas(), 2);
    comprobar('sin dejar nada pendiente', corre('porAvisar.size'), 0);
}

/**
 * El aviso vivía dentro de la función que dibuja el tablero, y a mitad
 * de camino. Cualquier fallo dibujando se llevaba la alarma por delante
 * sin que nadie se enterara. Ahora avisar va primero y no depende de
 * que el dibujo salga bien.
 */
async function probarAvisoIndependienteDelDibujo() {
    console.log('\n--- Avisar no depende de que el tablero se dibuje ---');
    const p = pantallaEstacion('cocina');
    const { corre } = p;

    p.dejarSonar(true);
    corre(`(() => {
        const t = Servicio.getComandas();
        t.roto = { id: 'roto', sesion: 's', mesa: 1, creado: 1, estado: 'nuevo',
                   items: [{ uid: 'z', platoId: 'p5', nombre: 'Pollo Asado',
                             cantidad: 1, precio: 3.5, estacion: 'asador', sin: [] }] };
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);

    // Se rompe el dibujo a propósito
    corre(`pintarRed = () => { throw new Error('tablero roto'); }`);

    let reventó = false;
    try { await corre('alLlegarDatos()'); } catch (e) { reventó = true; }
    await respirar();

    comprobar('el tablero revienta', reventó, true);
    comprobar('pero el aviso salió igual', p.sonadas(), 1);
}

function probarEscaleraDeTurnos() {
    console.log('\n--- El orden se ve de lejos, sin leer el número ---');
    const { corre } = pantallaEstacion('asador');
    corre(`const C = ${PEDIDO_CONFUSO}`);

    const clases = turno =>
        corre(`tarjeta(Object.assign({}, C), ${turno})`)
            .match(/class="ticket ([^"]*)"/)[1].trim().replace(/\s+/g, ' ');

    comprobar('el primero va encendido y avisa',   clases(1), 'turno-1 ahora');
    comprobar('el segundo baja un punto',          clases(2), 'turno-2');
    comprobar('el tercero otro punto',             clases(3), 'turno-3');
    comprobar('del cuarto en adelante, todos igual', clases(4), 'turno-4');
    comprobar('el séptimo también',                clases(7), 'turno-4');

    // Lo ya resuelto se pliega abajo sin puesto en la fila
    comprobar('lo plegado no entra en la escalera', clases(0), '');

    /* Con el reloj no se juega: el CSS le devuelve el brillo entero a lo
       que lleva 25 minutos, esté donde esté en la fila. */
    const css = fuente('css/servicio.css');
    comprobar('y un pedido de 25 minutos nunca se apaga',
        /\.ticket\.roja\s*\{\s*opacity:\s*1;/.test(css), true);
}

function pantallaComanda() {
    const guardado = {};
    const elementos = {};

    const nodo = id => elementos[id] || (elementos[id] = {
        id, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
        dataset: {}, style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        addEventListener() {}, focus() {}, closest: () => null, querySelectorAll: () => []
    });

    const ctx = vm.createContext({
        console, Date, Math, JSON, Promise, Number, String, Array, Object, isNaN, parseFloat, parseInt,
        crypto: globalThis.crypto, btoa: globalThis.btoa, URL, URLSearchParams,
        Sync: {
            activo: true, haySesion: () => true, correoSesion: () => 'mesa@carbon.local',
            uidSesion: () => 'u', rolSesion: () => 'mesero',
            escuchar: () => (() => {}), leer: async () => undefined,
            guardar: async () => true, parchear: async () => true, agregar: async () => true,
            reclamar: async () => ({ ok: true, status: 200 }),
            enviar: async () => ({ ok: true, status: 200 }),
            ramaViva: () => true, desdeUltimoContacto: () => 0, fallo: () => '',
            salir() {}, entrar: async () => ({})
        },
        document: { getElementById: nodo, addEventListener() {}, querySelectorAll: () => [],
                    createElement: () => nodo('tmp') },
        window: { addEventListener() {}, scrollTo() {} },
        setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
        confirm: () => true, alert() {}, prompt: () => '',
        localStorage: {
            getItem: k => (k in guardado ? guardado[k] : null),
            setItem: (k, v) => { guardado[k] = String(v); },
            removeItem: k => { delete guardado[k]; }
        }
    });

    ['js/menu-data.js', 'js/store.js', 'js/servicio.js', 'js/comanda.js']
        .forEach(f => vm.runInContext(fuente(f), ctx));
    vm.runInContext('CFG = Store.getConfig()', ctx);

    const corre = e => vm.runInContext(e, ctx);

    /* Enviar dejó de ser instantáneo: antes de escribir nada le pregunta
       a la nube si las costillas siguen ahí. Una prueba que no espere esa
       vuelta mira el pedido antes de que exista. */
    corre.esperando = async e => {
        const r = corre(e);
        await new Promise(res => setTimeout(res, 20));
        return r;
    };

    return { nodo, corre };
}

/* Desde que se pregunta de qué es la menestra, un pedido con platos que
   la llevan no sale sin pasar por "¿cuántos con menestra de lenteja?".
   Las pruebas de otras cosas la contestan antes de enviar como lo haría
   el mesero —"ninguna", o "todas"—, con la misma hoja de la pantalla. Lo
   contestado vale para el enviar() que va justo detrás. */
const todasDe = (corre, clase) => corre(`(() => {
    if (!borrador.some(menestraContada) && !borrador.some(faltaMenestra)) return;
    preguntarMenestra();
    todasDeLenteja(${clase === 'lenteja'});
    const p = pregunta;
    cerrarPregunta();
    aplicarMenestra(p);
})()`);

async function probarTomarPedido() {
    console.log('\n--- Tomando un pedido para llevar en la pantalla ---');
    const { nodo, corre } = pantallaComanda();

    corre('verLlevarNuevo()');

    comprobar('el pie sale de una, para poder escribir el nombre', nodo('pie-mesa').hidden, false);
    comprobar('y pide el nombre antes que nada',
        /Escribe el nombre/.test(nodo('btn-enviar').innerHTML), true);

    const filas = () => corre(`borrador.map(i => i.nombre)`);
    const platos = ['p5', 'p1', 'p2', 'p3', 'b3', 'r1'];
    const esperado = [];
    let estable = true;

    platos.forEach(id => {
        const antes = filas();
        corre(`agregarAlBorrador(Store.findPlato('${id}'), 1)`);
        const ahora = filas();
        // Lo que ya estaba tiene que seguir en el mismo orden y sitio
        if (JSON.stringify(ahora.slice(0, antes.length)) !== JSON.stringify(antes)) estable = false;
        esperado.push(Store_nombre(corre, id));
    });

    comprobar('ninguna fila se mueve de sitio al agregar', estable, true);
    comprobar('están los 6 platos y ninguno se borró', filas().length, 6);
    comprobar('en el orden en que se tocaron', filas(), esperado);

    // La tarrina se ve pero no vive en el borrador: si viviera, volvería
    // a reordenar la lista en cada plato nuevo.
    comprobar('la tarrina NO está en el borrador',
        corre(`borrador.some(i => i.platoId === 't1')`), false);
    comprobar('pero sí se ve en la lista',
        /Tarrina/.test(nodo('borrador').innerHTML), true);

    // 1 pollo (0.25) + 1 carne (0.25) = 2 tarrinas. El resto no lleva.
    const suma = 3.5 + 3.5 + 4 + 5.5 + 0.5 + 1.5 + 0.5;
    comprobar('y sí se cobra en el total', nodo('borrador-total').textContent, '$' + suma.toFixed(2));

    comprobar('sin nombre no deja enviar', nodo('btn-enviar').disabled, true);
    corre(`nombreLlevar = 'Carlos'; pintarPie()`);
    comprobar('con nombre ya dice Enviar',
        /Enviar/.test(nodo('btn-enviar').innerHTML) && !nodo('btn-enviar').disabled, true);

    // La menestra se contesta al final: los cuatro de frejol
    todasDe(corre, 'frejol');

    await corre.esperando('enviar()');
    const c = corre('Object.values(Servicio.getComandas())[0]');
    comprobar('la comanda sale con el nombre', c.nombre, 'Carlos');
    comprobar('y con sus 2 tarrinas',
        (c.items.find(i => i.platoId === 't1') || {}).cantidad, 2);
    comprobar('todo lo del pedido va marcado para llevar',
        c.items.every(i => i.llevar), true);
}

const Store_nombre = (corre, id) => corre(`Store.findPlato('${id}').nombre`);


/* ============================================================
   LA PANTALLA DEL QUE SIRVE

   El turno es lo que reemplaza a marcar los cubiertos: si va por el 8,
   del 1 al 7 ya estan puestos. Por eso NO se renumera cuando una mesa
   se va — perderia la referencia a mitad del servicio.
   ============================================================ */

function probarTurnosDeMesa() {
    console.log('\n--- El turno de cada mesa, para el que pone los cubiertos ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    /* Se siembran las mesas tal como quedan tras cobrar: la sesion
       cerrada guarda cuando se cerro, que es lo que decide si el local
       llego a quedarse vacio. */
    const sembrar = ses => corre(
        `localStorage.setItem('srv_sesiones', ${JSON.stringify(JSON.stringify(ses))})`);

    const T = 1000000;
    const ses = (id, mesa, min, cerrado) => ({
        id, mesa, abierta: !cerrado, creado: T + min * 60000,
        cerrado: cerrado ? T + cerrado * 60000 : null
    });

    // Mesa 3 primero, mesa 4 despues
    sembrar({ s3: ses('s3', 3, 0), s4: ses('s4', 4, 5) });
    comprobar('la primera mesa es la 1 y la segunda la 2',
        corre('[Servicio.turnosDeSesion().s3, Servicio.turnosDeSesion().s4]'), [1, 2]);

    // Se cobra la mesa 3: la 4 NO se renumera
    sembrar({ s3: ses('s3', 3, 0, 20), s4: ses('s4', 4, 5) });
    comprobar('al irse la 1, la 2 sigue siendo la 2',
        corre('Servicio.turnosDeSesion().s4'), 2);

    // Entra la mesa 6 con la 4 todavia ocupada
    sembrar({ s3: ses('s3', 3, 0, 20), s4: ses('s4', 4, 5), s6: ses('s6', 6, 25) });
    comprobar('la que entra despues es la 3',
        corre('Servicio.turnosDeSesion().s6'), 3);

    // El local se vacia del todo y entra una mesa nueva
    sembrar({ s3: ses('s3', 3, 0, 10), s4: ses('s4', 4, 2, 12), s7: ses('s7', 7, 30) });
    comprobar('con el local vacio, vuelve a empezar en 1',
        corre('Servicio.turnosDeSesion().s7'), 1);
}

function probarCubiertosDeLaMesa() {
    console.log('\n--- Los cubiertos suben solos cuando la mesa pide mas ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    const ses = corre('Servicio.sesionDeMesa(4).id');

    comprobar('dos platos, dos cubiertos',
        corre(`Servicio.cubiertosDeSesion('${ses}')`), 2);

    // A mitad de comida piden una chuleta mas
    corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 }] })`);

    comprobar('piden una chuleta mas y pasa a tres',
        corre(`Servicio.cubiertosDeSesion('${ses}')`), 3);

    /* Una bebida no se sienta a comer. Si sumara, el que sirve llevaria
       cubiertos de mas cada vez que alguien pide una cola. */
    corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 4 }] })`);

    comprobar('pero una bebida no suma cubiertos',
        corre(`Servicio.cubiertosDeSesion('${ses}')`), 3);
}

function probarPantallaDeServir() {
    console.log('\n--- La pantalla del que sirve es de puro mirar ---');

    const js = fuente('js/servir.js');
    comprobar('no cambia el estado de ninguna comanda',
        /marcarEntregado|marcarSacado|marcarListo|registrarPago|anularComanda|editarComanda/.test(js),
        false);
    comprobar('ni escribe en la nube',
        /Servicio\.(enviarComanda|cerrarSesion|abrirSesion|moverMesa)/.test(js), false);

    const html = fuente('servir.html');
    comprobar('se instala como su propia aplicacion',
        /manifest-servir\.json/.test(html), true);

    const manifiesto = JSON.parse(fuente('manifest-servir.json'));
    comprobar('y abre su pantalla, no otra', manifiesto.start_url, 'servir.html');
}



function probarCuentaDeServir() {
    console.log('\n' + '--- La cuenta del que sirve, ya creada ---');

    const equipo = fuente('js/menu-data.js');
    const uid = (equipo.match(/'([A-Za-z0-9]{28})':\s*'servir'/) || [])[1];

    comprobar('esta en EQUIPO con su rol', !!uid, true);
    comprobar('y su identificador tiene los 28 caracteres',
        uid ? uid.length : 0, 28);

    /* Un uid repetido daria dos roles a la misma persona y el ultimo
       ganaria en silencio. Mejor que salte aqui. */
    const uids = [...equipo.matchAll(/'([A-Za-z0-9]{28})':\s*'\w+'/g)].map(m => m[1]);
    comprobar('ninguna cuenta esta repetida en la lista',
        uids.length, new Set(uids).size);

    /* Con la cuenta puesta, el sistema tiene que dejarla entrar a la
       suya y cerrarle las demas. Antes de crearla esto no se podia
       comprobar de verdad: el rol no existia en ningun lado. */
    const { corre } = celular('servir');
    comprobar('entra a su pantalla',
        corre(`Servicio.permisoEn('servir')`), 'ver');
    comprobar('y no a la comanda, la cocina ni la parrilla',
        corre(`[Servicio.permisoEn('comanda'), Servicio.permisoEn('cocina'), Servicio.permisoEn('asador')]`),
        ['no', 'no', 'no']);
    comprobar('no anota ni cobra',
        corre('[Servicio.puedeAnotar(), Servicio.puedeCobrar()]'), [false, false]);
}


function probarPorQueNoEntro() {
    console.log('\n' + '--- Cuando no deja entrar, dice por que ---');
    const sync = fuente('js/sync.js');

    /* Decirle "correo o clave incorrectos" a todo es mentir la mitad de
       las veces, y deja a la persona probando la clave contra una pared
       cuando el problema era otro. */
    [['EMAIL_NOT_FOUND', 'no esta registrado'],
     ['USER_DISABLED', 'desactivada'],
     ['TOO_MANY_ATTEMPTS_TRY_LATER', 'intentos'],
     ['OPERATION_NOT_ALLOWED', 'Firebase']].forEach(([codigo, pista]) => {
        const linea = sync.split('\n').find(l => l.includes(codigo + ':'));
        comprobar(codigo + ' se explica', !!linea && linea.includes(pista), true);
    });

    // Un codigo que no esta en la lista se muestra tal cual, no se traga
    comprobar('un codigo desconocido se muestra tal cual',
        /No se pudo entrar/.test(sync), true);

    // Y las pantallas dejan de tener cada una su propio mensaje
    ['js/servir.js', 'js/estacion.js', 'js/panel.js'].forEach(f => {
        comprobar(f + ' usa el motivo comun',
            /porQueNoEntro/.test(fuente(f)), true);
    });
}


function probarLlevarEnServir() {
    console.log('\n' + '--- Los pedidos para llevar, en la pantalla del que sirve ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    // Mesa 3, luego una funda a nombre de Carlos, luego mesa 4
    corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 3 }] })`);
    /* Los items van marcados para llevar, que es como los manda la
       comanda: al entrar por el boton "Pedido para llevar" ella marca
       todo el pedido de una, sin pedirle al mesero que lo repita plato
       por plato. */
    corre(`Servicio.enviarComanda({ nombre: 'Carlos', items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2, llevar: true }] })`);
    corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 2 }] })`);

    comprobar('la funda aparece entre lo que esta abierto',
        corre(`Servicio.llevarAbiertos().map(s => s.nombre)`), ['Carlos']);

    /* Lo importante: la funda ocupa su puesto en la MISMA fila que las
       mesas. Antes se llevaba un numero y no se veia en ningun lado, asi
       que en la rejilla faltaba el 2 y el que sirve no sabia por que. */
    const turnos = corre(`(() => {
        const t = Servicio.turnosDeSesion();
        const m3 = Servicio.sesionDeMesa(3).id;
        const m4 = Servicio.sesionDeMesa(4).id;
        const ll = Servicio.llevarAbiertos()[0].id;
        return [t[m3], t[ll], t[m4]];
    })()`);
    comprobar('mesa 3, funda y mesa 4 hacen fila seguida', turnos, [1, 2, 3]);

    /* En una funda todo va marcado para llevar, asi que los cubiertos
       dan cero: esa cuenta era para el caso mixto —dos pollos y uno se
       lo llevan— y aqui se queda corta. Por eso la pantalla enseña
       platos y no cubiertos: en una funda, cero platos seria mentira. */
    const ll = corre(`Servicio.llevarAbiertos()[0].id`);
    comprobar('los cubiertos de una funda dan cero',
        corre(`Servicio.cubiertosDeSesion('${ll}')`), 0);
    /* Se cuentan solo los platos fuertes, igual que hace la pantalla: la
       tarrina se agrega sola al pedido y contarla diria "4 platos" por
       dos pollos. */
    comprobar('pero los platos fuertes, no', corre(`(() => {
        const cs = Servicio.comandasDeSesion('${ll}');
        return cs.reduce((n, c) => n + c.items.reduce((m, i) => {
            const cat = Servicio.categoriaDe(i.platoId);
            return cat && cat.cubierto ? m + i.cantidad : m;
        }, 0), 0);
    })()`), 2);

    const js = fuente('js/servir.js');

    /* LOS COLORES DEL QUE SIRVE SON SU LIBRETA, NO EL PEDIDO.
       Azul cuando puso los cubiertos, verde cuando llevo los platos:
       vive en ese celular y NO viaja a la nube. Si algun dia empezara a
       subirse, dos personas marcando se pisarian los colores — y sobre
       todo dejaria de ser cierto que esta pantalla no toca el pedido. */
    comprobar('los colores se guardan en el propio celular',
        /localStorage\.setItem\(LLAVE_MARCAS/.test(js), true);
    comprobar('y no se mandan a la nube',
        /Sync\.(guardar|parchear|enviar|agregar)|encolar\(/.test(js), false);
    comprobar('solo marca la cuenta del que sirve',
        /Servicio\.rol\(\) === 'servir'/.test(js), true);

    comprobar('por eso la pantalla cuenta platos, no cubiertos',
        /function platosDe/.test(js), true);
    comprobar('y las pinta desde lo que esta abierto',
        /Servicio\.llevarAbiertos\(\)/.test(js), true);
    comprobar('sigue sin tocar nada',
        /marcarEntregado|registrarPago|enviarComanda|cerrarSesion/.test(js), false);
}

/* ============================================================
   SERVIR EL PLATO DE OTRA FORMA

   El gerente abrió una opción nueva: el plato puede salir solo con
   patacones y ensalada. No se puede armar quitando —los patacones no
   están en una parrillada para poder quitarlos— así que se guarda por
   el resultado y de ahí sale todo lo demás.
   ============================================================ */

function probarFormaDeServir() {
    console.log('\n--- Solo patacones y ensalada ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const ofrece = id => corre(`Servicio.cambiosDe('${id}').map(c => c.id)`);

    /* A quién se le ofrece. Una costilla viene con arroz, menestra,
       ensalada y plátano: el cambio tiene sentido. Un pescado ya viene
       con patacones y ensalada, pero también con arroz — así que
       también, solo que ahí el cambio es más corto. */
    comprobar('la costilla lo puede llevar',  ofrece('p3'), ['pat']);
    comprobar('el pescado también',           ofrece('f1'), ['pat']);
    comprobar('y el junior de pollo',         ofrece('j1'), ['pat']);

    /* A quién no. Una porción de pollo es carne sola; una cola no se
       emplata; y una porción de patacones ya ES patacones — ofrecerle
       "solo patacones y ensalada" sería un botón que no dice nada. */
    comprobar('una porción de proteína no',   ofrece('q1'), []);
    comprobar('una cola tampoco',             ofrece('b3'), []);
    comprobar('ni la porción de patacones',   ofrece('r4'), []);

    /* Con qué sale el plato al final. Esto es lo que emplata la cocina:
       no es "sin tres cosas", es un plato armado distinto. */
    const conQue = (platoId, it) =>
        corre(`Servicio.guarnicionFinal(${JSON.stringify({ platoId, ...it })}).sort()`);

    comprobar('la costilla normal sale con las cuatro',
        conQue('p3', {}), ['arroz', 'ensalada', 'menestra', 'platano']);
    comprobar('con el cambio sale solo con dos',
        conQue('p3', { cambio: 'pat' }), ['ensalada', 'patacones']);
    comprobar('y al pescado solo se le va el arroz',
        conQue('f1', { cambio: 'pat' }), ['ensalada', 'patacones']);
    comprobar('quitar a mano sigue funcionando igual',
        conQue('p3', { sin: ['menestra'] }), ['arroz', 'ensalada', 'platano']);

    /* La olla del arroz. Un plato servido de esta forma no lleva arroz,
       así que no puede seguir contándose como una porción pedida. */
    corre(`(() => {
        const t = Servicio.getComandas();
        t['n1'] = { id: 'n1', sesion: 's1', mesa: 3, creado: 1, estado: 'nuevo', items: [
            { uid: 'a', platoId: 'p3', nombre: 'Costilla', cantidad: 2, precio: 5.5, estacion: 'asador' },
            { uid: 'b', platoId: 'p3', nombre: 'Costilla', cantidad: 3, precio: 5.5, estacion: 'asador', cambio: 'pat' }
        ]};
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);
    comprobar('las tres con patacones no gastan olla de arroz',
        corre(`Servicio.arrozPendiente()`), 2);

    /* EL PRECIO NO CAMBIA. Es lo que dijo el dueño con todas sus
       letras: una costilla con patacón y ensalada se cobra $5.50,
       igual que la costilla normal. */
    nubeLimpia();
    const { corre: c2 } = celular('mesero');
    c2(`Servicio.enviarComanda({ mesa: 5, items: [
        { platoId: 'p3', nombre: 'Costilla', precio: 5.50, cantidad: 1, cambio: 'pat' }] })`);

    comprobar('la costilla con patacones cuesta lo mismo',
        c2(`Servicio.cuentaDeMesa(5).total`), 5.50);
    comprobar('y el pedido se guarda con la forma en que se sirve',
        c2(`Object.values(Servicio.getComandas())[0].items[0].cambio`), 'pat');
    comprobar('la frase que lee la cocina',
        c2(`Servicio.comoSeSirve({ cambio: 'pat' })`), 'Solo patacones y ensalada');
    comprobar('un plato normal no dice nada',
        c2(`Servicio.comoSeSirve({ cambio: '' })`), '');

    /* QUIÉN LO VE. Lo dijo el dueño: al asador no le importa si va con
       patacones o sin menestra, él saca la proteína. La que necesita
       saberlo es la cocina, que es la que emplata y adorna. */
    const est = fuente('js/estacion.js');
    comprobar('la forma de servir se muestra solo en cocina',
        /ESTACION === 'cocina' && it\.cambio/.test(est), true);

    /* Y que no queden pedidos a medio armar: o se quita algo de como
       viene el plato, o se sirve de otra forma. Las dos a la vez la
       cocina no las puede leer. */
    const com = fuente('js/comanda.js');
    comprobar('elegir la forma borra lo que se había quitado',
        /if \(it\.cambio\) it\.sin = \[\];/.test(com), true);
    comprobar('y quitar algo borra la forma',
        /it\.cambio = '';\s*\/\/ o se quita/.test(com), true);

    // La porción nueva que pidió el gerente
    comprobar('existe la porción de plátano a $2.00',
        c2(`(() => { const p = Store.findPlato('r5'); return [p.nombre, p.precio]; })()`),
        ['Plátano', 2]);
}

/* ============================================================
   LO QUE HAY EN LA NEVERA

   Se prueba el caso que describió el dueño con sus palabras: "solo
   quedan 3 pollos, eso quiere decir que si alguien quiere 3 pollos
   asados ya no habrá pollos para apanado de pollo o para sacar una
   porción". Y el otro, que es distinto: "si quedan tres pollos pero ya
   no tengo apanadura, que dé la opción de colocar agotado al apanado
   pero el pollo asado y porción de pollo sigan disponibles".
   ============================================================ */

function probarStock() {
    console.log('\n--- Lo que hay en la nevera ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    // De qué producto sale cada plato
    comprobar('el pollo asado sale del pollo',    corre(`Servicio.productoDe('p5')`), 'pollo');
    comprobar('el pollo apanado también',         corre(`Servicio.productoDe('a1')`), 'pollo');
    comprobar('y la porción de pollo también',    corre(`Servicio.productoDe('q1')`), 'pollo');
    comprobar('el junior de pollo también',       corre(`Servicio.productoDe('j1')`), 'pollo');
    /* Un plato que no comparte nada es su propio producto: así se le
       puede poner número a cualquier cosa de la carta sin declararla. */
    comprobar('una porción de arroz es lo suyo',  corre(`Servicio.productoDe('r1')`), 'r1');

    // Sin número puesto, todo se vende como siempre
    comprobar('sin número no hay límite', corre(`Servicio.quedanDe('pollo')`), null);
    comprobar('y todo se puede pedir',    corre(`Servicio.sePuedePedir('p5')`), true);

    /* ---- "Solo quedan 3 pollos" ---- */
    corre(`Store.setStock('pollo', 3)`);
    comprobar('el gerente pone 3 pollos', corre(`Servicio.quedanDe('pollo')`), 3);

    corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    comprobar('se venden 2 asados y quedan 1', corre(`Servicio.quedanDe('pollo')`), 1);

    /* Aquí está el asunto: el pollo se lo llevó el ASADO, pero el que se
       queda sin nada es el APANADO — y la porción, y el junior. */
    corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'a1', nombre: 'Pollo Apanado', precio: 5, cantidad: 1 }] })`);
    comprobar('un apanado se lleva el último', corre(`Servicio.quedanDe('pollo')`), 0);

    comprobar('ya no se puede pedir pollo asado',    corre(`Servicio.sePuedePedir('p5')`), false);
    comprobar('ni pollo apanado',                    corre(`Servicio.sePuedePedir('a1')`), false);
    comprobar('ni porción de pollo',                 corre(`Servicio.sePuedePedir('q1')`), false);
    comprobar('ni junior de pollo',                  corre(`Servicio.sePuedePedir('j1')`), false);
    // Y nada de esto toca a la carne, que es otra nevera
    comprobar('la carne asada sigue vendiéndose',    corre(`Servicio.sePuedePedir('p1')`), true);

    /* Anular devuelve el pollo solo: como se resta y no se descuenta, no
       hay que acordarse de sumar nada. */
    const id = corre(`Object.values(Servicio.getComandas()).find(c => c.mesa === 3).id`);
    corre(`Servicio.anularComanda('${id}', 'se equivocó')`);
    comprobar('anular devuelve el pollo',            corre(`Servicio.quedanDe('pollo')`), 1);
    comprobar('y se vuelve a poder pedir',           corre(`Servicio.sePuedePedir('a1')`), true);

    /* ---- El otro caso: se acabó la apanadura ---- */
    corre(`Store.toggleAgotado('a1')`);
    comprobar('el apanado apagado a mano no se pide', corre(`Servicio.sePuedePedir('a1')`), false);
    comprobar('pero el pollo asado sigue vivo',       corre(`Servicio.sePuedePedir('p5')`), true);
    comprobar('y la porción de pollo también',        corre(`Servicio.sePuedePedir('q1')`), true);
    corre(`Store.toggleAgotado('a1')`);

    /* ---- Un mixto gasta las carnes que se escogieron ---- */
    nubeLimpia();
    const { corre: c2 } = celular('mesero');
    c2(`Store.setStock('pollo', 4)`);
    c2(`Store.setStock('costilla', 2)`);
    c2(`Servicio.enviarComanda({ mesa: 6, items: [
        { platoId: 'm2', nombre: 'Mixto 2 Carnes Especial', precio: 7, cantidad: 2,
          elegidas: ['p3', 'p5'] }] })`);
    comprobar('dos mixtos se llevan dos costillas', c2(`Servicio.quedanDe('costilla')`), 0);
    comprobar('y dos pollos',                       c2(`Servicio.quedanDe('pollo')`), 2);
    /* El mixto no se cae por quedarse sin una carne: le quedan otras
       para escoger. La que se acabó es la que no se puede elegir. */
    comprobar('el mixto sigue en pie',              c2(`Servicio.sePuedePedir('m2')`), true);
    comprobar('la costilla suelta no',              c2(`Servicio.sePuedePedir('p3')`), false);

    /* ---- El número de ayer no vale hoy ---- */
    const ayer = Date.now() - 26 * 60 * 60 * 1000;
    c2(`localStorage.setItem('menu_stock', JSON.stringify(
        { pescado: { hay: 0, puesto: ${ayer} } }))`);
    comprobar('el stock de ayer venció',   c2(`Servicio.quedanDe('pescado')`), null);
    comprobar('y el plato se vende igual', c2(`Servicio.sePuedePedir('f1')`), true);

    /* ---- El espejo que lee la carta del comensal ---- */
    nubeLimpia();
    const { corre: c3, propio } = celular('mesero');
    c3(`Store.setStock('camaron', 5)`);
    c3(`Servicio.enviarComanda({ mesa: 8, items: [
        { platoId: 'c1', nombre: 'Camarón Apanado', precio: 6, cantidad: 2 }] })`);

    comprobar('el espejo dice cuántos quedan',
        c3(`Store.getEspejo().camaron`), 3);
    /* Los tres platos de camarón beben del mismo número: el celular del
       comensal no sabe restar, pero sí sabe cuál es su producto. */
    comprobar('el espejo se publica a la nube',
        propio.enviado.some(e => e.rama === 'stock' && e.valor.camaron === 3), true);

    // Y las pantallas que no toman pedidos no escriben en el menú
    nubeLimpia();
    const { corre: c4, propio: p4 } = celular('cocina');
    c4(`Store.setStock('camaron', 5)`);
    c4(`Servicio.marcarEntregado('x')`);
    comprobar('la cocina no publica el stock',
        p4.enviado.some(e => e.rama === 'stock'), false);

    /* ---- Pedir más de los que hay pone los que hay ----

       El dueño lo pilló probando: con un pollo disponible escribió dos
       apanados y NO ENTRÓ NINGUNO. Desde la mesa eso es "toqué y no pasó
       nada". Ahora entra el que hay y se dice cuántos entraron. */
    const com = fuente('js/comanda.js');
    comprobar('no se rechaza el renglón entero',
        /piden = quedan;/.test(com), true);
    comprobar('y se dice cuántos entraron de verdad',
        /puse \$\{quedan\}, no \$\{piden\}/.test(com), true);
    comprobar('mientras escribe ya se le avisa',
        /solo quedan \$\{r\.tope\}/.test(com), true);

    /* ---- LA CARRERA: dos celulares tomando pedido a la vez ----

       Lo encontró el dueño probando: el mesero y el asador ven 6
       costillas cada uno, los dos anotan 6 y los dos envían. Salían 12 a
       la parrilla existiendo 6. Los dos celulares tenían razón —un
       pedido a medio escribir no existe para nadie más— así que la
       resta sola no podía verlo. Se pregunta al final. */
    nubeLimpia();
    const A = celular('mesero');
    const B = celular('parrilla');

    /* Las dos pantallas comparten la nevera y las comandas, que es lo que
       pasa de verdad: el mismo Firebase para los dos celulares. */
    const sincronizar = () => {
        const comandas = A.corre(`localStorage.getItem('srv_comandas')`) || '{}';
        B.corre(`localStorage.setItem('srv_comandas', ${JSON.stringify(comandas)})`);
    };

    [A, B].forEach(c => c.corre(`Store.setStock('costilla', 6)`));
    comprobar('los dos ven 6 costillas',
        [A.corre(`Servicio.quedanDe('costilla')`), B.corre(`Servicio.quedanDe('costilla')`)],
        [6, 6]);

    // El mesero manda sus 6 primero
    A.corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p3', nombre: 'Costilla', precio: 5.5, cantidad: 6 }] })`);

    /* El asador todavía no se enteró: su pantalla sigue diciendo 6, y
       está en su derecho. Lo que no puede es mandarlas. */
    comprobar('el asador todavía cree que quedan 6',
        B.corre(`Servicio.quedanDe('costilla')`), 6);

    sincronizar();   // esto es lo que hace revisarStock: traer lo último

    const revisado = B.corre(`(() => {
        const r = { items: [], recortes: [] };
        const items = [
            { platoId: 'p3', nombre: 'Costilla', precio: 5.5, cantidad: 6 },
            { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }
        ];
        // Se llama a la parte que cuenta, sin la vuelta a la nube
        const restante = {};
        const queda = p => {
            if (!(p in restante)) {
                const q = Servicio.quedanDe(p);
                restante[p] = (q === null) ? 99999 : q;
            }
            return restante[p];
        };
        items.forEach(it => {
            const consumo = Servicio.consumoDe(it);
            const productos = Object.keys(consumo);
            let caben = it.cantidad;
            productos.forEach(prod => {
                const porUnidad = consumo[prod] / it.cantidad;
                if (porUnidad > 0) caben = Math.min(caben, Math.floor(queda(prod) / porUnidad));
            });
            caben = Math.max(0, caben);
            productos.forEach(prod => { restante[prod] -= consumo[prod] / it.cantidad * caben; });
            if (caben > 0) r.items.push({ nombre: it.nombre, cantidad: caben });
            if (caben < it.cantidad) r.recortes.push({ nombre: it.nombre, entraron: caben });
        });
        return r;
    })()`);

    comprobar('las 6 costillas del asador NO entran',
        revisado.recortes.map(r => r.nombre + ':' + r.entraron), ['Costilla:0']);
    /* Pero las colas del mismo pedido sí salen: no tienen la culpa, y la
       mesa no puede quedarse sin nada porque faltara una costilla. */
    comprobar('pero sus colas salen igual',
        revisado.items.map(i => i.cantidad + ' ' + i.nombre), ['2 Cola personal']);

    // Y la comprobación de verdad va contra la nube antes de escribir
    const srv = fuente('js/servicio.js');
    comprobar('se le pregunta a la nube antes de mandar',
        /async function revisarStock[\s\S]{0,900}Red\.leer\('servicio\/comandas'/.test(srv), true);
    comprobar('y la comanda se manda ya recortada',
        /const revisado = await Servicio\.revisarStock\(borrador\)/.test(com) &&
        /items: sinLaDeLaMesa\(aMandar\)/.test(com), true);
    comprobar('con un aviso que no se va solo',
        /avisarRecorte\(recortes, true[,)]/.test(com), true);

    // Y la regla de la nube deja leerlo sin cuenta pero no escribirlo a cualquiera
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    comprobar('el espejo lo puede leer la carta, por el portero', reglas.stock['.read'].includes(uidDelPortero()), true);
    comprobar('pero solo lo escribe quien toma pedidos',
        /YHeMmcUbMFdsPQrIcvT561FDunt1/.test(reglas.stock['.write']) &&
        !/rgi36tpn1KNHeDEqJN17dpbWguy2/.test(reglas.stock['.write']), true);
}

/* ============================================================
   LOS DOS ERRORES DEL PRIMER SERVICIO DE VERDAD

   No son casos inventados: los dos pasaron con gente en las mesas.
   ============================================================ */

async function probarBebidaDeLaTienda() {
    console.log('\n--- "Otra bebida" no se puede haber acabado ---');
    nubeLimpia();
    const { corre } = pantallaComanda();

    /* Una cerveza de la tienda de al lado. NO está en menu-data.js: se
       crea al vuelo con id 'x…'. El candado del stock preguntaba por
       ella al menú, no la encontraba y la daba por agotada — en el salón
       salía "Se acabó el xmsdwl45nppiz7". */
    const extra = corre(`Servicio.guardarExtra('Pilsener', 2.50)`);
    comprobar('la bebida de la tienda no está en el menú',
        corre(`!!Store.findPlato('${extra.id}')`), false);

    comprobar('y aun así se puede pedir',
        corre(`Servicio.sePuedePedir('${extra.id}')`), true);

    corre(`verMesa(6)`);
    corre(`agregarAlBorrador({ id: '${extra.id}', nombre: 'Pilsener', precio: 2.5 }, 1)`);
    comprobar('entra al pedido',
        corre(`borrador.map(i => i.nombre)`), ['Pilsener']);

    // Y sigue entrando aunque el local tenga stock puesto en otras cosas
    corre(`Store.setStock('pollo', 0)`);
    corre(`agregarAlBorrador({ id: '${extra.id}', nombre: 'Pilsener', precio: 2.5 }, 1)`);
    comprobar('el stock de otra cosa no la estorba',
        corre(`borrador.find(i => i.nombre === 'Pilsener').cantidad`), 2);
    comprobar('pero el pollo sí está agotado',
        corre(`Servicio.sePuedePedir('p5')`), false);
}

async function probarCambiarBebidaYaServida() {
    console.log('\n--- La mesa cambia el jugo por una cola con el plato ya servido ---');
    nubeLimpia();
    const { corre } = pantallaComanda();

    /* Tal cual pasó: mesa 2 pide 4 pollos y 2 jugos de mora. La cocina
       marca entregado. Al llevar los jugos, la mesa cambia uno por una
       cola de litro — y no lo dejaba tocar. */
    corre(`verMesa(2)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 4)`);   // 4 pollos
    corre(`agregarAlBorrador(Store.findPlato('b2'), 2)`);   // 2 jugos de mora
    todasDe(corre, 'frejol');
    await corre.esperando(`enviar()`);

    const id = corre(`Servicio.tandasDe({ mesa: 2 })[0].id`);
    corre(`Servicio.marcarEntregado('${id}')`);
    comprobar('la cocina la entregó',
        corre(`Servicio.getComandas()['${id}'].estado`), 'entregado');

    // Antes esto decía 'no' y el mesero se quedaba con el jugo en la mano
    comprobar('servida no es cerrada: se puede tocar',
        corre(`Servicio.edicionDe(Servicio.getComandas()['${id}'])`), 'agregados');

    corre(`abrirEdicion('${id}')`);

    /* Lo que se cocinó queda bloqueado; la bebida no. Es lo que pidió el
       dueño: bebidas y porciones sí, porciones de proteína no. */
    const bloqueos = corre(`borrador.map(i => i.nombre + ':' + (i.bloqueado ? 'no' : 'si'))`);
    comprobar('el pollo no se toca, el jugo sí',
        bloqueos, ['Pollo Asado:no', 'Jugo de Mora:si']);

    // Se le quita un jugo y se le pone una cola de litro
    const uidJugo = corre(`borrador.find(i => i.platoId === 'b2').uid`);
    corre(`(() => { const it = borrador.find(i => i.uid === '${uidJugo}'); it.cantidad = 1; })()`);
    corre(`agregarAlBorrador(Store.findPlato('b4'), 1)`);   // Cola 1 L
    await corre.esperando(`guardarEdicion()`);

    const quedo = corre(`Servicio.agrupar(Servicio.tandasDe({ mesa: 2 })
        .flatMap(c => c.items)).map(i => i.cantidad + ' ' + i.nombre)`);
    comprobar('quedó 1 jugo y 1 cola de litro',
        quedo, ['4 Pollo Asado', '1 Jugo de Mora', '1 Cola 1 L']);

    /* La bebida no va a ninguna estación, así que NO reabre la tanda ni
       le vuelve a salir a la cocina lo que ya entregó. */
    comprobar('la tanda sigue entregada',
        corre(`Servicio.getComandas()['${id}'].estado`), 'entregado');
    comprobar('y a la cocina no le vuelve a salir',
        corre(`Servicio.comandasDe('cocina').length`), 0);

    // La cuenta se ajusta sola: se fue un jugo de 1.00 y entró una cola de 1.50
    comprobar('la cuenta cuadra', corre(`Servicio.cuentaDe({ mesa: 2 }).total`), 16.5);

    /* Y el límite que puso el dueño: cobrada la mesa, se acabó de tocar. */
    corre(`(() => {
        const c = Servicio.cuentaDe({ mesa: 2 });
        Servicio.registrarPago({ mesa: 2, forma: 'efectivo',
            lineas: c.items.map(l => ({ platoId: l.platoId, precio: l.precio, cantidad: l.pendiente })) });
    })()`);
    comprobar('cobrada la mesa, ya no se toca',
        corre(`Servicio.edicionDe(Servicio.getComandas()['${id}'])`), 'no');
}

/* ============================================================
   LLAMAR AL SALÓN

   La cocina y el asador no pueden salir de su sitio y hasta ahora
   gritaban. El botón va en la cabecera, no en las tarjetas: ahí está
   siempre, y un tablero vacío es justo cuando hace falta pedir
   cubiertos.
   ============================================================ */

async function probarLlamarAlSalon() {
    console.log('\n--- La cocina llama al salón ---');
    nubeLimpia();
    const cocina = celular('cocina');
    const mesero = celular('mesero');
    // Las dos pantallas arrancan: es lo que abre los canales en vivo
    cocina.corre(`Servicio.iniciar(() => {}, 'estacion')`);
    mesero.corre(`Servicio.iniciar(() => {})`);

    comprobar('al principio no llama nadie',
        mesero.corre(`Servicio.llamadaPara('mesero')`), null);

    await cocina.corre(`Servicio.llamar('mesero')`);

    // Sale de la cocina por su propia rama, no metida en una comanda
    const enviado = cocina.propio.enviado.find(e => e.rama.startsWith('servicio/llamadas'));
    comprobar('se manda por la rama de las llamadas',
        !!enviado && enviado.rama, 'servicio/llamadas/mesero');
    comprobar('y dice quién llamó', enviado.valor.de, 'cocina');

    // Le llega al mesero por el canal en vivo
    mesero.eco('/mesero', enviado.valor, false, 'servicio/llamadas');
    const l = mesero.corre(`Servicio.llamadaPara('mesero')`);
    comprobar('al mesero le llega', !!l && l.de, 'cocina');

    /* Al que sirve NO le llega: cada uno recibe lo suyo. Si sonaran las
       dos pantallas con cada llamada, en dos noches nadie mira ninguna. */
    comprobar('al que sirve no le suena',
        mesero.corre(`Servicio.llamadaPara('servir')`), null);

    /* NADIE LA APAGA: se apaga sola. Un aviso que hay que apagar es un
       aviso que alguien se olvida de apagar, y el de al lado ya no sabe
       si es de ahora o de hace media hora. */
    mesero.corre(`(() => {
        const t = Servicio.getLlamadas();
        t.mesero.cuando = Date.now() - 91 * 1000;
        localStorage.setItem('srv_llamadas', JSON.stringify(t));
    })()`);
    comprobar('al minuto y medio se apaga sola',
        mesero.corre(`Servicio.llamadaPara('mesero')`), null);

    /* PERO EL QUE LA RECIBE TODAVIA SE ENTERA. Un pedido no se muere
       solo; una llamada si, y eso la dejaba muda con el celular dormido:
       Android puede tardar minutos en entregar el aviso, y llegaba a una
       llamada que ya no existia. */
    comprobar('el que la recibe sigue teniendo derecho a oirla',
        !!mesero.corre(`Servicio.llamadaSinOir('mesero')`), true);

    // Pero no para siempre: a los diez minutos ya no
    mesero.corre(`(() => {
        const t = Servicio.getLlamadas();
        t.mesero.cuando = Date.now() - 11 * 60 * 1000;
        localStorage.setItem('srv_llamadas', JSON.stringify(t));
    })()`);
    comprobar('a los diez minutos ya no vale',
        mesero.corre(`Servicio.llamadaSinOir('mesero')`), null);

    // Y la cocina ve encendido su propio botón mientras dure
    nubeLimpia();
    const c2 = celular('parrilla');
    await c2.corre(`Servicio.llamar('servir')`);
    comprobar('el que llamó ve su botón encendido',
        c2.corre(`Servicio.llamadaViva('servir')`), true);
    comprobar('pero no el del otro',
        c2.corre(`Servicio.llamadaViva('mesero')`), false);

    /* ---- EL FRENO: uno cada 5 segundos y 4 por minuto ----

       Sin el, un cocinero apurado toca seis veces y al mesero le suenan
       seis alarmas seguidas; a la septima ya no las mira. Y el boton se
       quedaba en campana para siempre porque nada lo volvia a dibujar. */
    nubeLimpia();
    const f = celular('cocina');

    comprobar('al principio se puede llamar', f.corre(`Servicio.puedeLlamar('mesero').ok`), true);
    await f.corre(`Servicio.llamar('mesero')`);

    const recien = f.corre(`Servicio.puedeLlamar('mesero')`);
    comprobar('recien llamado, no se puede', recien.ok, false);
    comprobar('y dice que es por rapido', recien.motivo, 'recien');
    comprobar('con la cuenta atras a la vista', recien.faltan <= 5 && recien.faltan > 0, true);

    /* El otro boton no se frena: llamar al mesero y pedir cubiertos son
       dos cosas distintas y no comparten cupo. */
    comprobar('el otro boton sigue libre', f.corre(`Servicio.puedeLlamar('servir').ok`), true);

    // Pasados los 5 segundos vuelve solo
    f.corre(`(() => {
        const t = JSON.parse(localStorage.getItem('srv_mis_llamadas'));
        t.mesero = t.mesero.map(x => x - 6000);
        localStorage.setItem('srv_mis_llamadas', JSON.stringify(t));
    })()`);
    comprobar('a los 5 segundos vuelve solo', f.corre(`Servicio.puedeLlamar('mesero').ok`), true);

    // Cuatro en un minuto y se acabo
    f.corre(`localStorage.setItem('srv_mis_llamadas', JSON.stringify(
        { mesero: [Date.now() - 50000, Date.now() - 40000, Date.now() - 30000, Date.now() - 20000] }))`);
    const tope = f.corre(`Servicio.puedeLlamar('mesero')`);
    comprobar('cuatro en un minuto es el tope', tope.ok, false);
    comprobar('y ahi el motivo es otro', tope.motivo, 'tope');
    comprobar('llamar no hace nada mientras tanto',
        await f.corre(`Servicio.llamar('mesero')`), false);

    /* El boton tiene que volver SOLO: se redibuja cada segundo. */
    const est = fuente('js/estacion.js');
    comprobar('el boton se redibuja cada segundo',
        /setInterval\(pintarLlamar, 1000\)/.test(est), true);

    /* SIN LINEA NO SE GUARDA PARA DESPUES. Todo lo demas se encola y se
       reintenta; un timbre no. Llegar diez minutos tarde manda al mesero
       a la cocina a preguntar para que lo llamaron. */
    nubeLimpia();
    nube.caida = true;
    const c3 = celular('cocina');
    const salio = await c3.corre(`Servicio.llamar('mesero')`);
    comprobar('sin conexion la llamada no sale', salio, false);
    comprobar('y el boton NO se queda encendido mintiendo',
        c3.corre(`Servicio.llamadaViva('mesero')`), false);
    comprobar('ni se queda encolada para sonar tarde',
        c3.corre(`Servicio.pendientes()`), 0);
    nube.caida = false;
}

/* ============================================================
   CUÁNTAS CONEXIONES ABRE CADA PANTALLA

   El navegador solo permite unas SEIS por sitio. Cuando el sistema
   abría una por rama no quedaba ninguna libre para ENVIAR, y el pedido
   esperaba turno hasta agotar el plazo: fue lo de "actualiza tres
   veces". Esto se cuenta en cada cambio para que no vuelva a pasar sin
   que nadie se dé cuenta.
   ============================================================ */

function probarCuantasConexiones() {
    console.log('\n--- Conexiones permanentes por pantalla (el tope del navegador son 6) ---');

    const abiertas = modo => {
        nubeLimpia();
        const { corre, propio } = celular('gerente');
        corre(`Servicio.iniciar(() => {}${modo ? ", '" + modo + "'" : ''})`);
        return Object.keys(propio.oyentes || {});
    };

    const estacion = abiertas('estacion');
    comprobar('cocina y parrilla abren 2', estacion.length, 2);
    comprobar('y son las comandas y las llamadas', estacion.sort(),
        ['servicio/comandas', 'servicio/llamadas']);

    const servir = abiertas('servir');
    comprobar('la de servir, las mismas 2', servir.length, 2);

    const comanda = abiertas(null);
    comprobar('la comanda, también 2', comanda.length, 2);

    /* EL PANEL, UNA SOLA. Antes abría cinco —comandas, llamadas, vistas,
       menu/overrides y menu/stock— y el tope del navegador son seis. Con
       el asador abriendo el panel en el mismo teléfono de la parrilla,
       que ya tiene dos, la cuenta se pasaba y una se quedaba colgada. El
       navegador no dice cuál: podía ser el timbre.

       El timbre no se pinta en el panel, así que esa conexión sobraba
       desde el principio. Las vistas son de la pestaña Números y solo
       las abre el gerente. */
    const panel = abiertas('panel');
    comprobar('Servicio abre 1 en modo panel', panel, ['servicio/comandas']);

    /* Y HAY QUE CONTAR TAMBIÉN LAS QUE ABRE EL PANEL POR SU CUENTA. Solo
       mirar las de Servicio da un número bonito y falso: el panel abre
       además el menú, y son las que faltaban para pasarse del tope. */
    const pjs = fuente('js/panel.js');
    const propias = (pjs.match(/Nube\.escuchar\(/g) || []).length;
    const soloGerente = (pjs.match(/puedeVer\('numeros'\)\s*&&?\s*Nube\.escuchar/g) ||
                         pjs.match(/puedeVer\('numeros'\)\)?\s*Nube\.escuchar/g) || []).length;

    /* El menú y el stock van por UNA: la rama 'menu' trae los dos
       dentro. Con dos, el panel del gerente tenía cuatro abiertas toda la
       noche y la ronda de las mesas pide tres más cada seis segundos: el
       número del pollo o el vaciado se quedaban esperando turno. */
    comprobar('el panel abre 2 por su cuenta (el menú entero y las vistas)', propias, 2);
    comprobar('pero las vistas solo con la pestaña Números', soloGerente, 1);
    comprobar('el menú se escucha de un solo tirón',
        /Nube\.escuchar\('menu',/.test(pjs), true);
    comprobar('y ya no por ramas sueltas',
        /Nube\.escuchar\('menu\//.test(pjs), false);

    const delGerente = panel.length + propias;          // 1 + 2
    const delAsador  = panel.length + propias - 1;      // sin las vistas
    comprobar('total del panel del gerente', delGerente, 3);
    comprobar('total del panel del asador', delAsador, 2);

    /* LA CUENTA QUE IMPORTA: el asador abre el panel en el mismo teléfono
       donde tiene la parrilla. Antes eran 5 + 2 = 7 y el tope son 6: una
       se quedaba colgada, el navegador no dice cuál, y podía ser el
       timbre. Ahora son 2 + 2 = 4, y quedan dos libres para ENVIAR — que
       es lo que nunca puede faltar. */
    comprobar('parrilla + panel del asador caben en el tope de 6',
        estacion.length + delAsador <= 6, true);
    comprobar('y sobran dos para enviar',
        estacion.length + delAsador <= 4, true);

    /* Y el gerente que toma pedidos en la comanda y tiene el panel en el
       mismo teléfono: 2 + 3 = 5. Antes eran 6 y no quedaba NINGUNA para
       enviar — el vaciado y el stock solo salían cuando Android cerraba
       la otra aplicación por su cuenta. */
    comprobar('comanda + panel del gerente dejan una para enviar',
        comanda.length + delGerente <= 5, true);

    comprobar('el panel no escucha el timbre, que no pinta',
        /escuchar\('servicio\/llamadas'/.test(pjs), false);

    /* El menú del gerente —agotados y stock— dejó de escucharse en vivo
       y pasó a preguntarse cada seis segundos, para dejarle la conexión
       al timbre. Un plato agotado puede tardar seis segundos; un timbre
       que tarda seis segundos es un timbre que el de la cocina cree que
       no funcionó, y lo toca otra vez. */
    const com = fuente('js/comanda.js');
    comprobar('la comanda ya no escucha el menú en vivo',
        /escuchar\('menu\//.test(com), false);
    comprobar('lo pregunta en la ronda, de un solo tirón',
        /Sync\.leer\('menu', true\)/.test(com), true);

    // Y la nube tiene que dejar escribir la llamada a quien la hace
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules.servicio.llamadas;
    comprobar('la rama de las llamadas existe', !!reglas, true);

    /* "auth != null" no basta: Firebase deja que cualquiera se cree una
       cuenta con la apiKey, que es pública. Tiene que ser una de las cinco. */
    const LOCAL = ['fbdIzi6tOwhwJwQR6xY0MLUz4UE3', 'YHeMmcUbMFdsPQrIcvT561FDunt1',
                   'rgi36tpn1KNHeDEqJN17dpbWguy2', '0elTDMQYcHSZYZHHyZ4i3RFPQEo1',
                   'eYL6FEUszadeWbFcVLSVLDswWVs2'];
    const soloDelLocal = r => typeof r === 'string' && r.startsWith('auth != null && (') &&
        LOCAL.every(u => r.includes(`auth.uid == '${u}'`)) &&
        r.split("auth.uid == '").length - 1 === LOCAL.length;
    comprobar('la lee el personal del local, no una cuenta cualquiera', soloDelLocal(reglas['.read']), true);
    comprobar('la escriben la cocina y el asador',
        /rgi36tpn1KNHeDEqJN17dpbWguy2/.test(reglas.$aQuien['.write']) &&
        /0elTDMQYcHSZYZHHyZ4i3RFPQEo1/.test(reglas.$aQuien['.write']), true);
    comprobar('pero no el mesero, que es a quien llaman',
        /YHeMmcUbMFdsPQrIcvT561FDunt1/.test(reglas.$aQuien['.write']), false);
    comprobar('y un campo que no está en la lista no entra',
        reglas.$aQuien.$otro['.validate'], false);

    /* LA LLAMADA TIENE QUE SONAR CON EL CELULAR DORMIDO.

       Android duerme el AudioContext al bloquear la pantalla o al
       cambiar de aplicacion. A la cocina le suenan los pedidos igual
       porque estacion.js lleva DOS vias: el contexto y un <audio> con el
       tono ya fabricado, que una vez soltado sigue sonando.

       La primera version de llamada.js solo tenia la primera, asi que la
       llamada se quedaba muda justo cuando mas falta hacia: con el
       celular del mesero en el bolsillo. */
    const lla = fuente('js/llamada.js');
    comprobar('la llamada fabrica su propio WAV',
        /function fabricarWav/.test(lla), true);
    comprobar('y lo suelta por un <audio> aparte',
        /new Audio\(URL\.createObjectURL/.test(lla), true);
    comprobar('si la primera vía falla, prueba la segunda',
        /const sono = await sonarRespaldo\(\)/.test(lla), true);
    comprobar('lo que no pudo sonar se reintenta',
        /if \(!sono\) \{ volverAIntentar/.test(lla), true);
    comprobar('y se vuelve a probar al regresar a la pantalla',
        /visibilitychange/.test(lla), true);

    /* UN CARTEL ESCONDIDO NO PUEDE SEGUIR TAPANDO.

       El navegador esconde lo que lleva `hidden` con display:none, pero
       cualquier display escrito en la hoja de estilos le gana. El cartel
       de la llamada es fixed y ocupa toda la franja de abajo: sin la
       regla que lo apaga se quedaba invisible PERO PUESTO, y el pie de
       la pantalla —los enlaces, el botón de "Pedido para llevar"— dejaba
       de responder al dedo sin que nadie entendiera por qué. */
    const css = fuente('css/servicio.css');
    comprobar('el cartel escondido no se come los toques',
        /\.llamada-caja\[hidden\]\s*\{\s*display:\s*none/.test(css), true);
}

/* ============================================================
   "ESCRIBO BORRAR Y NO SE BORRA"

   Lo reporto el dueño. El panel borraba la nube, se limpiaba a si mismo
   y decia "Servicio vaciado" — pero las pantallas del salon recibian
   ese vacio, lo tomaban por "no hay novedades" y se quedaban con las
   mesas ocupadas. Desde donde se trabaja, el boton no borraba nada.
   ============================================================ */

async function probarVaciarDeVerdad() {
    console.log('\n--- Vaciar el servicio se tiene que notar en el salón ---');
    nubeLimpia();
    const gerente = celular('gerente');
    const mesero  = celular('mesero');
    mesero.corre(`Servicio.iniciar(() => {})`);

    // El mesero tiene la mesa 3 abierta con su pedido
    mesero.corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    comprobar('el mesero tiene la mesa 3 ocupada',
        mesero.corre(`!!Servicio.sesionDeMesa(3)`), true);

    // Se le da tiempo a que la cola salga: lo pendiente no se tira
    await respirar();
    comprobar('y ya salió a la nube', mesero.corre(`Servicio.pendientes()`), 0);

    // El gerente vacia el servicio desde el panel
    await gerente.corre(`Servicio.vaciarTodo()`);
    comprobar('en el panel se vacía', gerente.corre(`Object.keys(Servicio.getComandas()).length`), 0);

    /* Y la nube le grita el vacio al celular del mesero. ESTO es lo que
       se ignoraba: llegaba null y se leia como "no hay novedades". */
    mesero.eco('/', null, false);
    comprobar('al mesero también se le vacían las comandas',
        mesero.corre(`Object.keys(Servicio.getComandas()).length`), 0);

    /* Las mesas no van por el canal en vivo sino por la ronda: llegan
       unos segundos despues, y tambien tienen que irse. */
    nube.vacio = true;
    mesero.corre(`Servicio.iniciar(() => {})`);
    await respirar();
    comprobar('y la mesa 3 queda libre',
        mesero.corre(`!!Servicio.sesionDeMesa(3)`), false);
    nube.vacio = false;

    /* PERO lo que este celular todavia no ha podido mandar NO se tira:
       nadie mas lo ha visto, asi que no es algo que el gerente
       estuviera borrando. */
    nubeLimpia();
    nube.caida = true;
    const solo = celular('mesero');
    solo.corre(`Servicio.iniciar(() => {})`);
    solo.corre(`Servicio.enviarComanda({ mesa: 7, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] })`);
    comprobar('quedó sin mandar', solo.corre(`Servicio.pendientes() > 0`), true);

    solo.eco('/', null, false);
    comprobar('el pedido sin mandar NO se pierde',
        solo.corre(`Object.keys(Servicio.getComandas()).length`), 1);
    comprobar('y su mesa sigue en pie', solo.corre(`!!Servicio.sesionDeMesa(7)`), true);
    nube.caida = false;
}

/* ============================================================
   DOS NOMBRES PARA EL MISMO PLATO

   En la carta se vende "Mixto 2 Carnes", que es lo que el comensal
   entiende. En la cocina se habla de proteinas. Son dos nombres para lo
   mismo y cada uno vale en su sitio.
   ============================================================ */

function probarNombreInterno() {
    console.log('\n--- El mixto se llama distinto adentro y afuera ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    comprobar('en la carta sigue diciendo Carnes',
        corre(`Store.findPlato('m1').nombre`), 'Mixto 2 Carnes');
    comprobar('pero puertas adentro son Proteinas',
        corre(`Servicio.nombreInterno('m1')`), 'Mixto 2 Proteínas');
    comprobar('y el especial tambien',
        corre(`Servicio.nombreInterno('m4')`), 'Mixto 3 Proteínas Especial');

    /* Un plato sin nombre interno usa el suyo: no hay que declarar nada
       para los 44 platos que se llaman igual en los dos lados. */
    comprobar('un pollo se llama igual en todos lados',
        corre(`Servicio.nombreInterno('p5')`), 'Pollo Asado');

    /* Y lo que ya no esta en el menu —una cerveza de la tienda— se queda
       con el nombre que quedo escrito en la comanda. */
    comprobar('una bebida de la tienda conserva el suyo',
        corre(`Servicio.nombreDeItem({ platoId: 'x9', nombre: 'Pilsener' })`), 'Pilsener');

    /* LA CARTA DEL COMENSAL NO SE TOCA. Esto es lo que pidio el dueño:
       el cambio es para el personal. Si app.js empezara a usar el nombre
       interno, el comensal veria "proteinas" en el menu. */
    const app = fuente('js/app.js');
    comprobar('la carta del comensal no usa el nombre interno',
        /nombreInterno|nombreDeItem/.test(app), false);

    // Y las pantallas del personal si
    ['js/comanda.js', 'js/estacion.js', 'js/servir.js', 'js/panel.js'].forEach(f => {
        comprobar('   ' + f.replace('js/', '') + ' usa el interno',
            /nombreInterno|nombreDeItem/.test(fuente(f)), true);
    });
}

/* ============================================================
   LO QUE EL ASADOR TIENE QUE SACAR

   El asador vio el contador de arroz de la cocina y pidio el suyo. La
   diferencia esta en como se cuenta: el arroz es un numero solo, y esto
   va POR PLATO, con las carnes del mixto, que es como el lo cocina.

   Lo delicado es lo mismo de siempre: si el numero miente una vez, deja
   de mirarse. Aqui se comprueba que junte lo que es igual, que separe
   lo que no lo es, y sobre todo que BAJE cuando el trabajo se hace.
   ============================================================ */

function probarPorSacar() {
    console.log('\n--- Lo que el asador tiene que sacar ---');
    nubeLimpia();
    const { corre } = celular('asador');

    const pedir = (nombre, comanda) =>
        corre(`(() => {
            const t = Servicio.getComandas();
            t['${nombre}'] = ${JSON.stringify(comanda)};
            localStorage.setItem('srv_comandas', JSON.stringify(t));
        })()`);

    const sacar = () => corre(`Servicio.porSacar()`);
    const comoSale = () => corre(`Servicio.porSacar().map(f => f.cantidad + ' ' + f.nombre)`);

    comprobar('sin pedidos no hay nada que sacar', sacar().length, 0);

    pedir('n1', { id: 'n1', sesion: 's1', mesa: 3, creado: 1, estado: 'nuevo', items: [
        { uid: 'a', platoId: 'p2', nombre: 'Chuleta',     cantidad: 1, precio: 4,   estacion: 'asador' },
        { uid: 'b', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 2, precio: 3.5, estacion: 'asador' }
    ]});

    comprobar('lo pedido aparece',            comoSale(), ['2 Pollo Asado', '1 Chuleta']);
    comprobar('y el monton grande va primero', sacar()[0].nombre, 'Pollo Asado');

    /* EL MIXTO NO SE DESARMA. El asador lo pidio asi con sus palabras:
       un mixto de pollo y carne no son un pollo y una carne sueltas,
       es un plato que sale junto. */
    pedir('n2', { id: 'n2', sesion: 's2', mesa: 4, creado: 2, estado: 'nuevo', items: [
        { uid: 'c', platoId: 'm1', nombre: 'Mixto 2 Carnes', cantidad: 1, precio: 6,
          estacion: 'asador', elegidas: ['p5', 'p1'] }
    ]});

    const mixto = () => sacar().find(f => f.platoId === 'm1');
    comprobar('el mixto va entero y con su nombre de adentro',
        mixto().nombre, 'Mixto 2 Proteínas');
    comprobar('y dice de que carnes es',
        mixto().elegidas, ['Pollo Asado', 'Carne Asada']);
    comprobar('sin inflar el pollo suelto',
        sacar().find(f => f.platoId === 'p5').cantidad, 2);

    /* Dos mixtos iguales son "2", y da igual en que orden los escogio
       el mesero: pollo+carne y carne+pollo se cocinan igual. */
    pedir('n3', { id: 'n3', sesion: 's3', mesa: 5, creado: 3, estado: 'nuevo', items: [
        { uid: 'd', platoId: 'm1', nombre: 'Mixto 2 Carnes', cantidad: 1, precio: 6,
          estacion: 'asador', elegidas: ['p1', 'p5'] }
    ]});
    comprobar('el mismo mixto al reves es el mismo renglon', mixto().cantidad, 2);

    // Pero un mixto de OTRAS carnes es otro renglon: es otro trabajo
    pedir('n4', { id: 'n4', sesion: 's4', mesa: 6, creado: 4, estado: 'nuevo', items: [
        { uid: 'e', platoId: 'm2', nombre: 'Mixto 2 Carnes Especial', cantidad: 3, precio: 7,
          estacion: 'asador', elegidas: ['p3', 'p5'] }
    ]});
    comprobar('otro mixto con otras carnes va aparte',
        sacar().filter(f => String(f.platoId).startsWith('m')).length, 2);
    comprobar('y ahora el especial manda, que son tres',
        sacar()[0].nombre, 'Mixto 2 Proteínas Especial');

    /* El termino NO separa: una chuleta a punto y otra bien cocida son
       dos chuletas que sacar de la nevera. El detalle fino sigue en la
       tarjeta, que es donde se cocina. */
    pedir('n5', { id: 'n5', sesion: 's5', mesa: 7, creado: 5, estado: 'nuevo', items: [
        { uid: 'f', platoId: 'p2', nombre: 'Chuleta', cantidad: 1, precio: 4,
          estacion: 'asador', termino: 'bien cocida' }
    ]});
    comprobar('el termino no parte el renglon',
        sacar().find(f => f.platoId === 'p2').cantidad, 2);

    // Lo de la cocina no es suyo: el asador no saca bebidas ni arroz suelto
    pedir('n6', { id: 'n6', sesion: 's6', mesa: 8, creado: 6, estado: 'nuevo', items: [
        { uid: 'g', platoId: 'r1', nombre: 'Arroz', cantidad: 4, precio: 1.5, estacion: 'cocina' }
    ]});
    comprobar('lo de la cocina no le sale al asador',
        sacar().some(f => f.platoId === 'r1'), false);

    /* Y LO QUE IMPORTA: BAJA AL TRABAJAR. Un numero que no baja cuando
       se hace el trabajo deja de mirarse a la media hora. */
    corre(`Servicio.marcarSacado('n1', true)`);
    comprobar('lo sacado deja de contar',
        sacar().some(f => f.platoId === 'p5'), false);
    comprobar('pero la chuleta de otra mesa sigue ahi',
        sacar().find(f => f.platoId === 'p2').cantidad, 1);

    corre(`(() => {
        const t = Servicio.getComandas();
        Object.keys(t).forEach(k => { t[k].sacado = true; });
        localStorage.setItem('srv_comandas', JSON.stringify(t));
    })()`);
    comprobar('con todo sacado, la barra se vacia', sacar().length, 0);

    /* La barra vive en la parrilla y en ninguna otra pantalla: la
       cocina no saca proteinas, tiene su arroz. */
    comprobar('la parrilla tiene su sitio en el HTML',
        /id="porsacar"/.test(fuente('parrilla.html')), true);
    comprobar('y la cocina no',
        /id="porsacar"/.test(fuente('cocina.html')), false);
    comprobar('va pegada a la cabecera, no flotando suelta',
        /srv-fijo[\s\S]*?srv-top[\s\S]*?id="porsacar"/.test(fuente('parrilla.html')), true);
    comprobar('y se pinta en cada vuelta del tablero',
        /pintarPorSacar\(\);/.test(fuente('js/estacion.js')), true);
}

/* ============================================================
   Y LA BARRA SE PLIEGA

   El asador la pidio plegable despues de verla. Lo que hay que vigilar
   no es que se abra y se cierre —eso lo hace el navegador solo— sino
   dos cosas que si se pueden romper sin que nadie se entere:

     · Que PLEGADA siga diciendo algo. Una barra que al cerrarse no deja
       nada obliga a abrirla para saber si valia la pena abrirla.
     · Que NO SE ABRA SOLA. El tablero se repinta cada pocos segundos y
       en cada comanda que entra; si el repintado la reabriera, plegarla
       no serviria de nada en plena noche, que es cuando se pliega.
   ============================================================ */

function probarPorSacarPlegable() {
    console.log('\n--- Y la barra del asador se pliega ---');
    const p = pantallaEstacion('asador');

    const poner = comandas =>
        p.corre(`localStorage.setItem('srv_comandas', ${JSON.stringify(JSON.stringify(comandas))})`);

    const barra  = () => p.nodo('porsacar');
    const titulo = () => (barra().innerHTML.match(/<summary[\s\S]*?<\/summary>/) || [''])[0];
    const total  = () => Number((barra().innerHTML.match(/ps-total">(\d+)/) || [])[1]);

    poner({
        a: { id: 'a', sesion: 's1', mesa: 3, creado: 1, estado: 'nuevo', sacado: false, items: [
            { uid: '1', platoId: 'p2', nombre: 'Chuleta', cantidad: 3, precio: 4, estacion: 'asador' }
        ]}
    });
    p.corre('pintarPorSacar()');

    comprobar('la primera vez sale abierta', barra().open, true);
    comprobar('y el titulo lleva el total',  total(), 3);

    /* El asador la pliega. Queda apuntado en ESTE celular: es como mira
       uno su pantalla, no un dato del local. */
    p.corre(`localStorage.setItem('srv_porsacar_abierto', 'no')`);
    p.corre('pintarPorSacar()');

    comprobar('plegada sigue plegada al repintar', barra().open, false);
    comprobar('y plegada todavia dice cuantos hay', total(), 3);
    comprobar('el titulo se ve siempre', /Por sacar/.test(titulo()), true);

    // Entra otro pedido: el tablero se repinta y NO se la abre en la cara
    poner({
        a: { id: 'a', sesion: 's1', mesa: 3, creado: 1, estado: 'nuevo', sacado: false, items: [
            { uid: '1', platoId: 'p2', nombre: 'Chuleta', cantidad: 3, precio: 4, estacion: 'asador' }
        ]},
        b: { id: 'b', sesion: 's2', mesa: 5, creado: 2, estado: 'nuevo', sacado: false, items: [
            { uid: '2', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 2, precio: 3.5, estacion: 'asador' }
        ]}
    });
    p.corre('pintarPorSacar()');

    comprobar('un pedido nuevo no la abre sola', barra().open, false);
    comprobar('pero el total sube igual',        total(), 5);

    // Y si la vuelve a abrir, se queda abierta
    p.corre(`localStorage.setItem('srv_porsacar_abierto', 'si')`);
    p.corre('pintarPorSacar()');
    comprobar('vuelve a abrirse cuando el la abre', barra().open, true);

    comprobar('en el HTML es un acordeon de verdad',
        /<details class="srv-porsacar" id="porsacar" hidden open><\/details>/.test(fuente('parrilla.html')), true);
    comprobar('y el toque queda apuntado en este celular',
        /addEventListener\('toggle'/.test(fuente('js/estacion.js')), true);
}

/* ============================================================
   CONTABILIDAD DE PLATOS

   Lo que salio de la cocina y de la parrilla. Sin bebidas ni porciones
   de guarnicion: el gerente pidio ver lo que se cocina.
   ============================================================ */

function probarContabilidad() {
    console.log('\n--- Contabilidad de platos ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p5', nombre: 'Pollo Asado',   precio: 3.5, cantidad: 2 },
        { platoId: 'q1', nombre: 'Porción de Pollo', precio: 2, cantidad: 1 },
        { platoId: 'j1', nombre: 'Junior de Pollo',  precio: 2.5, cantidad: 1 },
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 4 },
        { platoId: 'r1', nombre: 'Arroz',         precio: 1.5, cantidad: 3 },
        { platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1,
          elegidas: ['p5', 'p1'] }] })`);

    /* Se cuenta con la misma regla que el panel: fuera bebidas,
       porciones de guarnicion y extras. */
    const cuenta = corre(`(() => {
        const FUERA = ['bebidas', 'porciones', 'extras'];
        const platos = {}, proteinas = {};
        Object.values(Servicio.getComandas()).forEach(c => c.items.forEach(it => {
            if (it.automatico) return;
            const cat = Servicio.categoriaDe(it.platoId);
            if (!cat || FUERA.includes(cat.id)) return;
            platos[Servicio.nombreDeItem(it)] = (platos[Servicio.nombreDeItem(it)] || 0) + it.cantidad;
            const cons = Servicio.consumoDe(it);
            Object.keys(cons).forEach(p => { proteinas[p] = (proteinas[p] || 0) + cons[p]; });
        }));
        return { platos, proteinas };
    })()`);

    comprobar('el pollo asado se cuenta',        cuenta.platos['Pollo Asado'], 2);
    comprobar('la porción de proteína también',  cuenta.platos['Porción de Pollo'], 1);
    comprobar('y el junior',                     cuenta.platos['Junior de Pollo'], 1);
    comprobar('el mixto sale con su nombre de adentro',
        cuenta.platos['Mixto 2 Proteínas'], 1);

    comprobar('las colas NO se cuentan',   cuenta.platos['Cola personal'], undefined);
    comprobar('el arroz suelto tampoco',   cuenta.platos['Arroz'], undefined);

    /* Y desarmado: el mixto es UN plato pero DOS proteinas. Las dos
       cuentas son verdad y responden preguntas distintas. */
    comprobar('el mixto suma sus dos proteínas por separado',
        [cuenta.proteinas.pollo, cuenta.proteinas.carne], [5, 1]);

    // La pestaña existe y el panel la dibuja
    comprobar('el panel tiene su pestaña',
        /data-tab="platos"/.test(fuente('panel.html')), true);
    comprobar('y sabe qué dejar fuera',
        /FUERA_DE_CUENTA = \['bebidas', 'porciones', 'extras'\]/.test(fuente('js/panel.js')), true);

    /* LO VENDIDO TIENE QUE CUADRAR CON LA TABLA.
       El gerente suma las filas a mano. Si la cifra de arriba trae la
       plata de las colas —que no salen en ninguna fila— le falta plata
       y piensa lo peor. Aquí se comprueban las dos cuentas por separado
       con los mismos números de la comanda de arriba:
         platos  2×3.5 + 2 + 2.5 + 6      = 17.50
         caja    17.50 + 4×0.5 + 3×1.5    = 24.00 */
    const plata = corre(`(() => {
        const FUERA = ['bebidas', 'porciones', 'extras'];
        let cocina = 0, caja = 0;
        Object.values(Servicio.getComandas()).forEach(c => c.items.forEach(it => {
            const vale = (it.precio || 0) * (it.cantidad || 0);
            caja += vale;
            const cat = Servicio.categoriaDe(it.platoId);
            if (it.automatico || !cat || FUERA.includes(cat.id)) return;
            cocina += vale;
        }));
        return { cocina: Math.round(cocina * 100) / 100, caja: Math.round(caja * 100) / 100 };
    })()`);

    comprobar('lo vendido en platos es lo que suman las filas', plata.cocina, 17.5);
    comprobar('y la caja entera es otra cifra, más grande',     plata.caja, 24);

    /* Que el panel enseñe la que cuadra, y SOLO esa: la cifra grande es
       «cocina», los importes de los platos. La caja entera se sigue
       guardando, pero en esta pestaña no se enseña. */
    const panel = fuente('js/panel.js');
    comprobar('el panel suma la plata de los platos aparte',
        /cocina\s*\+=\s*d\.platos\[id\]\.i/.test(panel), true);
    comprobar('la cifra grande es la de los platos',
        /cont-cifra">\$\{dinero\(cocina\)\}/.test(panel), true);
    comprobar('el día por día también cuenta solo platos',
        /cont-num">\$\{dinero\(plataDePlatos\(d\.platos\)\)\}/.test(panel), true);
}

/* ============================================================
   FIAR, Y LA CUENTA QUE NO SE BORRA

   Dos cosas que el dueño pidio juntas y que van de la mano: los pedidos
   se pueden borrar cada noche, la contabilidad no se borra nunca, y lo
   fiado no se borra hasta que paguen.
   ============================================================ */

async function probarFiar() {
    console.log('\n--- Fiar: se lo lleva ahora y paga despues ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    corre(`Servicio.enviarComanda({ mesa: 5, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 },
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] })`);

    const lineas = corre(`Servicio.cuentaDe({ mesa: 5 }).items
        .map(l => ({ platoId: l.platoId, precio: l.precio, cantidad: l.pendiente }))`);

    /* SIN NOMBRE NO HAY FIADO. Un "debe $7.50" sin dueño no se puede
       cobrar nunca, y a las tres semanas nadie se acuerda. */
    comprobar('sin nombre no se fia',
        corre(`Servicio.fiar({ mesa: 5, lineas: ${JSON.stringify(lineas)}, nombre: '  ' })`), null);
    comprobar('y la mesa sigue abierta', corre(`!!Servicio.sesionDeMesa(5)`), true);

    const deuda = corre(`Servicio.fiar({ mesa: 5, lineas: ${JSON.stringify(lineas)}, nombre: 'Don Luis' })`);
    comprobar('con nombre si', deuda.nombre, 'Don Luis');
    comprobar('y guarda cuanto debe', deuda.monto, 7.5);
    comprobar('y quien lo autorizo', deuda.autorizo, 'mesero@carbon.local');
    comprobar('y qué se llevó', deuda.lineas.length, 2);

    /* La mesa SE LIBERA: la gente se fue y la mesa esta vacia. Lo que
       queda pendiente es la plata, no el sitio. */
    comprobar('la mesa queda libre', corre(`!!Servicio.sesionDeMesa(5)`), false);

    // Y la venta quedo anotada como cualquier cobro, con su forma
    comprobar('la venta se anota el dia que paso',
        corre(`Object.values(Servicio.getPagos())[0].forma`), 'fiado');

    comprobar('sale en la lista de lo que se debe',
        corre(`Servicio.fiadosPendientes().map(f => f.nombre)`), ['Don Luis']);
    comprobar('y suma el total', corre(`Servicio.totalFiado()`), 7.5);

    // Cuando paga, desaparece
    comprobar('pagó y se va de la lista', corre(`Servicio.pagarFiado('${deuda.id}')`), true);
    comprobar('ya no debe nada', corre(`Servicio.totalFiado()`), 0);
}

async function probarContabilidadQueNoSeBorra() {
    console.log('\n--- La contabilidad no se borra al vaciar el servicio ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 },
        { platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1, elegidas: ['p5','p1'] },
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 4 }] })`);
    await respirar();

    const hoy = corre(`Servicio.fechaDe(Date.now())`);

    // Se vacia el servicio, como cada noche
    comprobar('se vacía sin problema', await corre(`Servicio.vaciarTodo()`), true);
    comprobar('las comandas se fueron',
        corre(`Object.keys(Servicio.getComandas()).length`), 0);

    /* PERO LA CUENTA SE QUEDA. Esto es lo que pidio el dueño con todas
       sus letras: los pedidos si, la contabilidad nunca. */
    const dia = corre(`Servicio.getContabilidad()['${hoy}']`);
    comprobar('el resumen del día quedó guardado', !!dia, true);
    comprobar('con los 2 pollos', dia.platos.p5.c, 2);
    comprobar('y el mixto', dia.platos.m1.c, 1);
    comprobar('las 4 colas NO están en los platos', dia.platos.b3, undefined);
    comprobar('pero su plata SÍ está en el total', dia.total, 15);
    comprobar('y el mixto quedó desarmado en proteínas',
        [dia.proteinas.pollo, dia.proteinas.carne], [3, 1]);
    comprobar('y una mesa atendida', dia.mesas, 1);

    /* Y NO SE CUENTA DOS VECES. Vaciar otra vez sin pedidos nuevos no
       puede inflar la cuenta de ayer. */
    await corre(`Servicio.vaciarTodo()`);
    comprobar('vaciar dos veces no duplica nada',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 2);

    // Lo de la noche siguiente se SUMA, no reemplaza
    corre(`Servicio.enviarComanda({ mesa: 1, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 3 }] })`);
    await respirar();
    await corre(`Servicio.vaciarTodo()`);
    comprobar('lo nuevo se suma a lo que ya había',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 5);

    /* SI NO SE PUEDE APUNTAR, NO SE BORRA. Perder la contabilidad de una
       noche por un wifi flojo no tiene arreglo despues. */
    nubeLimpia();
    const g2 = celular('gerente');
    g2.corre(`Servicio.enviarComanda({ mesa: 9, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] })`);
    await respirar();
    nube.caida = true;
    comprobar('sin nube NO se vacía', await g2.corre(`Servicio.vaciarTodo()`), false);
    comprobar('y el pedido sigue ahí',
        g2.corre(`Object.keys(Servicio.getComandas()).length`), 1);
    nube.caida = false;
}

async function probarFiadoSobreviveAlVaciado() {
    console.log('\n--- Lo fiado NO se borra al vaciar el servicio ---');
    nubeLimpia();
    const { corre, propio } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 8, items: [
        { platoId: 'p3', nombre: 'Costilla', precio: 5.5, cantidad: 1 }] })`);
    await respirar();
    const l = corre(`Servicio.cuentaDe({ mesa: 8 }).items
        .map(x => ({ platoId: x.platoId, precio: x.precio, cantidad: x.pendiente }))`);
    corre(`Servicio.fiar({ mesa: 8, lineas: ${JSON.stringify(l)}, nombre: 'Marta' })`);

    await corre(`Servicio.vaciarTodo()`);

    comprobar('la deuda sigue viva después de vaciar',
        corre(`Servicio.fiadosPendientes().map(f => f.nombre)`), ['Marta']);
    comprobar('con su monto intacto', corre(`Servicio.totalFiado()`), 5.5);

    /* Y la rama de los fiados NO esta entre las que se borran de la
       nube. Si se colara ahi, la deuda desapareceria de los otros
       celulares aunque aqui siguiera. */
    const srv = fuente('js/servicio.js');
    const ramas = (srv.match(/const ramas = \[[\s\S]*?\];/) || [''])[0];
    comprobar('ni se borra de la nube', /fiados/.test(ramas), false);

    // La regla: la escriben el gerente y el mesero, la lee solo el gerente
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    comprobar('la lista de fiados solo la lee el gerente',
        /YHeMmcUbMFdsPQrIcvT561FDunt1/.test(reglas.servicio.fiados['.read']), false);
    comprobar('pero el mesero sí puede fiar',
        /YHeMmcUbMFdsPQrIcvT561FDunt1/.test(reglas.servicio.fiados.$fiado['.write']), true);
    comprobar('y la contabilidad es solo del gerente',
        /YHeMmcUbMFdsPQrIcvT561FDunt1/.test(reglas.contabilidad['.read']), false);
}

/* ============================================================
   LO QUE EL QUE SIRVE YA ENTREGO

   Medio segundo apretando una mesa la pone azul (cubiertos puestos) y
   otro medio segundo la pone verde (platos llevados). Es una libreta
   que vive SOLO en ese celular: la pantalla de servir sigue sin mandar
   nada a la nube, y eso es lo primero que se comprueba aqui.

   Lo demas que se prueba son las dos formas de perder una marca sin
   darse cuenta:

     - la mesa verde a la que le llega otra tanda y se queda en verde
       con comida esperando en la cocina
     - la mesa que se cobra y se libera, cuyo verde no puede heredarlo
       la proxima gente que se siente en esa misma mesa
   ============================================================ */

/**
 * Un celular con la pantalla de servir cargada, no solo el servicio.
 *
 * servir.js habla con el DOM, asi que hace falta un document de mentira.
 * Solo se usa lo que el archivo toca al cargarse: dejar apuntado el
 * DOMContentLoaded, que aqui no se dispara — las pruebas llaman a las
 * funciones directamente y asi no dependen del dibujo.
 */
function celularQueSirve(rol) {
    const c = celular(rol || 'servir');

    vm.runInContext(`
        var document = {
            addEventListener: () => {},
            getElementById: () => null,
            querySelectorAll: () => []
        };
        var navigator = {};
    `, c.ctx);

    vm.runInContext(fuente('js/servir.js'), c.ctx);
    c.corre('MARCAS = leerMarcas()');
    return c;
}

function probarLoQueYaEntrego() {
    console.log('\n--- El que sirve marca lo que ya entrego ---');
    nubeLimpia();

    /* El mesero abre dos mesas. El que sirve solo mira: las marcas que
       ponga tienen que salir de su propia libreta. */
    const mesero = celular('mesero');
    mesero.corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    mesero.corre(`Servicio.enviarComanda({ mesa: 7, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] })`);

    const srv = celularQueSirve('servir');

    /** Lo que el celular del que sirve recibe de la nube. */
    const recibir = () => ['srv_sesiones', 'srv_comandas'].forEach(k =>
        srv.corre(`localStorage.setItem(${JSON.stringify(k)}, ${
            JSON.stringify(mesero.corre(`localStorage.getItem(${JSON.stringify(k)})`))})`));

    recibir();
    const m3 = srv.corre('Servicio.sesionDeMesa(3).id');

    /* Solo la cuenta del que sirve. El gerente entra a esta pantalla a
       ver como va el salon, no a decir que ya entrego los platos. */
    comprobar('la cuenta del que sirve puede marcar', srv.corre('puedeMarcar()'), true);
    comprobar('el gerente entra a mirar, pero no marca',
        celularQueSirve('gerente').corre('puedeMarcar()'), false);

    // gris -> azul -> verde -> gris, y se da la vuelta porque marcar de mas pasa
    comprobar('una mesa recien ocupada no tiene marca', srv.corre(`estadoDe('${m3}')`), 0);
    srv.corre(`avanzarMarca('${m3}')`);
    comprobar('medio segundo apretando: cubiertos puestos', srv.corre(`estadoDe('${m3}')`), 1);
    srv.corre(`avanzarMarca('${m3}')`);
    comprobar('otra vez: platos llevados', srv.corre(`estadoDe('${m3}')`), 2);
    srv.corre(`avanzarMarca('${m3}')`);
    comprobar('y una tercera la deshace, por si marco la mesa de al lado',
        srv.corre(`estadoDe('${m3}')`), 0);

    /* Sin esto, cualquier tropiezo —que se duerma el celular, que se
       recargue la pagina, que se caiga la señal— le borraria media
       noche de trabajo. */
    srv.corre(`avanzarMarca('${m3}'); avanzarMarca('${m3}')`);
    comprobar('la marca aguanta que se recargue la pantalla',
        srv.corre(`(() => { MARCAS = {}; MARCAS = leerMarcas(); return estadoDe('${m3}'); })()`), 2);

    /* LO IMPORTANTE: esto no sale del celular. Ni el mesero ni el
       gerente ven ese verde, y esta bien que sea asi: el color lo pone
       el que lleva los platos, y cobrar por lo que dice un color de
       otra pantalla es cobrar de oido. */
    comprobar('no manda nada a la nube al marcar',
        srv.propio.enviado.filter(e => /servicio/.test(e.rama)).length, 0);

    const js = fuente('js/servir.js');
    comprobar('la libreta se guarda en el propio celular',
        /localStorage\.setItem\(LLAVE_MARCAS/.test(js), true);

    /* UNA MESA VERDE A LA QUE LE LLEGA OTRA TANDA.
       Los cubiertos ya estan puestos y eso no se repite, pero los
       platos nuevos siguen en la cocina. Si se quedara en verde seria
       justo la mesa que se queda esperando sin que nadie lo note. */
    mesero.corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 }] })`);
    recibir();

    comprobar('piden mas comida y la mesa servida vuelve a azul',
        srv.corre(`estadoDe('${m3}')`), 1);
    srv.corre(`avanzarMarca('${m3}')`);
    comprobar('lleva los platos nuevos y vuelve a verde',
        srv.corre(`estadoDe('${m3}')`), 2);
    comprobar('y ya no baja sola otra vez',
        srv.corre(`estadoDe('${m3}')`), 2);

    /* Una bebida no la sirve el que sirve: si bajara el verde por una
       cola, la pantalla daria falsas alarmas toda la noche. */
    mesero.corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }] })`);
    recibir();
    comprobar('pero una bebida no le quita el verde',
        srv.corre(`estadoDe('${m3}')`), 2);

    /* EL RESETEO: lo hace el mesero al cobrar, sin que nadie apague nada. */
    const m7 = srv.corre('Servicio.sesionDeMesa(7).id');
    srv.corre(`avanzarMarca('${m7}'); avanzarMarca('${m7}')`);
    comprobar('la mesa 7 tambien queda servida', srv.corre(`estadoDe('${m7}')`), 2);

    mesero.corre('Servicio.cerrarMesa(7)');
    recibir();
    srv.corre('limpiarMarcas()');
    comprobar('el mesero cobra y el color se va con la mesa',
        srv.corre(`estadoDe('${m7}')`), 0);
    comprobar('y esa mesa no se queda ocupando sitio en la libreta',
        srv.corre('Object.keys(MARCAS).length'), 1);

    /* La marca es de la SESION y no del numero de mesa. Si fuera del
       numero, la gente que se sentara despues en la 7 heredaria el
       verde de los anteriores y se quedaria sin comer. */
    mesero.corre(`Servicio.enviarComanda({ mesa: 7, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] })`);
    recibir();

    comprobar('la gente que llega despues a esa mesa empieza en gris',
        srv.corre('estadoDe(Servicio.sesionDeMesa(7).id)'), 0);

    /* Medio segundo, ni un toque ni dos: el toque corto ya abria el
       pedido de la mesa y no se le puede quitar. */
    comprobar('se marca manteniendo apretado medio segundo',
        /ESPERA_MARCA\s*=\s*500/.test(js), true);
    comprobar('y el click de despedida no abre el pedido encima',
        /acaboDeMarcar/.test(js), true);

    /* El color solo no basta: con luz de tubo y la pantalla con grasa,
       el azul y el verde se parecen mas de lo que uno cree, y hay quien
       no los distingue. Por eso cada estado lleva su icono — y un icono
       que no esta en la fuente no dibuja nada, sin avisar. La primera
       version pedia `fa-circle-check`, que no existe, y las mesas
       servidas salian sin visto. */
    const iconos = fuente('css/iconos.css');
    ['fa-utensils', 'fa-check'].forEach(i =>
        comprobar(`el icono ${i} existe en la fuente`,
            new RegExp('\.' + i + ':before').test(iconos), true));

    const css = fuente('css/servicio.css');
    comprobar('el azul y el verde estan escritos para la rejilla',
        [/\.smesa\.ocupada\.puesta/.test(css), /\.smesa\.ocupada\.servida/.test(css)],
        [true, true]);
}

/* ============================================================
   EL MENÚ DEL COMENSAL ES LA PUERTA DE LA CALLE

   Su celular escribe en la nube SIN CUENTA — no tiene login, y no
   puede tenerlo: es un cliente sentado, no un empleado. Eso deja la
   bandeja del mesero abierta a cualquiera que sepa la direccion.

   Dos candados, y los dos van en las reglas. Lo del navegador es la
   cortesia —decirle por que no puede— pero cualquiera lo salta
   abriendo la consola. Lo que de verdad impide es Firebase.
   ============================================================ */

function probarLaFranjaDePedir() {
    console.log('\n--- Solo se pide dentro del horario ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    /* Ecuador es UTC-5, asi que para que en el local sean las h en punto
       hay que pedirle al reloj universal las h+5. */
    const aLaHora = h => Date.UTC(2026, 7, 10, h + 5, 0, 0);

    comprobar('a las 5 de la tarde, no', corre(`Servicio.horaDePedir(${aLaHora(17)}).ok`), false);
    comprobar('a las 6 en punto, si',    corre(`Servicio.horaDePedir(${aLaHora(18)}).ok`), true);
    // Abre a las 5:50 de la tarde
    comprobar('a las 5:49, todavía no',
        corre(`Servicio.horaDePedir(${Date.UTC(2026, 7, 10, 17 + 5, 49)}).ok`), false);
    comprobar('a las 5:50 justo, si',
        corre(`Servicio.horaDePedir(${Date.UTC(2026, 7, 10, 17 + 5, 50)}).ok`), true);
    comprobar('a las 9 de la noche, si', corre(`Servicio.horaDePedir(${aLaHora(21)}).ok`), true);
    comprobar('a las 10:30 justo, si',
        corre(`Servicio.horaDePedir(${Date.UTC(2026, 7, 10, 22 + 5, 30)}).ok`), true);
    comprobar('a las 10:31, ya no',
        corre(`Servicio.horaDePedir(${Date.UTC(2026, 7, 10, 22 + 5, 31)}).ok`), false);
    comprobar('a las 3 de la madrugada, no', corre(`Servicio.horaDePedir(${aLaHora(3)}).ok`), false);

    // Y sabe decir de que hora a que hora, que es lo que se le enseña
    comprobar('sabe decir su horario',
        [corre(`Servicio.horaDePedir().desde`), corre(`Servicio.horaDePedir().hasta`)],
        ['17:50', '22:30']);

    /* LO MISMO EN LA NUBE, que es lo unico que no se puede saltar. La
       regla se escribe en milisegundos, asi que hay que comprobar que
       los numeros son los del horario y no otros cualesquiera. */
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    const val = String(reglas.servicio.entrantes.$entrante['.validate']);
    const cfg = fuente('js/menu-data.js');

    const aMs = hhmm => {
        const p = hhmm.split(':');
        return (Number(p[0]) * 60 + Number(p[1])) * 60000;
    };
    const desde = (cfg.match(/pedirDesde:\s*'([\d:]+)'/) || [])[1];
    const hasta = (cfg.match(/pedirHasta:\s*'([\d:]+)'/) || [])[1];
    const huso  = Number((cfg.match(/husoLocal:\s*(-?\d+)/) || [])[1]);

    comprobar('la regla usa la hora del servidor, no la del celular', /\bnow\b/.test(val), true);
    comprobar('y el huso del local coincide',
        val.indexOf(String(Math.abs(huso) * 3600000)) >= 0, true);
    comprobar('la hora de apertura de la regla es la del menu',
        val.indexOf(String(aMs(desde))) >= 0, true);
    comprobar('y la de cierre tambien',
        val.indexOf(String(aMs(hasta))) >= 0, true);

    /* Y que la fecha del pedido no se pueda inventar: sin esto, se
       manda un `creado` de las 8 de la noche a las 3 de la madrugada. */
    comprobar('el pedido no puede venir con fecha inventada',
        /creado.*now -|now -.*creado/.test(val.replace(/\s+/g, ' ')), true);

    // Y un pedido no puede traer mil renglones
    comprobar('un pedido no puede traer renglones sin fin',
        /hasChild\('\d+'\)/.test(String(reglas.servicio.entrantes.$entrante.items['.validate'])), true);
}

async function probarUnPedidoPorMesa() {
    console.log('\n--- Una mesa, un pedido esperando ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const pedir = mesa => corre(`Servicio.enviarEntrante({ mesa: ${mesa}, items: [
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 2 }] })`);

    const uno = await pedir(5);
    comprobar('la mesa 5 pide y sale', uno.ok, true);
    comprobar('y queda echado su cerrojo',
        !!sacarDeNube('servicio/pidiendo/5'), true);

    const dos = await pedir(5);
    comprobar('la mesa 5 pide otra vez y NO sale', dos.ok, false);
    comprobar('y se sabe por que: ya tiene uno esperando', dos.motivo, 'ya-pidio');

    // Que a la mesa 5 le rebote no puede dejar mudo al resto del comedor
    const otra = await pedir(6);
    comprobar('la mesa 6 sigue pudiendo pedir', otra.ok, true);

    /* Y cuando el mesero lo atiende, la mesa vuelve a poder pedir. Si el
       cerrojo se quedara puesto, esa mesa no pediria en toda la noche y
       nadie relacionaria una cosa con la otra.

       Se recorre el camino de verdad: la bandeja se llena desde la nube
       —que es de donde la lee el mesero— y recien ahi se atiende. */
    corre(`Servicio.iniciar(() => {})`);
    await respirar();
    comprobar('el pedido le llega a la bandeja del mesero',
        corre(`Servicio.getEntrantes().length`), 2);

    corre(`Servicio.descartarEntrante('${uno.entrante.id}')`);
    await respirar();
    comprobar('atendido el pedido, el cerrojo se suelta',
        !!sacarDeNube('servicio/pidiendo/5'), false);

    const tres = await pedir(5);
    comprobar('y la mesa 5 puede volver a pedir', tres.ok, true);
}

/**
 * Si el pedido no sale, al comensal NO se le vacia el carrito.
 *
 * Es el fallo silencioso que mas duele: eligio ocho platos, toca pedir,
 * la nube dice que no —fuera de hora, o su mesa ya tiene uno esperando—
 * y si se le vacia el carrito igual, se queda mirando una pantalla en
 * blanco sin saber que paso y con todo por elegir otra vez.
 *
 * Se comprueba el ORDEN de lo que hace enviarPedido: la salida por el
 * fallo tiene que estar ANTES de vaciar nada.
 */
function probarQueNoSePierdeElCarrito() {
    console.log('\n--- Un pedido que no sale no le borra el carrito al comensal ---');
    const app = fuente('js/app.js');

    const cuerpo = (app.match(/async function enviarPedido\([\s\S]*?\n\}/) || [''])[0];
    comprobar('enviarPedido espera la respuesta de la nube', !!cuerpo, true);
    comprobar('y la espera de verdad, no la manda y sigue',
        /await\s+Servicio\.enviarEntrante/.test(cuerpo), true);

    const fallo  = cuerpo.indexOf('!r.ok');
    const salida = cuerpo.indexOf('return;', fallo);
    const vaciar = cuerpo.indexOf('limpiarCarrito');

    comprobar('mira si salio', fallo >= 0, true);
    comprobar('y si no salio, se va antes de tocar el carrito',
        salida > fallo && salida < vaciar, true);

    // Y que le diga las dos cosas distintas, que no son lo mismo
    comprobar('sabe decir "ya pediste, espera al mesero"',
        /ya-pidio/.test(cuerpo) && /espera/.test(cuerpo), true);

    // El horario se avisa antes de hacerle elegir mesa
    const antes = (app.match(/function confirmarPedido\([\s\S]*?\n\}/) || [''])[0];
    comprobar('el horario se avisa antes de preguntar la mesa',
        antes.indexOf('horaDePedir') >= 0 &&
        antes.indexOf('horaDePedir') < antes.indexOf('preguntarMesa'), true);
}

function probarQueElCerrojoNoSeAtasca() {
    console.log('\n--- Un cerrojo trabado no deja la mesa muda toda la noche ---');
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    const cerrojo = reglas.servicio.pidiendo;

    comprobar('la rama del cerrojo existe', !!cerrojo, true);

    const w = String(cerrojo.$mesa['.write']);
    /* Desde que el comensal pide con su QR, la bandeja vieja y su cerrojo
       son solo del personal. Abierto a cualquiera, el cerrojo dejaba que un
       desconocido bloqueara todas las mesas sin pedir nada. */
    comprobar('quien no es del local no lo toca', /^auth != null && \(auth\.uid == /.test(w) && !/!data\.exists/.test(w), true);
    comprobar('el mesero puede soltarlo',
        w.indexOf('YHeMmcUbMFdsPQrIcvT561FDunt1') >= 0, true);

    /* Y vaciar el servicio tiene que llevarselos: si la bandeja se
       vacia y los cerrojos se quedan, hay mesas sin poder pedir por un
       pedido que ya no existe. */
    const lista = (fuente('js/servicio.js').match(/const ramas = \[([\s\S]*?)\];/) || ['', ''])[1];
    comprobar('vaciar el servicio se lleva los cerrojos',
        /servicio\/pidiendo/.test(lista), true);
}

/* ============================================================
   EL ASADOR ENTRA AL PANEL, PERO NO A TODO

   Ve el menu, la contabilidad y la libreta de gastos, que escribe con
   el gerente. No ve los pedidos, ni los numeros, ni los datos del local.

   LO QUE ESTA PRUEBA VIGILA DE VERDAD no es que la pestania se
   esconda: esconder un boton no guarda nada, y quien sepa la direccion
   entra igual. Lo que vigila es que las dos listas vayan juntas —la de
   pestanias en panel.js y la de permisos en firebase-rules.json— porque
   abrir una pestania sin abrir su regla deja una pantalla vacia, y
   abrir la regla sin la pestania regala un dato sin que nadie lo note.
   ============================================================ */

function probarElPanelDelAsador() {
    console.log('\n--- El asador entra al panel, pero solo a tres pestanias ---');

    const src = fuente('js/panel.js');
    const bloque = (src.match(/const PESTANAS = \{([\s\S]*?)\};/) || ['', ''])[1];
    const listaDe = rol => {
        const m = bloque.match(new RegExp(rol + "\\s*:\\s*\\[([^\\]]*)\\]"));
        return m ? m[1].split(',').map(s => s.trim().replace(/'/g, '')).filter(Boolean) : null;
    };

    const delGerente = listaDe('gerente');
    const delAsador  = listaDe('parrilla');

    comprobar('el gerente ve las ocho, con la de mesas y platos y la de domicilio',
        delGerente, ['hoy', 'menu', 'carta', 'numeros', 'platos', 'gastos', 'domicilio', 'local']);
    comprobar('el asador ve el menu, la contabilidad y los gastos',
        delAsador, ['menu', 'platos', 'gastos']);
    comprobar('y NO los pedidos, las mesas y platos, los numeros ni el local',
        ['hoy', 'carta', 'numeros', 'local'].filter(t => delAsador.indexOf(t) >= 0), []);

    /* Las pestanias que existen en el HTML son las que se pueden
       repartir: una lista que nombre una pestania que ya no existe deja
       al asador mirando una pantalla en blanco. */
    const html = fuente('panel.html');
    const enHtml = (html.match(/data-tab="([a-z]+)"/g) || []).map(s => s.replace(/.*"([a-z]+)"/, '$1'));
    comprobar('todas las pestanias repartidas existen en la pagina',
        delGerente.concat(delAsador).filter(t => enHtml.indexOf(t) < 0), []);

    /* Quien es quien, leido de EQUIPO. Los uid se sacan de ahi y no de
       una lista escrita a mano aqui, que se quedaria vieja. */
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    const equipo = (fuente('js/menu-data.js').match(/const EQUIPO = \{([\s\S]*?)\};/) || ['', ''])[1];
    const uidDe = rol => {
        const m = equipo.match(new RegExp("'([^']+)':\\s*'" + rol + "'"));
        return m ? m[1] : null;
    };
    const ASADOR = uidDe('parrilla'), MESERO = uidDe('mesero'), COCINA = uidDe('cocina');
    comprobar('se encontro el uid del asador en EQUIPO', !!ASADOR, true);

    /* ---- LA PUERTA, EJECUTADA DE VERDAD ----

       Se levanta panel.js con un documento de mentira y se le pregunta
       por cada cuenta del local. Comprobar el texto del archivo no
       serviria: lo que hay que saber es a quien deja pasar. */
    const puerta = quien => {
        const ctx = vm.createContext({
            console, Date, Math, JSON, Promise,
            Sync: {
                activo: true,
                haySesion: () => !!quien,
                uidSesion: () => (quien ? quien.uid : null),
                rolSesion: () => (quien ? quien.rol : null),
                correoSesion: () => null,
                escuchar: () => (() => {}), guardar: async () => false,
                parchear: async () => false, agregar: async () => false,
                leer: async () => null, salir() {}, entrar() {}
            },
            Store: { getConfig: () => ({ gerenteUid: uidDe('gerente') }) },
            document: { addEventListener: () => {}, getElementById: () => null,
                        querySelector: () => null, querySelectorAll: () => [] },
            sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
            localStorage:   { getItem: () => null, setItem: () => {}, removeItem: () => {} },
            window: { addEventListener: () => {} },
            setTimeout: () => 0, setInterval: () => 0, clearTimeout: () => {}
        });
        vm.runInContext(src, ctx);
        return {
            rol: vm.runInContext('rolPanel()', ctx),
            entra: vm.runInContext('sesionValida()', ctx),
            pestanas: vm.runInContext('misPestanas()', ctx)
        };
    };

    const gerente = puerta({ uid: uidDe('gerente'), rol: 'gerente' });
    comprobar('el gerente entra', gerente.entra, true);
    comprobar('y ve las ocho', gerente.pestanas.length, 8);

    const asador = puerta({ uid: ASADOR, rol: 'parrilla' });
    comprobar('el asador entra', asador.entra, true);
    comprobar('y ve solo tres', asador.pestanas, ['menu', 'platos', 'gastos']);

    const cocina = puerta({ uid: COCINA, rol: 'cocina' });
    comprobar('la cocina NO entra', cocina.entra, false);
    comprobar('el mesero tampoco',
        puerta({ uid: MESERO, rol: 'mesero' }).entra, false);
    comprobar('y sin sesion, nadie', puerta(null).entra, false);

    /* EL AGUJERO QUE HAY QUE VIGILAR. Cuando EQUIPO esta vacia,
       rolSesion() responde 'gerente' a cualquiera con cuenta, para que
       un local recien montado no se quede sin pantallas. Si el panel se
       fiara de eso, cualquier cuenta del local abriria la contabilidad
       entera escribiendo la direccion. */
    comprobar('una cuenta cualquiera que se diga "gerente" no entra',
        puerta({ uid: 'uid-de-cualquiera', rol: 'gerente' }).entra, false);

    /* ---- Y EL REPARTO, CORRIENDO CONTRA UN DOCUMENTO DE MENTIRA ----

       ajustarPestanasSegunRol() es quien decide lo que se ve. Mirar el
       texto del archivo no dice si esconde lo que tiene que esconder. */
    const reparte = quien => {
        const TABS = ['hoy', 'menu', 'numeros', 'platos', 'gastos', 'local'];
        const clase = () => ({ add() {}, remove() {}, contains: () => false });
        const tabs = TABS.map(t => ({ dataset: { tab: t }, hidden: false, classList: clase() }));
        const volver = { hidden: false };

        const ctx = vm.createContext({
            console, Date, Math, JSON, Promise,
            Sync: {
                activo: true, haySesion: () => true,
                uidSesion: () => quien.uid, rolSesion: () => quien.rol,
                correoSesion: () => null, escuchar: () => (() => {}),
                guardar: async () => false, parchear: async () => false,
                agregar: async () => false, leer: async () => null, salir() {}, entrar() {}
            },
            Store: { getConfig: () => ({ gerenteUid: uidDe('gerente') }) },
            document: {
                addEventListener: () => {},
                getElementById: id => (id === 'volver-estacion' ? volver : null),
                querySelector: sel => (sel === '.tab:not([hidden])'
                    ? tabs.find(t => !t.hidden) || null : null),
                querySelectorAll: sel => (sel === '.tab' ? tabs : [])
            },
            sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
            localStorage:   { getItem: () => null, setItem: () => {}, removeItem: () => {} },
            window: { addEventListener: () => {} },
            setTimeout: () => 0, setInterval: () => 0, clearTimeout: () => {}
        });
        vm.runInContext(src, ctx);
        vm.runInContext('ajustarPestanasSegunRol()', ctx);
        return { visibles: tabs.filter(t => !t.hidden).map(t => t.dataset.tab), volver };
    };

    const vistaGerente = reparte({ uid: uidDe('gerente'), rol: 'gerente' });
    comprobar('al gerente no se le esconde ninguna pestania',
        vistaGerente.visibles, ['hoy', 'menu', 'numeros', 'platos', 'gastos', 'local']);
    comprobar('y no necesita volver a ninguna parrilla',
        vistaGerente.volver.hidden, true);

    const vistaAsador = reparte({ uid: ASADOR, rol: 'parrilla' });
    comprobar('al asador se le esconde todo menos tres',
        vistaAsador.visibles, ['menu', 'platos', 'gastos']);
    comprobar('y se le enseña la vuelta a la parrilla',
        vistaAsador.volver.hidden, false);

    /* ---- EL BOTON DE IDA, EN LA PANTALLA DE LA PARRILLA ---- */
    const htmlParrilla = fuente('parrilla.html');
    const enlace = (htmlParrilla.match(/<a[^>]*href="panel\.html"[^>]*>/) || [''])[0];
    comprobar('la parrilla tiene enlace al panel', !!enlace, true);
    comprobar('y nace escondido, por si el JavaScript no corre',
        /\bhidden\b/.test(enlace), true);
    comprobar('estacion.js sabe a qué pantalla apunta ese enlace',
        /includes\('panel'\)\s*\?\s*'panel'/.test(fuente('js/estacion.js')), true);
    comprobar('y el panel tiene la vuelta, tambien escondida',
        /id="volver-estacion"[^>]*hidden|hidden[^>]*id="volver-estacion"/.test(fuente('panel.html')), true);

    /* ---- LAS DOS LISTAS DE ROLES TIENEN QUE DECIR LO MISMO ----

       PERMISOS.panel dice quién puede ABRIRLO; PESTANAS, qué ve dentro.
       Si una nombra un rol que la otra no, el asador ve un botón que
       rebota o entra a un panel sin pestañas. */
    const permisos = (fuente('js/servicio.js').match(/const PERMISOS = \{([\s\S]*?)\n    \};/) || ['', ''])[1];
    const conPanel = [];
    permisos.replace(/(\w+):\s*\{[^}]*panel:\s*'(\w+)'/g, (_, r, v) => { if (v !== 'no') conPanel.push(r); });

    comprobar('los roles que pueden abrir el panel', conPanel.sort(), ['gerente', 'parrilla']);
    comprobar('son exactamente los que tienen pestanias repartidas',
        conPanel.sort(), Object.keys({ gerente: 1, parrilla: 1 }).sort());
    comprobar('y coinciden con la lista PESTANAS de panel.js',
        conPanel.filter(r => !listaDe(r)), []);

    /* Y el permiso CORRIENDO, que es lo que va a mirar la parrilla para
       enseñar o esconder el botón. */
    nubeLimpia();
    ['gerente', 'parrilla'].forEach(r => comprobar(`${r}: le sale el botón Panel`,
        celular(r).corre(`Servicio.permisoEn('panel')`) !== 'no', true));
    ['mesero', 'cocina', 'servir'].forEach(r => comprobar(`${r}: no le sale`,
        celular(r).corre(`Servicio.permisoEn('panel')`), 'no'));

    /* ---- Y AHORA LO QUE IMPORTA: que la nube diga lo mismo ----

       Esconder una pestania ordena la pantalla; no guarda nada. Si el
       panel abre la Contabilidad al asador, la regla tiene que abrirla
       tambien — y al reves: una regla abierta sin pestania regala un
       dato sin que nadie lo note. Las dos listas van juntas o no valen. */
    const deja = (regla, uid) => String(regla).indexOf(uid) >= 0 || String(regla) === 'true';

    // La pestania Contabilidad no sirve de nada si no puede leerla
    comprobar('el asador puede LEER la contabilidad',
        deja(reglas.contabilidad['.read'], ASADOR), true);
    comprobar('y escribirla, porque puede corregir un dia',
        deja(reglas.contabilidad.$dia['.write'], ASADOR), true);
    comprobar('pero no borrarla entera', deja(reglas.contabilidad['.write'], ASADOR), false);

    // La pestania Contabilidad lleva dentro los fiados
    comprobar('puede leer quien debe', deja(reglas.servicio.fiados['.read'], ASADOR), true);
    comprobar('y marcar que ya pago', deja(reglas.servicio.fiados.$fiado['.write'], ASADOR), true);

    // La pestania Menu escribe agotados, precios y "lo que hay hoy"
    comprobar('puede escribir los agotados y los precios', deja(reglas.menu.overrides['.write'], ASADOR), true);
    comprobar('y "lo que hay hoy"', deja(reglas.menu.stock['.write'], ASADOR), true);
    comprobar('pero no crear mesas ni platos: eso es del gerente',
        [deja(reglas.menu.mesas.$mesa['.write'], ASADOR), deja(reglas.menu.platos.$plato['.write'], ASADOR)], [false, false]);

    /* Y NADIE MAS SE COLO. Es la otra mitad: abrirle la puerta al asador
       no puede abrirsela a la cocina ni al mesero de rebote. */
    comprobar('la cocina sigue sin ver la contabilidad',
        deja(reglas.contabilidad['.read'], COCINA), false);
    comprobar('el mesero tampoco',
        deja(reglas.contabilidad['.read'], MESERO), false);
    const { '.read': _, ...menuSinLeer } = reglas.menu;
    comprobar('ni la cocina puede tocar el menu',
        deja(JSON.stringify(menuSinLeer), COCINA), false);
    comprobar('ni el mesero',
        deja(JSON.stringify(menuSinLeer), MESERO), false);
}

/* ============================================================
   LA MESA DE AYER NO PUEDE TAPAR LA DE HOY

   Lo que contó el dueño: el que sirve "a veces no puede ver los
   siguientes pedidos, o se quedan congelados en los del dia anterior".
   Son el mismo fallo.

   Para anotar lo nuevo de una mesa se coge SIEMPRE su cuenta abierta
   mas vieja — y eso esta bien: lo que se pide a las 9 tiene que caer en
   la cuenta que se abrio a las 8, no en una nueva. Pero convertia
   cualquier descuido en algo permanente:

     · la limpieza de las dos noches salvaba a TODA mesa abierta, sin
       mirar la fecha, asi que una mesa sin cobrar era inmortal
     · y al traer las mesas de la nube se mezclaba en vez de obedecer,
       asi que lo que solo estaba en ese celular no se iba nunca

   Resultado: la mesa 5 tenia dos cuentas abiertas —la de ayer y la de
   hoy— y la pantalla enseniaba la de ayer, con cero cubiertos y cero
   platos, escondiendo detras la de verdad.
   ============================================================ */

async function probarQueLaMesaDeAyerNoTapa() {
    console.log('\n--- La mesa de ayer no tapa la de hoy ---');
    nubeLimpia();

    const AYER = Date.now() - 26 * 3600 * 1000;
    const HACE3 = Date.now() - 3 * 24 * 3600 * 1000;

    // El mesero abre HOY la mesa 5 y anota. Eso si llega a la nube.
    const mesero = celular('mesero');
    mesero.corre(`Servicio.enviarComanda({ mesa: 5, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    await respirar();
    const hoyId = mesero.corre(`Servicio.sesionDeMesa(5).id`);

    // El celular del que sirve arrastra dos mesas que la nube ya no tiene
    const servir = celular('servir');
    servir.corre(`localStorage.setItem('srv_sesiones', JSON.stringify({
        vieja:   { id: 'vieja',   mesa: 5, nombre: '', abierta: true, creado: ${AYER},  cerrado: null },
        antigua: { id: 'antigua', mesa: 7, nombre: '', abierta: true, creado: ${HACE3}, cerrado: null }
    }))`);

    // Arranca la pantalla, igual que servir.js: limpia y se conecta
    servir.corre(`Servicio.limpiarViejo(2)`);
    comprobar('la mesa abierta de hace 3 dias se barre',
        servir.corre(`!!Servicio.getSesiones().antigua`), false);
    comprobar('pero la de ayer todavia no, que esta dentro del plazo',
        servir.corre(`!!Servicio.getSesiones().vieja`), true);

    servir.corre(`Servicio.iniciar(() => {}, 'servir')`);
    // La nube le grita las comandas por el canal en vivo, como en el local
    servir.eco('/', sacarDeNube('servicio/comandas'), false, 'servicio/comandas');
    await respirar();

    /* Y aqui manda la nube: la de ayer ya no esta en el local, asi que
       tampoco puede seguir en este celular. */
    comprobar('al llegar las mesas de la nube, la de ayer se va',
        servir.corre(`!!Servicio.getSesiones().vieja`), false);
    comprobar('la mesa 5 enseña la cuenta de HOY',
        servir.corre(`Servicio.sesionDeMesa(5).id`), hoyId);
    comprobar('y con sus platos, no vacia',
        servir.corre(`Servicio.comandasDeSesion(Servicio.sesionDeMesa(5).id).length`), 1);
    comprobar('la mesa 7 quedo libre',
        servir.corre(`!!Servicio.sesionDeMesa(7)`), false);
}

/**
 * Pero lo que este celular no ha podido mandar NO se tira.
 *
 * Es la otra mitad, y sin ella el arreglo seria peor que el fallo: el
 * mesero anota una mesa sin señal, la nube todavia no la tiene, y si se
 * obedeciera a la nube a ciegas ese pedido desapareceria de la unica
 * pantalla que lo tenia.
 */
async function probarQueLoNoEnviadoSeQueda() {
    console.log('\n--- Lo que aun no ha salido de este celular no se tira ---');
    nubeLimpia();
    const { corre, propio } = celular('mesero');

    nube.caida = true;                     // sin señal: se anota, no sale
    corre(`Servicio.enviarComanda({ mesa: 9, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] })`);
    await respirar();

    comprobar('la mesa se anoto aqui', corre(`!!Servicio.sesionDeMesa(9)`), true);
    comprobar('y quedo en la cola por mandar',
        corre(`JSON.parse(localStorage.getItem('srv_cola') || '[]').length > 0`), true);

    /* Vuelve la señal y llega la verdad de la nube — que NO tiene esa
       mesa, porque nunca se pudo mandar. */
    nube.caida = false;
    await corre(`Servicio.traerParaElPanel()`);

    comprobar('la mesa sigue aqui, esperando su turno',
        corre(`!!Servicio.sesionDeMesa(9)`), true);
    comprobar('y su comanda tambien',
        corre(`Object.keys(Servicio.getComandas()).length`), 1);

    /* Y una que NO esta en la cola —arrastrada de otro dia— si se va */
    corre(`(() => {
        const s = Servicio.getSesiones();
        s.colada = { id: 'colada', mesa: 4, nombre: '', abierta: true,
                     creado: Date.now() - 3600000, cerrado: null };
        localStorage.setItem('srv_sesiones', JSON.stringify(s));
    })()`);
    comprobar('se cuela una mesa que la nube no tiene',
        corre(`!!Servicio.getSesiones().colada`), true);

    await corre(`Servicio.traerParaElPanel()`);
    comprobar('y se va, porque nadie la esta esperando',
        corre(`!!Servicio.getSesiones().colada`), false);
    comprobar('pero la que si falta por mandar sigue',
        corre(`!!Servicio.sesionDeMesa(9)`), true);
}

/**
 * Y lo que la nube RECHAZO tampoco se tira.
 *
 * Un envio que las reglas niegan no vuelve a la cola: se aparta, para
 * que alguien lo mire. El reintento no necesita la comanda —el envio
 * entero se guarda aparte— pero la pantalla que lo enseña si la busca,
 * para poder decir "no salio el A57" en vez de soltarle al mesero una
 * direccion de la base de datos.
 */
async function probarQueLoApartadoNoSeTira() {
    console.log('\n--- Lo que la nube rechazo se queda a la vista ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    // Las reglas niegan este envio: no es falta de señal, es un "no"
    nube.prohibido = rama => rama.indexOf('servicio/comandas/') === 0;
    corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 }] })`);
    await respirar();

    comprobar('quedo apartado', corre(`Servicio.apartadas()`) > 0, true);
    const codigo = corre(`Servicio.detalleApartado()[0]`);
    comprobar('y se puede decir CUAL, con su codigo',
        /^servicio\//.test(String(codigo)), false);

    // Llega la verdad de la nube, que no tiene esa comanda
    nube.prohibido = null;
    await corre(`Servicio.traerParaElPanel()`);

    comprobar('la comanda sigue aqui',
        corre(`Object.keys(Servicio.getComandas()).length`), 1);
    comprobar('y se sigue pudiendo nombrar',
        corre(`Servicio.detalleApartado()[0]`), codigo);
}

/**
 * Esconder de verdad esconde.
 *
 * TRAMPA FEA Y SILENCIOSA. El navegador esconde lo marcado con `hidden`
 * poniendole display:none — pero eso lo pone SU hoja por defecto, y
 * cualquier regla nuestra que diga `display` le gana. .tab es
 * display:flex, asi que marcar hidden no escondia nada: el asador habria
 * visto las cinco pestanias y habria podido tocarlas.
 *
 * Ninguna prueba de logica lo pilla: el JavaScript hace bien su trabajo
 * —marca hidden en lo que toca— y la pantalla miente igual. Por eso esta
 * prueba mira el CSS y no el codigo.
 */
function probarQueEsconderEsconde() {
    console.log('\n--- Lo que se marca escondido, se esconde de verdad ---');

    const revisar = (archivo, selectores) => {
        const css = fuente(archivo);
        selectores.forEach(sel => {
            const escapado = sel.replace(/[.#]/g, '\\$&');
            const fijaDisplay = new RegExp(escapado + '\\s*\\{[^}]*display\\s*:').test(css);
            const tieneRegla  = new RegExp(escapado + '\\[hidden\\]').test(css);
            comprobar(`${sel}  ${fijaDisplay ? 'fija display -> necesita regla [hidden]' : 'no fija display -> basta con hidden'}`,
                !fijaDisplay || tieneRegla, true);
        });
    };

    // Lo que panel.js marca escondido segun quien entre
    revisar('css/panel.css', ['.tab', '.panel-ver-menu', '.bloque', '.cont-viendo', '.estado-nube']);

    // Y el enlace al panel que la parrilla esconde a quien no puede abrirlo
    revisar('css/servicio.css', ['.srv-links a']);
}

/**
 * No se pide lo que esta cuenta no puede leer.
 *
 * `refrescarResto(soloMesas)` recibia el parametro y lo ignoraba, asi
 * que la pantalla del que sirve pedia los cobros cada seis segundos —y
 * las reglas no se los dejan leer. Era un permiso denegado por minuto,
 * toda la noche, gastando una de las pocas conexiones que da el
 * navegador y dejando puesto el ultimo fallo, que es lo que mira la
 * alarma de "esta pantalla dejo de recibir".
 */
async function probarQueNoSePideLoProhibido() {
    console.log('\n--- Nadie pide a la nube lo que no puede leer ---');
    nubeLimpia();

    const mira = async rol => {
        const c = celular(rol);
        c.corre(`Servicio.iniciar(() => {}, 'panel')`);
        await c.corre(`Servicio.traerParaElPanel()`);
        return c.propio.leidos;
    };

    const delGerente = await mira('gerente');
    comprobar('el gerente si pide los cobros',
        delGerente.indexOf('servicio/pagos') >= 0, true);

    const delAsador = await mira('parrilla');
    comprobar('el asador NO pide los cobros',
        delAsador.indexOf('servicio/pagos') >= 0, false);
    comprobar('pero si la contabilidad, que es su pestania',
        delAsador.indexOf('contabilidad') >= 0, true);
    comprobar('y las comandas, para lo vivo de hoy',
        delAsador.indexOf('servicio/comandas') >= 0, true);
}

/* ============================================================
   LOS TRES ERRORES DEL PANEL DEL GERENTE

   Los tres se veian en la misma pantalla y los tres salen de lo mismo:
   dar por bueno algo que nadie estaba comprobando.

     1. que un aviso de la nube trae siempre la rama entera
     2. que la nube deja borrar lo que se le pide borrar
     3. que una comanda contada ya no puede estar viva

   Ninguna de las tres era verdad, y las tres juntas hicieron que un
   sabado de 500 platos saliera por el triple.
   ============================================================ */

/**
 * El eco de la nube trae UN HIJO, no la rama entera.
 *
 * El gerente escribia "quedan 3 pollos", Firebase le devolvia el eco de
 * ESE producto —ruta "/pollo"—, el panel lo guardaba como si fuera la
 * nevera completa y los numeros desaparecian todos de golpe: en
 * pantalla, "sin limite". Y al escribir el siguiente numero, esa basura
 * se publicaba a la nube y dejaba sin numero a todo el local.
 */
async function probarEcoDeLaNevera() {
    console.log('\n--- El numero de "Lo que hay hoy" no se borra solo ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    await corre(`Store.setStock('pollo', 12).salio`);
    await corre(`Store.setStock('costilla', 6).salio`);
    // La nube repite lo que acaba de guardar: desde ahí, manda ella
    corre(`Store.aplicarStockRemoto(${JSON.stringify(sacarDeNube('menu/stock'))}, '/', false)`);
    comprobar('el gerente pone dos numeros',
        [corre(`Servicio.quedanDe('pollo')`), corre(`Servicio.quedanDe('costilla')`)], [12, 6]);

    // Asi avisa Firebase cuando cambia UN producto: la ruta dice cual es
    corre(`Store.aplicarStockRemoto({ hay: 3, puesto: Date.now() }, '/pollo', false)`);
    comprobar('corrige el pollo y la costilla NO se pierde',
        [corre(`Servicio.quedanDe('pollo')`), corre(`Servicio.quedanDe('costilla')`)], [3, 6]);

    // Un hijo que llega en nulo quita ese, y solo ese
    corre(`Store.aplicarStockRemoto(null, '/pollo', false)`);
    comprobar('quitarle el numero al pollo deja el de la costilla',
        [corre(`Servicio.quedanDe('pollo')`), corre(`Servicio.quedanDe('costilla')`)], [null, 6]);

    /* Y la rama entera SI reemplaza. Es la otra mitad: si tampoco
       obedeciera esto, un numero borrado desde otro celular no se
       borraria nunca aqui. */
    corre(`Store.aplicarStockRemoto({ pollo: { hay: 1, puesto: Date.now() } }, '/', false)`);
    comprobar('pero la rama entera si reemplaza',
        [corre(`Servicio.quedanDe('pollo')`), corre(`Servicio.quedanDe('costilla')`)], [1, null]);

    /* Lo mismo con los agotados, que van por el mismo camino y se
       rompian igual: un plato agotado borraba todos los demas. */
    corre(`Store.aplicarOverridesRemotos({ p1: { agotado: true }, p3: { agotado: true } }, '/', false)`);
    corre(`Store.aplicarOverridesRemotos({ agotado: false }, '/p1', false)`);
    comprobar('desagotar un plato no desagota a los demas',
        [corre(`!!Store.getOverrides().p1.agotado`), corre(`!!Store.getOverrides().p3.agotado`)],
        [false, true]);
}

/**
 * La nube tiene que dejar vaciar TODAS las ramas del servicio.
 *
 * `servicio/llamadas` estaba en `.write: false` y solo se podian tocar
 * sus hijas. "Vaciar el servicio" intentaba borrar la rama entera, la
 * nube decia que no, y `vaciarTodo()` devolvia false TODAS las noches
 * aunque todo lo demas hubiera salido bien.
 *
 * Un aviso de fallo que sale siempre deja de creerse, y peor: invita a
 * darle al boton otra vez. Ahi es donde empezaba a inflarse la cuenta.
 */
function probarQueSePuedeVaciarDeVerdad() {
    console.log('\n--- La nube deja vaciar todas las ramas del servicio ---');

    const GERENTE = 'fbdIzi6tOwhwJwQR6xY0MLUz4UE3';
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;

    // Las ramas se leen del codigo, no de una lista a mano que se quede vieja
    const lista = (fuente('js/servicio.js').match(/const ramas = \[([\s\S]*?)\];/) || ['', ''])[1];
    const ramas = (lista.match(/'([^']+)'/g) || []).map(r => r.replace(/'/g, ''));
    comprobar('se leyeron las ramas que borra vaciarTodo()', ramas.length > 0, true);

    const sinPermiso = ramas.filter(r => {
        const nodo = r.split('/').reduce((n, p) => (n && n[p]) || null, reglas);
        const w = nodo && nodo['.write'];
        return !(typeof w === 'string' && w.indexOf(GERENTE) >= 0);
    });
    comprobar('el gerente las puede vaciar todas', sinPermiso, []);
}

/**
 * "Escribo BORRAR y no borra; hay que darle varias veces."
 *
 * Salían siete borrados a la vez y el navegador solo deja unas seis
 * conexiones con Firebase, varias ya ocupadas escuchando. Hacían cola,
 * a los últimos se les acababa el plazo, y se borraba la mitad. Encima
 * el panel se limpiaba a sí mismo ANTES de saber nada, decía "se vació
 * aquí", y lo que quedaba en la nube volvía a los pocos segundos.
 */
async function probarQueVaciarNoSeQuedaAMedias() {
    console.log('\n--- Vaciar el servicio: todo de un golpe, o nada ---');
    nubeLimpia();
    const { corre, propio } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] })`);
    await respirar();
    comprobar('la comanda está en la nube',
        Object.keys(sacarDeNube('servicio/comandas') || {}).length, 1);

    // La nube no deja borrar UNA de las siete ramas
    nube.prohibido = rama => rama === 'servicio/llamadas';
    comprobar('si una rama no se deja, vaciar dice que no', await corre(`Servicio.vaciarTodo()`), false);
    comprobar('y en la nube no se borró ninguna',
        Object.keys(sacarDeNube('servicio/comandas') || {}).length, 1);
    comprobar('ni aquí: el panel no enseña un vacío que no existe',
        corre(`Object.keys(Servicio.getComandas()).length`), 1);

    nube.prohibido = null;
    propio.golpes = 0;
    const antes = propio.enviado.length;
    comprobar('al reintentar se vacía', await corre(`Servicio.vaciarTodo()`), true);
    comprobar('en UNA sola petición, no siete', propio.golpes, 1);
    comprobar('sin borrados sueltos por detrás',
        propio.enviado.slice(antes).filter(e => e.metodo === 'PUT' && e.valor === null).length, 0);
    comprobar('la nube quedó sin comandas', sacarDeNube('servicio/comandas'), null);
    comprobar('y sin mesas', sacarDeNube('servicio/sesiones'), null);
    comprobar('y el panel también', corre(`Object.keys(Servicio.getComandas()).length`), 0);
}

/**
 * "Pongo el stock y no se guarda."
 *
 * Se mandaba la nevera entera con cada número. Poner el pollo y después
 * la carne eran dos copias, la primera solo con el pollo; su eco llegaba
 * cuando la carne ya estaba escrita y se la llevaba.
 */
async function probarQueUnNumeroNoPisaAOtro() {
    console.log('\n--- "Lo que hay hoy": un número no pisa a otro ---');
    nubeLimpia();
    const { corre, propio } = celular('gerente');

    await corre(`Store.setStock('pollo', 12).salio`);
    await corre(`Store.setStock('carne', 8).salio`);

    comprobar('cada número se escribe en su sitio',
        propio.enviado.filter(e => /^menu\/stock/.test(e.rama)).map(e => e.rama),
        ['menu/stock/pollo', 'menu/stock/carne']);
    comprobar('y en la nube están los dos',
        Object.keys(sacarDeNube('menu/stock') || {}).sort(), ['carne', 'pollo']);

    // El eco del pollo llega cuando la carne ya está escrita
    corre(`Store.aplicarStockRemoto(${JSON.stringify(sacarDeNube('menu/stock/pollo'))}, '/pollo', false)`);
    comprobar('el eco del pollo no se lleva la carne',
        [corre(`Servicio.quedanDe('pollo')`), corre(`Servicio.quedanDe('carne')`)], [12, 8]);

    // Quitar uno no toca al otro, ni en la nube
    await corre(`Store.setStock('pollo', null).salio`);
    comprobar('quitar el pollo deja la carne en la nube',
        Object.keys(sacarDeNube('menu/stock') || {}), ['carne']);

    // Y quitar todos es UNA escritura, no una por producto
    await corre(`Store.setStock('costilla', 4).salio`);
    const antes = propio.enviado.length;
    await corre(`Store.quitarStock()`);
    comprobar('quitar todos es una sola escritura',
        propio.enviado.slice(antes).map(e => [e.rama, e.valor]), [['menu/stock', null]]);
    comprobar('y la nube se queda sin números', sacarDeNube('menu/stock'), null);
    comprobar('aquí también', corre(`Object.keys(Store.getStock()).length`), 0);
}

/**
 * Un pedazo de página de mentira, con lo justo para el panel: al ponerle
 * HTML nacen nodos NUEVOS, y los de antes dejan de existir. Es lo que hace
 * el navegador, y es lo que se tragaba los números.
 */
function cajaDeMentira() {
    const nodo = html => {
        const n = {
            hijos: {}, oyentes: {}, dataset: {}, value: '', className: '', textContent: '', tagName: 'DIV',
            contains: el => !!el && el.raiz === n,
            addEventListener(tipo, f) { (n.oyentes[tipo] = n.oyentes[tipo] || []).push(f); },
            closest: () => null, prepend() {}, querySelectorAll: () => []
        };
        let dentro = html;
        Object.defineProperty(n, 'innerHTML', {
            get: () => dentro,
            set: h => { dentro = h; n.hijos = {}; n.veces = (n.veces || 0) + 1; }
        });
        /* Una fila existe si el HTML la nombra; lo de adentro de la fila se
           da por bueno, que lo que importa aquí es si la fila es la misma. */
        n.querySelector = sel => {
            const id = (/^\[data-fila="([^"]+)"\]$/.exec(sel) || [])[1];
            if (id && dentro.indexOf(`data-fila="${id}"`) < 0) return null;
            if (!n.hijos[sel]) {
                n.hijos[sel] = nodo('');
                n.hijos[sel].dataset = /data-stock/.test(sel) ? { stock: n.clave }
                    : /in-(nombre|precio)/.test(sel) ? { id: n.clave, campo: sel.slice(4) } : {};
                n.hijos[sel].clave = id;
                n.hijos[sel].raiz = n.raiz || n;
                if (/data-stock|in-/.test(sel)) n.hijos[sel].tagName = 'INPUT';
            }
            return n.hijos[sel];
        };
        n.avisa = (tipo, target, mas) => (n.oyentes[tipo] || []).forEach(f =>
            f(Object.assign({ target, preventDefault() {} }, mas)));
        return n;
    };
    return nodo('');
}

function pantallaPanel(rol) {
    const cel = celular(rol || 'gerente');
    const nodos = { 'stock-hoy': cajaDeMentira(), 'editor-menu': cajaDeMentira() };
    cel.ctx.document = {
        activeElement: null, addEventListener: () => {},
        getElementById: id => nodos[id] || null,
        querySelector: () => null, querySelectorAll: () => []
    };
    cel.ctx.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    vm.runInContext(fuente('js/panel.js'), cel.ctx);
    cel.corre(`conectarStock(); conectarEditor(); renderStock(); renderEditorMenu()`);

    const caja = nodos['stock-hoy'], editor = nodos['editor-menu'];
    const casilla = k => caja.querySelector(`[data-fila="${k}"]`).querySelector('[data-stock]');
    const campo = (id, cual) => editor.querySelector(`[data-fila="${id}"]`).querySelector('.in-' + cual);
    const foco = el => { cel.ctx.document.activeElement = el; };

    /** Como el dedo: el foco sale de una casilla ANTES de entrar en la otra. */
    const pasarA = (de, a, donde) => {
        foco(null);                                  // en ese instante no está en ninguna
        (donde || caja).avisa('focusout', de);
        foco(a || null);
    };
    const teclear = (el, texto, donde) => { el.value = texto; (donde || caja).avisa('input', el); };
    const dice = k => caja.querySelector(`[data-fila="${k}"]`).querySelector('[data-como]').innerHTML
        .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const encendido = k => !caja.querySelector(`[data-fila="${k}"]`).querySelector('[data-guardar]').disabled;

    return Object.assign(cel, { caja, editor, casilla, campo, foco, pasarA, teclear, dice, encendido });
}

/**
 * "Pongo el stock y no se guarda; hay que ponerlo varias veces."
 *
 * LA CAUSA: cada número guardado volvía a dibujar la lista entera. Al pasar
 * del pollo a la carne eso pasaba justo antes de entrar en la carne, y la
 * casilla que el dedo acababa de tocar ya no existía. Lo que se tecleaba
 * después no caía en ninguna parte.
 */
async function probarQueSePuedeEscribirEnElPanel() {
    console.log('\n--- El stock se guarda a la primera ---');
    nubeLimpia();
    const p = pantallaPanel();
    const { corre, ctx, caja, editor, casilla, campo, foco, pasarA, teclear, dice, encendido } = p;
    const enNube = () => { const s = sacarDeNube('menu/stock') || {}; return Object.keys(s).map(k => k + ':' + s[k].hay); };

    // Cuatro números seguidos, sin soltar la pantalla
    const cuatro = ['pollo', 'carne', 'chuleta', 'costilla'];
    const antes = cuatro.map(casilla);
    const pintadas = caja.veces;
    foco(casilla('pollo'));
    cuatro.forEach((k, i) => {
        teclear(casilla(k), String(20 + i));
        pasarA(casilla(k), cuatro[i + 1] && casilla(cuatro[i + 1]));
    });
    await respirar(); await respirar();
    comprobar('los cuatro números llegan a la nube',
        enNube().sort(), ['carne:21', 'chuleta:22', 'costilla:23', 'pollo:20']);
    comprobar('la lista no se rehízo ni una vez', caja.veces, pintadas);
    comprobar('las casillas son las mismas que se tocaron', cuatro.map(casilla).every((c, i) => c === antes[i]), true);
    comprobar('y cada una dice que se guardó', cuatro.map(dice),
        ['quedan 20 Guardado', 'quedan 21 Guardado', 'quedan 22 Guardado', 'quedan 23 Guardado']);

    // Llega un número de otro celular mientras alguien escribe en la carne
    foco(casilla('carne'));
    teclear(casilla('carne'), '3');
    corre(`Store.aplicarMenuRemoto({ hay: 5, puesto: Date.now() + 1000 }, '/stock/camaron', false);
           renderStock(); renderEditorMenu()`);
    comprobar('lo de otro celular entra sin tocar lo que se escribe',
        [casilla('camaron').value, casilla('carne').value, dice('carne')], ['5', '3', 'quedan 21 Sin guardar']);

    // Y si aparece una fila nueva, se espera a que suelte la casilla
    corre(`Store.aplicarMenuRemoto({ hay: 9, puesto: Date.now() + 1000 }, '/stock/e1', false); renderStock()`);
    comprobar('una fila nueva espera a que suelten', [caja.veces, !!caja.querySelector('[data-fila="e1"]')], [pintadas, false]);
    pasarA(casilla('carne'), null);
    await respirar();
    comprobar('al soltar aparece, y lo tecleado se guardó',
        [casilla('e1').value, sacarDeNube('menu/stock/carne').hay], ['9', 3]);

    /* ---- Enter, el botón, y no guardar dos veces ---- */
    const mandados = k => p.propio.enviado.filter(e => e.rama === 'menu/stock/' + k).map(e => e.valor && e.valor.hay);
    foco(casilla('chancho'));
    teclear(casilla('chancho'), '7');
    casilla('chancho').blur = () => pasarA(casilla('chancho'), null);
    caja.avisa('keydown', casilla('chancho'), { key: 'Enter' });
    await respirar();
    comprobar('con Enter se guarda, y una sola vez', mandados('chancho'), [7]);

    // El número de ayer: hoy hay lo mismo y nadie cambia el texto
    corre(`Store.aplicarStockRemoto({ hay: 12, puesto: Date.now() - 26 * 3600 * 1000 }, '/matambre', false); renderStock()`);
    comprobar('el de ayer enciende el botón y lo explica', [encendido('matambre'), /toca Guardar/.test(dice('matambre'))], [true, true]);
    corre(`guardarCasilla`)(casilla('matambre'));
    await respirar();
    comprobar('guardarlo otra vez vale, aunque sea el mismo', [mandados('matambre'), dice('matambre'), encendido('matambre')],
        [[12], 'quedan 12 Guardado', false]);

    // Pasar por una casilla sin tocar nada no manda nada
    const n = p.propio.enviado.length;
    foco(casilla('pollo')); pasarA(casilla('pollo'), null);
    await respirar();
    comprobar('pasar por encima no vuelve a contar desde cero', p.propio.enviado.length, n);

    /* ---- Lo que no se entiende ---- */
    for (const mal of ['5e', '-3', '2.5', 'dos', '12345']) {
        foco(casilla('pollo')); teclear(casilla('pollo'), mal); pasarA(casilla('pollo'), null);
    }
    await respirar();
    comprobar('un número mal escrito no se guarda ni borra el que había',
        [sacarDeNube('menu/stock/pollo').hay, casilla('pollo').value, dice('pollo')],
        [20, '12345', 'quedan 20 Escribe solo un número entero, sin letras ni decimales.']);
    foco(casilla('pollo')); teclear(casilla('pollo'), ''); pasarA(casilla('pollo'), null);
    await respirar();
    comprobar('y vacío quita el límite, como siempre', [sacarDeNube('menu/stock/pollo'), dice('pollo')], [null, 'sin límite Guardado']);

    /* ---- La nube dice que no ---- */
    nube.prohibido = rama => rama === 'menu/stock/pescado';
    ctx.Sync.fallo = () => 'Permiso denegado en "menu/stock/pescado". Revisa las reglas de Firebase.';
    foco(casilla('pescado')); teclear(casilla('pescado'), '4'); pasarA(casilla('pescado'), null);
    await respirar(); await respirar();
    comprobar('si la nube lo rechaza, se dice el motivo y se conserva lo escrito',
        [/^sin límite No se guardó\. Permiso denegado/.test(dice('pescado')), casilla('pescado').value, encendido('pescado')],
        [true, '4', true]);
    nube.prohibido = null;
    corre(`guardarCasilla`)(casilla('pescado'));
    await respirar();
    comprobar('y al insistir, entra', [sacarDeNube('menu/stock/pescado').hay, dice('pescado')], [4, 'quedan 4 Guardado']);

    /* ---- Los precios van por el mismo camino ---- */
    const precio = async t => {
        foco(campo('p1', 'precio')); teclear(campo('p1', 'precio'), t, editor);
        pasarA(campo('p1', 'precio'), null, editor); await respirar();
        return (sacarDeNube('menu/overrides/p1') || {}).precio;
    };
    comprobar('un precio con coma vale', await precio('4,25'), 4.25);
    comprobar('y se ve con sus dos decimales', campo('p1', 'precio').value, '4.25');
    const noPasan = [];
    for (const t of ['0', '-2', 'abc', '', '0.00', '4.999', '1e3']) noPasan.push(await precio(t));
    comprobar('cero, negativo o con letras no se guarda nunca', noPasan, noPasan.map(() => 4.25));
    comprobar('y se dice por qué', /mayor que 0/.test(editor.querySelector('[data-fila="p1"]').querySelector('.plato-como').innerHTML), true);
    comprobar('cada campo va a su sitio, no la lista entera',
        p.propio.enviado.filter(e => /^menu\/overrides/.test(e.rama)).map(e => e.rama), ['menu/overrides/p1/precio']);

    // La nube ya repitió todo lo guardado: desde aquí manda ella
    corre(`Object.keys(escrito).forEach(k => { delete escrito[k]; }); localStorage.removeItem('menu_por_guardar')`);
    foco(null);

    /* EL REPARTO DE LA RAMA 'menu'. Ahora llega todo por una conexión y
       cada aviso tiene que caer en su sitio, como cuando eran dos. */
    corre(`Store.aplicarMenuRemoto({ overrides: { p3: { agotado: true } },
                               stock: { pollo: { hay: 2, puesto: Date.now() } } }, '/', false)`);
    comprobar('el menú entero reemplaza los dos',
        [corre(`Object.keys(Store.getOverrides())`), corre(`Object.keys(Store.getStock())`)],
        [['p3'], ['pollo']]);

    corre(`Store.aplicarMenuRemoto({ carne: { hay: 4, puesto: Date.now() }, pollo: null }, '/stock', true)`);
    comprobar('un retoque cambia solo lo que trae',
        corre(`Object.keys(Store.getStock()).sort()`), ['carne']);

    corre(`Store.aplicarMenuRemoto({ precio: 9 }, '/overrides/p1', false)`);
    comprobar('un agotado no toca el stock', corre(`Object.keys(Store.getStock())`), ['carne']);
    comprobar('ni a los otros platos', corre(`Object.keys(Store.getOverrides()).sort()`), ['p1', 'p3']);

    corre(`Store.aplicarMenuRemoto(null, '/stock', false)`);
    comprobar('quitar todos los números llega bien',
        corre(`Object.keys(Store.getStock()).length`), 0);
    comprobar('y los agotados se quedan', corre(`Object.keys(Store.getOverrides()).sort()`), ['p1', 'p3']);
}

/**
 * Lo que cambia el gerente sale en orden, se insiste hasta que entra y
 * nada viejo lo pisa por el camino.
 */
async function probarQueLoGuardadoSeQuedaGuardado() {
    console.log('\n--- Lo que se guarda en el panel no se pierde por el camino ---');
    const enNube = k => (sacarDeNube('menu/stock/' + k) || {}).hay;

    /* ---- 12 y enseguida 15, y el primero viaja más lento ---- */
    nubeLimpia();
    let g = celular('gerente');
    let lento = true;
    const enviar = g.ctx.Sync.enviar;
    g.ctx.Sync.enviar = async (r, v, m) => {
        if (lento) { lento = false; await new Promise(x => setTimeout(x, 40)); }
        return enviar(r, v, m);
    };
    g.corre(`Store.setStock('pollo', 12)`);
    g.corre(`Store.setStock('pollo', 14)`);
    g.corre(`Store.setStock('pollo', 15)`);
    comprobar('mientras viaja, lo dice', g.corre(`Store.comoVa('menu/stock/pollo').estado`), 'guardando');
    // La nube todavía repite el primero
    g.corre(`Store.aplicarStockRemoto({ hay: 12, puesto: Store.getStock().pollo.puesto - 5 }, '/pollo', false)`);
    comprobar('el eco del primero no pisa al último', g.corre(`Store.getStock().pollo.hay`), 15);
    await new Promise(x => setTimeout(x, 80));
    comprobar('salen en orden, sin el de en medio que ya no hacía falta',
        g.propio.enviado.filter(e => e.rama === 'menu/stock/pollo').map(e => e.valor.hay), [12, 15]);
    comprobar('y queda el último', [enNube('pollo'), g.corre(`Store.comoVa('menu/stock/pollo').estado`)], [15, 'guardado']);

    /* ---- Se cae el wifi ---- */
    nubeLimpia();
    ponerEnNube('menu/stock/costilla', { hay: 5, puesto: Date.now() - 60000 });
    g = celular('gerente');
    g.corre(`Store.aplicarStockRemoto(${JSON.stringify(sacarDeNube('menu/stock'))}, '/', false)`);
    nube.caida = true;
    g.ctx.Sync.fallo = () => 'Sin conexión con la nube';
    comprobar('sin señal no sale a la primera', await g.corre(`Store.setStock('costilla', 30).salio`), false);
    comprobar('y se dice, con el motivo', g.corre(`Store.comoVa('menu/stock/costilla')`),
        { estado: 'reintentando', motivo: 'Sin conexión con la nube' });
    // Vuelve el canal y la nube manda todo lo que tiene, que es lo de antes
    g.corre(`Store.aplicarStockRemoto(${JSON.stringify(sacarDeNube('menu/stock'))}, '/', false)`);
    comprobar('el número viejo no borra el que se acaba de escribir', g.corre(`Store.getStock().costilla.hay`), 30);
    nube.caida = false;
    g.corre(`Store.reintentarGuardar()`);
    await respirar();
    comprobar('al volver entra solo', [enNube('costilla'), g.corre(`Store.comoVa('menu/stock/costilla').estado`)], [30, 'guardado']);
    g.corre(`Store.aplicarStockRemoto(${JSON.stringify(sacarDeNube('menu/stock'))}, '/', false)`);
    comprobar('y ya no queda nada pendiente', g.corre(`localStorage.getItem('menu_por_guardar')`), '[]');
    g.corre(`Store.aplicarStockRemoto({ hay: 2, puesto: Date.now() }, '/costilla', false)`);
    comprobar('desde ahí manda la nube otra vez', g.corre(`Store.getStock().costilla.hay`), 2);

    /* ---- Otro celular puso uno más nuevo mientras este no tenía señal ---- */
    nube.caida = true;
    await g.corre(`Store.setStock('costilla', 40).salio`);
    nube.caida = false;
    ponerEnNube('menu/stock/costilla', { hay: 7, puesto: Date.now() + 5000 });
    g.corre(`Store.reintentarGuardar()`);
    await respirar();
    comprobar('un número viejo que esperaba señal no pisa a uno más nuevo',
        [enNube('costilla'), g.corre(`Store.getStock().costilla.hay`), g.corre(`Store.comoVa('menu/stock/costilla')`)], [7, 7, null]);

    /* ---- Se sale del panel sin que haya entrado ---- */
    nube.caida = true;
    await g.corre(`Store.setStock('carne', 9).salio`);
    nube.caida = false;
    const p = celular('parrilla');
    p.corre(`localStorage.setItem('menu_por_guardar', ${JSON.stringify(g.corre(`localStorage.getItem('menu_por_guardar')`))})`);
    p.corre(`Servicio.iniciar(() => {}, 'estacion')`);
    await respirar(); await respirar();
    comprobar('la pantalla a la que se va termina de mandarlo', enNube('carne'), 9);

    const viejo = celular('gerente');
    viejo.corre(`localStorage.setItem('menu_por_guardar', JSON.stringify([{ id: 'x', ruta: 'menu/stock/carne',
        valor: { hay: 1, puesto: Date.now() - 5 * 3600000 }, cuando: Date.now() - 5 * 3600000, intentos: 3 }]))`);
    viejo.corre(`Store.retomarGuardado(true)`);
    await respirar();
    comprobar('lo de hace cinco horas ya no se manda, y el panel lo dice',
        [enNube('carne'), viejo.corre(`Store.comoVa('menu/stock/carne').estado`)], [9, 'error']);

    /* ---- La nube dice que no: se vuelve a lo que hay de verdad ---- */
    nube.prohibido = rama => rama === 'menu/stock/carne';
    comprobar('si se rechaza, la respuesta es que no', await g.corre(`Store.setStock('carne', 77).salio`), false);
    await respirar();
    comprobar('la pantalla no se queda con un número que la nube no tiene',
        [g.corre(`Store.getStock().carne.hay`), g.corre(`Store.comoVa('menu/stock/carne').estado`)], [9, 'error']);
    comprobar('y no se insiste en lo que está prohibido',
        JSON.parse(g.corre(`localStorage.getItem('menu_por_guardar')`)).filter(x => x.ruta === 'menu/stock/carne').length, 0);
    nube.prohibido = null;

    /* ---- Quitar todos se lleva por delante lo que esperaba ---- */
    nube.caida = true;
    await g.corre(`Store.setStock('pollo', 50).salio`);
    await g.corre(`Store.quitarStock()`);
    nube.caida = false;
    g.corre(`Store.reintentarGuardar()`);
    await respirar();
    comprobar('quitar todos los números es lo último que se pidió, y es lo que queda',
        [sacarDeNube('menu/stock'), g.corre(`Object.keys(Store.getStock()).length`)], [null, 0]);

    // Un local sin nube guarda en su aparato, y ahí ya está guardado
    g.ctx.Sync.activo = false;
    g.corre(`Store.setStock('pollo', 3)`);
    comprobar('sin nube también dice que quedó guardado',
        [g.corre(`Store.comoVa('menu/stock/pollo').estado`), g.corre(`Store.getStock().pollo.hay`)], ['guardado', 3]);
}

/**
 * Vivo NO quiere decir sin contar.
 *
 * La regla de la contabilidad —una comanda esta VIVA o esta CONTADA,
 * nunca las dos— era solo un comentario. Lo unico que la sostenia era
 * que al cerrar el dia se borraban las comandas; en cuanto ese borrado
 * fallaba una vez, las mismas comandas quedaban vivas Y contadas, el
 * panel las sumaba dos veces, y volver a cerrar las sumaba una tercera.
 */
async function probarContabilidadQueNoSeInfla() {
    console.log('\n--- La contabilidad no se multiplica aunque falle el borrado ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 4, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 10 }] })`);
    await respirar();
    const hoy = corre(`Servicio.fechaDe(Date.now())`);

    // La nube acepta la cuenta, pero NO deja borrar las comandas
    nube.prohibido = (rama, valor) => rama === 'servicio/comandas' && valor === null;

    comprobar('vaciar avisa de que no salio', await corre(`Servicio.vaciarTodo()`), false);
    comprobar('el dia quedo apuntado una sola vez',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 10);

    // Las comandas siguen en la nube, y el panel se las vuelve a traer
    await corre(`Servicio.traerParaElPanel()`);
    comprobar('las comandas volvieron al panel',
        corre(`Object.keys(Servicio.getComandas()).length`), 1);

    /* Y AQUI ESTA LO QUE FALTABA: vuelven, pero ya estan contadas. El
       panel las tiene que reconocer y no sumarlas por segunda vez. */
    comprobar('pero el panel las da por contadas',
        corre(`Object.values(Servicio.getComandas()).every(c => Servicio.yaEstaContada(c))`), true);

    // E insistir con el boton tampoco puede inflarla
    await corre(`Servicio.vaciarTodo()`);
    comprobar('insistir con el boton no la infla',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 10);
    comprobar('ni la plata', corre(`Servicio.getContabilidad()['${hoy}'].total`), 35);

    // Lo que se venda DESPUES del cierre si entra, como siempre
    nube.prohibido = null;
    corre(`Servicio.enviarComanda({ mesa: 6, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    await respirar();
    await corre(`Servicio.vaciarTodo()`);
    comprobar('lo vendido despues del cierre si se suma',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 12);
}

/**
 * Contada es contada, no "hecha antes del cierre".
 *
 * El primer intento de arreglar esto miraba la HORA: lo anterior al
 * cierre se daba por contado. Y es casi verdad, pero casi no basta —una
 * comanda que se anota sin señal y llega a la nube despues del cierre se
 * hizo ANTES y no la conto nadie. Con la hora se perdia, y sin hacer
 * ruido: la venta desaparecia de los libros para siempre.
 *
 * Por eso se apunta CUAL se conto, uno por uno.
 */
async function probarLaComandaQueLlegoTarde() {
    console.log('\n--- Una comanda que llega tarde no se da por contada ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 1, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3, cantidad: 4 }] })`);
    await respirar();
    const hoy = corre(`Servicio.fechaDe(Date.now())`);

    comprobar('se cierra la noche', await corre(`Servicio.vaciarTodo()`), true);
    comprobar('con sus 4 platos',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 4);

    /* Y ahora aparece la del mesero que estaba sin señal: se anotó ANTES
       del cierre y la nube no la tenía cuando se contó. Su cola la sube
       ahora, tarde, y el panel se la trae. */
    const cerrado = corre(`Servicio.getContabilidad()['${hoy}'].cerrado`);
    const tarde = {
        id: 'tarde', mesa: 9, creado: cerrado - 1000, estado: 'nuevo',
        items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3, cantidad: 2 }]
    };
    ponerEnNube('servicio/comandas/tarde', tarde);
    await corre(`Servicio.traerParaElPanel()`);

    comprobar('se hizo antes del cierre', corre(`Servicio.getComandas().tarde.creado < ${cerrado}`), true);
    comprobar('pero NADIE la contó',
        corre(`Servicio.yaEstaContada(Servicio.getComandas().tarde)`), false);

    await corre(`Servicio.vaciarTodo()`);
    comprobar('así que entra en la cuenta, no se pierde',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 6);

    // Y una vez contada, ya no puede volver a entrar
    ponerEnNube('servicio/comandas/tarde', tarde);
    await corre(`Servicio.traerParaElPanel()`);
    comprobar('y ahora sí está contada',
        corre(`Servicio.yaEstaContada(Servicio.getComandas().tarde)`), true);
    await corre(`Servicio.vaciarTodo()`);
    comprobar('volver a cerrar no la suma otra vez',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p5.c`), 6);
}

/**
 * Los identificadores no se guardan para siempre.
 *
 * Solo hacen falta mientras la comanda pueda seguir viva en algun
 * celular. Un dia con 150 comandas son casi 3 KB de identificadores: a
 * diez años eso es mas de lo que aguanta el almacen del navegador, y la
 * cuenta tiene que durar años.
 */
async function probarQueLosIdsNoSeAcumulan() {
    console.log('\n--- Los identificadores contados se barren solos ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 1, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3, cantidad: 1 }] })`);
    await respirar();
    const hoy = corre(`Servicio.fechaDe(Date.now())`);
    await corre(`Servicio.vaciarTodo()`);

    comprobar('el día recién cerrado sí los tiene',
        corre(`Object.keys(Servicio.getContabilidad()['${hoy}'].contadas).length`), 1);

    // Un día viejo, con sus identificadores, esperando a que lo barran
    const viejo = corre(`Servicio.fechaDe(Date.now() - 30 * 24 * 3600 * 1000)`);
    corre(`(() => {
        const c = Servicio.getContabilidad();
        c['${viejo}'] = { platos: {}, proteinas: {}, mesas: 1, total: 9,
                          cerrado: 1, contadas: { uno: 1, dos: 1 } };
        localStorage.setItem('srv_contabilidad', JSON.stringify(c));
    })()`);

    corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3, cantidad: 1 }] })`);
    await respirar();
    await corre(`Servicio.vaciarTodo()`);

    comprobar('al viejo se le quitan',
        corre(`Servicio.getContabilidad()['${viejo}'].contadas`), undefined);
    comprobar('pero su cuenta queda intacta',
        corre(`Servicio.getContabilidad()['${viejo}'].total`), 9);
    comprobar('y el día de hoy los conserva',
        corre(`Object.keys(Servicio.getContabilidad()['${hoy}'].contadas).length`), 2);
}

/**
 * Si la nube no acepta la cuenta, aqui tampoco se marca por contada.
 *
 * Antes se guardaba en este celular antes de saber si habia salido. El
 * dia quedaba marcado como cerrado sin estarlo en la nube, y al
 * reintentar se saltaba solo: esa noche no aparecia en la contabilidad
 * de nadie, y no habia forma de recuperarla.
 */
async function probarCuentaQueNoSaleNoSeMarca() {
    console.log('\n--- Si la cuenta no llega a la nube, no se da por cerrada ---');
    nubeLimpia();
    const { corre } = celular('gerente');

    corre(`Servicio.enviarComanda({ mesa: 2, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 4, cantidad: 3 }] })`);
    await respirar();
    const hoy = corre(`Servicio.fechaDe(Date.now())`);

    nube.prohibido = rama => rama.indexOf('contabilidad/') === 0;
    comprobar('no se vacia si la cuenta no salio', await corre(`Servicio.vaciarTodo()`), false);
    comprobar('y el dia NO queda marcado como cerrado',
        corre(`Servicio.getContabilidad()['${hoy}']`), undefined);
    comprobar('las comandas siguen ahi',
        corre(`Object.keys(Servicio.getComandas()).length`), 1);

    // Vuelve a andar la nube y el reintento la apunta entera
    nube.prohibido = null;
    comprobar('al reintentar se vacia bien', await corre(`Servicio.vaciarTodo()`), true);
    comprobar('con los 3 platos, ni uno menos',
        corre(`Servicio.getContabilidad()['${hoy}'].platos.p1.c`), 3);
}

/* ============================================================
   DE QUÉ ES LA MENESTRA, Y CADA PLATO CON LO SUYO

   El mesero preguntaba "¿lenteja o frejol?" y lo escribía a mano, o se
   le olvidaba — y lo que no se escribía salía de frejol. Ahora la tanda
   no sale sin decirlo.

   En la mesa se cuenta: el arroz con la menestra va en su plato y
   cualquiera le sirve a cualquiera, así que la tanda guarda "1 de
   lenteja y 2 de frejol" sin decir cuál. Lo que se llevan, lo que va
   sin arroz y la porción suelta dicen la suya, plato por plato.

   Y cada plato es UNO. En la misma mesa piden una carne para servirse
   ahí, otra para llevar con lenteja y otra con patacones, en el orden
   que quieran: lo que se le marca a una no se lo lleva la otra.
   ============================================================ */

function probarMenestraCuantas() {
    console.log('\n--- Cuántas menestras lleva un pedido, y quién dice la suya ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const it = (platoId, cantidad, extra) => Object.assign({ platoId, cantidad }, extra || {});
    const cuantas = items => corre(`Servicio.menestrasDe(${JSON.stringify(items)})`);
    const leer = partes => partes.map(p => p.cantidad + ' de ' + p.nombre);

    comprobar('tres pollos asados son tres', cuantas([it('p5', 3)]), 3);
    comprobar('sin platos que la lleven, ninguna',
        cuantas([it('a1', 1), it('c1', 1), it('f2', 1), it('h1', 1), it('e1', 1), it('q1', 2), it('b3', 4)]), 0);
    comprobar('"solo patacones y ensalada" no la lleva',
        cuantas([it('p3', 2, { cambio: 'pat' }), it('p5', 1)]), 1);
    comprobar('lo pedido "sin menestra" tampoco', cuantas([it('p2', 2, { sin: ['menestra'] })]), 0);
    comprobar('pero "sin arroz" sí la sigue llevando', cuantas([it('p2', 2, { sin: ['arroz'] })]), 2);
    comprobar('un pedido mezclado cuenta solo lo que la lleva',
        cuantas([it('p5', 1), it('a1', 1), it('f1', 1), it('r2', 1), it('r1', 2)]), 2);
    comprobar('un mixto es un plato, no dos o tres carnes',
        cuantas([it('m1', 1, { elegidas: ['p5', 'p1'] }), it('m4', 2, { elegidas: ['p3', 'p4', 'p5'] })]), 3);
    comprobar('cada unidad cuenta: 4 juniors de pollo son 4, los de hornada ninguna',
        cuantas([it('j1', 4), it('j4', 2), it('j5', 1)]), 4);
    comprobar('la porción suelta de menestra, y la de arroz con menestra, también',
        cuantas([it('r2', 2), it('r3', 1)]), 3);
    comprobar('para llevar la lleva igual', cuantas([it('p1', 1, { llevar: true })]), 1);

    /* QUIÉN SE CUENTA. El plato que se come en la mesa con su arroz va en
       la cuenta: cualquiera le sirve a cualquiera. Lo de llevar, lo que va
       sin arroz y la porción suelta dicen la suya. */
    const contada = x => corre(`Servicio.menestraContada(${JSON.stringify(x)})`);
    comprobar('el plato de la mesa va en la cuenta, y el mixto también',
        [contada(it('p5', 1)), contada(it('m1', 1, { elegidas: ['p5', 'p1'] }))], [true, true]);
    comprobar('el de llevar dice la suya', contada(it('p5', 1, { llevar: true })), false);
    comprobar('el que va sin arroz también: su menestra sale sola',
        contada(it('p5', 1, { sin: ['arroz'] })), false);
    comprobar('y la porción suelta, de menestra o de arroz con menestra',
        [contada(it('r2', 1)), contada(it('r3', 1))], [false, false]);
    comprobar('el de patacones no lleva, ni se cuenta', contada(it('p3', 1, { cambio: 'pat' })), false);

    /* SE GUARDA ASÍ: la tanda con la cuenta de la mesa, y lo que dice la
       suya, en su plato. El de patacones la pierde aunque alguien se la
       haya dejado puesta. */
    const c = corre(`Servicio.enviarComanda({ mesa: 2, menestra: { lenteja: 1, frejol: 2 }, items: [
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 3 },
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, llevar: true, menestra: 'lenteja' },
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, cambio: 'pat', menestra: 'lenteja' },
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1, menestra: '' }] })`);
    comprobar('la tanda guarda la cuenta de la mesa, con las claves como las devuelve la nube',
        JSON.stringify(c.menestra), '{"frejol":2,"lenteja":1}');
    comprobar('los de la mesa no dicen cuál; el de llevar sí; el de patacones y la cola, ninguna',
        juntos(corre, c.items).filter(i => !i.automatico).map(i => i.menestra), [undefined, 'lenteja', undefined, undefined]);
    const m = corre(`Servicio.menestraDeComanda(Servicio.getComandas()['${c.id}'])`);
    comprobar('en total, 2 de lenteja y 2 de frejol, sin faltar ni sobrar',
        [leer(m.partes), m.faltan, m.sobran], [['2 de lenteja', '2 de frejol'], 0, 0]);
    comprobar('y la de la mesa, aparte y con su nombre',
        [m.mesa.titulo, leer(m.mesa.partes)], ['Menestra en la mesa', ['1 de lenteja', '2 de frejol']]);
    comprobar('sin platos de la mesa, la tanda no guarda cuenta',
        'menestra' in corre(`Servicio.enviarComanda({ mesa: 5, menestra: { lenteja: 1, frejol: 0 }, items: [
            { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, llevar: true, menestra: 'lenteja' }] })`),
        false);
    comprobar('una clase que no existe no entra',
        corre(`Servicio.enviarComanda({ mesa: 4, items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5,
            cantidad: 1, llevar: true, menestra: 'garbanzo' }] }).items[0].menestra`), '');
    comprobar('una cuenta que no cuadra se dice: una de más',
        corre(`Servicio.menestraDeComanda({ mesa: 1, items: [{ platoId: 'p5', cantidad: 2 }],
            menestra: { frejol: 2, lenteja: 1 } }).sobran`), 1);

    /* H. LO DE ANTES. Un plato que nunca tuvo el dato no lo recibe
       inventado, y las formas de antes se siguen leyendo como se
       guardaron: la cuenta de toda la tanda de la primera versión, y
       cada plato con la suya de la segunda. */
    const vieja = corre(`Servicio.enviarComanda({ mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 3 }] })`);
    comprobar('H. un plato de antes no recibe una menestra inventada', 'menestra' in vieja.items[0], false);
    comprobar('H. y la tanda no dice nada de menestra',
        corre(`Servicio.menestraDeComanda(Servicio.getComandas()['${vieja.id}'])`), null);
    comprobar('H. la de por tanda de la primera versión se sigue leyendo',
        leer(corre(`Servicio.menestraDeComanda({ items: [{ platoId: 'p5', cantidad: 3 }],
            menestra: { frejol: 1, lenteja: 2 } }).partes`)), ['2 de lenteja', '1 de frejol']);
    comprobar('H. y la de cada plato con la suya, también',
        leer(corre(`Servicio.menestraDeComanda({ mesa: 3, items: [
            { platoId: 'p5', cantidad: 2, menestra: 'frejol' },
            { platoId: 'p5', cantidad: 1, menestra: 'lenteja' }] }).partes`)), ['1 de lenteja', '2 de frejol']);
}

async function probarCadaPlatoConLoSuyo() {
    console.log('\n--- Cada plato con lo suyo, y la menestra al final ---');
    const { nodo, corre } = pantallaComanda();

    const filas = () => corre(`borrador.map(i => i.cantidad + ' ' + i.nombre + (i.llevar ? ' [llevar]' : '') +
        (i.cambio ? ' [' + i.cambio + ']' : '') + (i.sin.length ? ' [sin ' + i.sin.join(',') + ']' : '') +
        (i.menestra ? ' [' + i.menestra + ']' : ''))`);
    /* La hoja de un plato, como la toca el mesero: se abre, se cambia lo
       que diga el cambio —igual que sus fichas— y se cierra con Listo. */
    const enHoja = (n, cambio) => corre(`(() => {
        abrirMod(borrador[${n}].uid);
        const it = borrador.find(i => i.uid === editando);
        ${cambio};
        if (it.menestra && !Servicio.pideMenestra(it)) it.menestra = '';
        cerrarMod();
    })()`);
    const boton    = () => nodo('btn-enviar').innerHTML;
    const hoja     = () => nodo('menestra-cuerpo').innerHTML.replace(/\s+/g, ' ');
    const ultima   = () => corre(`Object.values(Servicio.getComandas()).pop()`);
    const cuantas  = () => corre(`Object.keys(Servicio.getComandas()).length`);
    /* Lo que pregunta la hoja: "mesa N: L" para los de la mesa, contados,
       y una fila por cada cosa que dice la suya. */
    const preguntado = () => corre(`pregunta && [].concat(
        pregunta.contadas ? ['mesa ' + pregunta.contadas.cantidad + ': ' + pregunta.contadas.lenteja] : [],
        pregunta.lineas.map(l => l.cantidad + ' ' + l.nombre + ': ' + l.lenteja))`);
    const lenteja  = (cual, n) => corre(`tocarLenteja(${JSON.stringify(cual)}, ${n})`);
    const responder = () => corre.esperando(`responderPregunta()`);
    const platos = c => juntos(corre, c.items).filter(i => !i.automatico)
        .map(i => `${i.cantidad} ${i.platoId}${i.llevar ? ' llevar' : ''}${i.cambio ? ' ' + i.cambio : ''}` +
                  `${i.sin && i.sin.length ? ' sin ' + i.sin.join(',') : ''}${i.menestra ? ' ' + i.menestra : ''}`);
    const tarrinas = c => (c.items.find(i => i.platoId === 't1') || { cantidad: 0 }).cantidad;
    const cuenta   = c => JSON.stringify(c.menestra || null);

    /* A. El caso de la casa: tres carnes, una para llevar y otra con
       patacones, en el orden en que las pidan. Mientras se toma el pedido
       no se pregunta la menestra: se pregunta al final, antes de enviar. */
    corre(`verMesa(3)`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 1)`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 1)`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 1)`);
    comprobar('A. tres carnes seguidas son una fila de 3', filas(), ['3 Carne Asada']);
    comprobar('A. mientras se toma el pedido no se pregunta la menestra',
        /lenteja|frejol|Falta/i.test(nodo('borrador').innerHTML + boton()), false);
    enHoja(0, `it.llevar = true`);
    comprobar('A. marcar una para llevar se lleva SOLO esa', filas(), ['2 Carne Asada', '1 Carne Asada [llevar]']);
    enHoja(0, `it.cambio = 'pat'`);
    comprobar('A. y la de patacones, solo esa',
        filas(), ['1 Carne Asada', '1 Carne Asada [pat]', '1 Carne Asada [llevar]']);
    comprobar('A. el botón dice Enviar, como siempre', /Enviar/.test(boton()), true);

    await corre.esperando(`enviar()`);
    comprobar('A. al enviar no sale nada todavía: primero la pregunta', cuantas(), 0);
    comprobar('A. "¿cuántos con menestra de lenteja?"',
        nodo('menestra-titulo').textContent, '¿Cuántos con menestra de lenteja?');
    comprobar('A. la de la mesa se cuenta y la de llevar va aparte; la de patacones, nada',
        preguntado(), ['mesa 1: 0', '1 Carne Asada: 0']);
    comprobar('A. los de la mesa no dicen cuál', /1 plato en la mesa/.test(hoja()), true);
    comprobar('A. se ve cuál es la de llevar', /1 Carne Asada.*para llevar/.test(hoja()), true);
    comprobar('A. lo que no se marca va de frejol', /<b>0<\/b> de lenteja · <b>2<\/b> de frejol/.test(hoja()), true);
    lenteja(0, 1);                                          // la que se llevan
    comprobar('A. una de lenteja, la otra de frejol', /<b>1<\/b> de lenteja · <b>1<\/b> de frejol/.test(hoja()), true);
    await responder();
    const a = ultima();
    comprobar('A. así llega a la comanda: la de llevar con la suya',
        platos(a), ['1 p1', '1 p1 pat', '1 p1 llevar lenteja']);
    comprobar('A. y la de la mesa, en la cuenta de la tanda', cuenta(a), '{"frejol":1,"lenteja":0}');
    comprobar('A. y cada carne tiene su propia fila', a.items.map(i => i.cantidad), [1, 1, 1, 1]);
    comprobar('A. la carne de la mesa no lleva campo de menestra; la de llevar sí',
        a.items.filter(i => !i.automatico).map(i => 'menestra' in i), [false, false, true]);
    const ma = corre(`Servicio.menestraDeComanda(Servicio.getComandas()['${a.id}'])`);
    comprobar('A. y la tanda cuadra: ni falta ni sobra', [ma.faltan, ma.sobran], [0, 0]);
    comprobar('A. con una sola tarrina: la de la carne que se llevan', tarrinas(a), 1);
    comprobar('A. y se cobra lo de siempre', corre(`Servicio.cuentaDe({ mesa: 3 }).total`), 3 * 3.5 + 0.25);
    comprobar('A. la hoja se cierra', corre(`pregunta`), null);

    // Si todas son de frejol, es Enviar y Enviar
    corre(`verMesa(4)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);
    await corre.esperando(`enviar()`);
    comprobar('dos pollos en la mesa: un solo número', preguntado(), ['mesa 2: 0']);
    await responder();
    comprobar('todas de frejol: sin marcar nada', [platos(ultima()), cuenta(ultima())],
        [['2 p5'], '{"frejol":2,"lenteja":0}']);

    // "Dos de los cuatro pollos": se dice cuántos y la fila sigue entera
    corre(`verMesa(5)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 4)`);
    await corre.esperando(`enviar()`);
    [1, 1, 1, 1, 1].forEach(() => lenteja('mesa', 1));
    comprobar('no se pueden contar más de los que hay', preguntado(), ['mesa 4: 4']);
    lenteja('mesa', -1); lenteja('mesa', -1);
    await responder();
    comprobar('dos de cuatro: la fila no se parte y la tanda dice cuántos',
        [platos(ultima()), cuenta(ultima())], [['4 p5'], '{"frejol":2,"lenteja":2}']);

    // "Todas de lenteja" de un toque, y se puede deshacer
    corre(`verMesa(6)`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 2)`);
    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);
    await corre.esperando(`enviar()`);
    comprobar('carnes y chuleta van en la misma cuenta', preguntado(), ['mesa 3: 0']);
    corre(`todasDeLenteja(true)`);
    comprobar('"Todas de lenteja" las marca todas', /<b>3<\/b> de lenteja · <b>0<\/b> de frejol/.test(hoja()), true);
    comprobar('y el botón pasa a "Ninguna"', /Ninguna de lenteja/.test(hoja()), true);
    await responder();
    comprobar('todas salen de lenteja', cuenta(ultima()), '{"frejol":0,"lenteja":3}');

    // Cerrar la pregunta vuelve al pedido sin mandar ni dejar nada puesto
    corre(`verMesa(7)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 1)`);
    const antes = cuantas();
    await corre.esperando(`enviar()`);
    lenteja('mesa', 1);
    corre(`cerrarPregunta()`);
    comprobar('cerrarla no manda nada', cuantas(), antes);
    comprobar('ni deja la lenteja puesta', filas(), ['1 Pollo Asado']);
    await corre.esperando(`enviar()`);
    comprobar('y al volver a enviar, pregunta otra vez desde cero', preguntado(), ['mesa 1: 0']);
    corre(`cerrarPregunta(); borrador = []; pintarBorrador()`);

    /* Si la dijeron al principio: la del que se llevan se pone en su hoja
       y la pregunta la trae marcada. Al de la mesa la hoja no se la pide:
       va en la cuenta del final. */
    corre(`verMesa(8)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);
    corre(`abrirMod(borrador[0].uid)`);
    comprobar('la hoja de un plato de la mesa no pide la menestra',
        /data-men=/.test(nodo('hoja-cuerpo').innerHTML), false);
    corre(`(() => { borrador.find(i => i.uid === editando).llevar = true; abrirMod(editando); })()`);
    comprobar('la de uno para llevar, sí', /data-men="lenteja"/.test(nodo('hoja-cuerpo').innerHTML), true);
    corre(`tocarMenestra('lenteja'); cerrarMod()`);
    comprobar('y se queda solo en él', filas(), ['1 Pollo Asado', '1 Pollo Asado [llevar] [lenteja]']);
    await corre.esperando(`enviar()`);
    comprobar('la pregunta la trae marcada', preguntado(), ['mesa 1: 0', '1 Pollo Asado: 1']);
    await responder();
    comprobar('y sale así', [platos(ultima()), cuenta(ultima())],
        [['1 p5', '1 p5 llevar lenteja'], '{"frejol":1,"lenteja":0}']);

    /* B. Una carne para llevar con lenteja: se marca lenteja y se queda en
       lenteja. */
    corre(`verLlevarNuevo()`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 1)`);
    corre(`nombreLlevar = 'Rosa'; pintarPie()`);
    await corre.esperando(`enviar()`);
    comprobar('B. para llevar se pregunta plato por plato', preguntado(), ['1 Carne Asada: 0']);
    lenteja(0, 1);
    await responder();
    const b = ultima();
    comprobar('B. sale con lenteja, para llevar, a nombre de Rosa',
        [b.nombre, b.items[0].llevar, b.items[0].menestra], ['Rosa', true, 'lenteja']);
    comprobar('B. la cocina lee lenteja, no frejol',
        corre(`Servicio.menestraDeComanda(Servicio.getComandas()['${b.id}']).partes.map(p => p.nombre)`), ['lenteja']);
    comprobar('B. y la tanda no guarda cuenta de mesa', 'menestra' in b, false);

    // C. Dos platos de la misma mesa: cambiar uno no toca el otro
    corre(`verMesa(9)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);
    enHoja(0, `it.llevar = true`);
    comprobar('C. uno para llevar y el otro para la mesa', filas(), ['1 Pollo Asado', '1 Pollo Asado [llevar]']);
    enHoja(1, `it.llevar = false`);
    comprobar('C. devolver el de llevar a la mesa no toca al otro', filas(), ['1 Pollo Asado', '1 Pollo Asado']);
    enHoja(1, `it.llevar = true`);
    await corre.esperando(`enviar()`);
    comprobar('C. el de la mesa en la cuenta, el de llevar en su fila', preguntado(), ['mesa 1: 0', '1 Pollo Asado: 0']);
    lenteja('mesa', 1);                                     // el de la mesa
    await responder();
    comprobar('C. la lenteja va donde se dijo', [platos(ultima()), cuenta(ultima())],
        [['1 p5', '1 p5 llevar frejol'], '{"frejol":0,"lenteja":1}']);

    // D. Solo patacones y ensalada: no pregunta nada y sale directo
    corre(`verMesa(10)`);
    corre(`agregarAlBorrador(Store.findPlato('p3'), 1)`);
    enHoja(0, `it.cambio = 'pat'`);
    await corre.esperando(`enviar()`);
    comprobar('D. con patacones no hay pregunta', corre(`pregunta`), null);
    comprobar('D. sale directo y sin menestra', ['menestra' in ultima().items[0], 'menestra' in ultima()], [false, false]);
    // ...y si habían dicho la del que se llevan, al elegir patacones se va
    corre(`verMesa(11)`);
    corre(`agregarAlBorrador(Store.findPlato('p3'), 1)`);
    enHoja(0, `it.llevar = true; tocarMenestra('lenteja'); it.cambio = 'pat'`);
    comprobar('D. la lenteja dicha antes se va con los patacones', filas(), ['1 Costilla [llevar] [pat]']);

    /* E. Cuatro pollos iguales y cada uno distinto: uno normal, uno sin
       arroz, uno para llevar y uno con patacones. */
    corre(`verMesa(1)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 4)`);
    enHoja(0, `it.sin = ['arroz']`);
    enHoja(0, `it.llevar = true`);
    enHoja(0, `it.cambio = 'pat'`);
    comprobar('E. cuatro pollos, cada uno con lo suyo', filas(), ['1 Pollo Asado', '1 Pollo Asado [pat]',
        '1 Pollo Asado [llevar]', '1 Pollo Asado [sin arroz]']);
    corre(`cambiarCantidad(borrador[2].uid, 1)`);
    comprobar('E. el + suma otro plato igual al de su fila', filas()[2], '2 Pollo Asado [llevar]');
    await corre.esperando(`enviar()`);
    comprobar('E. el normal se cuenta; los que se llevan y el sin arroz dicen la suya; el de patacones, nada',
        preguntado(), ['mesa 1: 0', '2 Pollo Asado: 0', '1 Pollo Asado: 0']);
    comprobar('E. se ve cuál va sin arroz', /1 Pollo Asado.*sin arroz/.test(hoja()), true);
    lenteja(0, 1);                                          // uno de los que se llevan
    lenteja(1, 1);                                          // el sin arroz
    await responder();
    const e = ultima();
    comprobar('E. cada uno llega con lo suyo', platos(e),
        ['1 p5', '1 p5 pat', '1 p5 llevar frejol', '1 p5 llevar lenteja', '1 p5 sin arroz lenteja']);
    comprobar('E. y el de la mesa, en la cuenta', cuenta(e), '{"frejol":1,"lenteja":0}');

    // F. La tarrina: una por plato que se llevan y la necesita; ni una de más
    comprobar('F. dos pollos para llevar, dos tarrinas', tarrinas(e), 2);
    corre(`verMesa(2)`);
    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);   // la chuleta no lleva tarrina
    corre(`agregarAlBorrador(Store.findPlato('j1'), 1)`);   // el junior sí, por su categoría
    enHoja(0, `it.llevar = true`);
    enHoja(1, `it.llevar = true`);
    await corre.esperando(`enviar()`);
    await responder();
    const f = ultima();
    comprobar('F. la chuleta para llevar no cobra tarrina; el junior sí', tarrinas(f), 1);
    corre(`abrirEdicion('${f.id}')`);
    await corre.esperando(`enviar()`);
    comprobar('F. corregir una tanda para llevar que ya la dijo no vuelve a preguntar', corre(`pregunta`), null);
    comprobar('F. ni duplica la tarrina', tarrinas(corre(`Servicio.getComandas()['${f.id}']`)), 1);

    // La tanda enviada la enseña
    corre(`verMesa(3)`);
    comprobar('la tanda enviada dice cuántas de cada una',
        /Menestra: 1 de lenteja · 1 de frejol/.test(nodo('tandas-previas').innerHTML), true);

    /* Si otro celular se llevó la última costilla mientras se escribía, la
       cuenta se hizo con ella y queda una de más: no se adivina cuál
       quitar, se le dice al mesero, que de todas formas va a la mesa. */
    corre(`verMesa(7)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 1)`);
    corre(`agregarAlBorrador(Store.findPlato('p3'), 1)`);
    corre(`Servicio.revisarStock = async items => ({ items: items.filter(i => i.platoId !== 'p3'),
        recortes: [{ producto: 'Costilla', nombre: 'Costilla', pedidos: 1, entraron: 0 }] })`);
    await corre.esperando(`enviar()`);
    lenteja('mesa', 1);
    await responder();
    comprobar('si otro se llevó un plato de la mesa, la cuenta queda de más y se le dice al mesero',
        [cuenta(ultima()), /La menestra quedó descuadrada \(sobra 1\)/.test(nodo('recorte-cuerpo').innerHTML.replace(/\s+/g, ' '))],
        ['{"frejol":1,"lenteja":1}', true]);
}

async function probarMenestraAlCorregir() {
    console.log('\n--- Corregir una tanda: la menestra sale con lo que tenía ---');
    const { nodo, corre } = pantallaComanda();

    const filas = () => corre(`borrador.map(i => i.cantidad + ' ' + i.nombre + (i.llevar ? ' [llevar]' : '') +
        (i.menestra ? ' [' + i.menestra + ']' : '') + (i.fijo ? ' [candado]' : '') + (i.bloqueado ? ' [en marcha]' : ''))`);
    const comanda = id => corre(`Servicio.getComandas()['${id}']`);
    const preguntado = () => corre(`pregunta && [].concat(
        pregunta.contadas ? ['mesa ' + pregunta.contadas.cantidad + ': ' + pregunta.contadas.lenteja] : [],
        pregunta.nuevas ? ['nuevos ' + pregunta.nuevas.cantidad + ': ' + pregunta.nuevas.lenteja] : [],
        pregunta.lineas.map(l => l.cantidad + ' ' + l.nombre + ': ' + l.lenteja))`);
    const envejecer = id => corre(`(() => { const t = Servicio.getComandas();
        t['${id}'].creado = Date.now() - 240000; localStorage.setItem('srv_comandas', JSON.stringify(t)); })()`);
    const cuenta = id => JSON.stringify(comanda(id).menestra || null);
    const tandas = () => corre(`Object.keys(Servicio.getComandas()).length`);

    // Dentro de los 3 minutos se toca todo
    corre(`verMesa(3)`);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 2)`);
    await corre.esperando(`enviar()`);
    corre(`tocarLenteja('mesa', 1)`);
    await corre.esperando(`responderPregunta()`);
    const id = corre(`Object.keys(Servicio.getComandas())[0]`);
    comprobar('sale con su cuenta: 1 de lenteja y 1 de frejol', cuenta(id), '{"frejol":1,"lenteja":1}');

    corre(`abrirEdicion('${id}')`);
    comprobar('al abrirla, los de la mesa no dicen cuál', filas(), ['2 Pollo Asado']);
    const antes = comanda(id).editado;
    await corre.esperando(`enviar()`);
    comprobar('al guardar, la pregunta sale con lo que ya tenía', preguntado(), ['mesa 2: 1']);
    await corre.esperando(`responderPregunta()`);
    comprobar('confirmarla sin cambiar nada no la corrige', comanda(id).editado, antes);

    corre(`abrirEdicion('${id}')`);
    await corre.esperando(`enviar()`);
    corre(`tocarLenteja('mesa', 1)`);
    await corre.esperando(`responderPregunta()`);
    comprobar('en ese rato se puede cambiar la cuenta', cuenta(id), '{"frejol":0,"lenteja":2}');
    comprobar('en la misma tanda, y sin partir la fila',
        [tandas(), juntos(corre, comanda(id).items).map(i => i.cantidad + ' ' + i.platoId)], [1, ['2 p5']]);

    corre(`abrirEdicion('${id}')`);
    corre(`agregarAlBorrador(Store.findPlato('p1'), 1)`);
    await corre.esperando(`enviar()`);
    comprobar('un plato más en ese rato entra en la cuenta, con lo de antes ya marcado',
        preguntado(), ['mesa 3: 2']);
    await corre.esperando(`responderPregunta()`);
    comprobar('y se guarda la cuenta nueva', cuenta(id), '{"frejol":1,"lenteja":2}');

    // Pasar uno a llevar en ese rato: sale de la cuenta y dice la suya
    corre(`abrirEdicion('${id}')`);
    corre(`abrirMod(borrador[1].uid); borrador.find(i => i.uid === editando).llevar = true; cerrarMod()`);
    await corre.esperando(`enviar()`);
    comprobar('el que pasa a llevar sale de la cuenta y se pregunta aparte',
        preguntado(), ['mesa 2: 2', '1 Carne Asada: 0']);
    corre(`tocarLenteja('mesa', -1); tocarLenteja(0, 1)`);
    await corre.esperando(`responderPregunta()`);
    comprobar('la mesa con su cuenta y la carne con la suya',
        [cuenta(id), juntos(corre, comanda(id).items).filter(i => !i.automatico)
            .map(i => i.cantidad + ' ' + i.platoId + (i.llevar ? ' llevar' : '') + ' ' + (i.menestra || '-'))],
        ['{"frejol":1,"lenteja":1}', ['2 p5 -', '1 p1 llevar lenteja']]);

    /* Pasados los 3 minutos, los platos van con candado. Lo nuevo se
       pregunta solo y sale como tanda nueva con su cuenta: a quien agrega
       un pollo no se le repasa la menestra de los que ya estaban. */
    envejecer(id);
    corre(`abrirEdicion('${id}')`);
    comprobar('pasados los 3 minutos, lo que está en marcha va con candado', filas(),
        ['2 Pollo Asado [candado]', '1 Carne Asada [llevar] [lenteja] [candado]']);
    comprobar('y la del que se llevan se lee en su fila', /menestra de lenteja/.test(nodo('borrador').innerHTML), true);
    comprobar('la de la mesa está a la vista, con su botón',
        [/Menestra de la mesa/.test(nodo('borrador').innerHTML),
         /1 de lenteja · 1 de frejol/.test(nodo('borrador').innerHTML)], [true, true]);
    corre(`agregarAlBorrador(Store.findPlato('p5'), 1)`);
    await corre.esperando(`enviar()`);
    comprobar('un pollo más se cuenta solo, desde cero', preguntado(), ['nuevos 1: 0']);
    corre(`tocarLenteja('nuevas', 1)`);
    await corre.esperando(`responderPregunta()`);
    comprobar('y sale como tanda nueva con su cuenta, sin tocar la de antes',
        corre(`Servicio.tandasDe({ mesa: 3 }).map(c => c.codigo.split(' ')[0] + ': ' + JSON.stringify(c.menestra))`),
        ['M3: {"frejol":1,"lenteja":1}', 'M3b: {"frejol":0,"lenteja":1}']);

    /* Una porción de menestra dice la suya, y en una tanda en marcha se
       sigue pudiendo tocar. Separar una para cambiarle la clase no la
       manda a otra tanda: sigue siendo de la suya. */
    corre(`verMesa(4)`);
    corre(`agregarAlBorrador(Store.findPlato('r2'), 2)`);
    await corre.esperando(`enviar()`);
    comprobar('la porción no va en la cuenta: dice la suya', preguntado(), ['2 Menestra: 0']);
    await corre.esperando(`responderPregunta()`);
    const id4 = corre(`Servicio.tandasDe({ mesa: 4 })[0].id`);
    envejecer(id4);
    corre(`abrirEdicion('${id4}')`);
    corre(`abrirMod(borrador[0].uid); tocarMenestra('lenteja'); cerrarMod()`);
    comprobar('la porción separada sigue siendo de su tanda', corre(`borrador.map(vaAparte)`), [false, false]);
    await corre.esperando(`enviar()`);
    comprobar('y se guarda ahí, una de cada una',
        corre(`Servicio.tandasDe({ mesa: 4 }).map(c => c.items.map(i => i.cantidad + ' ' + i.menestra).join(', '))`),
        ['1 frejol, 1 lenteja']);

    /* H. Una tanda de antes —aquí, de la primera versión, que contaba toda
       la tanda junta— no tiene de dónde sacar la de cada porción: lo que
       ya venía no se pregunta ni se inventa. */
    corre(`(() => { const t = Servicio.getComandas();
        t.vieja = { id: 'vieja', sesion: Servicio.tandasDe({ mesa: 4 })[0].sesion, mesa: 4, tanda: 1,
            creado: Date.now() - 300000, estado: 'nuevo', sacado: false, codigo: 'M4b · 2PO 1 Menestra',
            menestra: { frejol: 2, lenteja: 1 },
            items: [{ uid: 'v1', platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2, estacion: 'asador',
                      sin: [], elegidas: [] },
                    { uid: 'v2', platoId: 'r2', nombre: 'Menestra', precio: 1, cantidad: 1, estacion: 'cocina',
                      sin: [], elegidas: [] }] };
        localStorage.setItem('srv_comandas', JSON.stringify(t)); })()`);
    corre(`abrirEdicion('vieja')`);
    corre(`cambiarCantidad('v2', 1)`);
    await corre.esperando(`enviar()`);
    comprobar('H. a lo de una tanda vieja no se le pregunta', corre(`pregunta`), null);
    comprobar('H. ni se le inventa una menestra', comanda('vieja').items.map(i => 'menestra' in i), [false, false]);
    comprobar('H. y sus totales de antes se siguen viendo',
        corre(`Servicio.menestraDeComanda(Servicio.getComandas()['vieja']).partes.map(p => p.cantidad + ' de ' + p.nombre)`),
        ['1 de lenteja', '2 de frejol']);
}

function probarMenestraEnLaCocina() {
    console.log('\n--- La cocina lee la cuenta de la mesa, y la del que se llevan en su plato ---');

    const comanda = extra => JSON.stringify(Object.assign({
        id: 'm1', sesion: 's1', mesa: 3, tanda: 0, creado: Date.now(), estado: 'nuevo', sacado: false,
        codigo: 'M3 · 3CA', cubiertos: 2, menestra: { frejol: 1, lenteja: 0 }, items: [
            { uid: 'a', platoId: 'p1', nombre: 'Carne Asada', cantidad: 1, precio: 3.5, estacion: 'asador',
              sin: [], elegidas: [] },
            { uid: 'b', platoId: 'p1', nombre: 'Carne Asada', cantidad: 1, precio: 3.5, estacion: 'asador',
              sin: [], elegidas: [], llevar: true, menestra: 'lenteja' },
            { uid: 'c', platoId: 'p1', nombre: 'Carne Asada', cantidad: 1, precio: 3.5, estacion: 'asador',
              sin: [], elegidas: [], cambio: 'pat' }
        ] }, extra || {}));
    const ticket = (p, extra) => p.corre(`tarjeta(${comanda(extra)}, 1)`).replace(/\s+/g, ' ');
    const arriba = t => (t.match(/<div class="ticket-menestra[\s\S]*?<\/div>/) || [''])[0];
    const pollos = (n, extra) => [Object.assign({ uid: 'a', platoId: 'p5', nombre: 'Pollo Asado', cantidad: n,
        precio: 3.5, estacion: 'asador', sin: [], elegidas: [] }, extra || {})];

    const cocina = pantallaEstacion('cocina');
    const t = ticket(cocina);
    const renglones = t.split('<li').slice(1);
    comprobar('G. la carne de la mesa no dice cuál: va en la cuenta',
        /Carne Asada/.test(renglones[0]) && !/menestra de/.test(renglones[0]) && !/llevar/.test(renglones[0]), true);
    comprobar('G. la que se llevan dice la suya en su renglón',
        /🥡 llevar/.test(renglones[1]) && /menestra de lenteja/.test(renglones[1]), true);
    comprobar('G. la de patacones, sin menestra',
        /SOLO PATACONES Y ENSALADA/.test(renglones[2]) && !/menestra de/.test(renglones[2]), true);
    comprobar('G. y arriba, la de la mesa con su nombre, sin sumarle la del que se llevan',
        [/Menestra en la mesa/.test(arriba(t)), /<b>1<\/b> de frejol/.test(arriba(t)), /lenteja/.test(arriba(t))],
        [true, true, false]);

    const soloMesa = ticket(cocina, { menestra: { frejol: 1, lenteja: 2 }, items: pollos(3) });
    comprobar('G. una mesa sin nada para llevar dice "Menestra" y cuántas de cada una',
        [/>Menestra</.test(arriba(soloMesa)), /<b>2<\/b> de lenteja/.test(soloMesa), /<b>1<\/b> de frejol/.test(soloMesa)],
        [true, true, true]);
    comprobar('G. y ningún pollo dice cuál', /menestra de/.test(soloMesa), false);

    comprobar('una cuenta que no cuadra avisa en vez de dar nada por supuesto',
        /1 de más — pregunta al mesero/.test(ticket(cocina, { menestra: { frejol: 2, lenteja: 0 }, items: pollos(1) })), true);
    comprobar('uno para llevar sin decirla avisa en vez de darla por frejol',
        /1 sin decir de qué — pregunta al mesero/.test(ticket(cocina, { menestra: undefined,
            items: pollos(1, { llevar: true, menestra: '' }) })), true);

    // H. Las tandas de antes, sin el dato, no inventan nada; las de después se leen como se guardaron
    const vieja = ticket(cocina, { menestra: undefined, items: pollos(2) });
    comprobar('H. una tanda de antes no inventa menestra', /menestra/i.test(vieja), false);
    comprobar('H. y se sigue viendo entera', /Pollo Asado/.test(vieja), true);
    comprobar('H. la de la primera versión enseña sus totales',
        /<b>2<\/b> de frejol/.test(ticket(cocina, { menestra: { frejol: 2, lenteja: 0 }, items: pollos(2) })), true);
    const segunda = ticket(cocina, { menestra: undefined, items: [
        { uid: 'a', platoId: 'p1', nombre: 'Carne Asada', cantidad: 1, precio: 3.5, estacion: 'asador', menestra: 'frejol' },
        { uid: 'b', platoId: 'p1', nombre: 'Carne Asada', cantidad: 1, precio: 3.5, estacion: 'asador', llevar: true,
          menestra: 'lenteja' }] });
    comprobar('H. la de cuando cada plato decía la suya se sigue leyendo en cada uno',
        [/menestra de frejol/.test(segunda), /menestra de lenteja/.test(segunda), />Menestra</.test(arriba(segunda))],
        [true, true, true]);

    const parrilla = pantallaEstacion('asador');
    comprobar('G. la parrilla no ve la menestra: saca la proteína igual',
        /menestra|lenteja|frejol/i.test(ticket(parrilla)), false);
    comprobar('G. pero sí ve cuál es para llevar',
        parrilla.corre(`itemsDeLaVista(${comanda()}).map(i => i.cantidad + (i.llevar ? ' llevar' : ''))`),
        ['2', '1 llevar']);

    /* G. EL QUE SIRVE. Su pantalla se levanta de verdad y se le pregunta
       qué pidió la mesa: la del que se llevan en su plato, y la cuenta de
       la mesa debajo, porque no está en ningún plato. */
    const servir = pantallaServir();
    servir.sembrar(JSON.parse(comanda()));
    servir.corre(`verCuenta('s1', 'Mesa 3')`);
    const hoja = servir.nodo('hoja-cuerpo').innerHTML.replace(/\s+/g, ' ');
    const enServir = hoja.split('<li').slice(1).map(r => r.split('</li>')[0]);
    comprobar('G. servir ve la del que se llevan en su plato, y ningún otro dice cuál',
        [/menestra de/.test(enServir[0]), /para llevar.*menestra de lenteja/.test(enServir[1]),
         /Solo patacones/.test(enServir[2]) && !/menestra/.test(enServir[2])], [false, true, true]);
    comprobar('G. y debajo, la cuenta de la mesa', /Menestra en la mesa: <b>1<\/b> de frejol/.test(hoja), true);
    comprobar('G. y sigue sin escribir nada', servir.escrito(), []);

    // El panel del gerente: la del que se llevan con su plato, y la de la tanda sumada
    nubeLimpia();
    const g = celular('gerente');
    g.corre(`Servicio.enviarComanda({ mesa: 2, menestra: { lenteja: 1, frejol: 0 }, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 },
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, menestra: 'frejol', llevar: true }] })`);
    const pedido = g.corre(`Servicio.comandasComoPedidos()[0]`);
    comprobar('el panel recibe la del que se llevan con su plato',
        pedido.items.filter(i => i.id !== 't1').map(i => i.menestra || '-'), ['-', 'frejol']);
    comprobar('y la de la tanda, sumada', pedido.menestra.partes.map(p => p.cantidad + ' de ' + p.nombre),
        ['1 de lenteja', '1 de frejol']);
    comprobar('y la dibuja con el plato', /i\.menestra \? `<em>menestra de/.test(fuente('js/panel.js')), true);
}

/** La pantalla del que sirve, levantada con un DOM de mentira para poder leerla. */
function pantallaServir() {
    const guardado = {}, elementos = {}, escrito = [];
    const nodo = id => elementos[id] || (elementos[id] = {
        id, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        addEventListener() {}, focus() {}, closest: () => null, querySelectorAll: () => []
    });
    const ctx = vm.createContext({
        console, Date, Math, JSON, Promise, Number, String, Array, Object, isNaN, parseFloat, parseInt,
        Sync: {
            activo: true, haySesion: () => true, correoSesion: () => 'servir@carbon.local', uidSesion: () => 'u',
            rolSesion: () => 'servir', escuchar: () => (() => {}), leer: async () => undefined,
            guardar: async r => { escrito.push(r); return true; }, parchear: async r => { escrito.push(r); return true; },
            agregar: async r => { escrito.push(r); return true; }, reclamar: async () => ({ ok: true, status: 200 }),
            enviar: async r => { escrito.push(r); return { ok: true, status: 200 }; },
            ramaViva: () => true, desdeUltimoContacto: () => 0, fallo: () => '', salir() {}, entrar: async () => ({})
        },
        document: { getElementById: nodo, addEventListener() {}, querySelectorAll: () => [], body: nodo('body') },
        window: { addEventListener() {}, scrollTo() {} }, navigator: {},
        setInterval: () => 0, setTimeout: () => 0, clearTimeout() {}, confirm: () => true, alert() {},
        localStorage: { getItem: k => (k in guardado ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); },
                        removeItem: k => { delete guardado[k]; } }
    });
    ['js/menu-data.js', 'js/store.js', 'js/servicio.js', 'js/servir.js'].forEach(f => vm.runInContext(fuente(f), ctx));
    const corre = e => vm.runInContext(e, ctx);
    return {
        corre, nodo, escrito: () => escrito,
        sembrar: c => {
            guardado.srv_comandas = JSON.stringify({ [c.id]: c });
            guardado.srv_sesiones = JSON.stringify({ [c.sesion]: { id: c.sesion, mesa: c.mesa, abierta: true,
                                                                     creado: c.creado, cerrado: null } });
        }
    };
}

async function probarMenestraEnLaNube() {
    console.log('\n--- La menestra viaja a la cocina y no se duplica ---');
    nubeLimpia();
    const mesero = celular('mesero');
    const cocina = celular('cocina');
    cocina.corre(`Servicio.iniciar(() => {}, 'estacion')`);

    const pollos = (mesa, llevar) => `[
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: ${mesa} }${llevar ? `,
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, llevar: true, menestra: 'frejol' }` : ''}]`;
    const c = mesero.corre(`Servicio.enviarComanda({ mesa: 3, menestra: { lenteja: 2, frejol: 0 }, items: ${pollos(2, true)} })`);
    await respirar();

    const enNube = sacarDeNube('servicio/comandas/' + c.id);
    comprobar('sale a la nube: la cuenta en la tanda, y la del que se llevan en su plato',
        [JSON.stringify(enNube.menestra), enNube.items.filter(i => !i.automatico).map(i => i.menestra || '-')],
        ['{"frejol":0,"lenteja":2}', ['-', '-', 'frejol']]);
    comprobar('en el mismo envío que crea la tanda',
        mesero.propio.enviado.filter(e => e.rama.indexOf('servicio/comandas') === 0).map(e => e.metodo), ['PUT']);

    const enCocina = cel => (cel || cocina).corre(`(() => {
        const c = Servicio.getComandas()['${c.id}'] || { items: [] };
        return [JSON.stringify(c.menestra || null)].concat(Servicio.agrupar(c.items).filter(i => !i.automatico)
            .map(i => i.cantidad + (i.llevar ? ' llevar ' : ' ') + (i.menestra || '-')));
    })()`);
    const esperado = ['{"frejol":0,"lenteja":2}', '2 -', '1 llevar frejol'];

    cocina.eco('/', sacarDeNube('servicio/comandas'), false);
    comprobar('G. la cocina recibe la cuenta y cada plato con lo suyo', enCocina(), esperado);
    cocina.eco('/', sacarDeNube('servicio/comandas'), false);
    cocina.eco('/' + c.id, sacarDeNube('servicio/comandas/' + c.id), false);
    comprobar('recibirla dos veces no la duplica', enCocina(), esperado);

    const recargada = celular('cocina');
    recargada.corre(`Servicio.iniciar(() => {}, 'estacion')`);
    recargada.eco('/', sacarDeNube('servicio/comandas'), false);
    comprobar('una pantalla recién abierta la ve igual', enCocina(recargada), esperado);

    // Corregir: los platos y la cuenta van en un PATCH, y la cocina lo pone encima
    const corregir = (items, menestra) => {
        mesero.propio.enviado.length = 0;
        mesero.corre(`Servicio.editarComanda('${c.id}', ${items}, undefined, ${JSON.stringify(menestra)})`);
        return respirar().then(() => mesero.propio.enviado[0] || { metodo: '', valor: {} });
    };
    const parche = await corregir(pollos(3, true), { lenteja: 2, frejol: 1 });
    comprobar('corregirla va como un PATCH con los platos y la cuenta',
        [parche.metodo, 'items' in parche.valor, JSON.stringify(parche.valor.menestra)],
        ['PATCH', true, '{"frejol":1,"lenteja":2}']);
    cocina.eco('/' + c.id, parche.valor, true);
    cocina.eco('/' + c.id, parche.valor, true);
    comprobar('la cocina la ve corregida, sin sumarla a la de antes',
        enCocina(), ['{"frejol":1,"lenteja":2}', '3 -', '1 llevar frejol']);

    /* La misma cuenta escrita al revés no es un cambio. Se mira en una
       tanda sin nada para llevar: volver a guardar una con tarrina ya
       contaba como corrección antes de esto, porque la tarrina se rehace. */
    const m6 = mesero.corre(`Servicio.enviarComanda({ mesa: 6, menestra: { frejol: 1, lenteja: 1 }, items: ${pollos(2)} })`);
    await respirar();
    mesero.propio.enviado.length = 0;
    mesero.corre(`Servicio.editarComanda('${m6.id}', Servicio.getComandas()['${m6.id}'].items, undefined,
        { lenteja: 1, frejol: 1 })`);
    await respirar();
    comprobar('la misma cuenta escrita al revés no se manda ni vuelve a sonar', mesero.propio.enviado.length, 0);
    const conCola = await corregir(pollos(3, true).replace(/]$/,
        `, { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }]`));
    comprobar('sin pasarla, la cuenta se queda como estaba',
        ['menestra' in conCola.valor, JSON.stringify(mesero.corre(`Servicio.getComandas()['${c.id}'].menestra`))],
        [false, '{"frejol":1,"lenteja":2}']);
    comprobar('y de los platos solo viaja la fila de la cola',
        Object.keys(conCola.valor).filter(k => /^items/.test(k) && conCola.valor[k].platoId).map(k => conCola.valor[k].platoId),
        ['b3', 't1']);
    const sinMesa = await corregir(`[{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1,
        llevar: true, menestra: 'frejol' }]`, null);
    comprobar('si ya no quedan platos de la mesa, la cuenta se borra', sinMesa.valor.menestra, null);

    // H. Las reglas: los platos y la cuenta los escribe quien toma pedidos, y la cocina no
    const puede = llavesDeComanda();
    comprobar('H. los platos y la cuenta de la menestra los escriben el mesero y el asador',
        [puede('items', 'mesero'), puede('items', 'parrilla'), puede('menestra', 'mesero'), puede('menestra', 'parrilla')],
        [true, true, true, true]);
    comprobar('H. la cocina y el que sirve no',
        [puede('items', 'cocina'), puede('items', 'servir'), puede('menestra', 'cocina'), puede('menestra', 'servir')],
        [false, false, false, false]);

    // G. Por tandas y de mesa en mesa: cada tanda se lleva su cuenta
    nubeLimpia();
    const { corre } = celular('mesero');
    const t1 = corre(`Servicio.enviarComanda({ mesa: 5, menestra: { lenteja: 2, frejol: 0 }, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    const t2 = corre(`Servicio.enviarComanda({ mesa: 5, menestra: { lenteja: 0, frejol: 1 }, items: [
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 },
        { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] })`);
    comprobar('cada tanda con sus platos', [t1.codigo, t2.codigo], ['M5 · 2PO', 'M5b · 1CH 1 Cola personal']);
    comprobar('y la cuenta es la de siempre', corre(`Servicio.cuentaDe({ mesa: 5 }).total`), 11.5);

    comprobar('se cambian a la mesa 8', corre(`Servicio.moverMesa(5, 8).ok`), true);
    const de = r => corre(`Servicio.tandasDe(${r}).map(c => {
        const m = Servicio.menestraDeComanda(c);
        return c.codigo.split(' ')[0] + ': ' + m.partes.map(p => p.cantidad + ' de ' + p.nombre).join(', ') +
            (m.faltan || m.sobran ? ' (descuadrada)' : '');
    })`);
    comprobar('cada tanda se lleva su cuenta', de(`{ mesa: 8 }`), ['M8: 2 de lenteja', 'M8b: 1 de frejol']);

    comprobar('y pasan a llevar', corre(`Servicio.moverCuenta({ mesa: 8 }, { llevar: true, nombre: 'Ana' }).ok`), true);
    const ana = `{ sesion: Servicio.llevarPorNombre('Ana').id }`;
    comprobar('con la misma menestra cada una, y sin descuadrarse', de(ana), ['LL: 2 de lenteja', 'LLb: 1 de frejol']);
    comprobar('F. y las tarrinas de los pollos se cobran como siempre', corre(`Servicio.cuentaDe(${ana}).total`), 12);
}

async function probarMenestraDelComensal() {
    console.log('\n--- El pedido del comensal pregunta la menestra al confirmarlo ---');
    const { nodo, corre } = pantallaComanda();

    const bandeja = {
        k1: { mesa: 4, creado: Date.now(), nota: '', items: [
            { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 },
            { platoId: 'r2', nombre: 'Menestra', precio: 1, cantidad: 1 },
            { platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }] },
        k2: { mesa: 6, creado: Date.now(), nota: '', items: [
            { platoId: 'a1', nombre: 'Pollo Apanado', precio: 5, cantidad: 1 }] }
    };
    corre(`Sync.leer = async rama => rama === 'servicio/entrantes' ? ${JSON.stringify(bandeja)} : undefined`);
    corre(`Servicio.iniciar(() => {})`);
    await respirar();
    comprobar('los dos pedidos están en la bandeja', corre(`Servicio.getEntrantes().length`), 2);

    const comandas = () => corre(`Object.values(Servicio.getComandas())`);
    const preguntado = () => corre(`pregunta && [].concat(
        pregunta.contadas ? ['mesa ' + pregunta.contadas.cantidad + ': ' + pregunta.contadas.lenteja] : [],
        pregunta.lineas.map(l => l.cantidad + ' ' + l.nombre + ': ' + l.lenteja))`);

    corre(`pedirConfirmar('k1', null)`);
    await respirar();
    comprobar('el de los pollos no sale de un toque', comandas().length, 0);
    comprobar('hace la misma pregunta del final: los pollos contados, la porción aparte, la cola nada',
        preguntado(), ['mesa 2: 0', '1 Menestra: 0']);
    comprobar('dice de qué mesa es', /Pedido de la mesa 4/.test(nodo('menestra-cuerpo').innerHTML), true);
    comprobar('y su botón confirma', /Confirmar y enviar/.test(nodo('menestra-ok').innerHTML), true);

    corre(`tocarLenteja('mesa', 1); tocarLenteja(0, 1)`);
    await corre.esperando(`responderPregunta()`);
    const c = comandas()[0] || { items: [] };
    comprobar('los pollos salen enteros con su cuenta; la porción con la suya; la cola sin nada',
        [juntos(corre, c.items).map(i => i.cantidad + ' ' + i.platoId + ' ' + (i.menestra || '-')), JSON.stringify(c.menestra)],
        [['2 p5 -', '1 r2 lenteja', '2 b3 -'], '{"frejol":1,"lenteja":1}']);
    comprobar('sigue siendo del comensal', c.origen, 'cliente');
    comprobar('y se cobra lo que pidió', corre(`Servicio.cuentaDe({ mesa: 4 }).total`), 9);
    comprobar('la hoja se cierra', corre(`pregunta`), null);

    corre(`pedirConfirmar('k2', null)`);
    await respirar();
    comprobar('el que no lleva menestra se confirma de un toque, como antes', comandas().length, 2);
    comprobar('sin pregunta de por medio', corre(`pregunta`), null);
}

/* ============================================================
   UNA CUENTA QUE NO DEBE NADA NO SE QUEDA ABIERTA

   Lo que contó el dueño: anota un pedido para llevar a nombre de
   Carlos, lo anula, y el nombre se queda en la lista para siempre. La
   única forma de quitarlo era vaciar el servicio entero.

   La cocina sí dejaba de verlo —la comanda quedaba anulada— pero la
   CUENTA seguía abierta, y una cuenta solo se cerraba al cobrar. Con
   todo anulado no hay nada que cobrar, así que no había botón que la
   cerrara. A una mesa le pasaba igual: "ocupada", con cero platos.

   Y la otra mitad, que importa tanto como la primera: mientras quede
   algo vivo, NO se toca. Varias tandas al mismo nombre, dos sesiones en
   la misma mesa, lo de otra persona.
   ============================================================ */

const unPollo  = n => `{ platoId:'p5', nombre:'Pollo Asado', precio:3.5, cantidad:${n} }`;
const unaCola  = n => `{ platoId:'b3', nombre:'Cola personal', precio:0.5, cantidad:${n} }`;

async function probarAnularCierraLaCuenta() {
    console.log('\n--- Anular lo único que tenía una cuenta la cierra ---');
    nubeLimpia();
    const A = celular('mesero');
    const { corre } = A;
    const llevar = (nombre, items) =>
        corre(`Servicio.enviarComanda({ mesa: 0, nombre: '${nombre}', items: [${items}] })`);
    const enMesa = (mesa, items) => corre(`Servicio.enviarComanda({ mesa: ${mesa}, items: [${items}] })`);
    const anular = (id, motivo) => corre(`Servicio.anularComanda('${id}', '${motivo || ''}')`);
    const abiertos = () => corre(`Servicio.llevarAbiertos().map(s => s.nombre)`);

    const c1 = llevar('Carlos', unPollo(2));
    const c2 = llevar('Luis', unPollo(1));
    const deLuis = corre(`Servicio.cuentaDe({ sesion: '${c2.sesion}' })`);
    await respirar();
    A.propio.enviado.length = 0;

    anular(c1.id, 'se arrepintió');
    await respirar();

    comprobar('anulado el pedido de Carlos, su nombre sale de la lista', abiertos(), ['Luis']);
    comprobar('el de Luis no se toca', corre(`Servicio.cuentaDe({ sesion: '${c2.sesion}' })`), deLuis);

    /* No se borra nada: la cuenta queda cerrada y la comanda anulada,
       las dos con su rastro. Quitar el nombre borrando el registro
       habría arreglado la pantalla y roto el historial. */
    const s1 = corre(`Servicio.getSesiones()['${c1.sesion}']`);
    comprobar('la cuenta de Carlos no se borra: queda cerrada, con su hora',
        [s1.abierta, typeof s1.cerrado], [false, 'number']);
    comprobar('y la comanda tampoco: queda anulada, con su motivo',
        corre(`[Servicio.getComandas()['${c1.id}'].estado, Servicio.getComandas()['${c1.id}'].motivo]`),
        ['anulado', 'se arrepintió']);
    comprobar('a la nube va el cierre de ESA cuenta y de ninguna otra',
        A.propio.enviado.filter(e => e.rama.indexOf('servicio/sesiones') === 0).map(e => [e.rama, e.valor.abierta]),
        [['servicio/sesiones/' + c1.sesion, false]]);
    comprobar('y allá queda cerrada, que es lo que ven los otros celulares',
        sacarDeNube('servicio/sesiones/' + c1.sesion).abierta, false);

    // Varios pedidos al mismo nombre: mientras quede uno vivo, el nombre se queda
    const r1 = llevar('Rosa', unPollo(1));
    const r2 = llevar('rosa', unaCola(1));
    comprobar('la segunda tanda de Rosa va a su misma cuenta', r2.sesion, r1.sesion);
    anular(r1.id);
    comprobar('con una tanda viva, Rosa SIGUE en la lista', abiertos(), ['Luis', 'Rosa']);
    comprobar('debiendo solo lo que queda',
        corre(`Servicio.cuentaDe({ sesion: '${r1.sesion}' }).saldo`), 0.5);
    anular(r2.id);
    comprobar('anuladas las dos, Rosa se va', abiertos(), ['Luis']);

    // Una mesa es lo mismo: antes quedaba "ocupada" con $0.00 y sin forma de cerrarla
    const m1 = enMesa(4, unPollo(1));
    anular(m1.id);
    comprobar('una mesa a la que se le anula todo queda libre', corre(`Servicio.sesionDeMesa(4)`), null);

    enMesa(5, unPollo(2));
    const m3 = enMesa(5, unaCola(1));
    anular(m3.id);
    comprobar('con otra tanda sin cobrar, la mesa sigue ocupada',
        [corre(`!!Servicio.sesionDeMesa(5)`), corre(`Servicio.cuentaDe({ mesa: 5 }).saldo`)], [true, 7]);

    /* Se cobró una parte y se anula justo lo que faltaba: ya no debe
       nada, y tampoco había botón que la cerrara. */
    enMesa(6, unPollo(1));
    const m5 = enMesa(6, unaCola(1));
    corre(`Servicio.registrarPago({ mesa: 6, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 1 }] })`);
    comprobar('cobrado el pollo, la mesa sigue abierta por la cola',
        corre(`Servicio.cuentaDe({ mesa: 6 }).saldo`), 0.5);
    anular(m5.id);
    comprobar('anulada la cola, ya no debe nada y se libera', corre(`Servicio.sesionDeMesa(6)`), null);
    comprobar('el cobro del pollo sigue anotado',
        corre(`Object.values(Servicio.getPagos()).map(p => p.monto)`), [3.5]);

    // Lo mismo si lo que faltaba no se anula, sino que se quita de la tanda
    const m6 = enMesa(7, unaCola(2));
    corre(`Servicio.registrarPago({ mesa: 7, forma: 'efectivo',
        lineas: [{ platoId: 'b3', precio: 0.5, cantidad: 1 }] })`);
    corre(`Servicio.editarComanda('${m6.id}', [${unaCola(1)}])`);
    comprobar('quitar de la tanda lo único sin pagar también la libera',
        corre(`Servicio.sesionDeMesa(7)`), null);

    /* DOS SESIONES EN LA MISMA MESA. Los cobros se apuntan en la más
       vieja; si al anular lo de la otra se cerrara una sola, sus cobros
       saldrían de la suma y lo ya pagado volvería a deberse. */
    corre(`(() => {
        const s = Servicio.getSesiones();
        s.aaa = { id:'aaa', mesa:9, nombre:'', abierta:true, creado:1000, cerrado:null };
        s.zzz = { id:'zzz', mesa:9, nombre:'', abierta:true, creado:1005, cerrado:null };
        localStorage.setItem('srv_sesiones', JSON.stringify(s));
        const c = Servicio.getComandas();
        c.k1 = { id:'k1', sesion:'aaa', mesa:9, tanda:0, creado:2000, estado:'nuevo',
                 items:[{uid:'i1',platoId:'p5',nombre:'Pollo Asado',precio:3.5,cantidad:2,estacion:'asador'}] };
        c.k2 = { id:'k2', sesion:'zzz', mesa:9, tanda:1, creado:2100, estado:'nuevo',
                 items:[{uid:'i2',platoId:'p1',nombre:'Carne Asada',precio:3.5,cantidad:1,estacion:'asador'}] };
        localStorage.setItem('srv_comandas', JSON.stringify(c));
    })()`);
    corre(`Servicio.registrarPago({ mesa: 9, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 1 }] })`);
    anular('k2');
    comprobar('dos sesiones en la mesa: anular lo de una no cierra ninguna suelta',
        corre(`Servicio.sesionesAbiertasDeMesa(9).length`), 2);
    comprobar('y lo cobrado sigue contando',
        [corre(`Servicio.cuentaDe({ mesa: 9 }).cobrado`), corre(`Servicio.cuentaDe({ mesa: 9 }).saldo`)],
        [3.5, 3.5]);
    corre(`Servicio.registrarPago({ mesa: 9, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 1 }] })`);
    comprobar('y al pagar lo que falta se cierran las dos', corre(`Servicio.sesionesAbiertasDeMesa(9).length`), 0);

    /* Lo que se anuló entero no fue una mesa atendida. Importa más ahora:
       anular y volver a mandar abre una cuenta nueva, y la vieja —cerrada
       y vacía— inflaría las "mesas hoy" del panel. */
    comprobar('lo anulado entero no cuenta como mesa atendida',
        corre(`Servicio.sesionesEntre(0, Date.now() + 1000).map(s => s.nombre || 'mesa ' + s.mesa).sort()`),
        ['Luis', 'mesa 5', 'mesa 6', 'mesa 7', 'mesa 9']);

    /* EL PANEL ANULA SIN CONOCER TODAVÍA LA CUENTA. Las comandas le
       llegan en vivo y las mesas cada seis segundos: un pedido recién
       entrado se puede anular antes de saber de quién es. */
    nubeLimpia();
    const M = celular('mesero'), G = celular('gerente');
    const u = M.corre(`Servicio.enviarComanda({ mesa: 0, nombre: 'Uber', items: [${unPollo(1)}] })`);
    await respirar();
    G.corre(`localStorage.setItem('srv_comandas', ${JSON.stringify(JSON.stringify(sacarDeNube('servicio/comandas')))})`);
    G.corre(`Servicio.anularComanda('${u.id}', 'prueba')`);
    await respirar();
    comprobar('el panel anula sin tener la cuenta: todavía no hay qué cerrar',
        sacarDeNube('servicio/sesiones/' + u.sesion).abierta, true);
    await G.corre(`Servicio.traerParaElPanel()`);
    await respirar();
    comprobar('en cuanto le llegan las mesas, la cierra',
        sacarDeNube('servicio/sesiones/' + u.sesion).abierta, false);
}

/* ============================================================
   UN COBRO NO SE ANOTA DOS VECES

   Lo que se va a cobrar se marca en una pantalla, y la pantalla no se
   entera sola de que otro celular cobró lo mismo. Con una mesa no
   pasaba nada: al estar cerrada no se encontraba y el cobro rebotaba.
   Con un pedido para llevar sí: se busca por su identificador, aparece
   igual esté cobrado o no, y se le anotaba otro cobro encima — con la
   pantalla diciendo "Pedido cobrado".
   ============================================================ */

async function probarCobroQueNoSeRepite() {
    console.log('\n--- Un cobro no se anota dos veces ---');
    nubeLimpia();
    const { corre } = celular('mesero');

    const c = corre(`Servicio.enviarComanda({ mesa: 0, nombre: 'Ana', items: [${unPollo(2)}] })`);
    const todo = corre(`Servicio.cuentaDe({ sesion: '${c.sesion}' }).items
        .map(l => ({ platoId: l.platoId, precio: l.precio, cantidad: l.pendiente }))`);
    const pagar = lineas => corre(`Servicio.registrarPago({ sesion: '${c.sesion}', forma: 'efectivo',
        lineas: ${JSON.stringify(lineas)} })`);

    comprobar('el primer cobro entra', !!pagar(todo), true);
    comprobar('y cierra el pedido', corre(`Servicio.llevarAbiertos().length`), 0);
    comprobar('el mismo cobro otra vez NO entra: esa cuenta ya está cerrada', pagar(todo), null);
    comprobar('queda un solo pago', corre(`Object.keys(Servicio.getPagos()).length`), 1);

    // Y en una cuenta abierta, solo entra lo que de verdad falta
    corre(`Servicio.enviarComanda({ mesa: 3, items: [${unPollo(2)}] })`);
    const pollo = n => [{ platoId: 'p5', precio: 3.5, cantidad: n }];
    const enMesa = lineas => corre(`Servicio.registrarPago({ mesa: 3, forma: 'efectivo',
        lineas: ${JSON.stringify(lineas)} })`);

    comprobar('se cobra un pollo de dos', !!enMesa(pollo(1)), true);
    comprobar('cobrar DOS cuando ya solo falta uno no entra', enMesa(pollo(2)), null);
    comprobar('ni algo que no está en la cuenta',
        enMesa([{ platoId: 'p1', precio: 3.5, cantidad: 1 }]), null);
    comprobar('ni una lista vacía', enMesa([]), null);
    comprobar('la mesa sigue debiendo su pollo', corre(`Servicio.cuentaDe({ mesa: 3 }).saldo`), 3.5);
    comprobar('y el que falta sí entra, y la cierra',
        [!!enMesa(pollo(1)), corre(`Servicio.sesionDeMesa(3)`)], [true, null]);
    comprobar('fiar algo ya cobrado tampoco entra',
        corre(`Servicio.fiar({ mesa: 3, nombre: 'Don Luis', lineas: ${JSON.stringify(pollo(1))} })`), null);
    comprobar('y no deja ninguna deuda apuntada', corre(`Servicio.fiadosPendientes().length`), 0);

    /* EN LA PANTALLA. El mesero tiene el pedido de Ana abierto en
       "Cobrar", con todo marcado, y otro celular la cobra. */
    const { nodo, corre: p } = pantallaComanda();
    p(`verLlevarNuevo(); nombreLlevar = 'Ana'; agregarAlBorrador(Store.findPlato('p5'), 1)`);
    todasDe(p, 'frejol');
    await p.esperando('enviar()');
    p(`verCobrar(ref())`);
    p(`Servicio.cuentaDe(refCobrando).items.forEach(l => seleccion.set(l.platoId + '|' + l.precio, l.pendiente))`);

    // lo que hace el otro celular, visto desde este: llega el cobro y la cuenta cerrada
    p(`Servicio.registrarPago({ sesion: refCobrando.sesion, forma: 'efectivo',
        lineas: Servicio.cuentaDe(refCobrando).items
            .map(l => ({ platoId: l.platoId, precio: l.precio, cantidad: l.pendiente })) })`);

    p(`cobrar('efectivo')`);
    comprobar('con la selección vieja, tocar Efectivo no anota otro cobro',
        p(`Object.keys(Servicio.getPagos()).length`), 1);
    comprobar('y lo dice, en vez de "cobrado"',
        /ya estaba cobrada/.test(nodo('toast').textContent), true);
    comprobar('la selección vieja se tira', p(`seleccion.size`), 0);
    comprobar('y vuelve a las mesas', nodo('vista-mesas').hidden, false);
}

/* ============================================================
   UNA LECTURA ATRASADA NO DESHACE LO RECIÉN COBRADO

   Lo que se veía al pagar en efectivo: la mesa quedaba libre y, un
   momento después, volvía a salir ocupada con $0.00 — o con todo por
   cobrar otra vez. A los seis segundos se arreglaba sola.

   Las mesas y los cobros se preguntan cada seis segundos. Lo que
   contesta la nube es una foto de cuando se preguntó, y a esa foto se
   le creía aunque este celular hubiera cobrado después: lo que ya había
   salido no estaba en la cola que lo protegía, y lo que seguía en la
   cola solo estaba protegido si la nube no lo conocía.
   ============================================================ */

async function probarLecturaQueLlegaTarde() {
    console.log('\n--- Una lectura atrasada no deshace lo recién cobrado ---');
    nubeLimpia();
    const A = celular('mesero');
    const { corre } = A;
    const sesionDe = mesa => Object.values(sacarDeNube('servicio/sesiones') || {}).find(s => s.mesa === mesa);
    const ronda = async () => { corre(`Servicio.iniciar(() => {})`); await respirar(); };

    corre(`Servicio.enviarComanda({ mesa: 7, items: [${unPollo(2)}] })`);
    await respirar();

    /* Sale la ronda: la nube toma la foto AHORA, con la mesa abierta y
       sin cobros, pero la respuesta tarda en llegar. */
    const leerDeVerdad = A.ctx.Sync.leer;
    let soltar;
    const puerta = new Promise(r => { soltar = r; });
    A.ctx.Sync.leer = async rama => { const foto = await leerDeVerdad(rama); await puerta; return foto; };
    await ronda();

    corre(`Servicio.registrarPago({ mesa: 7, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 2 }] })`);
    await respirar();
    comprobar('el cobro y el cierre ya están en la nube',
        [Object.keys(sacarDeNube('servicio/pagos') || {}).length, sesionDe(7).abierta], [1, false]);
    comprobar('y nada espera en la cola', corre(`Servicio.pendientes()`), 0);

    soltar();                                   // ahora sí llega la foto vieja
    A.ctx.Sync.leer = leerDeVerdad;
    await respirar();
    comprobar('la respuesta vieja NO reabre la mesa', corre(`Servicio.sesionDeMesa(7)`), null);
    comprobar('ni se lleva el cobro de este celular', corre(`Object.keys(Servicio.getPagos()).length`), 1);

    /* Y el caso más corriente: el cierre todavía no ha salido —la red va
       lenta— y llega una ronda. La nube aún tiene la mesa abierta. */
    corre(`Servicio.enviarComanda({ mesa: 8, items: [${unPollo(1)}] })`);
    await respirar();
    const enviarDeVerdad = A.ctx.Sync.enviar;
    A.ctx.Sync.enviar = async () => ({ ok: false, status: 0 });     // lo que se manda no llega
    corre(`Servicio.registrarPago({ mesa: 8, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 1 }] })`);
    await respirar();
    await ronda();                                                   // pero lo que se pregunta sí
    comprobar('con el cierre aún en la cola, la ronda no devuelve la mesa a ocupada',
        corre(`Servicio.sesionDeMesa(8)`), null);
    comprobar('y el cobro tampoco se pierde', corre(`Servicio.cuentaDe({ sesion: '${sesionDe(8).id}' }).saldo`), 0);

    A.ctx.Sync.enviar = enviarDeVerdad;
    corre(`Servicio.vaciarCola()`);
    await respirar();
    comprobar('y cuando sale, queda cerrada en la nube', sesionDe(8).abierta, false);

    /* LA OTRA MITAD: esto no puede volver sordo al celular. Lo que
       cambia OTRO se sigue obedeciendo, y pasado el momento la nube
       vuelve a mandar también en lo que este celular escribió. */
    ponerEnNube('servicio/sesiones/otra',
        { id: 'otra', mesa: 2, nombre: '', abierta: true, creado: Date.now() });
    await ronda();
    comprobar('una mesa que abrió otro celular aparece', corre(`!!Servicio.sesionDeMesa(2)`), true);
    ponerEnNube('servicio/sesiones/otra/abierta', false);
    await ronda();
    comprobar('y cuando otro la cierra, se cierra aquí', corre(`Servicio.sesionDeMesa(2)`), null);

    ponerEnNube('servicio/sesiones/' + sesionDe(7).id + '/abierta', true);
    await ronda();
    comprobar('pasado el momento, la nube vuelve a mandar en lo que este celular escribió',
        corre(`!!Servicio.sesionDeMesa(7)`), true);

    // Y el vaciado del gerente se sigue obedeciendo entero
    nube.datos.servicio = {};
    nube.vacio = true;
    await ronda();
    nube.vacio = false;
    comprobar('si el gerente vacía el servicio, las mesas se van igual',
        corre(`Object.keys(Servicio.getSesiones()).length`), 0);
}

/* ============================================================
   LA COLA NO SE MANDA POR DUPLICADO NI PIERDE NADA

   Una vuelta de la cola se daba por colgada a los 40 segundos de haber
   EMPEZADO, no de su último envío. Con una cola larga y la red lenta
   —lo que se junta tras un rato sin señal— arrancaba una segunda
   vuelta encima de la primera, y cada una quitaba "lo primero de la
   cola" al terminar: una quitaba lo que la otra aún no había mandado.
   Ese pedido no llegaba nunca y no quedaba rastro de él.
   ============================================================ */

async function probarColaLarga() {
    console.log('\n--- Una cola larga no se manda dos veces ni pierde nada ---');
    nubeLimpia();

    // Un reloj que la prueba mueve a mano
    let ahora = Date.now();
    class Reloj extends Date {
        constructor(...a) { super(...(a.length ? a : [ahora])); }
        static now() { return ahora; }
    }
    const A = celular('gerente', { Date: Reloj });
    const { corre } = A;

    nube.caida = true;
    for (let m = 1; m <= 4; m++) {
        corre(`Servicio.enviarComanda({ mesa: ${m}, items: [${unaCola(1)}] })`);
        ahora += 5;
    }
    await respirar();
    comprobar('cuatro mesas anotadas sin señal: ocho envíos esperando', corre(`Servicio.pendientes()`), 8);
    nube.caida = false;

    /* Cada envío llega a la nube pero su respuesta tarda: se retiene
       hasta soltarla, y entre una y otra pasan 15 segundos de reloj. */
    const enviarDeVerdad = A.ctx.Sync.enviar;
    let enElAire = [];
    A.ctx.Sync.enviar = async (...a) => {
        const r = await enviarDeVerdad(...a);
        await new Promise(res => enElAire.push(res));
        return r;
    };
    const soltar = async () => { const s = enElAire; enElAire = []; s.forEach(f => f()); await respirar(); };

    corre(`Servicio.vaciarCola()`);
    await respirar();
    for (let i = 0; i < 3; i++) { ahora += 15000; await soltar(); }

    // Van 45 segundos y salta el reloj que revisa la cola
    corre(`Servicio.vaciarCola()`);
    await respirar();
    comprobar('una vuelta que sigue avanzando no se da por colgada', enElAire.length, 1);

    // Un envío que de verdad lleva 40 segundos colgado sí se releva…
    ahora += 41000;
    corre(`Servicio.vaciarCola()`);
    await respirar();
    comprobar('un envío colgado 40 segundos sí se releva', enElAire.length, 2);

    // …y la vuelta vieja, cuando por fin le contestan, no toca la cola
    A.ctx.Sync.enviar = enviarDeVerdad;
    await soltar();
    for (let i = 0; i < 6; i++) { corre(`Servicio.vaciarCola()`); await respirar(); }

    comprobar('llegan las cuatro comandas', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 4);
    comprobar('y las cuatro mesas', Object.keys(sacarDeNube('servicio/sesiones') || {}).length, 4);
    comprobar('sin nada pendiente ni apartado',
        [corre(`Servicio.pendientes()`), corre(`Servicio.apartadas()`)], [0, 0]);
}

/* ============================================================
   LA COMANDA LLEGÓ, PERO LA RESPUESTA SE PERDIÓ

   Las reglas dejan al mesero CREAR una comanda, no reescribirla. Si el
   pedido llega a la nube y la respuesta se pierde por el camino, la
   cola lo vuelve a mandar y ese segundo envío rebota: ya existe. Se
   apartaba con el aviso de "la nube rechaza — la cocina nunca lo vio y
   hay que volver a anotarlo", de un pedido que la cocina tenía delante.
   Quien le hiciera caso lo mandaba dos veces.
   ============================================================ */

async function probarLaComandaQueSiLlego() {
    console.log('\n--- La comanda llegó, pero la respuesta se perdió ---');
    nubeLimpia();

    // La regla de verdad: crear sí, reescribir no
    nube.prohibido = (rama, valor, metodo) =>
        metodo !== 'PATCH' && /^servicio\/comandas\/[^/]+$/.test(rama) && !!sacarDeNube(rama);

    const A = celular('mesero');
    const enviarDeVerdad = A.ctx.Sync.enviar;
    let perdidas = 0;
    A.ctx.Sync.enviar = async (rama, valor, metodo) => {
        const r = await enviarDeVerdad(rama, valor, metodo);
        // Llega a la nube, pero al celular no le vuelve la respuesta
        if (r.ok && rama.indexOf('servicio/comandas/') === 0 && perdidas++ === 0) return { ok: false, status: 0 };
        return r;
    };

    const c = A.corre(`Servicio.enviarComanda({ mesa: 2, items: [${unPollo(1)}] })`);
    await respirar();
    comprobar('la comanda está en la nube', !!sacarDeNube('servicio/comandas/' + c.id), true);
    comprobar('pero este celular cree que no salió', A.corre(`Servicio.pendientes()`), 1);

    A.corre(`Servicio.vaciarCola()`);          // el reintento rebota: ya existe
    await respirar();
    comprobar('el reintento no la deja pendiente', A.corre(`Servicio.pendientes()`), 0);
    comprobar('ni la aparta como rechazada: sí había llegado', A.corre(`Servicio.apartadas()`), 0);

    // Lo que la nube rechaza y de verdad NO tiene, se sigue apartando
    nube.prohibido = rama => rama.indexOf('servicio/comandas/veneno') === 0;
    A.corre(`localStorage.setItem('srv_cola', JSON.stringify([
        { rama:'servicio/comandas/veneno', valor:{ id:'veneno', creado: 1 }, metodo:'PUT', intentos:0 } ]))`);
    A.corre(`Servicio.vaciarCola()`);
    await respirar();
    comprobar('lo rechazado que no está en la nube se sigue apartando', A.corre(`Servicio.apartadas()`), 1);
    nube.prohibido = null;
}

/* ============================================================
   LO QUE SE AGREGA VA A LA CUENTA QUE ESTÁ EN PANTALLA

   Lo que se escribe en "nombre del pedido" se quedaba con lo último
   tecleado y se usaba también al agregar a un pedido que ya existía:
   se anotaba el de Carlos, luego el de Uber, se volvía al de Carlos a
   sumarle una cola — y la cola salía a nombre de Uber, en su cuenta.
   ============================================================ */

async function probarACualCuentaVa() {
    console.log('\n--- Lo que se agrega va a la cuenta que está abierta en pantalla ---');
    const { nodo, corre } = pantallaComanda();

    const llevarNuevo = async (nombre, plato) => {
        corre(`verLlevarNuevo()`);
        corre(`nombreLlevar = '${nombre}'; pintarPie(); agregarAlBorrador(Store.findPlato('${plato}'), 1)`);
        todasDe(corre, 'frejol');
        await corre.esperando('enviar()');
        const sesion = corre(`refActual.sesion`);
        corre(`verMesas()`);
        return sesion;
    };
    const abiertos = () => corre(`Servicio.llevarAbiertos().map(s => s.nombre)`);

    const carlos = await llevarNuevo('Carlos', 'p5');
    const uber   = await llevarNuevo('Uber', 'p1');
    comprobar('cada nombre con su cuenta', carlos !== uber, true);

    // Se vuelve al de Carlos a sumarle una cola
    corre(`verLlevar('${carlos}'); agregarAlBorrador(Store.findPlato('b3'), 1)`);
    await corre.esperando('enviar()');
    const laCola = corre(`Object.values(Servicio.getComandas()).find(c => c.items.some(i => i.platoId === 'b3'))`);
    comprobar('la cola va a la cuenta de Carlos, no a la del último nombre tecleado',
        [laCola.sesion === carlos, laCola.nombre], [true, 'Carlos']);
    comprobar('la de Uber no engorda', corre(`Servicio.cuentaDe({ sesion: '${uber}' }).total`), 3.75);
    corre(`verMesas()`);

    /* El campo también hay que vaciarlo: se limpiaba lo que la pantalla
       recordaba, pero no lo que se veía escrito, y lo que se tecleara se
       pegaba detrás. El pedido de Luis salía a nombre de "UberLuis". */
    nodo('nombre-llevar').value = 'Uber';
    corre(`verLlevarNuevo()`);
    comprobar('al empezar otro pedido para llevar el campo sale vacío', nodo('nombre-llevar').value, '');
    corre(`verMesas()`);

    // Anular lo único que tenía y volver a anotarlo, sin salir de la cuenta
    corre(`verLlevar('${uber}')`);
    const deUber = corre(`Servicio.tandasDe({ sesion: '${uber}' })[0].id`);
    corre(`Servicio.anularComanda('${deUber}', '')`);
    comprobar('anulado lo de Uber, sale de la lista', abiertos(), ['Carlos']);

    corre(`agregarAlBorrador(Store.findPlato('p2'), 1)`);          // era chuleta
    todasDe(corre, 'frejol');
    await corre.esperando('enviar()');
    const nueva = corre(`Object.values(Servicio.getComandas()).find(c => c.estado === 'nuevo' && c.nombre === 'Uber')`);
    comprobar('lo nuevo abre otra cuenta al mismo nombre: no cuelga de la cerrada',
        [!!nueva, !!nueva && nueva.sesion !== uber], [true, true]);
    comprobar('la pantalla sigue a la cuenta nueva', corre(`refActual.sesion`), nueva.sesion);
    comprobar('y Uber vuelve a salir, una sola vez', abiertos(), ['Carlos', 'Uber']);

    /* CORREGIR ALGO QUE YA SE CERRÓ. Mientras el mesero corregía la
       tanda, otro celular cobró la mesa: guardar encima sería meterle
       platos a una cuenta cerrada, que no se cobrarían nunca. */
    corre(`verMesas(); verMesa(4); agregarAlBorrador(Store.findPlato('b3'), 1)`);
    await corre.esperando('enviar()');
    const t4 = corre(`Servicio.tandasDe({ mesa: 4 })[0].id`);
    corre(`abrirEdicion('${t4}'); agregarAlBorrador(Store.findPlato('b3'), 1)`);
    corre(`Servicio.registrarPago({ mesa: 4, forma: 'efectivo',
        lineas: [{ platoId: 'b3', precio: 0.5, cantidad: 1 }] })`);
    await corre.esperando('enviar()');
    comprobar('guardar la corrección ya no toca la tanda cobrada',
        corre(`Servicio.getComandas()['${t4}'].items[0].cantidad`), 1);
    comprobar('y dice por qué', /ya no se puede tocar/.test(nodo('toast').textContent), true);
    comprobar('la mesa sigue libre', corre(`Servicio.sesionDeMesa(4)`), null);
}

/* ============================================================
   UN PEDIDO NO SALE DOS VECES

   Con stock puesto, Enviar le pregunta antes a la nube si queda de
   todo, y espera. Mientras espera el borrador sigue lleno. El botón se
   apaga, pero a enviar también se llega con el Enter del nombre.
   ============================================================ */

async function probarUnSoloEnvio() {
    console.log('\n--- Un pedido no sale dos veces por enviar dos veces ---');
    const { corre } = pantallaComanda();

    corre(`localStorage.setItem('menu_stock', JSON.stringify({ b3: { hay: 50, puesto: Date.now() - 1000 } }))`);
    // La pregunta a la nube se queda en el aire hasta que la prueba la suelta
    corre(`var soltarLectura; var enElAire = new Promise(r => { soltarLectura = () => r(undefined); });
           Sync.leer = () => enElAire;`);

    corre(`verMesa(1); agregarAlBorrador(Store.findPlato('b3'), 2)`);
    corre(`enviar()`);          // el toque en Enviar
    corre(`enviar()`);          // y otro envío, con la pregunta todavía sin contestar
    corre(`soltarLectura()`);
    await respirar();

    comprobar('sale una sola comanda', corre(`Object.keys(Servicio.getComandas()).length`), 1);
    comprobar('y se puede seguir enviando después', corre(`enviando`), false);
}

/* ============================================================
   UN PEDIDO ANULADO NO DEJA SU AVISO SONANDO

   El aviso de pedido nuevo se queda pendiente hasta que de verdad
   suena. Si el pedido se anula antes —la pantalla todavía sin tocar—
   seguía en esa lista para siempre: el borde latiendo y el cartel
   diciendo "1 pedido nuevo" con el tablero vacío.
   ============================================================ */

async function probarAvisoDeUnPedidoAnulado() {
    console.log('\n--- Un pedido anulado no deja su aviso sonando ---');
    const p = pantallaEstacion('cocina');
    const { corre } = p;

    corre(`localStorage.setItem('srv_comandas', JSON.stringify({ n1: {
        id: 'n1', sesion: 's', mesa: 3, creado: 1, estado: 'nuevo',
        items: [{ uid: 'u1', platoId: 'p5', nombre: 'Pollo Asado', cantidad: 1, precio: 3.5,
                  estacion: 'asador', sin: [] }] } }))`);

    p.dejarSonar(false);                        // nadie ha tocado la pantalla todavía
    await corre('revisarNovedades()');
    comprobar('el pedido espera su aviso, y la pantalla lo dice',
        [corre('porAvisar.size'), p.cuerpo.clases.has('hay-nuevo')], [1, true]);

    corre(`Servicio.anularComanda('n1', '')`);  // lo anulan antes de que suene
    await corre('revisarNovedades()');
    comprobar('anulado, ya no hay nada que anunciar', corre('porAvisar.size'), 0);
    comprobar('la pantalla deja de latir', p.cuerpo.clases.has('hay-nuevo'), false);
    comprobar('y el cartel no anuncia un pedido que ya no existe',
        /pedido nuevo/.test(p.nodo('sin-sonido').innerHTML), false);

    p.dejarSonar(true);
    await corre('desbloquear()');
    comprobar('al tocar la pantalla no suena la alarma de un pedido anulado', p.sonadas(), 0);
}

/* ============================================================
   LA CUENTA QUE SE CIERRA MIENTRAS OTRO LE SIGUE PIDIENDO

   Dos celulares, la misma mesa, los mismos segundos: uno la cobra
   entera y el otro, que todavía no se ha enterado, le agrega una cola.
   La cola llegaba a la cocina colgada de una cuenta ya cerrada: no
   salía en las mesas, no estaba en ninguna cuenta y no la cobraba nadie.
   ============================================================ */

async function probarLaCuentaQueSiguioPidiendo() {
    console.log('\n--- Se cobra una mesa y otro celular, sin saberlo, le agrega algo ---');
    nubeLimpia();
    const A = celular('mesero'), B = celular('parrilla');

    A.corre(`Servicio.iniciar(() => {})`);
    await respirar();
    const c = A.corre(`Servicio.enviarComanda({ mesa: 3, items: [${unPollo(2)}] })`);
    await respirar();

    // El asador ya conoce la mesa y su tanda
    B.corre(`Servicio.iniciar(() => {})`);
    B.eco('/', sacarDeNube('servicio/comandas'), false);
    await respirar();
    comprobar('el asador ve la mesa 3 abierta', B.corre(`!!Servicio.sesionDeMesa(3)`), true);

    // El mesero cobra todo; el asador todavía no se ha enterado y manda una cola
    A.corre(`Servicio.registrarPago({ mesa: 3, forma: 'efectivo',
        lineas: [{ platoId: 'p5', precio: 3.5, cantidad: 2 }] })`);
    comprobar('para el que cobró, la mesa queda libre', A.corre(`Servicio.sesionDeMesa(3)`), null);
    const laCola = B.corre(`Servicio.enviarComanda({ mesa: 3, items: [${unaCola(1)}] })`);
    comprobar('la cola del asador cae en la cuenta que él todavía ve abierta', laCola.sesion, c.sesion);
    await respirar();

    // Al mesero le llega la cola por el canal en vivo
    A.propio.enviado.length = 0;
    A.eco('/' + laCola.id, laCola, false);
    await respirar();
    comprobar('la mesa se vuelve a abrir en el celular que la cobró', A.corre(`!!Servicio.sesionDeMesa(3)`), true);
    comprobar('debiendo solo la cola: lo cobrado sigue cobrado',
        [A.corre(`Servicio.cuentaDe({ mesa: 3 }).saldo`), A.corre(`Servicio.cuentaDe({ mesa: 3 }).cobrado`)],
        [0.5, 7]);
    comprobar('y lo manda a la nube, para que lo vean todos',
        A.propio.enviado.map(e => [e.rama, e.valor.abierta]), [['servicio/sesiones/' + c.sesion, true]]);

    // Cobrada la cola se cierra otra vez, y lo que NO es una tanda nueva no la reabre
    A.corre(`Servicio.registrarPago({ mesa: 3, forma: 'efectivo',
        lineas: [{ platoId: 'b3', precio: 0.5, cantidad: 1 }] })`);
    A.eco('/' + c.id + '/estado', 'entregado', false);        // la cocina entrega lo ya cobrado
    A.eco('/' + c.id, { sacado: true }, true);                // el asador lo saca
    await respirar();
    comprobar('que la cocina entregue o el asador saque lo ya cobrado no reabre la mesa',
        A.corre(`Servicio.sesionDeMesa(3)`), null);

    // Y una tanda que llega ANULADA tampoco
    const otra = Object.assign({}, laCola, { id: 'tarde', estado: 'anulado' });
    A.eco('/tarde', otra, false);
    await respirar();
    comprobar('ni una tanda que llega ya anulada', A.corre(`Servicio.sesionDeMesa(3)`), null);
}

/* ============================================================
   EL PEDIDO DEL COMENSAL, CON SU CÓDIGO QR

   El agujero: quien guardó la dirección del menú podía mandar pedidos
   desde su casa a la bandeja del mesero, y escoger la mesa. Ahora el
   pedido no le llega solo a nadie: se guarda bajo un código al azar, el
   comensal lo enseña como QR y el mesero lo abre al escanearlo.

   Lo que aquí se imita con `nube.prohibido` es lo que deciden las
   reglas en el servidor: crear solo si no existe, y aceptar o rechazar
   solo lo que sigue pendiente.
   ============================================================ */

/** Las reglas del pedido con QR, imitadas: lo pendiente se resuelve una vez. */
function reglasDelQR(rama, valor, metodo) {
    const m = String(rama).match(/^pedidosqr\/([^/]+)$/);
    if (!m) return false;
    const ya = sacarDeNube(rama);
    if (metodo === 'PATCH' && !valor.items) return !ya || ya.estado !== 'pendiente' ||
        (valor.estado === 'aceptado' && Date.now() - ya.creado > 30 * 60 * 1000);
    return !!ya;                                   // crear: solo si todavía no existe
}

async function probarPedidoConQR() {
    console.log('\n--- El pedido del comensal llega por su código QR ---');
    nubeLimpia();
    nube.prohibido = reglasDelQR;
    const A = celular('mesero'), B = celular('parrilla'), C = celular('mesero');

    const pide = (datos) => C.corre(`Servicio.crearPedidoQR(${JSON.stringify(Object.assign({
        tipo: 'mesa', mesa: 7, nota: 'sin cebolla',
        items: [{ id: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] }, datos))})`);

    const r = await pide({});
    comprobar('el comensal manda su pedido y recibe un código', r.ok, true);
    comprobar('el código no se puede adivinar: 128 bits al azar', /^[A-Za-z0-9_-]{22}$/.test(r.codigo), true);
    const guardado = sacarDeNube('pedidosqr/' + r.codigo);
    comprobar('queda pendiente, con la hora del servidor',
        [guardado.estado, typeof guardado.creado, guardado.mesa], ['pendiente', 'number', 7]);

    A.corre(`Servicio.iniciar(() => {})`);
    await respirar();
    comprobar('NO le aparece solo al mesero: la bandeja sigue vacía', A.corre(`Servicio.getEntrantes().length`), 0);
    comprobar('y a la cocina no le llega nada', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 0);

    // Escanear
    comprobar('un código que no es de este sistema se dice',
        (await A.corre(`Servicio.abrirPedidoQR('hola')`)).motivo, 'invalido');
    comprobar('uno bien escrito que no existe, también',
        (await A.corre(`Servicio.abrirPedidoQR('${'A'.repeat(22)}')`)).motivo, 'no-existe');
    const abierto = await A.corre(`Servicio.abrirPedidoQR('${r.codigo}')`);
    comprobar('al escanearlo, el mesero ve el pedido', [abierto.ok, abierto.pedido.items.length, abierto.pedido.nota],
        [true, 1, 'sin cebolla']);

    /* LA MESA LA PONE EL MESERO. El comensal marcó la 7; el mesero, que
       está delante, ve que es la 3. */
    const platos = [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }];
    const acepto = await A.corre(`Servicio.aceptarPedidoQR('${r.codigo}', { mesa: 3, platos: ${JSON.stringify(platos)}, nota: 'sin cebolla' })`);
    comprobar('aceptado, sale a la cocina como una tanda más', [acepto.ok, acepto.comanda.mesa, acepto.comanda.origen],
        [true, 3, 'cliente']);
    comprobar('en la mesa que dijo el mesero, no la del celular', A.corre(`!!Servicio.sesionDeMesa(3) && !Servicio.sesionDeMesa(7)`), true);
    await respirar();

    // Dos celulares, el mismo código: gana uno
    const otra = await B.corre(`Servicio.aceptarPedidoQR('${r.codigo}', { mesa: 3, platos: ${JSON.stringify(platos)} })`);
    comprobar('un segundo escaneo no lo acepta otra vez', [otra.ok, otra.motivo], [false, 'aceptado']);
    comprobar('a la cocina le llega UNA comanda', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 1);
    comprobar('y abrirlo otra vez dice que ya se aceptó',
        (await B.corre(`Servicio.abrirPedidoQR('${r.codigo}')`)).motivo, 'aceptado');
    comprobar('el comensal ve que se aceptó', await C.corre(`Servicio.estadoPedidoQR('${r.codigo}')`), 'aceptado');

    // Rechazar
    const r2 = await pide({ mesa: 4 });
    comprobar('rechazar lo deja rechazado', (await A.corre(`Servicio.rechazarPedidoQR('${r2.codigo}')`)).ok, true);
    const tarde = await B.corre(`Servicio.aceptarPedidoQR('${r2.codigo}', { mesa: 4, platos: ${JSON.stringify(platos)} })`);
    comprobar('lo rechazado ya no se puede aceptar', tarde.motivo, 'rechazado');
    comprobar('y no llega a la cocina', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 1);
    comprobar('el comensal ve que no se aceptó', await C.corre(`Servicio.estadoPedidoQR('${r2.codigo}')`), 'rechazado');

    // Vencido
    const r3 = await pide({ mesa: 5 });
    ponerEnNube(`pedidosqr/${r3.codigo}/creado`, Date.now() - 31 * 60 * 1000);
    comprobar('a la media hora el código vence', (await A.corre(`Servicio.abrirPedidoQR('${r3.codigo}')`)).motivo, 'vencido');
    comprobar('y el comensal lo sabe', await C.corre(`Servicio.estadoPedidoQR('${r3.codigo}')`), 'vencido');
    comprobar('aceptarlo igual no entra',
        (await A.corre(`Servicio.aceptarPedidoQR('${r3.codigo}', { mesa: 5, platos: ${JSON.stringify(platos)} })`)).ok, false);

    // Para llevar
    const r4 = await pide({ tipo: 'llevar', nombre: 'Ana', mesa: 9 });
    comprobar('para llevar guarda el nombre y ninguna mesa',
        [sacarDeNube('pedidosqr/' + r4.codigo).nombre, sacarDeNube('pedidosqr/' + r4.codigo).mesa], ['Ana', 0]);
    const llevar = await A.corre(`Servicio.aceptarPedidoQR('${r4.codigo}', { mesa: 0, nombre: 'Ana',
        platos: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, llevar: true }] })`);
    comprobar('aceptado, es su cuenta para llevar con su tarrina',
        [llevar.comanda.mesa, llevar.comanda.nombre, llevar.comanda.items.some(i => i.platoId === 't1')], [0, 'Ana', true]);
    comprobar('sin nombre no se acepta un para llevar',
        (await A.corre(`Servicio.aceptarPedidoQR('${r4.codigo}', { mesa: 0, nombre: ' ', platos: [] })`)).motivo, 'sin-nombre');

    /* LA RESPUESTA SE PIERDE. El "aceptado" llegó a la nube pero el
       celular no lo supo: se reconoce por su marca y no se duplica. */
    const r5 = await pide({ mesa: 6 });
    const enviarDeVerdad = A.ctx.Sync.enviar;
    A.ctx.Sync.enviar = async (...a) => { await enviarDeVerdad(...a); return { ok: false, status: 0 }; };
    const sinRespuesta = await A.corre(`Servicio.aceptarPedidoQR('${r5.codigo}', { mesa: 6, platos: ${JSON.stringify(platos)} })`);
    comprobar('si llegó pero no se supo, se reconoce como propio', sinRespuesta.ok, true);
    A.ctx.Sync.enviar = async () => ({ ok: false, status: 0 });
    const r6 = await pide({ mesa: 8 });
    const sinRed = await A.corre(`Servicio.aceptarPedidoQR('${r6.codigo}', { mesa: 8, platos: ${JSON.stringify(platos)} })`);
    comprobar('sin red NO se da por aceptado: no sale ninguna comanda', [sinRed.ok, sinRed.motivo], [false, 'sin-red']);
    A.ctx.Sync.enviar = enviarDeVerdad;
    comprobar('el pedido sigue pendiente para volver a tocar', sacarDeNube('pedidosqr/' + r6.codigo).estado, 'pendiente');

    // Mandar dos veces el mismo pedido (se cortó la red a mitad) no crea dos
    const d1 = await pide({ codigo: 'X'.repeat(22), mesa: 2 });
    const d2 = await pide({ codigo: 'X'.repeat(22), mesa: 2 });
    comprobar('reintentar con el mismo código no crea otro', [d1.ok, d2.ok, d2.codigo], [true, true, 'X'.repeat(22)]);
    nube.prohibido = null;

    // Vaciar el servicio se lleva lo pendiente
    const fuente = String(A.corre(`Servicio.vaciarTodo.toString()`));
    comprobar('vaciar el servicio borra los pedidos con QR y los de domicilio',
        /'pedidosqr'/.test(fuente) && /'domicilio\/pedidos'/.test(fuente), true);
}

/* ============================================================
   A DOMICILIO, POR EL ENLACE DEL GERENTE
   ============================================================ */

/** Las reglas del enlace, imitadas: cupo, vigencia, apagado y espera entre pedidos. */
function reglasDelDomicilio(rama, valor, metodo) {
    const u = String(rama).match(/^domicilio\/enlaces\/([^/]+)\/usados$/);
    if (u) {
        const e = sacarDeNube('domicilio/enlaces/' + u[1]);
        if (!e) return true;
        return !(valor === (e.usados || 0) + 1 && valor <= e.limite && e.activo === true && e.expira > Date.now() &&
                 (!e.ultimo || e.ultimo < Date.now() - 20000));
    }
    if (/^domicilio\/pedidos\/[^/]+\/[^/]+$/.test(rama)) {
        const ya = sacarDeNube(rama);
        if (metodo === 'PATCH' && !valor.items) return !ya || ya.estado !== 'pendiente';
        return !!ya;                               // crear: solo si todavía no existe
    }
    return false;
}

async function probarDomicilio() {
    console.log('\n--- A domicilio, por el enlace del gerente ---');
    nubeLimpia();
    const G = celular('gerente'), M = celular('mesero'), cliente = celular('mesero');

    const r = await G.corre(`Servicio.crearEnlace({ para: 'Don Luis', horas: 3, limite: 2 })`);
    comprobar('el gerente crea el enlace', r.ok, true);
    const t = r.token;
    comprobar('con un código que no se puede adivinar', /^[A-Za-z0-9_-]{22}$/.test(t), true);
    const e = sacarDeNube('domicilio/enlaces/' + t);
    comprobar('vence, tiene cupo y está activo', [e.limite, e.usados, e.activo, e.expira > Date.now()], [2, 0, true, true]);
    comprobar('a quién se lo mandó va aparte, donde el cliente no lo lee',
        [sacarDeNube('domicilio/notas/' + t).para, 'para' in e], ['Don Luis', false]);

    nube.prohibido = (rama, valor, metodo) => reglasDelDomicilio(rama, valor, metodo) || reglasDelQR(rama, valor, metodo);

    const pedido = (id, extra) => cliente.corre(`Servicio.enviarDomicilio(${JSON.stringify(Object.assign({
        enlace: t, id, nombre: 'Luis', telefono: '0991234567',
        maps: 'https://maps.app.goo.gl/abc', direccion: { calle: 'Av. Sucre y Bolívar', sector: 'La Florida' },
        referencia: 'Casa verde', items: [{ id: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }] }, extra))})`);

    comprobar('el cliente ve que su enlace sirve', (await cliente.corre(`Servicio.leerEnlace('${t}')`)).estado, 'ok');
    const p1 = await pedido('pedido-uno-abcdef');
    comprobar('manda su pedido con Maps y dirección', p1.ok, true);
    const guardado = sacarDeNube(`domicilio/pedidos/${t}/pedido-uno-abcdef`);
    comprobar('queda pendiente, con su dirección y su teléfono',
        [guardado.estado, guardado.maps, guardado.direccion.calle, guardado.telefono],
        ['pendiente', 'https://maps.app.goo.gl/abc', 'Av. Sucre y Bolívar', '0991234567']);
    comprobar('y cuenta en el cupo', sacarDeNube('domicilio/enlaces/' + t).usados, 1);
    comprobar('no va a la cocina sin que lo acepten', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 0);

    comprobar('reintentar el mismo pedido no gasta cupo ni lo duplica',
        [(await pedido('pedido-uno-abcdef')).ok, sacarDeNube('domicilio/enlaces/' + t).usados], [true, 1]);
    comprobar('otro pedido enseguida tiene que esperar', (await pedido('pedido-dos-abcdef')).motivo, 'espera');

    ponerEnNube(`domicilio/enlaces/${t}/ultimo`, Date.now() - 60000);
    comprobar('pasado el rato, el segundo entra (solo con dirección escrita)',
        (await pedido('pedido-dos-abcdef', { maps: '' })).ok, true);
    ponerEnNube(`domicilio/enlaces/${t}/ultimo`, Date.now() - 60000);
    comprobar('el tercero no: el enlace admitía dos', (await pedido('pedido-tres-abcde')).motivo, 'agotado');
    comprobar('y el cupo no pasa de dos', sacarDeNube('domicilio/enlaces/' + t).usados, 2);

    // Apagado, vencido, inventado
    const r2 = await G.corre(`Servicio.crearEnlace({ para: 'Ana', horas: 1, limite: 5 })`);
    await G.corre(`Servicio.revocarEnlace('${r2.token}')`);
    comprobar('un enlace desactivado ya no admite pedidos',
        (await pedido('pedido-cuatro-abc', { enlace: r2.token })).motivo, 'revocado');
    const r3 = await G.corre(`Servicio.crearEnlace({ para: 'Eva', horas: 1, limite: 5 })`);
    ponerEnNube(`domicilio/enlaces/${r3.token}/expira`, Date.now() - 1000);
    comprobar('uno vencido tampoco', (await pedido('pedido-cinco-abc', { enlace: r3.token })).motivo, 'vencido');
    comprobar('y uno inventado es inválido', (await pedido('pedido-seis-abcd', { enlace: 'Z'.repeat(22) })).motivo, 'invalido');
    comprobar('cambiar la dirección por algo que no es un código, también',
        (await cliente.corre(`Servicio.leerEnlace('../servicio/pagos')`)).estado, 'invalido');

    // El mesero los ve, los acepta o rechaza
    M.corre(`Servicio.iniciar(() => {})`);
    await respirar();
    const lista = M.corre(`Servicio.getDomicilios().map(p => [p.nombre, p.estadoVisto])`);
    comprobar('el mesero ve los dos pendientes', lista, [['Luis', 'pendiente'], ['Luis', 'pendiente']]);

    const ok = await M.corre(`Servicio.aceptarDomicilio('${t}', 'pedido-uno-abcdef',
        { platos: [{ platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, llevar: true }] })`);
    comprobar('aceptado, sale a la cocina para llevar, con su tarrina y a nombre del cliente',
        [ok.ok, ok.comanda.mesa, ok.comanda.nombre, ok.comanda.origen, ok.comanda.items.some(i => i.platoId === 't1')],
        [true, 0, 'Domicilio · Luis', 'domicilio', true]);
    const otra = await M.corre(`Servicio.aceptarDomicilio('${t}', 'pedido-uno-abcdef', { platos: [{ platoId: 'p1', precio: 3.5, cantidad: 1 }] })`);
    comprobar('no se acepta dos veces', otra.ok, false);
    comprobar('rechazar el otro', (await M.corre(`Servicio.rechazarDomicilio('${t}', 'pedido-dos-abcdef')`)).ok, true);
    comprobar('lo rechazado no llega a la cocina', Object.keys(sacarDeNube('servicio/comandas') || {}).length, 1);
    comprobar('y el cliente ve en qué quedó cada uno',
        [await cliente.corre(`Servicio.estadoDomicilio('${t}', 'pedido-uno-abcdef')`),
         await cliente.corre(`Servicio.estadoDomicilio('${t}', 'pedido-dos-abcdef')`)], ['aceptado', 'rechazado']);

    // La lista del gerente
    const enlaces = await G.corre(`Servicio.listarEnlaces()`);
    comprobar('el gerente ve cada enlace con su estado y cuántos pedidos recibió',
        enlaces.map(x => [x.para, x.estado, x.usados]).sort(),
        [['Ana', 'revocado', 0], ['Don Luis', 'agotado', 2], ['Eva', 'vencido', 0]]);
    nube.prohibido = null;
}

/* ============================================================
   EL PRECIO LO PONE LA CARTA, NO EL CELULAR DEL CLIENTE

   El pedido lo escribe el celular del comensal, y lo que viene de ahí
   se puede cambiar. Al aceptarlo, cada plato sale con el nombre y el
   precio de la carta; lo que se acabó no sale y se dice.
   ============================================================ */

function probarPrecioDeLaCarta() {
    console.log('\n--- Al aceptar, manda el precio de la carta ---');
    const { corre } = pantallaComanda();
    corre(`localStorage.setItem('menu_overrides', JSON.stringify({ p2: { agotado: true } }))`);
    corre(`revisando = { clase: 'qr', codigo: 'x', mesa: 3, nombre: '', pedido: { tipo: 'mesa', mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 0.01, cantidad: 2 },
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 },
        { platoId: 'no-existe', nombre: 'Langosta', precio: 1, cantidad: 1 } ] } }`);
    const r = corre(`platosDeLaRevision()`);
    comprobar('una cola a un centavo entra al precio de la carta',
        r.salen.map(i => [i.platoId, i.precio, i.cantidad]), [['p5', 3.5, 2]]);
    comprobar('lo agotado y lo que no está en la carta no sale, y se dice', r.fuera, ['1 Chuleta', '1 Langosta']);
    comprobar('y se avisa del precio corregido', r.cambiados, ['Pollo Asado']);

    corre(`revisando.pedido.tipo = 'llevar'`);
    comprobar('para llevar, todo va marcado para llevar', corre(`platosDeLaRevision().salen.every(i => i.llevar)`), true);
    comprobar('el código de un QR se saca del enlace o suelto',
        [corre(`codigoDeTexto('https://x.github.io/menu/comanda.html?qr=${'a'.repeat(22)}')`),
         corre(`codigoDeTexto('${'b'.repeat(22)}')`), corre(`codigoDeTexto('https://otro.com/')`)],
        ['a'.repeat(22), 'b'.repeat(22), null]);
}

/* ============================================================
   LAS REGLAS: LA BANDEJA VIEJA YA NO ACEPTA A CUALQUIERA

   Con el QR, el pedido del comensal no tiene por qué entrar a la bandeja
   del mesero. Si se dejara abierta, quien guardó la dirección seguiría
   llenándola desde su casa con el código de antes.
   ============================================================ */

function probarReglasDelQR() {
    console.log('\n--- Las reglas del QR y del domicilio ---');
    const r = JSON.parse(fuente('firebase-rules.json')).rules;
    const entrante = String(r.servicio.entrantes.$entrante['.write']);
    comprobar('la bandeja vieja solo la escribe el personal', /^auth != null/.test(entrante) && !/!data\.exists\(\) \|\|/.test(entrante), true);

    const qr = r.pedidosqr.$codigo;
    comprobar('un pedido con QR solo se crea si no existe, y por el portero', qr['.write'], `auth != null && auth.uid == '${uidDelPortero()}' && !data.exists()`);
    comprobar('con la hora del servidor y dentro del horario',
        /creado'\)\.val\(\) == now/.test(qr['.validate']) && /64200000/.test(qr['.validate']) && /81000000/.test(qr['.validate']), true);
    comprobar('solo se resuelve lo pendiente, y por el personal',
        /data\.val\(\) == 'pendiente'/.test(qr.estado['.write']) && /auth != null/.test(qr.estado['.write']), true);
    comprobar('aceptar caduca a la media hora', /now - 1800000/.test(qr.estado['.validate']), true);
    comprobar('nadie puede listar los pendientes', r.pedidosqr['.read'] === undefined, true);

    const usados = r.domicilio.enlaces.$enlace.usados['.validate'];
    comprobar('el cupo sube de uno en uno y no pasa del límite',
        /data\.val\(\) \+ 1/.test(usados) && /<= newData\.parent\(\)\.child\('limite'\)/.test(usados), true);
    comprobar('y solo en un enlace activo, sin vencer, y con espera entre pedidos',
        /activo'\)\.val\(\) == true/.test(usados) && /expira'\)\.val\(\) > now/.test(usados) && /now - 20000/.test(usados), true);
    comprobar('los enlaces y sus notas solo los ve el gerente',
        [r.domicilio.enlaces['.read'], r.domicilio.notas['.read']].every(x => /fbdIzi6tOwhwJwQR6xY0MLUz4UE3/.test(x) && !/YHeMm/.test(x)), true);
    comprobar('los pedidos a domicilio no los lista quien no es del local', /auth != null/.test(r.domicilio.pedidos['.read']), true);
}

/* ============================================================
   LAS REGLAS DE VERDAD, NO UNA IMITACIÓN

   Hasta aquí las reglas se imitaban con funciones escritas a mano.
   scripts/reglas.js lee firebase-rules.json y lo evalúa como Firebase,
   así que lo que se comprueba aquí es el archivo que se publica.
   ============================================================ */

const Reglas = require('./reglas.js');

/** La cuenta del portero, que es la que pide por los comensales. Sale de las reglas. */
const uidDelPortero = () => /auth\.uid == '([^']+)'/.exec(JSON.parse(fuente('firebase-rules.json')).rules.cupos.$n['.write'])[1];

/** Los uid de verdad de cada cuenta, sacados de EQUIPO, con su correo. */
function cuentasDelEquipo() {
    const ctx = vm.createContext({ console });
    vm.runInContext(fuente('js/menu-data.js'), ctx);
    const equipo = vm.runInContext('EQUIPO', ctx);
    const auth = {};
    Object.keys(equipo).forEach(uid => { auth[equipo[uid]] = { uid, token: { email: equipo[uid] + '@carbon.local' } }; });
    auth.extrano = { uid: 'alguien-que-se-registro-solo', token: { email: 'x@x.com' } };
    auth.portero = { uid: uidDelPortero(), token: { email: 'portero@carbon.local' } };
    return auth;
}

/** Las 19:00 del local (UTC-5): dentro de la hora de pedir. */
const A_LAS_7 = Date.UTC(2026, 11, 2, 0, 0);

function probarReglasDelComensal() {
    console.log('\n--- Las reglas de lo que pide el comensal, ejecutadas tal cual ---');
    const m = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const A = cuentasDelEquipo();
    const T = A_LAS_7;
    const esc = (base, rutas, auth, ahora) => m.escribir(base, { ruta: '', valor: rutas, metodo: 'PATCH', auth: auth || A.portero, ahora: ahora || T });

    const C1 = 'Uno' + 'a'.repeat(19), C2 = 'Dos' + 'b'.repeat(19), C3 = 'Tre' + 'c'.repeat(19), C4 = 'Cua' + 'd'.repeat(19);
    const carne = { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, sin: ['arroz'], termino: 'término medio', menestra: 'lenteja' };
    const mixto = { platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1, elegidas: ['p5', 'p2'], cambio: 'pat', llevar: true };
    const pedido = extra => Object.assign({ tipo: 'mesa', mesa: 5, items: [carne, mixto], nota: '', creado: { '.sv': 'timestamp' }, estado: 'pendiente' }, extra);

    /* La llave de cada celular: nace con su primer pedido, en la misma
       escritura, y NO es el código del QR (ese se ve en pantalla). */
    const L1 = 'Llave1' + 'x'.repeat(16), L4 = 'Llave4' + 'y'.repeat(16), L9 = 'Llave9' + 'z'.repeat(16);
    /* Sin pase, cada pedido ocupa uno de los cien cupos de esos diez minutos
       (ver mandarConCupo). Aquí cada código tiene el suyo. */
    const CUPO = { [C1]: '1', [C2]: '2', [C3]: '3', [C4]: '4' };
    const primero = (cod, llave, extra) => Object.assign(
        { ['pedidosqr/' + cod]: pedido(Object.assign({ cupo: CUPO[cod] }, extra)),
          ['cupos/' + CUPO[cod]]: Object.assign({ codigo: cod, cuando: { '.sv': 'timestamp' } }, llave ? { llave } : {}) },
        llave ? { ['pases/' + llave]: { codigo: cod } } : {});

    // El primer pedido, con todo lo que se puede elegir
    let r = esc({}, primero(C1, L1));
    comprobar('el comensal manda sin arroz, término, lenteja, carnes del mixto y para llevar, con su llave', r.ok, true);
    let base = r.base;
    comprobar('un campo que no existe no entra',
        esc({}, primero(C1, L1, { items: [Object.assign({}, carne, { regalo: 'sí' })] })).ok, false);
    comprobar('siete "sin" no entran',
        esc({}, primero(C1, L1, { items: [Object.assign({}, carne, { sin: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })] })).ok, false);
    comprobar('"para llevar" es sí o no',
        esc({}, primero(C1, L1, { items: [Object.assign({}, carne, { llevar: 'si' })] })).ok, false);
    comprobar('a domicilio también se puede elegir (los platos aceptan lo mismo)',
        JSON.stringify(JSON.parse(fuente('firebase-rules.json')).rules.domicilio.pedidos.$enlace.$pedido.items),
        JSON.stringify(JSON.parse(fuente('firebase-rules.json')).rules.pedidosqr.$codigo.items));
    comprobar('una llave no se cuelga de un pedido ajeno, ya hecho', esc(base, { ['pases/' + L9]: { codigo: C1 } }).ok, false);
    comprobar('ni de uno que no existe', esc({}, { ['pases/' + L9]: { codigo: C2 } }).ok, false);
    comprobar('ni se cambia a otro pedido', esc(base, primero(C2, L1)).ok, false);

    // El mesero lo acepta y apunta la cuenta: desde ahí la llave es el pase
    const acepta = (b, cod, extra, auth, ahora) => m.escribir(b, { ruta: 'pedidosqr/' + cod, metodo: 'PATCH', auth: auth || A.mesero, ahora: ahora || T + 60000,
        valor: Object.assign({ estado: 'aceptado', resuelto: { '.sv': 'timestamp' }, por: (auth || A.mesero).token.email, toma: 't' }, extra) });
    comprobar('el comensal no se apunta una cuenta', m.escribir(base, { ruta: 'pedidosqr/' + C1, valor: { sesion: 'S1' }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok, false);
    comprobar('una cuenta que se registró sola tampoco', acepta(base, C1, { sesion: 'S1' }, A.extrano).ok, false);
    comprobar('la cocina no acepta pedidos', acepta(base, C1, { sesion: 'S1' }, A.cocina).ok, false);
    r = acepta(base, C1, { sesion: 'S1', mesaFinal: 5, total: 9.5, fuera: '' });
    comprobar('el mesero acepta y apunta cuenta, mesa, total y lo que no salió', r.ok, true);
    base = r.base;
    comprobar('aceptado, nadie le cambia la cuenta', m.escribir(base, { ruta: 'pedidosqr/' + C1, valor: { sesion: 'S9' }, metodo: 'PATCH', auth: A.mesero, ahora: T }).ok, false);
    base = m.escribir(base, { ruta: 'servicio/sesiones/S1', valor: { id: 'S1', mesa: 5, nombre: '', abierta: true, creado: T }, metodo: 'PUT', auth: A.mesero, ahora: T }).base;

    // Cambiar el pedido mientras espera
    const conC4 = esc(base, primero(C4, L4)).base;
    comprobar('el comensal retira lo suyo mientras espera', m.escribir(conC4, { ruta: 'pedidosqr/' + C4, valor: { estado: 'cancelado' }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok, true);
    comprobar('pero no lo acepta ni lo rechaza él mismo',
        [m.escribir(conC4, { ruta: 'pedidosqr/' + C4, valor: { estado: 'aceptado' }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok,
         m.escribir(conC4, { ruta: 'pedidosqr/' + C4, valor: { estado: 'rechazado' }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok], [false, false]);
    comprobar('lo ya aceptado no se retira', m.escribir(base, { ruta: 'pedidosqr/' + C1, valor: { estado: 'cancelado' }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok, false);

    // Pedir más sin escanear: con la llave, nunca con el código del QR
    const mas = (cod, llave) => ({ ['pedidosqr/' + cod]: pedido({ pase: llave }),
                                   ['servicio/clientes/' + llave + '/pedido']: { codigo: cod, cuando: { '.sv': 'timestamp' } } });
    r = esc(base, mas(C2, L1), null, T + 120000);
    comprobar('con su mesa aceptada, pide más con su llave y le llega al mesero sin escanear', r.ok, true);
    const conC2 = r.base;
    comprobar('con el código del QR —el que se ve en pantalla— no: hace falta la llave', esc(base, mas(C3, C1), null, T + 120000).ok, false);
    comprobar('un pedido de más sin su aviso al mesero no entra', esc(base, { ['pedidosqr/' + C3]: pedido({ pase: L1 }) }, null, T + 120000).ok, false);
    comprobar('uno esperando a la vez: el segundo no entra', esc(conC2, mas(C3, L1), null, T + 130000).ok, false);
    comprobar('pero sí si retira el que espera en la misma escritura',
        esc(conC2, Object.assign({ ['pedidosqr/' + C2 + '/estado']: 'cancelado' }, mas(C3, L1)), null, T + 130000).ok, true);
    const c2listo = acepta(conC2, C2, { sesion: 'S1', mesaFinal: 5, total: 1 }, A.mesero, T + 140000).base;
    comprobar('aceptado el primero, puede pedir otra vez', esc(c2listo, mas(C3, L1), null, T + 150000).ok, true);
    comprobar('con una llave inventada no', esc(base, mas(C3, 'Z'.repeat(22))).ok, false);
    comprobar('con la llave de un pedido que todavía espera, no', esc(conC4, mas(C3, L4)).ok, false);
    const cobrada = m.escribir(base, { ruta: 'servicio/sesiones/S1', valor: { id: 'S1', mesa: 5, abierta: false, creado: T, cerrado: T + 1 }, metodo: 'PUT', auth: A.mesero, ahora: T }).base;
    comprobar('cobrada la cuenta, ese celular ya no pide —ni desde su casa—', esc(cobrada, mas(C3, L1)).ok, false);
    comprobar('a las seis horas tampoco', esc(base, mas(C3, L1), null, T + 60000 + 6 * 3600000 + 1000).ok, false);
    comprobar('fuera de la hora de pedir tampoco', esc(base, mas(C3, L1), null, Date.UTC(2026, 11, 2, 4, 0)).ok, false);
    comprobar('el aviso tiene que ser de un pedido que nace ahora, con esta llave',
        [esc(c2listo, { ['servicio/clientes/' + L1 + '/pedido']: { codigo: C2, cuando: { '.sv': 'timestamp' } } }, null, T + 200000).ok,
         esc(base, Object.assign(primero(C3, ''), { ['servicio/clientes/' + L1 + '/pedido']: { codigo: C3, cuando: { '.sv': 'timestamp' } } })).ok],
        [false, false]);

    // Llamar al mesero, pedir la cuenta
    const llama = (b, que, ahora, llave) => esc(b, { ['servicio/clientes/' + (llave || L1) + '/llama']: { que, cuando: { '.sv': 'timestamp' } } }, null, ahora);
    r = llama(base, 'cuenta', T + 300000);
    comprobar('pide la cuenta desde su mesa', r.ok, true);
    comprobar('con el código del QR no se llama', llama(base, 'mesero', T + 300000, C1).ok, false);
    comprobar('otra vez enseguida no: un minuto entre llamadas', llama(r.base, 'mesero', T + 320000).ok, false);
    comprobar('pasado el minuto, sí', llama(r.base, 'mesero', T + 361000).ok, true);
    comprobar('solo se puede llamar o pedir la cuenta', llama(base, 'postre', T + 300000).ok, false);
    comprobar('cobrada la cuenta, ya no llama', llama(cobrada, 'mesero', T + 300000).ok, false);
    comprobar('la cuenta se puede pedir aunque ya pasó la hora de pedir', llama(base, 'cuenta', Date.UTC(2026, 11, 2, 4, 0)).ok, true);
    comprobar('el mesero apunta que ya va, sin borrar nada',
        m.escribir(r.base, { ruta: 'servicio/clientes/' + L1, valor: { visto: T + 300000 }, metodo: 'PATCH', auth: A.mesero, ahora: T }).ok, true);
    comprobar('el comensal no puede marcarse "visto"',
        m.escribir(r.base, { ruta: 'servicio/clientes/' + L1, valor: { visto: 1 }, metodo: 'PATCH', auth: A.portero, ahora: T }).ok, false);

    // Quién lee
    comprobar('lo de las mesas lo ven quienes toman pedidos', [A.gerente, A.mesero, A.parrilla].map(a => m.leer(r.base, { ruta: 'servicio/clientes', auth: a }).ok), [true, true, true]);
    comprobar('la cocina, el que sirve y un extraño no', [A.cocina, A.servir, A.extrano].map(a => m.leer(r.base, { ruta: 'servicio/clientes', auth: a }).ok), [false, false, false]);
    comprobar('el comensal mira solo lo suyo', [m.leer(r.base, { ruta: 'servicio/clientes/' + L1, auth: A.portero }).ok,
                                                m.leer(r.base, { ruta: 'servicio/clientes', auth: A.portero }).ok], [true, false]);
    comprobar('a qué pedido abre una llave lo sabe el personal; ni el comensal ni un extraño la buscan, y nadie las lista',
        [m.leer(base, { ruta: 'pases/' + L1, auth: A.mesero }).ok, m.leer(base, { ruta: 'pases/' + L1, auth: null }).ok,
         m.leer(base, { ruta: 'pases/' + L1, auth: A.extrano }).ok, m.leer(base, { ruta: 'pases', auth: A.mesero }).ok], [true, false, false, false]);
    comprobar('la lista de lo de las mesas nombra solo a las cuentas del local',
        /auth\.uid == /.test(JSON.parse(fuente('firebase-rules.json')).rules.servicio.clientes['.read']) &&
        !/^auth != null$/.test(JSON.parse(fuente('firebase-rules.json')).rules.servicio.clientes['.read']), true);
    comprobar('vaciar se lo lleva (gerente) y nadie más',
        [m.escribir(r.base, { ruta: '', valor: { 'servicio/clientes': null, pases: null }, metodo: 'PATCH', auth: A.gerente, ahora: T }).ok,
         m.escribir(r.base, { ruta: '', valor: { 'servicio/clientes': null }, metodo: 'PATCH', auth: A.mesero, ahora: T }).ok,
         m.escribir(r.base, { ruta: '', valor: { pases: null }, metodo: 'PATCH', auth: A.mesero, ahora: T }).ok], [true, false, false]);
}

/* ============================================================
   A PRUEBA DE ATAQUES

   Tres barreras, y las tres se comprueban aquí:
     1. lo que escribe un desconocido se limpia antes de pintarlo;
     2. aunque una se escape, la página no corre código que no sea suyo;
     3. la nube solo le deja escribir lo justo, con la forma justa, y
        nunca sin límite.
   ============================================================ */

/**
 * Los huecos ${…} de las plantillas con HTML que nombran algo escrito por
 * una persona y no pasan por el limpiador. Lee el código de verdad, con
 * plantillas dentro de plantillas.
 */
function huecosSinLimpiar(archivo) {
    const s = fuente(archivo);
    const LIMPIO = /\b(esc|escapar|escPanel|imgPlato)\(/;
    const DE_GENTE = /\.(nombre|nota|codigo|motivo|termino|titulo|telefono|maps|referencia|etiqueta|autorizo|quien|descripcion|categoria|para|detalle)\b|nombreDe|comoSeSirve|nombreMenestra|nombreInterno|nombreProducto|nombreMesa|GUARNICIONES|detalleApartado/;
    const malos = [];
    let i = 0;
    const saltarTexto = c => { i++; while (s[i] !== c) { if (s[i] === '\\') i++; i++; } i++; };
    function saltarPatron() {
        let lista = false;
        i++;
        while (s[i] !== '/' || lista) { if (s[i] === '\\') i++; else if (s[i] === '[') lista = true; else if (s[i] === ']') lista = false; i++; }
        i++;
    }
    function codigo(dentro) {
        let hondo = 0;
        while (i < s.length) {
            const c = s[i];
            if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; }
            else if (c === '/' && s[i + 1] === '*') i = s.indexOf('*/', i) + 2;
            else if (c === "'" || c === '"') saltarTexto(c);
            else if (c === '/' && /[(,=:\[!&|?{};\n]\s*$/.test(s.slice(Math.max(0, i - 12), i))) saltarPatron();
            else if (c === '`') { i++; plantilla(); }
            else { if (c === '{') hondo++; if (c === '}') { if (dentro && !hondo) return; hondo--; } i++; }
        }
    }
    function plantilla() {
        const huecos = [];
        let texto = '';
        while (s[i] !== '`') {
            if (s[i] === '\\') i += 2;
            else if (s[i] === '$' && s[i + 1] === '{') { i += 2; const a = i; codigo(true); huecos.push([a, s.slice(a, i)]); i++; }
            else texto += s[i++];
        }
        i++;
        if (!/<[a-z/]/i.test(texto)) return;
        // Lo que lleva otra plantilla dentro se mira al llegar a esa
        huecos.filter(([, e]) => !/`/.test(e) && !LIMPIO.test(e) && DE_GENTE.test(e.replace(/^[^?]*\?/, '')))
              .forEach(([a, e]) => malos.push(archivo + ':' + s.slice(0, a).split('\n').length + ' ' + e.trim().slice(0, 60)));
    }
    codigo(false);
    return malos;
}

function probarContraCodigoColado() {
    console.log('\n--- Lo que escribe un desconocido no se convierte en código ---');

    /* `detalle` y `lineaCorta` ya vienen limpios de detalleItem(): limpiarlos
       otra vez le enseñaría "&amp;" al mesero. Y por qué no se puede anular
       son cuatro frases escritas en puedeAnular(), sin nada de nadie. */
    const YA_LIMPIO = /l\.detalle$|map\(lineaCorta\)|anular\.motivo$/;
    ['js/comanda.js', 'js/estacion.js', 'js/servir.js', 'js/panel.js', 'js/app.js', 'js/llamada.js', 'js/tracker.js'].forEach(f =>
        comprobar(f + ': todo lo que escribe la gente pasa por el limpiador',
            huecosSinLimpiar(f).filter(x => !YA_LIMPIO.test(x)), []));

    // El que mira tiene que saber mirar: con un hueco sin limpiar, protesta
    const deVerdad = fs.readFileSync;
    let visto;
    try {
        fs.readFileSync = (r, ...x) => /js.servir\.js$/.test(String(r))
            ? String(deVerdad(r, ...x)).replace('${esc(c.nota)}', '${c.nota}') : deVerdad(r, ...x);
        visto = huecosSinLimpiar('js/servir.js').length;
    } finally { fs.readFileSync = deVerdad; }
    comprobar('y si se quita uno, esta prueba se da cuenta', visto, 1);

    ['index.html', 'comanda.html', 'cocina.html', 'parrilla.html', 'servir.html', 'panel.html'].forEach(f => {
        const h = fuente(f).replace(/<!--[\s\S]*?-->/g, '');
        const csp = (h.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/) || ['', ''])[1];
        const scripts = (csp.match(/script-src ([^;]+)/) || ['', ''])[1].trim();
        comprobar(f + ': solo corre los archivos del sitio, y lo dice antes de cargar nada',
            [scripts, /default-src 'none'/.test(csp), h.indexOf('Content-Security-Policy') < h.search(/<(script|link)/)], ["'self'", true, true]);
        comprobar(f + ': sin código suelto en la página (con esa política no funcionaría)',
            [(h.match(/<script(?![^>]*\bsrc=)/g) || []).length, (h.match(/\son[a-z]+=/g) || []).length, /javascript:/i.test(h)], [0, 0, false]);
        comprobar(f + ': puede hablar con la base de datos y con la entrada',
            ['https://*.firebaseio.com', 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'].filter(x => csp.indexOf(x) < 0), []);
    });
    ['js/comanda.js', 'js/estacion.js', 'js/servir.js', 'js/panel.js', 'js/app.js', 'js/games.js', 'js/llamada.js'].forEach(f =>
        comprobar(f + ': tampoco arma botones con código dentro', /<[a-z]+[^>`]*\son(click|error|load|input|change)=/i.test(fuente(f)), false));

    const juegos = fuente('js/games.js');
    const botones = [...new Set([...fuente('index.html').matchAll(/data-juego="([^"]+)"/g)].map(x => x[1]))];
    comprobar('los botones de los juegos saben todos qué hacer',
        [botones.length, botones.filter(b => !new RegExp(`'${b}':`).test(juegos))], [9, []]);
    comprobar('la cocina y la parrilla arrancan solas, cada una con lo suyo',
        ['cocina.html', 'parrilla.html'].map(f => (fuente(f).match(/<body[^>]*data-estacion="(\w+)"/) || [])[1])
            .concat(/iniciarEstacion\(document\.body\.dataset\.estacion\)/.test(fuente('js/estacion.js'))), ['cocina', 'asador', true]);
}

function probarLoQuePuedeUnDesconocido() {
    console.log('\n--- Lo que la nube le deja hacer a quien no es del local ---');
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    const m = Reglas.crear(reglas);
    const A = cuentasDelEquipo();
    const T = A_LAS_7, AHORA = { '.sv': 'timestamp' };
    const pone = (b, valor, auth, ahora) => m.escribir(b, { ruta: '', valor, metodo: 'PATCH', auth: auth || A.portero, ahora: ahora || T });
    const cod = n => ('Pedido' + n).padEnd(22, 'k'), lla = n => ('Llave' + n).padEnd(22, 'w');
    const plato = extra => Object.assign({ platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }, extra);
    const pedido = (n, cupo, extra, item) => ({
        ['pedidosqr/' + cod(n)]: Object.assign({ tipo: 'llevar', mesa: 0, nombre: 'Ana', items: [plato(item)], nota: '', creado: AHORA, estado: 'pendiente', cupo }, extra),
        ['cupos/' + cupo]: { codigo: cod(n), cuando: AHORA, llave: lla(n) }, ['pases/' + lla(n)]: { codigo: cod(n) }
    });

    comprobar('un pedido normal entra', pone({}, pedido(1, '7')).ok, true);
    const trampa = '"><img src=x onerror=alert(1)>';
    comprobar('con código en el nombre o en la nota, no',
        [pone({}, pedido(1, '7', { nombre: trampa })).ok, pone({}, pedido(1, '7', { nota: trampa })).ok], [false, false]);
    comprobar('ni en nada de lo que lleva un plato',
        ['nombre', 'platoId', 'cambio', 'termino', 'menestra'].map(k => pone({}, pedido(1, '7', {}, { [k]: '<b>' })).ok)
            .concat(pone({}, pedido(1, '7', {}, { sin: ['<b>'] })).ok, pone({}, pedido(1, '7', {}, { elegidas: ['<b>'] })).ok),
        [false, false, false, false, false, false, false]);

    // Todo lo que hay en la carta y todo lo que se puede elegir sí pasa
    nubeLimpia();
    const cel = celular('mesero');
    const carta = cel.corre(`Store.getMenu().reduce((l, c) => l.concat(c.platos.map(p => [p.id, p.nombre])), [])`);
    comprobar('todos los platos de la carta caben en las reglas', carta.filter(([id, nombre]) => !pone({}, pedido(1, '7', {}, { platoId: id, nombre })).ok), []);
    const cosas = cel.corre(`({ sin: Object.keys(GUARNICIONES), cambio: CAMBIOS.map(c => c.id), menestra: Object.keys(MENESTRAS), termino: Servicio.TERMINOS })`);
    comprobar('y todo lo que se le puede cambiar',
        [].concat(cosas.sin.filter(x => !pone({}, pedido(1, '7', {}, { sin: [x] })).ok), cosas.cambio.filter(x => !pone({}, pedido(1, '7', {}, { cambio: x })).ok),
                  cosas.menestra.filter(x => !pone({}, pedido(1, '7', {}, { menestra: x })).ok), cosas.termino.filter(x => !pone({}, pedido(1, '7', {}, { termino: x })).ok)), []);

    // Un robot mandando pedidos
    let base = {}, entraron = 0;
    for (let n = 0; n < 130; n++) { const r = pone(base, pedido(n, String(n % 100)), null, T + n * 1000); if (r.ok) { base = r.base; entraron++; } }
    comprobar('un robot que manda sin parar se queda en cien', entraron, 100);
    comprobar('a los diez minutos los puestos se vuelven a usar', pone(base, pedido(500, '0'), null, T + 601000).ok, true);
    const sinCupo = pedido(600, '5'); delete sinCupo['cupos/5'];
    comprobar('sin cupo no entra, ni diciendo uno que no ocupó', [pone({}, sinCupo).ok, pone(base, sinCupo, null, T + 200000).ok], [false, false]);
    comprobar('un cupo es para un solo pedido: dos de golpe con el mismo no', pone({}, Object.assign(pedido(1, '7'), pedido(2, '7'))).ok, false);
    comprobar('los cupos no se ocupan sin hacer un pedido', pone({}, { 'cupos/3': { codigo: cod(1), cuando: AHORA } }).ok, false);
    comprobar('ni se cuelgan llaves de más de un pedido', pone({}, Object.assign(pedido(1, '7'), { ['pases/' + lla(2)]: { codigo: cod(1) } })).ok, false);
    comprobar('nadie de fuera ve los cupos, que llevan la llave',
        [null, A.extrano, A.mesero, A.portero].map(x => m.leer(base, { ruta: 'cupos/7', auth: x }).ok), [false, false, false, false]);
    // …y el que ya está sentado pide más aunque el robot los haya gastado todos
    let sentado = base;
    const C = cod(0), L = lla(0);
    sentado = m.escribir(sentado, { ruta: 'pedidosqr/' + C, metodo: 'PATCH', auth: A.mesero, ahora: T + 200000,
        valor: { estado: 'aceptado', resuelto: AHORA, por: A.mesero.token.email, toma: 't', sesion: 'S1', mesaFinal: 5, total: 1 } }).base;
    sentado = m.escribir(sentado, { ruta: 'servicio/sesiones/S1', valor: { id: 'S1', mesa: 5, abierta: true, creado: T }, metodo: 'PUT', auth: A.mesero, ahora: T }).base;
    comprobar('con los cien gastados, el que ya está en su mesa sigue pidiendo',
        pone(sentado, { ['pedidosqr/' + cod(700)]: { tipo: 'mesa', mesa: 5, items: [plato()], nota: '', creado: AHORA, estado: 'pendiente', pase: L },
                        ['servicio/clientes/' + L + '/pedido']: { codigo: cod(700), cuando: AHORA } }, null, T + 260000).ok, true);

    // Lo que miró cada visita
    const visita = (n, platos) => ({ ['vistas/' + n]: { platos, cuando: AHORA } });
    comprobar('una visita se apunta en su casillero', pone({}, visita(8123, 'p1:3,n4x9k2abc:1')).ok, true);
    comprobar('no se inventan casilleros, ni se escribe cualquier cosa',
        [visita('-Nabc', 'p1:3'), visita(12345, 'p1:3'), visita(1, '<b>'), visita(1, 'p'.repeat(900)), visita(1, { p1: 3 })].map(v => pone({}, v).ok),
        [false, false, false, false, false]);
    const con = pone({}, visita(1, 'p1:1')).base;
    comprobar('uno ocupado no se pisa hasta la semana',
        [pone(con, visita(1, 'p2:1'), null, T + 86400000).ok, pone(con, visita(1, 'p2:1'), null, T + 8 * 86400000).ok], [false, true]);

    // El enlace del domicilio
    const D = 'Enlace'.padEnd(22, 'q'), E = 'Pedido'.padEnd(16, 'r');
    const conEnlace = { domicilio: { enlaces: { [D]: { creado: T - 1000, expira: T + 9e6, limite: 5, usados: 0, activo: true } } } };
    const domi = extra => pone(conEnlace, {
        [`domicilio/pedidos/${D}/${E}`]: Object.assign({ nombre: 'Ana', telefono: '0999999999', items: [plato()], creado: AHORA, estado: 'pendiente', maps: 'https://maps.app.goo.gl/abc123' }, extra),
        [`domicilio/enlaces/${D}/usados`]: 1, [`domicilio/enlaces/${D}/ultimo`]: AHORA, [`domicilio/enlaces/${D}/ultimoPedido`]: E }).ok;
    const buenos = ['https://maps.app.goo.gl/abc123', 'https://maps.google.com/?q=-0.180653,-78.467834', 'https://www.google.com/maps/place/Quito/@-0.1,-78.4,12z',
                    'https://google.com.ec/maps?q=1,2', 'https://goo.gl/maps/xYz', 'https://www.google.es/maps/@1,2,3z', 'https://maps.google.co.uk/x', "https://www.google.com/maps/place/D'Mary/@-0.1,-78.4"];
    const malos = ['https://carbon-restaurante.com/comanda.html', 'https://maps.google.com.malo.com/x', 'https://maps.app.goo.gl.malo.com/x', 'https://malo.com/?maps.google.com/',
                   'https://www.google.com/url?q=https://malo.com', 'https://google.com@malo.com/maps/', 'http://maps.google.com/x', 'javascript:alert(1)//maps.google.com/', 'https://maps.google.com/"><b>'];
    comprobar('a domicilio, los enlaces de Google Maps entran', buenos.filter(x => !domi({ maps: x })), []);
    comprobar('y ningún otro: ese botón lo toca el mesero', malos.filter(x => domi({ maps: x })), []);
    comprobar('la página usa la misma lista que la nube', cel.corre(`${JSON.stringify(buenos.concat(malos))}.map(Servicio.esMapsDeGoogle)`),
        buenos.map(() => true).concat(malos.map(() => false)));
    comprobar('ni código en su nombre, su dirección o su nota',
        [{ nombre: trampa }, { nota: trampa }, { referencia: trampa }, { direccion: { calle: trampa } }, { direccion: { calle: 'x', ciudad: trampa } }].filter(domi), []);

    /* LA LISTA ENTERA de lo que puede tocar quien no tiene cuenta. Si mañana
       alguien abre una rama sin querer, sale aquí con su nombre. */
    const base2 = JSON.parse(JSON.stringify(sentado));
    const ramas = ['menu', 'menu/overrides', 'menu/stock', 'menu/mesas/1', 'menu/mesasClaves/1', 'menu/platos/nabcde', 'config', 'stock', 'contabilidad', 'gastos',
                   'servicio', 'servicio/comandas', 'servicio/comandas/c1', 'servicio/llamadas/mesero', 'servicio/fiados/f1', 'servicio/sesiones/S1', 'servicio/pagos/p1',
                   'servicio/extras', 'servicio/entrantes/e1', 'servicio/pidiendo/4', 'servicio/tomados/t1', 'servicio/clientes', 'pedidosqr', 'pases', 'cupos', 'domicilio',
                   'domicilio/enlaces', 'domicilio/notas', 'domicilio/pedidos', 'avisos', 'avisos/cocina/a', 'pedidos', 'vistas', 'reloj', 'otra', ''];
    [['quien no tiene cuenta', null], ['quien se registró solo', A.extrano]].forEach(([quien, auth]) => {
        comprobar(quien + ' no borra ni escribe en ninguna rama del local',
            ramas.filter(r => m.escribir(base2, { ruta: r, valor: null, metodo: 'PUT', auth, ahora: T }).ok ||
                              m.escribir(base2, { ruta: r, valor: { x: 1 }, metodo: 'PUT', auth, ahora: T }).ok), []);
        comprobar(quien + ' no lee nada: ni la carta, que se la da el portero',
            ramas.concat('pedidosqr/' + D, 'pases/' + D, 'servicio/clientes/' + D, `domicilio/enlaces/${D}`, `domicilio/pedidos/${D}/${E}`).filter(r => m.leer(base2, { ruta: r, auth }).ok), []);
        comprobar(quien + ' tampoco pide: solo entra lo que trae el portero',
            [auth, A.portero].map(x => m.escribir({}, { ruta: '', valor: visita(1, 'p1:3'), metodo: 'PATCH', auth: x, ahora: T }).ok), [false, true]);
    });

    /* Y la lista entera de lo que puede el portero. Si alguien se hace con
       su clave, esto es TODO lo que tiene: lo que antes tenía cualquiera. */
    comprobar('el portero no borra ni escribe en ninguna rama del local',
        ramas.filter(r => m.escribir(base2, { ruta: r, valor: null, metodo: 'PUT', auth: A.portero, ahora: T }).ok ||
                          m.escribir(base2, { ruta: r, valor: { x: 1 }, metodo: 'PUT', auth: A.portero, ahora: T }).ok), ['avisos/cocina/a']);
    comprobar('y lee la carta, los datos del local, lo que queda y a quién avisar',
        ramas.filter(r => m.leer(base2, { ruta: r, auth: A.portero }).ok).sort(),
        ['avisos', 'avisos/cocina/a', 'config', 'menu', 'menu/mesas/1', 'menu/mesasClaves/1', 'menu/overrides', 'menu/platos/nabcde', 'menu/stock', 'stock']);
    comprobar('a un aparato que ya no existe lo tira, pero no apunta ninguno',
        [null, { endpoint: 'https://fcm.googleapis.com/x', p256dh: 'a', auth: 'b', creado: T }].map(v =>
            m.escribir({ avisos: { cocina: { ['a'.repeat(24)]: { endpoint: 'https://x' } } } }, { ruta: 'avisos/cocina/' + 'a'.repeat(24), valor: v, metodo: 'PUT', auth: A.portero, ahora: T }).ok),
        [true, false]);
}

function probarLoQueNoPuedeUnaCuentaRobada() {
    console.log('\n--- Con un celular del local perdido, no se borra la noche ---');
    const m = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const A = cuentasDelEquipo(), T = A_LAS_7;
    const pago = { id: 'g1', sesion: 'S1', monto: 9, cuando: T, forma: 'efectivo' }, deuda = { id: 'f1', nombre: 'Marta', monto: 5, cuando: T };
    const base = { contabilidad: { '2026-12-01': { total: 9, mesas: 1 } }, servicio: {
        sesiones: { S1: { id: 'S1', mesa: 5, abierta: true, creado: T }, S2: { id: 'S2', mesa: 6, abierta: true, creado: T } },
        pagos: { g1: pago }, fiados: { f1: deuda }, extras: [{ id: 'x1', nombre: 'Cola', precio: 1 }] } };
    const pone = (rol, ruta, valor) => m.escribir(base, { ruta, valor, metodo: 'PUT', auth: A[rol], ahora: T }).ok;
    const ramas = ['servicio/sesiones', 'servicio/pagos', 'servicio/fiados', 'servicio/extras', 'servicio/comandas', 'contabilidad', 'pedidosqr', 'servicio/clientes'];
    ['mesero', 'parrilla', 'cocina', 'servir'].forEach(rol =>
        comprobar(rol + ': no vacía nada de un golpe', ramas.filter(r => pone(rol, r, null) || pone(rol, r, {})), []));
    comprobar('las cuentas de las mesas no se borran sueltas tampoco', [pone('mesero', 'servicio/sesiones/S1', null), pone('parrilla', 'servicio/sesiones/S1', null)], [false, false]);
    comprobar('un cobro ya hecho ni se borra ni se rebaja', [pone('mesero', 'servicio/pagos/g1', null), pone('mesero', 'servicio/pagos/g1', Object.assign({}, pago, { monto: 1 }))], [false, false]);
    comprobar('el mesero no borra ni rebaja un fiado', [pone('mesero', 'servicio/fiados/f1', null), pone('mesero', 'servicio/fiados/f1', Object.assign({}, deuda, { monto: 1 }))], [false, false]);
    comprobar('el asador corrige un día, no lo borra', [pone('parrilla', 'contabilidad/2026-12-01', { total: 8, mesas: 1 }), pone('parrilla', 'contabilidad/2026-12-01', null)], [true, false]);
    // Lo de todos los días sigue igual
    comprobar('el mesero abre, cambia y cierra una cuenta',
        [pone('mesero', 'servicio/sesiones/S9', { id: 'S9', mesa: 3, abierta: true, creado: T }), pone('mesero', 'servicio/sesiones/S1', { id: 'S1', mesa: 7, abierta: false, creado: T }),
         pone('parrilla', 'servicio/sesiones/S9', { id: 'S9', mesa: 3, abierta: true, creado: T })], [true, true, true]);
    comprobar('cobra, y si se perdió la respuesta el reintento entra', [pone('mesero', 'servicio/pagos/g2', Object.assign({}, pago, { id: 'g2' })), pone('mesero', 'servicio/pagos/g1', pago)], [true, true]);
    comprobar('fía, y el asador apunta que ya pagaron', [pone('mesero', 'servicio/fiados/f2', deuda), pone('mesero', 'servicio/fiados/f1', deuda), pone('parrilla', 'servicio/fiados/f1', null)], [true, true, true]);
    comprobar('guarda una bebida nueva', pone('mesero', 'servicio/extras', [{ id: 'x1', nombre: 'Cola', precio: 1 }, { id: 'x2', nombre: 'Agua', precio: 1 }]), true);
    comprobar('y el gerente sigue pudiendo con todo', ramas.filter(r => !pone('gerente', r, null)), []);
}

/** El primer pedido contra una nube que tiene los puestos ocupados, y contra las reglas de antes. */
async function probarElCupoDelComensal() {
    console.log('\n--- El cupo: el cliente no se entera, el robot sí ---');
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    const r7 = relojDelLocal();
    const pide = async (cel, extra) => cel.corre(`Servicio.crearPedidoQR(${JSON.stringify(Object.assign({ tipo: 'llevar', nombre: 'Ana <3',
        items: [{ platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1 }], nota: 'gracias <3', llave: 'Llave'.padEnd(22, 'h') }, extra))})`);

    nubeLimpia();
    let cel = celularConReglas('cliente', r7, Reglas.crear(reglas));
    let r = await pide(cel);
    const guardado = sacarDeNube('pedidosqr/' + r.codigo);
    comprobar('un pedido con "<3" en la nota llega, no se pierde', [r.ok, guardado.nota, guardado.nombre], [true, 'gracias ‹3', 'Ana ‹3']);
    comprobar('y ocupó un cupo con su llave', Object.values(sacarDeNube('cupos')).map(c => [c.codigo === r.codigo, c.llave]), [[true, 'Llave'.padEnd(22, 'h')]]);

    nubeLimpia();
    cel = celularConReglas('cliente', r7, Reglas.crear(reglas));
    nube.datos.cupos = {};
    for (let n = 0; n < 100; n++) nube.datos.cupos[n] = { codigo: ('x' + n).padEnd(22, 'k'), cuando: r7.reloj.ahora - 1000 };
    r = await pide(cel);
    comprobar('con los cien ocupados se le dice, y no se queda insistiendo', [r.ok, r.motivo, cel.propio.enviado.length], [false, 'rechazado-nube', 5]);
    for (let n = 0; n < 100; n++) if (n % 3) delete nube.datos.cupos[n];
    let entraron = 0;
    for (let n = 0; n < 20; n++) if ((await pide(cel, { llave: ('Llave' + n).padEnd(22, 'h') })).ok) entraron++;
    comprobar('con un tercio ocupado, entran casi todos sin que se note', entraron >= 18, true);

    // La página nueva con las reglas de antes, que no conocen los cupos
    const viejas = JSON.parse(JSON.stringify(reglas));
    delete viejas.cupos;
    delete viejas.pedidosqr.$codigo.cupo;
    viejas.pedidosqr.$codigo['.validate'] = viejas.pedidosqr.$codigo['.validate'].replace(/ && \(newData\.hasChild\('pase'\) \|\| \(newData\.hasChild\('cupo'\).*?== now\)\)/, '');
    viejas.pases.$llave['.validate'] = viejas.pases.$llave['.validate'].replace(/ && newData\.parent\(\)\.parent\(\)\.child\('cupos.*$/, '');
    nubeLimpia();
    cel = celularConReglas('cliente', r7, Reglas.crear(viejas));
    r = await pide(cel);
    comprobar('si la página se publica antes que las reglas, se sigue pidiendo', [r.ok, cel.propio.enviado.length], [true, 2]);
}

/** El comensal ya no deja líneas abiertas con la nube: pregunta y cuelga. */
function probarQueElComensalNoOcupaLineas() {
    console.log('\n--- El comensal no le quita sitio a la cocina ---');
    const app = fuente('js/app.js');
    comprobar('la carta no deja ninguna línea abierta', /\.escuchar\(\s*'/.test(app), false);
    comprobar('la pregunta al abrir, cada rato, al volver y al abrir su pedido',
        [/seguirLaCarta\(\);/.test(app), /setInterval\(\(\) => traerCarta\(CARTA_CADA\)/.test(app), (app.match(/traerCarta\(10000\)/g) || []).length], [true, true, 2]);
    comprobar('y con la pantalla apagada no pregunta', /async function traerCarta[\s\S]{0,200}document\.hidden/.test(app), true);

    nubeLimpia();
    const { corre } = celular('gerente');
    comprobar('el panel suma las visitas de ahora y las de antes',
        corre(`Store.mezclarVistasRemotas({ 12: { platos: 'p1:3,c2:1,p1:x,:4', cuando: 1 }, '-Nab': { platos: { p1: 2 }, cuando: 1 }, z: { plato: 'c2', cuando: 1 } })`), { p1: 5, c2: 2 });
}

/* ============================================================
   EL PLATO DEL COMENSAL: UNA SOLA REGLA PARA LOS DOS LADOS
   ============================================================ */

function probarPlatoDelComensal() {
    console.log('\n--- Lo que el comensal elige de su plato, limpio y en palabras ---');
    nubeLimpia();
    const { corre } = celular('mesero');
    const limpio = (it, op) => corre(`Servicio.eleccionValida(${JSON.stringify(it)}, ${JSON.stringify(op || {})})`);

    const c = limpio({ id: 'p1', cantidad: 2, sin: ['arroz', 'arroz', 'cebolla'], termino: 'término medio', menestra: 'lenteja' }, { publico: true });
    comprobar('lo que el plato no trae se cae, y no se repite', c.sin, ['arroz']);
    comprobar('nombre y precio de la carta, término y lenteja', [c.nombre, c.precio, c.termino, c.menestra], ['Carne Asada', 3.5, 'término medio', 'lenteja']);
    comprobar('a la chuleta no se le pide término', limpio({ id: 'p2', termino: 'jugosa' }).termino, '');
    comprobar('o se quita, o se sirve de otra forma: gana la forma',
        (x => [x.cambio, x.sin])(limpio({ id: 'p3', cambio: 'pat', sin: ['arroz'] })), ['pat', []]);
    comprobar('sin menestra, la lenteja no tiene sentido y se cae', 'menestra' in limpio({ id: 'p5', sin: ['menestra'], menestra: 'lenteja' }), false);
    comprobar('con patacones tampoco lleva menestra', 'menestra' in limpio({ id: 'p5', cambio: 'pat', menestra: 'lenteja' }), false);
    comprobar('el mixto con sus dos carnes', limpio({ id: 'm1', elegidas: ['p5', 'p2'] }).elegidas, ['p5', 'p2']);
    comprobar('con una sola, falta escoger', (x => [x.elegidas, x.faltaElegir])(limpio({ id: 'm1', elegidas: ['p5'] })), [[], true]);
    comprobar('con una carne que no es de ese mixto, también', limpio({ id: 'm1', elegidas: ['p5', 'p3'] }).faltaElegir, true);
    comprobar('lo que no se anuncia no se pide desde la carta', limpio({ id: 't1' }, { publico: true }), null);
    comprobar('los platos para niños sí: están en la carta, escondidos', limpio({ id: 'j1' }, { publico: true }).nombre, 'Junior de Pollo');
    comprobar('lo que no tiene precio, tampoco', limpio({ id: 'b10' }), null);
    comprobar('cantidad entre 1 y 50', [limpio({ id: 'p5', cantidad: 0 }).cantidad, limpio({ id: 'p5', cantidad: 99 }).cantidad], [1, 50]);
    comprobar('en palabras, como lo lee cualquiera',
        corre(`Servicio.detalleDe(Servicio.eleccionValida({ id: 'm2', elegidas: ['p3', 'p5'], sin: ['menestra'], llevar: true }))`),
        ['Costilla + Pollo Asado', 'sin menestra', 'para llevar']);
    comprobar('los términos son los mismos que en la hoja del mesero',
        corre(`Servicio.TERMINOS`), ['término medio', 'bien cocida', 'jugosa']);
    comprobar('la hoja del mesero ya no los escribe aparte', /\['término medio', 'bien cocida', 'jugosa'\]/.test(fuente('js/comanda.js')), false);
}

/* ============================================================
   PEDIR MÁS SIN VOLVER A ESCANEAR, DE PUNTA A PUNTA

   El celular del comensal y el del mesero contra una nube que aplica
   las reglas de verdad (scripts/reglas.js), con el reloj a las 7 de la
   noche: la hora de pedir también la mira la regla.
   ============================================================ */

/** Un reloj que la prueba mueve a mano, el mismo para el celular y para la nube. */
function relojDelLocal() {
    const r = { ahora: A_LAS_7 };
    const D = class extends Date {
        constructor(...a) { if (a.length) super(...a); else super(r.ahora); }
        static now() { return r.ahora; }
    };
    return { reloj: r, Date: D };
}

/**
 * Un celular cuya nube pasa por las reglas de verdad. 'cliente' es el
 * comensal: sin cuenta.
 */
function celularConReglas(rol, reloj, motor) {
    const A = cuentasDelEquipo();
    const auth = rol === 'cliente' ? null : A[rol];      // lo que va sin cuenta entra por el portero
    const cel = celular(rol === 'cliente' ? 'mesero' : rol, { Date: reloj.Date });
    const S = cel.ctx.Sync;
    const escribir = (ruta, valor, metodo, conAuth) => {
        const r = motor.escribir(nube.datos, { ruta, valor, metodo, auth: conAuth ? auth : A.portero, ahora: reloj.reloj.ahora });
        if (r.ok) nube.datos = r.base;
        cel.propio.enviado.push({ metodo, rama: ruta, valor, ok: r.ok, motivo: r.motivo });
        return r;
    };
    // Las correcciones van firmadas, y la regla mira que la firma sea la de la cuenta
    if (auth) S.uidSesion = () => auth.uid;
    if (rol === 'cliente') {
        S.haySesion = () => false;
        S.rolSesion = () => null;
        S.correoSesion = () => null;
    }
    S.todoONada = async (rutas, conSesion) => {
        if (nube.caida) return { ok: false, status: 0 };
        const r = escribir('', rutas, 'PATCH', conSesion === true);
        return { ok: r.ok, status: r.ok ? 200 : 401 };
    };
    S.enviar = async (rama, valor, metodo) => {
        if (nube.caida) return { ok: false, status: 0 };
        const r = escribir(rama, valor, metodo || 'PUT', true);
        return { ok: r.ok, status: r.ok ? 200 : 401 };
    };
    S.guardar = async (rama, valor) => !nube.caida && escribir(rama, valor, 'PUT', true).ok;
    S.parchear = async (rama, valor) => !nube.caida && escribir(rama, valor, 'PATCH', true).ok;
    S.leer = async (rama, conSesion) => {
        if (nube.caida) return undefined;
        if (!motor.leer(nube.datos, { ruta: rama, auth: conSesion ? auth : A.portero, ahora: reloj.reloj.ahora }).ok) return undefined;
        const v = sacarDeNube(rama);
        return v === undefined ? null : Reglas.comoLaDevuelve(v);
    };
    return cel;
}

async function probarPedirMasSinEscanear() {
    console.log('\n--- Con la mesa ya escaneada, se pide más, se llama y se pide la cuenta sin escanear ---');
    nubeLimpia();
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const reloj = relojDelLocal();
    const cliente = celularConReglas('cliente', reloj, motor);
    const mesero = celularConReglas('mesero', reloj, motor);
    const pasa = ms => { reloj.reloj.ahora += ms; };

    // 1) El primer pedido, con un mixto y una carne a su gusto
    const L = 'Llave' + 'k'.repeat(17);
    const r1 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 7, nota: '', llave: '${L}', items: [
        { platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1, elegidas: ['p5', 'p2'] },
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, sin: ['arroz'], termino: 'jugosa', menestra: 'lenteja' }] })`);
    comprobar('el primer pedido sale, con lo que eligió de cada plato y la llave del celular', [r1.ok, r1.llave], [true, L]);
    comprobar('la llave no es el código del QR, y queda apuntada aparte', [r1.codigo !== L, (sacarDeNube('pases/' + L) || {}).codigo === r1.codigo], [true, true]);
    const guardado = Reglas.comoLaDevuelve(sacarDeNube('pedidosqr/' + r1.codigo));
    comprobar('y la nube lo guarda tal cual', [guardado.items[0].elegidas, guardado.items[1].sin, guardado.items[1].termino],
        [['p5', 'p2'], ['arroz'], 'jugosa']);

    // 2) El mesero lo escanea en la mesa (que en realidad es la 3) y lo acepta
    pasa(60000);
    mesero.corre(`Servicio.iniciar(() => {})`);
    const abierto = await mesero.corre(`Servicio.abrirPedidoQR('${r1.codigo}')`);
    comprobar('al escanearlo lo ve, y no es de ningún pase', [abierto.ok, 'cuenta' in abierto.pedido], [true, false]);
    const acepto = await mesero.corre(`Servicio.aceptarPedidoQR('${r1.codigo}', { mesa: 3, platos: [
        { platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1, elegidas: ['p5', 'p2'] },
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, sin: ['arroz'], termino: 'jugosa', menestra: 'lenteja' }] })`);
    comprobar('aceptado', acepto.ok, true);
    comprobar('a la parrilla le llegan las carnes del mixto, y a la cocina el "sin arroz"',
        [acepto.comanda.items[0].elegidas, acepto.comanda.items[1].sin, acepto.comanda.items[1].termino], [['p5', 'p2'], ['arroz'], 'jugosa']);
    const pase = sacarDeNube('pedidosqr/' + r1.codigo);
    comprobar('en el pedido quedan apuntadas la cuenta y la mesa que puso el mesero',
        [pase.sesion === acepto.comanda.sesion, pase.mesaFinal, pase.total], [true, 3, 9.5]);
    await respirar();
    comprobar('y la cuenta existe en la nube, abierta', (sacarDeNube('servicio/sesiones/' + pase.sesion) || {}).abierta, true);
    comprobar('el comensal se entera de su mesa y de lo cobrado',
        (x => [x.estado, x.mesaFinal, x.total])(await cliente.corre(`Servicio.leerPedidoQR('${r1.codigo}')`)), ['aceptado', 3, 9.5]);

    // 3) Pide más desde el mismo celular, sin QR
    pasa(5 * 60000);
    const conQR = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 3, nota: '', pase: '${r1.codigo}',
        items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }] })`);
    comprobar('con el código del QR en vez de la llave no se pide —quien lo escaneó de lejos no puede—', conQR.ok, false);
    const r2 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 3, nota: '', pase: '${L}',
        items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }] })`);
    comprobar('pide dos colas sin escanear', r2.ok, true);
    const r3 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 3, nota: '', pase: '${L}',
        items: [{ platoId: 'b1', nombre: 'Jugo de Maracuyá', precio: 1, cantidad: 1 }] })`);
    comprobar('otro mientras el primero espera, no: se le dice por qué', [r3.ok, r3.motivo], [false, 'espera']);

    await mesero.corre(`Servicio.refrescarClientes()`);
    const lista = mesero.corre(`Servicio.getDesdeLasMesas()`);
    comprobar('al mesero le aparece solo, con su mesa', lista.pedidos.map(p => [p.codigo === r2.codigo, p.donde, p.total]), [[true, 'Mesa 3', 1]]);

    const deMas = await mesero.corre(`Servicio.abrirPedidoQR('${r2.codigo}')`);
    comprobar('al abrirlo ya sabe a qué cuenta va', [deMas.ok, deMas.pedido.cuenta && deMas.pedido.cuenta.mesa], [true, 3]);
    const ok2 = await mesero.corre(`Servicio.aceptarPedidoQR('${r2.codigo}', { sesion: '${pase.sesion}', mesa: 7,
        platos: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 2 }] })`);
    comprobar('aceptado, entra a la MISMA cuenta como tanda nueva', [ok2.ok, ok2.comanda.sesion === pase.sesion, ok2.comanda.codigo],
        [true, true, 'M3b · 2 Cola personal']);
    comprobar('se cobra en la misma mesa', mesero.corre(`Servicio.cuentaDe({ mesa: 3 }).total`), 10.5);
    mesero.corre(`Servicio.yaResuelto('${r2.codigo}', 'aceptado')`);
    comprobar('y deja de salir en la lista', mesero.corre(`Servicio.getDesdeLasMesas().pedidos.length`), 0);

    // 4) Llama al mesero y pide la cuenta
    const l1 = await cliente.corre(`Servicio.llamarDesdeLaMesa('${L}', 'cuenta')`);
    comprobar('pide la cuenta', l1.ok, true);
    pasa(10000);
    comprobar('otra vez enseguida, no: espera un minuto', (await cliente.corre(`Servicio.llamarDesdeLaMesa('${L}', 'mesero')`)).motivo, 'espera');
    await mesero.corre(`Servicio.refrescarClientes()`);
    comprobar('al mesero le sale "Mesa 3 pide la cuenta"', mesero.corre(`Servicio.getDesdeLasMesas().llamadas.map(l => [l.donde, l.que])`), [['Mesa 3', 'cuenta']]);
    mesero.corre(`Servicio.atenderLlamada('${L}')`);
    await respirar();
    comprobar('"ya voy": deja de salirle', mesero.corre(`Servicio.getDesdeLasMesas().llamadas.length`), 0);
    const mio = await cliente.corre(`Servicio.leerMiMesa('${L}')`);
    comprobar('y el comensal ve que ya lo vieron', mio.visto === mio.llama.cuando, true);

    // 5) Cobrada la cuenta, ese celular ya no pide ni llama
    pasa(2 * 60000);
    mesero.corre(`Servicio.cerrarCuenta({ mesa: 3 })`);
    await respirar();
    comprobar('cobrada, la cuenta queda cerrada en la nube', (sacarDeNube('servicio/sesiones/' + pase.sesion) || {}).abierta, false);
    const r4 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 3, nota: '', pase: '${L}',
        items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] })`);
    comprobar('ya no pide con ese pase, y se le dice', [r4.ok, r4.motivo], [false, 'pase-vencido']);
    comprobar('ni llama', (await cliente.corre(`Servicio.llamarDesdeLaMesa('${L}', 'mesero')`)).motivo, 'pase-vencido');

    // 6) Cambiar el pedido antes de que lo escaneen
    const r5 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 4, nota: '', items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] })`);
    const r6 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 4, nota: '', reemplaza: '${r5.codigo}',
        items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }] })`);
    comprobar('sumar a lo que espera: un código nuevo, y el viejo retirado en el mismo paso',
        [r6.ok, sacarDeNube('pedidosqr/' + r5.codigo).estado, sacarDeNube('pedidosqr/' + r6.codigo).estado], [true, 'cancelado', 'pendiente']);
    comprobar('el mesero que escanea el viejo se entera de por qué', (await mesero.corre(`Servicio.abrirPedidoQR('${r5.codigo}')`)).motivo, 'cancelado');
    comprobar('retirar uno que espera', (await cliente.corre(`Servicio.cancelarPedidoQR('${r6.codigo}')`)).ok, true);
    const r7 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 4, nota: '', items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] })`);
    await mesero.corre(`Servicio.aceptarPedidoQR('${r7.codigo}', { mesa: 4, platos: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] })`);
    comprobar('lo ya aceptado no se retira', (await cliente.corre(`Servicio.cancelarPedidoQR('${r7.codigo}')`)).motivo, 'aceptado');
    const r8 = await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 4, nota: '', reemplaza: '${r7.codigo}',
        items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] })`);
    comprobar('y si el mesero se adelantó, sumar dice que ya lo aceptaron', r8.motivo, 'ya-aceptado');

    // Fuera de hora
    reloj.reloj.ahora = Date.UTC(2026, 11, 2, 4, 0);
    comprobar('a las 11 de la noche no se pide desde el celular',
        (await cliente.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 4, nota: '', items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] })`)).motivo, 'negado');

    comprobar('vaciar el servicio se lleva lo de las mesas', /'servicio\/clientes'/.test(String(mesero.corre(`Servicio.vaciarTodo.toString()`))), true);

    /* Si se sube el código sin publicar antes las reglas nuevas, la nube
       vieja rechaza los platos con "sin arroz". El comensal tiene que leer
       la verdad —que llame al mesero—, no un "fuera de horario" falso. */
    const viejas = JSON.parse(fuente('firebase-rules.json')).rules;
    delete viejas.pedidosqr.$codigo.items.$item.sin;
    nubeLimpia();
    const r9 = relojDelLocal();
    const conViejas = celularConReglas('cliente', r9, Reglas.crear(viejas));
    const rv = await conViejas.corre(`Servicio.crearPedidoQR({ tipo: 'mesa', mesa: 2, nota: '', items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, sin: ['arroz'] }] })`);
    comprobar('con las reglas viejas, el comensal no lee un falso "fuera de horario"', [rv.ok, rv.motivo], [false, 'rechazado-nube']);
}

/* ============================================================
   LA REVISIÓN DEL MESERO, CON LO QUE ELIGIÓ EL CLIENTE
   ============================================================ */

async function probarRevisionConLoElegido() {
    console.log('\n--- El mesero revisa lo que eligió el cliente antes de aceptarlo ---');
    const { nodo, corre } = pantallaComanda();
    const revisar = items => corre(`revisando = { clase: 'qr', codigo: 'x', mesa: 3, nombre: '', elegidas: {},
        pedido: { tipo: 'mesa', mesa: 3, items: ${JSON.stringify(items)} } }; platosDeLaRevision()`);

    let r = revisar([
        { platoId: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, sin: ['arroz', 'cebolla'], termino: 'jugosa', menestra: 'lenteja' },
        { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1, cambio: 'pat', termino: 'jugosa' }]);
    comprobar('lo elegido llega limpio: sin lo que el plato no trae ni término en la chuleta',
        r.salen.map(i => [i.platoId, i.sin, i.cambio, i.termino, i.menestra || '']),
        [['p1', ['arroz'], '', 'jugosa', 'lenteja'], ['p2', [], 'pat', '', '']]);
    corre(`pintarRevision()`);
    comprobar('y se ve debajo de cada plato', /sin arroz · jugosa · menestra de lenteja/.test(nodo('pedido-cuerpo').innerHTML), true);

    r = revisar([{ platoId: 'm1', nombre: 'Mixto 2 Carnes', precio: 6, cantidad: 1, elegidas: ['p5'] }]);
    comprobar('un mixto con una sola carne no se puede aceptar todavía', r.incompletos, [0]);
    corre(`pintarRevision()`);
    comprobar('el botón lo dice', /Escoge las carnes/.test(nodo('pedido-btns').innerHTML) && /disabled/.test(nodo('pedido-btns').innerHTML), true);
    comprobar('y ofrece escogerlas ahí mismo', /data-rev-eleg="0\|p5"/.test(nodo('pedido-cuerpo').innerHTML), true);
    corre(`elegirEnRevision(0, 'p5'); elegirEnRevision(0, 'p1')`);
    r = corre(`platosDeLaRevision()`);
    comprobar('escogidas, ya sale con sus carnes', [r.incompletos, r.salen[0].elegidas], [[], ['p5', 'p1']]);

    // Lo que no queda se recorta, y se dice
    corre(`localStorage.setItem('menu_stock', JSON.stringify({ pollo: { hay: 1, puesto: Date.now() } }))`);
    r = revisar([{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 3 }]);
    comprobar('con un pollo en la nevera, salen uno y los otros dos se dicen', [r.salen.map(i => i.cantidad), r.fuera], [[1], ['2 Pollo Asado']]);
    corre(`localStorage.removeItem('menu_stock')`);

    // La menestra que dijo el cliente viene marcada, y no se cuenta dos veces
    corre(`revisando = { clase: 'qr', codigo: 'x', mesa: 3, nombre: '', elegidas: {}, pedido: { tipo: 'mesa', mesa: 3, items: [
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, menestra: 'lenteja' },
        { platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1 }] } }`);
    corre(`pedirAceptar()`);
    comprobar('la pregunta sale con la lenteja que marcó el cliente', corre(`[pregunta.contadas.cantidad, pregunta.contadas.lenteja, pregunta.delCliente]`), [2, 1, 1]);
    comprobar('y dice que la marcó él', /El cliente marcó en su celular 1 de lenteja/.test(nodo('menestra-cuerpo').innerHTML), true);
    const mandados = corre(`paraMandar(platosConLenteja(pregunta.items, pregunta.lineas))`);
    comprobar('a la cocina, los de la mesa sin la suya: va en la cuenta de la tanda', mandados.map(i => 'menestra' in i), [false, false]);
    corre(`cerrarPregunta()`);

    // Un pedido de más de una cuenta conocida no pide mesa
    corre(`localStorage.setItem('srv_sesiones', JSON.stringify({ s9: { id: 's9', mesa: 6, nombre: '', abierta: true, creado: Date.now() } }))`);
    corre(`revisando = { clase: 'qr', codigo: 'y', cuenta: { sesion: 's9', mesa: 6, nombre: '' }, mesa: 6, nombre: '', elegidas: {},
        pedido: { tipo: 'mesa', mesa: 6, pase: 'P'.repeat(22), items: [{ platoId: 'b3', nombre: 'Cola personal', precio: 0.5, cantidad: 1 }] } }`);
    corre(`pintarRevision()`);
    const html = nodo('pedido-cuerpo').innerHTML;
    comprobar('el pedido de más dice a qué cuenta va y no pide escoger mesa', [/Mesa 6/.test(html), /Se suma a su cuenta/.test(html), /data-rev-mesa/.test(html)], [true, true, false]);
    corre(`revisando.cuenta = null; pintarRevision()`);
    comprobar('si la cuenta ya no está, avisa antes de colgárselo a una mesa', /No encuentro la cuenta de este celular/.test(nodo('pedido-cuerpo').innerHTML), true);
    revisar([{ platoId: 'j1', nombre: 'Junior de Pollo', precio: 2.5, cantidad: 1 }]);
    corre(`pintarRevision()`);
    comprobar('un plato para niño le llega dicho al mesero', /confirma que es para un niño/.test(nodo('pedido-cuerpo').innerHTML), true);
    comprobar('el mesero se entera si el cliente retiró el pedido', /cambió o retiró/.test(corre(`MOTIVO_QR.cancelado`)), true);
}

/* ============================================================
   LA CARTA DEL COMENSAL

   app.js se carga con una página de mentira: botones que solo guardan lo
   que se les escribe. Se prueba la lógica del pedido, no el dibujo.
   ============================================================ */

function pantallaCarta(espejo) {
    const guardado = {};
    const elementos = {};
    const nodo = id => elementos[id] || (elementos[id] = {
        id, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
        dataset: {}, style: {}, className: '',
        classList: (() => { const s = new Set(); return { add: c => s.add(c), remove: c => s.delete(c),
            toggle: (c, v) => (v === undefined ? (s.has(c) ? s.delete(c) : s.add(c)) : (v ? s.add(c) : s.delete(c))), contains: c => s.has(c) }; })(),
        addEventListener() {}, focus() {}, closest: () => null, querySelector: sel => nodo(id + ' ' + sel), querySelectorAll: () => []
    });
    if (espejo) guardado.menu_stock_visto = JSON.stringify(espejo);

    const ctx = vm.createContext({
        console, Date, Math, JSON, Promise, Number, String, Array, Object, isNaN, parseFloat, parseInt,
        crypto: globalThis.crypto, btoa: globalThis.btoa, URL, URLSearchParams,
        Sync: {
            activo: true, haySesion: () => false, correoSesion: () => null, uidSesion: () => null, rolSesion: () => null,
            escuchar: () => (() => {}), leer: async () => undefined, guardar: async () => false, parchear: async () => false,
            agregar: async () => true, todoONada: async () => ({ ok: true, status: 200 }),
            reclamar: async () => ({ ok: false, status: 0 }), enviar: async () => ({ ok: false, status: 0 }),
            ramaViva: () => true, desdeUltimoContacto: () => 0, fallo: () => '', salir() {}
        },
        document: { getElementById: nodo, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
                    createElement: () => nodo('tmp'), head: { appendChild() {} }, body: nodo('body'), hidden: false },
        window: { addEventListener() {} }, location: { search: '', href: 'https://x/menu/index.html' },
        navigator: {}, setInterval: () => 0, setTimeout: () => 0, clearTimeout() {}, clearInterval() {},
        confirm: () => true, alert() {}, IntersectionObserver: undefined,
        localStorage: {
            getItem: k => (k in guardado ? guardado[k] : null),
            setItem: (k, v) => { guardado[k] = String(v); },
            removeItem: k => { delete guardado[k]; }
        }
    });
    ['js/menu-data.js', 'js/store.js', 'js/servicio.js', 'js/app.js', 'js/tracker.js']
        .forEach(f => vm.runInContext(fuente(f), ctx, { filename: f }));
    vm.runInContext('CFG = Store.getConfig()', ctx);
    return { nodo, corre: e => vm.runInContext(e, ctx), guardado, ctx };
}

async function probarCartaDelComensal() {
    console.log('\n--- La carta: el comensal arma su pedido a su gusto ---');
    const { nodo, corre } = pantallaCarta({ pollo: 3 });

    corre(`agregarPlato('p1', true); agregarPlato('p1', true)`);
    comprobar('dos carnes iguales son un renglón de dos', corre(`carrito.map(l => [l.id, l.cantidad])`), [['p1', 2]]);

    // Cambiar una sola: se separa, y si no se toca nada vuelve con la otra
    const uid = corre(`carrito[0].uid`);
    corre(`abrirPlato('${uid}')`);
    comprobar('cambiar una de dos la separa', corre(`carrito.map(l => l.cantidad)`), [1, 1]);
    comprobar('y la hoja lo dice', /Cambias solo este plato/.test(nodo('plato-cuerpo').innerHTML), true);
    corre(`cancelarPlato()`);
    comprobar('cerrar sin cambiar la devuelve con la otra', corre(`carrito.map(l => l.cantidad)`), [2]);

    corre(`abrirPlato(carrito[0].uid); editandoPlato.copia.sin = ['arroz']; editandoPlato.copia.termino = 'jugosa'; listoPlato()`);
    comprobar('cambiada, queda en su propio renglón: una sin arroz y jugosa, otra como viene',
        corre(`carrito.map(l => [l.cantidad, l.sin.join(), l.termino])`), [[1, '', ''], [1, 'arroz', 'jugosa']]);
    comprobar('y se lee en el pedido', (corre(`renderCarrito()`), /sin arroz · jugosa/.test(nodo('cart-items').innerHTML)), true);

    // El mixto no entra sin carnes
    corre(`agregarPlato('m1', true)`);
    comprobar('el mixto abre su hoja en vez de entrar a ciegas', [corre(`!!editandoPlato && editandoPlato.nuevo`), corre(`carrito.some(l => l.id === 'm1')`)], [true, false]);
    corre(`listoPlato()`);
    comprobar('sin escoger las carnes no se agrega', [/Escoge 2 carnes/.test(nodo('plato-error').textContent), corre(`carrito.some(l => l.id === 'm1')`)], [true, false]);
    corre(`editandoPlato.copia.elegidas = ['p5', 'p2']; listoPlato()`);
    comprobar('con sus carnes, sí', corre(`carrito.find(l => l.id === 'm1').elegidas`), ['p5', 'p2']);

    // Lo que queda
    corre(`carrito = []; agregarPlato('p5', true); agregarPlato('p5', true); agregarPlato('p5', true); agregarPlato('p5', true)`);
    comprobar('con 3 pollos publicados, no deja pedir 4', corre(`carrito.reduce((n, l) => n + l.cantidad, 0)`), 3);
    comprobar('y dice que los tres ya están en su pedido', nodo('aviso-agotado span').textContent, 'Solo quedan 3 de pollo hoy, y ya están en tu pedido.');
    corre(`carrito = []; agregarPlato('p5', true); agregarPlato('p5', true); agregarPlato('m1', true); editandoPlato.copia.elegidas = ['p5', 'p5']`);
    comprobar('las carnes del mixto también gastan: con dos pollos ya pedidos no cabe un mixto de dos pollos',
        corre(`!!faltaDe(editandoPlato.copia, 1)`), true);
    corre(`cancelarPlato()`);

    // La tarrina se ve
    corre(`carrito = []; agregarPlato('p5', true); abrirPlato(carrito[0].uid); editandoPlato.copia.llevar = true; listoPlato(); renderCarrito()`);
    comprobar('un pollo para llevar suma su tarrina al total', corre(`totalCarrito(false)`), 3.75);
    comprobar('y la tarrina sale con su nombre', /1 Tarrina/.test(nodo('cart-items').innerHTML), true);
    corre(`carrito = []; agregarPlato('p5', true); agregarPlato('b3', true)`);
    comprobar('todo para llevar: la tarrina del pollo, no de la cola', corre(`totalCarrito(true)`), 4.25);
    corre(`pintarPaso('mesa')`);
    comprobar('y se dice en el mismo botón de "para llevar"', /\+\$0\.25 de tarrina/.test(nodo('mesa-panel').innerHTML), true);

    // Lo que se manda
    corre(`carrito = [renglon({ id: 'p1', nombre: 'Carne Asada', precio: 3.5, cantidad: 1, sin: ['arroz'], termino: 'jugosa', menestra: 'lenteja' }),
                      renglon({ id: 't1', nombre: 'Tarrina', precio: 0.25, cantidad: 1 })]`);
    comprobar('se manda limpio, y lo que no se anuncia no sale de la carta',
        corre(`platosParaMandar(carrito, false).map(i => [i.platoId, i.sin, i.termino, i.menestra])`), [['p1', ['arroz'], 'jugosa', 'lenteja']]);

    // La mesa de este celular
    corre(`recordarMesa({ codigo: '${'Q'.repeat(22)}', llave: '${'K'.repeat(22)}', tipo: 'mesa', mesa: 7, mesaFinal: 3, nombre: '', items: [], total: 9.5 })`);
    comprobar('el celular guarda su llave, no el código del QR', corre(`miMesa().llave`), 'K'.repeat(22));
    comprobar('y con ella pide lo siguiente', corre(`pedirParaMiMesa(miMesa()).pase`), 'K'.repeat(22));
    comprobar('aceptado el pedido, el celular sabe su mesa: la que puso el mesero', corre(`[miMesa().mesa, miMesa().tipo]`), [3, 'mesa']);
    corre(`localStorage.setItem('menu_config', JSON.stringify({ pedirDesde: '', pedirHasta: '' }))`);
    corre(`renderCarrito()`);
    comprobar('y lo siguiente se pide para esa mesa, sin código',
        [/Enviar a la mesa 3/.test(nodo('cart-confirmar').innerHTML), /sin mostrar ningún código/.test(nodo('cart-nota-envio').innerHTML),
         /No estoy en la mesa 3/.test(nodo('cart-nota-envio').innerHTML)], [true, true, true]);
    corre(`const m = miMesa(); m.desde = Date.now() - 7 * 3600 * 1000; guardarLocal(LLAVE_MESA, m)`);
    comprobar('pasadas las horas, se olvida sola', corre(`miMesa()`), null);

    // Volver a armar: lo de "para llevar" de todo el pedido no se pega a cada plato
    comprobar('lo que vuelve de un pedido para llevar no queda marcado plato por plato',
        corre(`deVueltaAlCarrito({ tipo: 'llevar', items: [{ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 1, llevar: true }] }).map(l => l.llevar)`), [false]);

    // La firma de un envío lleva lo elegido: otro "sin arroz" es otro pedido
    comprobar('un carrito viejo, sin nada elegido, sigue sirviendo', corre(`renglon({ id: 'p5', nombre: 'Pollo Asado', precio: 3.5, cantidad: 2 }).sin`), []);

    // La barra de abajo no inventa
    const t = fuente('js/tracker.js');
    // Lo que se le DICE al comensal, no el comentario que cuenta por qué se quitó
    const dichos = (t.match(/'[^'\n]*'|`[^`\n]*`/g) || []).join(' ');
    comprobar('la barra ya no cuenta lo que pasa en la cocina', [/STAGES/.test(t), /al fuego|últimos toques|a punto de salir/.test(dichos)], [false, false]);
    corre(`pintarTracker({ creado: Date.now() - 5 * 60000, aceptado: true, estimado: 15 })`);
    comprobar('dice cuándo se aceptó y cuánto suele tardar', nodo('order-status-text').textContent, 'Aceptado hace 5 min · suele tardar unos 15 min');
    corre(`recordarMesa({ codigo: '${'R'.repeat(22)}', llave: '${'J'.repeat(22)}', tipo: 'mesa', mesaFinal: 3, items: [], total: 1 })`);
    corre(`pintarTracker({ creado: Date.now() - 30 * 60000, aceptado: true, estimado: 15 })`);
    comprobar('y si pasa de eso, ofrece llamar al mesero', /llama al mesero/.test(nodo('order-status-text').textContent), true);
    corre(`pintarTracker({ creado: Date.now() - 50 * 60000, aceptado: true, estimado: 15 })`);
    comprobar('pero no le pregunta toda la noche: ya comió', nodo('order-status-text').textContent, 'Pide más, llama al mesero o pide la cuenta');
}

/* ============================================================
   EL COMENSAL SIEMPRE PUEDE PEDIR OTRA VEZ

   "Cuando el pedido está tomado y quiere pedir de nuevo, ya no deja."
   Cada una de estas es una forma en la que un celular se quedaba
   atascado, o en la que la cocina hacía dos veces lo mismo.
   ============================================================ */

async function probarQueElComensalSiemprePuedePedir() {
    console.log('\n--- El comensal siempre puede pedir otra vez ---');
    const COD = 'V'.repeat(22), LLA = 'L'.repeat(22);
    const chuleta = { platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 1 };

    /** Un celular con la nube que se le diga: `pedidos` es pedidosqr/, `deja` decide cada envío. */
    const celularConNube = (pedidos, deja) => {
        const c = pantallaCarta();
        const mandados = [];
        c.ctx.Sync.leer = async ruta => {
            const m = /^pedidosqr\/([^/]+)(\/estado)?$/.exec(ruta);
            if (m) { const p = pedidos[m[1]]; return p ? (m[2] ? p.estado : p) : null; }
            return null;
        };
        c.ctx.Sync.todoONada = async rutas => {
            mandados.push(rutas);
            return deja(rutas, mandados.length) ? { ok: true, status: 200 } : { ok: false, status: 401 };
        };
        c.guardado.menu_config = JSON.stringify({ pedirDesde: '', pedirHasta: '' });
        c.corre('CFG = Store.getConfig()');
        const platosDe = rutas => { const p = rutas[Object.keys(rutas).find(k => /^pedidosqr\/[^/]+$/.test(k))]; return p.items.map(i => i.cantidad + ' ' + i.nombre); };
        return Object.assign(c, { mandados, platosDe });
    };
    const esperando = (c, mas) => c.corre(`guardarLocal(LLAVE_QR, ${JSON.stringify(Object.assign({
        clase: 'qr', codigo: COD, tipo: 'mesa', mesa: 4, nombre: '', pase: '', llave: LLA, items: [chuleta], nota: '',
        total: 4, enviado: Date.now() - 60000, estado: 'pendiente' }, mas))})`);
    const asienta = () => new Promise(r => setTimeout(r, 5));      // lo que el botón deja andando solo
    const reemplazaAlgo = rutas => Object.keys(rutas).some(k => /\/estado$/.test(k));

    // 1. Se vació el servicio con el pedido esperando: antes, nunca más podía pedir
    let c = celularConNube({}, rutas => !reemplazaAlgo(rutas));
    esperando(c);
    c.corre(`agregarPlato('b3', true)`);
    c.corre(`confirmarPedido()`); await asienta();
    comprobar('si el que esperaba ya no existe, lo nuevo sale igual a la segunda', c.mandados.length, 2);
    comprobar('con lo de antes también, que el cliente no lo quitó', c.platosDe(c.mandados[1]).sort(), ['1 Chuleta', '1 Cola personal']);
    comprobar('y sin volver a nombrar al que ya no está', reemplazaAlgo(c.mandados[1]), false);
    comprobar('el celular se queda con el nuevo', c.corre(`[pedidoQueEspera().codigo !== '${COD}', carrito.length]`), [true, 0]);

    // 2. Se lo rechazaron y él suma algo: sale lo nuevo, no lo rechazado
    c = celularConNube({ [COD]: { estado: 'rechazado', creado: Date.now() } }, rutas => !reemplazaAlgo(rutas));
    esperando(c);
    c.corre(`agregarPlato('b3', true)`);
    await c.corre(`enviarConQR({ tipo: 'mesa', mesa: 4, nombre: '', pase: '', reemplaza: pedidoQueEspera(), juntar: true })`);
    comprobar('si se lo rechazaron, sale solo lo nuevo', c.platosDe(c.mandados[1]), ['1 Cola personal']);

    // 3. Sin saber qué pasó, no se inventa: se queda todo como estaba
    c = celularConNube({}, () => false);
    c.ctx.Sync.leer = async () => undefined;
    esperando(c);
    c.corre(`agregarPlato('b3', true)`);
    await c.corre(`enviarConQR({ tipo: 'mesa', mesa: 4, nombre: '', pase: '', reemplaza: pedidoQueEspera(), juntar: true })`);
    comprobar('sin internet no se pierde ni lo que esperaba ni lo nuevo', c.corre(`[pedidoQueEspera().codigo, carrito.length]`), [COD, 1]);
    comprobar('y se le dice que revise su conexión', /Revisa tu conexión/.test(c.nodo('aviso-agotado span').textContent), true);

    // 4. El mesero se lo anotó de palabra: se quita, y lo siguiente no lo repite
    c = celularConNube({ [COD]: { estado: 'pendiente', creado: Date.now() } }, () => true);
    c.ctx.Sync.reclamar = async () => ({ ok: true, status: 200 });
    esperando(c);
    await c.corre(`yaMeLoAnoto()`);
    comprobar('"ya me lo anotó" suelta el pedido', c.corre(`pedidoQueEspera()`), null);
    c.corre(`agregarPlato('b3', true)`);
    c.mandados.length = 0;
    await c.corre(`enviarConQR({ tipo: 'mesa', mesa: 4 })`);
    comprobar('y lo siguiente sale sin la chuleta otra vez', c.platosDe(c.mandados[0]), ['1 Cola personal']);

    // 5. La cuenta ya se cobró: se le pregunta la mesa, no se le dice que no
    c = celularConNube({}, rutas => !Object.keys(rutas).some(k => /servicio\/clientes/.test(k)));
    c.corre(`recordarMesa({ codigo: '${COD}', llave: '${LLA}', tipo: 'mesa', mesaFinal: 4, items: [], total: 4 }); agregarPlato('b3', true)`);
    await c.corre(`enviarConQR(pedirParaMiMesa(miMesa()))`);
    comprobar('con la cuenta cerrada se olvida la mesa y se pregunta otra vez',
        [c.corre(`miMesa()`), c.nodo('mesa-modal').classList.contains('open'), /ya se cerró/.test(c.nodo('mesa-panel').innerHTML)], [null, true, true]);
    comprobar('lo que eligió sigue ahí', c.corre(`carrito.length`), 1);
    c.corre(`enviarPedido(4)`); await asienta();
    comprobar('y al tocar la mesa, sale', c.corre(`[pedidoQueEspera().mesa, carrito.length]`), [4, 0]);

    // 6. Con la mesa aceptada, pedir más es un toque: sin preguntar nada
    c = celularConNube({}, () => true);
    c.corre(`recordarMesa({ codigo: '${COD}', llave: '${LLA}', tipo: 'mesa', mesaFinal: 4, items: [], total: 4 }); agregarPlato('b3', true); confirmarPedido()`);
    comprobar('con la mesa aceptada no se abre ninguna ventana', c.nodo('mesa-modal').classList.contains('open'), false);
    comprobar('y va con su llave', Object.keys(c.mandados[0]).some(k => k === 'servicio/clientes/' + LLA + '/pedido'), true);

    // 7. El celular con el reloj adelantado
    c = celularConNube({ [COD]: { estado: 'pendiente', creado: Date.now() - 50 * 60000 } }, () => true);
    esperando(c);
    await c.corre(`refrescarEstado(leerLocal(LLAVE_QR, null))`);
    comprobar('un reloj 50 minutos adelantado no da por vencido lo recién mandado', c.corre(`pedidoQueEspera() && pedidoQueEspera().estado`), 'pendiente');

    // 8. Ya no está: se dice, y la barra lleva a resolverlo
    c = celularConNube({}, () => true);
    esperando(c, { enviado: Date.now() - 5000 });
    await c.corre(`refrescarEstado(leerLocal(LLAVE_QR, null))`);
    comprobar('recién mandado, no se da por perdido', c.corre(`leerLocal(LLAVE_QR, null).estado`), 'pendiente');
    esperando(c);
    await c.corre(`refrescarEstado(leerLocal(LLAVE_QR, null))`);
    comprobar('al rato sí, y no se queda esperando para siempre', [c.corre(`leerLocal(LLAVE_QR, null).estado`), c.corre(`pedidoQueEspera()`)], ['perdido', null]);
    comprobar('la barra lo dice', /ya no está/.test(c.nodo('order-status-text').textContent), true);
    c.corre(`volverAArmar()`);
    comprobar('y se rearma con lo que tenía', c.corre(`carrito.map(l => l.id)`), ['p2']);

    // 9. Lo de otro día no estorba
    esperando(c, { enviado: Date.now() - 20 * 3600000 });
    c.corre(`soltarLoViejo()`);
    comprobar('un pedido de ayer se suelta solo', c.corre(`leerLocal(LLAVE_QR, null)`), null);

    // 10. Aceptado mientras mira la carta: se le dice y no se le tapa nada
    c = celularConNube({ [COD]: { estado: 'aceptado', creado: Date.now(), mesaFinal: 4, total: 4 } }, () => true);
    esperando(c);
    await c.corre(`refrescarEstado(leerLocal(LLAVE_QR, null))`);
    comprobar('aceptado: cinta verde, sin ventana, y la mesa queda en el celular',
        [/confirmó tu pedido/.test(c.nodo('aviso-agotado span').textContent), c.nodo('qr-modal').classList.contains('open'), c.corre(`miMesa().mesa`), c.corre(`leerLocal(LLAVE_QR, null)`)],
        [true, false, 4, null]);
    c = celularConNube({ [COD]: { estado: 'aceptado', creado: Date.now(), mesaFinal: 4, total: 4, fuera: '1 Costilla' } }, () => true);
    esperando(c);
    await c.corre(`refrescarEstado(leerLocal(LLAVE_QR, null))`);
    comprobar('si faltó un plato, eso sí se le abre', [c.nodo('qr-modal').classList.contains('open'), /No había: 1 Costilla/.test(c.nodo('qr-papel').innerHTML)], [true, true]);

    // ---- Lo que se lee en cada momento ----
    c = celularConNube({}, () => true);
    c.corre(`pintarGuia()`);
    comprobar('al entrar se ven los tres pasos', [c.nodo('como-pedir').hidden, /Muéstrale el código al mesero/.test(c.nodo('como-pedir').innerHTML)], [false, true]);
    esperando(c);
    c.corre(`agregarPlato('b3', true); ponerAlDia(); renderCarrito()`);
    comprobar('con un pedido esperando se quitan', c.nodo('como-pedir').hidden, true);
    comprobar('la barra dice lo que falta', c.nodo('order-status-text').textContent, 'Falta mostrarle el código al mesero');
    comprobar('el pedido enseña lo que ya va', /Ya pedido, falta que el mesero escanee/.test(c.nodo('cart-items').innerHTML) && /1 Chuleta/.test(c.nodo('cart-items').innerHTML), true);
    comprobar('y el total es el de todo', c.nodo('cart-modal-total').textContent, '$4.50');
    comprobar('la pantalla del código no dice que ya se envió', c.corre(`TEXTOS_QR.pendiente.join(' ')`).includes('enviado'), false);
    esperando(c, { pase: LLA, enviado: Date.now() - 5 * 60000 });
    c.corre(`pintarBarra()`);
    comprobar('si el mesero no lo acepta, la barra ofrece llamarlo', /Toca y llámalo/.test(c.nodo('order-status-text').textContent), true);

    // ---- Fuera de hora ----
    c = celularConNube({}, () => true);
    const enUnRato = d => { const x = new Date(Date.now() + (c.corre('Store.getConfig().husoLocal') || 0) * 3600000 + d * 60000); return `${x.getUTCHours()}:${String(x.getUTCMinutes()).padStart(2, '0')}`; };
    c.guardado.menu_config = JSON.stringify({ pedirDesde: enUnRato(60), pedirHasta: enUnRato(90) });
    c.corre(`CFG = Store.getConfig(); agregarPlato('b3', true); renderCarrito(); pintarGuia()`);
    comprobar('fuera de hora el botón lo dice y no se toca', [c.nodo('cart-confirmar').disabled, /Se puede pedir desde/.test(c.nodo('cart-confirmar').innerHTML)], [true, true]);
    comprobar('y la carta lo dice al entrar', /se pide de/.test(c.nodo('como-pedir').innerHTML), true);
    comprobar('lo que eligió no se pierde', c.corre(`carrito.length`), 1);

    // ---- Lo que se ofrece ----
    c = celularConNube({}, () => true);
    c.corre(`agregarPlato('p2', true)`);
    const ofrece = () => c.corre(`sugerencias().map(p => [p.id, Servicio.estacionDe(p.id) === 'barra', (p.guarnicion || []).join()])`);
    comprobar('sin bebida, lo primero que se ofrece es algo de tomar', ofrece()[0][1], true);
    const trae = c.corre(`Servicio.guarnicionDe('p2')`);
    comprobar('y nunca lo que el plato ya trae', ofrece().filter(x => x[2] && trae.includes(x[2])), []);
    c.corre(`agregarPlato('b3', true)`);
    comprobar('con la bebida puesta, no se le ofrece otra', ofrece().some(x => x[1]), false);

    // ---- Los platos para niños, escondidos ----
    c.corre(`renderNav(Store.getMenuPublico()); renderMenu(Store.getMenuPublico())`);
    const carta = c.nodo('menu-body').innerHTML;
    comprobar('no salen en las categorías de arriba', /unior|niñ/i.test(c.nodo('menu-nav').innerHTML), false);
    comprobar('en la carta van al final de todo, cerrados', [carta.lastIndexOf('<section') < carta.indexOf('id="ninos"'), /<details class="ninos" id="ninos" >/.test(carta)], [true, true]);
    comprobar('ningún junior sale antes de ese aviso', /Junior/.test(carta.slice(0, carta.indexOf('id="ninos"'))), false);
    comprobar('y dice que son solo para niños', /solo para niños/.test(carta), true);
    comprobar('no se sugieren ni entran en la ruleta', [c.corre(`sugerencias().some(p => p.id[0] === 'j')`), c.corre(`Store.getPlatosPublicos().some(p => p.id[0] === 'j')`)], [false, false]);
    c.corre(`carrito = []; agregarPlato('j1', true); renderCarrito()`);
    comprobar('en el pedido se lee que es porción para niño', /porción para niño/.test(c.nodo('cart-items').innerHTML), true);
    comprobar('y si solo pidió eso, se le recuerda su plato', /¿Y para ti\?/.test(c.nodo('cart-items').innerHTML), true);
    c.corre(`agregarPlato('p2', true); renderCarrito()`);
    comprobar('con un plato grande ya no', /¿Y para ti\?/.test(c.nodo('cart-items').innerHTML), false);

    // ---- El botón del plato lleva la cuenta ----
    c.corre(`carrito = []; agregarPlato('p2', true); agregarPlato('p2', true)`);
    comprobar('el plato dice cuántos lleva', /2 en tu pedido/.test(c.corre(`botonPlato(Store.findPlato('p2'))`)), true);
    c.corre(`quitarPlato('p2')`);
    comprobar('y deja quitar uno ahí mismo', c.corre(`carrito.map(l => l.cantidad)`), [1]);
    c.corre(`quitarPlato('p2')`);
    comprobar('el último vuelve a "Agregar"', /Agregar/.test(c.corre(`botonPlato(Store.findPlato('p2'))`)) && c.corre(`carrito.length`) === 0, true);

    // La cinta de avisos se ve con cualquier ventana abierta
    const css = fuente('css/style.css');
    const zDe = sel => Math.max(0, ...[...css.matchAll(new RegExp('(?:^|\\n)' + sel.replace('.', '\\.') + ' \\{([^}]*)\\}', 'g'))]
        .map(m => Number((/z-index:\s*(\d+)/.exec(m[1]) || [])[1] || 0)));
    comprobar('los avisos salen por encima de cualquier ventana',
        ['.cart-overlay', '.mesa-overlay', '.plato-overlay', '.comanda-overlay'].map(s => zDe(s) > 0 && zDe(s) < zDe('.aviso-agotado')), [true, true, true, true]);
}

/* ============================================================
   CORREGIR UNA TANDA: HASTA CUÁNDO, QUÉ Y QUIÉN

   Tres minutos para cambiarlo todo. Después, todo solo si la tanda va
   de quinta para atrás en la cola del parrillero; si no, únicamente los
   acompañantes. La pantalla esconde los botones, pero quien decide es la
   nube: aquí se le pregunta a ella, como si el cambio llegara por fuera
   de la página. A cada pregunta de estas también contestó igual el motor
   de Firebase (el emulador oficial).
   ============================================================ */

const LA_HORA = { '.sv': 'timestamp' };

const filaDe = (uid, platoId, mas) => Object.assign({
    uid, platoId, nombre: platoId, precio: 4, cantidad: 1, estacion: 'asador',
    cambio: '', termino: '', llevar: false, nota: '' }, mas);

const filasDe = (cuantas, platoId, letra) =>
    Array.from({ length: cuantas }, (_, i) => filaDe((letra || 'a') + i, platoId));

/** Las cinco mesas del ejemplo del dueño, y una sexta. `min` es hace cuánto se mandaron. */
function lasSeisMesas(ahora) {
    const tanda = (id, mesa, items, min) => ({
        id, mesa, sesion: 's' + mesa, tanda: 0, items, creado: ahora - min * 60000, enviado: ahora - min * 60000,
        estado: 'nuevo', sacado: false, parrilla: true, codigo: 'M' + mesa });
    return {
        k3: tanda('k3', 3, filasDe(3, 'p2').concat(filasDe(2, 'p5', 'b')), 20),
        k2: tanda('k2', 2, filasDe(2, 'p5'), 19),
        k5: tanda('k5', 5, filasDe(5, 'p1'), 18),
        k8: tanda('k8', 8, filasDe(1, 'p5'), 17),
        k1: tanda('k1', 1, filasDe(3, 'p2'), 16),
        k6: tanda('k6', 6, filasDe(2, 'p2'), 15)
    };
}

function probarLimitesEnUnSoloSitio() {
    console.log('\n--- Los minutos y las posiciones protegidas, escritos una sola vez ---');
    const L = require('./poner-limites.js');
    const reglas = JSON.parse(fuente('firebase-rules.json')).rules;
    comprobar('las reglas llevan los mismos números que menu-data.js (si no: node scripts/poner-limites.js)',
        L.desajustes(reglas, L.leerDatos()), []);
    comprobar('y si alguien cambia uno sin pasarlo a las reglas, se nota',
        [L.desajustes(reglas, Object.assign(L.leerDatos(), { minutos: 5 })).length > 0,
         L.desajustes(reglas, Object.assign(L.leerDatos(), { protegidas: 3 })).length > 0], [true, true]);

    const { corre } = celular('mesero');
    comprobar('los dos se leen de menu-data.js', corre(`[RESTAURANTE.minutosCambioTotal, RESTAURANTE.colaProtegida]`), [3, 4]);

    /* La nube no lee el menú: sabe qué se cocina por la primera letra del
       identificador. Un plato con la letra cambiada se podría quitar de
       la parrilla a media asada, o dejaría trabada una bebida. */
    comprobar('lo que se puede tocar siempre es lo mismo para la pantalla y para la nube, plato por plato',
        corre(`MENU.flatMap(c => c.platos).filter(p => Servicio.editableSiempre(p.id) !== /^[brtx]/.test(p.id)).map(p => p.id)`), []);
    comprobar('y también lo que se vende de la tienda', corre(`Servicio.editableSiempre('x_pilsener')`), true);
}

function probarReglasDeCorregir() {
    console.log('\n--- Corregir una tanda: lo que contesta la nube, venga de donde venga ---');
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const A = cuentasDelEquipo();
    const T = A_LAS_7;
    let base = { servicio: { comandas: lasSeisMesas(T) } };
    const DELANTE = ['k3', 'k2', 'k5', 'k8'];
    const pollos = n => filasDe(n, 'p5');

    let veces = 0;
    /** Un cambio con su apunte, como lo manda la comanda. `delante`: las cuatro que dice tener por delante. */
    const corregir = (id, cambios, delante, rol, ahora) => {
        const quien = rol || 'mesero', e = 'e' + (++veces);
        return motor.escribir(base, { ruta: 'servicio/comandas/' + id, metodo: 'PATCH', auth: A[quien], ahora: ahora || T,
            valor: Object.assign({}, cambios, { edicion: e, ['ediciones/' + e]: Object.assign(
                { cuando: LA_HORA, quien: A[quien].uid, cambios: [{ antes: 'Chuleta', ahora: 'Pollo Asado', donde: 'asador' }] },
                delante ? { delante: Object.fromEntries(delante.map((d, i) => ['abcdefghi'[i], d])) } : {}) }) }).ok;
    };
    /** Un retoque tal cual, sin apunte. */
    const retocar = (id, cambios, rol) =>
        motor.escribir(base, { ruta: 'servicio/comandas/' + id, valor: cambios, metodo: 'PATCH', auth: rol ? A[rol] : A.mesero, ahora: T }).ok;

    // La quinta de la cola
    comprobar('en la posición 5 cambian las chuletas por pollos el mesero, el asador y el gerente',
        ['mesero', 'parrilla', 'gerente'].map(q => corregir('k1', { items: pollos(3) }, DELANTE, q)), [true, true, true]);
    comprobar('la cocina, el que sirve y una cuenta de fuera, no',
        ['cocina', 'servir', 'extrano'].map(q => corregir('k1', { items: pollos(3) }, DELANTE, q)), [false, false, false]);
    comprobar('hay que decir qué cuatro van delante: ni ninguna, ni tres, ni en desorden',
        [corregir('k1', { items: pollos(3) }), corregir('k1', { items: pollos(3) }, DELANTE.slice(0, 3)),
         corregir('k1', { items: pollos(3) }, ['k2', 'k3', 'k5', 'k8'])], [false, false, false]);
    comprobar('la cuarta no pasa por quinta repitiendo una, poniendo delante a una de atrás ni inventándola',
        [corregir('k8', { items: filasDe(1, 'p2') }, ['k3', 'k2', 'k5', 'k5']),
         corregir('k8', { items: filasDe(1, 'p2') }, ['k3', 'k2', 'k5', 'k1']),
         corregir('k8', { items: filasDe(1, 'p2') }, ['k3', 'k2', 'k5', 'nada'])], [false, false, false]);

    // La primera: la proteína, por ningún lado
    const PROTEINA = {
        'el plato': { 'items/0/platoId': 'p5' }, 'su nombre': { 'items/0/nombre': 'Pollo Asado' },
        'cuántos son': { 'items/0/cantidad': 3 }, 'el término': { 'items/0/termino': 'jugosa' },
        'las carnes del mixto': { 'items/0/elegidas': ['p1', 'p5'] }, 'quitar un plato': { 'items/0': null },
        'quitarlos todos': { items: null }, 'la fila entera': { 'items/0': filaDe('a0', 'p5') },
        'volverla una cola': { 'items/0': filaDe('a0', 'b3') }, 'agregar otra chuleta': { 'items/5': filaDe('z', 'p2') },
        'la lista entera': { items: pollos(3) }
    };
    comprobar('en la posición 1 la proteína no se toca de ninguna forma',
        Object.keys(PROTEINA).filter(k => corregir('k3', PROTEINA[k]) || corregir('k3', PROTEINA[k], DELANTE)), []);
    comprobar('ni con la cuenta del gerente',
        Object.keys(PROTEINA).filter(k => corregir('k3', PROTEINA[k], null, 'gerente')), []);
    comprobar('ni volviendo a escribir la comanda entera, o la rama',
        [motor.escribir(base, { ruta: 'servicio/comandas/k3', valor: Object.assign({}, base.servicio.comandas.k3, { items: pollos(3) }), metodo: 'PUT', auth: A.gerente, ahora: T }).ok,
         motor.escribir(base, { ruta: 'servicio/comandas', valor: { k3: Object.assign({}, base.servicio.comandas.k3, { items: pollos(3) }) }, metodo: 'PATCH', auth: A.gerente, ahora: T }).ok], [false, false]);
    comprobar('ni moviendo la hora en que se envió, ni diciendo que no va a la parrilla',
        [retocar('k3', { enviado: T }), retocar('k3', { enviado: LA_HORA }, 'gerente'), retocar('k3', { parrilla: false })], [false, false, false]);

    // Los acompañantes, sí
    comprobar('los acompañantes sí: otra menestra, sin ensalada, solo patacones, la cuenta de la mesa',
        [corregir('k3', { 'items/0/menestra': 'frejol', 'items/0/uid': 'a0' }),
         corregir('k3', { 'items/1/sin': ['ensalada'], 'items/1/uid': 'a1' }),
         corregir('k3', { 'items/1/cambio': 'pat', 'items/1/sin': null, 'items/1/menestra': null, 'items/1/uid': 'a1' }),
         corregir('k3', { menestra: { frejol: 3, lenteja: 0 } })], [true, true, true, true]);
    comprobar('si esa fila ya es de otro plato, no: se corrigió mientras tanto',
        corregir('k3', { 'items/1/sin': ['arroz'], 'items/1/uid': 'otro' }), false);
    comprobar('una bebida se agrega sin apuntar nada', retocar('k3', { 'items/5': filaDe('z', 'b3', { estacion: 'barra' }) }), true);
    comprobar('un acompañante que cambia sin dejar constancia no entra, ni firmado por otro, ni con otra hora',
        [retocar('k3', { 'items/0/menestra': 'frejol' }),
         retocar('k3', { 'items/0/menestra': 'frejol', edicion: 'x', 'ediciones/x': { cuando: LA_HORA, quien: A.parrilla.uid, cambios: [{ antes: 'a', ahora: 'b', donde: 'asador' }] } }),
         retocar('k3', { 'items/0/menestra': 'frejol', edicion: 'x', 'ediciones/x': { cuando: T - 1e6, quien: A.mesero.uid, cambios: [{ antes: 'a', ahora: 'b', donde: 'asador' }] } })],
        [false, false, false]);

    // ANULAR, sacar y entregar: como siempre
    const anula = { estado: 'anulado', anulado: T, motivo: 'mal tomado' };
    comprobar('anular sigue igual: el gerente, el mesero y el asador sí; la cocina, el que sirve y uno de fuera no',
        ['gerente', 'mesero', 'parrilla', 'cocina', 'servir', 'extrano'].map(q => retocar('k3', anula, q)), [true, true, true, false, false, false]);
    comprobar('entregar es de la cocina, y «Ya lo saqué» del asador',
        [retocar('k3', { estado: 'entregado', entregado: T }, 'cocina'), retocar('k3', { sacado: true }, 'parrilla'), retocar('k3', { sacado: true }, 'mesero')],
        [true, true, false]);

    // Sale la primera y todas suben un puesto
    base.servicio.comandas.k3.sacado = true;
    comprobar('sale la mesa 3 y la mesa 1 queda de cuarta: con la cola que veía antes, ya no entra',
        corregir('k1', { items: pollos(3) }, DELANTE), false);
    comprobar('pero sus acompañantes sí', corregir('k1', { 'items/0/sin': ['ensalada'], 'items/0/uid': 'a0' }), true);
    comprobar('y la mesa 6, que ahora es la quinta, se cambia entera', corregir('k6', { items: pollos(2) }, ['k2', 'k5', 'k8', 'k1']), true);
    comprobar('la que ya salió no cambia ni los acompañantes; una cola sí',
        [corregir('k3', { 'items/0/menestra': 'frejol', 'items/0/uid': 'a0' }), retocar('k3', { 'items/5': filaDe('z', 'b3') })], [false, true]);
    base.servicio.comandas.k3.estado = 'entregado';
    comprobar('entregada, lo mismo', [corregir('k3', { 'items/0/sin': ['arroz'], 'items/0/uid': 'a0' }), retocar('k3', { 'items/5': filaDe('z', 'b3') })], [false, true]);
    base.servicio.comandas.k3.estado = 'anulado';
    comprobar('anulada, nada', [corregir('k3', { 'items/0/sin': ['arroz'], 'items/0/uid': 'a0' }), retocar('k3', { 'items/5': filaDe('z', 'b3') })], [false, false]);

    // Los tres minutos, con el reloj de la nube
    base = { servicio: { comandas: lasSeisMesas(T) } };
    comprobar('a los 2:59 se cambia todo, esté donde esté; a los 3:01 ya no',
        [corregir('k3', { items: pollos(3) }, null, null, T - 20 * 60000 + 179000), corregir('k3', { items: pollos(3) }, null, null, T - 20 * 60000 + 181000)], [true, false]);
    comprobar('la hora que cuenta es la de envío, no la que diga el celular',
        (base.servicio.comandas.k8.creado = T, corregir('k8', { items: filasDe(1, 'p2') })), false);

    const nueva = (enviado, mas) => Object.assign({}, lasSeisMesas(T).k1, { id: 'kz', enviado }, mas);
    const manda = (id, v, rol) => motor.escribir(base, { ruta: 'servicio/comandas/' + id, valor: v, metodo: 'PUT', auth: A[rol || 'mesero'], ahora: T }).ok;
    const vieja = nueva(LA_HORA); delete vieja.enviado; delete vieja.parrilla;
    comprobar('la hora de envío la pone la nube: con otra, el pedido no entra',
        [manda('kz', nueva(LA_HORA)), manda('kz', nueva(T + 9e6)), manda('kz', nueva(T - 9e6))], [true, false, false]);
    comprobar('un celular con la página de antes sigue pudiendo pedir', manda('kz', vieja), true);
    comprobar('y ese pedido se corrige en sus acompañantes, no en su proteína', (() => {
        base.servicio.comandas.kv = Object.assign({}, vieja, { id: 'kv' });
        return [corregir('kv', { 'items/0/sin': ['arroz'], 'items/0/uid': 'a0' }), corregir('kv', { items: pollos(3) })];
    })(), [true, false]);

    // El reloj con el que cada celular se pone en hora
    comprobar('cada cuenta pregunta la hora en su propio renglón, y nadie de fuera',
        [['mesero', 'mesero'], ['mesero', 'cocina'], ['extrano', 'extrano']].map(([q, de]) =>
            motor.escribir({}, { ruta: 'reloj/' + A[de].uid, valor: LA_HORA, metodo: 'PUT', auth: A[q], ahora: T }).ok), [true, false, false]);
}

/* ---- El ejemplo de las cinco mesas, de celular a celular ---- */

/**
 * sync.js de verdad, con una red de mentira y el tiempo movido a mano.
 * `red.contesta(url, opciones)` decide qué devuelve cada petición; si no
 * devuelve nada, la petición se queda colgada hasta que la corten.
 */
function redDeMentira(portero) {
    const red = { ahora: 1e12, pedidas: [], abiertos: [], tareas: [], contesta: () => ({ status: 200, texto: 'null' }) };
    let n = 0;
    const FechaMovible = class extends Date { static now() { return red.ahora; } };
    const programar = (f, ms, cada) => { red.tareas.push({ id: ++n, f, en: red.ahora + (ms || 0), cada }); return n; };
    const quitar = id => { red.tareas = red.tareas.filter(x => x.id !== id); };
    const vista = { hidden: false, oyentes: [], addEventListener: (ev, f) => vista.oyentes.push(f) };

    /** Pasa el tiempo, disparando lo que toque en su momento. */
    red.pasa = async ms => {
        const fin = red.ahora + ms;
        await new Promise(r => setImmediate(r));       // que salga lo que se acaba de pedir
        for (;;) {
            const toca = red.tareas.filter(x => x.en <= fin).sort((a, b) => a.en - b.en)[0];
            if (!toca) break;
            red.ahora = Math.max(red.ahora, toca.en);
            if (toca.cada) toca.en += toca.cada; else quitar(toca.id);
            toca.f();
            await new Promise(r => setImmediate(r));
        }
        red.ahora = fin;
        await new Promise(r => setImmediate(r));
    };
    red.mira = () => { vista.hidden = false; vista.oyentes.forEach(f => f()); };

    const guardado = { menu_sync_sesion: JSON.stringify({ idToken: 'uno', refreshToken: 'r', expira: red.ahora + 9e9, correo: 'm@carbon.local', uid: 'u' }) };
    const ctx = vm.createContext({
        console, Date: FechaMovible, Math, JSON, Promise, Number, String, Object, Infinity, encodeURIComponent, AbortController,
        FIREBASE: { databaseURL: 'https://nube', apiKey: 'k' }, PORTERO: portero,
        document: vista,
        setTimeout: (f, ms) => programar(f, ms), clearTimeout: quitar,
        setInterval: (f, ms) => programar(f, ms, ms), clearInterval: quitar,
        localStorage: { getItem: k => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; }, removeItem: k => { delete guardado[k]; } },
        fetch: (url, o) => new Promise((si, no) => {
            red.pedidas.push({ url, metodo: (o && o.method) || 'GET', a: red.ahora });
            if (o && o.signal) o.signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' })));
            const dar = r => si({ ok: r.status === 200, status: r.status, text: async () => r.texto, json: async () => JSON.parse(r.texto) });
            const r = red.contesta(url, o || {}, dar);
            if (r) dar(r);
        }),
        EventSource: class {
            constructor(url) { this.url = url; this.oye = {}; this.viva = true; red.abiertos.push(this); }
            addEventListener(ev, f) { this.oye[ev] = f; }
            close() { this.viva = false; }
        }
    });
    vm.runInContext(fuente('js/sync.js') + ';globalThis.Sync = Sync', ctx);
    red.Sync = ctx.Sync;
    red.vivos = () => red.abiertos.filter(x => x.viva);
    return red;
}

async function probarLaRedQueSeQuedaMuda() {
    console.log('\n--- Un canal mudo se nota y se cambia; un envío no se queda haciendo fila ---');
    const llegado = [];
    const red = redDeMentira();
    red.Sync.escuchar('servicio/comandas', d => llegado.push(d), true);
    await red.pasa(10);
    const primero = red.vivos()[0];
    primero.onopen();

    // Tres minutos tranquilos, con el "sigo aquí" de cada 30 segundos
    for (let i = 0; i < 6; i++) { await red.pasa(30000); primero.oye['keep-alive']({}); }
    comprobar('sin pedidos pero con latido, el canal no se toca', [red.abiertos.length, primero.viva], [1, true]);

    await red.pasa(50000);
    comprobar('45 segundos sin ni un latido: se tira y se abre otro', [primero.viva, red.vivos().length], [false, 1]);
    comprobar('y mientras no abre, la pantalla sabe que no recibe', red.Sync.ramaViva('servicio/comandas'), false);

    const segundo = red.vivos()[0];
    segundo.onopen();
    segundo.oye.put({ data: JSON.stringify({ path: '/', data: { a: 1 } }) });
    primero.oye.put({ data: JSON.stringify({ path: '/', data: { vieja: 1 } }) });
    comprobar('con el nuevo llega todo, y el muerto ya no pinta nada', llegado, [{ a: 1 }]);

    await red.pasa(16000);
    red.abiertos.length = 0;
    segundo.onerror();
    await red.pasa(1100);
    const tercero = red.vivos()[0];
    await red.pasa(21000);
    comprobar('uno que no termina de abrir tampoco se espera para siempre', [tercero.viva, red.vivos().length], [false, 1]);

    // El celular dormido media hora: al encenderlo no se espera al turno
    const cuarto = red.vivos()[0];
    cuarto.onopen();
    red.ahora += 30 * 60000;
    red.mira();
    await red.pasa(0);
    comprobar('al encender la pantalla se revisa en el acto', cuarto.viva, false);

    red.contesta = url => /securetoken/.test(url)
        ? { status: 200, texto: JSON.stringify({ id_token: 'dos', refresh_token: 'r', expires_in: '3600', user_id: 'u' }) } : { status: 200, texto: 'null' };
    red.vivos()[0].oye.auth_revoked();
    await red.pasa(10);
    comprobar('si vence el permiso del canal, sigue con uno nuevo', /auth=dos/.test((red.vivos()[0] || {}).url || ''), true);

    /* El envío que se queda sin sitio: la conexión se la cede el canal */
    const fila = redDeMentira();
    fila.Sync.escuchar('servicio/comandas', () => {}, true);
    fila.Sync.escuchar('servicio/llamadas', () => {}, true);
    await fila.pasa(10);
    fila.vivos().forEach(x => x.onopen());
    let suelta = null;
    fila.contesta = (url, o, dar) => { suelta = dar; };
    let r = null;
    fila.Sync.enviar('servicio/comandas/x', { id: 'x' }, 'PUT', 6000).then(x => { r = x; });
    await fila.pasa(1500);
    comprobar('un envío que tarda un poco no molesta a los canales', fila.vivos().length, 2);
    await fila.pasa(700);
    comprobar('a los dos segundos sin respuesta, le ceden su sitio', fila.vivos().length, 0);
    suelta({ status: 200, texto: 'null' });
    await fila.pasa(10);
    comprobar('sale, y los canales vuelven', [r && r.ok, fila.vivos().length], [true, 2]);

    fila.contesta = () => null;
    r = null;
    fila.Sync.enviar('servicio/comandas/y', { id: 'y' }, 'PUT', 6000).then(x => { r = x; });
    await fila.pasa(6100);
    comprobar('sin respuesta se da por perdido a los 6 segundos, no a los 12', [r && r.ok, r && r.status, fila.vivos().length], [false, 0, 2]);

    /* El 401 de una sesión vencida no es el del permiso */
    const s = redDeMentira();
    s.contesta = (url, o) => /securetoken/.test(url)
        ? { status: 200, texto: JSON.stringify({ id_token: 'dos', refresh_token: 'r', expires_in: '3600', user_id: 'u' }) }
        : /auth=uno/.test(url) ? { status: 401, texto: '{"error":"Auth token is expired"}' } : { status: 200, texto: 'null' };
    comprobar('con el permiso vencido se pide otro y el pedido entra', (await s.Sync.enviar('a/b', 1, 'PUT')).ok, true);
    s.contesta = () => ({ status: 401, texto: '{"error":"Permission denied"}' });
    s.pedidas.length = 0;
    comprobar('y si de verdad no puede, se dice a la primera', [(await s.Sync.enviar('a/b', 1, 'PUT')).status, s.pedidas.length], [401, 1]);
}

async function probarQueNingunPedidoSePierde() {
    console.log('\n--- Un pedido que no llega se sabe: escrito, en camino, rechazado o sin que nadie lo vea ---');
    nubeLimpia();
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const reloj = relojDelLocal();
    const mesero = celularConReglas('mesero', reloj, motor);
    const asador = celularConReglas('parrilla', reloj, motor);
    const pasa = ms => { reloj.reloj.ahora += ms; };
    const llega = (...cs) => cs.forEach(c =>
        c.eco('/', Reglas.comoLaDevuelve(sacarDeNube('servicio/comandas')), false));
    [mesero, asador].forEach(c => c.corre(`Servicio.iniciar(() => {})`));
    const pide = (mesa, plato) => mesero.corre(`Servicio.enviarComanda({ mesa: ${mesa}, origen: 'mesero', menestra: null,
        items: [{ ...Store.findPlato('${plato || 'p5'}'), platoId: '${plato || 'p5'}', cantidad: 1 }] })`).id;
    const quien = () => mesero.corre(`Servicio.sinLlegar().map(x => [x.comanda.mesa, x.como])`);

    nube.caida = true;
    const a = pide(4);
    await respirar();
    comprobar('sin red, se sabe qué pedido falta', [quien(), mesero.corre('Servicio.atascado()')], [[[4, 'en-camino']], true]);
    nube.caida = false;
    await mesero.corre('Servicio.vaciarCola()');
    comprobar('y en cuanto sale, deja de faltar', [quien(), mesero.corre('Servicio.atascado()'), !!sacarDeNube(`servicio/comandas/${a}`)], [[], false, true]);

    /* Con el celular lleno, guardar falla en silencio */
    mesero.ctx.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    nube.caida = true;
    const b = pide(5);
    await respirar();
    comprobar('con el celular lleno el pedido sigue en la cola, no se da por enviado',
        [quien(), mesero.corre(`Servicio.comoSalio('${b}')`)], [[[5, 'en-camino']], 'en-camino']);
    nube.caida = false;
    await mesero.corre('Servicio.vaciarCola()');
    comprobar('y llega igual', !!sacarDeNube(`servicio/comandas/${b}`), true);

    /* "Ya la tengo" */
    llega(mesero, asador);
    comprobar('antes de que nadie conteste, no se le reclama a nadie', mesero.corre('Servicio.sinRecibir(0).length'), 0);
    await asador.corre(`Servicio.acusarRecibo('asador')`);
    comprobar('la parrilla contesta por las dos', [a, b].map(id => typeof sacarDeNube(`servicio/comandas/${id}/recibida/asador`)), ['number', 'number']);
    const antes = asador.propio.enviado.length;
    await asador.corre(`Servicio.acusarRecibo('asador')`);
    comprobar('y no lo repite', asador.propio.enviado.length, antes);

    llega(mesero, asador);
    pasa(1000);
    const c = pide(6);
    const cafe = pide(7, 'b1');
    await respirar();
    llega(mesero);
    pasa(50000);
    comprobar('la que nadie vio en 50 segundos se reclama, y a quién',
        mesero.corre(`Servicio.sinRecibir(40000).map(x => [x.comanda.id, x.pantallas.join()])`), [[c, 'asador']]);
    comprobar('la que solo lleva bebida no espera a la parrilla', mesero.corre(`Servicio.sinContestar(Servicio.getComandas()['${cafe}']).length`), 0);
    llega(asador);
    await asador.corre(`Servicio.acusarRecibo('asador')`);
    llega(mesero);
    comprobar('al contestar, se deja de reclamar', mesero.corre('Servicio.sinRecibir(40000).length'), 0);

    const gerente = celularConReglas('gerente', reloj, motor);
    gerente.corre(`Servicio.iniciar(() => {})`);
    llega(gerente);
    const n = gerente.propio.enviado.length;
    await gerente.corre(`Servicio.acusarRecibo('asador')`);
    comprobar('el gerente mirando la parrilla no contesta por el parrillero', gerente.propio.enviado.length, n);

    /* Lo escrito y no enviado */
    const m = celular('mesero');
    m.corre(`Servicio.guardarEscrito('m4', { items: [{ uid: 'x', cantidad: 2 }], nombre: '' })`);
    comprobar('lo escrito se guarda por cuenta', m.corre(`[Object.keys(Servicio.getEscritos()), Servicio.getEscritos().m4.items[0].cantidad]`), [['m4'], 2]);
    m.corre(`Servicio.guardarEscrito('m4', null)`);
    comprobar('y se olvida al enviarlo', m.corre(`Object.keys(Servicio.getEscritos())`), []);
    m.corre(`localStorage.setItem('srv_escritos', JSON.stringify({ m9: { items: [], cuando: Date.now() - 3 * 3600000 } }))`);
    comprobar('lo de hace tres horas ya es de otra gente', m.corre(`Object.keys(Servicio.getEscritos())`), []);
}

async function probarElCartelDeLoQueNoLlego() {
    console.log('\n--- La comanda lo dice con un cartel que no se va solo ---');
    const { nodo, corre } = pantallaComanda();
    nodo('lock').hidden = true;
    corre(`Llamada = { sonar: () => { pitos++; }, revisar() {} }; pitos = 0; document.body = { appendChild() {} };
           Servicio.sinLlegar = () => faltan; Servicio.comoSalio = () => 'salio'; Servicio.getComandas = () => ({ x: { id: 'x', codigo: 'M4 · 1PO', estado: 'nuevo' } });
           faltan = [{ como: 'en-camino', comanda: { id: 'x', codigo: 'M4 · 1PO', creado: Servicio.ahora() - 3000 } }]; vigilarLlegada();`);
    comprobar('a los tres segundos todavía no se alarma a nadie', corre('[pitos, cajaNoLlego]'), [0, null]);
    corre(`faltan[0].comanda.creado -= 6000; vigilarLlegada()`);
    const cartel = () => corre('cajaNoLlego.hidden ? "" : cajaNoLlego.innerHTML');
    comprobar('a los nueve, cartel y sonido', [/M4 · 1PO TODAVÍA NO LLEGA/.test(cartel()), corre('pitos')], [true, 1]);
    corre(`vigilarLlegada()`);
    comprobar('no pita en cada vuelta', corre('pitos'), 1);
    corre(`ultimoPitido -= 16000; vigilarLlegada()`);
    comprobar('pero insiste cada quince segundos', corre('pitos'), 2);
    corre(`faltan.push({ como: 'en-camino', comanda: { id: 'y', codigo: 'M5 · 2CA', creado: Servicio.ahora() - 9000 } }); vigilarLlegada()`);
    comprobar('varios van juntos, con un solo botón',
        [/2 pedidos TODAVÍA NO LLEGAN/.test(cartel()), (cartel().match(/data-ya-avise/g) || []).length], [true, 1]);
    corre(`['e:x', 'e:y'].forEach(k => yaLoSabe.add(k)); ultimoPitido -= 16000; vigilarLlegada()`);
    comprobar('«Ya avisé» lo quita y lo calla', [cartel(), corre('pitos')], ['', 2]);
    corre(`faltan = []; vigilarLlegada()`);
    comprobar('y al llegar, se dice', nodo('toast').textContent, 'M4 · 1PO ya llegó');
    corre(`faltan = [{ como: 'rechazada', comanda: { id: 'z', codigo: 'M8 · 1PO', creado: Servicio.ahora() - 60000 } }]; vigilarLlegada()`);
    comprobar('si la nube no lo quiso, también', /M8 · 1PO NO LLEGÓ/.test(cartel()), true);
    corre(`faltan[0].comanda.creado -= 24 * 3600000; vigilarLlegada()`);
    comprobar('pero un rechazo de ayer no arma escándalo hoy', cartel(), '');

    const { nodo: n2, corre: c2 } = pantallaComanda();
    c2(`refActual = { mesa: 4 }; borrador = [{ uid: 'a', platoId: 'p2', nombre: 'Chuleta', precio: 4, cantidad: 2, sin: [], elegidas: [] }]; pintarBorrador();
        abrirCuenta({ mesa: 5 })`);
    comprobar('salir de la mesa sin enviar no borra lo escrito', c2(`[borrador.length, Servicio.getEscritos().m4.items[0].cantidad]`), [0, 2]);
    c2(`pintarMesas()`);
    n2('mesas-grid').innerHTML += '<!-- el botón que se está tocando -->';
    c2(`pintarMesas()`);
    comprobar('y repasarla sin novedades no cambia el botón de debajo del ratón', /se está tocando/.test(n2('mesas-grid').innerHTML), true);
    comprobar('la mesa lo lleva puesto', /data-mesa="4"[^]*?sin enviar[^]*?data-mesa="5"/.test(n2('mesas-grid').innerHTML), true);
    c2(`abrirCuenta({ mesa: 4 })`);
    comprobar('y al volver está ahí, diciendo que no se envió', [c2('borrador[0].cantidad'), /no se ha enviado/.test(n2('borrador').innerHTML)], [2, true]);
    await c2.esperando(`respondida = { mesa: { lenteja: 0, frejol: 2 } }; enviar()`);
    comprobar('enviado, ya no queda nada escrito', c2(`Object.keys(Servicio.getEscritos()).length`), 0);
}

function probarReglasDeRecibida() {
    console.log('\n--- Solo la parrilla y la cocina dicen "ya la tengo", y cada una por la suya ---');
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const A = cuentasDelEquipo();
    const base = { servicio: { comandas: { k1: { id: 'k1', items: [{ platoId: 'p5' }], creado: 1, estado: 'nuevo' } } } };
    const deja = (rol, donde, valor) => motor.escribir(base, { ruta: `servicio/comandas/${donde}`, metodo: 'PUT', auth: A[rol], ahora: 5000,
        valor: valor === undefined ? { '.sv': 'timestamp' } : valor }).ok;
    comprobar('la parrilla por la parrilla y la cocina por la cocina', [deja('parrilla', 'k1/recibida/asador'), deja('cocina', 'k1/recibida/cocina')], [true, true]);
    comprobar('nunca una por la otra, ni el mesero, ni el gerente',
        [deja('parrilla', 'k1/recibida/cocina'), deja('cocina', 'k1/recibida/asador'), deja('mesero', 'k1/recibida/asador'), deja('gerente', 'k1/recibida/asador')],
        [false, false, false, false]);
    comprobar('con la hora de la nube, no con una inventada', deja('parrilla', 'k1/recibida/asador', 4000), false);
    comprobar('y no resucita una tanda que ya no existe', deja('parrilla', 'k9/recibida/asador'), false);
}

async function probarLasCincoMesas() {
    console.log('\n--- El ejemplo de las cinco mesas: sale la 3 y la 1 se bloquea ---');
    nubeLimpia();
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const reloj = relojDelLocal();
    const mesero = celularConReglas('mesero', reloj, motor);
    const asador = celularConReglas('parrilla', reloj, motor);
    const pasa = ms => { reloj.reloj.ahora += ms; };
    /** Lo que la nube le empuja a cada pantalla. */
    const llega = (...cs) => cs.forEach(c =>
        c.eco('/', Reglas.comoLaDevuelve(sacarDeNube('servicio/comandas')), false));

    [mesero, asador].forEach(c => c.corre(`Servicio.iniciar(() => {})`));
    const ids = {};
    for (const [mesa, platos] of [[3, [['p2', 3], ['p5', 2]]], [2, [['p5', 2]]], [5, [['p1', 5]]], [8, [['p5', 1]]], [1, [['p2', 3]]], [6, [['p3', 1]]]]) {
        const c = mesero.corre(`Servicio.enviarComanda({ mesa: ${mesa}, origen: 'mesero', menestra: null, items: ${JSON.stringify(platos)}
            .map(([id, n]) => ({ ...Store.findPlato(id), platoId: id, cantidad: n })) })`);
        ids[mesa] = c.id;
        pasa(1000);
        await respirar();
    }
    llega(mesero, asador);
    // Las cuentas se preguntan cada tantos segundos: aquí se le dejan puestas al asador
    asador.corre(`localStorage.setItem('srv_sesiones', ${JSON.stringify(JSON.stringify(sacarDeNube('servicio/sesiones')))})`);
    const permiso = (cel, mesa) => cel.corre(`Servicio.permisoDeEdicion(Servicio.getComandas()['${ids[mesa]}']).motivo`);
    const todos = cel => [3, 2, 5, 8, 1, 6].map(m => permiso(cel, m).replace(/quedan .*/, 'quedan minutos'));

    comprobar('recién mandadas, todas se cambian enteras', todos(mesero), Array(6).fill('Editable completo – quedan minutos'));
    pasa(4 * 60000);
    const TRAS = ['Solo acompañantes – en preparación', 'Solo acompañantes – en preparación', 'Solo acompañantes – en preparación',
                  'Solo acompañantes – en preparación', 'Editable completo – posición 5 en cola', 'Editable completo – posición 6 en cola'];
    comprobar('a los cuatro minutos: las cuatro primeras, solo acompañantes; de la quinta en adelante, todo', todos(mesero), TRAS);
    comprobar('el asador ve lo mismo', todos(asador), TRAS);

    const cambia = (cel, mesa, de, a) => cel.corre(`(async () => {
        const c = Servicio.getComandas()['${ids[mesa]}'];
        let puesto = false;
        const items = c.items.map(it => (!puesto && it.platoId === '${de}' && (puesto = true))
            ? { ...it, platoId: '${a}', nombre: Store.findPlato('${a}').nombre, precio: Store.findPlato('${a}').precio } : it);
        const r = await Servicio.corregirComanda('${ids[mesa]}', items);
        return { ok: r.ok, motivo: r.motivo || '' };
    })()`);
    const platos = mesa => Object.values(sacarDeNube(`servicio/comandas/${ids[mesa]}/items`)).map(i => i.platoId).sort().join(' ');

    comprobar('mesa 1, de quinta: una chuleta pasa a pollo', [(await cambia(mesero, 1, 'p2', 'p5')).ok, platos(1)], [true, 'p2 p2 p5']);
    comprobar('mesa 8, de cuarta: el pollo no pasa a chuleta, y dice por qué',
        [await cambia(mesero, 8, 'p5', 'p2'), platos(8)],
        [{ ok: false, motivo: 'Ya va en la posición 4 de la cola y el parrillero la está preparando: la proteína no se cambia, solo los acompañantes.' }, 'p5']);
    comprobar('y no salió nada hacia la nube', mesero.propio.enviado.filter(e => e.rama.endsWith(ids[8]) && e.metodo === 'PATCH').length, 0);
    llega(mesero, asador);

    // El asador saca la mesa 3
    asador.corre(`Servicio.marcarSacado('${ids[3]}', true)`);
    await respirar();

    /* LA CARRERA. Al mesero todavía no le llega que salió una: en su
       pantalla la mesa 1 sigue de quinta. Lo que vale es la cola de la
       nube en el momento de guardar. */
    comprobar('en la pantalla del mesero la mesa 1 todavía dice quinta', permiso(mesero, 1), 'Editable completo – posición 5 en cola');
    const carrera = await cambia(mesero, 1, 'p2', 'p1');
    comprobar('pero al guardar la nube ya la ve de cuarta y no lo deja', [carrera.ok, /posición 4/.test(carrera.motivo), platos(1)], [false, true, 'p2 p2 p5']);
    comprobar('y con eso su pantalla se puso al día sola', permiso(mesero, 1), 'Solo acompañantes – en preparación');
    llega(mesero, asador);
    comprobar('todas subieron un puesto: la mesa 6 es ahora la quinta', permiso(mesero, 6), 'Editable completo – posición 5 en cola');
    comprobar('la que salió ya no se cambia', permiso(mesero, 3), 'Solo bebidas y porciones – ya salió de la parrilla');

    // En la cuarta, el acompañante sí
    const sinArroz = await mesero.corre(`(async () => {
        const c = Servicio.getComandas()['${ids[1]}'];
        const r = await Servicio.corregirComanda('${ids[1]}', c.items.map((it, i) => i ? it : { ...it, sin: ['arroz'] }));
        return [r.ok, r.cambio];
    })()`);
    comprobar('en la cuarta, sin arroz sí', [sinArroz, platos(1)], [[true, true], 'p2 p2 p5']);
    llega(mesero, asador);

    // Lo que el asador lee
    const lee = (cel, mesa, quien) => cel.corre(`Servicio.edicionesDe(Servicio.getComandas()['${ids[mesa]}'], '${quien || 'asador'}').map(e => e.cambios.map(x => x.texto).join(' · '))`);
    comprobar('el asador lee qué cambió, en orden', lee(asador, 1), ['Chuleta → Pollo Asado', 'Pollo Asado: completo → sin arroz']);
    comprobar('en las que nadie tocó, nada', [lee(asador, 2), lee(asador, 6)], [[], []]);
    const otro = celularConReglas('parrilla', reloj, motor);
    otro.corre(`Servicio.iniciar(() => {})`); llega(otro);
    comprobar('y otro celular que acaba de abrir la pantalla lo lee igual: está en la nube', lee(otro, 1), lee(asador, 1));

    // Dentro de los tres minutos no se marca
    const tarde = mesero.corre(`Servicio.enviarComanda({ mesa: 9, origen: 'mesero', menestra: null, items: [{ ...Store.findPlato('p2'), platoId: 'p2', cantidad: 1 }] })`);
    ids[9] = tarde.id; await respirar(); pasa(2 * 60000);
    comprobar('un cambio a los dos minutos entra y NO lleva etiqueta',
        [(await cambia(mesero, 9, 'p2', 'p5')).ok, (llega(asador), lee(asador, 9)), Object.keys(sacarDeNube(`servicio/comandas/${ids[9]}/ediciones`)).length], [true, [], 1]);

    // Anular una: también hace subir a las demás
    mesero.corre(`Servicio.anularComanda('${ids[2]}', 'mal tomado')`); await respirar(); llega(mesero, asador);
    comprobar('al anular la mesa 2, la 6 sube a la cuarta y se bloquea', [sacarDeNube(`servicio/comandas/${ids[2]}/estado`), permiso(mesero, 6)],
        ['anulado', 'Solo acompañantes – en preparación']);
}

/* ---- Lo que pasa con el wifi del local ---- */

async function probarCorregirConMalaRed() {
    console.log('\n--- Un cambio de platos espera el sí de la nube ---');
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const arma = async () => {
        nubeLimpia();
        const reloj = relojDelLocal();
        const m = celularConReglas('mesero', reloj, motor);
        m.corre(`Servicio.iniciar(() => {})`);
        const id = m.corre(`Servicio.enviarComanda({ mesa: 3, origen: 'mesero', menestra: null, items: [{ ...Store.findPlato('p2'), platoId: 'p2', cantidad: 1 }] }).id`);
        await respirar();
        const aPollo = () => m.corre(`Servicio.corregirComanda('${id}', Servicio.getComandas()['${id}'].items.map(it => ({ ...it, platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5 }))).then(r => ({ ok: r.ok, motivo: r.motivo || '' }))`);
        return { m, id, aPollo, enNube: () => Object.values(sacarDeNube(`servicio/comandas/${id}/items`)).map(i => i.platoId),
                 aqui: () => m.corre(`Servicio.getComandas()['${id}'].items.map(i => i.platoId)`) };
    };

    let x = await arma();
    nube.caida = true;
    comprobar('sin conexión no se da por hecho: lo dice, y aquí tampoco cambia',
        [await x.aPollo(), x.aqui()], [{ ok: false, motivo: 'Sin conexión: el cambio NO se guardó. Sigue aquí para volver a intentarlo.' }, ['p2']]);
    nube.caida = false;
    comprobar('ni se manda después por su cuenta, cuando la carne ya estaría asada', (await respirar(), x.enNube()), ['p2']);
    comprobar('al volver a tocar Guardar, entra', [(await x.aPollo()).ok, x.enNube(), x.aqui()], [true, ['p5'], ['p5']]);

    // Entró, pero la respuesta se perdió por el camino
    x = await arma();
    const enviar = x.m.ctx.Sync.enviar;
    x.m.ctx.Sync.enviar = async (...a) => { await enviar(...a); return { ok: false, status: 0 }; };
    comprobar('si entró y lo que se perdió fue la respuesta, lo reconoce y no lo apunta dos veces',
        [(await x.aPollo()).ok, x.enNube(), Object.keys(sacarDeNube(`servicio/comandas/${x.id}/ediciones`)).length], [true, ['p5'], 1]);
}

/* ---- La tarjeta del parrillero ---- */

function probarEtiquetaEditado() {
    console.log('\n--- EDITADO: la tarjeta del parrillero dice qué cambió ---');
    const hace = min => Date.now() - min * 60000;
    const comanda = (ediciones, mas) => JSON.stringify(Object.assign({
        id: 'x1', sesion: 's1', mesa: 1, tanda: 0, creado: hace(20), enviado: hace(20), parrilla: true, estado: 'nuevo', sacado: false,
        codigo: 'M1 · 2CH 1PO', items: [
            Object.assign(filaDe('a', 'p2'), { nombre: 'Chuleta' }), Object.assign(filaDe('b', 'p2'), { nombre: 'Chuleta' }),
            Object.assign(filaDe('c', 'p5'), { nombre: 'Pollo Asado' })], ediciones }, mas));
    const A_POLLO = { antes: 'Chuleta', ahora: 'Pollo Asado', donde: 'asador', uid: 'c' };
    const pinta = (cual, c) => pantallaEstacion(cual).corre(`tarjeta(${c}, 1)`).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

    let html = pinta('asador', comanda({ e1: { cuando: hace(5), quien: 'u', cambios: [A_POLLO] } }));
    comprobar('sale EDITADO con la hora y el antes → ahora, arriba y en el plato',
        [/EDITADO \d/.test(html), (html.match(/Chuleta → Pollo Asado/g) || []).length], [true, 2]);
    html = pinta('asador', comanda({ e1: { cuando: hace(18), quien: 'u', cambios: [A_POLLO] } }));
    comprobar('un cambio a los dos minutos no la enciende', /EDITADO/i.test(html), false);
    html = pinta('asador', comanda(undefined));
    comprobar('y sin cambios no hay etiqueta', /EDITADO/i.test(html), false);

    const cola = { e1: { cuando: hace(5), quien: 'u', cambios: [{ antes: '', ahora: 'Cola personal', donde: 'barra', uid: 'z' }] } };
    comprobar('una cola que se agrega no molesta a nadie en la cocina ni en la parrilla',
        ['asador', 'cocina'].map(q => /EDITADO/i.test(pinta(q, comanda(cola)))), [false, false]);
    const deCocina = { e1: { cuando: hace(5), quien: 'u', cambios: [{ antes: 'Camarón Apanado', ahora: 'Camarón al Ajillo', donde: 'cocina', uid: 'q' }] } };
    comprobar('un cambio de la cocina lo lee la cocina, no el parrillero',
        ['asador', 'cocina'].map(q => /EDITADO/i.test(pinta(q, comanda(deCocina)))), [false, true]);

    /* Los nombres los escribe el gerente en su panel y viajan por la nube:
       la tarjeta los enseña, no los ejecuta. */
    const malo = pantallaEstacion('asador').corre(`tarjeta(${comanda({ e1: { cuando: hace(5), quien: 'u', cambios: [{ antes: '<img src=x onerror=alert(1)>', ahora: 'Pollo', donde: 'asador', uid: 'c' }] } })}, 1)`);
    comprobar('lo que venga escrito no se ejecuta', /<img src=x/.test(malo), false);
}

/* ---- El bloqueo mientras el mesero está escribiendo ---- */

async function probarBloqueoEnVivo() {
    console.log('\n--- La tanda se bloquea sola mientras el mesero la corrige ---');
    const hace = min => Date.now() - min * 60000;
    const arma = () => {
        const p = pantallaComanda();
        const comandas = lasSeisMesas(Date.now());
        const nombres = { p1: 'Carne Asada', p2: 'Chuleta', p5: 'Pollo Asado' };
        Object.values(comandas).forEach(c => c.items.forEach(it => { it.nombre = nombres[it.platoId]; }));
        const sesiones = {};
        Object.values(comandas).forEach(c => { sesiones[c.sesion] = { id: c.sesion, mesa: c.mesa, nombre: '', abierta: true, creado: hace(20) }; });
        p.corre(`localStorage.setItem('srv_comandas', ${JSON.stringify(JSON.stringify(comandas))});
                 localStorage.setItem('srv_sesiones', ${JSON.stringify(JSON.stringify(sesiones))});
                 abrirCuenta({ mesa: 1 }); abrirEdicion('k1');`);
        p.nodo('vista-mesa').hidden = false;
        /** Cambia algo de una comanda, como si llegara de la nube, y la pantalla lo mira. */
        p.llega = (id, campos) => p.corre(`(() => { const t = JSON.parse(localStorage.getItem('srv_comandas'));
            Object.assign(t['${id}'], ${JSON.stringify(campos)}); localStorage.setItem('srv_comandas', JSON.stringify(t)); vigilarEdicion(); })()`);
        p.escrito = () => p.corre(`borrador.map(it => it.cantidad + ' ' + it.nombre + (it.sin.length ? ' sin ' + it.sin.join('/') : '') + (it.fijo ? ' [fijo]' : ''))`);
        return p;
    };

    let p = arma();
    comprobar('de quinta se abre entera', [p.corre('editandoTanda.modo'), p.escrito()], ['todo', ['3 Chuleta']]);
    // Quita una chuleta, pone un pollo y una cola
    p.corre(`cambiarCantidad(borrador[0].uid, -1);
             agregarAlBorrador(Store.findPlato('p5'), 1); agregarAlBorrador(Store.findPlato('b3'), 1);`);
    comprobar('lo escrito', p.escrito(), ['2 Chuleta', '1 Pollo Asado', '1 Cola personal']);

    p.llega('k3', { sacado: true });
    comprobar('sale la mesa 3: esta pasa a la cuarta y se bloquea en el momento', p.corre('editandoTanda.modo'), 'acompanantes');
    comprobar('las chuletas vuelven a ser tres, con candado, y la cola sigue ahí', p.escrito(), ['3 Chuleta [fijo]', '1 Cola personal']);
    comprobar('y se explica: por qué, y qué se quitó',
        [/posición 4/.test(p.corre('editandoTanda.aviso')), /vuelven a como estaban/.test(p.corre('editandoTanda.aviso')), /Se quitó 1 Pollo Asado/.test(p.corre('editandoTanda.aviso'))], [true, true, true]);

    // Los acompañantes que ya había cambiado no se pierden
    p = arma();
    p.corre(`borrador[0].sin = ['arroz']; pintarBorrador();`);
    p.llega('k3', { sacado: true });
    comprobar('un "sin arroz" escrito antes del bloqueo se conserva', p.escrito(), ['3 Chuleta sin arroz [fijo]']);

    // Un pollo que se SUMA, sin quitar nada, sale como tanda nueva
    p = arma();
    p.corre(`agregarAlBorrador(Store.findPlato('p5'), 1);`);
    p.llega('k3', { sacado: true });
    comprobar('un pollo agregado de más sigue en pie, y sale aparte',
        [p.escrito(), p.corre(`borrador.map(vaAparte)`)], [['3 Chuleta [fijo]', '1 Pollo Asado'], [false, true]]);

    // El asador la saca, o la anulan
    p = arma();
    p.llega('k1', { sacado: true });
    comprobar('si el parrillero ya la sacó, solo queda la bebida', [p.corre('editandoTanda.modo'), p.corre('borrador.every(it => it.bloqueado)')], ['agregados', true]);
    p.llega('k1', { estado: 'anulado' });
    comprobar('y si la anulan, la corrección se cierra', p.corre('editandoTanda'), null);

    // Otro celular la corrigió primero
    p = arma();
    p.corre(`cambiarCantidad(borrador[0].uid, -1)`);
    p.llega('k1', { items: filasDe(2, 'p2').map(f => Object.assign(f, { nombre: 'Chuleta' })), edicion: 'otra' });
    comprobar('si otro la corrigió mientras tanto, se vuelve a abrir con lo suyo y se avisa',
        [p.escrito(), /se acaba de corregir/.test(p.corre('editandoTanda.aviso'))], [['2 Chuleta'], true]);
}

/* ---- El aviso al enviar ---- */

async function probarElAvisoDeEnviado() {
    console.log('\n--- "Enviado" cuando salió, "SIN RED" cuando no ---');
    const avisa = async sync => {
        const { nodo, corre } = pantallaComanda();
        corre('globalThis').setTimeout = (f, ms) => setTimeout(f, Math.min(ms, 2));     // sin esperar de verdad
        Object.assign(corre('Sync'), sync);
        nodo('vista-mesa').hidden = false;
        corre(`refActual = { mesa: 3 }; abrirCuenta({ mesa: 3 }); agregarAlBorrador(Store.findPlato('p2'), 1);`);
        todasDe(corre, 'frejol');
        await corre('enviar()');
        const primero = nodo('toast').textContent;
        for (let i = 0; i < 100 && nodo('toast').textContent === primero; i++) await respirar();
        return [primero, nodo('toast').textContent].map(t => t.replace(/^M3 · 1CH ?/, ''));
    };
    comprobar('con red: primero "enviando", y "enviado" cuando de verdad salió', await avisa({}), ['enviando…', 'enviado']);
    comprobar('sin red lo dice', await avisa({ enviar: async () => ({ ok: false, status: 0 }) }), ['enviando…', 'anotado — SIN RED, la cocina todavía no lo ve']);
    comprobar('si la nube lo rechaza, nunca dice enviado', await avisa({ enviar: async () => ({ ok: false, status: 401 }) }), ['enviando…', 'NO salió: la nube lo rechazó']);
}

/* ============================================================
   LAS MESAS Y LOS PLATOS QUE PONE EL GERENTE
   ============================================================ */

/** Un celular que lee de la nube el menú entero, como lo hace cada pantalla. */
const mirarElMenuDeLaNube = cel => cel.corre(`Store.aplicarMenuRemoto(${JSON.stringify(Reglas.comoLaDevuelve(sacarDeNube('menu')))}, '/', false)`);

async function probarMesasDelGerente() {
    console.log('\n--- Mesas: crear, cambiar el nombre y desactivar ---');
    nubeLimpia();
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const reloj = relojDelLocal();
    const gerente = celularConReglas('gerente', reloj, motor);
    const mesero = celularConReglas('mesero', reloj, motor);
    const guarda = (cel, m) => cel.corre(`Store.guardarMesa(${JSON.stringify(m)})`);
    const activas = cel => cel.corre(`Store.getMesas().filter(m => m.activa).map(m => m.nombre)`);
    const ONCE = Array.from({ length: 11 }, (_, i) => String(i + 1));

    comprobar('sin que nadie toque nada son las once de siempre', activas(gerente), ONCE);
    comprobar('«Mesa 12» es la 12', await guarda(gerente, { nombre: 'Mesa 12' }), { ok: true, n: 12 });
    comprobar('la primera vez se escriben todas: hasta ahora solo eran un número en el código',
        Object.keys(sacarDeNube('menu/mesas')).length, 12);
    comprobar('una con nombre toma un número de atrás, para no quitárselo a nadie', await guarda(gerente, { nombre: 'Terraza' }), { ok: true, n: 99 });

    mirarElMenuDeLaNube(mesero);
    comprobar('el mesero las ve en orden: los números y después los nombres', activas(mesero), ONCE.concat('12', 'Terraza'));
    comprobar('cómo se dice cada una', mesero.corre(`[Store.nombreMesa(3), Store.nombreMesa(99), Store.laMesa(3), Store.laMesa(99), Store.siglaMesa(3)]`),
        ['Mesa 3', 'Terraza', 'la mesa 3', 'Terraza', 'M3']);

    const antes = gerente.propio.enviado.length;
    const no = {};
    for (const t of ['5', 'mesa 05', 'TERRÁZA', '  terraza ', '', '0', 'Una mesa con un nombre larguísimo', '<b>x</b>']) no[t] = await guarda(gerente, { nombre: t });
    comprobar('repetidas, vacías, la 0, las larguísimas y las que traen etiquetas: ninguna entra, y se dice por qué',
        [Object.values(no).filter(r => r.ok || !r.motivo), no['mesa 05'].motivo, no['TERRÁZA'].motivo], [[], 'Ya existe Mesa 5.', 'Ya existe Terraza.']);
    comprobar('y no se mandó nada', gerente.propio.enviado.length, antes);

    // Con una cuenta abierta
    mesero.corre(`Servicio.iniciar(() => {})`);
    const c = mesero.corre(`Servicio.enviarComanda({ mesa: 99, origen: 'mesero', menestra: null, items: [{ ...Store.findPlato('p2'), platoId: 'p2', cantidad: 2 }] })`);
    comprobar('el código del pedido lleva su nombre', c.codigo, 'Terraza · 2CH');
    comprobar('cambiarle el nombre no la vuelve otra mesa', await guarda(gerente, { n: 99, nombre: 'Patio' }), { ok: true, n: 99 });
    mirarElMenuDeLaNube(mesero);
    comprobar('la cuenta sigue siendo la suya', mesero.corre(`[Store.nombreMesa(99), Servicio.cuentaDe({ mesa: 99 }).total]`), ['Patio', 8]);
    comprobar('y «Terraza» queda libre para otra', await guarda(gerente, { nombre: 'Terraza' }), { ok: true, n: 98 });

    await guarda(gerente, { n: 99, nombre: 'Patio', activa: false });
    mirarElMenuDeLaNube(mesero);
    const ve = f => mesero.corre(`Servicio.${f}().map(m => (m.n || m))`).includes(99);
    comprobar('desactivada con la cuenta abierta: el mesero la sigue viendo, pero no la ofrece para mover ni sentar a nadie',
        [ve('mesasALaVista'), ve('mesasLibres')], [true, false]);
    mesero.corre(`Servicio.anularComanda('${c.id}', '')`);
    comprobar('cerrada la cuenta, se va', ve('mesasALaVista'), false);
    comprobar('pero sigue en la nube: desactivar no borra', sacarDeNube('menu/mesas/99'), { nombre: 'Patio', clave: 'patio', activa: false });
    comprobar('crear otra igual manda a activar la que hay', (await guarda(gerente, { nombre: 'patio' })).motivo, 'Ya existe Patio, pero está desactivada: actívala en vez de crear otra.');
    comprobar('y se vuelve a activar', [(await guarda(gerente, { n: 99, nombre: 'Patio', activa: true })).ok, activas(gerente).includes('Patio')], [true, true]);

    // Dos gerentes a la vez, y el wifi
    const otro = celularConReglas('gerente', reloj, motor);
    mirarElMenuDeLaNube(otro);
    const deMesa = clave => Object.values(sacarDeNube('menu/mesas')).filter(m => m && m.clave === clave).length;
    const barra = await guarda(gerente, { nombre: 'Barra' });
    comprobar('dos celulares crean «Barra» a la vez: queda una sola', [(await guarda(otro, { nombre: 'barra' })).n === barra.n, deMesa('barra')], [true, 1]);
    const tercero = celularConReglas('gerente', reloj, motor);
    mirarElMenuDeLaNube(tercero);
    const ventana = await guarda(gerente, { nombre: 'Ventana' });
    comprobar('y si a la vez crean dos distintas, cada una queda con su número',
        [(await guarda(tercero, { nombre: 'Pasillo' })).n !== ventana.n, deMesa('ventana'), deMesa('pasillo')], [true, 1, 1]);
    const atrasado = celularConReglas('gerente', reloj, motor);
    comprobar('un celular que todavía no leyó las mesas nuevas tampoco repite una', await guarda(atrasado, { nombre: 'TERRAZA' }), { ok: false, motivo: 'Ya existe Terraza.' });
    nube.caida = true;
    const sinRed = await guarda(gerente, { nombre: 'Jardín' });
    nube.caida = false;
    comprobar('sin conexión no se da por hecha', [sinRed.ok, !!sinRed.motivo, activas(gerente).includes('Jardín')], [false, true, false]);
    const enviar = gerente.ctx.Sync.enviar;
    gerente.ctx.Sync.enviar = async (...a) => { await enviar(...a); return { ok: false, status: 0 }; };
    comprobar('si entró y se perdió la respuesta, lo reconoce', [(await guarda(gerente, { nombre: 'Jardín' })).ok, activas(gerente).includes('Jardín')], [true, true]);
    gerente.ctx.Sync.enviar = enviar;

    const A = cuentasDelEquipo();
    const pone = (rol, valor) => motor.escribir(nube.datos, { ruta: 'menu', valor, metodo: 'PATCH', auth: A[rol], ahora: reloj.reloj.ahora }).ok;
    const nueva = { 'mesas/50': { nombre: 'Bar', clave: 'bar', activa: true }, 'mesasClaves/bar': '50' };
    comprobar('por fuera de la página: solo el gerente crea mesas', ['gerente', 'mesero', 'parrilla', 'cocina', 'extrano'].map(q => pone(q, nueva)), [true, false, false, false, false]);
    comprobar('ni él puede hacer dos mesas 2, ni borrar una',
        [pone('gerente', { 'mesas/50': { nombre: '2', clave: '2', activa: true } }),
         pone('gerente', { 'mesas/50': { nombre: '2', clave: '2', activa: true }, 'mesasClaves/2': '50' }),
         pone('gerente', { 'mesas/2': null }), pone('gerente', { mesas: null })], [false, false, false, false]);
}

async function probarPlatosDelGerente() {
    console.log('\n--- Platos: uno nuevo sigue las mismas reglas que los demás ---');
    nubeLimpia();
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const reloj = relojDelLocal();
    const gerente = celularConReglas('gerente', reloj, motor);
    const mesero = celularConReglas('mesero', reloj, motor);
    const cocina = celularConReglas('cocina', reloj, motor);
    const A = cuentasDelEquipo();
    const pone = (rol, valor) => motor.escribir(nube.datos, { ruta: 'menu', valor, metodo: 'PATCH', auth: A[rol], ahora: reloj.reloj.ahora }).ok;
    const ficha = mas => Object.assign({ cat: 'parrillas', nombre: 'Lomo Fino', precio: 7.5, usa: 'carne', estacion: 'asador',
        acomp: { arroz: true, lenteja: true, frejol: false, ensalada: true, platano: false, patacones: true } }, mas);
    const crea = (id, f) => gerente.corre(`Store.crearPlato('${id}', ${JSON.stringify(f)})`);

    const id = gerente.corre(`Store.nuevoIdPlato('parrillas')`);
    comprobar('entra', [(await crea(id, ficha())).ok, sacarDeNube(`menu/platos/${id}/nombre`)], [true, 'Lomo Fino']);
    await crea(id, ficha());
    comprobar('repetir el envío no lo duplica', Object.keys(sacarDeNube('menu/platos')).length, 1);
    comprobar('la primera letra dice qué es: se cocina, porción o bebida',
        gerente.corre(`['parrillas', 'camarones', 'porciones', 'bebidas'].map(c => Servicio.editableSiempre(Store.nuevoIdPlato(c)))`), [false, false, true, true]);

    mirarElMenuDeLaNube(mesero); mirarElMenuDeLaNube(cocina);
    comprobar('sale en la comanda y en la carta', mesero.corre(`[Store.getPlatos().some(p => p.id === '${id}'), Store.getPlatosPublicos().some(p => p.id === '${id}')]`), [true, true]);
    comprobar('con lo que marcó el gerente, y la menestra que tiene', mesero.corre(`Servicio.acompanantesDe('${id}')`), ['arroz', 'menestra de lenteja', 'ensalada', 'patacones']);
    comprobar('sale de la carne: usa el mismo número que los demás', mesero.corre(`Servicio.productoDe('${id}')`), 'carne');

    // Un pedido con él
    mesero.corre(`Servicio.iniciar(() => {})`);
    const c = mesero.corre(`Servicio.enviarComanda({ mesa: 4, origen: 'mesero', menestra: null, items: [{ ...Store.findPlato('${id}'), platoId: '${id}', cantidad: 2 }] })`);
    await respirar();
    comprobar('con una sola menestra no hay nada que preguntar: va escrita', c.items.map(i => i.menestra), ['lenteja', 'lenteja']);
    comprobar('va a la parrilla y hace cola', c.parrilla, true);
    reloj.reloj.ahora += 4 * 60000;
    const corrige = cambio => mesero.corre(`Servicio.corregirComanda('${c.id}', Servicio.getComandas()['${c.id}'].items.map((it, i) => i ? it : { ...it, ...${JSON.stringify(cambio)} })).then(r => r.ok)`);
    comprobar('pasados los minutos la proteína se bloquea, y sus acompañantes no',
        [await corrige({ platoId: 'p5', nombre: 'Pollo Asado', precio: 3.5 }), await corrige({ sin: ['patacones'] })], [false, true]);

    // Precio, nombre y categoría
    comprobar('cambiarle el precio no toca lo ya pedido',
        [(await gerente.corre(`Store.cambiarPlato('${id}', { precio: 8 })`)).ok, gerente.corre(`Store.findPlato('${id}').precio`), sacarDeNube(`servicio/comandas/${c.id}/items/0/precio`)], [true, 8, 7.5]);
    comprobar('y pasa de categoría', [(await gerente.corre(`Store.cambiarPlato('${id}', {}, 'juniors')`)).ok, gerente.corre(`Servicio.categoriaDe('${id}').id`)], [true, 'juniors']);
    comprobar('un precio que no es un número mayor que 0 no entra ni por fuera de la página',
        [0, -1, '4', 1000].map(precio => pone('gerente', { ['platos/n' + 'x'.repeat(6)]: ficha({ precio, creado: 1 }) }) || pone('gerente', { [`overrides/${id}/precio`]: precio })), [false, false, false, false]);
    comprobar('solo el gerente crea y desactiva; el asador sigue con los precios',
        [pone('parrilla', { 'platos/nabcde1': ficha({ creado: 1 }) }), pone('mesero', { 'platos/nabcde1': ficha({ creado: 1 }) }),
         pone('parrilla', { [`overrides/${id}/inactivo`]: true }), pone('parrilla', { [`overrides/${id}/precio`]: 9 })], [false, false, false, true]);

    // Desactivar no es borrar
    await gerente.corre(`Store.cambiarPlato('${id}', { inactivo: true })`);
    mirarElMenuDeLaNube(mesero); mirarElMenuDeLaNube(cocina);
    comprobar('desactivado ya no se ofrece', mesero.corre(`[Store.getPlatos().some(p => p.id === '${id}'), Store.getPlatosPublicos().some(p => p.id === '${id}'), Servicio.sePuedePedir('${id}')]`), [false, false, false]);
    comprobar('pero la tanda que lo tenía lo sigue diciendo, y la cocina también lo reconoce',
        [mesero.corre(`Servicio.getComandas()['${c.id}'].items[0].nombre`), cocina.corre(`Store.findPlato('${id}').nombre`)], ['Lomo Fino', 'Lomo Fino']);
    comprobar('y sus acompañantes se pueden seguir corrigiendo', await corrige({ sin: ['patacones', 'arroz'] }), true);
    gerente.corre(`Store.resetOverrides()`); await respirar();
    comprobar('deshacer los cambios devuelve el precio y NO lo vuelve a poner a la venta',
        [gerente.corre(`Store.findPlato('${id}').precio`), gerente.corre(`Store.getPlatos().some(p => p.id === '${id}')`), sacarDeNube(`menu/platos/${id}/nombre`)], [7.5, false, 'Lomo Fino']);
    await gerente.corre(`Store.cambiarPlato('${id}', { inactivo: false })`);
    comprobar('se puede volver a activar', gerente.corre(`Store.getPlatos().some(p => p.id === '${id}')`), true);

    /* "Deshacer" manda la rama entera. Con el wifi flojo se queda
       esperando, y lo que se cambie mientras tanto no se puede perder
       cuando por fin salga. */
    nube.caida = true;
    gerente.corre(`Store.resetOverrides()`); await respirar();
    comprobar('sin red, "deshacer" espera, y un cambio encima no se da por hecho', (await gerente.corre(`Store.cambiarPlato('p5', { precio: 4 })`)).ok, false);
    nube.caida = false;
    comprobar('al volver, sale primero lo de antes y el cambio queda encima',
        [(await gerente.corre(`Store.cambiarPlato('p5', { precio: 4 })`)).ok, sacarDeNube('menu/overrides/p5/precio'), gerente.corre(`Store.findPlato('p5').precio`)], [true, 4, 4]);
    gerente.corre(`Store.resetOverrides()`); await respirar();
    gerente.corre(`Store.setOverride('p5', { precio: 4.25 })`); await respirar();
    mirarElMenuDeLaNube(gerente);
    comprobar('y un precio puesto justo después de deshacer se queda en la pantalla', gerente.corre(`Store.findPlato('p5').precio`), 4.25);

    // Uno de siempre: con menos acompañantes
    await gerente.corre(`Store.cambiarPlato('p2', { acomp: { arroz: true, lenteja: false, frejol: false, ensalada: true, platano: false, patacones: false } })`);
    comprobar('a la chuleta de siempre se le quita la menestra y el plátano',
        gerente.corre(`[Servicio.guarnicionDe('p2'), Servicio.guarnicionDe('p5')]`), [['arroz', 'ensalada'], gerente.corre(`Servicio.guarnicionDe('p5')`)]);

    // El archivo que se descarga
    const limpio = vm.createContext({ console, Date, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
    vm.runInContext(gerente.corre('Store.exportarMenuData()'), limpio);
    vm.runInContext(fuente('js/store.js'), limpio);
    comprobar('el menu-data.js que se descarga ya lo trae, en su categoría',
        vm.runInContext(`MENU.filter(k => k.platos.some(p => p.id === '${id}')).map(k => k.id)`, limpio), ['juniors']);
    vm.runInContext(`Store.aplicarMenuRemoto(${JSON.stringify(sacarDeNube('menu'))}, '/', false)`, limpio);
    comprobar('y si además sigue en la nube, no sale dos veces',
        vm.runInContext(`Store.getMenuCompleto().flatMap(k => k.platos).filter(p => p.id === '${id}').length`, limpio), 1);
}

function probarElCodigoLargo() {
    console.log('\n--- Un pedido con muchos platos distintos también sale ---');
    const { corre } = celular('mesero');
    const muchos = `['b1','b2','b3','b4','b5','b6','b7','b8','r1','r2','r3'].map(id => ({ ...Store.findPlato(id), platoId: id, cantidad: 1 }))`;
    const c = corre(`Servicio.enviarComanda({ mesa: 3, origen: 'mesero', menestra: null, items: ${muchos} })`);
    /* La regla no admite un código de 90 letras o más, y rechazaba el
       pedido ENTERO: once cosas distintas en una mesa no llegaban nunca. */
    comprobar('el código se recorta antes del tope de la nube', [c.codigo.length <= 88, c.codigo.endsWith('…'), c.items.length], [true, true, 11]);
    const motor = Reglas.crear(JSON.parse(fuente('firebase-rules.json')).rules);
    const T = A_LAS_7;
    comprobar('y la nube lo acepta', motor.escribir({}, { ruta: 'servicio/comandas/' + c.id, metodo: 'PUT', auth: cuentasDelEquipo().mesero, ahora: T,
        valor: JSON.parse(JSON.stringify(Object.assign({}, c, { enviado: LA_HORA }))) }).ok, true);
}

async function main() {
    probarExportacion();
    probarMesaConDosSesiones();
    await probarDobleConfirmacion();
    await probarEscrituras();
    await probarColaTrabada();
    probarPermisos();
    probarParaLlevar();
    probarTarrina();
    await probarEdicion();
    probarMoverMesa();
    probarChecklist();
    await probarAgregarATandaEnMarcha();
    probarLlavesDeCampos();
    await probarCorreccionDelMesero();
    probarEcoDeLaNube();
    await probarEnviosJuntos();
    await probarCambioDeServicio();
    probarTableroParrilla();
    probarArrozPendiente();
    probarPorSacar();
    probarPorSacarPlegable();
    probarEscaleraDeTurnos();
    probarTurnosDeMesa();
    probarCubiertosDeLaMesa();
    probarPantallaDeServir();
    probarCuentaDeServir();
    probarPorQueNoEntro();
    probarLlevarEnServir();
    probarLoQueYaEntrego();
    probarFormaDeServir();
    probarStock();
    await probarBebidaDeLaTienda();
    await probarCambiarBebidaYaServida();
    probarMenestraCuantas();
    await probarCadaPlatoConLoSuyo();
    await probarMenestraAlCorregir();
    probarMenestraEnLaCocina();
    await probarMenestraEnLaNube();
    await probarMenestraDelComensal();
    await probarLlamarAlSalon();
    probarCuantasConexiones();
    await probarVaciarDeVerdad();
    probarNombreInterno();
    probarContabilidad();
    await probarFiar();
    await probarContabilidadQueNoSeBorra();
    await probarFiadoSobreviveAlVaciado();
    await probarEcoDeLaNevera();
    probarQueSePuedeVaciarDeVerdad();
    await probarQueVaciarNoSeQuedaAMedias();
    await probarQueUnNumeroNoPisaAOtro();
    await probarQueSePuedeEscribirEnElPanel();
    await probarQueLoGuardadoSeQuedaGuardado();
    probarLaFranjaDePedir();
    await probarUnPedidoPorMesa();
    probarQueNoSePierdeElCarrito();
    probarQueElCerrojoNoSeAtasca();
    probarElPanelDelAsador();
    probarQueEsconderEsconde();
    await probarQueLaMesaDeAyerNoTapa();
    await probarQueLoNoEnviadoSeQueda();
    await probarQueLoApartadoNoSeTira();
    await probarQueNoSePideLoProhibido();
    await probarContabilidadQueNoSeInfla();
    await probarLaComandaQueLlegoTarde();
    await probarQueLosIdsNoSeAcumulan();
    await probarCuentaQueNoSaleNoSeMarca();
    await probarAnularCierraLaCuenta();
    await probarCobroQueNoSeRepite();
    await probarLecturaQueLlegaTarde();
    await probarColaLarga();
    await probarLaComandaQueSiLlego();
    await probarLaCuentaQueSiguioPidiendo();
    await probarACualCuentaVa();
    await probarUnSoloEnvio();
    await probarAvisoDeUnPedidoAnulado();
    await probarPedidoConQR();
    await probarDomicilio();
    probarPrecioDeLaCarta();
    probarReglasDelQR();
    probarReglasDelComensal();
    probarContraCodigoColado();
    probarLoQuePuedeUnDesconocido();
    probarLoQueNoPuedeUnaCuentaRobada();
    await probarElCupoDelComensal();
    probarQueElComensalNoOcupaLineas();
    probarPlatoDelComensal();
    await probarPedirMasSinEscanear();
    await probarRevisionConLoElegido();
    await probarCartaDelComensal();
    await probarQueElComensalSiemprePuedePedir();
    probarLimitesEnUnSoloSitio();
    probarReglasDeCorregir();
    await probarLasCincoMesas();
    await probarCorregirConMalaRed();
    probarEtiquetaEditado();
    await probarBloqueoEnVivo();
    await probarElAvisoDeEnviado();
    await probarLaRedQueSeQuedaMuda();
    await probarQueNingunPedidoSePierde();
    await probarElCartelDeLoQueNoLlego();
    probarReglasDeRecibida();
    await probarMesasDelGerente();
    await probarPlatosDelGerente();
    probarElCodigoLargo();
    await probarTomarPedido();
    await probarAvisoDePedidoNuevo();
    await probarPedidoQueEntraMientrasSuena();
    await probarAvisoIndependienteDelDibujo();
    await probarAyudante();
    probarInstalable();
    probarCifradoDeAvisos();
    await probarRecepcionDeAvisos();
    probarPermisosDeAvisos();
    await probarQueElAparatoCambiaDeManos();
    await probarElBotonDeAvisos();
    await probarQuienPasaPorElPortero();
    await probarLaPuertaDelPortero();
    await probarLosAvisosDelPortero();
    probarElPorteroMontado();

    console.log(fallos ? `\n${fallos} comprobación(es) FALLARON. No subas todavía.` : '\nTodo bien.');
    process.exit(fallos ? 1 : 0);
}

main();
