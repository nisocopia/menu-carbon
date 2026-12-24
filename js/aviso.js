/* ============================================================
   AVISO.JS  —  Que el celular avise aunque esté guardado

   El aviso sonoro de estacion.js solo suena con la pantalla encendida
   y la aplicación a la vista. No es un descuido: si Android congela la
   aplicación no queda nada corriendo que pueda sonar, y no hay manera
   de arreglarlo desde la página.

   Lo único que despierta un celular dormido es un aviso que llegue de
   fuera. Este archivo hace UNA cosa: que este aparato quede apuntado
   para recibirlos. Quien los manda es el portero (portero/portero.mjs).

   LO QUE SE GUARDA
   ----------------
   Al aceptar, el navegador entrega tres cosas:

     endpoint  la dirección de buzón que Google le dio a ESTE aparato
     p256dh    su clave pública
     auth      un secreto compartido

   Con las dos últimas se cifra cada aviso, así que ni Google puede
   leer lo que dice. Se guardan en la nube bajo el papel de quien
   entró, que es lo que después permite avisar solo a quien le toca.

   SOLO LA PARRILLA Y LA COCINA: suena cuando hay un plato que hacer. El
   mesero y el que sirve llevan el celular en la mano.
   ============================================================ */

const Aviso = (() => {

    const cfg = (typeof PUSH !== 'undefined') ? PUSH : {};

    /** ¿Este local tiene los avisos montados y este navegador sabe? */
    const posible = () => !!(cfg.clave)
        && typeof navigator !== 'undefined'
        && 'serviceWorker' in navigator
        && 'PushManager' in window
        && typeof Notification !== 'undefined';

    /**
     * En qué estado está esto, en una palabra. Lo pinta la pantalla.
     *
     *   no-se-puede   el local no los configuró, o el navegador no sabe
     *   apagado       nunca se han activado en este aparato
     *   bloqueado     se dijo que no. Desde la página ya no se puede
     *                 volver a preguntar: hay que ir a los ajustes.
     *   sin-instalar  un iPhone que la abrió en Safari: ahí Apple solo
     *                 deja avisar a lo que está en la pantalla de inicio
     *   encendido     activado y apuntado
     */
    function estado() {
        if (cfg.clave && navigator.standalone === false) return 'sin-instalar';
        if (!posible()) return 'no-se-puede';
        if (Notification.permission === 'denied')  return 'bloqueado';
        if (Notification.permission === 'granted') return apuntado ? 'encendido' : 'apagado';
        return 'apagado';
    }

    let apuntado = false;

    /* Pulsó el botón y todavía no quedó: cerró la pregunta, o el navegador
       la tiene bloqueada. En cuanto el permiso aparezca se termina solo,
       aunque para darlo haya habido que ir a los ajustes y volver. */
    const LO_QUIERE = 'menu_aviso_quiere';
    function quiere(si) {
        try {
            if (si === undefined) return localStorage.getItem(LO_QUIERE) === '1';
            if (si) localStorage.setItem(LO_QUIERE, '1');
            else    localStorage.removeItem(LO_QUIERE);
        } catch (e) { /* sin memoria hay que pulsar otra vez, y ya */ }
        return !!si;
    }

    /* Hay esperas del navegador que no terminan nunca ni fallan: sin tope,
       el botón se quedaba muerto hasta recargar. */
    const conTope = (promesa, ms) => Promise.race([
        promesa, new Promise((_, no) => setTimeout(() => no(new Error('tardó demasiado')), ms))
    ]);

    /* Lo que este aparato recuerda de su apunte: { rol, nombre, cuando }.
       Con eso no lo escribe en la nube cada vez que se enciende la
       pantalla —sí cada vez que se ABRE: si allá se borró, con fiarse de
       lo que recuerda se quedaba mudo creyendo que estaba bien—, borra el de antes cuando en el mismo celular entra otra
       persona, y vuelve a apuntarse solo si el navegador lo soltó. */
    const MI_APUNTE = 'menu_aviso_apunte';
    const MEDIO_DIA = 12 * 3600 * 1000;
    let escrito = false;          // en la nube, desde que se abrió esta pantalla

    function miApunte() {
        try { return JSON.parse(localStorage.getItem(MI_APUNTE)); } catch (e) { return null; }
    }
    function recordarApunte(x) {
        try {
            if (x) localStorage.setItem(MI_APUNTE, JSON.stringify(x));
            else   localStorage.removeItem(MI_APUNTE);
        } catch (e) { /* sin memoria se apunta otra vez, y ya */ }
    }

    /* La clave viaja como texto y el navegador la quiere en bytes. */
    function aBytes(base64url) {
        const relleno = '='.repeat((4 - base64url.length % 4) % 4);
        const normal = (base64url + relleno).replace(/-/g, '+').replace(/_/g, '/');
        const crudo = atob(normal);
        return Uint8Array.from(crudo, c => c.charCodeAt(0));
    }

    const aTexto = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    /**
     * Un nombre corto y estable para este aparato.
     *
     * Sale de la propia dirección del buzón, así que el mismo celular
     * cae siempre en el mismo sitio: reactivar los avisos lo pisa en vez
     * de dejar dos apuntes del mismo aparato. Con dos, la cocina sonaría
     * dos veces por cada pedido.
     */
    async function nombreDe(endpoint) {
        const datos = new TextEncoder().encode(endpoint);
        const resumen = await crypto.subtle.digest('SHA-256', datos);
        return [...new Uint8Array(resumen)].slice(0, 12)
            .map(b => b.toString(16).padStart(2, '0')).join('');
    }

    /** Para saber después qué aparato es sin tener que adivinarlo. */
    function comoEsteAparato() {
        const ua = navigator.userAgent || '';
        const sistema = /Android/i.test(ua) ? 'Android'
                      : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone'
                      : /Windows/i.test(ua) ? 'Windows'
                      : /Mac/i.test(ua) ? 'Mac' : 'otro';
        const instalada = window.matchMedia
            && window.matchMedia('(display-mode: standalone)').matches;
        return sistema + (instalada ? ' (instalada)' : ' (navegador)');
    }

    /* ============================================================
       ACTIVARLOS
       ============================================================ */

    /**
     * La pregunta del navegador. Contesta 'granted', 'denied' o 'default'
     * —la cerró sin decir nada— y PUEDE NO CONTESTAR NUNCA: si se toca
     * fuera, algunos la dejan esperando. Por eso va aparte de apuntarse,
     * y nadie se queda quieto hasta que responda.
     *
     * Hay que llamarla DESDE UN TOQUE. El navegador no deja preguntar
     * por las buenas: una página que pregunta sola al abrirse recibe un
     * "no" automático en Chrome, y ese "no" ya no se puede deshacer sin
     * ir a los ajustes del sistema. Por eso solo se llama desde el botón.
     */
    async function preguntar() {
        quiere(true);
        if (Notification.permission === 'granted') return 'granted';
        try { return await Notification.requestPermission(); }
        catch (e) { return Notification.permission; }
    }

    /**
     * Con el permiso ya dado, apunta este aparato.
     *
     * Devuelve { ok, motivo }.
     */
    async function activar(rol) {
        if (!posible()) {
            return { ok: false, motivo: 'Este local todavía no tiene los avisos montados.' };
        }

        if (Notification.permission !== 'granted') {
            return { ok: false, motivo: 'Falta permitir las notificaciones.' };
        }

        let registro;
        try {
            registro = await conTope(navigator.serviceWorker.ready, 10000);
        } catch (e) {
            return { ok: false, motivo: 'La aplicación no terminó de instalarse. Recarga y vuelve a probar.' };
        }

        let suscripcion;
        try {
            suscripcion = await suscribir(registro);
        } catch (e) {
            /* Casi siempre es que la clave del local cambió: la de antes
               sigue apuntada en este aparato y no coinciden. Se borra la
               vieja y se vuelve a pedir una con la nueva. */
            try {
                const previa = await registro.pushManager.getSubscription();
                if (previa) await previa.unsubscribe();
                suscripcion = await suscribir(registro);
            } catch (e2) {
                return { ok: false, motivo: 'El navegador no dejó apuntar este aparato: ' + e2.message };
            }
        }

        const guardado = await guardar(suscripcion, rol);
        if (!guardado.ok) return guardado;

        apuntado = true;
        quiere(false);
        return { ok: true, motivo: '' };
    }

    /* `userVisibleOnly` es obligatorio y significa "cada aviso que reciba
       lo voy a enseñar". No es una formalidad: si el programa recibiera
       avisos sin mostrar nada, sería una forma de seguir a la gente por
       detrás, y por eso los navegadores no lo permiten. Aquí se cumple
       de verdad. */
    const suscribir = registro => conTope(registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: aBytes(cfg.clave)
    }), 15000);

    /** Lo apunta en la nube, bajo el papel de quien entró. */
    async function guardar(suscripcion, rol) {
        const cruda = suscripcion.toJSON();
        const nombre = await nombreDe(suscripcion.endpoint);
        const antes = miApunte();
        const mismo = antes && antes.nombre === nombre && antes.rol === (rol || 'otro');
        if (mismo && escrito && Date.now() - antes.cuando < MEDIO_DIA) return { ok: true, motivo: '' };

        const apunte = {
            endpoint: suscripcion.endpoint,
            p256dh: (cruda.keys || {}).p256dh || aTexto(suscripcion.getKey('p256dh')),
            auth:   (cruda.keys || {}).auth   || aTexto(suscripcion.getKey('auth')),
            rol: rol || 'otro',
            correo: (typeof Sync !== 'undefined' && Sync.correoSesion && Sync.correoSesion()) || '',
            aparato: comoEsteAparato(),
            creado: Date.now()
        };

        if (typeof Sync === 'undefined' || !Sync.activo) {
            return { ok: false, motivo: 'Este local no tiene la nube conectada.' };
        }

        const r = await Sync.enviar(`avisos/${apunte.rol}/${nombre}`, apunte, 'PUT');
        if (!r.ok) {
            return { ok: false, motivo:
                'No se pudo apuntar este aparato en la nube. ' + (Sync.fallo() || '') };
        }
        escrito = true;
        recordarApunte({ rol: apunte.rol, nombre, cuando: Date.now() });
        // Era de otra persona, o el navegador le cambió el buzón: el viejo sobra
        if (antes && antes.nombre && !mismo) await Sync.enviar(`avisos/${antes.rol}/${antes.nombre}`, null, 'PUT');
        return { ok: true, motivo: '' };
    }

    /**
     * ¿Sigue apuntado este aparato?
     *
     * Se mira al abrir la pantalla, porque el navegador puede soltar la
     * suscripción por su cuenta —al limpiar datos, al actualizarse— sin
     * decirle nada a nadie. Si se soltó, se vuelve a apuntar sin
     * molestar: el permiso ya está dado y no hay que preguntar otra vez.
     */
    async function revisar(rol) {
        if (!posible() || Notification.permission !== 'granted') { apuntado = false; return false; }

        try {
            const registro = await navigator.serviceWorker.ready;
            let suscripcion = await registro.pushManager.getSubscription();
            const mia = suscripcion && suscripcion.options && suscripcion.options.applicationServerKey;
            if (mia && aTexto(mia) !== cfg.clave) {         // es de la clave de antes: ya no le llega nada
                await suscripcion.unsubscribe();
                suscripcion = null;
            }
            if (!suscripcion && miApunte()) suscripcion = await suscribir(registro);
            if (!suscripcion) { apuntado = false; return false; }

            await guardar(suscripcion, rol);
            apuntado = true;
            return true;
        } catch (e) {
            apuntado = false;
            return false;
        }
    }

    /**
     * Se cerró la sesión: este aparato deja de recibir los avisos de esa
     * cuenta. El apunte se recuerda, y al volver a entrar se vuelve a
     * apuntar solo, con el papel de quien entre.
     */
    async function soltar() {
        if (!apuntado && !miApunte()) return;
        apuntado = false;
        try {
            const registro = await navigator.serviceWorker.ready;
            const suscripcion = await registro.pushManager.getSubscription();
            if (suscripcion) await suscripcion.unsubscribe();
        } catch (e) { /* sin avisos montados no hay nada que soltar */ }
    }

    /** Los avisos que quedaron en la pantalla sobran: ya se está mirando. */
    async function recoger() {
        try {
            const registro = await navigator.serviceWorker.ready;
            (await registro.getNotifications()).forEach(n => n.close());
        } catch (e) { /* no todos los navegadores saben */ }
    }

    /** Dejar de recibirlos en este aparato. */
    async function apagar() {
        quiere(false);
        try {
            const registro = await navigator.serviceWorker.ready;
            const suscripcion = await registro.pushManager.getSubscription();
            if (!suscripcion) { apuntado = false; return true; }

            const antes = miApunte();
            await suscripcion.unsubscribe();
            recordarApunte(null);
            if (antes && typeof Sync !== 'undefined' && Sync.activo) {
                await Sync.enviar(`avisos/${antes.rol}/${antes.nombre}`, null, 'PUT');
            }
            apuntado = false;
            return true;
        } catch (e) {
            return false;
        }
    }

    /** Un buzón nuevo: el que tenía ya no sirve. */
    async function renovar(rol) {
        escrito = false;
        try {
            const registro = await conTope(navigator.serviceWorker.ready, 10000);
            const previa = await registro.pushManager.getSubscription();
            if (previa) await previa.unsubscribe();
        } catch (e) { /* se pide otro igual */ }
        return activar(rol);
    }

    /**
     * Que llegue uno de verdad a ESTE aparato, a los diez segundos.
     *
     *   entregada    Google la recibió para este aparato. Si no suena, es
     *                el celular el que la frena.
     *   no-llega     no se pudo mandar
     *   no-se-sabe   la pantalla se durmió antes de oír la respuesta
     */
    async function probar(rol) {
        const pedirla = () => {
            const mio = miApunte();
            return mio && typeof Sync !== 'undefined' && Sync.avisar
                ? Sync.avisar({ que: 'prueba', rol: mio.rol, aparato: mio.nombre }, 1, 25000) : false;
        };
        let r = await pedirla();
        if (r && r.motivo === 'sin-apunte' && (await renovar(rol)).ok) r = await pedirla();
        return !r ? 'no-se-sabe' : r.ok ? 'entregada' : 'no-llega';
    }

    return { posible, estado, preguntar, activar, quiere, revisar, apagar, soltar, recoger, probar, nombreDe };

})();


/* ============================================================
   EL BOTÓN, EN LA PARRILLA Y EN LA COCINA

   Se engancha solo: la pantalla no tiene que saber que esto existe.
   La comanda y la de servir cargan este archivo SIN botón, para una
   sola cosa: si en el celular de la cocina entra el mesero, que deje
   de sonarle lo de la cocina.
   ============================================================ */

(() => {

    const boton = () => document.getElementById('btn-avisos');

    /* Los que hacen un plato. A los demás no se les ofrece ni les llega nada. */
    const COCINAN = ['cocina', 'parrilla'];

    const quienEntro = () => (typeof Sync !== 'undefined' && Sync.rolSesion) ? Sync.rolSesion() : null;

    /** Para qué suena este aparato. El gerente recibe lo de la pantalla que abrió. */
    function papel() {
        let rol = quienEntro();
        if (rol === 'gerente') [rol] = /(cocina|parrilla)(?=(\.html)?$)/.exec(location.pathname) || [];
        return COCINAN.includes(rol) ? rol : null;
    }

    /* Cuando el navegador la bloqueó no hay código que valga: la única que
       puede abrirla es la persona, y en cada aparato está en otro sitio.
       "Ve a los ajustes" no le sirve a nadie con las manos ocupadas. */
    function comoPermitirlas() {
        const ua = navigator.userAgent || '';
        const instalada = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
        if (/iPhone|iPad|iPod/i.test(ua)) return [
            'Abre <b>Ajustes</b> del iPhone → <b>Notificaciones</b>',
            'Busca esta aplicación y enciende <b>Permitir notificaciones</b>'];
        if (/Android/i.test(ua) && instalada) return [
            'En el inicio del celular, deja apretado el icono de esta aplicación y toca <b>ⓘ</b>',
            'Entra en <b>Notificaciones</b> y enciéndelas'];
        if (/Android/i.test(ua)) return [
            'Toca los tres puntos <b>⋮</b> de arriba → <b>Controles del sitio</b> (o el icono a la izquierda de la dirección)',
            'Toca <b>Permisos</b> → <b>Notificaciones</b> → <b>Permitir</b>'];
        return [
            'Haz clic en el icono que está a la izquierda de la dirección, arriba',
            'Enciende <b>Notificaciones</b>'];
    }

    /* Google la entregó y no sonó: ya no es cosa del programa. Hay celulares
       que al deslizar la aplicación la apagan entera, con el navegador que
       recibe los avisos, y desde aquí no se puede ni ver ni cambiar. */
    function siNoSono() {
        const ua = navigator.userAgent || '';
        if (/iPhone|iPad|iPod/i.test(ua)) return [
            '<b>Ajustes</b> → <b>Notificaciones</b> → esta aplicación → enciende <b>Sonidos</b>',
            'Mira que no esté en silencio ni en un modo de <b>Concentración</b>'];
        if (/Android/i.test(ua)) return [
            '<b>Ajustes</b> → <b>Aplicaciones</b> → <b>Chrome</b> → <b>Batería</b> → <b>Sin restricciones</b>',
            'Ahí mismo, si aparece, enciende <b>Inicio automático</b> (Xiaomi, Oppo, Realme, Vivo, Huawei, Tecno, Infinix)',
            'Mira que no esté en silencio ni en <b>No molestar</b>',
            'Si aun así falla al deslizar la aplicación, no la deslices: sal con el botón de inicio y apaga la pantalla'];
        return [
            'Deja abierto el navegador: cerrado del todo no recibe nada',
            'Mira que la computadora no esté en <b>No molestar</b>'];
    }
    const enPasos = pasos => pasos.map((paso, i) => `<span>${i + 1}. ${paso}</span>`).join('');

    const TEXTOS = {
        apagado: () => ({
            clase: 'ofrece',
            html: '<i class="fas fa-bell"></i> Pulsa aquí para activar las notificaciones' +
                  '<span>Suena cuando entra un pedido, aunque la pantalla esté apagada</span>'
        }),
        preguntando: () => ({
            clase: 'ofrece',
            html: '<i class="fas fa-bell"></i> Toca <b>Permitir</b> en la pregunta que salió' +
                  '<span>¿No la ves? Pulsa aquí otra vez</span>'
        }),
        'sin-contestar': () => ({
            clase: 'ofrece',
            html: '<i class="fas fa-bell"></i> Faltó tocar <b>Permitir</b>. Pulsa aquí otra vez' +
                  '<span>Sale una pregunta: toca Permitir para que suene cuando entra un pedido</span>'
        }),
        activando: () => ({
            clase: 'ofrece',
            html: '<i class="fas fa-bell"></i> Activando…<span>Un momento</span>'
        }),
        probando: () => ({
            clase: 'puesto',
            html: '<i class="fas fa-bell"></i> Listo. Apaga la pantalla AHORA' +
                  '<span>En 10 segundos tiene que sonar una de prueba en este celular</span>'
        }),
        encendido: () => ({
            clase: 'puesto',
            html: '<i class="fas fa-bell"></i> Notificaciones activadas en este aparato' +
                  '<span>Toca para mandar una de prueba</span>'
        }),
        entregada: () => ({
            clase: 'puesto',
            html: '<i class="fas fa-bell"></i> La de prueba ya se entregó. ¿No sonó? La frena este aparato:' +
                  enPasos([...siNoSono(), 'Toca aquí para probar otra vez'])
        }),
        'no-se-sabe': () => ({
            clase: 'puesto',
            html: '<i class="fas fa-bell"></i> ¿No sonó la de prueba? Haz esto:' +
                  enPasos([...siNoSono(), 'Toca aquí para probar otra vez'])
        }),
        'no-llega': () => ({
            clase: 'trabado',
            html: '<i class="fas fa-ban"></i> La de prueba no se pudo mandar' +
                  '<span>Revisa el internet y toca aquí para probar otra vez</span>'
        }),
        bloqueado: () => ({
            clase: 'trabado',
            html: '<i class="fas fa-ban"></i> El navegador bloqueó las notificaciones. Se arregla así:' +
                  enPasos([...comoPermitirlas(), 'Vuelve aquí: se activan solas'])
        }),
        'sin-instalar': () => ({
            clase: 'trabado',
            html: '<i class="fas fa-bell"></i> Para que este iPhone avise estando guardado' +
                  '<span>Toca Compartir → Agregar a inicio, y ábrela desde ese icono</span>'
        })
    };

    let ocupado = false;          // apuntándose en la nube: dura un momento y tiene tope
    let pregunta = null;          // 'preguntando' o 'sin-contestar'
    let turno = 0;
    let probando = false;         // esperando que suene la de prueba
    let resultado = null;         // cómo fue: 'entregada', 'no-llega' o 'no-se-sabe'
    let quitar = null;            // el botón pequeño de dejar de recibirlas

    function pintar() {
        const b = boton();
        if (!b) return;

        let cual = Aviso.estado();
        if (cual === 'apagado' && Notification.permission === 'default' && (pregunta || Aviso.quiere())) cual = pregunta || 'sin-contestar';
        if (ocupado && cual !== 'encendido') cual = 'activando';
        const puestas = cual === 'encendido';
        if (puestas) cual = probando ? 'probando' : resultado || cual;

        /* Sin sesión no se ofrece: preguntar antes de saber quién entró
           dejaría el aparato apuntado con el papel equivocado, y después
           sonaría la cocina por un pedido de parrilla. */
        const nada = cual === 'no-se-puede' || !papel();
        if (quitar) quitar.hidden = nada || !puestas || probando;
        if (nada) { b.hidden = true; return; }

        const t = (TEXTOS[cual] || TEXTOS.apagado)();
        b.hidden = false;
        b.className = 'srv-avisos ' + t.clase;
        /* Solo si cambió: se repinta cada poco, y un botón que se rehace
           justo debajo del dedo pierde el toque. */
        if (b.dataset.cual !== cual) {
            b.dataset.cual = cual;
            b.innerHTML = t.html;
            /* Mientras falte activarlas va arriba de los pedidos, donde se
               ve. Ya puestas, abajo del todo, donde no estorba. Y la de
               prueba no lo mueve de donde se tocó. */
            const antesDe = cual === 'encendido' ? 'btn-instalar' : puestas && b.dataset.antesDe || 'tablero';
            const ancla = document.getElementById(antesDe);
            if (ancla && b.dataset.antesDe !== antesDe) { ancla.before(b); b.dataset.antesDe = antesDe; }
            if (quitar) b.after(quitar);
        }
        b.disabled = ocupado || cual === 'sin-instalar';
    }

    const decir = texto => { if (typeof toast === 'function') toast(texto); };

    async function hacer(que) {
        ocupado = true;
        pintar();
        try { await que(); }
        finally { ocupado = false; pintar(); }
    }

    /** Ya hay permiso: apuntarlo y probarlo. */
    async function terminar(rol) {
        let r = { ok: false, motivo: '' };
        await hacer(async () => { r = await Aviso.activar(rol); });
        if (r.ok) await probar(rol); else decir(r.motivo);
    }

    /* Se prueba nada más activarlas, con la pantalla apagada: es la única
       forma de saber que este celular sí suena. Que nadie se entere en
       pleno servicio de que no. */
    async function probar(rol) {
        if (probando) return;
        probando = true;
        resultado = null;
        pintar();
        const como = await Aviso.probar(rol);
        probando = false;
        resultado = como;
        pintar();
        setTimeout(() => { if (resultado === como) { resultado = null; pintar(); } }, 5 * 60000);
    }

    async function dejarlas() {
        if (ocupado || !confirm('¿Dejar de recibir notificaciones en este aparato?')) return;
        resultado = null;
        await hacer(Aviso.apagar);
        decir('Este aparato ya no recibe notificaciones');
    }

    /**
     * EL BOTÓN NO ESPERA A LA PREGUNTA. Quien la cierra tocando fuera ni
     * permite ni rechaza, y hay navegadores que en ese caso no contestan
     * nunca: el botón se quedaba apagado y ya no había cómo aceptar. Ahora
     * cada toque vuelve a preguntar, y solo cuenta el último.
     */
    async function tocar() {
        const rol = papel();
        if (ocupado || !rol) return;

        if (Aviso.estado() === 'encendido') { await probar(rol); return; }

        const este = ++turno;
        pregunta = 'preguntando';
        pintar();
        const dijo = await Aviso.preguntar();
        if (este !== turno || ocupado) return;

        pregunta = dijo === 'default' ? 'sin-contestar' : null;
        if (dijo === 'granted') { await terminar(rol); return; }
        pintar();
        if (dijo === 'denied') decir('Siguen bloqueadas: haz los pasos que salen en el botón');
    }

    document.addEventListener('DOMContentLoaded', () => {
        const b = boton();
        if (b) {
            b.addEventListener('click', tocar);
            quitar = document.createElement('button');
            quitar.className = 'srv-avisos-quitar';
            quitar.textContent = 'Dejar de recibirlas en este aparato';
            quitar.hidden = true;
            quitar.addEventListener('click', dejarlas);
            b.after(quitar);
        }

        /* Se revisa al abrir y al volver a la pantalla. El navegador
           puede soltar la suscripción por su cuenta —al limpiar datos, al
           actualizarse— sin decírselo a nadie; si se soltó, se vuelve a
           apuntar sin molestar, porque el permiso ya está dado. */
        let deQuien, permiso;
        const permisoDeAhora = () => typeof Notification === 'undefined' ? '' : Notification.permission;
        const revisar = async () => {
            deQuien = quienEntro();
            permiso = permisoDeAhora();
            const rol = papel();
            if (!document.hidden) Aviso.recoger();
            /* El gerente que pasa a mirar otra pantalla sigue recibiendo lo
               de la cocina. Cualquier otro que no cocina, no. */
            if (rol) await Aviso.revisar(rol);
            else if (deQuien !== 'gerente') await Aviso.soltar();
            /* Lo había pulsado y el permiso llegó después, desde los ajustes */
            if (rol && !ocupado && permiso === 'granted' && Aviso.quiere() && Aviso.estado() === 'apagado') await terminar(rol);
            pintar();
        };

        revisar();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });

        /* Y de tanto en tanto, porque entrar o salir con correo y clave no
           avisa a nadie: hasta que no hay sesión no se sabe qué papel
           tiene este aparato, y el botón no puede salir antes. */
        setInterval(() => { if (quienEntro() !== deQuien || permisoDeAhora() !== permiso) revisar(); else pintar(); }, 4000);
    });

})();
