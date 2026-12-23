/* ============================================================
   SERVICIO.JS  —  El sistema de comandas

   Reemplaza el cuaderno y los dos papeles (el del asador y el de la
   cocina) por una sola verdad compartida entre los celulares.

   VOCABULARIO
   - sesión:  una mesa ocupada desde que se sienta la gente hasta que
              paga. Si esa misma mesa se vuelve a ocupar en la noche,
              es una sesión nueva.
   - comanda: una tanda. Lo que en el cuaderno era un renglón. La
              primera de la mesa 3 es "M3", la segunda "M3b".
   - ítem:    una línea de la comanda. Dos pollos con distinta
              modificación son dos ítems, no uno de cantidad 2.

   SIN INTERNET NO SE PARA: todo se guarda primero en este celular y
   se reenvía solo cuando vuelve la señal. Lo que todavía no salió se
   ve en rojo, para que nadie crea que la cocina ya lo tiene.
   ============================================================ */

const Servicio = (() => {

    const NS = 'srv_';
    const K = {
        comandas: NS + 'comandas',
        pagos:    NS + 'pagos',
        sesiones: NS + 'sesiones',
        cola:     NS + 'cola',        // lo que falta subir
        extras:   NS + 'extras',      // bebidas sueltas que se fueron aprendiendo
        tomados:  NS + 'tomados',     // pedidos del comensal que este celular ya pasó a comanda
        apartado: NS + 'apartado',    // lo que la nube rechaza y nunca va a salir
        llamadas: NS + 'llamadas',    // la cocina o el asador llamando al salón
        misLlam:  NS + 'mis_llamadas',// cuándo llamó ESTE aparato, para el freno
        fiados:   NS + 'fiados',      // lo que se llevaron sin pagar
        conta:    NS + 'contabilidad',// el resumen por día, que no se borra nunca
        gastos:   NS + 'gastos',      // lo comprado: mercado, carne, carbón, gas
        cierres:  NS + 'cierres',     // con qué tandas cerró ESTE celular cada cuenta
        revisar:  NS + 'por_revisar', // cuentas que mirar en cuanto lleguen las mesas
        escritos: NS + 'escritos'     // pedidos a medio escribir, que nadie ha enviado
    };

    /* Un dispositivo puede quedarse sin nube (sync.js no cargó o el
       restaurante no la configuró) y aun así tiene que tomar pedidos. */
    const Red = (typeof Sync !== 'undefined') ? Sync : {
        activo: false, haySesion: () => false, rolSesion: () => 'gerente',
        escuchar: () => (() => {}), leer: async () => null,
        guardar: async () => false, parchear: async () => false,
        agregar: async () => false, reclamar: async () => ({ ok: false, status: 0 }),
        enviar: async () => ({ ok: false, status: 0 }),
        ramaViva: () => true, desdeUltimoContacto: () => 0, fallo: () => ''
    };

    /* LA HORA QUE VALE ES LA DE LA NUBE (ver sync.js): el reloj de un
       celular puede ir adelantado, y con cinco celulares hay cinco. */
    const ahora = () => (Red.ahora ? Red.ahora() : Date.now());

    /**
     * Cuándo llegó esa tanda. La hora se la pone la nube al recibirla;
     * mientras no ha salido de este celular, vale la de aquí. Las de antes
     * de que se guardara tampoco la traen.
     */
    const llegada = c => (c && typeof c.enviado === 'number') ? c.enviado : ((c && c.creado) || 0);

    /** El orden en que llegaron, igual en todos los celulares y en las reglas. */
    const porLlegada = (a, b) => llegada(a) - llegada(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

    /* ============================================================
       QUIÉN PUEDE QUÉ

       Cada celular entra con su cuenta y esa cuenta manda una sola
       pantalla. Las otras las puede mirar, porque saber si la carne ya
       salió sirve a todos, pero no tocarlas: dos manos sobre el mismo
       botón es como se pierde un plato.

         todo    manda en esa pantalla
         anotar  puede tomar pedidos, pero no toca el dinero
         ver     la abre y la lee, pero no puede tocar nada
         no      ni siquiera la abre

       Esto ordena las pantallas. La seguridad de verdad son las reglas
       de Firebase, que revisan lo mismo del lado del servidor: aquí se
       podría hacer trampa editando el navegador, allá no.
       ============================================================ */

    /* `panel` dice quién puede ABRIRLO, no qué ve dentro. Lo segundo lo
       reparte la lista PESTANAS de panel.js: el asador entra, pero solo
       al menú y a la contabilidad. Las dos listas tienen que nombrar a
       los mismos roles y hay una comprobación que falla si se separan. */
    const PERMISOS = {
        gerente:  { comanda: 'todo',   cocina: 'todo', parrilla: 'todo', servir: 'ver', panel: 'todo' },
        mesero:   { comanda: 'todo',   cocina: 'ver',  parrilla: 'ver',  servir: 'ver', panel: 'no'   },
        cocina:   { comanda: 'no',     cocina: 'todo', parrilla: 'ver',  servir: 'ver', panel: 'no'   },
        /* Al asador le llegan pedidos directos y tiene que poder
           anotarlos sin ir a buscar al mesero. Cobrar es otra cosa: el
           dinero se queda donde estaba.

           Y entra al panel: es quien primero ve que se está acabando el
           pollo, así que es quien tiene que poder escribirlo en "Lo que
           hay hoy" sin bajar a buscar al dueño. */
        parrilla: { comanda: 'anotar', cocina: 'ver',  parrilla: 'todo', servir: 'ver', panel: 'todo' },
        /* El que pone los cubiertos y lleva los platos. Su pantalla es
           de puro leer: no hay un solo botón que cambie nada, porque
           lleva las manos ocupadas y porque el pedido no es suyo. */
        servir:   { comanda: 'no',     cocina: 'no',   parrilla: 'no',   servir: 'ver', panel: 'no'   }
    };

    /** El rol de quien entró en este celular, o null si no entró nadie. */
    const rol = () => (Red.rolSesion ? Red.rolSesion() : 'gerente');

    /**
     * Qué puede hacer quien entró en la pantalla que se le pregunte.
     * La parrilla se llama 'asador' en los datos de los platos y
     * 'parrilla' en los permisos: es la misma.
     */
    function permisoEn(pantalla) {
        const cual = pantalla === 'asador' ? 'parrilla' : pantalla;
        const quien = rol();
        if (!quien) return 'no';
        const reglas = PERMISOS[quien];
        // Un rol escrito con un error de dedo en menu-data.js no debe
        // abrirlo todo: se niega y la pantalla dice qué revisar.
        if (!reglas) return 'no';
        return reglas[cual] || 'no';
    }

    const puedeTocar = pantalla => permisoEn(pantalla) === 'todo';

    /** ¿Puede entrar a la comanda, aunque sea solo a anotar? */
    const puedeAnotar = () => ['todo', 'anotar'].includes(permisoEn('comanda'));

    /** ¿Puede cobrar y cerrar mesas? El asador anota, pero no toca el dinero. */
    const puedeCobrar = () => permisoEn('comanda') === 'todo';

    /**
     * ¿Puede ver y anotar gastos?
     *
     * El gerente y el asador. Son UNA SOLA libreta, no una por
     * persona: los dos compran para el mismo local —el gerente el
     * mercado, el asador la carne y el carbón— y partirla en dos haría
     * falso el único número que importa, que es cuánto salió en total.
     *
     * Existe como línea propia, y no colgada de `permisoEn('panel')`,
     * porque el panel se reparte por pantallas y esto es una pestaña
     * dentro de una de ellas.
     */
    const puedeVerGastos = () =>
        !Red.activo || ['gerente', 'parrilla'].indexOf(rol()) >= 0;

    /** El correo con el que se entró, que es lo que firma cada gasto. */
    const miCorreo = () => (Red.correoSesion && Red.correoSesion()) || null;

    /**
     * ¿Puede borrar ESTE gasto?
     *
     * Cada uno borra lo suyo; el gerente borra cualquiera. No es
     * desconfianza: es que borrar no se deshace, y el asador buscando
     * su compra de carbón no tiene por qué poder llevarse por delante
     * la del mercado del gerente.
     *
     * Lo mismo está escrito en las reglas de Firebase, que son las que
     * de verdad lo impiden. Esto solo evita ofrecer un botón que el
     * servidor va a rechazar.
     */
    function puedeBorrarGasto(gasto) {
        /* SIN NUBE NO HAY DOS MANOS. Un local que no configuró Firebase
           no tiene cuentas, y rol() no devuelve 'gerente' sino null: no
           hay sesión a la que preguntarle. Sin esta línea, ese local se
           quedaba con una libreta en la que se podía anotar y nada se
           podía borrar. Es la misma regla que usa rolPanel() en
           panel.js: sin nube, quien está delante es el dueño. */
        if (!Red.activo) return true;

        if (rol() === 'gerente') return true;
        const yo = miCorreo();
        return !!(yo && gasto && gasto.quien === yo);
    }

    let alCambiar = () => {};
    let enLinea   = true;

    /* ============================================================
       ALMACÉN LOCAL
       ============================================================ */

    /* LO QUE NO CUPO EN EL ALMACÉN SE QUEDA EN LA MEMORIA. Con el celular
       lleno, guardar falla sin decir nada: el pedido no entraba en la
       cola, y como en la cola no estaba, la pantalla decía "enviado". */
    const noCupo = {};

    function read(key, fallback) {
        try {
            const raw = key in noCupo ? noCupo[key] : localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) { return fallback; }
    }

    function write(key, valor) {
        const texto = JSON.stringify(valor);
        try { localStorage.setItem(key, texto); delete noCupo[key]; }
        catch (e) { noCupo[key] = texto; }
    }

    const getComandas = () => read(K.comandas, {});
    const getPagos    = () => read(K.pagos, {});
    const getSesiones = () => read(K.sesiones, {});

    /** Identificador que no se repite aunque dos celulares escriban a la vez. */
    function nuevoId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    /* ============================================================
       LA COLA: lo que todavía no llegó a la nube
       ============================================================ */

    /**
     * @param metodo 'PUT' manda el objeto entero (crear), 'PATCH' manda
     *        solo los campos que cambiaron (corregir). Lo viejo que haya
     *        quedado en la cola sin método se sigue tratando como PUT.
     */
    function encolar(rama, valor, metodo) {
        /* Si el local no tiene nube, no hay a dónde mandarlo y todo vive
           en este celular. Encolarlo dejaría la alarma roja prendida para
           siempre diciendo que algo no salió, cuando no hay nada que
           sacar: el aviso solo sirve si es verdad. */
        if (!Red.activo) return;

        const cola = read(K.cola, []);
        const ultima = cola[cola.length - 1];

        /* Marcar ocho platos seguidos son ocho envíos, y con la red del
           local van llegando cuando quieren. Si lo último que espera va
           al mismo sitio y también es un retoque, se le añade encima y
           sale todo junto: ocho toques, un envío.

           Solo se toca lo que aún no ha salido. La tarea de arriba puede
           estar en el aire ahora mismo y añadirle algo sería mandarlo a
           ninguna parte. */
        const enElAire = vaciando && cola.length === 1;
        const mismoSitio = ultima && !enElAire &&
                           metodo === 'PATCH' && ultima.metodo === 'PATCH' && ultima.rama === rama &&
                           !valor.edicion && !ultima.valor.edicion && !sePisan(ultima.valor, valor);

        if (mismoSitio) ultima.valor = Object.assign({}, ultima.valor, valor);
        else cola.push({ rama, valor, metodo: metodo || 'PUT', intentos: 0, cuando: Date.now() });

        write(K.cola, cola);
        vaciarCola();
    }

    /* Un retoque puede nombrar una lista entera ("items") y otro, un
       pedazo de ella ("items/0/menestra"). Juntos en un mismo envío la
       nube rechaza los dos, porque no sabe cuál vale: van uno tras otro.

       Y cada corrección de una tanda va sola, porque lleva su apunte y
       los apuntes no se escriben dos veces: si la primera llegó y se
       perdió la respuesta, pegarle otra encima haría rebotar las dos. */
    const sePisan = (a, b) => Object.keys(a).some(x => Object.keys(b).some(y =>
        x !== y && (x.indexOf(y + '/') === 0 || y.indexOf(x + '/') === 0)));

    /* CUÁNTO SE ESPERA UNA RESPUESTA, Y CUÁNDO SE VUELVE A INTENTAR.

       Un envío que se quedaba sin respuesta esperaba 12 segundos, y el
       siguiente intento salía en la ronda de cada 8: un parpadeo del
       wifi costaba entre 13 y 20 segundos. Ahora el primero se da por
       perdido a los 6 y se repite enseguida. Mandar dos veces lo mismo
       no duplica nada (ver yaLlego).

       Los plazos crecen a propósito: con una red lentísima, cortar
       siempre a los 6 segundos sería no terminar nunca. */
    const PLAZOS = [6000, 9000, 12000];
    let fallosSeguidos = 0;
    let otroIntento = null;

    function reintentarPronto() {
        clearTimeout(otroIntento);
        otroIntento = setTimeout(vaciarCola, Math.min(1000 * 2 ** fallosSeguidos, 8000));
        fallosSeguidos++;
    }

    let vaciando = false;
    let vaciandoDesde = 0;
    let vuelta = 0;          // cuál de las vueltas es la que manda ahora

    /** ¿Lo que hay al frente de la cola es lo mismo que se acaba de mandar? */
    const mismaTarea = (a, b) => !!a && !!b && a.rama === b.rama && a.metodo === b.metodo &&
        JSON.stringify(a.valor) === JSON.stringify(b.valor);

    async function vaciarCola() {
        if (!Red.activo) return;

        /* Si un intento anterior se quedó colgado, la bandera nunca volvía
           a bajar y esta función salía por la puerta de atrás para siempre:
           los pedidos se acumulaban sin que nadie lo intentara de nuevo y
           sin un solo mensaje de error, porque nunca llegaba a fallar.
           Pasado un rato se da por perdido y se vuelve a intentar. */
        if (vaciando && Date.now() - vaciandoDesde < 40000) return;

        vaciando = true;
        vaciandoDesde = Date.now();

        /* UNA SOLA VUELTA TOCA LA COLA.

           El plazo de arriba se medía desde que EMPEZÓ la vuelta, no
           desde su último envío. Una cola larga con la red lenta —lo que
           se junta tras un rato sin señal— tarda más de 40 segundos sin
           que nada esté colgado, y entonces arrancaba una segunda vuelta
           encima de la primera. Las dos mandaban lo mismo y cada una
           quitaba "lo primero de la cola" al terminar: una de las dos
           quitaba algo que la otra todavía no había conseguido mandar, y
           ese pedido no llegaba nunca ni quedaba rastro de él.

           Ahora el reloj se pone al día en cada envío, así que solo se
           da por colgada una vuelta que lleva 40 segundos en UN envío. Y
           si aun así la relevan, se retira sin tocar nada. */
        const mia = ++vuelta;
        const relevada = () => mia !== vuelta;

        try {
            let cola = read(K.cola, []);
            while (cola.length) {
                const tarea = cola[0];
                vaciandoDesde = Date.now();
                const r = await Red.enviar(tarea.rama, tarea.valor, tarea.metodo,
                                           PLAZOS[Math.min(fallosSeguidos, PLAZOS.length - 1)]);
                if (relevada()) return;

                if (!r.ok && r.status !== 401 && r.status !== 403) {
                    // El wifi o la nube. Se queda en la cola y se reintenta
                    // más tarde: que no se pierda es más importante que que
                    // llegue ya.
                    marcarLinea(false);
                    reintentarPronto();
                    break;
                }
                fallosSeguidos = 0;

                /* Permiso denegado. Esto NO se arregla reintentando: con
                   esta cuenta no va a salir nunca. Antes se reintentaba
                   igual y, como iba primero, tapaba todo lo que venía
                   detrás — la pantalla se quedaba en rojo para siempre y
                   los pedidos buenos no salían tampoco.

                   Se aparta y se sigue. No se borra: queda a un lado,
                   contado y a la vista, para decidirlo a mano. */
                let salio = r.ok;
                if (!salio) {
                    const motivo = porQueNoSale();
                    vaciandoDesde = Date.now();
                    salio = await yaLlego(tarea);
                    if (relevada()) return;
                    if (!salio) apartar(tarea, motivo);
                }

                /* Se quita LO QUE SE MANDÓ, no "lo primero que haya". Casi
                   siempre es lo mismo; deja de serlo si mientras tanto se
                   vació el servicio y la cola empezó de nuevo. */
                cola = read(K.cola, []);
                if (mismaTarea(cola[0], tarea)) {
                    cola = cola.slice(1);
                    write(K.cola, cola);
                    if (salio) { anotarSalida(tarea); avisarDeLoQueSalio(tarea); }
                }
                marcarLinea(true);
                // Si no, lo que ya salió seguía pintado como "sin enviar"
                if (!cola.length) alCambiar();
            }
        } finally {
            if (!relevada()) vaciando = false;
        }
    }

    /**
     * ¿Lo que la nube acaba de rechazar es una comanda que YA ESTABA ALLÁ?
     *
     * Las reglas dejan al mesero y al asador CREAR una comanda, no
     * reescribirla. Si el pedido llegó a la nube pero la respuesta se
     * perdió por el camino —el wifi flojo de siempre— la cola lo vuelve
     * a mandar, y ese segundo envío rebota: ya existe. Se apartaba con
     * el aviso de "la nube rechaza, la cocina nunca lo vio, hay que
     * volver a anotarlo"... de un pedido que la cocina tenía en pantalla.
     * Quien le hiciera caso lo mandaba dos veces.
     *
     * Antes de apartar se pregunta. Si está allá, y es el mismo, salió.
     */
    async function yaLlego(tarea) {
        const partes = String(tarea.rama || '').split('/');

        // Una corrección se reconoce por su apunte, que solo se escribe una vez
        if (tarea.metodo === 'PATCH' && tarea.valor && tarea.valor.edicion && Red.leer) {
            return !!(await Red.leer(`${tarea.rama}/ediciones/${tarea.valor.edicion}/cuando`, true));
        }

        const esComandaEntera = tarea.metodo !== 'PATCH' && partes.length === 3 &&
            partes[0] === 'servicio' && partes[1] === 'comandas' &&
            tarea.valor && tarea.valor.id;
        if (!esComandaEntera || !Red.leer) return false;

        const enNube = await Red.leer(tarea.rama, true);
        return !!(enNube && enNube.id === tarea.valor.id && enNube.creado === tarea.valor.creado);
    }

    /* ------------------------------------------------------------
       LO QUE ACABA DE SALIR

       Las mesas y los cobros no se escuchan en vivo: se preguntan cada
       seis segundos. Una pregunta tarda, y lo que contesta es una foto
       de cuando se hizo. Si entre la foto y la respuesta este celular
       cobró una mesa, la respuesta llegaba diciendo "esa mesa está
       abierta y no tiene cobros" — y se le creía, porque para entonces
       el cobro ya había salido y no estaba en la cola que lo protegía.
       La mesa recién cobrada volvía a salir ocupada, con todo por
       cobrar, hasta la ronda siguiente. Seis segundos en los que se
       podía cobrar otra vez.

       Por eso se apunta cuándo salió cada cosa. Una foto pedida ANTES
       de esa hora no sabe nada de ella, y en eso manda este celular.
       ------------------------------------------------------------ */

    const recienSalidos = {};      // id -> cuándo dejó la cola

    function anotarSalida(tarea) {
        const ahora = Date.now();
        const id = idDeRama(tarea);
        if (id) recienSalidos[id] = ahora;

        // Ninguna pregunta dura un minuto: lo más viejo ya no protege de nada
        Object.keys(recienSalidos).forEach(k => {
            if (ahora - recienSalidos[k] > 60000) delete recienSalidos[k];
        });
    }

    /**
     * Que suenen los celulares guardados de la parrilla y la cocina.
     *
     * Solo cuando el pedido YA está en la nube: avisar antes sería hacer
     * que el asador saque el celular del bolsillo para no ver nada. Avisan
     * los pedidos nuevos y los corregidos, que son los que hacen sonar la
     * pantalla cuando está abierta. No se espera la respuesta.
     */
    function avisarDeLoQueSalio(tarea) {
        const [, id] = /^servicio\/comandas\/([^/]+)$/.exec(tarea.rama) || [];
        const v = tarea.valor || {};
        const cuenta = tarea.metodo === 'PATCH' ? v.edicion : v.estado === 'nuevo';
        if (id && cuenta && Red.avisar) Red.avisar({ que: 'comanda', id, edicion: v.edicion || '' }, 4);
    }

    /**
     * Lo de este celular que una lectura pedida en `desde` puede no
     * traer, o traer viejo: lo que sigue en la cola y lo que salió
     * después de hacer la pregunta.
     */
    function idsMasNuevosQue(desde) {
        const set = idsEnCola();
        Object.keys(recienSalidos).forEach(id => { if (recienSalidos[id] >= desde) set.add(id); });
        return set;
    }

    /* ------------------------------------------------------------
       LO QUE LA NUBE RECHAZA

       Casi siempre es de una cuenta que ya no puede hacer eso: pedidos
       anotados desde el celular de la cocina, por ejemplo. Se aparta
       para que no trabe lo demás, pero no se tira a la basura sin que
       nadie lo vea: se cuenta, se muestra y se descarta a mano.
       ------------------------------------------------------------ */

    function apartar(tarea, motivo) {
        const fuera = read(K.apartado, []);
        fuera.push({ rama: tarea.rama, valor: tarea.valor, metodo: tarea.metodo,
                     motivo: motivo !== undefined ? motivo : porQueNoSale(), cuando: Date.now() });
        // Solo las últimas 50: esto es para mirarlo, no un archivo histórico
        write(K.apartado, fuera.slice(-50));
    }

    const apartadas = () => read(K.apartado, []).length;

    /** Qué es lo apartado, en palabras, para poder decidir si importa. */
    function detalleApartado() {
        return read(K.apartado, []).map(t => {
            const id = String(t.rama).split('/').pop();
            const c = getComandas()[id];
            return c ? (c.codigo || codigoDe(c)) : t.rama;
        });
    }

    function descartarApartado() {
        write(K.apartado, []);
        alCambiar();
    }

    /** Volver a intentarlo, por si se entró con la cuenta que sí puede. */
    function reintentarApartado() {
        const fuera = read(K.apartado, []);
        if (!fuera.length) return;
        write(K.cola, read(K.cola, []).concat(
            fuera.map(t => ({ rama: t.rama, valor: t.valor, metodo: t.metodo, intentos: 0 }))));
        write(K.apartado, []);
        vaciarCola();
        alCambiar();
    }

    function marcarLinea(ok) {
        if (enLinea === ok) return;
        enLinea = ok;
        alCambiar();
    }

    /** Cuántas cosas están esperando salir. Si es > 0, se muestra en rojo. */
    const pendientes = () => read(K.cola, []).length;

    /**
     * ¿Está atascado, o solo está saliendo? Un envío normal pasa por la
     * cola menos de un segundo, y pintarlo de rojo cada vez enseñaba a no
     * hacerle caso al rojo.
     */
    function atascado() {
        const primera = read(K.cola, [])[0];
        return !!primera && (!enLinea || !(Date.now() - primera.cuando < 4000));
    }

    /** Por que no salio lo ultimo. Lo muestra la pantalla al tocar el aviso. */
    const porQueNoSale = () => (Red.fallo && Red.fallo()) || '';
    const hayLinea   = () => enLinea && pendientes() === 0;

    /**
     * ¿Está llegando lo que mandan los otros celulares?
     *
     * Es distinto de la cola: la cola dice si lo MÍO salió, esto dice si
     * lo de los DEMÁS entra. Una pantalla de cocina con el canal muerto
     * no muestra pedidos y parece que no hay ninguno — hay que decirlo.
     *
     * Se da un margen antes de alarmar: reconectar tarda unos segundos y
     * no tiene sentido asustar a nadie por eso.
     */
    function recibiendo() {
        if (!Red.activo) return true;
        if (Red.ramaViva('servicio/comandas')) return true;
        return Red.desdeUltimoContacto('servicio/comandas') < 20000;
    }

    // Reintento periódico y al recuperar la red del sistema
    setInterval(vaciarCola, 8000);
    window.addEventListener('online', vaciarCola);
    // Con la pantalla apagada el celular se duerme con lo que tenía sin mandar
    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', () => { if (!document.hidden) vaciarCola(); });
    }

    /* ============================================================
       PLATOS, ESTACIONES Y SIGLAS
       ============================================================ */

    /** La categoría a la que pertenece un plato, con sus reglas. */
    const categoriaDe = platoId => Store.findCategoria(platoId);

    /**
     * Quién prepara el plato. El plato puede traer su propia estación
     * (la porción de chancho sale del horno aunque esté entre las de
     * parrilla); si no, manda la de la categoría.
     */
    function estacionDe(platoId) {
        // Las bebidas aprendidas de la tienda de al lado no están en el menú
        // y siempre son de barra: no las prepara nadie.
        if (String(platoId).startsWith('x')) return 'barra';

        const p = Store.findPlato(platoId);
        if (p && p.estacion) return p.estacion;
        const cat = categoriaDe(platoId);
        return (cat && cat.estacion) || 'cocina';
    }

    /**
     * Qué acompañantes trae el plato, para poder quitárselos. Manda la
     * del plato si la tiene: los juniors están todos en una categoría
     * pero unos vienen con menestra y plátano y otros con patacones.
     */
    function guarnicionDe(platoId) {
        const p = Store.findPlato(platoId);
        if (p && p.guarnicion) return p.guarnicion;
        const cat = categoriaDe(platoId);
        return (cat && cat.guarnicion) || [];
    }

    /* ============================================================
       LO QUE HAY EN LA NEVERA

       El gerente pone "hoy hay 12 pollos" y de ahí sale todo. Cuántos
       quedan NO se guarda en ningún lado: se resta contra las comandas
       cada vez que se pregunta.

           quedan  =  lo que puso el gerente  −  lo que se pidió desde
                      que lo puso

       Por qué restar y no llevar un contador:

         · Cinco celulares bajando un número a la vez terminan mintiendo
           la noche que dos meseros toquen al mismo tiempo. Una resta da
           igual en los cinco.
         · Anular un pedido devuelve el pollo solo, sin escribir nada.
         · Las reglas de la nube no dejan otra cosa: el menú solo lo
           escribe el gerente. Y así debe ser — un mesero no puede andar
           cambiando el menú del local.
       ============================================================ */

    /** De qué producto sale el plato. El que no lo dice es el suyo propio. */
    function productoDe(platoId) {
        const p = Store.findPlato(platoId);
        return (p && p.usa) || platoId;
    }

    /** Cómo se llama el producto, para escribirlo en pantalla. */
    function nombreProducto(producto) {
        if (typeof PRODUCTOS !== 'undefined' && PRODUCTOS[producto]) return PRODUCTOS[producto];
        const p = Store.findPlato(producto);
        return p ? p.nombre : producto;
    }

    /**
     * Qué se lleva de la nevera un renglón del pedido.
     *
     * Un mixto no gasta "un mixto": gasta las carnes que el mesero
     * escogió. Un mixto de pollo y costilla saca un pollo y una costilla,
     * y si son dos mixtos, dos de cada una.
     */
    function consumoDe(it) {
        const p = Store.findPlato(it.platoId);
        const cuenta = {};

        if (p && p.elegir) {
            (it.elegidas || []).forEach(id => {
                const k = productoDe(id);
                cuenta[k] = (cuenta[k] || 0) + (it.cantidad || 1);
            });
            return cuenta;
        }

        cuenta[productoDe(it.platoId)] = it.cantidad || 1;
        return cuenta;
    }

    /** Cuánto se ha pedido de un producto desde que el gerente puso el número. */
    function gastadoDe(producto, desde) {
        return Object.values(getComandas())
            .filter(c => c.estado !== 'anulado' && llegada(c) >= desde)
            .reduce((total, c) => total + (c.items || [])
                .reduce((n, it) => n + (consumoDe(it)[producto] || 0), 0), 0);
    }

    const mismoDia = (a, b) => {
        const x = new Date(a), y = new Date(b);
        return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth()
            && x.getDate() === y.getDate();
    };

    /**
     * Cuántos quedan. `null` = sin límite, que es como funciona todo
     * mientras el gerente no ponga un número.
     *
     * EL NÚMERO DE AYER NO VALE HOY. Si no se vuelve a poner, el stock
     * vence y el plato se vende normal. Al revés —arrastrarlo— el local
     * abriría un jueves con el sistema diciendo que no quedan pollos
     * porque el domingo se acabaron, y nadie entendería por qué no se
     * puede vender.
     */
    function quedanDe(producto) {
        const s = Store.getStock()[producto];
        if (!s || typeof s.hay !== 'number') return null;
        if (!mismoDia(s.puesto, ahora())) return null;
        return Math.max(0, s.hay - gastadoDe(producto, s.puesto));
    }

    /** Cuántos quedan de este plato. Un mixto no tiene un número solo. */
    function quedanDePlato(platoId) {
        const p = Store.findPlato(platoId);
        if (p && p.elegir) return null;
        return quedanDe(productoDe(platoId));
    }

    /**
     * ¿Se puede pedir?
     *
     * Dos candados independientes, que fue lo que pidió el dueño:
     *   · el producto se acabó   -> caen todos los platos que lo usan
     *   · el plato está apagado  -> cae solo ese (se acabó la apanadura)
     *
     * Y el que el gerente desactivó, que ya no se vende. Las tandas que lo
     * llevan siguen como están: esto es para lo que se pide de nuevo.
     *
     * Un mixto vive mientras le quede alguna carne que escoger.
     */
    function sePuedePedir(platoId) {
        const p = Store.findPlato(platoId);

        /* OJO: que un plato no esté en el menú NO quiere decir que se
           haya acabado. Las bebidas de la tienda de al lado se crean al
           vuelo con id 'x…' y no viven en menu-data.js — se les preguntó
           por su stock, no lo tenían, y se las daba por agotadas. En el
           salón salía "Se acabó el xmsdwl45nppiz7", que además no le
           dice nada a nadie. Lo que no está en el menú no tiene nevera:
           se vende siempre. */
        if (p && (p.agotado || p.inactivo)) return false;
        if (p && p.elegir)  return p.elegir.entre.some(id => sePuedePedir(id));

        const q = quedanDe(productoDe(platoId));
        return q === null || q > 0;
    }

    /**
     * Lo que se publica para la carta del comensal: cuántos quedan de
     * cada producto que tenga número. Su celular no puede leer las
     * comandas, así que no puede restar — lo publica quien sí puede.
     */
    function quedanTodos() {
        const fuera = {};
        Object.keys(Store.getStock()).forEach(prod => {
            const q = quedanDe(prod);
            if (q !== null) fuera[prod] = q;
        });
        return fuera;
    }

    /* ------------------------------------------------------------
       LA ÚLTIMA PREGUNTA, JUSTO ANTES DE MANDAR

       El agujero que encontró el dueño: el mesero y el asador toman
       pedido a la vez, los dos ven 6 costillas, los dos anotan 6 y los
       dos envían. Salen 12 a la parrilla y solo hay 6.

       Y los dos celulares tenían razón. Un pedido a medio escribir no
       existe para nadie más —ni debe existir, el cliente todavía está
       decidiendo— así que ninguno podía ver al otro. La resta protege
       del error de UNA persona, no de dos a la vez.

       Lo que faltaba era preguntar al final. Antes de escribir nada se
       le pide a la nube lo último que hayan mandado los demás, se
       vuelve a contar y SE RECORTA lo que ya no existe.

       Se recorta y no se rechaza el pedido entero: las bebidas y el
       pollo del mismo pedido no tienen la culpa, y la mesa no puede
       quedarse sin nada porque faltara una costilla.

       Queda un hueco de milisegundos —si los dos tocan Enviar en el
       mismo instante— que solo se cerraría apartando la costilla en la
       nube. Se decidió no hacerlo: cuesta otra vuelta a Firebase en cada
       envío y el caso real es el de los minutos, no el del instante.
       ------------------------------------------------------------ */

    async function revisarStock(items) {
        const vacio = { items, recortes: [] };
        if (!items || !items.length) return vacio;
        if (!Object.keys(Store.getStock()).length) return vacio;   // local sin stock

        /* Sin línea no se puede preguntar. Se manda igual: quedarse sin
           tomar el pedido por no poder comprobar sería peor que el
           riesgo, y la pantalla ya avisa cuando no hay conexión. */
        if (Red.activo && Red.haySesion()) {
            const desde = Date.now();
            /* Y se pregunta poco rato: el pedido todavía no está ni en la
               cola, y con la red floja eran doce segundos con el botón
               apagado y sin una palabra. */
            const frescas = await Red.leer('servicio/comandas', true, 2500);
            if (frescas !== undefined) mezclar(K.comandas, frescas, desde);
        }

        const restante = {};
        const queda = prod => {
            if (!(prod in restante)) {
                const q = quedanDe(prod);
                restante[prod] = (q === null) ? Infinity : q;
            }
            return restante[prod];
        };

        const salida = [];
        const recortes = [];

        items.forEach(it => {
            const consumo = consumoDe(it);
            const pedidos = it.cantidad || 1;
            const productos = Object.keys(consumo);

            if (!productos.length) { salida.push(it); return; }

            /* Cuántas unidades caben. Un mixto gasta de dos neveras a la
               vez, así que manda la más corta de las dos. */
            let caben = pedidos;
            productos.forEach(prod => {
                const porUnidad = consumo[prod] / pedidos;
                if (porUnidad > 0) caben = Math.min(caben, Math.floor(queda(prod) / porUnidad));
            });
            caben = Math.max(0, caben);

            productos.forEach(prod => { restante[prod] -= consumo[prod] / pedidos * caben; });

            if (caben > 0) salida.push(caben === pedidos ? it : { ...it, cantidad: caben });
            if (caben < pedidos) {
                recortes.push({
                    nombre: it.nombre,
                    pedidos,
                    entraron: caben,
                    producto: nombreProducto(productos[0])
                });
            }
        });

        return { items: salida, recortes };
    }

    /**
     * Publicar el espejo. Solo lo hace quien toma pedidos: la cocina, la
     * parrilla y el que sirve no tienen por qué escribir en el menú, y
     * un local que no usa stock no escribe nada.
     */
    function publicarStock() {
        if (!Object.keys(Store.getStock()).length) return;
        if (permisoEn('comanda') === 'no') return;
        Store.publicarEspejo(quedanTodos());
    }

    /* ------------------------------------------------------------
       SERVIR EL PLATO DE OTRA FORMA

       "Solo patacones y ensalada" no se puede armar quitando: en una
       parrillada los patacones no están para quitarlos, hay que
       ponerlos. Por eso el cambio se guarda como lo que el plato queda
       llevando, y de ahí sale todo lo demás.
       ------------------------------------------------------------ */

    const listaCambios = () => (typeof CAMBIOS !== 'undefined' && CAMBIOS) || [];

    const cambioPorId = id => listaCambios().find(c => c.id === id) || null;

    /**
     * Las formas de servir que de verdad cambian algo en ESTE plato.
     *
     * Se piden tres cosas, y cada una quita un botón que no serviría:
     *
     *   - Que sea un plato que se arma. Una porción de patacones tiene
     *     guarnición —ella misma— pero "solo patacones y ensalada" en
     *     una porción de patacones no quiere decir nada. Por eso se pide
     *     el mismo 'cubierto' que ya marca los platos que alguien se
     *     sienta a comer.
     *   - Que traiga acompañantes. Una porción de pollo o una cola no.
     *   - Que el cambio no sea lo que el plato ya trae.
     */
    function cambiosDe(platoId) {
        const base = guarnicionDe(platoId);
        const cat  = categoriaDe(platoId);
        if (!base.length || !(cat && cat.cubierto)) return [];

        const iguales = (a, b) =>
            a.length === b.length && a.every(x => b.includes(x));

        return listaCambios().filter(c => !iguales(c.deja, base));
    }

    /**
     * Con qué se sirve el plato al final, ya contando lo que se le quitó
     * o la forma en que se pidió. Es lo que la cocina tiene que emplatar.
     */
    function guarnicionFinal(it) {
        const cam = it.cambio && cambioPorId(it.cambio);
        if (cam) return cam.deja.slice();
        return guarnicionDe(it.platoId).filter(g => !(it.sin || []).includes(g));
    }

    /** La frase que lee la cocina. Vacía si el plato va como siempre. */
    function comoSeSirve(it) {
        const cam = it.cambio && cambioPorId(it.cambio);
        return cam ? cam.etiqueta : '';
    }

    /* ------------------------------------------------------------
       LO QUE EL COMENSAL ELIGE DE SU PLATO

       El comensal pide lo mismo que le pediría al mesero: sin arroz,
       solo con patacones y ensalada, la carne a término medio, el mixto
       de pollo y chuleta, la menestra de lenteja, este para llevar. Y le
       llega a la cocina igual que si lo hubiera escrito el mesero.

       UNA SOLA REGLA PARA LOS DOS LADOS. La carta la usa para saber qué
       ofrecer en cada plato, y la comanda para limpiar lo que llega del
       celular del cliente —que se puede cambiar a mano— antes de que
       entre a ninguna pantalla: lo que el plato no admite se cae, el
       nombre y el precio salen de la carta, y lo que no se anuncia (los
       juniors, la tarrina) no se pide desde el celular.

       Lo que se elige es lo mismo que puede marcar el mesero en la hoja
       del plato, ni más ni menos. No hay nada que la cocina no sepa ya
       preparar, y el precio no cambia: se quita o se cambia, no se
       agrega.
       ------------------------------------------------------------ */

    /** Los términos de la carne, los mismos en la hoja del mesero y en la carta. */
    const TERMINOS = ['término medio', 'bien cocida', 'jugosa'];

    /** Firebase devuelve las listas como objeto cuando les falta algo. */
    const comoArreglo = x => Array.isArray(x) ? x.filter(v => v != null)
                           : (x && typeof x === 'object') ? Object.values(x).filter(v => v != null) : [];

    /**
     * Lo que se le puede pedir a ese plato. Vacío lo que no aplica: una
     * cola no tiene acompañantes ni término, una porción de patacones no
     * se sirve "solo con patacones y ensalada".
     */
    function opcionesDe(platoId) {
        const p = Store.findPlato(platoId);
        if (!p) return null;
        return {
            guarnicion: guarnicionDe(p.id),
            cambios: cambiosDe(p.id),
            terminos: p.termino ? TERMINOS.slice() : [],
            elegir: p.elegir ? { cuantas: p.elegir.cuantas, entre: carnesDelMixto(p) } : null,
            menestras: menestrasDelPlato(p.id)
        };
    }

    /**
     * Las carnes de un mixto entre las que se escoge. La que se acabó sale
     * apagada, para decirlo; la que el gerente desactivó no sale, salvo que
     * ya estuviera escogida.
     */
    const carnesDelMixto = (plato, puestas) => plato.elegir.entre.filter(id =>
        (puestas || []).includes(id) || !(Store.findPlato(id) || {}).inactivo);

    /** ¿Ese plato tiene algo que elegir? Sin esto, el botón "Cambiar" sobra. */
    function tieneOpciones(platoId) {
        const o = opcionesDe(platoId);
        return !!o && (o.guarnicion.length > 0 || o.terminos.length > 0 || !!o.elegir);
    }

    /**
     * Lo que pidió el comensal, dejado en lo que la carta permite.
     *
     * Devuelve null si el plato no se puede pedir así: no existe, no
     * tiene precio, o —con `publico`— es de lo que no se anuncia.
     *
     * Las carnes de un mixto van completas o no van: con una sola
     * escogida de dos, el asador no sabría qué otra poner, y adivinarla
     * sería servirle al cliente lo que no pidió. `faltaElegir` lo dice,
     * para que alguien las escoja antes de mandarlo.
     */
    function eleccionValida(it, opciones) {
        const op = opciones || {};
        const p = Store.findPlato((it && (it.platoId || it.id)) || '');
        if (!p || typeof p.precio !== 'number' || isNaN(p.precio)) return null;
        if (op.publico) {
            const cat = categoriaDe(p.id);
            if (cat && cat.soloMesero) return null;
        }

        const base = guarnicionDe(p.id);
        const cambio = cambiosDe(p.id).some(c => c.id === it.cambio) ? it.cambio : '';
        /* O se le quita algo a como viene, o se sirve de otra forma: las
           dos juntas dejaban pedidos a medio armar que la cocina tenía que
           adivinar. Gana la forma de servir. */
        const sin = cambio ? [] : comoArreglo(it.sin)
            .filter((g, i, todos) => base.includes(g) && todos.indexOf(g) === i);
        const termino = p.termino && TERMINOS.includes(it.termino) ? it.termino : '';

        let elegidas = [];
        let faltaElegir = false;
        if (p.elegir) {
            const pedidas = comoArreglo(it.elegidas).filter(id => p.elegir.entre.includes(id));
            elegidas = pedidas.length === p.elegir.cuantas ? pedidas : [];
            faltaElegir = !elegidas.length;
        }

        const limpio = {
            platoId: p.id,
            nombre: p.nombre,
            precio: p.precio,
            cantidad: Math.max(1, Math.min(50, Math.floor(Number(it.cantidad) || 1))),
            sin, cambio, termino, elegidas,
            llevar: !!(op.llevar || it.llevar === true)
        };
        /* La menestra solo la dice el plato que sale con ella: si se pidió
           sin menestra, o con patacones, la clase que trajera ya no
           significa nada. */
        const clase = menestraFija(limpio) || it.menestra;
        if (clase && pideMenestra(limpio) && menestrasDelPlato(p.id).includes(clase)) limpio.menestra = clase;
        if (faltaElegir) limpio.faltaElegir = true;
        return limpio;
    }

    /**
     * Lo que se eligió, en palabras: "Pollo Asado + Chuleta", "sin arroz",
     * "término medio", "para llevar", "menestra de lenteja". Sin HTML:
     * cada pantalla lo escapa y lo pinta a su manera.
     */
    function detalleDe(it) {
        const partes = [];
        const eleg = comoArreglo(it && it.elegidas);
        if (eleg.length) partes.push(eleg.map(id => (Store.findPlato(id) || {}).nombre || id).join(' + '));
        if (it.cambio) partes.push(comoSeSirve(it) || it.cambio);
        const sin = comoArreglo(it.sin);
        if (sin.length) partes.push(sin.map(g => 'sin ' + (((typeof GUARNICIONES !== 'undefined' && GUARNICIONES) || {})[g] || g)).join(' · '));
        if (it.termino) partes.push(it.termino);
        if (it.llevar) partes.push('para llevar');
        const clase = menestraFija(it) || it.menestra;
        if (clase && claseValida(clase)) partes.push('menestra de ' + nombreMenestra(clase));
        return partes;
    }

    /* ------------------------------------------------------------
       CUÁNTO ARROZ HAY QUE TENER LISTO

       El problema de siempre: las proteínas salen y el arroz sigue
       crudo. Nadie sabe cuánto rinde una olla, así que no se puede
       avisar "quedan tres porciones" sin inventárselo.

       Lo que sí es un hecho: cuántas porciones están pedidas y todavía
       no han salido. Eso no hay que estimarlo, se cuenta. Sube cuando
       entra un pedido grande —que es justo cuando hay que poner la
       olla— y baja cuando la cocina marca entregado.

       Se cuenta por la guarnición con la que el plato SALE, así que un
       plato pedido "sin arroz" —o servido solo con patacones y
       ensalada— no cuenta, y el arroz suelto de porciones sí.
       ------------------------------------------------------------ */

    const llevaArroz = it => guarnicionFinal(it).includes('arroz');

    function arrozPendiente() {
        return Object.values(getComandas())
            .filter(c => c.estado === 'nuevo')
            .reduce((total, c) => total + (c.items || [])
                .reduce((n, it) => n + (llevaArroz(it) ? it.cantidad : 0), 0), 0);
    }

    /* ------------------------------------------------------------
       DE QUÉ ES LA MENESTRA

       Se preguntaba en la mesa y se escribía a mano —"3 de lenteja"—,
       y lo que no se escribía se servía de frejol. Así el olvido no se
       notaba en ningún lado: salía frejol y nadie se enteraba de que
       nadie había preguntado.

       EN LA MESA SE CUENTA. El arroz con la menestra va en su plato y la
       proteína en otro, y lo de una mesa sale junto: cualquier plato de
       lenteja le sirve al que la pidió. Por eso se pregunta "¿cuántos de
       lenteja?" y nada más, y la tanda guarda la cuenta —menestra =
       { frejol: 2, lenteja: 1 }— sin que ningún plato diga cuál es.
       Decir cuál era trabajo de más, y confundía.

       LO DEMÁS DICE LA SUYA, it.menestra = 'lenteja' o 'frejol':
       - lo para llevar, que sale armado en su tarrina: con una carne
         para la mesa y otra para llevar, la lenteja tiene que ir en la
         que se llevan;
       - la porción suelta, que se pide como "una menestra" y además se
         puede seguir cambiando con la tanda en marcha, cuando su cuenta
         ya está en la cocina;
       - el plato que el gerente creó con una sola clase, que no hay ni
         que preguntarlo: sale siempre con esa.

       Solo la lleva el plato que sale con menestra, con la misma regla
       que el arroz: por la guarnición con la que SALE. Un mixto es un
       plato —trae dos o tres carnes, pero un solo plato de
       acompañantes—, y lo pedido "sin menestra" o "solo patacones y
       ensalada" no la lleva. La porción suelta de menestra sí.

       '' es "nadie lo ha dicho". Un plato sin el campo en una tanda sin
       cuenta es de antes de esto: no se le inventa nada, se ve como
       siempre se vio. Entre medias hubo dos formas más —la cuenta de
       toda la tanda, con lo de llevar adentro, y cada plato con la
       suya, también los de la mesa— y se siguen leyendo como se
       guardaron.
       ------------------------------------------------------------ */

    /** Las clases que se preguntan. Con menos de dos no hay nada que preguntar. */
    function clasesMenestra() {
        const m = (typeof MENESTRAS !== 'undefined' && MENESTRAS) || {};
        const ids = Object.keys(m);
        return ids.length >= 2 ? ids : [];
    }

    const nombreMenestra = clase =>
        ((typeof MENESTRAS !== 'undefined' && MENESTRAS) || {})[clase] || clase;

    const llevaMenestra = it => guarnicionFinal(it).includes('menestra');

    const claseValida = clase => clasesMenestra().indexOf(clase) >= 0;

    /** ¿A este plato hay que decirle de qué es su menestra? */
    const pideMenestra = it => clasesMenestra().length > 0 && llevaMenestra(it);

    /** De qué puede ser la de ESE plato: todas, o las que diga su ficha. */
    function menestrasDelPlato(platoId) {
        const suyas = (Store.findPlato(platoId) || {}).menestras;
        return clasesMenestra().filter(k => !suyas || suyas.includes(k));
    }

    /** La que lleva sin preguntar, si ese plato sale con una sola. '' si no. */
    function menestraFija(it) {
        const hay = it && pideMenestra(it) ? menestrasDelPlato(it.platoId) : [];
        return hay.length === 1 ? hay[0] : '';
    }

    /**
     * ¿Su menestra va en la cuenta de la mesa, o dice la suya? Se cuenta
     * la del plato que se come ahí con su arroz: esos platos son todos
     * iguales y cualquiera le sirve a cualquiera. Van una por una la de
     * llevar, la del que se pidió sin arroz —su menestra sale sola, en un
     * plato que ya no es como los otros—, la de la porción suelta, que
     * además se sigue pudiendo tocar con la tanda en marcha, y la del
     * plato que solo sale con una clase.
     */
    const menestraContada = it => pideMenestra(it) && !it.llevar && !editableSiempre(it.platoId) &&
                                  llevaArroz(it) && !menestraFija(it);

    /** ¿Hay que preguntársela a ESE plato? Ni va en la cuenta ni se sabe ya. */
    const menestraPropia = it => pideMenestra(it) && !menestraContada(it) && !menestraFija(it);

    /** Cuántas porciones de menestra lleva esta lista de platos. */
    function menestrasDe(items) {
        if (!clasesMenestra().length) return 0;
        return (items || []).reduce((n, it) => n + (llevaMenestra(it) ? (it.cantidad || 0) : 0), 0);
    }

    /**
     * La cuenta como se guarda: cada clase con su número entero, y las
     * claves en orden alfabético. El orden no es manía: la nube las
     * devuelve así, y si aquí fueran en otro orden la misma cuenta
     * parecería distinta — y corregir sin cambiar nada volvería a hacer
     * sonar la cocina.
     */
    function limpiarMenestra(sel) {
        const fuera = {};
        clasesMenestra().slice().sort().forEach(k => {
            fuera[k] = Math.max(0, Math.floor(Number((sel || {})[k]) || 0));
        });
        return fuera;
    }

    /**
     * Lo que hay que enseñar de la menestra de una tanda ya mandada:
     * cuántas de cada clase, en el orden de menu-data.js, y las que nadie
     * dijo o sobran. Suma la cuenta de la mesa y lo que dijo cada plato.
     *
     * `mesa` es la cuenta sola, con su título, cuando además hay platos
     * que dicen la suya: la cocina la lee aparte, para no contar dos
     * veces la lenteja del que se llevan. null si no hay nada que decir:
     * no lleva menestra, o es de antes de preguntarse.
     */
    function menestraDeComanda(c) {
        if (!c) return null;
        const conMenestra = (c.items || []).filter(pideMenestra);
        if (!conMenestra.length) return null;
        const suma = lista => lista.reduce((n, it) => n + (it.cantidad || 0), 0);

        const propias = conMenestra.filter(it => it.menestra !== undefined);
        const tanda = c.menestra && typeof c.menestra === 'object' ? limpiarMenestra(c.menestra) : null;
        if (!propias.length && !tanda) return null;

        const cuenta = {};
        const sumar = (k, n) => { cuenta[k] = (cuenta[k] || 0) + n; };
        let faltan = 0, sobran = 0;
        propias.forEach(it => {
            if (claseValida(it.menestra)) sumar(it.menestra, it.cantidad || 0);
            else faltan += it.cantidad || 0;
        });

        if (tanda) {
            Object.keys(tanda).forEach(k => sumar(k, tanda[k]));
            /* Lo que cubre la cuenta: los platos que no dicen la suya.
               Son los de la mesa, y en la primera versión, todos. */
            const cubre = suma(conMenestra.filter(it => it.menestra === undefined));
            const dichas = Object.keys(tanda).reduce((n, k) => n + tanda[k], 0);
            faltan += Math.max(0, cubre - dichas);
            sobran += Math.max(0, dichas - cubre);
        }

        const partesDe = cuantas => clasesMenestra()
            .filter(k => cuantas[k] > 0)
            .map(k => ({ clase: k, nombre: nombreMenestra(k), cantidad: cuantas[k] }));
        return {
            requeridas: suma(conMenestra),
            partes: partesDe(cuenta),
            faltan, sobran,
            mesa: tanda && propias.length ? {
                partes: partesDe(tanda),
                titulo: c.mesa && propias.some(it => it.llevar) ? 'Menestra en la mesa' : 'Menestra de los demás'
            } : null
        };
    }

    /* ------------------------------------------------------------
       LO QUE EL ASADOR TIENE QUE SACAR

       Lo mismo que el arroz le hace a la cocina, pero para la parrilla:
       no adivina nada, cuenta lo que está pedido y todavía no ha salido.

       POR PLATO Y NO POR PROTEÍNA SUELTA, que es como lo pidió el
       asador. Un mixto de pollo y carne no son "un pollo y una carne"
       tiradas en la parrilla: son un plato que sale junto, y cada mixto
       con carnes distintas es un renglón propio. Verlo como él lo
       cocina es lo que le deja repartir la parrilla de un vistazo.

       Se juntan por el plato Y por las carnes elegidas: dos mixtos de
       pollo y carne son "2", y da igual en qué orden los escogió el
       mesero. Lo que no los junta es el término ni si van para llevar
       —eso cambia cómo se cocinan, no cuánto hay que sacar de la
       nevera—, y por eso el detalle fino sigue estando en la tarjeta,
       que es donde se cocina de verdad.

       PENDIENTE, no lo de toda la noche: baja en cuanto el asador marca
       la comanda como sacada. El número contesta una sola pregunta,
       "¿qué me falta por poner?", y un número que no baja al trabajar
       deja de mirarse a la media hora.
       ------------------------------------------------------------ */

    function porSacar() {
        const filas = new Map();

        /* Solo lo del asador y solo lo que sigue en pie: comandasDe ya
           deja fuera lo entregado y lo anulado, y `sacado` es la marca
           que él mismo pone cuando la saca de la parrilla. */
        comandasDe('asador')
            .filter(c => !c.sacado)
            .forEach(c => (c.items || []).forEach(it => {
                const elegidas = (it.elegidas || [])
                    .map(id => (Store.findPlato(id) || {}).nombre || id);

                // Ordenadas solo para la clave: pollo+carne y carne+pollo son lo mismo
                const clave = it.platoId + '|' + [...elegidas].sort().join('+');

                const fila = filas.get(clave) || {
                    platoId: it.platoId,
                    nombre: nombreDeItem(it),
                    elegidas,
                    cantidad: 0
                };
                fila.cantidad += it.cantidad || 0;
                filas.set(clave, fila);
            }));

        /* El montón más grande primero: es el que decide cómo se reparte
           la parrilla. A igual cantidad, por nombre, para que los
           renglones no bailen de sitio entre un pedido y el siguiente. */
        return [...filas.values()].sort((a, b) =>
            b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre));
    }

    /** Nombre corto para el código: "Camarón al Ajillo" → "Camarón Ajillo". */
    function nombreCorto(nombre) {
        return String(nombre || '').replace(/\s+(al|a la|de|con)\s+/gi, ' ');
    }

    /**
     * Cómo se le dice al plato PUERTAS ADENTRO.
     *
     * En la carta se vende "Mixto 2 Carnes", que es lo que el comensal
     * entiende. En la cocina se habla de proteínas, y ahí ese mismo
     * plato es "Mixto 2 Proteínas". Son dos nombres para lo mismo y
     * cada uno vale en su sitio.
     *
     * Se resuelve POR EL PLATO y no por lo que quedó escrito en la
     * comanda: el nombre se guarda tal como estaba el día del pedido, y
     * si el gerente lo cambia, lo viejo seguiría diciendo lo de antes.
     * El de repuesto es ese texto guardado, para lo que ya no está en el
     * menú — las bebidas de la tienda, por ejemplo.
     */
    function nombreInterno(platoId, deRepuesto) {
        const p = Store.findPlato(platoId);
        /* El orden importa y lo tuve al revés: manda el plato, y el de
           repuesto es el ÚLTIMO recurso. Al revés, quien pasara el
           identificador como repuesto —la contabilidad, que solo guarda
           el id— veía "p3" en la pantalla en vez de "Costilla". */
        if (p && p.interno) return p.interno;
        if (p && p.nombre)  return p.nombre;
        return deRepuesto || '';
    }

    /** Igual, pero recibiendo el ítem de una comanda. */
    const nombreDeItem = it => nombreInterno(it.platoId || it.id, it.nombre);

    /* ============================================================
       EL CÓDIGO DEL PEDIDO

       "M3 · 2PO 1CA"  →  mesa 3, dos pollos, una carne.
       Se lee en voz alta tal cual. La segunda tanda de esa mesa es
       "M3b", la tercera "M3c". Las modificaciones NO van en el código:
       comprimirlas lo volvería ilegible, y van escritas debajo.
       ============================================================ */

    const LETRAS_TANDA = 'bcdefghijklmnopqrstuvwxyz';

    function prefijoMesa(mesa, tanda) {
        const base  = mesa ? Store.siglaMesa(mesa) : 'LL';
        const letra = tanda > 0 ? LETRAS_TANDA[tanda - 1] || tanda : '';
        // "M3b" se lee de corrido; una mesa con nombre, no: "Terraza b"
        return base + (letra && mesa && /\D$/.test(base) ? ' ' : '') + letra;
    }

    /** Junta los ítems repetidos: el código cuenta platos, no líneas. */
    function resumirItems(items) {
        const porPlato = new Map();
        (items || []).forEach(it => {
            const previo = porPlato.get(it.platoId) || { cantidad: 0, nombre: it.nombre };
            previo.cantidad += it.cantidad;
            porPlato.set(it.platoId, previo);
        });

        return [...porPlato.entries()].map(([platoId, dato]) => {
            const p = Store.findPlato(platoId);

            // Las bebidas de la tienda no están en el menú, pero el ítem
            // trae su nombre: sin esto el código salía "1?" y no se
            // entendía qué se había pedido.
            if (!p) return `${dato.cantidad} ${nombreCorto(dato.nombre || '?')}`;

            return p.sigla
                ? `${dato.cantidad}${p.sigla}`
                : `${dato.cantidad} ${nombreCorto(p.nombre)}`;
        });
    }

    /* EL CÓDIGO TIENE UN TOPE. La nube no acepta uno de 90 letras, y con él
       se cae el pedido ENTERO: ocho platos distintos de nombre largo
       bastaban para que esa mesa no saliera nunca de este celular. Se
       corta: es para cantarlo en voz alta, y los platos van completos
       debajo. */
    const TOPE_CODIGO = 88;

    function codigoDe(comanda) {
        const codigo = prefijoMesa(comanda.mesa, comanda.tanda) + ' · ' + resumirItems(comanda.items).join(' ');
        return codigo.length <= TOPE_CODIGO ? codigo
             : codigo.slice(0, TOPE_CODIGO - 1).replace(/\s+\S*$/, '') + '…';
    }

    /** Solo la parte corta, para cuando no cabe el detalle. */
    const etiquetaDe = comanda => prefijoMesa(comanda.mesa, comanda.tanda);

    /* ============================================================
       CUBIERTOS

       No se preguntan ni se escriben: son los platos que se sirven en
       la mesa. Si alguien pide dos pollos y uno es para llevar, es un
       solo cubierto — el de llevar no se sienta a comer.
       ============================================================ */

    function cubiertosDe(items) {
        return (items || []).reduce((suma, it) => {
            if (it.llevar) return suma;
            const cat = categoriaDe(it.platoId);
            return cat && cat.cubierto ? suma + it.cantidad : suma;
        }, 0);
    }

    /* ============================================================
       LA TARRINA

       Lo que se lleva a la casa va en tarrina, y la tarrina cuesta. El
       mesero no tiene por qué acordarse ni sacar la cuenta con seis
       mesas esperando: se agrega sola, una por unidad, y se ve en el
       total mientras todavía se está armando el pedido.

       No es un recargo escondido: es un plato más de la carta interna
       (menu-data.js, categoría "extras"). Sale con su nombre en la
       cuenta, así el comensal ve por qué paga 25 centavos más.
       ============================================================ */

    const TARRINA = 't1';

    /** ¿A este plato hay que ponerle tarrina si se lo llevan? */
    function llevaTarrina(platoId) {
        const p = Store.findPlato(platoId);
        if (p && p.tarrina !== undefined) return !!p.tarrina;
        const cat = categoriaDe(platoId);
        return !!(cat && cat.tarrina);
    }

    /** Cuántas tarrinas necesita esta lista. Solo cuenta lo que se llevan. */
    const tarrinasDe = items => (items || []).reduce((n, it) =>
        (it.llevar && it.platoId !== TARRINA && llevaTarrina(it.platoId)) ? n + it.cantidad : n, 0);

    /**
     * Deja la línea de tarrinas al día dentro de una lista de ítems.
     *
     * Se recalcula entera en vez de ir sumando y restando: así no
     * importa por dónde se llegó —agregar un pollo, marcar "para
     * llevar", quitar una unidad— y nunca queda descuadrada.
     *
     * Devuelve true si algo cambió, para no repintar de más.
     */
    function ajustarTarrinas(items) {
        if (!items) return false;
        const plato = Store.findPlato(TARRINA);
        if (!plato) return false;                 // el local no cobra tarrina

        const hacen = tarrinasDe(items);
        const i = items.findIndex(it => it.platoId === TARRINA);
        const tiene = i >= 0 ? items[i].cantidad : 0;
        if (hacen === tiene) return false;

        if (i >= 0) items.splice(i, 1);
        if (hacen > 0) {
            items.push({
                uid: nuevoId(), platoId: TARRINA, nombre: plato.nombre,
                precio: plato.precio, cantidad: hacen,
                sin: [], termino: '', llevar: true, nota: '', elegidas: [], automatico: true
            });
        }
        return true;
    }

    /* ============================================================
       SESIONES DE MESA
       ============================================================ */

    /**
     * TODAS las sesiones abiertas de una mesa.
     *
     * Normalmente es una. Son dos cuando dos celulares sientan a la
     * misma mesa en el mismo momento: ninguno alcanzó a ver la del
     * otro y cada uno abrió la suya. Eso pasa y no se puede evitar sin
     * un servidor que reparta turnos.
     *
     * Lo que sí se puede es que no importe: de aquí en adelante la
     * cuenta es de la MESA y suma todas sus sesiones. Antes se mostraba
     * solo la más nueva, así que los platos de la otra existían pero no
     * los veía nadie — y nadie los cobraba.
     */
    function sesionesAbiertasDeMesa(mesa) {
        return Object.values(getSesiones())
            .filter(s => s.mesa === mesa && s.abierta)
            .sort((a, b) => a.creado - b.creado || String(a.id).localeCompare(String(b.id)));
    }

    /**
     * Las mesas que se enseñan al tomar un pedido: las que están en uso, y
     * las que el gerente desactivó con gente sentada, hasta que paguen.
     */
    const mesasALaVista = () => Store.getMesas().filter(m => m.activa || sesionesAbiertasDeMesa(m.n).length);

    /** Donde se puede sentar a alguien ahora. */
    const mesasLibres = () => Store.getMesas().filter(m => m.activa && !sesionesAbiertasDeMesa(m.n).length);

    /* ------------------------------------------------------------
       PEDIDOS PARA LLEVAR

       Antes todos compartían la mesa 0, o sea una sola cuenta para
       todos: el de Carlos y el de Uber caían en el mismo saco y no
       había forma de cobrar uno sin el otro. Peor todavía, como el cero
       no cuenta como mesa, la pantalla ni siquiera los dibujaba — el
       pedido se mandaba y desaparecía.

       Ahora cada pedido para llevar es su propia cuenta y lo que la
       distingue es el nombre de quien lo va a recoger. Es lo mismo que
       hace cualquiera con un papelito pegado a la funda.
       ------------------------------------------------------------ */

    /** "  Carlos " y "carlos" son el mismo pedido. */
    const claveNombre = n => String(n || '').trim().toLowerCase();

    const esLlevar = s => !s.mesa;

    /** Los pedidos para llevar que todavía no se han cobrado. */
    const llevarAbiertos = () => Object.values(getSesiones())
        .filter(s => esLlevar(s) && s.abierta)
        .sort((a, b) => a.creado - b.creado);

    const llevarPorNombre = nombre =>
        llevarAbiertos().find(s => claveNombre(s.nombre) === claveNombre(nombre)) || null;

    /* ------------------------------------------------------------
       UNA CUENTA ES LO QUE SE COBRA JUNTO

       Puede ser una mesa —con sus sesiones, que a veces son dos— o un
       pedido para llevar. Todo lo que sigue trabaja con una referencia,
       `{ mesa: 3 }` o `{ sesion: 'abc' }`, y no le importa cuál sea:
       así la pantalla de cobrar, la de tandas previas y la cuenta son
       las mismas para los dos casos, no dos copias que se desincronizan.
       ------------------------------------------------------------ */

    function sesionesDe(ref) {
        if (!ref) return [];
        if (ref.sesion) {
            const s = getSesiones()[ref.sesion];
            return s ? [s] : [];
        }
        return sesionesAbiertasDeMesa(ref.mesa);
    }

    /** Cómo se llama esta cuenta en pantalla: "Mesa 3" o "Carlos". */
    function nombreDeCuenta(ref) {
        const ses = sesionesDe(ref);
        if (!ses.length) return ref && ref.mesa ? Store.nombreMesa(ref.mesa) : 'Para llevar';
        return esLlevar(ses[0]) ? (ses[0].nombre || 'Para llevar') : Store.nombreMesa(ses[0].mesa);
    }

    /**
     * La sesión con la que se anota lo nuevo de esa mesa: la más vieja.
     *
     * Que sea la más vieja y no la más nueva no es un detalle: es un
     * orden que los dos celulares calculan igual sin hablarse, así que
     * los dos terminan escribiendo en la misma y el desdoble se cierra
     * solo en cuanto se ven.
     */
    const sesionDeMesa = mesa => sesionesAbiertasDeMesa(mesa)[0] || null;

    /**
     * La cuenta con la que anotar. Para una mesa, la suya. Para llevar,
     * la que tenga ese nombre — y si no existe, una nueva.
     */
    /* `id` sirve para abrirla con un número ya escogido: el pedido del
       comensal apunta su cuenta en la nube antes de que la cuenta exista
       (ver aceptarPedidoQR). */
    function abrirSesion(mesa, nombre, id) {
        const ya = mesa ? sesionDeMesa(mesa) : (nombre ? llevarPorNombre(nombre) : null);
        if (ya) return ya;

        const sesion = {
            id: id || nuevoId(), mesa: mesa || 0, nombre: String(nombre || '').trim(),
            abierta: true, creado: Date.now(), cerrado: null
        };
        const todas = getSesiones();
        todas[sesion.id] = sesion;
        write(K.sesiones, todas);
        encolar(`servicio/sesiones/${sesion.id}`, sesion);
        return sesion;
    }

    function cerrarSesion(sesionId) {
        const todas = getSesiones();
        const s = todas[sesionId];
        if (!s || !s.abierta) return;
        s.abierta = false;
        s.cerrado = Date.now();
        write(K.sesiones, todas);
        encolar(`servicio/sesiones/${sesionId}`, s);
        recordarCierre(sesionId);
    }

    /* ------------------------------------------------------------
       LO QUE LLEGA A UNA CUENTA DESPUÉS DE CERRARLA

       Dos celulares, la misma cuenta, los mismos segundos: uno la cobra
       entera —o le anula lo único que tenía— y el otro, que todavía no
       se ha enterado, le agrega una cola. La cola llega a la cocina
       colgada de una cuenta ya cerrada: no sale en las mesas, no está en
       ninguna cuenta y no la cobra nadie. Y no hay aviso, porque los dos
       celulares hicieron lo correcto con lo que sabían.

       El que cierra es el único que sabe con qué cerró. Apunta las
       tandas que tenía a la vista en ese momento, y si después le llega
       una que no estaba —una tanda viva, de esa misma cuenta— es que
       alguien siguió pidiendo: la cuenta se vuelve a abrir, con lo ya
       cobrado como cobrado y lo nuevo por cobrar.

       No se mira ninguna hora: los relojes de dos celulares no marcan
       lo mismo. Se mira qué tandas conocía quien cerró, que es un hecho.
       ------------------------------------------------------------ */

    const MEMORIA_DE_CIERRES = 12 * 3600 * 1000;

    function recordarCierre(sesionId) {
        const ahora = Date.now();
        const cierres = read(K.cierres, {});
        Object.keys(cierres).forEach(k => {
            if (ahora - ((cierres[k] || {}).cuando || 0) > MEMORIA_DE_CIERRES) delete cierres[k];
        });
        cierres[sesionId] = { cuando: ahora, tandas: comandasDeSesion(sesionId).map(c => c.id) };
        write(K.cierres, cierres);
    }

    /** Se llama cuando llegan comandas de los otros celulares. */
    function reabrirLoQueSiguioPidiendo() {
        const cierres = read(K.cierres, {});
        if (!Object.keys(cierres).length) return false;

        // Abrir una cuenta es escribir en las mesas: solo quien toma pedidos
        if (!puedeAnotar()) return false;

        const sesiones = getSesiones();
        const reabiertas = [];
        let cambio = false;

        Object.keys(cierres).forEach(id => {
            const s = sesiones[id];

            // Ya la abrió otro, o el servicio se vació: no hay nada que vigilar
            if (!s || s.abierta) { delete cierres[id]; cambio = true; return; }

            const vistas = cierres[id].tandas || [];
            const llegoOtra = comandasDeSesion(id)
                .some(c => c.estado !== 'anulado' && vistas.indexOf(c.id) < 0);
            if (!llegoOtra) return;

            s.abierta = true;
            s.cerrado = null;
            s.reabierta = Date.now();
            reabiertas.push(s);
            delete cierres[id];
            cambio = true;
        });

        if (cambio) write(K.cierres, cierres);
        if (!reabiertas.length) return false;

        write(K.sesiones, sesiones);
        reabiertas.forEach(s => encolar(`servicio/sesiones/${s.id}`, s));
        return true;
    }

    /** La cuenta quedó pagada: se liberan todas sus sesiones, no solo una. */
    function cerrarCuenta(ref) {
        sesionesDe(ref).forEach(s => cerrarSesion(s.id));
        alCambiar();
    }

    const cerrarMesa = mesa => cerrarCuenta({ mesa });

    const comandasDeSesion = sesionId =>
        Object.values(getComandas())
            .filter(c => c.sesion === sesionId)
            .sort((a, b) => a.creado - b.creado);

    /** Todos los cubiertos que lleva esa mesa, sumando sus tandas. */
    const cubiertosDeSesion = sesionId =>
        comandasDeSesion(sesionId)
            .filter(c => c.estado !== 'anulado')
            .reduce((suma, c) => suma + (c.cubiertos || 0), 0);

    /**
     * El turno de cada mesa: en qué orden se fueron ocupando.
     *
     * Es lo que usa el que sirve para saber por dónde va. Si está en el
     * ⑧, del ① al ⑦ ya tienen sus cubiertos puestos, sin que nadie haya
     * tenido que marcar nada.
     *
     * El número NO se recalcula cuando una mesa se va: si la ① paga, la
     * ② sigue siendo la ②. Renumerar seria peor que no numerar — el que
     * sirve perderia la referencia a mitad del servicio.
     *
     * Vuelve a ① cuando el local se queda vacío, para que cada noche
     * empiece en uno y no se termine en el treinta.
     */
    function turnosDeSesion() {
        const sesiones = Object.values(getSesiones()).sort((a, b) => a.creado - b.creado);
        const turnos = {};
        let n = 0;

        sesiones.forEach(s => {
            const habiaOtraAbierta = sesiones.some(o =>
                o.id !== s.id &&
                o.creado <= s.creado &&
                (!o.cerrado || o.cerrado > s.creado));

            n = habiaOtraAbierta ? n + 1 : 1;
            turnos[s.id] = n;
        });

        return turnos;
    }

    /** Las tandas de una cuenta, en el orden en que se pidieron. */
    function tandasDe(ref) {
        const ids = new Set(sesionesDe(ref).map(s => s.id));
        return Object.values(getComandas())
            .filter(c => ids.has(c.sesion))
            .sort((a, b) => a.creado - b.creado);
    }

    const comandasDeMesa = mesa => tandasDe({ mesa });

    const pagosDeSesion = sesionId =>
        Object.values(getPagos())
            .filter(p => p.sesion === sesionId)
            .sort((a, b) => a.cuando - b.cuando);

    /* ============================================================
       MANDAR UNA COMANDA

       Es lo único que reemplaza al "escribo en el cuaderno, camino al
       asador, camino a la cocina". Aquí sale a las tres pantallas de
       una vez.
       ============================================================ */

    /**
     * Deja los ítems como los guarda una comanda: cada uno con su
     * identificador propio y con la estación ya resuelta.
     *
     * Se usa al mandar y al editar. Cuando eran dos copias, editar una
     * comanda le borraba la estación a los platos y el pedido dejaba de
     * aparecer en la parrilla.
     */
    /* ------------------------------------------------------------
       CADA PLATO, SU FILA

       "3 chuletas" se guarda como tres filas de una, no como una fila de
       tres. En la pantalla se siguen leyendo juntas (ver agrupar); lo que
       cambia es que cada plato tiene su sitio propio en la base.

       Hace falta para que la nube pueda proteger la proteína. Quitarle el
       arroz a una de las tres obligaba a partir la fila —dos por un lado,
       una por el otro—, y las reglas, que no saben contar, no podían
       distinguir ese cambio de uno que borrara una chuleta. Con una fila
       por plato, cambiar un acompañante es tocar SOLO ese campo de esa
       fila, y todo lo demás de la fila se puede dejar cerrado.

       Lo que no se cocina —una cola, un arroz suelto— sí lleva su
       cantidad, y va siempre al final: esas filas son las únicas que se
       agregan y se quitan con la tanda en marcha, y al final no le mueven
       el sitio a ningún plato.
       ------------------------------------------------------------ */

    const esLibre = it => editableSiempre(it.platoId);

    /**
     * @param viejos  las filas que la tanda ya tiene, si se está
     *        corrigiendo. Una de antes de este cambio, con varios platos
     *        en la misma fila, se queda como está si nadie le cambió la
     *        cantidad.
     */
    function normalizarItems(items, viejos) {
        const juntaDeAntes = it => (viejos || []).some(v =>
            v.uid === it.uid && v.cantidad === it.cantidad && v.cantidad > 1);

        const filas = [];
        (items || []).forEach(it => {
            const limpio = limpiarFila(it, (viejos || []).find(v => v.uid === it.uid));
            if (esLibre(it) || limpio.cantidad === 1 || juntaDeAntes(it)) { filas.push(limpio); return; }
            const suyos = it.uids || [it.uid];
            for (let i = 0; i < limpio.cantidad; i++) {
                filas.push({ ...limpio, uid: suyos[i] || nuevoId(), cantidad: 1,
                             sin: [...limpio.sin], elegidas: [...limpio.elegidas] });
            }
        });
        return filas.filter(it => !esLibre(it)).concat(filas.filter(esLibre));
    }

    /**
     * Para enseñarlos: los platos iguales, en una sola fila con su
     * cantidad. `uids` recuerda cuáles son, para que al corregir la tanda
     * cada uno vuelva a su sitio.
     */
    function agrupar(items) {
        const filas = [];
        const porClave = new Map();
        (items || []).forEach(it => {
            if (esLibre(it) || it.cantidad !== 1) { filas.push(it); return; }
            const clave = JSON.stringify([it.platoId, it.precio, fijoDe(it), acompananteDe(it)]);
            const ya = porClave.get(clave);
            if (ya) { ya.cantidad += 1; ya.uids.push(it.uid); return; }
            const fila = { ...it, uids: [it.uid] };
            porClave.set(clave, fila);
            filas.push(fila);
        });
        return filas;
    }

    /** Lo que no se le cambia a un plato que ya está en la parrilla. */
    const fijoDe = it => [it.platoId, it.cantidad, it.termino || '', !!it.llevar, it.nota || '',
                          comoArreglo(it.elegidas).slice().sort()].join('|');

    /** Sus acompañantes, que se cambian mientras no haya salido. */
    const acompananteDe = it => [comoArreglo(it.sin).slice().sort(), it.cambio || '', it.menestra || ''].join('|');

    /** @param viejo  cómo estaba esa fila en la tanda, si se está corrigiendo */
    function limpiarFila(it, viejo) {
        const limpio = {
            uid: (it.uids && it.uids[0]) || it.uid || nuevoId(),
            platoId: it.platoId,
            nombre: it.nombre,
            precio: it.precio,
            cantidad: it.cantidad,
            estacion: estacionDe(it.platoId),
            sin: it.sin || [],               // guarniciones que se quitan
            cambio: it.cambio || '',         // servido de otra forma (solo patacones y ensalada)
            termino: it.termino || '',
            llevar: !!it.llevar,
            nota: it.nota || '',
            elegidas: it.elegidas || [],     // las carnes de un mixto
            automatico: !!it.automatico      // la tarrina, que se puso sola
        };

        /* De qué es la menestra de ESTOS platos. Solo la lleva el que
           sale con menestra: si se le quitó o se sirve con patacones, se
           va con ella. Y el que no traía el campo es de antes de que se
           preguntara: no se le pone, para no inventarle nada.

           Al que sale con una sola clase se le escribe esa. Menos al que
           ya estaba en la tanda sin decirla: el gerente pudo cambiarle la
           ficha después, y agregar una cola no puede corregir de paso un
           plato que ya está en la cocina. */
        const fija = menestraFija(limpio);
        const deAntes = viejo && viejo.menestra === undefined && pideMenestra(viejo);
        if (fija && !deAntes) limpio.menestra = fija;
        else if (it.menestra !== undefined && pideMenestra(limpio)) {
            limpio.menestra = claseValida(it.menestra) ? it.menestra : '';
        }
        return limpio;
    }

    function enviarComanda({ mesa, nombre, items, nota, origen, sesion: sesionId, menestra, sesionNueva }) {
        if (!items || !items.length) return null;

        /* Lo que se agrega a una tanda ya servida se pega a la cuenta de
           ESA tanda, no a "la sesión de esa mesa": si la mesa tiene dos
           cuentas abiertas se le cobraría a la equivocada. */
        /* PERO NUNCA A UNA CUENTA CERRADA. Entre que se abrió la pantalla
           y se tocó Enviar, otro celular pudo cobrarla. Una tanda colgada
           de una cuenta cerrada llega a la cocina y no la ve nadie más:
           no sale en las mesas, no está en ninguna cuenta y no se cobra.
           Si la que se pidió ya no está abierta, lo nuevo abre la suya,
           en la misma mesa o al mismo nombre. */
        const pedida = sesionId ? getSesiones()[sesionId] : null;
        const sesion = (pedida && pedida.abierta)
            ? pedida
            : abrirSesion(mesa, nombre || (pedida && pedida.nombre) || '', sesionNueva && !pedida ? sesionId : undefined);
        // La letra se cuenta sobre la CUENTA: si la mesa quedó con dos
        // sesiones abiertas, sus tandas siguen siendo M3, M3b, M3c y no
        // dos series que empiezan de cero y se pisan.
        const ref    = mesa ? { mesa } : { sesion: sesion.id };
        const tanda  = tandasDe(ref).length;

        const copia = normalizarItems(items);
        ajustarTarrinas(copia);

        const comanda = {
            id: nuevoId(),
            sesion: sesion.id,
            mesa: mesa || 0,
            // El nombre de quien recoge. Va también en la comanda y no
            // solo en la sesión, porque la parrilla y la cocina reciben
            // comandas sueltas: no leen las sesiones.
            nombre: sesion.nombre || '',
            tanda,
            items: copia,
            nota: nota || '',
            origen: origen || 'mesero',
            creado: ahora(),
            estado: 'nuevo',
            sacado: false,                   // el asador ya la sacó de la parrilla
            // Si ocupa un puesto en la cola del asador. La nube no puede
            // buscarlo plato por plato: hay que decírselo.
            parrilla: copia.some(it => it.estacion === 'asador')
        };

        /* La cuenta de la menestra de la mesa, si se preguntó: "1 de
           lenteja y 2 de frejol", sin decir cuál (ver menestraContada). */
        if (menestra && copia.some(menestraContada)) comanda.menestra = limpiarMenestra(menestra);

        comanda.codigo    = codigoDe(comanda);
        comanda.cubiertos = cubiertosDe(comanda.items);

        const todas = getComandas();
        todas[comanda.id] = comanda;
        write(K.comandas, todas);
        /* La hora de llegada la pone la nube al recibirla. De esa hora
           salen los minutos de cambio total y el puesto en la cola, así
           que no puede ser la de este celular. */
        encolar(`servicio/comandas/${comanda.id}`, { ...comanda, enviado: { '.sv': 'timestamp' } });
        alCambiar();
        publicarStock();

        return comanda;
    }

    /**
     * Cambia unos campos de una comanda y manda a la nube SOLO esos.
     *
     * Antes se reenviaba la comanda entera. Además de pesar de más,
     * obligaba a que el asador tuviera permiso sobre todos los campos
     * para poder tocar el suyo — y con eso el permiso ya no separaba
     * nada. Mandando solo el campo, cada pantalla necesita permiso
     * únicamente sobre lo que de verdad cambia.
     *
     * Y "de verdad" hay que tomárselo en serio: un campo que se manda
     * con el mismo valor que ya tenía sigue pidiendo permiso sobre él.
     * El mesero corregía una bebida y de paso reenviaba la nota sin
     * tocarla; como la nota no era suya, Firebase rechazaba el envío
     * ENTERO —es todo o nada— y la corrección se quedaba apartada
     * diciendo "con esa cuenta no va a salir". Lo que no cambió no se
     * manda, así que tampoco hace falta poder tocarlo.
     *
     * @param envio  cómo decírselo a la nube, si no es tal cual: recibe
     *        lo que cambió y devuelve el retoque.
     */
    function parchearComanda(id, patch, envio) {
        const todas = getComandas();
        const c = todas[id];
        if (!c) return null;

        const cambios = {};
        Object.keys(patch).forEach(campo => {
            /* null es "bórralo de la nube": se manda siempre, porque aquí
               puede constar vacío y allá seguir estando. */
            const igual = patch[campo] !== null &&
                          JSON.stringify(patch[campo]) === JSON.stringify(c[campo]);
            if (!igual) cambios[campo] = patch[campo];
        });

        if (!Object.keys(cambios).length) return c;   // nada que contar

        return anotarYMandar(id, cambios, envio ? envio(cambios) : cambios);
    }

    /** Los campos nuevos en este celular, y su retoque a la cola. */
    const anotarYMandar = (id, campos, envio) =>
        anotarAqui(id, campos, () => encolar(`servicio/comandas/${id}`, envio, 'PATCH'));

    function anotarAqui(id, campos, antesDeAvisar) {
        const todas = getComandas();
        const c = todas[id];
        if (!c) return null;
        Object.assign(c, campos);
        write(K.comandas, todas);
        if (antesDeAvisar) antesDeAvisar();
        alCambiar();
        /* Anular o corregir una tanda devuelve lo que llevaba: como los
           que quedan se restan y no se descuentan, no hay que sumar
           nada a mano — pero el espejo del comensal sí hay que volver a
           publicarlo. */
        publicarStock();
        return c;
    }

    /* ============================================================
       LLAMAR AL SALÓN

       La cocina y el asador no pueden salir de su sitio, así que hasta
       ahora gritaban. El gerente pidió un botón.

       EL BOTÓN VA EN LA CABECERA, junto al punto de la conexión, y no en
       cada tarjeta. Lo decidió el dueño y tenía razón por un motivo que
       yo no había visto: en la cabecera el botón está SIEMPRE. Puesto en
       las tarjetas, una cocina con el tablero vacío se quedaba sin poder
       llamar — que es justo cuando hay que pedir cubiertos.

       El precio de eso es que la llamada no dice de qué mesa es. Se
       acepta: un timbre en la cocina significa "ven a la cocina", que es
       lo que ya quería decir el grito al que reemplaza.

       NADIE TIENE QUE APAGARLA. Se guarda cuándo se llamó y se da por
       viva mientras sea reciente: al minuto y medio desaparece sola. Un
       aviso que hay que apagar es un aviso que alguien se olvida de
       apagar, y el de al lado ya no sabe si es de ahora o de hace media
       hora.
       ============================================================ */

    const DURA_LLAMADA = 90 * 1000;

    /* EL FRENO.

       Sin él, un cocinero apurado toca el botón seis veces y al mesero
       le suenan seis alarmas seguidas — y a la séptima ya no las mira.
       Un timbre que se abusa deja de ser un timbre.

       Dos topes, los que pidió el dueño: uno cada 5 segundos y no más de
       4 en un minuto. El primero corta el dedo nervioso; el segundo, la
       insistencia. Y se cuentan POR APARATO: es su propio freno, no una
       cuota que se pelee con la parrilla.

       Se guardan en el celular y no en la nube: son cuatro números y
       nadie más necesita saberlos. */
    const ESPERA_LLAMADA  = 5 * 1000;
    const TOPE_POR_MINUTO = 4;

    const getLlamadas = () => read(K.llamadas, {});

    const misLlamadas = aQuien => {
        const ahora = Date.now();
        const todas = read(K.misLlam, {});
        return (todas[aQuien] || []).filter(t => ahora - t < 60000);
    };

    /**
     * ¿Puedo llamar ahora? Y si no, cuántos segundos faltan.
     *
     * Devuelve también POR QUÉ, porque no es lo mismo "acabas de
     * llamar" que "ya llamaste cuatro veces este minuto": el segundo
     * quiere decir que al mesero le pasa algo, y hay que ir a buscarlo.
     */
    function puedeLlamar(aQuien) {
        const ahora = Date.now();
        const h = misLlamadas(aQuien);

        if (h.length) {
            const desdeLaUltima = ahora - h[h.length - 1];
            if (desdeLaUltima < ESPERA_LLAMADA) {
                return { ok: false, motivo: 'recien',
                         faltan: Math.ceil((ESPERA_LLAMADA - desdeLaUltima) / 1000) };
            }
        }
        if (h.length >= TOPE_POR_MINUTO) {
            return { ok: false, motivo: 'tope',
                     faltan: Math.ceil((60000 - (ahora - h[0])) / 1000) };
        }
        return { ok: true, motivo: '', faltan: 0 };
    }

    function apuntarMiLlamada(aQuien) {
        const todas = read(K.misLlam, {});
        todas[aQuien] = misLlamadas(aQuien).concat(Date.now());
        write(K.misLlam, todas);
    }

    /**
     * La cocina o el asador llaman al mesero o al que sirve.
     *
     * NO SE ENCOLA. Todo lo demás en este sistema se guarda y se
     * reintenta hasta que sale, porque un pedido no se puede perder.
     * Un timbre es al revés: si llega cuando vuelve el internet, diez
     * minutos tarde, el mesero camina hasta la cocina y ya nadie se
     * acuerda de para qué lo llamaron. Si no sale ahora, no sale — y se
     * le dice al que llamó, para que grite como toda la vida.
     */
    async function llamar(aQuien) {
        // El freno manda: aquí, y no solo en el botón, porque al botón se
        // puede llegar por más de un camino.
        if (!puedeLlamar(aQuien).ok) return false;
        apuntarMiLlamada(aQuien);

        const dato = { cuando: Date.now(), de: rol() };
        const todas = getLlamadas();
        todas[aQuien] = dato;
        write(K.llamadas, todas);
        alCambiar();

        const salio = (Red.activo && Red.haySesion())
            ? await Red.guardar(`servicio/llamadas/${aQuien}`, dato)
            : false;

        /* Si no salió se borra también de aquí. Dejarla puesta encendería
           el botón igual, y el cocinero se quedaría esperando a alguien
           a quien nunca le llegó nada. */
        if (!salio) {
            const t = getLlamadas();
            delete t[aQuien];
            write(K.llamadas, t);

            /* Y no gasta cupo: una llamada que no salió no es una
               llamada. Cobrarle los 5 segundos de espera por algo que
               nadie oyó sería castigarlo por un fallo que no es suyo. */
            const mias = read(K.misLlam, {});
            mias[aQuien] = (mias[aQuien] || []).slice(0, -1);
            write(K.misLlam, mias);

            alCambiar();
        }
        // Y que le suene aunque lleve el celular guardado. Una vez: tarde no sirve
        if (salio && Red.avisar) Red.avisar({ que: 'llamada', aQuien });
        return salio;
    }

    /* Dos ventanas distintas, y la diferencia importa:

       DURA_LLAMADA (90 s) es lo que el que LLAMA ve encendido su botón.
       Pasado eso, para la cocina la llamada ya es vieja.

       SIN_OIR (10 min) es hasta cuándo el que la RECIBE sigue teniendo
       derecho a enterarse. Un pedido no se muere solo; una llamada sí, y
       eso la dejaba muda justo en el caso que importa: el celular del
       mesero dormido en el bolsillo. Android puede tardar un par de
       minutos en entregar el aviso, y con la ventana corta llegaba a un
       aviso que ya no existía.

       No es lo mismo que llegue tarde a que no llegue: si nunca lo oyó,
       tiene que sonar — diciendo de cuándo era, para que sepa si vale la
       pena ir. */
    const SIN_OIR = 10 * 60 * 1000;

    /** ¿Me están llamando a mí ahora mismo? Devuelve quién, o null. */
    function llamadaPara(quien) {
        const l = getLlamadas()[quien];
        if (!l || Date.now() - (l.cuando || 0) >= DURA_LLAMADA) return null;
        return l;
    }

    /**
     * Lo mismo, pero con la ventana larga: para el que la recibe y
     * todavía no se ha enterado.
     */
    function llamadaSinOir(quien) {
        const l = getLlamadas()[quien];
        if (!l || Date.now() - (l.cuando || 0) >= SIN_OIR) return null;
        return l;
    }

    /** Lo mismo, para pintar el botón encendido en la estación que llamó. */
    const llamadaViva = quien => !!llamadaPara(quien);

    /** Un solo toque en la cocina: el plato salió y desaparece de todas las pantallas. */
    const marcarEntregado = id => parchearComanda(id, { estado: 'entregado', entregado: Date.now() });

    /** Deshacer un toque de más: vuelve a la cola como si nada. */
    const devolverANuevo = id => parchearComanda(id, { estado: 'nuevo', entregado: null });

    /** El asador limpia su tarjeta sin tocarle nada a la cocina. */
    const marcarSacado = (id, valor) => parchearComanda(id, { sacado: valor !== false });

    /* ============================================================
       PLATO POR PLATO

       Un pedido de tres cosas se entregaba de un solo toque, así que
       bastaba con despistarse para que saliera la mesa sin la chuleta.
       Ahora cada unidad se marca aparte y ENTREGADO no se enciende
       hasta que estén todas: la pantalla no deja cerrar lo que no está.

       Se guarda como { uid del ítem: cuántas unidades van listas }, y se
       manda solo esa rama. Así la cocina no necesita permiso sobre nada
       más de la comanda.
       ============================================================ */

    /**
     * @param uid  el plato, o la lista de los platos iguales que en la
     *        pantalla van juntos: "3 de 4" son los tres primeros.
     */
    function marcarListo(comandaId, uid, cuantos) {
        const todas = getComandas();
        const c = todas[comandaId];
        if (!c) return null;

        let quedan = Math.max(0, cuantos);
        const envio = {};
        c.listos = Object.assign({}, c.listos);
        [].concat(uid).forEach(u => {
            const it = (c.items || []).find(x => x.uid === u);
            const n = Math.min(it ? it.cantidad : 0, quedan);
            quedan -= n;
            if (n > 0) c.listos[u] = n;
            else delete c.listos[u];
            envio[u] = n > 0 ? n : null;
        });

        write(K.comandas, todas);
        encolar(`servicio/comandas/${comandaId}/listos`, envio, 'PATCH');
        alCambiar();
        return c;
    }

    /** Cuántas unidades de ese ítem —o de esos, si es una lista— están marcadas. */
    const listasDe = (c, uid) => [].concat(uid)
        .reduce((n, u) => n + (((c && c.listos) || {})[u] || 0), 0);

    /**
     * ¿Está todo marcado? Se le pasan los ítems que esa pantalla ve, no
     * los de la comanda: la cocina no ve las bebidas, y esperar a que
     * alguien marque una cola que nunca le llegó dejaría el botón
     * apagado para siempre.
     */
    const todoListo = (c, items) =>
        (items || (c && c.items) || []).every(it => listasDe(c, it.uid) >= it.cantidad);

    /* ============================================================
       CAMBIAR DE MESA

       La gente se cambia de mesa a mitad de la comida y hasta ahora eso
       obligaba a cobrar y volver a anotar todo. Se mueve la cuenta
       entera —sesiones, tandas y cobros van pegados a ella— y se
       reescribe el código de cada tanda, porque un papel que dice M5
       encima de la mesa 2 es peor que no tener papel.
       ============================================================ */

    /**
     * ¿Se puede cambiar el tipo de servicio de esta cuenta?
     *
     * Cambiar de mesa a mesa se puede siempre: la comida es la misma y
     * solo cambia dónde se sienta. Cambiar el TIPO es otra cosa, porque
     * mueve el dinero — lo que se lleva va en tarrina y la tarrina se
     * cobra. Por eso aquí sí hay dos puertas cerradas.
     */
    function puedeCambiarServicio(ref) {
        const ses = sesionesDe(ref).filter(s => s.abierta);
        if (!ses.length) return { ok: false, motivo: 'Esta cuenta ya está cerrada.' };

        /* Con dinero ya cobrado no se toca: el total cambiaría después de
           que alguien pagó su parte, y lo que faltara habría que
           reclamárselo a los que quedan en la mesa. */
        if (cuentaDe(ref).cobrado > 0) {
            return { ok: false, motivo: 'Ya se cobró parte de esta cuenta. Cambiar el tipo movería el total.' };
        }

        /* Lo que ya salió de la cocina, salió. Si la mesa quiere llevarse
           lo que le queda, eso son platos sueltos y para eso ya está el
           marcarlos "para llevar" uno por uno. */
        const servida = tandasDe(ref).find(c => c.estado === 'entregado');
        if (servida) {
            return { ok: false, motivo: `${servida.codigo || codigoDe(servida)} ya se entregó. ` +
                                        `Para llevarse lo que falta, marca esos platos como "para llevar".` };
        }

        return { ok: true, motivo: '' };
    }

    /**
     * Mueve una cuenta entera —sus sesiones y todas sus tandas— a otro
     * sitio: otra mesa, o "para llevar" a nombre de alguien.
     *
     *     moverCuenta({ mesa: 5 },       { mesa: 2 })
     *     moverCuenta({ mesa: 5 },       { llevar: true, nombre: 'Carlos' })
     *     moverCuenta({ sesion: 'abc' }, { mesa: 7 })
     *
     * Es UNA función y no dos parecidas porque en los datos el tipo de
     * servicio no es un campo aparte: un pedido para llevar es una
     * cuenta con mesa 0 y un nombre. Cambiar de mesa y cambiar de tipo
     * son literalmente el mismo movimiento.
     */
    function moverCuenta(ref, destino) {
        const ses = sesionesDe(ref).filter(s => s.abierta);
        if (!ses.length) return { ok: false, motivo: 'Esta cuenta ya no está abierta.' };

        const aLlevar     = !!(destino && destino.llevar);
        const mesaNueva   = aLlevar ? 0 : Number((destino || {}).mesa) || 0;
        const nombreNuevo = aLlevar ? String((destino || {}).nombre || '').trim() : '';

        if (!aLlevar && !mesaNueva)  return { ok: false, motivo: 'Escoge una mesa.' };
        if (aLlevar && !nombreNuevo) return { ok: false, motivo: 'Escribe a nombre de quién va el pedido.' };

        const eraLlevar = esLlevar(ses[0]);

        if (!aLlevar && !eraLlevar && ses[0].mesa === mesaNueva) {
            return { ok: false, motivo: 'Escoge una mesa distinta.' };
        }
        if (aLlevar && eraLlevar && claveNombre(ses[0].nombre) === claveNombre(nombreNuevo)) {
            return { ok: false, motivo: 'Ese pedido ya va a ese nombre.' };
        }

        /* El sitio al que va tiene que estar libre, o se mezclarían dos
           cuentas distintas en una sola y se cobrarían juntas. */
        const mias = new Set(ses.map(s => s.id));

        if (!aLlevar && sesionesAbiertasDeMesa(mesaNueva).some(s => !mias.has(s.id))) {
            return { ok: false, motivo: `${Store.laMesa(mesaNueva).replace(/^la mesa/, 'La mesa')} está ocupada. Cóbrala primero o escoge otra.` };
        }

        const otro = aLlevar ? llevarPorNombre(nombreNuevo) : null;
        if (otro && !mias.has(otro.id)) {
            return { ok: false, motivo: `Ya hay un pedido abierto a nombre de ${otro.nombre}. Usa otro nombre.` };
        }

        const cambiaTipo = aLlevar !== eraLlevar;
        if (cambiaTipo) {
            const puede = puedeCambiarServicio(ref);
            if (!puede.ok) return puede;
        }

        const todas = getSesiones();
        ses.forEach(s => {
            todas[s.id].mesa   = mesaNueva;
            todas[s.id].nombre = nombreNuevo;
            todas[s.id].movida = Date.now();
        });
        write(K.sesiones, todas);
        ses.forEach(s => encolar(`servicio/sesiones/${s.id}`, todas[s.id]));

        /* Las tandas se buscan por su sesión y no por la mesa: la mesa
           acaba de cambiar y buscar por ella no encontraría ninguna.
           El código se rehace conservando la letra — M5b pasa a ser M2b,
           o LLb, y sigue siendo la segunda tanda. */
        ses.forEach(s => tandasDe({ sesion: s.id })
            .filter(c => c.estado !== 'anulado')
            .forEach(c => {
                const patch = { mesa: mesaNueva };

                if (cambiaTipo) {
                    /* Todo lo de la cuenta pasa al tipo nuevo, incluso lo
                       que ya iba marcado suelto: la cuenta entera se va,
                       no media. Y con eso se rehacen solas la tarrina y
                       los cubiertos, que es de donde sale el total. */
                    const items = (c.items || []).map(it => ({ ...it, llevar: aLlevar }));
                    ajustarTarrinas(items);
                    patch.items     = items;
                    patch.cubiertos = cubiertosDe(items);
                    patch.nombre    = nombreNuevo;
                }

                patch.codigo = codigoDe({ ...c, mesa: mesaNueva, items: patch.items || c.items });

                /* A la nube no va la lista de platos entera, que con la
                   tanda en marcha está cerrada: va el "para llevar" de cada
                   fila, y la tarrina, que son lo único que cambia. */
                const filas = c.items;
                parchearComanda(c.id, patch, ({ items, ...lo }) =>
                    (items ? { ...lo, ...retoqueDeFilas(filas, items, ['llevar']) } : lo));
            }));

        alCambiar();
        return { ok: true, motivo: '' };
    }

    /** Cambiar de mesa es un caso de lo anterior, no una función aparte. */
    const moverMesa = (origen, destino) => moverCuenta({ mesa: origen }, { mesa: destino });

    /**
     * Qué le pasaría al total si esta cuenta cambiara de tipo.
     *
     * Se calcula con la MISMA regla que luego lo aplica, así que no
     * puede prometer un número y cobrar otro. Sirve para enseñárselo al
     * mesero antes de confirmar: la cuenta sube o baja por las tarrinas
     * y eso no se puede descubrir después.
     */
    function efectoDeCambiarServicio(ref, aLlevar) {
        let antes = 0, despues = 0;

        tandasDe(ref).filter(c => c.estado !== 'anulado').forEach(c => {
            const items = (c.items || []).map(it => ({ ...it, llevar: !!aLlevar }));
            ajustarTarrinas(items);
            antes   += totalDe(c.items);
            despues += totalDe(items);
        });

        return { antes, despues, diferencia: despues - antes };
    }

    /**
     * UNA CUENTA QUE YA NO DEBE NADA NO PUEDE SEGUIR ABIERTA.
     *
     * Una cuenta se cerraba en un solo sitio: al cobrar, cuando el saldo
     * llegaba a cero. Pero el saldo también llega a cero sin cobrar —al
     * anular lo único que se había pedido— y por ahí nadie la cerraba.
     * El pedido para llevar de Carlos se anulaba, la cocina dejaba de
     * verlo, y su nombre seguía en la lista con $0.00 para siempre: sin
     * nada que cobrar no hay botón que la cierre, así que la única
     * salida era vaciar el servicio entero. A una mesa le pasaba lo
     * mismo: quedaba "ocupada" con cero platos.
     *
     * Se cierra en dos casos, y solo en esos:
     *
     *   · no le queda ninguna tanda viva — todo lo que pidió se anuló;
     *   · ya se cobró algo y no falta nada — se anuló o se quitó justo
     *     lo que quedaba por pagar.
     *
     * Se mira la CUENTA entera y no la sesión suelta: una mesa puede
     * tener dos sesiones abiertas, y los cobros se apuntan en la más
     * vieja. Cerrar una sola dejaría sus cobros fuera de la suma y lo ya
     * pagado volvería a salir como pendiente.
     *
     * No se borra nada: la sesión queda cerrada, con su hora, y las
     * tandas anuladas siguen ahí con su motivo.
     */
    function cerrarSiNoDebeNada(sesionId) {
        const s = getSesiones()[sesionId];

        /* Las comandas llegan en vivo, las mesas cada seis segundos. El
           panel puede anular un pedido que acaba de entrar sin conocer
           todavía su cuenta — y sin cuenta a la vista no hay qué cerrar.
           Se deja apuntado y se vuelve a mirar en cuanto lleguen las
           mesas (ver revisarLoApuntado). */
        if (!s) { apuntarParaRevisar(sesionId); return false; }
        if (!s.abierta) return false;

        const ref = esLlevar(s) ? { sesion: s.id } : { mesa: s.mesa };
        const vivas = tandasDe(ref).some(c => c.estado !== 'anulado');
        const cuenta = cuentaDe(ref);

        if (vivas && !(cuenta.cobrado > 0 && cuenta.saldo <= 0.001)) return false;

        cerrarCuenta(ref);
        return true;
    }

    /* Las cuentas que hubo que mirar sin tenerlas todavía a la vista. Son
       de segundos, pero se guardan: si la página se recarga justo ahí,
       la cuenta se quedaría abierta sin nada, que es lo que se arregla. */
    function apuntarParaRevisar(sesionId) {
        if (!sesionId) return;
        const ahora = Date.now();
        const lista = read(K.revisar, {});
        Object.keys(lista).forEach(k => { if (ahora - lista[k] > 10 * 60 * 1000) delete lista[k]; });
        lista[sesionId] = ahora;
        write(K.revisar, lista);
    }

    /** Llegaron las mesas: lo que quedó apuntado ya se puede mirar. */
    function revisarLoApuntado() {
        const lista = read(K.revisar, {});
        const ids = Object.keys(lista);
        if (!ids.length) return;

        const sesiones = getSesiones();
        ids.forEach(id => { if (sesiones[id]) delete lista[id]; });
        write(K.revisar, lista);

        // Con la lista ya guardada: si alguna siguiera sin verse, se vuelve a apuntar sola
        ids.forEach(id => { if (sesiones[id]) cerrarSiNoDebeNada(id); });
    }

    /** Corregir un pedido mal tomado: se anula entero y se vuelve a mandar. */
    function anularComanda(id, motivo) {
        const c = parchearComanda(id, { estado: 'anulado', anulado: Date.now(), motivo: motivo || '' });
        if (c) cerrarSiNoDebeNada(c.sesion);
        return c;
    }

    /* ============================================================
       HASTA CUÁNDO SE PUEDE TOCAR UNA TANDA

       El error de tomar el pedido se descubre enseguida: "era chuleta,
       no pollo". Y cambiar un acompañante no le cuesta nada a nadie
       mientras el plato siga en la parrilla. Cambiar la proteína sí: el
       asador ya la puede tener en el fuego, y cambiarla es como no
       haberla pedido nunca.

       Por eso son permisos distintos, y se miran en este orden:

         todo          a) dentro de los minutos de cambio total, contados
                          desde que la tanda llegó a la nube; o
                       b) va del quinto puesto en adelante en la cola del
                          asador: todavía no la empieza
         acompanantes  c) sigue en la parrilla: la menestra, "sin arroz",
                          "solo patacones y ensalada"; y las bebidas
         agregados     d) ya salió, o ya se entregó: de los platos, nada.
                          Solo lo que no se cocina (ver menu-data.js,
                          campo editableSiempre), hasta que se paga
         no            está pagada o anulada

       Los dos números —cuántos minutos y cuántas tandas protegidas—
       están en menu-data.js. Esto es lo que enseña la pantalla. Quien de
       verdad manda son las reglas de Firebase, que hacen la misma cuenta
       con su reloj y con la cola que hay en el instante de guardar.
       ============================================================ */

    const LIMITES    = (typeof RESTAURANTE !== 'undefined' && RESTAURANTE) || {};
    const VENTANA    = (Number(LIMITES.minutosCambioTotal) || 3) * 60000;
    const PROTEGIDAS = Number(LIMITES.colaProtegida) || 4;

    /** Lo que queda del rato de cambio total, en segundos. 0 si ya pasó. */
    const graciaRestante = c =>
        Math.max(0, Math.ceil((VENTANA - (ahora() - llegada(c))) / 1000));

    /** 161 segundos → "2:41". */
    const enReloj = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

    /**
     * LA COLA DEL ASADOR. Una sola para todo el local, no una por mesa:
     * las tandas que tiene por sacar, en el orden en que llegaron. Es la
     * misma lista que él ve en su pantalla, con los mismos números.
     *
     * Una tanda sale de la cola cuando él toca "Ya lo saqué", cuando la
     * cocina la entrega o cuando se anula, y las de atrás suben un puesto.
     */
    const colaDeParrilla = () => comandasDe('asador').filter(c => !c.sacado);

    /** Qué puesto ocupa (1 es la primera), o 0 si no está en la cola. */
    const posicionDe = (c, cola) => (cola || colaDeParrilla()).findIndex(x => x.id === c.id) + 1;

    /**
     * Las tandas que esta tiene por delante, para probárselo a la nube (ver
     * scripts/poner-limites.js). null si no le alcanzan, y entonces está
     * entre las protegidas.
     *
     * Se mandan las que van justo delante y no las primeras: si mientras
     * se guarda sale la número 1, a una que iba de séptima no le cambia
     * nada, y la prueba no se le tiene que caer.
     */
    function delanteDe(c, laCola) {
        const cola = laCola || colaDeParrilla();
        const yo = cola.findIndex(x => x.id === c.id);
        if (yo < PROTEGIDAS) return null;

        // Con nube, solo valen las que la nube puede comprobar
        const sirve = x => !Red.activo || (typeof x.enviado === 'number' && x.parrilla === true);
        const antes = cola.slice(0, yo).filter(sirve).slice(-PROTEGIDAS);
        return sirve(cola[yo]) && antes.length === PROTEGIDAS ? antes.map(x => x.id) : null;
    }

    /** ¿Todavía no ha salido de este celular? Entonces nadie más la ha visto. */
    const sinEstrenar = id => read(K.cola, []).some(t =>
        t.metodo !== 'PATCH' && t.rama === `servicio/comandas/${id}`);

    /** De una tanda recién anotada: 'en-camino', 'salio' o 'rechazada' por la nube. */
    const comoSalio = id => sinEstrenar(id) ? 'en-camino'
        : read(K.apartado, []).some(t => t.rama === `servicio/comandas/${id}`) ? 'rechazada' : 'salio';

    /* ---------- ¿La tiene quien la va a cocinar? ----------

       Que la nube tenga el pedido no quiere decir que la cocina lo haya
       visto: la tablet se quedó sin batería, alguien cerró la pantalla.
       Por eso cada pantalla contesta "ya la tengo" cuando una tanda le
       aparece, y el mesero se entera de la que nadie contestó. */

    /** Las tandas de este celular que no han llegado a la nube, y por qué. */
    function sinLlegar() {
        const de = (lista, como) => lista
            .filter(t => t.metodo !== 'PATCH' && t.valor && /^servicio\/comandas\/[^/]+$/.test(t.rama))
            .map(t => ({ como, comanda: getComandas()[t.valor.id] || t.valor }))
            .filter(x => x.comanda.estado !== 'anulado');
        return de(read(K.cola, []), 'en-camino').concat(de(read(K.apartado, []), 'rechazada'));
    }

    const CUENTA_DE = { asador: 'parrilla', cocina: 'cocina' };
    const contestando = new Set();
    let noDejanHasta = 0;

    /**
     * Esta pantalla contesta por las tandas que tiene delante. Solo si es
     * la suya —el gerente mirando la parrilla desde su casa no es el
     * parrillero— y solo encendida: dormida no la ve nadie.
     */
    async function acusarRecibo(pantalla) {
        if (!Red.activo || Red.rolSesion() !== CUENTA_DE[pantalla] || Date.now() < noDejanHasta) return;
        if (typeof document !== 'undefined' && document.hidden) return;

        for (const c of comandasDe(pantalla)) {
            if ((c.recibida || {})[pantalla] || contestando.has(c.id) || typeof c.enviado !== 'number') continue;
            contestando.add(c.id);
            const r = await Red.enviar(`servicio/comandas/${c.id}/recibida/${pantalla}`, { '.sv': 'timestamp' }, 'PUT');
            if (r.ok) continue;                      // la respuesta vuelve por el canal; no se repite
            contestando.delete(c.id);
            // Las reglas publicadas todavía no conocen esto, o no hay red: ya habrá otra ronda
            if (r.status === 401 || r.status === 403) noDejanHasta = Date.now() + 5 * 60000;
            return;
        }
    }

    /** Las pantallas que han contestado algo esta noche. */
    function pantallasVivas(comandas) {
        const hoy = ahora() - 6 * 3600000;
        return Object.keys(CUENTA_DE).filter(p =>
            Object.values(comandas).some(x => ((x.recibida || {})[p] || 0) > hoy));
    }

    /**
     * Las pantallas que tendrían que haber contestado por esta tanda y no
     * lo han hecho. Solo se le reclama a la que contestó algo esta noche:
     * si hoy no hay nadie en la cocina, un aviso en cada pedido no avisa
     * de nada.
     */
    function sinContestar(c, vivas) {
        if (!c || c.estado !== 'nuevo' || typeof c.enviado !== 'number') return [];
        const esDe = (it, p) => p === 'cocina' ? it.estacion !== 'barra' : it.estacion === p;
        const yaLaTrabaja = p => p === 'asador' ? !!c.sacado : Object.keys(c.listos || {}).length > 0;
        return (vivas || pantallasVivas(getComandas())).filter(p =>
            !(c.recibida || {})[p] && !yaLaTrabaja(p) && (c.items || []).some(it => esDe(it, p)));
    }

    /** Las que llevan más de `espera` sin que su pantalla conteste. */
    function sinRecibir(espera) {
        const todas = getComandas();
        const vivas = pantallasVivas(todas);
        if (!vivas.length) return [];
        return Object.values(todas)
            .filter(c => ahora() - llegada(c) > espera && ahora() - llegada(c) < 3600000)
            .map(comanda => ({ comanda, pantallas: sinContestar(comanda, vivas) }))
            .filter(x => x.pantallas.length);
    }

    /* ---------- Lo escrito y no enviado ----------

       Volver a las mesas sin tocar Enviar borraba lo escrito. El mesero
       cerraba la pregunta de la menestra, atendía otra mesa y daba el
       pedido por mandado: no estaba en ningún sitio. Ahora se guarda por
       cuenta, y la mesa lo dice hasta que se envíe o se borre. */
    const DURA_LO_ESCRITO = 2 * 3600000;

    function getEscritos() {
        const todos = read(K.escritos, {});
        return Object.keys(todos).reduce((quedan, k) => {
            if (Date.now() - todos[k].cuando < DURA_LO_ESCRITO) quedan[k] = todos[k];
            return quedan;
        }, {});
    }

    /** `dato` es { items, nombre }; null lo olvida. */
    function guardarEscrito(clave, dato) {
        const todos = getEscritos();
        if (!dato && !todos[clave]) return;
        if (dato) todos[clave] = { ...dato, cuando: Date.now() };
        else delete todos[clave];
        write(K.escritos, todos);
    }

    /**
     * Qué se le puede cambiar a esta tanda, y POR QUÉ. El motivo va a la
     * pantalla: un "no se puede" a secas hace que el mesero lo intente
     * tres veces y termine yendo a la parrilla a preguntar.
     */
    function permisoDeEdicion(c) {
        const es = (modo, porque, mas) => Object.assign({
            modo, porque, posicion: 0, restan: 0,
            motivo: (QUE_DEJA[modo] ? QUE_DEJA[modo] + ' – ' : '') + porque
        }, mas);

        if (!c || c.estado === 'anulado') return es('no', 'está anulada');

        const s = getSesiones()[c.sesion];
        if (!s || !s.abierta) return es('no', 'ya se cobró');

        /* SERVIDA NO ES CERRADA.

           Pasó en el salón: cuatro pollos y dos jugos, la cocina marca
           entregado, y cuando el mesero va a llevar los jugos la mesa le
           cambia uno por una cola. No lo dejaba, porque la tanda estaba
           entregada — y la mesa se quedaba con la bebida que ya no
           quería o había que anotarla en un papel.

           La comida sí está cerrada: ya se cocinó y ya salió. Pero la
           bebida y las porciones se piden y se cambian hasta que se
           paga, que es como come la gente. Por eso pasa a 'agregados',
           que es el modo que ya bloquea lo que hay que cocinar y deja
           tocar solo lo marcado 'editableSiempre' en menu-data.js —
           bebidas, porciones y extras. Las porciones de proteína no lo
           están, así que siguen sin poder tocarse. */
        if (c.estado === 'entregado') return es('agregados', 'ya se entregó');

        // Si el asador ya la sacó, la proteína existe: no hay nada que cambiar
        if (c.sacado) return es('agregados', 'ya salió de la parrilla');

        const cola     = colaDeParrilla();
        const posicion = posicionDe(c, cola);
        const restan   = graciaRestante(c);

        if (restan > 0) return es('todo', `quedan ${enReloj(restan)}`, { posicion, restan });
        if (sinEstrenar(c.id)) return es('todo', 'todavía no sale de este celular', { posicion });
        if (delanteDe(c, cola)) return es('todo', `posición ${posicion} en cola`, { posicion });
        return es('acompanantes', 'en preparación', { posicion });
    }

    const QUE_DEJA = {
        todo: 'Editable completo',
        acompanantes: 'Solo acompañantes',
        agregados: 'Solo bebidas y porciones'
    };

    const edicionDe = c => permisoDeEdicion(c).modo;

    /** De menos a más. Un cambio pide un nivel; la tanda da uno. */
    const NIVELES = ['no', 'agregados', 'acompanantes', 'todo'];
    const alcanza = (modo, nivel) => NIVELES.indexOf(modo) >= NIVELES.indexOf(nivel);

    /** Por qué lo que se quiso guardar ya no se puede, dicho entero. */
    function porQueYaNo(permiso) {
        if (permiso.modo !== 'acompanantes') {
            return `Esa tanda ${permiso.porque}: ${permiso.modo === 'no' ? 'no se puede tocar' : 'los platos no se cambian'}.`;
        }
        return permiso.posicion
            ? `Ya va en la posición ${permiso.posicion} de la cola y el parrillero la está preparando: ` +
              'la proteína no se cambia, solo los acompañantes.'
            : 'Ya se está preparando: el plato no se cambia, solo los acompañantes.';
    }

    /**
     * ¿Este plato se puede tocar hasta que se paga, por marchada que esté
     * la tanda?
     *
     * Lo decide menu-data.js y por omisión es NO, que es lo seguro: un
     * plato nuevo que alguien agregue mañana queda bloqueado hasta que
     * se diga lo contrario, en vez de quedar abierto sin que nadie lo note.
     *
     * La nube no lee menu-data.js: lo reconoce por la primera letra de su
     * identificador (b, r, t y x). Es la misma respuesta con la que se
     * contesta aquí por un plato que este celular todavía no conoce, y hay
     * una comprobación que falla si las dos se separan.
     */
    function editableSiempre(platoId) {
        const p = Store.findPlato(platoId);
        if (p && p.editableSiempre !== undefined) return !!p.editableSiempre;
        const cat = categoriaDe(platoId);
        return cat ? !!cat.editableSiempre : /^[brtx]/.test(String(platoId));
    }

    /**
     * Si se puede anular, y si no, por qué.
     *
     * El motivo importa tanto como la respuesta: "no se puede" a secas
     * hace que el mesero lo intente tres veces y termine yendo a la
     * cocina igual. Decirle quién ya tocó el pedido lo manda directo a
     * hablar con la persona correcta.
     */
    function puedeAnular(c) {
        if (!c)                        return { ok: false, motivo: 'Esa tanda ya no existe.' };
        if (c.estado === 'anulado')    return { ok: false, motivo: 'Ya está anulada.' };
        if (c.estado === 'entregado')  return { ok: false, motivo: 'La cocina ya la entregó. Habla con la cocina.' };
        if (c.sacado)                  return { ok: false, motivo: 'El asador ya la sacó de la parrilla. Habla con él.' };
        return { ok: true, motivo: '' };
    }

    /* ============================================================
       CORREGIR UNA TANDA

       Conserva el identificador y el número de tanda: para la cocina
       sigue siendo el mismo pedido, corregido, no uno nuevo que aparece
       de la nada mientras el otro desaparece.

       Y DEJA CONSTANCIA. Cada corrección se apunta en la propia tanda
       —cuándo, quién y qué cambió, antes y ahora— en el mismo envío que
       la cambia. De ahí sale la etiqueta "Editado" del parrillero, que
       por eso sobrevive a recargar la página, y la nube no acepta un
       cambio de platos que venga sin su apunte.
       ============================================================ */

    const nombreGuarnicion = g => ((typeof GUARNICIONES !== 'undefined' && GUARNICIONES) || {})[g] || g;

    /** Con qué viene ese plato, en palabras: ["arroz", "menestra de lenteja"]. */
    function acompanantesDe(platoId) {
        const clases = menestrasDelPlato(platoId);
        return guarnicionDe(platoId).map(g => g === 'menestra' && clases.length === 1
            ? 'menestra de ' + nombreMenestra(clases[0]) : nombreGuarnicion(g));
    }

    /** Con qué va el plato: "completo", "sin arroz", "solo patacones y ensalada". */
    function conQueVa(it) {
        if (it.cambio) return (comoSeSirve(it) || it.cambio).toLowerCase();
        const sin = comoArreglo(it.sin);
        return sin.length ? sin.map(g => 'sin ' + nombreGuarnicion(g)).join(' · ') : 'completo';
    }

    const carnesDe = it => comoArreglo(it.elegidas).map(id => (Store.findPlato(id) || {}).nombre || id).join(' + ');

    /* Todo lo que se le puede cambiar a un plato sin que deje de ser ese
       plato. Lo que no dice nada ("") no se escribe. */
    const PARTES_DE_UN_PLATO = [
        carnesDe,
        it => it.termino || '',
        it => (it.llevar ? 'para llevar' : 'para la mesa'),
        conQueVa,
        it => (claseValida(it.menestra) ? 'menestra de ' + nombreMenestra(it.menestra) : ''),
        it => it.nota || ''
    ];

    const estacionQueLoVe = (...filas) => {
        const suyas = filas.filter(Boolean).map(it => it.estacion);
        return suyas.includes('asador') ? 'asador' : suyas.includes('cocina') ? 'cocina' : 'barra';
    };

    /** Qué cambió entre lo que era y lo que es. `v` o `n` pueden faltar: se quitó, o es nuevo. */
    function apunteDe(v, n) {
        const nombre = it => {
            const cuantos = esLibre(it) && it.cantidad > 1 ? it.cantidad + ' ' : '';
            return cuantos + nombreDeItem(it) + (carnesDe(it) ? ` (${carnesDe(it)})` : '');
        };
        const apunte = { antes: '', ahora: '', donde: estacionQueLoVe(v, n) };
        if (n && n.uid) apunte.uid = n.uid;

        if (v && n && v.platoId === n.platoId) {
            apunte.plato = nombreDeItem(n);
            const antes = [], despues = [];
            if (v.cantidad !== n.cantidad) { antes.push(String(v.cantidad)); despues.push(String(n.cantidad)); }
            PARTES_DE_UN_PLATO.forEach(parte => {
                const a = parte(v), b = parte(n);
                if (a === b) return;
                if (a) antes.push(a);
                if (b) despues.push(b);
            });
            apunte.antes = antes.join(' · ');
            apunte.ahora = despues.join(' · ');
        } else {
            apunte.antes = v ? nombre(v) : '';
            apunte.ahora = n ? nombre(n) : '';
        }
        ['antes', 'ahora', 'plato'].forEach(k => { if (apunte[k]) apunte[k] = apunte[k].slice(0, k === 'plato' ? 70 : 190); });
        return apunte;
    }

    /** "2 de lenteja · 1 de frejol", o "" si no hay cuenta. */
    const cuentaEnPalabras = m => (m ? clasesMenestra().filter(k => m[k] > 0)
        .map(k => `${m[k]} de ${nombreMenestra(k)}`).join(' · ') : '');

    /**
     * De la tanda como está a la tanda como tiene que quedar.
     *
     * Devuelve null si no cambia nada: abrir una tanda, mirarla y
     * cerrarla no es corregirla. Si cambia:
     *
     *   nivel   lo que hace falta poder: 'todo', 'acompanantes' o 'agregados'
     *   queda   los campos como quedan en este celular
     *   envio   el retoque para la nube
     *
     * Con la tanda en marcha se manda SOLO el campo del acompañante que
     * cambió, nunca la lista de platos: es lo único que la nube acepta ya,
     * y así tampoco se pisa lo que otro celular esté cambiando a la vez.
     *
     * @param filas  las filas tal como están en la nube, con sus huecos,
     *        si se acaban de leer. Si no, las de este celular.
     */
    function prepararCorreccion(c, items, nota, menestra, filas) {
        const viejos = c.items || [];
        const nuevos = normalizarItems(items, viejos);
        ajustarTarrinas(nuevos);

        // Quitar un plato y volver a ponerlo igual es no haberlo tocado
        const suelto = (lista, it) => !lista.some(x => x.uid === it.uid);
        nuevos.filter(n => suelto(viejos, n)).forEach(n => {
            const mismo = viejos.find(v => suelto(nuevos, v) && v.cantidad === n.cantidad &&
                fijoDe(v) === fijoDe(n) && acompananteDe(v) === acompananteDe(n));
            if (mismo) n.uid = mismo.uid;
        });

        let nivel = 'no';
        const pide = n => { if (!alcanza(nivel, n)) nivel = n; };
        const apuntes = [];

        // Lo que está en las dos: qué se le cambió
        nuevos.forEach(n => {
            const v = viejos.find(x => x.uid === n.uid);
            if (!v || (fijoDe(v) === fijoDe(n) && acompananteDe(v) === acompananteDe(n))) return;
            pide(esLibre(n) ? 'agregados' : fijoDe(v) !== fijoDe(n) ? 'todo' : 'acompanantes');
            if (!n.automatico) apuntes.push(apunteDe(v, n));
        });

        // Lo que se fue y lo que entró, de dos en dos: "Chuleta → Pollo Asado"
        [it => !esLibre(it), esLibre].forEach((deEstos, i) => {
            const salen  = viejos.filter(v => deEstos(v) && suelto(nuevos, v));
            const entran = nuevos.filter(n => deEstos(n) && suelto(viejos, n));
            if (salen.length || entran.length) pide(i ? 'agregados' : 'todo');
            const contar = lista => lista.filter(it => !it.automatico);
            const a = contar(salen), b = contar(entran);
            for (let k = 0; k < Math.max(a.length, b.length); k++) apuntes.push(apunteDe(a[k], b[k]));
        });

        const queda = {};
        const poner = (campo, valor) => {
            if (JSON.stringify(valor) !== JSON.stringify(c[campo])) queda[campo] = valor;
        };
        poner('cubiertos', cubiertosDe(nuevos));
        poner('codigo', codigoDe({ ...c, items: nuevos }));

        /* La nota solo va si de verdad se escribió algo distinto. La
           pantalla llama sin nota cuando solo se corrigen platos, y
           rellenarla con la de antes obligaba a pedir un permiso que esa
           corrección no necesitaba. */
        if (nota != null && nota !== (c.nota || '')) {
            queda.nota = nota;
            pide('agregados');
            apuntes.push({ plato: 'Nota', antes: (c.nota || '').slice(0, 190), ahora: nota.slice(0, 190),
                           donde: estacionQueLoVe(...nuevos) });
        }

        /* La cuenta de la menestra de la mesa. Sin pasar se queda la que
           tenía: es lo que hace la pantalla cuando no se volvió a
           preguntar. Si ya no hay platos de la mesa que la lleven se
           borra (null), pero solo si tenía: mandar un null porque sí
           cuenta como cambio y volvería a sonar en la cocina. */
        if (menestra !== undefined) {
            const contados = nuevos.filter(menestraContada);
            const vieja = c.menestra ? limpiarMenestra(c.menestra) : null;
            const nueva = menestra && contados.length ? limpiarMenestra(menestra) : null;
            if (JSON.stringify(vieja) !== JSON.stringify(nueva)) {
                queda.menestra = nueva;
                pide('acompanantes');
                apuntes.push({ plato: 'Menestra de la mesa', antes: cuentaEnPalabras(vieja), ahora: cuentaEnPalabras(nueva),
                               donde: estacionQueLoVe(...(contados.length ? contados : viejos)) });
            }
        }

        if (nivel === 'no') return null;

        queda.items = nuevos;
        if (nivel === 'todo') poner('parrilla', nuevos.some(it => it.estacion === 'asador'));
        queda.editado = ahora();

        const { items: lista, ...campos } = queda;
        const envio = { ...campos, ...(nivel === 'todo' ? { items: lista } : retoqueDeFilas(filas || viejos, lista, DE_ACOMPANAR)) };

        const eid = nuevoId();
        const quien = (Red.uidSesion && Red.uidSesion()) || rol() || '';
        // Las reglas aceptan hasta 80 renglones: nadie corrige 80 platos de golpe
        const cambios = (apuntes.length ? apuntes : [{ antes: '', ahora: 'corregida', donde: 'barra' }]).slice(0, 80);
        queda.edicion   = eid;
        queda.ediciones = { ...c.ediciones, [eid]: { cuando: ahora(), quien, cambios } };

        /* La prueba de la cola va cuando hace falta: pasados los minutos, o
           a punto de pasar, que el envío también tarda. */
        const delante = nivel === 'todo' && graciaRestante(c) < 5 ? delanteDe(c) : null;
        envio.edicion = eid;
        envio['ediciones/' + eid] = {
            cuando: { '.sv': 'timestamp' }, quien, cambios,
            ...(delante ? { delante: Object.fromEntries(delante.map((id, i) => ['abcdefghi'[i], id])) } : {})
        };
        return { nivel, queda, envio };
    }

    const DE_ACOMPANAR = ['sin', 'cambio', 'menestra'];

    /** La nube no guarda lo vacío: una fila vuelve sin su `sin: []`. */
    const igualFila = (a, b) => JSON.stringify(limpiarFila(a)) === JSON.stringify(limpiarFila(b));

    /**
     * El retoque de una tanda en marcha, fila por fila.
     *
     * De los platos, solo los campos que se pueden cambiar. Lo que no se
     * cocina se vuelve a escribir en los sitios que deja libres: van al
     * final, así que ningún plato se mueve.
     *
     * Con cada plato tocado —y con el último, si se tocan las bebidas— va
     * también su identificador, tal cual. No cambia nada: es la forma de
     * decirle a la nube "esto es para la fila de ESTE plato". Si otro
     * celular movió las filas mientras tanto, no coincide y el envío entero
     * se cae, en vez de quitarle el arroz al plato de al lado.
     */
    function retoqueDeFilas(filas, nuevos, campos) {
        const envio = {};
        const vacio = v => v === undefined || v === '' || (Array.isArray(v) && !v.length);
        const libres = nuevos.filter(esLibre);
        const sitios = [];
        let ultimo = -1;

        filas.forEach((v, i) => {
            if (!v || esLibre(v)) { sitios.push(i); return; }
            ultimo = i;
            const n = nuevos.find(x => x.uid === v.uid);
            if (!n) return;
            campos.forEach(campo => {
                if (vacio(v[campo]) && vacio(n[campo])) return;
                if (JSON.stringify(v[campo]) === JSON.stringify(n[campo])) return;
                envio[`items/${i}/${campo}`] = vacio(n[campo]) ? null : n[campo];
                if (v.uid) envio[`items/${i}/uid`] = v.uid;
            });
        });

        let tocadas = false;
        for (let k = 0; k < Math.max(sitios.length, libres.length); k++) {
            const i = k < sitios.length ? sitios[k] : filas.length + (k - sitios.length);
            const v = filas[i], n = libres[k];
            if (n && v && igualFila(n, v)) continue;   // ya está así
            envio[`items/${i}`] = n || null;
            tocadas = true;
        }
        if (tocadas && ultimo >= 0 && filas[ultimo].uid) envio[`items/${ultimo}/uid`] = filas[ultimo].uid;
        return envio;
    }

    /**
     * Guarda la corrección en este celular y la deja en la cola. Es el
     * camino de lo que no tiene que esperar a nadie: una bebida, o una
     * tanda que todavía no ha salido de aquí.
     *
     * Devuelve la tanda, o null si no hay nada que guardar.
     */
    function editarComanda(id, items, nota, menestra) {
        const c = getComandas()[id];
        if (!c || !items || !items.length) return null;

        const p = prepararCorreccion(c, items, nota, menestra);
        if (!p) return c;

        const guardada = anotarYMandar(id, p.queda, p.envio);
        /* Quitar de la tanda justo lo que faltaba por pagar deja la
           cuenta en cero igual que cobrarlo (ver cerrarSiNoDebeNada). */
        if (guardada) cerrarSiNoDebeNada(guardada.sesion);
        return guardada;
    }

    /**
     * Corrige una tanda y ESPERA A QUE LA NUBE DIGA QUE SÍ.
     *
     * Todo lo demás se guarda aquí y se manda cuando se pueda. Un cambio
     * de platos no: si se diera por hecho en esta pantalla y la nube lo
     * rechazara —porque justo salió una tanda y esta pasó al cuarto
     * puesto— el mesero le diría a la mesa que ya está, y el asador
     * seguiría con la chuleta. Sin conexión tampoco se guarda para luego:
     * cuando volviera, la carne ya estaría asada.
     *
     * Si la nube dice que no, se le pregunta cómo está todo AHORA y se
     * vuelve a mirar. Si todavía se puede —salió la primera, y esta sigue
     * de quinta para atrás— se reintenta una vez con la cola nueva. Si ya
     * no, se devuelve por qué.
     *
     * Contesta { ok, cambio, comanda } o { ok: false, motivo }. Con ok en
     * false NO se ha tocado nada.
     *
     * @param faltaMandar  después de esto viene una tanda más de la misma
     *        cuenta, así que no se cierra aunque quede en cero.
     */
    async function corregirComanda(id, items, nota, menestra, faltaMandar) {
        const no = motivo => ({ ok: false, cambio: false, motivo });
        const sinLinea = () => no(/sesión/.test(porQueNoSale())
            ? 'El cambio NO se guardó. ' + porQueNoSale()
            : 'Sin conexión: el cambio NO se guardó. Sigue aquí para volver a intentarlo.');
        const ruta = `servicio/comandas/${id}`;
        let filas;

        for (let intento = 0; ; intento++) {
            const c = getComandas()[id];
            if (!c) return no('Esa tanda ya no existe.');

            const p = items && items.length ? prepararCorreccion(c, items, nota, menestra, filas) : null;
            if (!p) return { ok: true, cambio: false, comanda: c };

            const permiso = permisoDeEdicion(c);
            if (!alcanza(permiso.modo, p.nivel)) return no(porQueYaNo(permiso));

            const listo = comanda => {
                if (comanda && !faltaMandar) cerrarSiNoDebeNada(comanda.sesion);
                return { ok: true, cambio: true, comanda };
            };
            if (!Red.activo || p.nivel === 'agregados' || sinEstrenar(id)) {
                return listo(anotarYMandar(id, p.queda, p.envio));
            }

            // Lo que este celular tenga pendiente de esa tanda entra primero
            if (!(await sacarLoPendiente(id))) return sinLinea();

            const r = await Red.enviar(ruta, p.envio, 'PATCH');
            const rechazada = r.status === 401 || r.status === 403;
            // Sin respuesta no es lo mismo que sin llegar: se pregunta
            if (r.ok || (!rechazada && await yaLlego({ rama: ruta, valor: p.envio, metodo: 'PATCH' }))) {
                // Si la nube ya la trajo de vuelta, lo que hay aquí es lo último
                const ya = getComandas()[id];
                return listo(anotarAqui(id, ya && ya.edicion === p.queda.edicion ? {} : p.queda));
            }
            if (!rechazada) return sinLinea();
            if (intento) return no('La nube no dejó guardar el cambio. ' + (porQueNoSale() || 'Vuelve a intentarlo.'));

            const desde = Date.now();
            const frescas = await Red.leer('servicio/comandas', true);
            if (frescas === undefined) return sinLinea();
            mezclar(K.comandas, frescas, desde);
            filas = frescas && frescas[id] ? enFilas(frescas[id].items) : undefined;
            alCambiar();
        }
    }

    /** Vacía la cola de lo que toque a esa comanda. false si no se pudo. */
    async function sacarLoPendiente(id) {
        for (let i = 0; idsEnCola().has(id); i++) {
            if (i > 120) return false;
            if (vaciando) { await new Promise(r => setTimeout(r, 100)); continue; }
            await vaciarCola();
            if (idsEnCola().has(id)) return false;
        }
        return true;
    }

    /* ---------- La etiqueta "Editado" ----------

       Solo lleva etiqueta lo que se cambió DESPUÉS de los minutos de
       cambio total. Antes, el asador apenas la está viendo llegar, y
       marcarle cada corrección de los primeros segundos le enseñaría a no
       hacer caso de la marca. Todo se apunta igual; lo que se filtra es lo
       que se enseña. */

    /**
     * Las correcciones que esa pantalla tiene que ver, de la más vieja a
     * la más nueva: [{ cuando, cambios: [{ texto, corto, veces, uids }] }].
     * `uids` son los platos cambiados que siguen en la tanda, y `corto` lo
     * mismo sin repetir el nombre del plato, para ponerlo en su renglón.
     * El asador ve lo de sus platos; la cocina, todo menos las bebidas.
     */
    function edicionesDe(c, pantalla) {
        const leToca = x => x && (pantalla === 'asador' ? x.donde === 'asador' : x.donde !== 'barra');

        return Object.values((c && c.ediciones) || {})
            .filter(e => e && typeof e.cuando === 'number' && e.cuando - llegada(c) > VENTANA)
            .sort((a, b) => a.cuando - b.cuando)
            .map(e => {
                // Tres chuletas que pasan a pollo son un renglón, no tres
                const juntos = new Map();
                comoArreglo(e.cambios).filter(leToca).forEach(x => {
                    const corto = textoDeCambio(x);
                    const texto = x.plato ? `${x.plato}: ${corto}` : corto;
                    const ya = juntos.get(texto) || { texto, corto, veces: 0, uids: [] };
                    ya.veces += 1;
                    if (x.uid) ya.uids.push(x.uid);
                    juntos.set(texto, ya);
                });
                return { cuando: e.cuando, cambios: [...juntos.values()] };
            })
            .filter(e => e.cambios.length);
    }

    /** "Chuleta → Pollo Asado", "completo → sin arroz", "se quitó Chuleta". */
    function textoDeCambio(x) {
        return x.antes && x.ahora ? `${x.antes} → ${x.ahora}`
             : x.ahora ? (x.plato ? x.ahora : 'se agregó ' + x.ahora)
             : (x.plato ? 'ya no: ' : 'se quitó ') + x.antes;
    }

    /* ============================================================
       LO QUE VE CADA ESTACIÓN

       El asador solo ve proteínas. La cocina ve todo, porque es la que
       emplata y la que pone los cubiertos. Las bebidas no le llegan a
       ninguna: esas las sirve el mesero directo de la nevera.
       ============================================================ */

    function comandasDe(estacion, estado) {
        return Object.values(getComandas())
            .filter(c => c.estado === (estado || 'nuevo'))
            .map(c => {
                const items = c.items.filter(it =>
                    estacion === 'cocina' ? it.estacion !== 'barra' : it.estacion === estacion);
                return items.length ? { ...c, items } : null;
            })
            .filter(Boolean)
            .sort(porLlegada);   // el que llegó primero va primero: se sirve en orden
    }

    /* ============================================================
       LA CUENTA

       Siempre se divide por lo que comió cada uno, nunca en partes
       iguales. Se tocan los platos de esa persona, se cobra, y lo que
       falta se queda abierto en la mesa.
       ============================================================ */

    /** Junta lo pedido en varias sesiones y le descuenta lo ya pagado. */
    function sumarCuenta(sesionIds) {
        const ids = new Set(sesionIds);
        const lineas = new Map();

        Object.values(getComandas())
            .filter(c => ids.has(c.sesion) && c.estado !== 'anulado')
            .forEach(c => c.items.forEach(it => {
                const clave = it.platoId + '|' + it.precio;
                const l = lineas.get(clave) || { platoId: it.platoId, nombre: it.nombre, precio: it.precio, cantidad: 0, pagada: 0 };
                l.cantidad += it.cantidad;
                lineas.set(clave, l);
            }));

        Object.values(getPagos())
            .filter(p => ids.has(p.sesion))
            .forEach(p => (p.lineas || []).forEach(pl => {
                const clave = pl.platoId + '|' + pl.precio;
                const l = lineas.get(clave);
                if (l) l.pagada += pl.cantidad;
            }));

        const items = [...lineas.values()].map(l => ({ ...l, pendiente: l.cantidad - l.pagada }));
        const total    = items.reduce((s, l) => s + l.cantidad * l.precio, 0);
        const cobrado  = items.reduce((s, l) => s + l.pagada   * l.precio, 0);

        return { items, total, cobrado, saldo: total - cobrado };
    }

    const cuentaDeSesion = sesionId => sumarCuenta([sesionId]);

    /**
     * La cuenta que se cobra. Da igual si es una mesa o un pedido para
     * llevar: es lo mismo, y por eso la pantalla de cobrar es una sola.
     *
     * Si una mesa quedó con dos sesiones abiertas, aquí salen las dos
     * juntas y no hay platos escondidos.
     */
    const cuentaDe = ref => sumarCuenta(sesionesDe(ref).map(s => s.id));

    const cuentaDeMesa = mesa => cuentaDe({ mesa });

    /**
     * ¿Todo esto sigue por cobrar en esa cuenta?
     *
     * Lo que se va a cobrar se marca en una pantalla, y entre que se
     * marcó y se tocó "Efectivo" otro celular pudo cobrar lo mismo. La
     * selección no se entera sola. Aquí se vuelve a mirar, contra lo que
     * este celular sabe en ese instante: cada renglón tiene que existir
     * en la cuenta y no pasarse de lo que le falta.
     */
    function sigueSinCobrar(ref, lineas) {
        const cuenta = cuentaDe(ref);
        return (lineas || []).every(l => {
            const enCuenta = cuenta.items.find(i => i.platoId === l.platoId && i.precio === l.precio);
            return !!enCuenta && l.cantidad > 0 && l.cantidad <= enCuenta.pendiente;
        });
    }

    /**
     * Anota un cobro. Devuelve null, sin anotar nada, si no hay nada que
     * cobrar ahí: la cuenta ya está cerrada, o parte de lo marcado ya se
     * cobró. Quien llama tiene que mirarlo — un cobro que no se anotó no
     * puede decir "cobrado".
     */
    function registrarPago({ mesa, sesion, lineas, forma }) {
        const ref = sesion ? { sesion } : { mesa };

        /* SOLO LAS ABIERTAS. Una mesa ya se pregunta por sus sesiones
           abiertas, pero un pedido para llevar se busca por su
           identificador y aparece igual esté cobrado o no: sin este
           filtro, un segundo toque —o el otro celular, con la cuenta
           todavía en pantalla— le anotaba otro cobro encima. */
        const abiertas = sesionesDe(ref).filter(s => s.abierta);
        if (!abiertas.length) return null;

        if (!lineas || !lineas.length || !sigueSinCobrar(ref, lineas)) return null;

        const monto = lineas.reduce((s, l) => s + l.cantidad * l.precio, 0);
        const pago = {
            // El cobro se anota en la sesión con la que se viene
            // anotando todo lo de esa cuenta, para que quede junto.
            id: nuevoId(), sesion: abiertas[0].id, mesa: abiertas[0].mesa || 0,
            lineas, monto, forma: forma || 'efectivo', cuando: Date.now()
        };

        const todos = getPagos();
        todos[pago.id] = pago;
        write(K.pagos, todos);
        encolar(`servicio/pagos/${pago.id}`, pago);

        // Si ya no queda saldo, la cuenta se libera sola — entera
        if (cuentaDe(ref).saldo <= 0.001) cerrarCuenta(ref);
        else alCambiar();

        return pago;
    }

    /* ============================================================
       FIAR

       Muy poca gente, pero la hay: se lleva el plato y paga después.
       Hasta ahora eso vivía en la cabeza del dueño o en un papel.

       FIAR ES UN COBRO CON OTRA FORMA DE PAGO. La mesa se cierra y
       queda libre —la gente se fue, la mesa está vacía, negarlo sería
       mentirle a la pantalla— y la venta se anota el día que pasó, que
       es cuando salió la comida de la cocina.

       Lo que queda aparte es LA DEUDA, con nombre y con lo que se
       comió. Esa no se borra hasta que paguen, aunque el servicio se
       vacíe cada noche.

       Y se guarda QUIÉN LA AUTORIZÓ. No es desconfianza: es que dentro
       de tres semanas nadie se acuerda, y sin eso la única salida es
       preguntar a todos.
       ============================================================ */

    const getFiados = () => read(K.fiados, {});

    function fiar({ mesa, sesion, lineas, nombre }) {
        const quien = String(nombre || '').trim();
        if (!quien) return null;              // un fiado sin nombre no se puede cobrar

        // Primero se cobra, para que la mesa se libere como con cualquier pago
        const pago = registrarPago({ mesa, sesion, lineas, forma: 'fiado' });
        if (!pago) return null;

        const deuda = {
            id: nuevoId(),
            nombre: quien,
            monto: pago.monto,
            lineas,
            mesa: pago.mesa || 0,
            cuando: Date.now(),
            /* Quién lo autorizó. El correo y no el rol: "mesero" no
               sirve de nada si hay dos. */
            autorizo: (Red.correoSesion && Red.correoSesion()) || rol()
        };

        const todos = getFiados();
        todos[deuda.id] = deuda;
        write(K.fiados, todos);
        encolar(`servicio/fiados/${deuda.id}`, deuda);
        alCambiar();
        return deuda;
    }

    /**
     * El panel trae de la nube lo que solo el gerente puede leer.
     *
     * Estas dos ramas no van en la ronda de `iniciar`: el mesero y la
     * cocina no tienen permiso para leerlas, y pedirlas desde sus
     * pantallas solo serviría para encender la alarma de "no llega
     * nada" por algo que no les toca.
     */
    function cargarDelGerente(fiados, conta, gastos) {
        if (fiados !== undefined) write(K.fiados, fiados || {});
        if (conta  !== undefined) write(K.conta,  conta  || {});
        if (gastos !== undefined) write(K.gastos, gastos || {});
    }

    /**
     * Todo lo que el panel necesita, de una vez.
     *
     * El panel NO abre canal en vivo —no está tomando pedidos, está
     * mirando números— así que se traía solo lo que ese teléfono tuviera
     * guardado. En el del dueño coincide, porque es el mismo donde toma
     * pedidos; abierto en cualquier otro, la contabilidad salía en
     * blanco sin decir por qué.
     *
     * Se PIDE una vez al abrir. Son cinco lecturas cortas y ninguna
     * conexión permanente, que es lo que hay que cuidar.
     */
    async function traerParaElPanel() {
        if (!Red.activo || !Red.haySesion()) return false;

        /* Los cobros no los lee todo el que abre el panel: las reglas los
           dejan para el gerente y el mesero. El asador entra al panel a
           ver el menú, la contabilidad y sus gastos, y ninguna de esas
           tres los usa — pedirlos sería un permiso denegado de adorno. */
        const desde = Date.now();
        const [com, ses, pag, fia, con, gas] = await Promise.all([
            Red.leer('servicio/comandas', true),
            Red.leer('servicio/sesiones', true),
            puedeCobrar() ? Red.leer('servicio/pagos', true) : Promise.resolve(undefined),
            Red.leer('servicio/fiados',   true),
            Red.leer('contabilidad',      true),
            puedeVerGastos() ? Red.leer('gastos', true) : Promise.resolve(undefined)
        ]);

        /* `undefined` es "no se pudo leer" y se deja lo que había;
           `null` es "está vacío" y hay que obedecerlo. */
        if (com !== undefined) mezclar(K.comandas, com, desde);
        if (ses !== undefined) mezclar(K.sesiones, ses, desde);
        if (pag !== undefined) mezclar(K.pagos,    pag, desde);
        if (ses !== undefined) revisarLoApuntado();
        cargarDelGerente(fia, con, gas);

        alCambiar();
        return true;
    }

    /** Pagó lo que debía: la deuda desaparece. La venta ya estaba contada. */
    function pagarFiado(id) {
        const todos = getFiados();
        if (!todos[id]) return false;
        delete todos[id];
        write(K.fiados, todos);
        encolar(`servicio/fiados/${id}`, null);
        alCambiar();
        return true;
    }

    const fiadosPendientes = () =>
        Object.values(getFiados()).sort((a, b) => a.cuando - b.cuando);

    const totalFiado = () =>
        fiadosPendientes().reduce((s, f) => s + (f.monto || 0), 0);

    /* ============================================================
       LOS GASTOS

       Se sale a comprar y se anota de pie, en la calle, con una mano:
       "carnicería, 120". Eso es TODO lo que se pide. La fecha la pone
       el reloj y el nombre no se elige de ninguna lista — se escribe,
       y a la segunda vez ya está aprendido.

       La libreta es de dos manos, el gerente y el asador, y cada gasto
       va FIRMADO con el correo de quien lo anotó: es lo que deja que
       cada uno borre lo suyo sin tocar lo del otro.

       VIVEN EN SU PROPIA RAMA, no dentro de `contabilidad/$dia`. Ahí
       cerrarElDia() reescribe el día ENTERO con un PUT, así que meter
       los gastos dentro sería verlos desaparecer cada noche al cerrar
       el servicio, sin que nadie entendiera por qué.

       Partidos por día, además, se lee solo lo que se mira.
       ============================================================ */

    /** Todo lo anotado: { '2026-08-14': { id: {que, monto, cuando, quien} } } */
    const getGastos = () => read(K.gastos, {});

    /**
     * Anota un gasto.
     *
     * Se guarda AQUÍ primero y se sube después, por la cola de siempre.
     * El mercado y la carnicería son justo donde no hay señal, y un
     * gasto que no se puede anotar sin internet es un gasto que no se
     * anota.
     */
    function anotarGasto(que, monto) {
        const nombre = String(que || '').trim();
        const plata  = Math.round(Number(monto) * 100) / 100;

        /* El tope es el mismo que revisan las reglas de la nube. Si se
           dejara pasar aquí, el gasto se guardaría en el celular, se
           encolaría, la nube lo rechazaría y acabaría en el apartado:
           el gerente lo vería anotado en su pantalla y en ninguna otra.
           Y OJO CON EL REDONDEO: se compara DESPUÉS de redondear,
           porque 9999.999 pasa el tope y se guarda como 10000.
           Un gasto más grande que eso se anota en dos. */
        if (!nombre || !(plata > 0) || plata >= 10000) return null;

        const gasto = {
            id: 'g' + nuevoId(),
            que: nombre.slice(0, 40),
            monto: plata,
            cuando: Date.now(),
            /* QUIÉN LO ANOTÓ. Hoy solo entra el gerente y sobra; cuando
               entre el asador va a hacer falta saber de quién fue cada
               compra. Ponerlo ahora es gratis; ponerlo después es ir a
               arreglar los gastos viejos que no lo tienen. */
            quien: miCorreo() || rol()
        };

        /* Con nube, cada gasto va FIRMADO con el correo de quien lo
           anota: es lo que deja que el asador borre lo suyo y no lo
           del gerente, y las reglas lo exigen. Sin correo, el gasto se
           guardaría aquí y la nube lo rechazaría para siempre. Mejor
           no anotarlo y que se vuelva a entrar. */
        if (Red.activo && !miCorreo()) return null;

        const dia = fechaDe(gasto.cuando);
        const todos = getGastos();
        (todos[dia] || (todos[dia] = {}))[gasto.id] = gasto;

        write(K.gastos, todos);
        encolar(`gastos/${dia}/${gasto.id}`, gasto);
        alCambiar();
        return gasto;
    }

    /** Se equivocó al teclear y puso 1200 en vez de 120. */
    function borrarGasto(dia, id) {
        const todos = getGastos();
        if (!todos[dia] || !todos[dia][id]) return false;
        if (!puedeBorrarGasto(todos[dia][id])) return false;

        delete todos[dia][id];
        if (!Object.keys(todos[dia]).length) delete todos[dia];

        write(K.gastos, todos);
        encolar(`gastos/${dia}/${id}`, null);
        alCambiar();
        return true;
    }

    /**
     * Los días con gasto, del más nuevo al más viejo, ya sumados.
     *
     * @param desde  marca de tiempo; 0 es todo el historial.
     */
    function gastosPorDia(desde) {
        const todos = getGastos();

        return Object.keys(todos)
            .filter(f => !desde || new Date(f + 'T00:00:00').getTime() >= desde)
            .sort().reverse()
            .map(fecha => {
                const lista = Object.values(todos[fecha] || {})
                    .filter(Boolean)
                    .sort((a, b) => b.cuando - a.cuando);
                return {
                    fecha,
                    lista,
                    total: Math.round(lista.reduce((s, g) => s + (g.monto || 0), 0) * 100) / 100
                };
            })
            .filter(d => d.lista.length);
    }

    /**
     * El lunes de la semana en que cae esa fecha.
     *
     * La semana empieza el LUNES, no el domingo. Es como cuenta la
     * gente aquí y como piensa el gerente cuando dice "esta semana":
     * de lunes a domingo, con el fin de semana —que es cuando más se
     * vende y más se compra— junto al final y no partido en dos.
     */
    function lunesDe(fecha) {
        const d = new Date(fecha + 'T00:00:00');
        const dia = d.getDay();                      // 0 domingo, 1 lunes…
        d.setDate(d.getDate() - (dia === 0 ? 6 : dia - 1));
        return fechaDe(d.getTime());
    }

    /**
     * Lo mismo que gastosPorDia, pero con los días metidos en su semana.
     *
     * Se arma ENCIMA de gastosPorDia y no aparte: así el orden, el
     * filtro del periodo y el redondeo son una sola verdad, y una
     * semana no puede sumar distinto que los días que la componen.
     */
    function gastosPorSemana(desde) {
        const semanas = {};

        gastosPorDia(desde).forEach(d => {
            const lunes = lunesDe(d.fecha);
            const s = semanas[lunes] || (semanas[lunes] = { semana: lunes, dias: [], total: 0 });
            s.dias.push(d);
            s.total = Math.round((s.total + d.total) * 100) / 100;
        });

        // Los días ya vienen del más nuevo al más viejo; las semanas igual
        return Object.values(semanas).sort((a, b) => (a.semana < b.semana ? 1 : -1));
    }

    /**
     * Los nombres que ya usó, para tocarlos en vez de teclearlos.
     *
     * No hay lista que mantener en ninguna parte: los nombres SON el
     * historial. Manda el que más se repite, y entre dos que se repiten
     * igual, el más reciente — que es como funciona una compra: el pan
     * de todos los días arriba, la vez que compró una olla abajo.
     *
     * Si borra todo, los botones desaparecen. Es lo honesto: no puede
     * quedar ofreciéndole un nombre del que ya no hay ni rastro.
     */
    function nombresDeGastos(cuantos) {
        const vistos = {};

        Object.values(getGastos()).forEach(dia =>
            Object.values(dia || {}).filter(Boolean).forEach(g => {
                const escrito = String(g.que || '').trim();
                const clave = escrito.toLowerCase();
                if (!clave) return;

                const v = vistos[clave] ||
                          (vistos[clave] = { veces: 0, ultima: 0, grafias: {} });
                v.veces++;
                if (g.cuando > v.ultima) v.ultima = g.cuando;

                /* "Carnicería" y "carnicería" son el mismo sitio, pero hay
                   que enseñar UNA. Gana la que más veces escribió, no la
                   última: un resbalón con la mayúscula no debe cambiarle
                   el botón que lleva un mes viendo igual. */
                const gr = v.grafias;
                gr[escrito] = (gr[escrito] || 0) + 1;
                if (!v.nombre || gr[escrito] > gr[v.nombre]) v.nombre = escrito;
            }));

        return Object.values(vistos)
            .sort((a, b) => b.veces - a.veces || b.ultima - a.ultima)
            .slice(0, cuantos || 8)
            .map(v => v.nombre);
    }

    /* ============================================================
       LA CONTABILIDAD NO SE BORRA

       Los pedidos son pesados y temporales; la cuenta es diminuta y
       para siempre. Son dos cosas distintas y hasta ahora vivían en la
       misma caja.

           una mesa completa, con notas y horas ...... 1 200 bytes
           lo que aporta a la contabilidad ..........     ~30 bytes

       Un día entero resumido pesa unos 2 KB. Diez años son 7 MB.

       LA REGLA QUE LO HACE CORRECTO: una comanda está VIVA o está
       CONTADA, nunca las dos cosas. Vaciar el servicio es el momento
       exacto en que pasa de una a otra, así que no se puede contar dos
       veces ni aunque se vacíe tres veces en un día.
       ============================================================ */

    const fechaDe = ts => {
        const d = new Date(ts || Date.now());
        return d.getFullYear() + '-' +
               String(d.getMonth() + 1).padStart(2, '0') + '-' +
               String(d.getDate()).padStart(2, '0');
    };

    const getContabilidad = () => read(K.conta, {});

    /**
     * ¿Esta comanda YA ESTÁ en la cuenta de su día?
     *
     * La regla de toda la contabilidad es que una comanda está VIVA o
     * está CONTADA, nunca las dos cosas. Hasta ahora eso era solo un
     * comentario: lo único que lo sostenía era que al cerrar el día se
     * borraban las comandas. Si ese borrado fallaba una sola vez —y
     * fallaba, porque la nube decía que no a una de las ramas— las
     * mismas comandas seguían vivas Y contadas, y el panel las sumaba
     * dos veces. Volver a cerrar las sumaba una tercera.
     *
     * Ahora se comprueba de verdad: cada día guarda CUÁLES comandas
     * entraron en su cuenta, una por una.
     *
     * Se probó primero con la hora del cierre —lo anterior a esa hora se
     * daba por contado— y no sirve. Una comanda que se anota sin señal y
     * llega a la nube después del cierre se hizo ANTES y no la contó
     * nadie: por la hora se daba por contada y esa venta desaparecía de
     * los libros sin hacer ruido. Perder una venta es tan malo como
     * contarla dos veces.
     */
    function yaEstaContada(c, guardada) {
        if (!c || !c.creado) return false;
        const dia = (guardada || getContabilidad())[fechaDe(c.creado)];
        if (!dia) return false;

        // Se apunta CUÁL se contó, no a qué hora: la hora no alcanza
        if (dia.contadas) return !!dia.contadas[c.id];

        /* Los días que se cerraron antes de que se apuntaran los
           identificadores no tienen más rastro que la hora del cierre.
           Es menos fino —una comanda que llegara tarde y justo en ese
           mismo milisegundo se daría por contada— pero es lo único que
           hay de ellos, y sirve para dejar de inflar lo ya guardado. */
        return !!(dia.cerrado && c.creado <= dia.cerrado);
    }

    /* Los identificadores solo hacen falta mientras la comanda pueda
       seguir viva en algún celular. limpiarViejo() barre a los dos días,
       así que a los tres ya no queda ninguna. Guardarlos para siempre
       engordaría por gusto una cuenta que tiene que durar años. */
    const DIAS_CON_IDS = 3;

    function podarContadas(guardada) {
        const corte = fechaDe(Date.now() - DIAS_CON_IDS * 24 * 3600 * 1000);
        return Object.keys(guardada)
            .filter(f => f < corte && guardada[f] && guardada[f].contadas)
            .map(f => { delete guardada[f].contadas; return f; });
    }

    /** Lo que aporta un montón de comandas, repartido por día. */
    function resumirPorDia(comandas) {
        const dias = {};

        Object.values(comandas || {}).forEach(c => {
            if (!c || c.estado === 'anulado') return;
            const dia = fechaDe(c.creado);
            const d = dias[dia] || (dias[dia] = {
                platos: {}, proteinas: {}, sesiones: {}, ids: {}, total: 0
            });

            // Cuáles entraron, para que no puedan entrar dos veces
            if (c.id) d.ids[c.id] = 1;

            (c.items || []).forEach(it => {
                d.total += (it.precio || 0) * (it.cantidad || 0);

                /* Al resumen solo entra lo que se cocina. Las bebidas y
                   las porciones de guarnición se cuentan en el dinero,
                   no en los platos: meter cuarenta colas en la tabla
                   esconde justo lo que se quiere mirar. */
                const cat = categoriaDe(it.platoId);
                if (it.automatico || !cat || ['bebidas', 'porciones', 'extras'].includes(cat.id)) return;

                const p = d.platos[it.platoId] || (d.platos[it.platoId] = { c: 0, i: 0 });
                p.c += it.cantidad;
                p.i += (it.precio || 0) * it.cantidad;

                const consumo = consumoDe(it);
                Object.keys(consumo).forEach(prod => {
                    d.proteinas[prod] = (d.proteinas[prod] || 0) + consumo[prod];
                });
            });

            if (c.sesion) d.sesiones[c.sesion] = 1;
        });

        // Las mesas se cuentan al final: una mesa con tres tandas es una
        Object.keys(dias).forEach(k => {
            dias[k].mesas = Object.keys(dias[k].sesiones).length;
            delete dias[k].sesiones;
        });
        return dias;
    }

    /** Suma lo nuevo a lo que ya había guardado de ese día. */
    function sumarAlDia(guardado, nuevo) {
        const d = guardado || { platos: {}, proteinas: {}, mesas: 0, total: 0 };
        d.platos = d.platos || {};
        d.proteinas = d.proteinas || {};

        Object.keys(nuevo.platos).forEach(id => {
            const p = d.platos[id] || (d.platos[id] = { c: 0, i: 0 });
            p.c += nuevo.platos[id].c;
            p.i = Math.round((p.i + nuevo.platos[id].i) * 100) / 100;
        });
        Object.keys(nuevo.proteinas).forEach(k => {
            d.proteinas[k] = (d.proteinas[k] || 0) + nuevo.proteinas[k];
        });
        d.mesas = (d.mesas || 0) + (nuevo.mesas || 0);
        d.total = Math.round(((d.total || 0) + nuevo.total) * 100) / 100;

        /* Y quiénes entraron. Es lo que hace que cerrar dos veces sobre
           las mismas comandas sea imposible, y no solo improbable. */
        d.contadas = d.contadas || {};
        Object.keys(nuevo.ids || {}).forEach(id => { d.contadas[id] = 1; });

        d.cerrado = Date.now();
        return d;
    }

    /**
     * Quitar platos de un día ya cerrado.
     *
     * "Sellado" no puede querer decir "mal para siempre". Una venta de
     * prueba, un plato apuntado dos veces, una devolución del día
     * anterior: si no hay forma de corregirlo, el gerente deja de
     * creerle a la cuenta — y una cuenta en la que no se cree no sirve
     * para nada.
     *
     * PERO NO ES UN BORRÓN: se resta y SE ANOTA que se restó, con el
     * motivo y la hora. El resumen sigue siendo permanente; lo que se
     * permite es dejar constancia de una corrección, no reescribir la
     * historia sin dejar huella.
     *
     * Las proteínas se restan con la misma regla del resto del sistema.
     * En un mixto no se puede: el resumen no guarda qué carnes se
     * escogieron, así que el plato se quita y las proteínas se quedan.
     * Es poco, es raro, y mentir sería peor.
     */
    async function corregirDia(fecha, platoId, cuantos, motivo) {
        const n = Math.max(1, Math.floor(Number(cuantos) || 1));
        const guardada = getContabilidad();

        let dia = guardada[fecha];
        if (Red.activo && Red.haySesion()) {
            const enNube = await Red.leer(`contabilidad/${fecha}`, true);
            if (enNube === undefined) return { ok: false, motivo: 'No se pudo leer la contabilidad.' };
            if (enNube) dia = enNube;
        }
        if (!dia || !dia.platos || !dia.platos[platoId]) {
            return { ok: false, motivo: 'Ese plato no está en la cuenta de ese día.' };
        }

        const p = dia.platos[platoId];
        if (n > p.c) return { ok: false, motivo: `Ese día solo hay ${p.c}. No se puede quitar ${n}.` };

        const precio = p.c ? p.i / p.c : 0;
        const resta  = Math.round(precio * n * 100) / 100;

        p.c -= n;
        p.i = Math.round((p.i - resta) * 100) / 100;
        if (p.c <= 0) delete dia.platos[platoId];

        dia.total = Math.round(((dia.total || 0) - resta) * 100) / 100;

        const consumo = consumoDe({ platoId, cantidad: n });
        Object.keys(consumo).forEach(prod => {
            dia.proteinas = dia.proteinas || {};
            dia.proteinas[prod] = Math.max(0, (dia.proteinas[prod] || 0) - consumo[prod]);
            if (!dia.proteinas[prod]) delete dia.proteinas[prod];
        });

        // La huella de la corrección: sin esto sería reescribir la historia
        dia.correcciones = (dia.correcciones || []).concat({
            cuando: Date.now(),
            plato: platoId,
            cuantos: n,
            monto: resta,
            motivo: String(motivo || '').slice(0, 120),
            quien: (Red.correoSesion && Red.correoSesion()) || ''
        });

        guardada[fecha] = dia;
        write(K.conta, guardada);

        if (Red.activo && Red.haySesion()) {
            const salio = await Red.guardar(`contabilidad/${fecha}`, dia);
            if (!salio) return { ok: false, motivo: 'Se corrigió aquí, pero la nube no lo aceptó.' };
        }
        return { ok: true, motivo: '' };
    }

    /**
     * Apunta lo que hubo ANTES de borrarlo.
     *
     * Se leen las comandas de la NUBE y no de este celular: el que vacía
     * puede ser un teléfono que no tomó ni un pedido, y contar solo lo
     * que él vio dejaría fuera media noche.
     */
    async function cerrarElDia() {
        let comandas = getComandas();

        if (Red.activo && Red.haySesion()) {
            const frescas = await Red.leer('servicio/comandas', true);
            /* undefined es "no se pudo leer": ahí NO se sigue. Cerrar el
               día con lo que este celular tenga a mano sería inventarse
               la contabilidad. */
            if (frescas === undefined) return false;
            comandas = frescas || {};
        }

        /* PRIMERO SE MIRA QUÉ HAY YA CONTADO, y se mira en la nube, que
           es la que manda. Antes se resumía todo y se sumaba encima: si
           estas mismas comandas ya se habían contado —porque el borrado
           de la noche anterior no llegó a salir— el día entero se sumaba
           por segunda vez, y por tercera al insistir con el botón. */
        const guardada = getContabilidad();
        const fechas = [...new Set(Object.values(comandas)
            .filter(c => c && c.estado !== 'anulado' && c.creado)
            .map(c => fechaDe(c.creado)))];

        if (Red.activo && Red.haySesion()) {
            for (const f of fechas) {
                const enNube = await Red.leer(`contabilidad/${f}`, true);
                if (enNube === undefined) return false;   // no se pudo mirar: no se apunta a ciegas
                if (enNube) guardada[f] = enNube;
            }
        }

        // Y solo entra lo que todavía NO está en la cuenta de su día
        const pendientes = {};
        Object.keys(comandas).forEach(k => {
            if (!yaEstaContada(comandas[k], guardada)) pendientes[k] = comandas[k];
        });

        const dias = resumirPorDia(pendientes);
        if (!Object.keys(dias).length) return true;      // no había nada nuevo que contar

        const salidas = [];
        for (const dia of Object.keys(dias)) {
            const nuevo = sumarAlDia(guardada[dia], dias[dia]);
            guardada[dia] = nuevo;
            if (Red.activo && Red.haySesion()) {
                salidas.push(Red.guardar(`contabilidad/${dia}`, nuevo));
            }
        }

        /* SI NO SALIÓ, NO SE MARCA AQUÍ TAMPOCO. Guardar la cuenta en
           este celular cuando la nube no la aceptó dejaba el día por
           contado sin estarlo: al reintentar se saltaba solo y esa noche
           no aparecía en la contabilidad de nadie. */
        const hechas = await Promise.all(salidas);
        if (salidas.length && !hechas.every(Boolean)) return false;

        // Housekeeping: los identificadores viejos ya no protegen de nada
        const podados = podarContadas(guardada);
        write(K.conta, guardada);
        if (podados.length && Red.activo && Red.haySesion()) {
            await Promise.all(podados.map(f => Red.guardar(`contabilidad/${f}`, guardada[f])));
        }
        return true;
    }

    /* ============================================================
       PEDIDOS QUE MANDA EL COMENSAL DESDE SU CELULAR

       No entran directo a la cocina. Caen en una bandeja y el mesero
       los confirma de un toque. Son dos razones:

       1. El celular del comensal no tiene cuenta del local. Si pudiera
          escribir en las comandas, cualquiera que abra el menú podría
          meterle 20 platos falsos a la parrilla.
       2. Es lo que ya pasa hoy: el comensal levanta la mano, el mesero
          se acerca y confirma. Solo que ahora no hay que escribirlo.
       ============================================================ */

    /** Lo manda el comensal. Va sin sesión porque no tiene cuenta. */
    /* ------------------------------------------------------------
       LA FRANJA EN QUE SE PUEDE PEDIR

       Se mide con el huso del LOCAL y no con el del celular: un
       comensal con el teléfono en otra hora vería el botón encendido
       cuando el local está cerrado, y al enviar le rebotaría la nube
       sin entender por qué.

       Esto es la cortesía. El candado son las reglas de Firebase, que
       miran la hora del servidor.
       ------------------------------------------------------------ */

    const enMinutos = hhmm => {
        const p = String(hhmm || '').split(':');
        return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0);
    };

    /** Minutos transcurridos del día, en la hora del local. */
    function minutosDelLocal(cuando) {
        const cfg = Store.getConfig();
        const huso = typeof cfg.husoLocal === 'number' ? cfg.husoLocal : 0;
        const d = new Date((cuando || Date.now()) + huso * 3600000);
        return d.getUTCHours() * 60 + d.getUTCMinutes();
    }

    /**
     * ¿Se puede pedir ahora? Devuelve también el horario, para poder
     * decirlo: "de 6:00 pm a 10:30 pm" es una respuesta; "no se puede",
     * no lo es.
     */
    function horaDePedir(cuando) {
        const cfg = Store.getConfig();
        const desde = enMinutos(cfg.pedirDesde);
        const hasta = enMinutos(cfg.pedirHasta);

        // Sin horario puesto, se pide siempre: es como funcionaba antes
        if (!desde && !hasta) return { ok: true, desde: cfg.pedirDesde, hasta: cfg.pedirHasta };

        const ahora = minutosDelLocal(cuando);
        return { ok: ahora >= desde && ahora <= hasta,
                 desde: cfg.pedirDesde, hasta: cfg.pedirHasta };
    }

    /**
     * El pedido del comensal, con su cerrojo de mesa.
     *
     * LAS DOS COSAS VAN JUNTAS O NO VA NINGUNA. El pedido cae en la
     * bandeja y, a la vez, se echa el cerrojo de esa mesa. Las reglas
     * solo dejan crear el cerrojo si no hay otro puesto, así que una
     * mesa no puede tener dos pedidos esperando: el segundo rebota, y
     * rebota en el servidor — no en la pantalla, que se salta abriendo
     * la consola.
     *
     * Devuelve POR QUÉ no salió, que es lo que decide qué se le dice al
     * comensal: no es lo mismo "ya pediste, espera al mesero" que "no
     * hay internet".
     */
    async function enviarEntrante({ mesa, items, nota }) {
        const entrante = {
            id: nuevoId(),
            mesa: mesa || 0,
            items: (items || []).map(it => ({
                platoId: it.platoId || it.id,
                nombre: it.nombre,
                precio: it.precio,
                cantidad: it.cantidad
            })),
            nota: nota || '',
            creado: Date.now()
        };

        // Sin nube todo vive en este celular: el comensal le enseña la
        // pantalla al mesero, que es como funcionaba antes de todo esto.
        if (!Red.activo || !Red.todoONada) return { ok: true, motivo: 'sin-nube', entrante };

        /* LA HORA DEL CERROJO LA PONE EL SERVIDOR, no este celular.

           De esa hora depende cuándo caduca, así que si la pusiera el
           comensal bastaría con mandarla media hora atrasada para que el
           cerrojo naciera vencido y no frenara nada. `.sv` es la marca de
           tiempo de Firebase; la regla exige que sea exactamente esa, así
           que no hay número que valga inventarse.

           El `creado` del pedido sí va de aquí, y no pasa nada: no es lo
           que cierra ninguna puerta, y al aceptarlo el mesero la comanda
           nace con su propia hora. */
        const r = await Red.todoONada({
            [`servicio/entrantes/${entrante.id}`]: entrante,
            [`servicio/pidiendo/${entrante.mesa}`]: { cuando: { '.sv': 'timestamp' } }
        });

        if (r && r.ok) return { ok: true, motivo: '', entrante };

        /* Un 401 aquí no es un fallo de red: es la nube diciendo que no.
           O la mesa ya tiene un pedido esperando, o es fuera de hora —
           y lo segundo ya se miró antes de llegar hasta aquí. */
        const negado = r && (r.status === 401 || r.status === 403);
        return { ok: false, motivo: negado ? 'ya-pidio' : 'no-salio', entrante };
    }

    /** Suelta el cerrojo de esa mesa: ya puede volver a pedir. */
    function soltarCerrojo(mesa) {
        if (!Red.activo) return;
        encolar(`servicio/pidiendo/${mesa || 0}`, null);
    }

    /* ============================================================
       EL PEDIDO DEL COMENSAL CON SU CÓDIGO QR

       La bandeja tenía un agujero que no se cierra con la bandeja:
       cualquiera que hubiera guardado la dirección del menú podía mandar
       pedidos desde su casa, y escoger la mesa que quisiera. No llegaban
       a la cocina sin que el mesero los confirmara, pero llenaban su
       pantalla y uno falso se confirmaba sin darse cuenta.

       AHORA EL PEDIDO NO LE LLEGA SOLO A NADIE. Se guarda bajo un código
       al azar —128 bits, imposible de adivinar— y el comensal lo enseña
       como QR. El mesero lo escanea en la mesa, delante de quien pidió,
       y solo ahí lo ve. Quien pida desde su casa no tiene a quién
       enseñárselo, y su pedido se queda en una rama que no mira nadie.

       LA MESA LA PONE EL MESERO, que está parado delante de ella. Lo que
       mande el celular del comensal es una sugerencia: cambiar el número
       en la dirección no le sirve a nadie.

       Lo que de verdad lo impide son las reglas de Firebase, que miran
       en el servidor:
         · que el código caduque a la media hora,
         · que solo el mesero, el asador o el gerente lo acepten,
         · que se acepte o rechace UNA vez y quede usado,
         · que se pida dentro del horario.
       ============================================================ */

    const VIDA_QR = 30 * 60 * 1000;
    const VIDA_DOMICILIO = 3 * 3600 * 1000;
    const FORMA_CODIGO = /^[A-Za-z0-9_-]{22,40}$/;

    /** Un código que no se puede adivinar: 128 bits del azar del navegador. */
    function codigoSeguro(bytes) {
        const b = new Uint8Array(bytes || 16);
        crypto.getRandomValues(b);
        let s = '';
        b.forEach(x => { s += String.fromCharCode(x); });
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    const HORA_DEL_SERVIDOR = { '.sv': 'timestamp' };

    /**
     * Lo que se guarda de cada plato: el plato, cuántos, y lo que el
     * comensal eligió de él. Con las medidas que piden las reglas: si
     * algo se pasa, la nube rechaza el pedido entero, así que se recorta
     * aquí. Lo que significa cada cosa lo vuelve a mirar el mesero al
     * aceptarlo (ver eleccionValida): de aquí no sale nada sin revisar.
     */
    const texto = (v, max) => sinEtiquetas(v).slice(0, max);

    /* Las reglas no dejan pasar < ni > en lo que escribe un comensal: son
       los dos signos con los que se cuela código en una página. Aquí se
       cambian por unos parecidos, para que un "gracias <3" llegue igual
       en vez de tumbar el pedido entero. */
    const sinEtiquetas = v => String(v == null ? '' : v).replace(/</g, '‹').replace(/>/g, '›');

    /* Un enlace de Google Maps, y de nadie más. El cliente de domicilio
       pega el suyo y al mesero le sale un botón "Abrir en Google Maps":
       con cualquier dirección ahí, ese botón llevaría a donde quisiera un
       desconocido —a una copia de la pantalla de entrar, por ejemplo—.
       La misma lista está en las reglas de Firebase. */
    const MAPS_GOOGLE = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.(com|[a-z][a-z]|com?\.[a-z][a-z])|(www\.)?google\.(com|[a-z][a-z]|com?\.[a-z][a-z])\/maps)[\/?][^<>" ]*$/;
    const esMapsDeGoogle = url => MAPS_GOOGLE.test(String(url || ''));
    const platosDelComensal = items => (items || []).slice(0, 60).map(it => {
        const plato = {
            platoId: texto(it.platoId || it.id, 39),
            nombre: texto(it.nombre, 79),
            precio: Math.max(0, Math.min(999, Number(it.precio) || 0)),
            cantidad: Math.max(1, Math.min(50, Math.floor(Number(it.cantidad) || 1)))
        };
        const sin = comoArreglo(it.sin).filter(g => typeof g === 'string' && g).slice(0, 6).map(g => texto(g, 19));
        if (sin.length) plato.sin = sin;
        if (it.cambio)  plato.cambio  = texto(it.cambio, 19);
        if (it.termino) plato.termino = texto(it.termino, 29);
        const eleg = comoArreglo(it.elegidas).filter(e => typeof e === 'string' && e).slice(0, 6).map(e => texto(e, 39));
        if (eleg.length) plato.elegidas = eleg;
        if (it.menestra) plato.menestra = texto(it.menestra, 19);
        if (it.llevar === true) plato.llevar = true;
        return plato;
    });

    /** Firebase devuelve las listas como objeto en cuanto les falta algo. */
    const comoLista = x => Array.isArray(x) ? x.filter(Boolean) : Object.values(x || {}).filter(Boolean);

    /**
     * El comensal manda su pedido. Devuelve el código para pintar el QR.
     *
     * Si la respuesta se pierde se puede volver a llamar con el MISMO
     * código: las reglas solo dejan crearlo una vez, y si ya está allá
     * es que el primer intento sí llegó.
     */
    /*
     * PEDIR MÁS DESDE EL MISMO CELULAR, SIN VOLVER A ESCANEAR.
     *
     * El mesero ya escaneó una vez, parado delante de esa mesa. Con el
     * primer pedido, el celular del comensal guardó una LLAVE propia
     * (`llave`): 128 bits al azar que se apuntan en `pases/<llave>` junto
     * al código del pedido, en la misma escritura. Cuando el mesero acepta
     * ese pedido, la llave sirve de pase: lo que se pida después le aparece
     * solo en la comanda, ya con su mesa, y el mesero lo acepta de un
     * toque. Sigue sin llegar a la cocina hasta que alguien del local lo
     * acepta, el precio lo sigue poniendo la carta, y lo que se acabó se
     * sigue recortando: lo único que se ahorra es la caminata a escanear.
     *
     * LA LLAVE NO ES EL CÓDIGO DEL QR, a propósito. El QR se enseña en la
     * pantalla y lo puede escanear cualquiera que esté cerca; si sirviera
     * de pase, el de la mesa de al lado podría pedir y llamar a nombre de
     * otra mesa. La llave no sale nunca en pantalla: vive en ese celular.
     *
     * Las reglas cumplen lo demás en el servidor:
     *   · la llave solo se crea junto con un pedido nuevo, sin pase: nadie
     *     la cuelga de un pedido ajeno;
     *   · el pedido de su llave tiene que estar aceptado, ser de las
     *     últimas seis horas y su cuenta seguir abierta: cobrada la mesa,
     *     ese celular ya no pide —ni desde la casa—;
     *   · un pedido esperando por celular a la vez, y siempre con su aviso
     *     al mesero: no se le puede llenar la pantalla;
     *   · y la hora de pedir, la misma de siempre.
     *
     * `reemplaza` es el código de un pedido que todavía espera y que el
     * comensal quiere cambiar: se cancela EN LA MISMA ESCRITURA en que
     * nace el nuevo. O las dos cosas o ninguna, así el mesero nunca tiene
     * delante dos versiones del mismo pedido.
     *
     * `motivo` cuando no sale: 'negado' (fuera de hora), 'pase-vencido'
     * (la cuenta se cerró o pasó demasiado), 'espera' (ya hay uno de este
     * celular esperando), 'no-salio' (la red). Y del que se quería cambiar:
     * 'ya-aceptado', 'ya-rechazado', o 'ya-no-esta' (se vació el servicio).
     */
    /*
     * EL CUPO: cuántos pedidos sin pase caben en diez minutos.
     *
     * Quien pide por primera vez no tiene cuenta ni pase, así que la nube
     * no puede distinguir a un cliente de un robot. Lo que sí puede es no
     * dejar entrar más de la cuenta: hay cien puestos (`cupos/0` a
     * `cupos/99`), cada pedido nuevo ocupa uno y el puesto se libera a los
     * diez minutos. Una noche llena no pasa de treinta; un robot que mande
     * miles se queda en cien, y no llena la base de datos ni la apaga.
     *
     * El que ya está en su mesa y pide más va con su pase y no gasta cupo:
     * a ese no lo deja fuera nadie.
     *
     * El puesto se escoge al azar. Si justo está ocupado se prueba otro.
     * El intento sin cupo es para las reglas de antes, que no lo conocen:
     * así da igual qué se publique primero, la página o las reglas.
     */
    async function mandarConCupo(rutas, codigo, llave, reemplaza) {
        const intento = conCupo => {
            if (!conCupo) return Red.todoONada(rutas);
            const n = String(Math.floor(Math.random() * 100));
            const puesto = { codigo, cuando: HORA_DEL_SERVIDOR };
            if (llave) puesto.llave = llave;
            return Red.todoONada(Object.assign({}, rutas, {
                ['pedidosqr/' + codigo]: Object.assign({}, rutas['pedidosqr/' + codigo], { cupo: n }),
                ['cupos/' + n]: puesto
            }));
        };

        const dijoQueNo = x => x && (x.status === 401 || x.status === 403);
        let r = await intento(true);
        if (!dijoQueNo(r) || !horaDePedir().ok) return r;
        /* Cambiando un pedido que ya no espera, lo que rebota es eso y no
           el puesto: insistir no arregla nada. */
        if (reemplaza && (await Red.leer(`pedidosqr/${reemplaza}/estado`, false)) !== 'pendiente') return r;
        for (const conCupo of [false, true, true, true]) {
            r = await intento(conCupo);
            if (!dijoQueNo(r)) return r;
        }
        return r;
    }

    async function crearPedidoQR({ tipo, mesa, nombre, items, nota, codigo, pase, reemplaza, llave }) {
        const c = codigo || codigoSeguro(16);
        const llevar = tipo === 'llevar';

        const pedido = {
            tipo: llevar ? 'llevar' : 'mesa',
            mesa: llevar ? 0 : Math.max(0, Math.min(99, Number(mesa) || 0)),
            items: platosDelComensal(items),
            nota: texto(nota, 299),
            creado: HORA_DEL_SERVIDOR,
            estado: 'pendiente'
        };
        if (llevar) pedido.nombre = texto(String(nombre || '').trim(), 39);
        const conPase = FORMA_CODIGO.test(String(pase || ''));
        if (conPase) pedido.pase = pase;

        if (!Red.activo || !Red.todoONada) return { ok: false, motivo: 'sin-nube', codigo: c };

        const rutas = { ['pedidosqr/' + c]: pedido };
        if (conPase) rutas[`servicio/clientes/${pase}/pedido`] = { codigo: c, cuando: HORA_DEL_SERVIDOR };
        // El primer pedido deja apuntada la llave de este celular (ver arriba)
        const conLlave = !conPase && FORMA_CODIGO.test(String(llave || '')) && llave !== c;
        if (conLlave) rutas['pases/' + llave] = { codigo: c };
        const cambia = FORMA_CODIGO.test(String(reemplaza || '')) && reemplaza !== c;
        if (cambia) rutas[`pedidosqr/${reemplaza}/estado`] = 'cancelado';

        const r = conPase ? await Red.todoONada(rutas) : await mandarConCupo(rutas, c, conLlave ? llave : '', cambia ? reemplaza : '');
        if (r && r.ok) return { ok: true, codigo: c, llave: conLlave ? llave : '' };

        // ¿Llegó el intento anterior y lo que se perdió fue la respuesta?
        const ya = await Red.leer('pedidosqr/' + c, false);
        if (ya && ya.estado) return { ok: true, codigo: c, llave: conLlave ? llave : '' };

        if (!(r && (r.status === 401 || r.status === 403))) return { ok: false, codigo: c, motivo: 'no-salio' };

        /* La nube dijo que no. Se mira por qué, para decirlo en cristiano:
           no es lo mismo "ya cerramos" que "tu mesa ya pagó". */
        if (!horaDePedir().ok) return { ok: false, codigo: c, motivo: 'negado' };
        if (cambia) {
            /* Si el viejo ya no espera, lo que rebotó es quererlo cambiar,
               no el pedido. Sin decir cuál de las tres cosas pasó, el
               celular se quedaba insistiendo con un pedido que ya no
               existe, y no podía pedir nunca más. */
            const viejo = await Red.leer('pedidosqr/' + reemplaza, false);
            if (viejo === undefined) return { ok: false, codigo: c, motivo: 'no-salio' };
            if (!viejo || viejo.estado === 'cancelado') return { ok: false, codigo: c, motivo: 'ya-no-esta' };
            if (viejo.estado === 'aceptado')  return { ok: false, codigo: c, motivo: 'ya-aceptado' };
            if (viejo.estado === 'rechazado') return { ok: false, codigo: c, motivo: 'ya-rechazado' };
        }
        if (conPase) {
            const mio = await Red.leer('servicio/clientes/' + pase, false);
            const espera = mio && mio.pedido && mio.pedido.codigo && mio.pedido.codigo !== reemplaza
                ? await Red.leer('pedidosqr/' + mio.pedido.codigo + '/estado', false) : null;
            if (espera === 'pendiente') return { ok: false, codigo: c, motivo: 'espera' };
            return { ok: false, codigo: c, motivo: 'pase-vencido' };
        }
        /* Dentro de la hora y sin pase de por medio, la nube no tendría
           por qué decir que no: o las reglas nuevas no se publicaron, o
           algo del pedido no cabe. Decirle "fuera de horario" sería
           mentirle; se le dice la verdad, que llame al mesero. */
        return { ok: false, codigo: c, motivo: 'rechazado-nube' };
    }

    /**
     * En qué va. `undefined` si no se pudo preguntar, para no decirle al
     * comensal nada que no se sabe.
     *
     * `enviado` es a qué hora lo mandó ESTE celular, con su propio reloj.
     * El del comensal no está puesto en hora con la nube: con uno
     * adelantado media hora, todo lo que mandaba salía "vencido" al
     * momento y no podía pedir.
     */
    function estadoDe(p, vida, enviado) {
        if (!p) return 'no-existe';
        if (p.estado === 'aceptado' || p.estado === 'rechazado' || p.estado === 'cancelado') return p.estado;
        const lleva = enviado ? Date.now() - enviado : typeof p.creado === 'number' ? ahora() - p.creado : 0;
        return lleva > vida ? 'vencido' : 'pendiente';
    }

    async function estadoPedidoQR(codigo) {
        if (!FORMA_CODIGO.test(String(codigo || ''))) return 'no-existe';
        const p = await Red.leer('pedidosqr/' + codigo, false);
        return p === undefined ? undefined : estadoDe(p, VIDA_QR);
    }

    /**
     * Lo que el comensal necesita saber de su pedido: en qué va y, si se
     * aceptó, en qué mesa quedó, cuánto se cobra y lo que no salió. Con
     * eso se le dice la verdad: "no había costilla, el resto va a la
     * cocina", y no un "aceptado" a secas cuando faltó algo.
     */
    async function leerPedidoQR(codigo, enviado) {
        if (!FORMA_CODIGO.test(String(codigo || ''))) return { estado: 'no-existe' };
        const p = await Red.leer('pedidosqr/' + codigo, false);
        if (p === undefined) return undefined;
        return {
            estado: estadoDe(p, VIDA_QR, enviado),
            mesaFinal: p && typeof p.mesaFinal === 'number' ? p.mesaFinal : null,
            total: p && typeof p.total === 'number' ? p.total : null,
            fuera: (p && typeof p.fuera === 'string') ? p.fuera : '',
            resuelto: p && typeof p.resuelto === 'number' ? p.resuelto : null
        };
    }

    /**
     * El comensal retira su pedido mientras nadie lo ha aceptado. Las
     * reglas le dejan solo esto: pasarlo de "pendiente" a "cancelado".
     * Si el mesero se adelantó, contesta 'aceptado' y no toca nada.
     */
    async function cancelarPedidoQR(codigo) {
        if (!FORMA_CODIGO.test(String(codigo || ''))) return { ok: false, motivo: 'no-existe' };
        if (!Red.activo || !Red.todoONada) return { ok: false, motivo: 'sin-nube' };
        const r = await Red.todoONada({ [`pedidosqr/${codigo}/estado`]: 'cancelado' });
        if (r && r.ok) return { ok: true };
        const ahora = await Red.leer('pedidosqr/' + codigo, false);
        if (ahora === undefined) return { ok: false, motivo: 'sin-red' };
        if (ahora && ahora.estado === 'cancelado') return { ok: true };
        return { ok: false, motivo: estadoDe(ahora, VIDA_QR) };
    }

    /**
     * El mesero escaneó un QR: qué pedido es y si todavía se puede aceptar.
     *
     * `motivo`: 'invalido' (no es un código de este sistema), 'sin-red',
     * 'no-existe', 'aceptado', 'rechazado', 'cancelado' o 'vencido'.
     *
     * Si es de un celular que ya pidió antes, trae `cuenta`: la cuenta a
     * la que se suma —la que apuntó el mesero al aceptar el primero—, o
     * `cuenta: null` si este celular no la conoce o ya se cerró.
     */
    async function abrirPedidoQR(codigo) {
        if (!FORMA_CODIGO.test(String(codigo || ''))) return { ok: false, motivo: 'invalido' };
        const p = await Red.leer('pedidosqr/' + codigo, true);
        /* Un "no se pudo leer" puede ser la red o el permiso, y no se
           arreglan igual: si las reglas nuevas no se publicaron en
           Firebase, decir "revisa la conexión" mandaría a buscar donde no es. */
        if (p === undefined) return { ok: false, motivo: /Permiso/.test(porQueNoSale()) ? 'sin-permiso-leer' : 'sin-red' };

        const estado = estadoDe(p, VIDA_QR);
        if (estado !== 'pendiente') return { ok: false, motivo: estado, por: p && p.por, pedido: p };

        const pedido = Object.assign({}, p, { codigo, items: comoLista(p.items) });
        if (FORMA_CODIGO.test(String(p.pase || ''))) {
            const pase = await leerPase(p.pase);
            pedido.cuenta = cuentaDelPase(pase);
            pedido.paseMesa = pase && typeof pase.mesaFinal === 'number' ? pase.mesaFinal : null;
        }
        return { ok: true, pedido };
    }

    /* Los pases ya leídos, por llave. Un pedido aceptado no cambia —la
       regla no deja tocar la cuenta que se apuntó—, así que basta leerlo
       una vez. */
    const pasesLeidos = {};

    /** De la llave de un celular, el pedido que la abrió: con su cuenta y su mesa. */
    async function leerPase(llave) {
        if (!FORMA_CODIGO.test(String(llave || ''))) return null;
        if (pasesLeidos[llave]) return pasesLeidos[llave];
        const apunte = await Red.leer('pases/' + llave, true);
        const cod = apunte && apunte.codigo;
        if (!FORMA_CODIGO.test(String(cod || ''))) return null;
        const p = await Red.leer('pedidosqr/' + cod, true);
        if (p && p.estado === 'aceptado') pasesLeidos[llave] = Object.assign({}, p, { codigo: cod });
        return p ? Object.assign({}, p, { codigo: cod }) : null;
    }

    /**
     * La cuenta a la que va lo que pide ese celular: la que apuntó el
     * mesero al aceptar su primer pedido. Se busca por la cuenta y no por
     * la mesa, así sigue a la gente si se cambian de mesa, y no se le
     * cuelga a los que se sentaron después en esa misma mesa.
     */
    function cuentaDelPase(pase) {
        if (!pase || pase.estado !== 'aceptado' || typeof pase.sesion !== 'string') return null;
        const s = getSesiones()[pase.sesion];
        if (!s || !s.abierta) return null;
        return { sesion: s.id, mesa: s.mesa || 0, nombre: s.nombre || '' };
    }

    /**
     * Acepta o rechaza en la nube, y UNA sola vez.
     *
     * Las reglas solo dejan cambiar un pedido que sigue pendiente: el
     * primer celular gana y al segundo le rebota. Se apunta una marca al
     * azar para reconocer la propia escritura si la respuesta se pierde.
     *
     * Y SIN RESPUESTA NO SE DA POR HECHO. En la bandeja se prefería
     * mandar la comida por si acaso; aquí no hace falta: el pedido sigue
     * en la nube, el mesero lo tiene delante y puede volver a tocar.
     * Darlo por aceptado sin saberlo es la puerta del pedido doble.
     */
    async function resolverEnNube(rama, estado, extra) {
        if (!Red.activo) return { ok: false, motivo: 'sin-nube' };
        if (!puedeAnotar()) return { ok: false, motivo: 'sin-permiso' };

        const toma = nuevoId();
        const r = await Red.enviar(rama, Object.assign({
            estado, resuelto: HORA_DEL_SERVIDOR, por: miCorreo() || '', toma
        }, extra || {}), 'PATCH');
        if (r && r.ok) return { ok: true };

        const ahora = await Red.leer(rama, true);
        if (ahora && ahora.toma === toma) return { ok: true };
        if (ahora === undefined || (ahora && ahora.estado === 'pendiente' && !(r && r.status))) {
            return { ok: false, motivo: 'sin-red' };
        }
        if (!ahora) return { ok: false, motivo: 'no-existe' };
        if (ahora.estado !== 'pendiente') return { ok: false, motivo: ahora.estado, por: ahora.por };
        return { ok: false, motivo: 'negado' };       // venció, o esta cuenta no puede
    }

    /**
     * El mesero lo acepta: recién ahí sale a la parrilla y a la cocina,
     * como cualquier tanda.
     *
     * `mesa` es la que dice el mesero, no la del comensal. `platos` ya
     * viene con lo que se preguntó al aceptar (de qué es la menestra) y
     * con el "para llevar" puesto.
     *
     * `sesion` es la cuenta a la que se suma un pedido de un celular que
     * ya había pedido (ver cuentaDelPase). `fuera` es lo que no salió
     * —se acabó—, dicho en palabras para el comensal.
     *
     * AL ACEPTAR SE APUNTA LA CUENTA EN EL PEDIDO. Es lo que convierte su
     * código en el pase de ese celular: con él, lo siguiente que pida se
     * suma a esa misma cuenta sin escanear, y deja de servir en cuanto se
     * cobra. Se decide ANTES de mandar la comanda, para poder apuntarla
     * en la misma escritura que dice "aceptado".
     */
    async function aceptarPedidoQR(codigo, { mesa, nombre, platos, menestra, nota, sesion, fuera }) {
        const pedida = sesion ? getSesiones()[sesion] : null;
        const cuenta = pedida && pedida.abierta ? pedida : null;
        const mesaFinal = cuenta ? (cuenta.mesa || 0) : (Number(mesa) || 0);
        const llevar = !mesaFinal;
        const quien = cuenta ? (cuenta.nombre || '') : String(nombre || '').trim();
        if (llevar && !quien) return { ok: false, motivo: 'sin-nombre' };
        if (!platos || !platos.length) return { ok: false, motivo: 'sin-platos' };

        /* La cuenta que va a llevar: la del pase, la que ya tiene esa mesa
           o ese nombre, o una nueva con su número ya escogido. */
        const yaAbierta = cuenta || (llevar ? llevarPorNombre(quien) : sesionDeMesa(mesaFinal));
        const sesionId = yaAbierta ? yaAbierta.id : nuevoId();

        // Lo que se le va a cobrar, con la tarrina que le toque
        const copia = normalizarItems(platos);
        ajustarTarrinas(copia);

        const r = await resolverEnNube('pedidosqr/' + codigo, 'aceptado', {
            sesion: sesionId,
            mesaFinal,
            total: Math.round(totalDe(copia) * 100) / 100,
            fuera: String(fuera || '').slice(0, 299)
        });
        if (!r.ok) return r;

        const comanda = enviarComanda({
            mesa: mesaFinal,
            nombre: llevar ? quien : '',
            items: platos,
            nota: nota || '',
            origen: 'cliente',
            menestra,
            sesion: sesionId,
            sesionNueva: !yaAbierta
        });
        return { ok: true, comanda };
    }

    const rechazarPedidoQR = codigo => resolverEnNube('pedidosqr/' + codigo, 'rechazado');

    /* ============================================================
       LO QUE PIDEN LAS MESAS DESDE SU CELULAR

       Con la mesa ya aceptada, el celular del comensal puede pedir más,
       llamar al mesero o pedir la cuenta sin que nadie camine hasta él a
       escanear. Le llega al mesero aquí: en una lista, con su mesa, y
       sonando. Nada de esto va a la cocina solo — el pedido de más se
       acepta de un toque, igual que uno escaneado, y la llamada es eso,
       una llamada.

       Va en la ronda de cada seis segundos y no en un canal propio: las
       conexiones son lo escaso, y un "tráeme la cuenta" aguanta seis
       segundos.

       LA LLAMADA NO SE BORRA AL ATENDERLA. Se apunta a cuál se respondió
       (`visto`): un borrado que sale tarde, con la red del local, podría
       llevarse una llamada nueva que entró justo detrás. Y se apaga sola
       a los tres minutos, como las de la cocina: un aviso que hay que
       apagar es un aviso que alguien se olvida de apagar.
       ============================================================ */

    const DURA_LLAMADA_MESA = 3 * 60 * 1000;

    let clientes = {};            // lo que trae servicio/clientes: { pase: { pedido, llama, visto } }
    const deMas = {};             // código -> pedido de más ya leído
    const vistosAqui = {};        // pase -> la llamada a la que ESTE celular ya respondió

    /** Se trae lo de las mesas y, uno detrás de otro, lo que falta saber de cada una. */
    async function refrescarClientes() {
        const leido = await Red.leer('servicio/clientes', true);
        if (leido === undefined) return;         // no se pudo: se queda lo que había
        clientes = (leido && typeof leido === 'object') ? leido : {};

        /* Solo se pregunta por lo que puede estar esperando: un pedido de
           la última media hora —después vence— o una llamada de los
           últimos tres minutos. Lo demás es la historia de la noche, y
           leerla entera cada vez que se abre la comanda sería pedir
           cincuenta cosas para enseñar ninguna. */
        const ahora = Date.now();
        for (const pase of Object.keys(clientes)) {
            if (!FORMA_CODIGO.test(pase)) continue;
            const c = clientes[pase] || {};
            const cod = c.pedido && c.pedido.codigo;
            const pedidoVivo = !!cod && FORMA_CODIGO.test(cod) && ahora - (Number(c.pedido.cuando) || 0) < VIDA_QR &&
                               !(deMas[cod] && estadoDe(deMas[cod], VIDA_QR) !== 'pendiente');
            const llamadaViva = !!c.llama && ahora - (Number(c.llama.cuando) || 0) < DURA_LLAMADA_MESA &&
                                c.visto !== c.llama.cuando;
            if (!pedidoVivo && !llamadaViva) continue;
            if (!pasesLeidos[pase]) await leerPase(pase);
            /* Lo resuelto ya no cambia; lo que espera, sí —otro celular lo
               pudo aceptar—, así que se vuelve a mirar. Son uno o dos. */
            if (pedidoVivo) {
                const d = await Red.leer('pedidosqr/' + cod, true);
                if (d) deMas[cod] = d;
            }
        }
    }

    /** "Mesa 5", "Ana · para llevar": dónde está quien pide. */
    function dondeDe(pase, cuenta) {
        if (cuenta) return cuenta.mesa ? Store.nombreMesa(cuenta.mesa) : (cuenta.nombre || 'Para llevar') + ' · para llevar';
        const p = pasesLeidos[pase];
        return p && p.mesaFinal ? Store.nombreMesa(p.mesaFinal) : 'Un cliente';
    }

    /**
     * Lo que está esperando al mesero: los pedidos de más sin resolver y
     * las llamadas vivas que nadie atendió. Lo más viejo primero.
     */
    function getDesdeLasMesas() {
        const pedidos = [], llamadas = [];
        Object.keys(clientes || {}).forEach(pase => {
            const c = clientes[pase] || {};
            const cuenta = cuentaDelPase(pasesLeidos[pase]);

            const cod = c.pedido && c.pedido.codigo;
            const d = cod && deMas[cod];
            if (d && estadoDe(d, VIDA_QR) === 'pendiente') {
                const items = comoLista(d.items);
                pedidos.push({
                    codigo: cod, pase, cuenta, donde: dondeDe(pase, cuenta),
                    cuando: d.creado || 0, items,
                    total: items.reduce((s, it) => s + (Number(it.precio) || 0) * (Number(it.cantidad) || 0), 0)
                });
            }

            /* Una llamada de una cuenta que ya no está abierta —se cobró
               mientras sonaba— ya no pide nada: no se enseña. */
            const l = c.llama;
            if (l && typeof l.cuando === 'number' && cuenta &&
                Date.now() - l.cuando < DURA_LLAMADA_MESA &&
                c.visto !== l.cuando && vistosAqui[pase] !== l.cuando) {
                llamadas.push({ pase, que: l.que === 'cuenta' ? 'cuenta' : 'mesero',
                                cuando: l.cuando, cuenta, donde: dondeDe(pase, cuenta) });
            }
        });
        pedidos.sort((a, b) => a.cuando - b.cuando);
        llamadas.sort((a, b) => a.cuando - b.cuando);
        return { pedidos, llamadas };
    }

    /** "Ya voy": se apunta a qué llamada se respondió, y se deja de enseñar. */
    function atenderLlamada(pase) {
        const c = clientes[pase];
        if (!c || !c.llama || typeof c.llama.cuando !== 'number') return;
        vistosAqui[pase] = c.llama.cuando;
        c.visto = c.llama.cuando;
        encolar(`servicio/clientes/${pase}`, { visto: c.llama.cuando }, 'PATCH');
        alCambiar();
    }

    /** Lo que este celular acaba de resolver deja de salir en la lista sin esperar la ronda. */
    function yaResuelto(codigo, estado) {
        if (deMas[codigo]) deMas[codigo] = Object.assign({}, deMas[codigo], { estado });
    }

    /* ---------- Desde el celular del comensal ---------- */

    /**
     * Llamar al mesero o pedir la cuenta. `motivo`: 'espera' (acaba de
     * llamar: un minuto entre una y otra), 'pase-vencido' (la cuenta se
     * cerró), 'no-salio' (la red).
     */
    async function llamarDesdeLaMesa(pase, que) {
        if (!FORMA_CODIGO.test(String(pase || ''))) return { ok: false, motivo: 'pase-vencido' };
        if (que !== 'mesero' && que !== 'cuenta') return { ok: false, motivo: 'no-salio' };
        if (!Red.activo || !Red.todoONada) return { ok: false, motivo: 'sin-nube' };

        const r = await Red.todoONada({ [`servicio/clientes/${pase}/llama`]: { que, cuando: HORA_DEL_SERVIDOR } });
        if (r && r.ok) return { ok: true };
        if (!(r && (r.status === 401 || r.status === 403))) return { ok: false, motivo: 'no-salio' };

        const mio = await Red.leer('servicio/clientes/' + pase, false);
        const reciente = mio && mio.llama && typeof mio.llama.cuando === 'number' &&
                         Math.abs(Date.now() - mio.llama.cuando) < 75 * 1000;
        return { ok: false, motivo: reciente ? 'espera' : 'pase-vencido' };
    }

    /** Lo de este celular: si su llamada ya la vio el mesero, si su pedido de más espera. */
    async function leerMiMesa(pase) {
        if (!FORMA_CODIGO.test(String(pase || ''))) return null;
        return Red.leer('servicio/clientes/' + pase, false);
    }

    /* ============================================================
       A DOMICILIO, POR UN ENLACE QUE DA EL GERENTE

       El cliente pregunta por WhatsApp si hay comida, y el gerente le
       manda un enlace. No es el menú de siempre: es un enlace suyo, que
       caduca, que el gerente puede apagar y que admite los pedidos que
       él diga. Con eso, guardar la dirección no sirve para pedir otro
       día ni para pedir veinte veces.

       Las reglas de la nube son las que lo cumplen:
         · el enlace tiene que existir, estar activo y no haber vencido;
         · cada pedido suma uno al contador EN LA MISMA ESCRITURA, y el
           contador no puede pasar del límite — dos pedidos a la vez no
           se cuelan los dos;
         · entre un pedido y otro del mismo enlace pasan 20 segundos;
         · el mismo pedido mandado dos veces entra una.

       Y como el pedido de la mesa, no va a la cocina hasta que alguien
       del local lo acepta.
       ============================================================ */

    /** En qué está un enlace, visto desde el celular del cliente. */
    function estadoEnlace(e) {
        if (!e || typeof e !== 'object') return 'invalido';
        if (e.activo === false) return 'revocado';
        if (typeof e.expira === 'number' && e.expira <= Date.now()) return 'vencido';
        if ((Number(e.usados) || 0) >= (Number(e.limite) || 0)) return 'agotado';
        return 'ok';
    }

    async function leerEnlace(enlace) {
        if (!FORMA_CODIGO.test(String(enlace || ''))) return { estado: 'invalido' };
        const e = await Red.leer('domicilio/enlaces/' + enlace, false);
        if (e === undefined) return { estado: 'sin-red' };
        return { estado: estadoEnlace(e), enlace: e };
    }

    /**
     * El cliente manda su pedido a domicilio.
     *
     * `id` lo pone quien llama y lo guarda: si se reintenta con el mismo,
     * no puede entrar dos veces. Devuelve `motivo`: 'invalido',
     * 'revocado', 'vencido', 'agotado', 'espera' (otro pedido de este
     * enlace hace segundos), 'sin-red' o 'no-salio'.
     */
    async function enviarDomicilio({ enlace, id, nombre, telefono, direccion, maps, referencia, items, nota }) {
        if (!Red.activo || !Red.todoONada) return { ok: false, motivo: 'sin-nube' };

        const rama = `domicilio/pedidos/${enlace}/${id}`;
        const ya = await Red.leer(rama, false);
        if (ya && ya.estado) return { ok: true };            // un reintento que ya había llegado

        const leido = await leerEnlace(enlace);
        if (leido.estado !== 'ok') return { ok: false, motivo: leido.estado };

        const pedido = {
            nombre: texto(String(nombre || '').trim(), 39),
            telefono: String(telefono || '').trim().slice(0, 20),
            items: platosDelComensal(items),
            nota: texto(nota, 299),
            creado: HORA_DEL_SERVIDOR,
            estado: 'pendiente'
        };
        const dir = {};
        ['ciudad', 'sector', 'calle', 'numero'].forEach(k => {
            const v = texto(String((direccion || {})[k] || '').trim(), 119);
            if (v) dir[k] = v;
        });
        if (Object.keys(dir).length) pedido.direccion = dir;
        if (maps) pedido.maps = String(maps).trim().slice(0, 299);
        if (referencia) pedido.referencia = texto(String(referencia).trim(), 199);

        const base = `domicilio/enlaces/${enlace}/`;
        const r = await Red.todoONada({
            [rama]: pedido,
            [base + 'usados']: (Number(leido.enlace.usados) || 0) + 1,
            [base + 'ultimo']: HORA_DEL_SERVIDOR,
            [base + 'ultimoPedido']: id
        });
        if (r && r.ok) return { ok: true };

        const otraVez = await Red.leer(rama, false);
        if (otraVez && otraVez.estado) return { ok: true };
        if (!(r && r.status)) return { ok: false, motivo: 'sin-red' };

        /* Rebotó. Se mira por qué para decírselo en cristiano: lo más
           corriente es que se acabó el cupo o pasó la hora. */
        const despues = await leerEnlace(enlace);
        if (despues.estado !== 'ok' && despues.estado !== 'sin-red') return { ok: false, motivo: despues.estado };
        const ultimo = despues.enlace && despues.enlace.ultimo;
        if (typeof ultimo === 'number' && Date.now() - ultimo < 30000) return { ok: false, motivo: 'espera' };
        return { ok: false, motivo: 'no-salio' };
    }

    async function estadoDomicilio(enlace, id) {
        const p = await Red.leer(`domicilio/pedidos/${enlace}/${id}`, false);
        return p === undefined ? undefined : estadoDe(p, VIDA_DOMICILIO);
    }

    /* ---------- Lo que ve el que toma pedidos ---------- */

    let domicilios = {};

    /** Los pedidos a domicilio: los pendientes primero, del más viejo al más nuevo. */
    function getDomicilios() {
        const lista = [];
        Object.keys(domicilios || {}).forEach(enlace => {
            Object.keys(domicilios[enlace] || {}).forEach(id => {
                const p = domicilios[enlace][id];
                if (!p || typeof p !== 'object') return;
                lista.push(Object.assign({}, p, {
                    enlace, id, items: comoLista(p.items), estadoVisto: estadoDe(p, VIDA_DOMICILIO)
                }));
            });
        });
        const orden = { pendiente: 0, aceptado: 1, rechazado: 2, vencido: 3 };
        return lista.sort((a, b) => (orden[a.estadoVisto] - orden[b.estadoVisto]) || (a.creado - b.creado));
    }

    async function aceptarDomicilio(enlace, id, { platos, menestra }) {
        const p = ((domicilios || {})[enlace] || {})[id];
        if (!p) return { ok: false, motivo: 'no-existe' };
        if (!platos || !platos.length) return { ok: false, motivo: 'sin-platos' };

        const r = await resolverEnNube(`domicilio/pedidos/${enlace}/${id}`, 'aceptado');
        if (!r.ok) return r;

        domicilios[enlace][id] = Object.assign({}, p, { estado: 'aceptado' });
        const comanda = enviarComanda({
            mesa: 0,
            nombre: ('Domicilio · ' + (p.nombre || '')).slice(0, 39),
            items: platos,
            nota: p.nota || '',
            origen: 'domicilio',
            menestra
        });
        return { ok: true, comanda };
    }

    async function rechazarDomicilio(enlace, id) {
        const r = await resolverEnNube(`domicilio/pedidos/${enlace}/${id}`, 'rechazado');
        if (r.ok && domicilios[enlace] && domicilios[enlace][id]) {
            domicilios[enlace][id] = Object.assign({}, domicilios[enlace][id], { estado: 'rechazado' });
        }
        return r;
    }

    /* ---------- Los enlaces, en el panel del gerente ---------- */

    /**
     * Un enlace nuevo. Lo escribe solo el gerente: las reglas no dejan a
     * nadie más. `para` es a quién se le manda, para reconocerlo en la
     * lista; se guarda aparte, donde el cliente no lo puede leer.
     */
    async function crearEnlace({ para, horas, hasta, limite }) {
        const token = codigoSeguro(16);
        const expira = hasta || (Date.now() + Math.max(0.25, Number(horas) || 3) * 3600 * 1000);
        const enlace = {
            creado: HORA_DEL_SERVIDOR,
            expira,
            limite: Math.max(1, Math.min(50, Math.floor(Number(limite) || 1))),
            usados: 0,
            activo: true
        };
        const ok = await Red.guardar('domicilio/enlaces/' + token, enlace);
        if (!ok) return { ok: false, motivo: porQueNoSale() || 'No se pudo guardar el enlace.' };
        await Red.guardar('domicilio/notas/' + token, {
            para: String(para || '').trim().slice(0, 59), creado: HORA_DEL_SERVIDOR
        });
        return { ok: true, token };
    }

    /** Todos los enlaces con su nota, del más nuevo al más viejo. */
    async function listarEnlaces() {
        const [enlaces, notas] = await Promise.all([
            Red.leer('domicilio/enlaces', true),
            Red.leer('domicilio/notas', true)
        ]);
        if (enlaces === undefined) return undefined;
        return Object.keys(enlaces || {}).map(t => Object.assign({}, enlaces[t], {
            token: t,
            para: ((notas || {})[t] || {}).para || '',
            estado: estadoEnlace(enlaces[t])
        })).sort((a, b) => (b.creado || 0) - (a.creado || 0));
    }

    const revocarEnlace = token => Red.parchear('domicilio/enlaces/' + token, { activo: false });

    /** Hasta cuándo se puede pedir hoy, en la hora del local: el cierre de la franja. */
    function cierreDeHoy() {
        const cfg = Store.getConfig();
        const huso = typeof cfg.husoLocal === 'number' ? cfg.husoLocal : 0;
        const hasta = enMinutos(cfg.pedirHasta) || 24 * 60;
        const local = new Date(Date.now() + huso * 3600000);
        const medianoche = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - huso * 3600000;
        return medianoche + hasta * 60000;
    }

    let entrantes = {};

    /* ------------------------------------------------------------
       QUE NO SE CONFIRME DOS VECES

       Confirmar un pedido lo borra de la bandeja, pero ese borrado
       viaja por la red y tarda. Mientras tanto la bandeja se vuelve a
       preguntar cada pocos segundos, y lo que contesta la nube pisa lo
       que sabe el celular: el pedido reaparecía como si nadie lo
       hubiera tocado. Uno lo confirmaba otra vez y a la parrilla le
       llegaba dos veces el mismo plato, con la cuenta doblada.

       Se cierra por los dos lados:

       1. ESTE celular anota qué pedidos ya pasó a comanda. Aunque la
          nube se los devuelva, no los vuelve a mostrar.
       2. Entre celulares no alcanza con anotar, porque cada uno anota
          lo suyo. Ahí se reclama el pedido en la nube: las reglas solo
          dejan crear la marca si todavía no existe, así que el primero
          que llega la crea y al segundo le rebota. Un solo ganador.
       ------------------------------------------------------------ */

    const getTomados = () => read(K.tomados, {});
    const yaTomado   = llave => !!getTomados()[llave];

    function marcarTomado(llave) {
        const t = getTomados();
        t[llave] = Date.now();
        write(K.tomados, t);
    }

    /** Se olvida de lo que ya no está en la bandeja: no hay nada que tapar. */
    function limpiarTomados() {
        const t = getTomados();
        let cambio = false;
        Object.keys(t).forEach(k => {
            if (!entrantes[k] || Date.now() - t[k] > 6 * 3600 * 1000) { delete t[k]; cambio = true; }
        });
        if (cambio) write(K.tomados, t);
    }

    const getEntrantes = () => Object.entries(entrantes)
        .filter(([llave]) => !yaTomado(llave))
        .map(([llave, e]) => ({ ...e, llave }))
        .sort((a, b) => a.creado - b.creado);

    /**
     * El mesero lo acepta: recién ahí sale a la parrilla y a la cocina.
     *
     * Devuelve la comanda creada, `{ ocupado: true }` si otro celular se
     * le adelantó, o null si ya no había nada que confirmar.
     *
     * `platos` y `menestra` son lo que el mesero preguntó al confirmar
     * —la de lo que dice la suya y la cuenta de la mesa—: el comensal
     * pide desde su celular y ahí no se le pregunta de qué la quiere.
     */
    async function confirmarEntrante(llave, mesa, platos, menestra) {
        const e = entrantes[llave];
        if (!e || yaTomado(llave)) return null;

        // Primero se anota aquí: así un doble toque nervioso ya no pasa,
        // aunque la red esté lenta y todavía no se sepa nada de nadie.
        marcarTomado(llave);
        alCambiar();

        if (Red.activo) {
            const r = await Red.reclamar(`servicio/tomados/${llave}`,
                { por: (Red.correoSesion && Red.correoSesion()) || '', cuando: Date.now() });

            /* Rebotó porque otro ya lo tenía. No es un error de red: es la
               respuesta. Se sale sin crear nada. */
            if (!r.ok && (r.status === 401 || r.status === 403)) {
                delete entrantes[llave];
                alCambiar();
                return { ocupado: true };
            }

            /* Si no hubo respuesta (status 0) seguimos adelante. Sin red
               no se puede saber si alguien más lo tomó, y entre perder un
               pedido y arriesgar un duplicado raro, se prefiere que la
               comida salga: el duplicado se ve y se anula, el pedido que
               nunca entró no lo ve nadie. */
        }

        const comanda = enviarComanda({
            mesa: mesa != null ? mesa : e.mesa,
            items: platos || e.items,
            nota: e.nota,
            origen: 'cliente',
            menestra
        });

        /* El cerrojo se suelta con la mesa QUE PIDIÓ, no con la mesa a la
           que el mesero lo mande. Si el comensal se equivocó de número y
           el mesero lo corrige al aceptar, el cerrojo que hay puesto es
           el de la mesa equivocada: soltar el otro dejaría a esa mesa
           sin poder pedir media hora. */
        descartarEntrante(llave, e.mesa);
        return comanda;
    }

    /**
     * Fuera de la bandeja, y CON SU CERROJO SUELTO.
     *
     * Las dos cosas, siempre. Un pedido atendido que deja el cerrojo
     * puesto es una mesa que no puede volver a pedir en toda la noche,
     * y nadie relacionaría una cosa con la otra. La mesa se saca del
     * pedido antes de borrarlo, que después ya no se sabe cuál era.
     */
    function descartarEntrante(llave, mesa) {
        const e = entrantes[llave];
        /* La mesa se saca del pedido, pero se acepta también por fuera:
           quien ya la tiene en la mano no debería depender de que el
           pedido siga en la bandeja de ESTE celular. Si aun así no hay
           forma de saberla, el cerrojo caduca solo a la media hora — por
           eso las reglas lo permiten pisar, y no es un adorno. */
        const cual = mesa != null ? mesa : (e ? e.mesa : null);

        delete entrantes[llave];
        encolar(`servicio/entrantes/${llave}`, null);
        if (cual !== null) soltarCerrojo(cual);
        alCambiar();
    }

    /* ============================================================
       BEBIDAS QUE NO ESTÁN EN LA LISTA

       Las cervezas y las colas salen de la tienda de al lado y son
       demasiadas para tenerlas todas escritas. Se escribe el nombre y
       el precio una vez, y quedan guardadas para la próxima.
       ============================================================ */

    /**
     * Firebase guarda las listas como objeto en cuanto se borra algo del
     * medio, así que lo que vuelve de la nube no siempre es un arreglo.
     * Sin esto, un día cualquiera desaparecerían todas las bebidas
     * guardadas y nadie sabría por qué.
     */
    function getExtras() {
        const guardado = read(K.extras, []);
        if (Array.isArray(guardado)) return guardado;
        return Object.values(guardado || {}).filter(Boolean);
    }

    function guardarExtra(nombre, precio) {
        const extras = getExtras();
        const clave  = nombre.trim().toLowerCase();
        const previo = extras.find(e => e.nombre.toLowerCase() === clave);

        if (previo) previo.precio = precio;
        else extras.push({ id: 'x' + nuevoId(), nombre: nombre.trim(), precio, estacion: 'barra' });

        extras.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        write(K.extras, extras);
        if (Red.activo) encolar('servicio/extras', extras);
        return previo || extras[extras.length - 1];
    }

    /* ============================================================
       ESCUCHAR A LOS OTROS CELULARES
       ============================================================ */

    /**
     * UN VACÍO TAMBIÉN ES UNA NOTICIA.
     *
     * Antes esto empezaba con `if (!remotos) return;` — o sea, "si no
     * viene nada, no hagas nada". Suena prudente y estaba mal, porque
     * hay alguien que sí vacía la rama a propósito: el gerente, con el
     * botón "Vaciar el servicio".
     *
     * El panel borraba la nube, se limpiaba a sí mismo y decía
     * "Servicio vaciado". Pero las pantallas del salón recibían ese
     * vacío, lo tomaban por "no hay novedades" y se quedaban con las
     * mesas ocupadas para siempre. Desde el salón, el botón no borraba
     * nada.
     *
     * Ojo con la diferencia, que es la misma de siempre: `undefined` es
     * "no se pudo leer" y lo filtra quien llama; `null` es "esto está
     * vacío" y hay que obedecerlo.
     */
    /**
     * Lo que este celular todavía no ha conseguido mandar.
     *
     * Es lo único suyo que no se puede tirar por mucho que la nube diga
     * que no existe: nadie más lo ha visto todavía, así que no es algo
     * que la nube estuviera borrando — es algo que aún no ha llegado.
     */
    const idDeRama = t => String((t && t.rama) || '').split('/')[2];

    function idsEnCola() {
        return new Set(read(K.cola, []).map(idDeRama).filter(Boolean));
    }

    /**
     * Todo lo que, hasta donde sabe este celular, NO EXISTE EN NINGÚN
     * OTRO SITIO: lo que espera turno para salir y lo que la nube
     * rechazó y quedó apartado.
     *
     * Lo apartado también cuenta. Su reintento no necesita la comanda
     * —el envío entero se guardó aparte— pero la pantalla que lo enseña
     * sí la busca para poder decir "no salió el A57" en vez de soltarle
     * al mesero una dirección de la base de datos.
     */
    function idsSoloAqui() {
        const fuera = read(K.apartado, []).map(idDeRama).filter(Boolean);
        const set = idsEnCola();
        fuera.forEach(id => set.add(id));
        return set;
    }

    /**
     * @param desde  cuándo se PIDIÓ esta lectura, si es una pregunta
     *        suelta y no un aviso del canal en vivo. Con esa hora se
     *        sabe qué puede traer atrasado (ver "Lo que acaba de salir").
     *        El canal en vivo no la pasa: sus avisos llegan en orden, y
     *        lo que se le escape a la primera foto viene justo detrás.
     */
    function mezclar(clave, remotos, desde) {
        if (remotos == null) { vaciarSegunNube(clave, desde); return; }

        /* LO QUE LA NUBE YA NO TIENE, SE VA DE AQUÍ TAMBIÉN.
           Antes esto era un Object.assign: la nube ganaba en lo que
           coincidía, pero lo que solo estaba aquí SOBREVIVÍA para
           siempre. Y eso convertía un descuido en algo permanente.

           La mesa que alguien dejó sin cobrar anoche, borrada al vaciar
           el servicio, se quedaba pegada en el celular que estuviera
           apagado en ese momento. Al día siguiente, esa mesa tenía dos
           cuentas abiertas: la de ayer y la de hoy. Y como para anotar
           se coge SIEMPRE la más vieja —que es lo correcto, para que lo
           nuevo caiga en la cuenta que ya estaba— la pantalla del que
           sirve enseñaba la de ayer, con sus cero cubiertos y sus cero
           platos, y escondía detrás la mesa de verdad.

           Solo se salva lo que este celular aún no ha podido mandar.
           Para todo lo demás, la nube es la que sabe. */
        if (clave === K.comandas) Object.values(remotos).forEach(ordenarFilas);
        const propios = read(clave, {});
        const pendientes = idsSoloAqui();

        const fusion = {};
        Object.keys(propios).forEach(id => { if (pendientes.has(id)) fusion[id] = propios[id]; });
        Object.assign(fusion, remotos);   // y lo de la nube manda encima

        /* SALVO EN LO QUE ESTE CELULAR CAMBIÓ DESPUÉS DE PREGUNTAR.

           "La nube manda encima" vale mientras la nube sepa más que este
           celular. Deja de valer con lo que se acaba de tocar aquí: una
           mesa recién cobrada sigue abierta en una foto tomada un segundo
           antes, y obedecerla la volvía a pintar ocupada. Lo que sigue en
           la cola, o salió después de pedir esta lectura, se queda como
           está en este celular; la ronda siguiente ya lo trae al día. */
        if (desde) {
            idsMasNuevosQue(desde).forEach(id => { if (propios[id]) fusion[id] = propios[id]; });
        }

        write(clave, fusion);
    }

    /**
     * La nube dice que esta rama quedó vacía.
     *
     * Se obedece, PERO no se tira lo que este celular todavía no ha
     * conseguido mandar. Si el mesero anotó una mesa sin señal y en ese
     * momento el gerente vacía el servicio, ese pedido no puede
     * desaparecer: nadie más lo ha visto todavía, así que no es algo
     * que el gerente estuviera borrando.
     */
    function vaciarSegunNube(clave, desde) {
        /* La MISMA regla que en mezclar, y a propósito: lo que solo
           existe en este celular no se va por una noticia de la nube.
           Tener dos reglas parecidas para lo mismo fue lo que dejó que
           un pedido rechazado se borrara solo y su aviso se quedara
           enseñando una dirección de la base en vez de su código. */
        const pendientes = idsSoloAqui();

        /* Y tampoco lo que salió después de hacer la pregunta: el primer
           cobro de la noche llega a una rama que un instante antes
           estaba vacía, y esa foto vacía no puede llevárselo. */
        if (desde) idsMasNuevosQue(desde).forEach(id => pendientes.add(id));

        if (!pendientes.size) { write(clave, {}); return; }

        const propios = read(clave, {});
        const quedan = {};
        Object.keys(propios).forEach(id => { if (pendientes.has(id)) quedan[id] = propios[id]; });
        write(clave, quedan);
    }

    /**
     * Guarda lo que llega del canal en vivo.
     *
     * Firebase avisa de dos formas y hay que tratarlas distinto:
     *
     *   ruta "/"          al conectar, con TODAS las comandas de una vez
     *   ruta "/abc123"    despues, con la UNA que acaba de cambiar
     *   ruta "/abc123/estado"  cuando solo cambio un campo
     *
     * Antes se ignoraba la ruta y las tres se metian igual. La primera
     * salia bien y las otras dos metian los campos sueltos de la comanda
     * en la raiz del almacen, asi que el pedido nuevo no aparecia por
     * ningun lado: solo se veia al recargar, que es cuando vuelve a
     * llegar la ruta "/" con todo. De ahi lo de tener que actualizar en
     * la cocina.
     *
     * Y falta la mitad del asunto: `esRetoque` distingue el aviso de
     * "esto es todo lo que hay aqui" del de "solo cambiaron estos
     * campos". Los dos llegan con la misma pinta —una ruta y un objeto—
     * pero el segundo hay que MEZCLARLO. Metiendolo tal cual se borraba
     * todo lo que la nube no repitio en el aviso:
     *
     *   la cocina marca el pollo    -> se manda { i1: 1 }
     *   la nube lo repite de vuelta -> listos pasaba a valer { i1: 1 }
     *   la cocina marca la chuleta  -> se manda { i2: 1 }
     *   la nube lo repite de vuelta -> listos pasaba a valer { i2: 1 }
     *
     * y el visto del pollo se apagaba solo, sin que nadie lo tocara.
     */
    /** Las filas de la nube, cada una en su número: null donde no hay nada. */
    function enFilas(items) {
        if (Array.isArray(items)) return items;
        const fuera = [];
        Object.keys(items || {}).forEach(k => { if (/^[0-9]{1,3}$/.test(k)) fuera[Number(k)] = items[k]; });
        return Array.from(fuera, v => v || null);
    }

    /** La comanda con sus filas en una lista sin huecos, que es como la leen todas las pantallas. */
    function ordenarFilas(c) {
        if (!c || typeof c !== 'object' || !c.items) return;
        if (!Array.isArray(c.items) || c.items.some(it => !it)) c.items = enFilas(c.items).filter(Boolean);
    }

    function aplicarEnRuta(clave, ruta, dato, esRetoque) {
        const partes = String(ruta || '/').split('/').filter(Boolean);

        // Llego la rama entera
        if (!partes.length && !esRetoque) { mezclar(clave, dato); return; }

        const todo = read(clave, {});
        let nodo = todo;

        /* Un retoque nombra el sitio ENTERO en su ruta y trae dentro los
           campos; un dato completo nombra en la ruta el campo que se
           reemplaza. Por eso uno baja un escalon mas que el otro. */
        const hasta = esRetoque ? partes.length : partes.length - 1;
        for (let i = 0; i < hasta; i++) {
            if (!nodo[partes[i]] || typeof nodo[partes[i]] !== 'object') nodo[partes[i]] = {};
            nodo = nodo[partes[i]];
        }

        if (esRetoque) {
            /* Campo a campo: lo que no viene en el aviso se queda como
               estaba. El campo puede venir con su camino entero
               ("items/0/menestra"): es un solo dato de un solo plato, y
               guardarlo con ese nombre lo dejaba suelto en la comanda, sin
               que el plato se enterara. */
            Object.keys(dato || {}).forEach(k => {
                const camino = k.split('/').filter(Boolean);
                const campo = camino.pop();
                let donde = nodo;
                for (const paso of camino) {
                    if (!donde[paso] || typeof donde[paso] !== 'object') {
                        if (dato[k] === null) return;          // borrar algo que no está
                        donde[paso] = {};
                    }
                    donde = donde[paso];
                }
                if (dato[k] === null) delete donde[campo];
                else donde[campo] = dato[k];
            });
        } else {
            const ultima = partes[partes.length - 1];
            if (dato === null || dato === undefined) delete nodo[ultima];
            else nodo[ultima] = dato;
        }

        if (clave === K.comandas) {
            if (partes.length) ordenarFilas(todo[partes[0]]);
            else Object.values(todo).forEach(ordenarFilas);
        }
        write(clave, todo);
    }

    /**
     * Lo que no necesita ser instantáneo se consulta cada tanto, en vez de
     * tener su propia conexión abierta. Que una mesa tarde unos segundos
     * en aparecer abierta no le cambia la vida a nadie; que un pedido no
     * salga, sí.
     *
     * Nunca se borra lo local con una lectura fallida: `leer` devuelve
     * undefined cuando no pudo, y null cuando de verdad no había nada.
     */
    async function refrescarResto(soloMesas) {
        if (!Red.activo) return;

        /* SE PIDE SOLO LO QUE ESTA CUENTA PUEDE LEER.

           `soloMesas` llegaba como parámetro y la función lo ignoraba,
           así que la pantalla del que sirve pedía los cobros y la
           bandeja igual — y las reglas no le dejan leer los cobros. Era
           un "permiso denegado" cada seis segundos, toda la noche, sin
           que nadie lo viera. Lo mismo le pasaría al asador entrando al
           panel: el dinero cobrado no es suyo.

           Pedir lo que se sabe que va a fallar no es inofensivo: gasta
           una de las pocas conexiones que da el navegador y deja el
           último fallo puesto, que es lo que mira la alarma de "esta
           pantalla dejó de recibir". */
        const cobros = !soloMesas && puedeCobrar();

        // La hora de la pregunta: lo que este celular cambie de aquí en
        // adelante no puede pisarlo una respuesta que ya venía en camino
        const desde = Date.now();

        /* Los pedidos a domicilio, para quien toma pedidos. Van en la
           misma ronda y no en un canal propio: las conexiones son lo
           escaso, y un pedido que espera aceptación aguanta seis segundos. */
        const domicilio = !soloMesas && puedeAnotar();

        /* Lo que piden las mesas desde su celular, solo en la comanda: es
           la pantalla del que lo atiende. Va en el MISMO carril que la
           bandeja, una pregunta detrás de la otra, para no abrir una
           conexión más: siguen siendo cuatro a la vez, como antes. */
        const deLasMesas = domicilio && modoActual !== 'panel';
        const bandeja = soloMesas ? Promise.resolve(undefined)
            : (deLasMesas ? refrescarClientes().catch(() => {}) : Promise.resolve())
                .then(() => Red.leer('servicio/entrantes', true));

        const [ses, pag, ent, dom] = await Promise.all([
            Red.leer('servicio/sesiones',  true),
            cobros    ? Red.leer('servicio/pagos',     true) : Promise.resolve(undefined),
            bandeja,
            domicilio ? Red.leer('domicilio/pedidos', true) : Promise.resolve(undefined)
        ]);

        if (ses !== undefined) mezclar(K.sesiones, ses, desde);
        if (pag !== undefined) mezclar(K.pagos, pag, desde);
        if (ent !== undefined) { entrantes = ent || {}; limpiarTomados(); }
        if (dom !== undefined) domicilios = dom || {};

        // Lo que se anuló sin conocer todavía su cuenta ya se puede cerrar
        if (ses !== undefined) revisarLoApuntado();

        alCambiar();
    }

    /* EL MENÚ, EN LAS PANTALLAS QUE NO LO ESCUCHAN.

       La cocina, la parrilla y el que sirve no venden nada, y por eso no
       lo leían. Pero el gerente puede crear una mesa o un plato en medio
       del servicio: sin leerlo, la parrilla diría "Mesa 99" donde es
       "Terraza", y la cocina no contaría el arroz de un plato que no
       conoce.

       No tiene que ser al instante y las conexiones son lo escaso, así
       que se pregunta cada tanto. Y enseguida, si llega un pedido con
       algo que esta pantalla todavía no conoce. */
    let menuPedido = 0;

    async function refrescarMenu() {
        menuPedido = Date.now();
        const m = await Red.leer('menu', true);
        if (m !== undefined && Store.aplicarMenuRemoto(m, '/', false)) alCambiar();
    }

    function llegoAlgoDesconocido() {
        const mesas = Store.getMesas().map(m => m.n);
        return Object.values(getComandas()).some(c => c.estado === 'nuevo' &&
            ((c.mesa && !mesas.includes(c.mesa)) ||
             (c.items || []).some(it => !/^x/.test(String(it.platoId)) && !Store.findPlato(it.platoId))));
    }

    let modoActual = null;

    function iniciar(cb, modo) {
        alCambiar = cb || (() => {});
        modoActual = modo || null;
        vaciarCola();

        // Lo que se cambió en el panel y se quedó a medio camino al salir de él
        if (Store.retomarGuardado) Store.retomarGuardado(modo === 'panel');

        if (!Red.activo) return;

        /* El panel escucha el menú en vivo y la comanda lo pregunta cada
           seis segundos; las demás, cada tanto. */
        const preguntaElMenu = modo === 'estacion' || modo === 'servir';
        if (preguntaElMenu) {
            refrescarMenu();
            setInterval(refrescarMenu, 20000);
        }

        /* La hora de la nube, al abrir, al volver a la pantalla y cada
           tanto: hay quien le cambia la hora al celular a mitad de noche. */
        if (Red.ponerEnHora) {
            const enHora = () => Red.ponerEnHora().then(si => { if (si) alCambiar(); });
            enHora();
            setInterval(enHora, 5 * 60000);
            if (typeof document !== 'undefined' && document.addEventListener) {
                document.addEventListener('visibilitychange', () => { if (!document.hidden) enHora(); });
            }
        }

        /* UNA SOLA CONEXIÓN PERMANENTE, Y SOLO PARA LAS COMANDAS.

           Antes se abría una por rama: cinco, más la del menú. El
           navegador permite unas seis por servidor, así que no quedaba
           ninguna libre para ENVIAR y el pedido esperaba turno hasta
           agotar el plazo. Recargar lo "arreglaba" porque liberaba un
           hueco — de ahí lo de actualizar tres veces.

           Escuchar "servicio" entero de una vez no sirve: en Firebase el
           permiso no sube de las hijas al padre, así que pedir la rama
           completa da permiso denegado aunque cada hija sí se pueda leer. */
        Red.escuchar('servicio/comandas', (datos, ruta, esRetoque) => {
            aplicarEnRuta(K.comandas, ruta, datos, esRetoque);
            // Si lo que llegó es una tanda para una cuenta que este
            // celular acababa de cerrar, la cuenta se vuelve a abrir
            reabrirLoQueSiguioPidiendo();
            alCambiar();
            if (preguntaElMenu && Date.now() - menuPedido > 3000 && llegoAlgoDesconocido()) refrescarMenu();
        }, true);

        /* Las llamadas van por su propio canal y no dentro de la comanda,
           porque el botón está en la cabecera y no en una tarjeta. Es la
           segunda conexión de esta pantalla y la última: el navegador
           permite unas seis por sitio y quedarse sin ninguna libre para
           enviar fue lo que obligaba a actualizar tres veces.

           Va en vivo y no en la ronda de cada seis segundos a propósito:
           un timbre que llega seis segundos tarde es un timbre que el de
           la cocina cree que no funcionó, y va a tocarlo otra vez.

           EL PANEL NO. Ahí no hay timbre que pintar —se toca en la cocina
           y suena en el salón— así que esa conexión se quedaba abierta
           toda la noche sin que nadie mirara lo que traía. Y con el
           asador entrando al panel desde el mismo teléfono de la
           parrilla, la cuenta se pasaba del tope del navegador. */
        if (modo !== 'panel') Red.escuchar('servicio/llamadas', (datos, ruta, esRetoque) => {
            aplicarEnRuta(K.llamadas, ruta, datos, esRetoque);
            alCambiar();
        }, true);

        // La parrilla y la cocina no necesitan nada más
        if (modo === 'estacion') return;

        // El que sirve necesita además las mesas, pero ni cobros ni bandeja
        const soloMesas = modo === 'servir';
        if (!soloMesas) Red.leer('servicio/extras', true).then(x => { if (x) write(K.extras, x); });

        refrescarResto(soloMesas);
        setInterval(() => refrescarResto(soloMesas), 6000);
    }

    /* ============================================================
       LO QUE LEE EL PANEL DEL GERENTE

       El panel calculaba sus números con los pedidos que mandaban los
       comensales desde su celular. Como la mayoría de los pedidos los
       toma el mesero, esos números se quedaban cortos. Aquí se le
       entregan las comandas de verdad, en el formato que ya sabe leer.
       ============================================================ */

    const totalDe = items => (items || []).reduce((s, it) => s + it.precio * it.cantidad, 0);

    function comandasComoPedidos() {
        return Object.values(getComandas())
            .filter(c => c.estado !== 'anulado')
            .map(c => ({
                id: c.id,
                codigo: c.codigo || codigoDe(c),
                mesa: c.mesa,
                sesion: c.sesion,
                creado: c.creado,
                estado: c.estado,
                origen: c.origen,
                nota: c.nota,
                cubiertos: c.cubiertos,
                menestra: menestraDeComanda(c),
                // El panel espera 'id' donde la comanda guarda 'platoId'
                items: agrupar(c.items).map(it => ({
                    id: it.platoId, nombre: it.nombre, precio: it.precio,
                    cantidad: it.cantidad, llevar: it.llevar, sin: it.sin,
                    cambio: it.cambio, termino: it.termino, menestra: it.menestra
                })),
                total: totalDe(c.items)
            }))
            .sort((a, b) => b.creado - a.creado);
    }

    /**
     * Cuántas mesas se atendieron. Es el número que de verdad importa:
     * una mesa con tres tandas es un cliente, no tres.
     */
    function sesionesEntre(desde, hasta) {
        /* Atendida quiere decir que algo de lo que pidió sigue en pie. Una
           cuenta a la que se le anuló todo —el pedido mal tomado que se
           anula y se vuelve a mandar— no es una mesa más: contarla
           inflaba las mesas del día con mesas que no comieron nada. */
        const conAlgo = new Set(Object.values(getComandas())
            .filter(c => c.estado !== 'anulado')
            .map(c => c.sesion));

        return Object.values(getSesiones())
            .filter(s => s.creado >= (desde || 0) && s.creado <= (hasta || Infinity))
            .filter(s => conAlgo.has(s.id));
    }

    /* ============================================================
       LIMPIEZA DE FIN DE NOCHE
       ============================================================ */

    /**
     * Borra TODO el servicio, en este celular y en la nube: comandas,
     * mesas y cobros. Es para dejar limpio después de un ensayo, no
     * para usar durante el servicio.
     *
     * No borra el menú, los precios ni las bebidas aprendidas.
     */
    async function vaciarTodo() {
        /* PRIMERO SE APUNTA, DESPUÉS SE BORRA. Y si no se pudo apuntar,
           NO SE BORRA NADA: perder la contabilidad de una noche por un
           wifi flojo no tiene arreglo después. Es la única función del
           sistema que se niega a hacer su trabajo, y con razón. */
        if (!(await cerrarElDia())) return false;

        if (Red.activo) {
            /* Las reglas de Firebase solo le dejan borrar estas ramas al
               gerente. Si lo intenta otra cuenta, la nube dice que no y
               aquí se devuelve false para que la pantalla no mienta. */
            /* 'pidiendo' son los cerrojos de las mesas que tienen un pedido
               esperando en la bandeja. Si la bandeja se vacía, los cerrojos
               no pueden quedarse puestos: dejarían mesas sin poder pedir por
               un pedido que ya no existe. */
            const ramas = ['servicio/comandas', 'servicio/sesiones', 'servicio/pagos',
                           'servicio/entrantes', 'servicio/pidiendo',
                           'servicio/tomados', 'servicio/llamadas',
                           /* Los pedidos con QR sin escanear y los de
                              domicilio: los aceptados ya son comandas, y
                              los datos del cliente —su teléfono, su casa—
                              no tienen por qué quedarse de una noche a
                              otra. Los enlaces sí se quedan: caducan solos
                              y el gerente los ve en su pestaña. */
                           'pedidosqr', 'domicilio/pedidos',
                           /* Lo que pidieron las mesas desde su celular,
                              y las llaves de esos celulares: sin sus
                              pedidos ya no abren nada. */
                           'servicio/clientes', 'pases'];

            /* LAS SIETE DE UN SOLO GOLPE, Y O SE VAN TODAS O NINGUNA.

               Antes salían siete peticiones a la vez. El navegador deja
               unas seis conexiones con Firebase y el panel ya tiene varias
               ocupadas escuchando, así que hacían cola, a las últimas se
               les acababa el plazo esperando turno y se borraba la mitad.
               Lo que quedaba en la nube volvía a las pantallas a los
               pocos segundos: escribían BORRAR y "no borraba", y había
               que insistir dos o tres veces hasta que salieran todas. */
            const borrar = {};
            ramas.forEach(r => { borrar[r] = null; });
            const r = await Red.todoONada(borrar, true);

            /* Y SI NO SALIÓ, AQUÍ TAMPOCO SE BORRA. Limpiar este celular
               antes de saber si la nube obedeció dejaba el panel vacío
               diciendo "listo" mientras la nube lo tenía todo, y a los
               pocos segundos volvía a aparecer. Se queda como estaba, y
               reintentar no cuenta nada dos veces: lo ya contado lo sabe
               la contabilidad. */
            if (!r.ok) return false;
        }

        write(K.comandas, {});
        write(K.sesiones, {});
        write(K.pagos, {});
        write(K.tomados, {});
        write(K.llamadas, {});
        /* También lo que este celular tenía sin mandar. Si no, "dejar
           limpio" dejaba la cola llena de cosas que se refieren a
           comandas que ya no existen. */
        write(K.cola, []);
        write(K.apartado, []);
        write(K.cierres, {});
        write(K.revisar, {});
        write(K.escritos, {});
        entrantes = {};
        domicilios = {};
        clientes = {};

        alCambiar();
        return true;
    }

    /** Borra lo entregado y pagado de días anteriores para no llenar el celular. */
    function limpiarViejo(dias) {
        const corte = Date.now() - (dias || 2) * 24 * 3600 * 1000;

        // Lo que solo existe aquí no se toca, tenga la edad que tenga
        const pendientes = idsSoloAqui();

        const comandas = getComandas();
        Object.keys(comandas).forEach(k => {
            if (pendientes.has(k)) return;
            if (comandas[k].creado < corte && comandas[k].estado !== 'nuevo') delete comandas[k];
        });
        write(K.comandas, comandas);

        /* UNA MESA ABIERTA TAMBIÉN CADUCA.

           Antes se salvaba a las abiertas sin mirar la fecha, por miedo
           a borrar una mesa con gente sentada. La intención era buena y
           el efecto, el contrario: la mesa que alguien dejó sin cobrar
           se volvía inmortal en ese celular, y como para anotar se coge
           la cuenta más vieja de esa mesa, tapaba a la de verdad.

           Ningún comedor tiene una mesa abierta dos días. Si lleva más
           que eso, no es una mesa: es un descuido de hace dos noches. */
        const sesiones = getSesiones();
        Object.keys(sesiones).forEach(k => {
            if (pendientes.has(k)) return;
            if (sesiones[k].creado < corte) delete sesiones[k];
        });
        write(K.sesiones, sesiones);
    }

    return {
        // consultar
        getComandas, getSesiones, getPagos, comandasDe, comandasDeSesion, comandasDeMesa,
        sesionDeMesa, sesionesAbiertasDeMesa, mesasALaVista, mesasLibres, cuentaDeSesion, cuentaDeMesa, pagosDeSesion,
        cubiertosDeSesion, turnosDeSesion,
        estacionDe, guarnicionDe, arrozPendiente, porSacar, categoriaDe, codigoDe, etiquetaDe,
        cambiosDe, guarnicionFinal, comoSeSirve, acompanantesDe,
        // de qué es la menestra
        clasesMenestra, nombreMenestra, pideMenestra, menestraContada, menestraPropia, menestraFija,
        menestrasDe, menestraDeComanda,
        productoDe, nombreProducto, consumoDe, quedanDe, quedanDePlato,
        sePuedePedir, quedanTodos, revisarStock,
        cubiertosDe, nombreCorto, resumirItems, nombreInterno, nombreDeItem,
        // una cuenta: una mesa o un pedido para llevar
        sesionesDe, tandasDe, cuentaDe, nombreDeCuenta, llevarAbiertos, llevarPorNombre,
        // reglas de lo que todavía se puede tocar
        edicionDe, permisoDeEdicion, graciaRestante, editableSiempre, puedeAnular, porQueYaNo,
        // la cola del asador, y la hora con la que se mide
        colaDeParrilla, posicionDe, llegada, ahora,
        // lo que se corrigió pasados los minutos de cambio total
        edicionesDe,
        // cada plato es una fila; para enseñarlos, juntos
        agrupar, normalizarItems,
        // la tarrina, que se pone sola
        ajustarTarrinas, tarrinasDe, llevaTarrina,
        // plato por plato en la cocina
        marcarListo, listasDe, todoListo,
        // quién puede qué
        rol, permisoEn, puedeTocar, puedeAnotar, puedeCobrar, puedeVerGastos,
        puedeBorrarGasto, miCorreo,
        // hacer
        enviarComanda, editarComanda, corregirComanda, marcarEntregado, devolverANuevo, marcarSacado, anularComanda,
        // llamar al salón desde la cocina o la parrilla
        llamar, llamadaPara, llamadaSinOir, llamadaViva, getLlamadas, puedeLlamar,
        abrirSesion, cerrarSesion, cerrarMesa, cerrarCuenta, registrarPago,
        // mover una cuenta: de mesa, o entre servirse y llevar
        moverMesa, moverCuenta, puedeCambiarServicio, efectoDeCambiarServicio,
        getExtras, guardarExtra,
        // fiar: se lo lleva ahora y paga después
        fiar, getFiados, pagarFiado, fiadosPendientes, totalFiado,
        // lo que el gerente compró, de su bolsillo y con su mano
        anotarGasto, borrarGasto, getGastos, gastosPorDia, gastosPorSemana, nombresDeGastos,
        // la cuenta que no se borra nunca
        cerrarElDia, getContabilidad, resumirPorDia, fechaDe, yaEstaContada,
        cargarDelGerente, traerParaElPanel,
        corregirDia,
        // lo que manda el comensal
        enviarEntrante, getEntrantes, confirmarEntrante, descartarEntrante,
        horaDePedir, soltarCerrojo,
        // el pedido del comensal con su QR
        crearPedidoQR, estadoPedidoQR, abrirPedidoQR, aceptarPedidoQR, rechazarPedidoQR, codigoSeguro, esMapsDeGoogle,
        leerPedidoQR, cancelarPedidoQR, leerPase, cuentaDelPase,
        // lo que el comensal elige de su plato, la misma regla en la carta y en la comanda
        TERMINOS, opcionesDe, carnesDelMixto, tieneOpciones, eleccionValida, detalleDe, comoArreglo,
        // lo que piden las mesas desde su celular, sin escanear otra vez
        refrescarClientes, getDesdeLasMesas, atenderLlamada, yaResuelto, llamarDesdeLaMesa, leerMiMesa,
        // a domicilio, por un enlace del gerente
        leerEnlace, estadoEnlace, enviarDomicilio, estadoDomicilio, getDomicilios,
        aceptarDomicilio, rechazarDomicilio, crearEnlace, listarEnlaces, revocarEnlace, cierreDeHoy,
        // para el panel del gerente
        comandasComoPedidos, sesionesEntre,
        // estado del sistema
        iniciar, hayLinea, pendientes, atascado, comoSalio, sinLlegar, acusarRecibo, sinContestar, sinRecibir,
        getEscritos, guardarEscrito, porQueNoSale, recibiendo, vaciarCola,
        apartadas, detalleApartado, descartarApartado, reintentarApartado,
        limpiarViejo, vaciarTodo, nuevoId
    };
})();
