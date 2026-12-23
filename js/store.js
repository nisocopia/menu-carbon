/* ============================================================
   STORE.JS  —  Capa de datos
   Guarda cambios del gerente, pedidos y estadísticas.
   Todo vive en el navegador (localStorage): cero servidor,
   cero costo mensual de hosting.
   ============================================================ */

const Store = (() => {

    const NS = 'menu_';
    const K = {
        overrides: NS + 'overrides',   // cambios de precio / agotados hechos por el gerente
        stock:     NS + 'stock',       // cuánto hay de cada producto, puesto por el gerente
        mesas:     NS + 'mesas',       // las mesas del local, si el gerente las cambió
        platos:    NS + 'platos',      // los platos que creó el gerente desde el panel
        espejo:    NS + 'stock_visto', // cuántos quedan, publicado para la carta del comensal
        config:    NS + 'config',      // datos del local editados desde el panel
        porGuardar: NS + 'por_guardar', // lo que cambió el gerente y todavía va camino a la nube
        pedidos:   NS + 'pedidos',     // historial de pedidos
        vistas:    NS + 'vistas',      // cuántas veces se vio cada plato
        pedidoAct: NS + 'pedido_activo',
        carrito:   NS + 'carrito'
    };

    function read(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function write(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (e) {
            /* almacenamiento lleno o modo privado: la página sigue funcionando */
        }
    }

    /* ---------------- CONFIGURACIÓN DEL LOCAL ---------------- */

    function getConfig() {
        return Object.assign({}, RESTAURANTE, read(K.config, {}));
    }

    function saveConfig(patch) {
        const nueva = Object.assign(read(K.config, {}), patch);
        write(K.config, nueva);
        if (typeof Sync !== 'undefined' && Sync.activo && Sync.haySesion()) {
            Sync.guardar('config', nueva);
        }
    }

    /* ---------------- MENÚ CON CAMBIOS APLICADOS ---------------- */

    function getOverrides() {
        return read(K.overrides, {});
    }

    /* Los acompañantes que se marcan en la ficha de un plato. Las dos
       menestras van por separado: un plato puede salir solo con lenteja.
       Si salen las dos, se pregunta al tomar el pedido, como siempre. */
    const clasesDeMenestra = () => Object.keys((typeof MENESTRAS !== 'undefined' && MENESTRAS) || {});

    /** De { arroz: true, lenteja: true… } a lo que entiende el resto del sistema. */
    function acompanantesDe(acomp) {
        const menestras = clasesDeMenestra().filter(k => acomp[k]);
        return {
            menestras,
            guarnicion: Object.keys((typeof GUARNICIONES !== 'undefined' && GUARNICIONES) || {})
                .filter(g => g === 'menestra' ? menestras.length : acomp[g])
        };
    }

    /**
     * El plato como quedó después de lo que le cambió el gerente.
     *
     * El término ("jugosa", "bien cocida") solo se pregunta en la carne de
     * la parrilla, así que si se le cambia la proteína se mira otra vez.
     */
    function conCambios(plato, cambios, esNuevo) {
        const { acomp, ...resto } = cambios || {};
        const p = { ...plato, ...resto, ...(acomp ? acompanantesDe(acomp) : {}) };
        if (esNuevo || resto.usa) p.termino = p.usa === 'carne' && p.estacion === 'asador';
        return p;
    }

    /**
     * TODO el menú: el que viene escrito en menu-data.js, los platos que
     * creó el gerente y los que desactivó, con sus cambios puestos.
     *
     * Desactivar no es borrar: un plato desactivado tiene pedidos hechos,
     * está en la contabilidad y puede estar ahora mismo en la parrilla.
     * Esto es para preguntar QUÉ ES un plato; para lo que se puede pedir
     * está getMenu().
     */
    function getMenuCompleto() {
        const ov = getOverrides();
        const nuevos = read(K.platos, {}) || {};
        // Al descargar menu-data.js los nuevos quedan escritos ahí: no salen dos veces
        const escritos = new Set(MENU.flatMap(c => c.platos.map(p => p.id)));
        return MENU.map(cat => ({
            ...cat,
            platos: cat.platos
                .map(p => conCambios({ estacion: cat.estacion, ...p }, ov[p.id]))
                .concat(Object.keys(nuevos)
                    .filter(id => nuevos[id] && nuevos[id].cat === cat.id && !escritos.has(id))
                    .sort((a, b) => (nuevos[a].creado || 0) - (nuevos[b].creado || 0))
                    .map(id => {
                        const { cat: _, creado, acomp, ...ficha } = nuevos[id];
                        return conCambios({ id, img: '', ...ficha, ...(acomp ? acompanantesDe(acomp) : {}), nuevo: true },
                                          ov[id], true);
                    }))
        }));
    }

    /** Lo que se puede pedir hoy: sin lo que el gerente desactivó. */
    function getMenu() {
        return getMenuCompleto()
            .map(cat => ({ ...cat, platos: cat.platos.filter(p => !p.inactivo) }))
            .filter(cat => cat.platos.length);
    }

    const enLista = menu => menu.flatMap(c => c.platos.map(p => ({ ...p, categoria: c.nombre, catId: c.id })));

    /** Lista plana de los platos que se pueden pedir (ya con cambios aplicados). */
    const getPlatos = () => enLista(getMenu());

    /**
     * Lo que ve el comensal. Deja fuera las categorías marcadas como
     * `soloMesero`, que existen pero no se anuncian, y las `infantil`,
     * que van aparte.
     *
     * El caso real: los juniors son porción de niño y valen menos. Si
     * salen entre los demás, un adulto pide el junior — come menos y el
     * local gana menos.
     *
     * El mesero y el gerente sí los ven: ellos usan getMenu().
     */
    function getMenuPublico() {
        return getMenu().filter(c => !c.soloMesero && !c.infantil);
    }

    /** Los platos para niños: la carta los pone al final, cerrados y diciendo lo que son. */
    const getMenuInfantil = () => getMenu().filter(c => c.infantil && !c.soloMesero);

    const getPlatosPublicos = () => enLista(getMenuPublico());

    /* Se pregunta por un plato cientos de veces en cada dibujo de la
       pantalla. Se arma una lista por id y se guarda hasta que cambie algo
       de lo que la compone. */
    let ficha = null;
    function fichas() {
        let firma = '';
        try { firma = localStorage.getItem(K.overrides) + '|' + localStorage.getItem(K.platos); } catch (e) { /* sin almacén */ }
        if (!ficha || ficha.firma !== firma) {
            ficha = { firma, platos: new Map(), categorias: new Map() };
            getMenuCompleto().forEach(c => c.platos.forEach(p => {
                ficha.platos.set(p.id, { ...p, categoria: c.nombre, catId: c.id });
                ficha.categorias.set(p.id, c);
            }));
        }
        return ficha;
    }

    /** Qué plato es ese, esté o no a la venta. */
    function findPlato(id) {
        const p = fichas().platos.get(id);
        return p ? { ...p } : null;
    }

    /** La categoría de un plato, con sus reglas. */
    const findCategoria = platoId => fichas().categorias.get(platoId) || null;

    /* ---------------- LAS MESAS ----------------

       Mientras el gerente no toque nada son las de siempre, de la 1 a la
       que diga menu-data.js. La primera vez que cambia una, se escriben
       todas en la nube, y desde ahí la lista es esa.

       CADA MESA TIENE UN NÚMERO POR DENTRO Y UN NOMBRE POR FUERA. El de
       adentro es el que llevan los pedidos, las cuentas y los códigos QR,
       y no cambia nunca: así una mesa que hoy se llama "Terraza" se puede
       renombrar con la gente sentada sin que se pierda su cuenta. El de
       fuera es el único que se enseña. En las mesas de siempre son el
       mismo; una con nombre toma un número libre desde el 99 para abajo.
       -------------------------------------------- */

    const esNumero = t => /^\d+$/.test(t);

    /**
     * Lo que hace que dos mesas sean LA MISMA: "Mesa 5", "5" y "05";
     * "Terraza", "terraza" y "TERRÁZA". La nube tiene una lista con estas
     * claves, y es la que no deja repetir aunque dos celulares creen la
     * misma mesa a la vez.
     */
    const claveDeMesa = nombre => String(nombre).toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
        .replace(/^mesa\s+/, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
        .replace(/^0+(?=\d+$)/, '');

    /**
     * Todas, también las desactivadas: las numeradas primero y en orden.
     * `conNombre` es para el dibujo: "Terraza" no cabe con la letra de un "3".
     */
    function getMesas() {
        const guardadas = read(K.mesas, {}) || {};
        const nums = Object.keys(guardadas).filter(n => guardadas[n] && guardadas[n].nombre);
        if (!nums.length) {
            return Array.from({ length: Number(getConfig().mesas) || 11 }, (_, i) =>
                ({ n: i + 1, nombre: String(i + 1), clave: String(i + 1), activa: true, conNombre: false }));
        }
        return nums.map(n => ({ n: Number(n), nombre: String(guardadas[n].nombre), clave: guardadas[n].clave,
                                activa: guardadas[n].activa !== false, conNombre: !esNumero(guardadas[n].nombre) }))
            .sort((a, b) => esNumero(a.nombre) && esNumero(b.nombre) ? a.nombre - b.nombre
                : esNumero(a.nombre) !== esNumero(b.nombre) ? (esNumero(a.nombre) ? -1 : 1)
                : a.nombre.localeCompare(b.nombre, 'es'));
    }

    /** Lo que va dentro del botón de la mesa: "3" o "Terraza". */
    function rotuloMesa(n) {
        const m = getMesas().find(x => x.n === Number(n));
        return m ? m.nombre : String(n);
    }

    /** Cómo se dice: "Mesa 3", o "Terraza" a secas. */
    function nombreMesa(n) {
        const r = rotuloMesa(n);
        return esNumero(r) ? 'Mesa ' + r : r;
    }

    /** En medio de una frase: "la mesa 3", o "Terraza". */
    const laMesa = n => nombreMesa(n).replace(/^Mesa (\d+)$/, 'la mesa $1');

    /** Cómo empieza el código del pedido: "M3", o el nombre. */
    function siglaMesa(n) {
        const r = rotuloMesa(n);
        return esNumero(r) ? 'M' + r : r;
    }

    /**
     * Crea una mesa o cambia una que ya está.
     *
     * No va por la cola de los números: aquí importa saber YA si se pudo.
     * Una mesa repetida la rechaza la nube, y eso hay que decirlo con el
     * formulario todavía abierto.
     *
     * @param otraVez  ya se intentó y ese número de adentro lo acababa de
     *        tomar otra mesa: se toma el siguiente libre.
     */
    async function guardarMesa({ n, nombre, activa }, otraVez) {
        // "Mesa 12" es la 12; "Mesa Alta" se llama así
        const texto = String(nombre || '').trim().replace(/\s+/g, ' ').replace(/^mesa (\d+)$/i, '$1')
            .replace(/^0+(?=\d+$)/, '');
        const clave = claveDeMesa(texto);
        if (!clave) return { ok: false, motivo: 'Escribe el número o el nombre de la mesa.' };
        // El 0 es "para llevar" en todos los pedidos: una mesa así se confundiría
        if (clave === '0') return { ok: false, motivo: 'Las mesas se numeran desde la 1.' };
        if (texto.length > 20 || clave.length > 20) return { ok: false, motivo: 'Ese nombre es muy largo: 20 letras como máximo.' };
        if (/[<>]/.test(texto)) return { ok: false, motivo: 'El nombre no puede llevar < ni >.' };

        const repetida = () => {
            const otra = getMesas().find(m => m.clave === clave && m.n !== n);
            return otra && { ok: false, motivo: `Ya existe ${nombreMesa(otra.n)}` +
                (otra.activa ? '.' : ', pero está desactivada: actívala en vez de crear otra.') };
        };
        if (repetida()) return repetida();

        const mesas = getMesas();
        const usados = mesas.map(m => m.n);
        const propio = esNumero(texto) && texto >= 1 && texto <= 99 && !usados.includes(Number(texto)) ? Number(texto) : 0;
        const suyo = n || propio || Array.from({ length: 99 }, (_, i) => 99 - i).find(x => !usados.includes(x));
        if (!suyo) return { ok: false, motivo: 'Ya hay 99 mesas, que es lo máximo.' };

        const cambios = {};
        const poner = m => {
            cambios['mesas/' + m.n] = { nombre: m.nombre, clave: m.clave, activa: m.activa };
            cambios['mesasClaves/' + m.clave] = String(m.n);
        };
        // La primera vez se escriben todas: hasta ahora solo eran un número en el código
        if (!Object.keys(read(K.mesas, {}) || {}).length) mesas.forEach(poner);

        const antes = mesas.find(m => m.n === suyo);
        if (antes && antes.clave !== clave) cambios['mesasClaves/' + antes.clave] = null;
        poner({ n: suyo, nombre: texto, clave, activa: activa !== false });

        const r = await mandarAlMenu(cambios);
        if (r.ok) return { ok: true, n: suyo };
        // Si otro celular creó la misma hace un segundo, el motivo es ese
        if (repetida()) return repetida();
        const ocupado = !n && getMesas().some(m => m.n === suyo) && !usados.includes(suyo);
        return ocupado && !otraVez ? guardarMesa({ nombre, activa }, true) : r;
    }

    /* ---------------- LOS PLATOS DEL GERENTE ---------------- */

    /* La primera letra del id dice si se cocina: las reglas de la nube no
       pueden leer el menú, y de ahí sacan qué se bloquea en la parrilla.
       'r' es una porción y 'b' una bebida, que se piden a cualquier hora;
       todo lo demás se cocina. Igual que en menu-data.js. */
    const PREFIJO = { porciones: 'rn', bebidas: 'bn' };
    const nuevoIdPlato = cat => (PREFIJO[cat] || 'n') + Date.now().toString(36) +
                                Math.random().toString(36).slice(2, 6);

    /** Un plato que no estaba en la carta. Con el mismo id se puede repetir sin duplicar. */
    const crearPlato = (id, f) => mandarAlMenu({ ['platos/' + id]: { ...f, creado: horaNube() } });

    /**
     * Le cambia a un plato solo los campos que se le pasan, sea de los de
     * siempre o de los que creó el gerente. La ficha original no se toca:
     * los cambios van encima, y por eso se pueden deshacer.
     *
     * @param cat  a qué categoría pasa. Solo la de un plato nuevo, que es
     *        la única que está en la nube y no en menu-data.js.
     */
    function cambiarPlato(id, campos, cat) {
        const cambios = {};
        Object.keys(campos).forEach(c => { cambios[`overrides/${id}/${c}`] = campos[c]; });
        if (cat) cambios[`platos/${id}/cat`] = cat;
        return mandarAlMenu(cambios);
    }

    /** Varios datos del menú de un solo golpe: o entran todos, o ninguno. */
    async function mandarAlMenu(cambios) {
        if (typeof Sync === 'undefined' || !Sync.activo) {
            aplicarMenuRemoto(cambios, '/', true);      // un local sin nube: en su aparato
            return { ok: true };
        }
        if (!Sync.haySesion()) return { ok: false, motivo: SIN_SESION };

        const rutas = Object.keys(cambios).map(k => 'menu/' + k);

        /* "Deshacer los cambios" escribe la rama entera. Si todavía no ha
           salido va primero: saliendo después, borraría esto. */
        const falta = () => porGuardar().some(g => !g.hecho && rutas.some(r => abarca(g, r)));
        if (falta()) {
            tropiezos = 0;
            await vaciarGuardado();
            if (falta()) return { ok: false, motivo: 'Todavía se está guardando lo anterior. Vuelve a intentarlo.' };
        }

        // Lo que estuviera esperando para esos mismos sitios ya es viejo
        porGuardar().filter(g => rutas.indexOf(g.ruta) >= 0).forEach(g => { cambiarPendiente(g.id, null); marcar(g.ruta, null); });
        rutas.forEach(soltarLoDeAfuera);

        const r = await Sync.enviar('menu', cambios, 'PATCH');
        if (r.ok) { aplicarMenuRemoto(cambios, '/', true); return { ok: true }; }

        const motivo = Sync.fallo() || 'La nube no respondió.';
        const m = await Sync.leer('menu', true);        // qué hay de verdad
        if (m === undefined) return { ok: false, motivo };
        aplicarMenuRemoto(m, '/', false);
        // Quedarse sin respuesta no es lo mismo que no haber llegado
        const llego = !r.status && Object.keys(cambios).every(k => iguales(loQueTrae(m, '/', k), cambios[k]));
        return llego ? { ok: true } : { ok: false, motivo };
    }

    /* CADA CAMPO EN SU SITIO, no la lista entera de cambios.

       Se mandaban todos los platos con cada precio. El que tenía el panel
       abierto desde la tarde, con un agotado que ya no era verdad,
       cambiaba un precio y volvía a apagar el plato en todo el local. */
    function setOverride(platoId, patch) {
        const ov = getOverrides();
        ov[platoId] = Object.assign(ov[platoId] || {}, patch);
        write(K.overrides, ov);
        Object.keys(patch).forEach(campo =>
            guardarEnNube(`menu/overrides/${platoId}/${campo}`, patch[campo]));
    }

    /* Un plato desactivado sigue desactivado: "deshacer mis cambios" es
       para los precios y los agotados, y no puede volver a poner a la
       venta, sin avisar, algo que el local ya no hace. */
    function resetOverrides() {
        const quedan = {};
        Object.entries(getOverrides()).forEach(([id, o]) => {
            if (o && typeof o.inactivo === 'boolean') quedan[id] = { inactivo: o.inactivo };
        });
        write(K.overrides, quedan);
        guardarEnNube('menu/overrides', Object.keys(quedan).length ? quedan : null);
    }

    /* ------------------------------------------------------------
       QUE LO QUE ESCRIBE EL GERENTE SE QUEDE ESCRITO

       Un número del panel se mandaba UNA vez y ya. Si el wifi parpadeaba
       en ese segundo no salía, y el siguiente aviso de la nube —que
       seguía teniendo el de antes— lo borraba de la pantalla. "Hay que
       ponerlo varias veces" era, la mitad de las veces, esto.

       Ahora todo lo que cambia el gerente pasa por aquí:

         · EN ORDEN Y DE UNO EN UNO. Escribir 12 y corregirlo a 15 eran
           dos envíos sueltos: si el primero tardaba más, ganaba el 12.

         · SE INSISTE HASTA QUE ENTRA, aunque se cambie de pantalla o se
           recargue. Solo se deja de insistir si la nube dice que NO se
           puede: entonces se dice por qué y se vuelve a poner lo que de
           verdad hay.

         · LO MÍO VA ENCIMA MIENTRAS TANTO. Lo que llega de la nube se
           guarda, pero sobre lo que todavía no entró se vuelve a poner lo
           que escribió el gerente. Se suelta cuando la nube lo repite, que
           es la señal de que ya lo tiene.

       La lista vive en el almacén del aparato y no en la memoria: la
       comanda y el panel abiertos en el mismo celular comparten almacén, y
       la comanda, que pregunta por el menú cada seis segundos, también
       tiene que respetar lo que va en camino.
       ------------------------------------------------------------ */

    const INSISTIR  = [2000, 5000, 10000, 20000, 30000];
    const SE_SUELTA = 10000;               // si la nube no lo repite, se suelta igual
    const VALE_POR  = 2 * 3600 * 1000;     // lo de una visita anterior, hasta cuándo se manda

    // Qué parte del almacén corresponde a cada rama de la nube
    const RAMAS = {
        [K.overrides]: 'menu/overrides',
        [K.stock]:     'menu/stock'
    };
    const claveDe = ruta => Object.keys(RAMAS).find(k => (ruta + '/').indexOf(RAMAS[k] + '/') === 0);
    const dentroDe = ruta => ruta.slice(RAMAS[claveDe(ruta)].length) || '/';

    const comoVan   = {};      // ruta -> { estado, motivo, valor }
    const esperando = {};      // id del envío -> a quién avisarle si salió
    let avisarGuardado = () => {};
    let ocupado   = false;     // ya hay una vuelta mandando la lista
    let enElAire  = null;      // el envío que está viajando ahora mismo
    let tropiezos = 0;
    let relojGuardar = null;

    const hayNube = () => typeof Sync !== 'undefined' && Sync.activo && Sync.haySesion();

    /** La hora de la nube si se sabe; si no, la de este aparato. */
    const horaNube = () => (typeof Sync !== 'undefined' && Sync.ahora) ? Sync.ahora() : Date.now();

    const porGuardar = () => read(K.porGuardar, []);
    const vigente = g => g.hecho ? Date.now() - g.hecho < SE_SUELTA : horaNube() - g.cuando < VALE_POR;

    function cambiarPendiente(id, cambios) {
        write(K.porGuardar, porGuardar()
            .map(g => g.id === id ? (cambios && Object.assign(g, cambios)) : g)
            .filter(Boolean));
    }

    /* Lo que la nube ya tiene se cuida unos segundos, por si detrás llega
       un aviso viejo. Pero si era la rama entera —"deshacer los cambios"—
       y ahora se cambia algo de adentro, cuidarlo taparía lo nuevo. */
    const abarca = (g, ruta) => ruta.indexOf(g.ruta + '/') === 0;
    const soltarLoDeAfuera = ruta =>
        porGuardar().filter(g => g.hecho && abarca(g, ruta)).forEach(g => cambiarPendiente(g.id, null));

    function contestar(id, salio) {
        if (esperando[id]) esperando[id](salio);
        delete esperando[id];
    }

    /**
     * Cómo va ese dato: 'guardando', 'guardado', 'reintentando' o 'error'
     * con su motivo. `null` si desde que se abrió la pantalla nadie lo tocó.
     */
    const comoVa = ruta => comoVan[ruta] || null;

    function marcar(ruta, estado, motivo, valor) {
        if (estado) comoVan[ruta] = { estado, motivo: motivo || '', valor };
        else delete comoVan[ruta];
        avisarGuardado(ruta, comoVan[ruta] || null);
    }

    /**
     * Deja un dato en su sitio de la nube. `null` lo borra.
     *
     * Devuelve si entró AL PRIMER INTENTO. Que no haya entrado no quiere
     * decir que se perdiera: se sigue insistiendo, y cómo va se pregunta
     * con comoVa().
     */
    function guardarEnNube(ruta, valor) {
        // Un local sin nube guarda en su aparato, y ahí ya está guardado
        if (typeof Sync === 'undefined' || !Sync.activo) {
            marcar(ruta, 'guardado');
            return Promise.resolve(false);
        }
        if (!Sync.haySesion()) return noSePudo(ruta, valor, SIN_SESION).then(() => false);

        const g = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            ruta, valor: valor === undefined ? null : valor,
            cuando: (valor && valor.puesto) || horaNube()
        };
        soltarLoDeAfuera(ruta);
        // Lo que estaba pendiente para ese mismo sitio ya no hace falta
        const sobra = x => x.ruta === ruta || x.ruta.indexOf(ruta + '/') === 0;
        const cola = porGuardar();
        write(K.porGuardar, cola.filter(x => !sobra(x)).concat(g));
        cola.filter(sobra).forEach(x => {
            if (x.ruta !== ruta) delete comoVan[x.ruta];
            if (x.id !== enElAire) contestar(x.id, false);
        });

        marcar(ruta, 'guardando');
        const salio = new Promise(r => { esperando[g.id] = r; });
        vaciarGuardado();
        return salio;
    }

    const SIN_SESION = 'Se cerró la sesión. Vuelve a entrar con tu correo y clave.';

    /**
     * La nube dijo que no. La pantalla no puede quedarse enseñando algo que
     * la nube no tiene: se pregunta qué hay de verdad y se pone eso.
     */
    async function noSePudo(ruta, valor, motivo) {
        const real = await Sync.leer(ruta, true);
        if (porGuardar().some(g => g.ruta === ruta)) return;    // ya escribió otra cosa
        if (real !== undefined) aplicarAviso(claveDe(ruta), real, dentroDe(ruta), false);
        marcar(ruta, 'error', motivo, valor);
    }

    async function vaciarGuardado() {
        if (ocupado || !hayNube()) return;
        ocupado = true;
        clearTimeout(relojGuardar);
        try {
            let g;
            while ((g = porGuardar().find(x => !x.hecho && vigente(x)))) {
                enElAire = g.id;
                const r = await mandarUno(g).catch(() => ({ ok: false, status: 0 }));
                enElAire = null;

                // ¿Sigue siendo lo último, o mientras viajaba se escribió otra cosa?
                const mio = porGuardar().find(x => x.id === g.id);
                contestar(g.id, r.ok);

                if (r.ok) {
                    tropiezos = 0;
                    if (!mio) continue;
                    // Si la nube ya lo repitió antes de contestar, no hay nada que cuidar
                    cambiarPendiente(g.id, mio.eco || r.gano ? null : { hecho: Date.now() });
                    if (r.gano) aplicarAviso(claveDe(g.ruta), r.gano, dentroDe(g.ruta), false);
                    marcar(g.ruta, r.gano ? null : 'guardado');
                    continue;
                }

                const cerrada = !Sync.haySesion();
                if (cerrada || [400, 401, 403, 404].indexOf(r.status) >= 0) {
                    if (!mio) continue;
                    const motivo = cerrada ? SIN_SESION : Sync.fallo();
                    cambiarPendiente(g.id, null);
                    await noSePudo(g.ruta, g.valor, motivo);
                    continue;
                }

                // No llegó. Se queda en la lista y se vuelve a intentar solo.
                const motivo = Sync.fallo();
                porGuardar().filter(x => !x.hecho).forEach(x => {
                    cambiarPendiente(x.id, { intentos: (x.intentos || 0) + 1 });
                    marcar(x.ruta, 'reintentando', motivo);
                });
                relojGuardar = setTimeout(vaciarGuardado,
                    INSISTIR[Math.min(tropiezos++, INSISTIR.length - 1)]);
                return;
            }
        } finally {
            ocupado = false;
        }
    }

    /**
     * Un número de la nevera que lleva rato esperando se compara antes de
     * mandarlo: si otro celular puso después uno más nuevo, el bueno es
     * ese, y el que se quedó sin red no puede venir a pisarlo.
     */
    async function mandarUno(g) {
        if (g.intentos && claveDe(g.ruta) === K.stock) {
            const hay = await Sync.leer(g.ruta, true);
            if (hay === undefined) return { ok: false, status: 0 };
            if (hay && hay.puesto > g.cuando) return { ok: true, status: 200, gano: hay };
        }
        return Sync.enviar(g.ruta, g.valor, 'PUT');
    }

    /** Volver a intentarlo ya, sin esperar el turno. */
    function reintentarGuardar() { tropiezos = 0; vaciarGuardado(); }

    /**
     * Lo que se quedó a medio camino al cambiar de pantalla o al recargar.
     *
     * Lo llama cualquier pantalla del local al abrirse: el asador pone el
     * pollo en el panel y vuelve a la parrilla sin esperar, y es la
     * parrilla la que termina de mandarlo. Lo de hace horas ya no se
     * manda —pudo cambiar mil veces desde entonces— y el panel lo dice.
     */
    function retomarGuardado(enPanel) {
        porGuardar().filter(g => !g.hecho).forEach(g => {
            if (vigente(g)) {
                cambiarPendiente(g.id, { intentos: (g.intentos || 0) + 1 });
                marcar(g.ruta, 'guardando');
            } else if (enPanel) {
                cambiarPendiente(g.id, null);
                marcar(g.ruta, 'error', 'Se quedó sin enviar porque no hubo conexión.', g.valor);
            }
        });
        vaciarGuardado();
    }

    if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('online', reintentarGuardar);
    }

    /**
     * Lo que trae ese aviso para ese sitio. `undefined` si no lo alcanza:
     * un aviso del pollo no dice nada de la carne.
     */
    function loQueTrae(dato, ruta, sitio) {
        const r = String(ruta || '/').split('/').filter(Boolean);
        const s = sitio.split('/').filter(Boolean);
        if (!r.slice(0, s.length).every((x, i) => x === s[i])) return undefined;
        if (r.length > s.length) return NaN;            // cambió algo de adentro
        const v = s.slice(r.length).reduce((n, x) => (n && typeof n === 'object') ? n[x] : null, dato);
        return v === undefined ? null : v;
    }

    /** Sin importar en qué orden vengan los campos. */
    function iguales(a, b) {
        if (a === b) return true;
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
        const ka = Object.keys(a), kb = Object.keys(b);
        return ka.length === kb.length && ka.every(k => iguales(a[k], b[k]));
    }

    /**
     * Guarda lo que avisó la nube y vuelve a poner encima lo que el gerente
     * escribió y todavía no ha entrado.
     */
    function aplicarRemoto(clave, dato, ruta, esRetoque) {
        aplicarAviso(clave, dato, ruta, esRetoque);

        const cola = porGuardar();
        if (!cola.length) return;          // lo normal en todos los demás celulares

        // Un retoque es lo mismo que varios avisos, uno por campo
        const avisos = esRetoque
            ? Object.keys(dato || {}).map(k => [`${ruta || ''}/${k}`, dato[k]])
            : [[ruta, dato]];

        cola.filter(g => claveDe(g.ruta) === clave).forEach(g => {
            if (!vigente(g)) { if (g.hecho) cambiarPendiente(g.id, null); return; }
            const sitio = dentroDe(g.ruta);

            avisos.forEach(([r, d]) => {
                const llego = loQueTrae(d, r, sitio);
                if (llego === undefined) return;

                // Otro celular puso después un número más nuevo: manda ese
                if (llego && llego.puesto > g.cuando) {
                    cambiarPendiente(g.id, null);
                    marcar(g.ruta, null);
                    return;
                }
                // La nube repitió lo mío: ya lo tiene, y desde aquí manda ella
                if (iguales(llego, g.valor)) { cambiarPendiente(g.id, g.hecho ? null : { eco: true }); return; }

                aplicarAviso(clave, g.valor, sitio, false);
            });
        });
    }

    /* ------------------------------------------------------------
       LO QUE LLEGA DE LA NUBE, EN SU SITIO

       Firebase NO manda siempre la rama entera. Cuando cambia un solo
       hijo manda solo ese hijo, y en la ruta dice cuál es:

           ruta "/"        el dato es TODO lo que hay en la rama
           ruta "/pollo"   el dato es SOLO el pollo; lo demás sigue ahí
           patch           el dato son solo los campos que cambiaron

       Guardar el segundo como si fuera el primero borra todo lo demás.
       Así desaparecían los números de "Lo que hay hoy": el gerente
       corregía el pollo, la nube le devolvía el eco de ESE hijo, y la
       nevera entera pasaba a valer { hay: 3, puesto: … }. En pantalla,
       todo "sin límite" — y al escribir el siguiente número, esa basura
       se publicaba a la nube y dejaba sin número a todo el local.

       Es el mismo cuidado que ya tenían las comandas en servicio.js.
       ------------------------------------------------------------ */
    function aplicarAviso(clave, dato, ruta, esRetoque) {
        const partes = String(ruta || '/').split('/').filter(Boolean);

        // La rama entera: lo de antes se tira, que es lo que se pidió
        if (!partes.length && !esRetoque) { write(clave, dato || {}); return; }

        const todo = read(clave, {});
        let nodo = todo;

        /* Un retoque nombra en su ruta el sitio ENTERO y trae dentro los
           campos; un dato completo nombra en la ruta el campo que se
           reemplaza. Por eso uno baja un escalón más que el otro. */
        const hasta = esRetoque ? partes.length : partes.length - 1;
        for (let i = 0; i < hasta; i++) {
            if (!nodo[partes[i]] || typeof nodo[partes[i]] !== 'object') nodo[partes[i]] = {};
            nodo = nodo[partes[i]];
        }

        if (esRetoque) {
            Object.keys(dato || {}).forEach(k => {
                if (dato[k] === null) delete nodo[k];
                else nodo[k] = dato[k];
            });
        } else {
            const ultima = partes[partes.length - 1];
            if (dato === null || dato === undefined) delete nodo[ultima];
            else nodo[ultima] = dato;
        }

        write(clave, todo);
    }

    /* Lo que trae la rama 'menu' y dónde se guarda cada cosa. La lista de
       claves de las mesas no: solo le sirve a la nube, para no repetir. */
    const DEL_MENU = { overrides: K.overrides, stock: K.stock, mesas: K.mesas, platos: K.platos };

    /**
     * Reparte lo que avisa la rama 'menu': agotados y precios, lo que hay
     * hoy, las mesas y los platos nuevos. Todo llega por una sola conexión.
     *
     * LA RUTA HAY QUE PASARLA. Firebase avisa del hijo que cambió, no de la
     * rama entera, y tomar un hijo por la rama entera borra todo lo demás.
     *
     *   ruta "/"               todo el menú: { overrides, stock, mesas… }
     *   ruta "/stock/pollo"    solo el pollo
     *   retoque en "/stock"    varios campos sueltos de esa rama
     *
     * Un retoque es lo mismo que varios avisos completos, uno por campo, y
     * así se trata: cada campo con su ruta entera.
     *
     * @param solo  qué partes interesan, si no son todas. La carta del
     *        comensal no usa el stock: su celular no puede restar.
     * @returns si de verdad cambió algo: quien pregunta cada tanto no
     *        tiene por qué volver a dibujar cada vez.
     */
    function aplicarMenuRemoto(datos, ruta, esRetoque, solo) {
        const quiere = k => DEL_MENU[k] && (!solo || solo.indexOf(k) >= 0);
        const comoEsta = () => JSON.stringify(Object.values(DEL_MENU).map(k => read(k, null)));
        const antes = comoEsta();
        const base = String(ruta || '/').split('/').filter(Boolean);
        const avisos = esRetoque
            ? Object.keys(datos || {}).map(k => [base.concat(k.split('/').filter(Boolean)), datos[k]])
            : [[base, datos]];

        avisos.forEach(([partes, dato]) => {
            if (!partes.length) {
                Object.keys(DEL_MENU).filter(quiere).forEach(k =>
                    aplicarRemoto(DEL_MENU[k], dato && dato[k], '/', false));
                return;
            }
            if (quiere(partes[0])) aplicarRemoto(DEL_MENU[partes[0]], dato, '/' + partes.slice(1).join('/'), false);
        });
        return comoEsta() !== antes;
    }

    /**
     * Guarda los cambios que llegan de la nube sin volver a subirlos,
     * para no entrar en un ciclo.
     *
     * Quien pregunta cada tanto —el celular del mesero— llama sin ruta y
     * eso quiere decir "esto es todo lo que hay". Quien escucha en vivo
     * tiene que pasar la ruta y el aviso tal como se los dio la nube.
     */
    function aplicarOverridesRemotos(ov, ruta, esRetoque) {
        aplicarRemoto(K.overrides, ov, ruta, esRetoque);
    }

    /* La ficha del local no se borra por un aviso vacío: si la rama
       llegara sin nada, el menú se quedaría sin nombre ni horario por un
       tropiezo de la nube. Los cambios de un solo campo sí se aplican. */
    function aplicarConfigRemota(c, ruta, esRetoque) {
        const raiz = !esRetoque && !String(ruta || '/').split('/').filter(Boolean).length;
        if (raiz && !c) return;
        aplicarAviso(K.config, c, ruta, esRetoque);
    }

    /* ---------------- LO QUE HAY EN LA NEVERA ----------------

       Aquí solo se guarda LO QUE PUSO EL GERENTE ("hoy hay 12 pollos") y
       cuándo lo puso. Cuántos quedan NO se guarda: se resta contra las
       comandas cada vez que se pregunta.

       Es a propósito. Un número que van bajando cinco celulares a la vez
       termina mintiendo la noche que dos meseros toquen al mismo tiempo,
       y anular un pedido no lo devuelve. Una resta da igual en los cinco
       celulares y devuelve el pollo sola.
       -------------------------------------------------------- */

    function getStock() { return read(K.stock, {}); }

    /**
     * Cuánto hay de un producto. `hay` en null o vacío = sin límite, que
     * es como funcionaba todo hasta ahora.
     *
     * Se apunta CUÁNDO se puso, y de ahí en adelante se cuenta. Así
     * "llegaron 10 más" es volver a escribir el número, sin cuentas: lo
     * vendido antes ya no se le resta.
     */
    function setStock(producto, hay) {
        const s = getStock();
        if (hay === null || hay === '' || isNaN(hay)) delete s[producto];
        else s[producto] = { hay: Math.max(0, Math.floor(Number(hay))), puesto: horaNube() };
        write(K.stock, s);

        /* SOLO ESE PRODUCTO, no la nevera entera.

           Mandándola entera, poner el pollo y enseguida la carne salían
           dos copias: la primera solo con el pollo. Su eco llegaba
           cuando la carne ya estaba escrita, se tomaba por "esto es todo
           lo que hay" y la carne desaparecía de la pantalla. Y si la
           segunda no salía, se perdía también en la nube. Escribiendo
           cada uno en su sitio, un número no puede pisar a otro. */
        const salio = guardarEnNube('menu/stock/' + producto, s[producto] || null);

        return { valor: s[producto] || null, salio };
    }

    /** Quitar todos los números de una vez: una sola escritura, no una por producto. */
    function quitarStock() {
        write(K.stock, {});
        return guardarEnNube('menu/stock', null);
    }

    function aplicarStockRemoto(s, ruta, esRetoque) {
        aplicarRemoto(K.stock, s, ruta, esRetoque);
    }

    /* El espejo para la carta del comensal.

       Su celular no puede leer las comandas —son los pedidos de las
       mesas y no son de él— así que no puede restar. El celular del que
       toma el pedido publica aquí cuántos quedan y la carta lo lee.

       Si el espejo se atrasa no se vende de más: el pedido del comensal
       pasa por el mesero, y el mesero sí tiene la cuenta buena. */
    function getEspejo() { return read(K.espejo, {}); }

    function publicarEspejo(quedan) {
        write(K.espejo, quedan || {});
        if (typeof Sync !== 'undefined' && Sync.activo && Sync.haySesion()) {
            Sync.guardar('stock', quedan || {});
        }
    }

    function aplicarEspejoRemoto(q, ruta, esRetoque) {
        aplicarAviso(K.espejo, q, ruta, esRetoque);
    }

    function toggleAgotado(platoId) {
        const p = findPlato(platoId);
        if (!p) return false;
        const nuevo = !p.agotado;
        setOverride(platoId, { agotado: nuevo });
        return nuevo;
    }

    /* ---------------- CARRITO ---------------- */

    function getCarrito()      { return read(K.carrito, []); }
    function saveCarrito(c)    { write(K.carrito, c); }
    function limpiarCarrito()  { localStorage.removeItem(K.carrito); }

    /* ---------------- PEDIDOS ---------------- */

    function getPedidos() {
        return read(K.pedidos, []);
    }

    /** Código corto y legible para que el mesero lo cante en cocina. */
    function nuevoCodigo() {
        const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
        return letras[Math.floor(Math.random() * letras.length)] +
               String(Math.floor(Math.random() * 90) + 10);
    }

    function guardarPedido(pedido) {
        const lista = getPedidos();
        const registro = {
            ...pedido,
            id: Date.now(),
            codigo: nuevoCodigo(),
            creado: Date.now(),
            estado: 'nuevo'
        };
        lista.unshift(registro);
        // Se conservan los últimos 300 pedidos para no llenar el almacenamiento
        write(K.pedidos, lista.slice(0, 300));
        write(K.pedidoAct, registro);

        /* Ya no se sube a la nube.
           Este registro es del comensal: le sirve para su aviso de "tu
           pedido va en camino" y vive en su propio celular. A la cocina
           lo que le llega es la comanda que el mesero confirma, y el
           panel cuenta esas. Subirlo también aquí llenaba una rama que
           el panel ignoraba a propósito para no contar dos veces el
           mismo pedido: se escribía, se guardaba, y no lo leía nadie. */
        return registro;
    }

    /** Mezcla los pedidos que llegan de la nube con los de este aparato. */
    function mezclarPedidosRemotos(remotos) {
        const propios = getPedidos();
        const porId = new Map(propios.map(p => [p.id, p]));

        Object.entries(remotos || {}).forEach(([llave, ped]) => {
            if (!ped || !ped.id) return;
            const previo = porId.get(ped.id);
            // El estado que puso el gerente manda sobre el que venía del pedido
            porId.set(ped.id, Object.assign({}, ped, previo ? { estado: previo.estado } : {}, { llaveNube: llave }));
        });

        return [...porId.values()].sort((a, b) => b.creado - a.creado);
    }

    function getPedidoActivo() {
        return read(K.pedidoAct, null);
    }

    function cerrarPedidoActivo() {
        localStorage.removeItem(K.pedidoAct);
    }

    function setEstadoPedido(id, estado) {
        const lista = getPedidos();
        const p = lista.find(x => x.id === id);
        if (p) { p.estado = estado; write(K.pedidos, lista); }
    }

    function borrarPedidos() {
        localStorage.removeItem(K.pedidos);
        localStorage.removeItem(K.pedidoAct);
    }

    /* ---------------- VISTAS (para las estadísticas) ---------------- */

    /* Lo que este comensal lleva mirado en esta visita, todavía sin mandar.
       Antes cada plato que pasaba por la pantalla era un envío a la nube y
       un registro guardado para siempre: veinte por visita, mil en una
       noche buena, y nada los borraba nunca. El panel se los bajaba todos
       cada vez que se abría, para calcular una sola cosa. */
    let vistasPorMandar = {};

    function registrarVista(platoId) {
        const v = read(K.vistas, {});
        v[platoId] = (v[platoId] || 0) + 1;
        write(K.vistas, v);
        vistasPorMandar[platoId] = (vistasPorMandar[platoId] || 0) + 1;
    }

    /**
     * Manda de una sola vez todo lo que miró este comensal.
     *
     * Se llama cuando se va o cuando pide, no mientras hace scroll: no
     * hay ninguna prisa por este dato y sí la hay por que la red esté
     * libre para lo que sí importa, que es el pedido.
     *
     * VA A UN CASILLERO NUMERADO, no a una lista sin fondo. Esto lo puede
     * escribir cualquiera que abra la carta, y una lista que solo crece la
     * puede llenar un robot hasta tumbar la nube entera. Son diez mil
     * casilleros, cada uno se puede volver a usar a la semana, y si justo
     * le toca uno ocupado se pierde la cuenta de una visita: nada.
     */
    function enviarVistas() {
        const platos = Object.keys(vistasPorMandar).map(id => id + ':' + Math.min(999, vistasPorMandar[id])).join(',').slice(0, 899);
        vistasPorMandar = {};
        if (!platos) return;
        if (typeof Sync !== 'undefined' && Sync.activo && Sync.todoONada) {
            Sync.todoONada({ ['vistas/' + Math.floor(Math.random() * 10000)]: { platos, cuando: { '.sv': 'timestamp' } } });
        }
    }

    /** Suma a las vistas de este aparato las que llegan de la nube. */
    function mezclarVistasRemotas(remotas) {
        const total = Object.assign({}, read(K.vistas, {}));
        Object.values(remotas || {}).forEach(v => {
            if (!v) return;
            // Lo que se guarda hoy: una visita entera escrita en un renglón, "p1:3,c2:1"
            if (typeof v.platos === 'string') {
                v.platos.split(',').forEach(par => {
                    const [id, n] = par.split(':');
                    if (id && Number(n) > 0) total[id] = (total[id] || 0) + Math.min(999, Number(n));
                });
            // Lo de antes de los casilleros, plato por plato
            } else if (v.platos) {
                Object.keys(v.platos).forEach(id => {
                    total[id] = (total[id] || 0) + (Number(v.platos[id]) || 0);
                });
            // Y lo de antes, un registro por plato. Sigue contando: son
            // meses de datos del local y no hay por qué tirarlos.
            } else if (v.plato) {
                total[v.plato] = (total[v.plato] || 0) + 1;
            }
        });
        return total;
    }

    function getVistas() { return read(K.vistas, {}); }

    /* ---------------- ESTADÍSTICAS ---------------- */

    /**
     * Si se le pasan pedidos y vistas ya mezclados con los de la nube,
     * calcula sobre esos; si no, sobre los de este aparato.
     */
    function getStats(pedidosDados, vistasDadas) {
        const pedidos = pedidosDados || getPedidos();
        const vistas  = vistasDadas  || getVistas();

        const vendidos = {};   // platoId -> { cantidad, total }
        let ingresos = 0;
        let conSugerencia = 0;

        pedidos.forEach(ped => {
            ingresos += ped.total || 0;
            if (ped.aceptoSugerencia) conSugerencia++;
            (ped.items || []).forEach(it => {
                if (!vendidos[it.id]) vendidos[it.id] = { cantidad: 0, total: 0 };
                vendidos[it.id].cantidad += it.cantidad;
                vendidos[it.id].total    += it.cantidad * it.precio;
            });
        });

        // Lo que ya no se vende sale solo si se vendió: no se borra la historia
        const platos = enLista(getMenuCompleto()).filter(p => !p.inactivo || vendidos[p.id]);

        const ranking = platos.map(p => {
            const v = vendidos[p.id] || { cantidad: 0, total: 0 };
            return {
                id: p.id,
                nombre: p.nombre,
                categoria: p.categoria,
                precio: p.precio,
                vistas: vistas[p.id] || 0,
                vendidos: v.cantidad,
                ingreso: v.total,
                // Interés sin ventas = la señal más útil para el dueño
                conversion: vistas[p.id] ? (v.cantidad / vistas[p.id]) : null
            };
        }).sort((a, b) => b.vendidos - a.vendidos || b.vistas - a.vistas);

        return {
            totalPedidos: pedidos.length,
            ingresos,
            ticketPromedio: pedidos.length ? ingresos / pedidos.length : 0,
            tasaSugerencia: pedidos.length ? conSugerencia / pedidos.length : 0,
            ranking
        };
    }

    /* ---------------- EXPORTAR menu-data.js ----------------

       ESTE ARCHIVO TIENE QUE SALIR COMPLETO.

       Antes se escribía campo por campo, a mano: nombre, precio, foto y
       poco más. Servía cuando el menú era solo un menú. Después llegaron
       la estación de cada plato, las siglas, los atajos, los cubiertos,
       las guarniciones y la conexión con la nube — y ninguno de esos
       campos estaba en la lista, así que el archivo generado los
       borraba. Quien lo subiera al sitio se quedaba con el menú del
       comensal funcionando y el sistema de comandas muerto, sin un solo
       mensaje de error, porque el archivo se veía perfecto.

       Por eso ya no hay lista de campos: se copia lo que HAY. El día que
       agregues un campo nuevo, sale solo.
       ---------------- */

    /** Nombre de campo sin comillas cuando se puede, para que se lea bien. */
    const llaveJs = k => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);

    /** Cualquier valor, tal cual, en una sola línea. */
    function valorJs(v, campo) {
        // Los precios se leen mejor con sus dos decimales: 3.50, no 3.5
        if (campo === 'precio' && typeof v === 'number' && !isNaN(v)) return v.toFixed(2);
        if (Array.isArray(v)) return '[' + v.map(x => valorJs(x)).join(', ') + ']';
        if (v && typeof v === 'object') return '{ ' + paresJs(v).join(', ') + ' }';
        return JSON.stringify(v);
    }

    /** Los pares de un objeto, saltándose lo que no tiene valor. */
    const paresJs = obj => Object.keys(obj)
        .filter(k => obj[k] !== undefined)
        .map(k => `${llaveJs(k)}: ${valorJs(obj[k], k)}`);

    /** Un objeto suelto del archivo, con cada campo en su renglón. */
    const bloqueJs = (nombre, obj) =>
        `const ${nombre} = {\n` + paresJs(obj).map(l => '    ' + l).join(',\n') + `\n};\n`;

    /**
     * Genera el contenido de menu-data.js con los cambios del gerente
     * ya incorporados, para dejarlos fijos en el sitio.
     */
    function exportarMenuData() {
        const partes = [
            `/* Generado desde el panel del gerente — ${new Date().toLocaleString('es-EC')}\n` +
            `   Reemplaza con esto el archivo js/menu-data.js del sitio. */\n`,
            bloqueJs('RESTAURANTE', getConfig())
        ];

        /* Se copian tal cual: la lista del equipo, la conexión con la
           nube, los nombres de las guarniciones y las formas de servir.
           Si faltara cualquiera, el sistema de comandas no vuelve a
           arrancar. CAMBIOS es una lista y no un objeto, así que va por
           su lado: bloqueJs escribe llaves y lo dejaría inservible.

           Las clases de menestra también: sin ellas el pedido se manda
           sin preguntar de qué es, que es justo el olvido que vinieron
           a tapar — y nadie lo notaría, porque nada se rompe. */
        if (typeof EQUIPO       !== 'undefined') partes.push(bloqueJs('EQUIPO', EQUIPO));
        if (typeof FIREBASE     !== 'undefined') partes.push(bloqueJs('FIREBASE', FIREBASE));
        if (typeof PUSH         !== 'undefined') partes.push(bloqueJs('PUSH', PUSH));
        if (typeof GUARNICIONES !== 'undefined') partes.push(bloqueJs('GUARNICIONES', GUARNICIONES));
        if (typeof CAMBIOS      !== 'undefined')
            partes.push(`const CAMBIOS = ${JSON.stringify(CAMBIOS, null, 4)};\n`);
        if (typeof MENESTRAS    !== 'undefined') partes.push(bloqueJs('MENESTRAS', MENESTRAS));
        if (typeof PRODUCTOS    !== 'undefined') partes.push(bloqueJs('PRODUCTOS', PRODUCTOS));

        // Todos, también los que creó el gerente y los que desactivó
        const cats = getMenuCompleto().map(cat => {
            const { platos, ...resto } = cat;
            return [
                '    {',
                paresJs(resto).map(l => '        ' + l).join(',\n') + ',',
                '        platos: [',
                platos.map(({ nuevo, ...p }) => '            { ' + paresJs(p).join(', ') + ' }').join(',\n'),
                '        ]',
                '    }'
            ].join('\n');
        }).join(',\n');

        partes.push(`const MENU = [\n${cats}\n];\n`);
        return partes.join('\n');
    }

    return {
        getConfig, saveConfig,
        getMenu, getMenuCompleto, getPlatos, findPlato, findCategoria,
        getMenuPublico, getMenuInfantil, getPlatosPublicos,
        getMesas, rotuloMesa, nombreMesa, laMesa, siglaMesa, guardarMesa,
        nuevoIdPlato, crearPlato, cambiarPlato,
        setOverride, resetOverrides, toggleAgotado, getOverrides,
        getStock, setStock, quitarStock, getEspejo, publicarEspejo,
        comoVa, reintentarGuardar, retomarGuardado,
        alGuardar: f => { avisarGuardado = f || (() => {}); },
        getCarrito, saveCarrito, limpiarCarrito,
        guardarPedido, getPedidos, getPedidoActivo, cerrarPedidoActivo,
        setEstadoPedido, borrarPedidos,
        registrarVista, enviarVistas, getVistas,
        getStats, exportarMenuData,
        // Puentes con la nube
        aplicarMenuRemoto, aplicarOverridesRemotos, aplicarConfigRemota,
        aplicarStockRemoto, aplicarEspejoRemoto,
        mezclarPedidosRemotos, mezclarVistasRemotas
    };
})();
